import { randomUUID } from 'node:crypto';

import { chromium, expect, type Locator, type Page, test } from '@playwright/test';

import { createJourney } from '../apps/api/test/j71-fixture';
import { makeUniquePngBuffer } from './helpers';
import { acceptance, capturePair, checkWebBuild, guardChina } from './phase-k/acceptance';
import { companyHandoff, concurrentDownloads } from './phase-k/company-handoff';
import { approve, client, endpoint, localK92 } from './phase-k/journey';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.skip(!localK92, 'Only on the isolated K9.2 Docker network');
type Detail = {
  customerOriginal: { attachments: { id: string }[] };
  intakeSheet: {
    proposalsPublishedAt: string | null;
    version: string;
    status: string;
    sla: { isPaused: boolean; slaDueAt: string };
    contactLogs: { id: string; files: { id: string; mime: string }[] }[];
  };
};
const site = 'http://127.0.0.1:5192';
const shareCompany = process.env.RUN_F12 === '1';
const handoffOnly = shareCompany || process.env.RUN_F11 === '1';
const concurrent = shareCompany && process.env.RUN_F14 === '1';
const full = {
  hasClearProductAndCategory: true,
  hasSufficientSpecsOrSample: true,
  hasConfirmedPurchaseDemand: true,
  hasReviewedFiles: true,
  hasProtectedCustomerData: true,
};
async function shot(area: Locator, label: string) {
  await expect(area).toBeVisible();
  await area.screenshot({
    animations: 'disabled',
    path: test.info().outputPath(label + '.png'),
    mask: [
      area.locator('input[type=email],input[type=tel]'),
      area.page().getByText(/@cvc\.dev|j71-[a-z0-9]+-|wx-test|QA[A-Z0-9]{16}|古镇 12|CVC-RFQ-/i),
    ],
  });
}
async function visit(page: Page, path: string) {
  await page.goto(site + '/app' + path, { waitUntil: 'domcontentloaded' });
}
const title = shareCompany
  ? 'F12/F13 review, publish, download and revoke supplier documents'
  : handoffOnly
    ? 'F11 company files from CN draft to VN Sales'
    : 'K9.2 buyer, assigned VN and CN, reassignment and successive boards';
test(concurrent ? 'F14 simultaneous desktop and mobile buyer downloads' : title, async () => {
  test.setTimeout(concurrent ? 960000 : 360000);
  await checkWebBuild();
  const buyers: Page[] = [];
  const cleanup: (() => Promise<void>)[] = [];
  try {
    for (let i = 0; i < (concurrent ? 4 : 1); i++) {
      await journey(concurrent ? i % 2 === 1 : process.env.K92_MOBILE === '1', buyers, cleanup);
    }
    if (concurrent) await concurrentDownloads(buyers);
  } finally {
    await Promise.all(cleanup.map((close) => close()));
  }
});

async function journey(mobile: boolean, buyers: Page[], cleanup: (() => Promise<void>)[]) {
  const qa = await createJourney(true);
  cleanup.push(qa.close);
  const browser = await chromium.connect(endpoint);
  cleanup.push(() => browser.close());
  let retained: Page | undefined;
  try {
    const login = async (user: typeof qa.buyer) => {
      const context = await browser.newContext({
        ...(acceptance ? { serviceWorkers: 'block' as const } : {}),
        locale: 'vi-VN',
        viewport: mobile ? { width: 360, height: 800 } : { width: 1440, height: 960 },
        isMobile: mobile,
        hasTouch: mobile,
      });
      await context.addCookies([
        {
          name: 'cvc_cookie_consent',
          value: encodeURIComponent(
            JSON.stringify({ necessary: true, functional: false, analytics: false }),
          ),
          url: site,
        },
      ]);
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const auth = await client(context)<{ accessToken: string; refreshToken: string }>(
        '/auth/login',
        { email: user.email, password: user.password },
      );
      await page.addInitScript((refresh) => {
        if (!sessionStorage.getItem('cvc.session.refresh'))
          sessionStorage.setItem('cvc.session.refresh', refresh);
      }, auth.refreshToken);
      return {
        page,
        api: client(context, auth.accessToken),
        id: user.id,
        token: auth.accessToken,
      };
    };
    const buyer = await login(qa.buyer),
      a = await login(qa.sales),
      b = await login(await qa.user('sales', 'VN_INTAKE')),
      lead = await login(qa.lead),
      cn = await login(qa.cn);
    const verifyChina = await guardChina(cn.page, site);
    const sample = await browser.newPage();
    await sample.setContent('<h1>LED 10W / 3500 K</h1><p>QA E27</p>');
    const pdf = await sample.pdf({ format: 'A5' });
    const video = Buffer.from(
      await sample.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 96;
        const ctx = canvas.getContext('2d')!;
        const stream = canvas.captureStream(10);
        const recorder = new MediaRecorder(stream, { mimeType: 'video/mp4;codecs=vp9' });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => chunks.push(e.data);
        const finished = new Promise<void>((resolve) => {
          recorder.onstop = () => resolve();
        });
        recorder.start();
        for (let i = 0; i < 6; i++) {
          ctx.fillStyle = '#007971';
          ctx.fillRect(0, 0, 160, 96);
          ctx.fillStyle = 'white';
          ctx.font = '18px sans-serif';
          ctx.fillText('LED 10W · ' + i, 18, 54);
          await new Promise((resolve) => setTimeout(resolve, 110));
        }
        recorder.stop();
        await finished;
        stream.getTracks().forEach((t) => t.stop());
        return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
      }),
    );
    await sample.close();
    const upload = async (actor: typeof cn, mime = 'image/png') => {
      const data =
        mime === 'image/png'
          ? makeUniquePngBuffer(randomUUID(), 96, 80).buffer
          : mime === 'video/mp4'
            ? video
            : pdf;
      const file = await actor.api<{ fileId: string; uploadUrl: string }>('/files/presign', {
        purpose: 'general',
        mime,
        sizeBytes: data.length,
      });
      expect(new URL(file.uploadUrl).hostname).toBe('k92-s3');
      expect(
        (
          await actor.page.request.put(file.uploadUrl, {
            headers: { 'Content-Type': mime },
            data,
            maxRedirects: 0,
          })
        ).ok(),
      ).toBe(true);
      await actor.api('/files/' + file.fileId + '/confirm', {});
      await expect
        .poll(
          async () => (await actor.api<{ scanStatus: string }>('/files/' + file.fileId)).scanStatus,
        )
        .toBe('CLEAN');
      return file.fileId;
    };
    const inspect = async (actor: typeof cn, link: string, scope = 'original') => {
      const { url } = await actor.api<{ url: string }>(link + '/download?inspect=' + scope);
      const res = await actor.page.request.get('http://api:3000' + url, {
        headers: { Authorization: 'Bearer ' + actor.token },
      });
      expect(res.status()).toBe(200);
      expect((await res.body()).length).toBeGreaterThan(0);
      return url.split('/').pop()!;
    };
    const title = 'Đèn bulb LED 10W';
    const child = await qa.child();
    const { id } = await buyer.api<{ id: string }>(
      '/sourcing-requests',
      JSON.stringify({
        title,
        quantity: 10000,
        categoryId: qa.categoryId,
        contactEmail: qa.buyer.email,
        preferredReplyChannels: ['WEB_CHAT'],
        targetUnitPrice: '4.50',
        targetCurrency: 'CNY',
      }).replace('"4.50"', '4.50'),
      201,
    );
    const path = '/staff/vn-intake/' + id;
    if (acceptance) {
      await visit(buyer.page, '/buyer/rfqs/' + id);
      await expect(buyer.page.locator('main').first()).toContainText(title);
      await capturePair(buyer.page, '01-buyer');
    }
    const race = await Promise.all(
      [a, b].map((x) =>
        x.page.request.post('http://api:3000/api/v1' + path + '/claim', {
          headers: { Authorization: 'Bearer ' + x.token },
        }),
      ),
    );
    expect(race.map((r) => r.status()).sort()).toEqual([200, 409]);
    const [old, vn] = race[0].ok() ? [a, b] : [b, a];
    await lead.api(path + '/assign', { assigneeUserId: vn.id });
    await old.api(path, undefined, 403);
    const detail = () => vn.api<Detail>(path);
    const version = async () => (await detail()).intakeSheet.version;
    const patch = async (data: object) =>
      vn.api<Detail>(path, { ...data, expectedVersion: await version() }, 200, 'PATCH');
    const specs = [
      ['power', 'Công suất', '功率', '10 W'],
      ['light', 'Quang thông', '光通量', '900 lm'],
      ['temp', 'Nhiệt độ màu', '色温', '3500 K'],
    ].map(([key, labelVi, labelZh, valueVi]) => ({
      key,
      labelVi,
      labelZh,
      valueVi,
      valueZh: valueVi,
    }));
    await patch({
      normalizedProductNameVi: title,
      normalizedProductNameZh: 'LED灯泡 10W',
      normalizedSpecs: specs,
      normalizedQuantity: 10000,
      normalizedUnit: '个',
      confirmedCategoryId: child.id,
      targetCnTeamCode: 'CN01',
    });
    await visit(vn.page, path);
    await shot(vn.page.locator('[data-pair=product]'), 'AT01-original');
    const log = async (summary: string, data: object = {}) =>
      vn.api<Detail>(
        path + '/contact-logs',
        { summary, channel: 'WEB_CHAT', expectedVersion: await version(), ...data },
        201,
      );
    const ask = async () => {
      const paused = await log('Vui lòng bổ sung ảnh và thông số', {
        markWaitingCustomerInfo: true,
      });
      expect(paused.intakeSheet.sla.isPaused).toBe(true);
    };
    await ask();
    expect((await log('Ghi chú nội bộ')).intakeSheet.sla.isPaused).toBe(true);
    await vn.page.reload();
    await shot(
      vn.page.getByText('Vui lòng bổ sung ảnh và thông số', { exact: false }).first(),
      'AT02-wait',
    );
    await capturePair(vn.page, '02-vn-waiting');
    expect(
      (await log('Mới xác nhận công suất', { resumeInReview: true })).intakeSheet.sla.isPaused,
    ).toBe(false);
    await ask();
    const fileIds = await Promise.all(
      ['image/png', 'video/mp4', 'application/pdf'].map((m) => upload(vn, m)),
    );
    const reply = await log('Đã có ảnh và tài liệu', {
      resumeInReview: true,
      customerReply: true,
      fileIds,
    });
    expect(reply.intakeSheet.sla.isPaused).toBe(false);
    const entry = reply.intakeSheet.contactLogs.find((x) => x.files.length === 3)!;
    const links = [];
    for (const [i, mime] of ['image/png', 'video/mp4', 'application/pdf'].entries()) {
      const row = entry.files.find((x) => x.mime === mime)!;
      const add = path + '/contact-logs/' + entry.id + '/files/' + row.id + '/add';
      const body = { expectedVersion: await version() };
      await vn.api(add, body, 201);
      if (!i) await vn.api(add, body, 201);
      const link = path + '/attachments/' + row.id;
      links.push(row.id);
      await vn.api(link + '/approve-cn', {
        taskId: null,
        confirmed: true,
        fileObjectId: fileIds[i],
        decision: i === 2 ? 'INTERNAL' : 'SHARED',
        proof: i === 2 ? undefined : await inspect(vn, link),
      });
    }
    await patch({ checklistState: { ...full, hasProtectedCustomerData: false } });
    await vn.api(path + '/dispatch-cn', { expectedVersion: await version() }, 422);
    await patch({ checklistState: full });
    if (acceptance) {
      await vn.page.reload();
      const file = vn.page.getByText('Đã cho phép đội TQ xem').first();
      await capturePair(vn.page, '03-vn-review', file);
    }
    const sent = await vn.api<{ dispatchedTask: { id: string; teamCode: string } }>(
      path + '/dispatch-cn',
      { expectedVersion: await version() },
    );
    expect(sent.dispatchedTask.teamCode).toBe('CN01');
    const taskId = sent.dispatchedTask.id,
      task = '/staff/cn-sourcing/' + taskId,
      thread = '/staff/sourcing-thread/' + taskId;
    const wrong = await login(await qa.user('sales', 'CN_SOURCING', 'CN02'));
    await wrong.api(task, undefined, 403);
    await cn.api(task + '/accept', {});
    for (const [i, key] of links.entries())
      await cn.api(task + '/attachments/' + key + '/download', undefined, i === 2 ? 403 : 200);
    await visit(cn.page, task);
    await shot(cn.page.getByTestId('cn-summary'), 'AT03-shared');

    await capturePair(cn.page, '04-cn-task');
    await capturePair(cn.page, '05-cn-entry', cn.page.getByTestId('cn-supplier-option-card-1'));
    const threadRead = () =>
      vn.api<{
        baseRevision: string;
        messages: { id: string; issue: { replied: boolean; corrected: boolean } }[];
      }>(thread);
    const question = async (group: string) =>
      (
        await cn.api<{ id: string }>(
          thread,
          { group, clientKey: randomUUID(), body: '请补充 ' + group, attachments: [] },
          201,
        )
      ).id;
    const respond = (replyToId: string) =>
      vn.api(
        thread,
        {
          replyToId,
          body: 'Đã xác nhận E27 và tài liệu',
          attachments: [],
          clientKey: randomUUID(),
        },
        201,
      );
    const state = async (key: string) =>
      (await threadRead()).messages.find((m) => m.id === key)!.issue;
    const correct = async (key: string, attachmentId?: string) =>
      vn.api(
        thread + '/' + key + '/correction',
        {
          baseRevision: (await threadRead()).baseRevision,
          expectedVersion: await version(),
          attachmentId,
        },
        201,
      );
    const base = await question('specs'),
      doc = await question('files');
    await respond(base);
    expect(await state(base)).toMatchObject({ replied: true, corrected: false });
    specs.push({
      key: 'base',
      labelVi: 'Đui đèn',
      labelZh: '灯头',
      valueVi: 'E27',
      valueZh: 'E27',
    });
    await patch({ normalizedSpecs: specs });
    expect(await state(base)).toMatchObject({ corrected: false });
    await correct(base);
    const extra = await upload(vn, 'application/pdf');
    const addLog = (
      await log('Tài liệu chân đèn', { customerReply: true, fileIds: [extra] })
    ).intakeSheet.contactLogs.find((x) => x.files.length === 1)!;
    const attachment = addLog.files[0].id;
    await vn.api(
      path + '/contact-logs/' + addLog.id + '/files/' + attachment + '/add',
      { expectedVersion: await version() },
      201,
    );
    const link = path + '/attachments/' + attachment;
    await vn.api(link + '/approve-cn', {
      confirmed: true,
      fileObjectId: extra,
      taskId,
      proof: await inspect(vn, link, taskId),
    });
    await vn.api(
      thread,
      { body: 'Tài liệu chân đèn', attachments: [attachment], clientKey: randomUUID() },
      201,
    );
    expect(await state(doc)).toMatchObject({ replied: false, corrected: false });
    await correct(doc, attachment);
    expect(await state(doc)).toMatchObject({ replied: false, corrected: true });
    await respond(doc);
    for (const issue of [base, doc])
      expect(await state(issue)).toMatchObject({ replied: true, corrected: true });
    await visit(cn.page, '/staff/notifications');
    await cn.page
      .locator('main li button')
      .filter({ hasText: '越南团队发来新消息' })
      .first()
      .click();
    await expect(cn.page).toHaveURL(new RegExp(task + '\\?thread=' + taskId + '&messageId='));
    await expect(cn.page.getByTestId('staff-thread')).toContainText('E27');
    await shot(cn.page.getByTestId('staff-thread'), 'TQ19-thread');
    await capturePair(cn.page, '14-cn-thread', cn.page.getByTestId('staff-thread'));
    for (const key of [...links.slice(0, 2), attachment])
      await inspect(cn, task + '/attachments/' + key);
    await expect(
      cn.page.getByTestId('staff-thread').locator('textarea[aria-label*="#"]'),
    ).toHaveCount(0);
    await expect(cn.page.getByTestId('staff-thread')).not.toContainText(qa.buyer.email);
    await visit(cn.page, task);
    await expect(cn.page.getByTestId('cn-summary')).toContainText('E27');
    await shot(cn.page.getByTestId('cn-summary'), 'AT04-E27');
    await expect(cn.page.getByTestId('cn-summary')).toContainText('3500 K');
    const cnInput = cn.page.getByTestId('cn-supplier-option-card-1').getByTestId('cn-productName');
    // F18: reproduce tabbing into a field hidden under the mobile navigation.
    if (mobile) {
      const visible = await cnInput.evaluate((field) => {
        const bar = document.querySelector('[data-mobile-nav]')!.getBoundingClientRect();
        const { top, height } = field.getBoundingClientRect();
        window.scrollBy({ top: top + height / 2 - bar.top - 24, behavior: 'instant' });
        field.focus();
        const box = field.getBoundingClientRect();
        return (
          box.bottom <= bar.top &&
          field.contains(document.elementFromPoint(box.left + box.width / 2, box.top + height / 2))
        );
      });
      expect(visible).toBe(true);
    }
    await cnInput.fill('LED 10W');
    await expect(cn.page.getByLabel(/人民币单价 CNY/).first()).toHaveValue('');
    const dialog = cn.page.getByRole('dialog');
    await cn.page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: site });
    for (const tool of ['sheet', 'clusters', 'channels', 'warehouse', 'inquiry', 'ask']) {
      if (mobile && tool !== 'sheet') {
        const tools = cn.page
          .locator('nav')
          .filter({ has: cn.page.getByTestId('cn-ask-shortcut') });
        const toggle = tools.locator('button[aria-expanded]');
        if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.tap();
      }
      await cn.page.getByTestId(tool === 'sheet' ? 'cn-sheet' : 'cn-tool-' + tool).click();
      await expect(dialog).toBeVisible();
      if (tool === 'sheet' && acceptance) {
        const photoPreview = dialog.locator('figure img').first();
        await photoPreview.scrollIntoViewIfNeeded();
        await expect
          .poll(() => photoPreview.evaluate((img) => (img as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(0);
        await capturePair(cn.page, '10-cn-files', photoPreview);
      }
      if (tool === 'channels') {
        const checks = dialog.getByRole('checkbox');
        for (let i = 0; i < 3; i++) await checks.nth(i).check();
        await expect(cn.page.getByTestId('cn-channel-count')).toContainText('3/6');
      }
      if (tool === 'inquiry') {
        for (const lang of ['vi', 'zh']) {
          const box = dialog.locator('#factory-' + lang);
          const text = await box.inputValue();
          expect(text).not.toContain(qa.buyer.email);
          await dialog.getByTestId('copy-inquiry-' + lang).click();
          await expect
            .poll(() => cn.page.evaluate(() => navigator.clipboard.readText()))
            .toBe(text);
          await box.fill('QA');
          await dialog.getByTestId('reset-inquiry').click();
          await expect(box).toHaveValue(text);
        }
        await shot(dialog.getByTestId('cn-inquiry'), 'AT05-inquiry');
      }
      await cn.page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
    await expect(cnInput).toHaveValue('LED 10W');
    await cn.page.getByTestId('cn-remove').first().click();
    await cn.page.keyboard.press('Escape');
    await expect(cnInput).toHaveValue('LED 10W');
    await cn.page.getByTestId('cn-remove').first().click();
    await cn.page.getByTestId('cn-confirm-remove').click();
    await expect(cnInput).toHaveValue('');
    const taskRead = async () =>
      (
        await cn.api<{
          task: {
            version: string;
            submittedQuotes: unknown[];
            draft: { cards: { model: string }[] };
            cnResultNotes: string;
          };
        }>(task)
      ).task;
    const photo = { id: await upload(cn), name: 'lamp.png', group: 'photo' };
    const originalFiles = [
      photo,
      { id: await upload(cn), name: 'bulb.png', group: 'photo' },
      { id: await upload(cn), name: 'label.png', group: 'photo' },
    ];
    const revisionReview = {
      revisionId: (await threadRead()).baseRevision,
      product: true,
      verification: true,
    };
    const models = ['MH-B05', 'BD-5E', 'HD-03', 'M4', 'M5'];
    const option = (i: number) => ({
      companyType: 'MANUFACTURER',
      companyAddress: '古镇 12',
      mainProducts: 'LED',
      province: '广东',
      city: '中山',
      contactName: '王',
      contactWechat: 'wx-test',
      unifiedSocialCreditCode: ('QA' + i + qa.tag).padEnd(18, 'A').toUpperCase(),
      legalNameZh: '灯具厂 ' + qa.tag + ' ' + i,
      model: models[i],
      sourceChannel: '1688',
      product: {
        title: 'LED ' + models[i],
        brand: 'BD',
        values: specs.map((row) => (i === 1 && row.key === 'temp' ? '4000 K' : row.valueVi)),
        confirmed: true,
        link: '',
        files: i === 1 ? originalFiles : [photo],
        alternative: i === 1 ? 'BD-5E' : '',
      },
      specMatchStatus: i === 1 ? 'ALTERNATIVE' : 'EXACT_MATCH',
      specDiffNotes: i === 1 ? '4000 K thay 3500 K' : '',
      revisionReview,
      unitPriceCny: ['4.50', '4.18', '4.72', '4.60', '4.80'][i],
      quantity: 10000,
      moq: i === 1 ? 500 : 100,
      unit: 'pcs',
      taxIncluded: false,
      incoterms: i === 2 ? 'FOB' : 'EXW',
      leadTimeDays: [15, 18, 12, 15, 15][i],
      warrantyTerms: i === 2 ? '24 tháng' : '12 tháng',
      manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
      fulfillment: {
        sample: { available: true },
        packaging: { available: true },
        documents: { available: true },
      },
      deliveryPlace: 'Shanghai',
      preliminaryPayment: {
        mode: 'DEPOSIT',
        depositPercent: '35',
        balanceTiming: 'AFTER_INSPECTION',
      },
      validUntil: '2099-12-31',
    });
    const externalId = await qa.externalFactory(
      option(1).legalNameZh,
      option(1).unifiedSocialCreditCode,
    );
    const factory = () =>
      cn.api<{ quotes: { unitPriceCny: string }[] }>(
        '/staff/sourcing-warehouse/suppliers/' + externalId,
      );
    expect((await factory()).quotes[0].unitPriceCny).toBe('4.6');
    const card = (i: number) => {
      const {
        product: { title, ...product },
        contactName,
        quantity,
        moq,
        leadTimeDays,
        ...rest
      } = option(i);
      return {
        ...rest,
        revisionReview: undefined,
        reviewB: revisionReview.revisionId,
        reviewD: revisionReview.revisionId,
        product,
        uid: 'opt-' + (i + 1),
        mode: i === 1 ? 'EXISTING' : 'NEW',
        supplierId: i === 1 ? externalId : undefined,
        productName: title,
        industrialCluster: '',
        establishedYear: '',
        factoryScale: '',
        certificationsSummary: '',
        sourceNotes: {},
        source1688Url: '',
        websiteUrl: '',
        supplierContactName: contactName,
        supplierContactPhone: '',
        businessLicenseFileId: null,
        businessLicenseName: '',
        businessCardFileId: null,
        businessCardName: '',
        legalVerificationConfirmed: false,
        quantityRaw: String(quantity),
        moqRaw: String(moq),
        leadTimeDaysRaw: String(leadTimeDays),
        tieredPrices: [],
        quoteAttachmentFileIds: [],
        quoteFileNames: [],
      };
    };
    const channels = {
      sourcingChannelsUsed: ['1688', 'ALIBABA', 'INTERNAL_DB'],
      cnResultNotes: 'QA 3500 K',
    };
    const draft = { cards: (handoffOnly ? [0] : [0, 1, 2, 3, 4]).map(card), active: 'opt-1' };
    await cn.api(
      task + '/progress',
      { expectedVersion: (await taskRead()).version, ...channels, draft },
      200,
      'PATCH',
    );
    const back = await login(qa.cn);
    const verifyReturn = await guardChina(back.page, site);
    await visit(back.page, task);
    if (handoffOnly) {
      await companyHandoff(
        back.page,
        vn.page,
        cn.api,
        path,
        shareCompany ? buyer.page : undefined,
        concurrent,
      );
      if (concurrent) {
        retained = buyer.page;
        buyers.push(retained);
      }
      verifyReturn();
      return;
    }
    expect(
      (await back.api<{ task: { draft: { cards: unknown[] } } }>(task)).task.draft.cards,
    ).toHaveLength(5);
    const progress = back.page.getByTestId('cn-comparison').locator('section');
    await expect(progress.first()).toContainText('100%');
    await shot(progress.nth(1), 'AT06-cards');
    const active = back.page.getByTestId('cn-supplier-option-card-1');
    const price = active.getByLabel(/人民币单价 CNY/);
    await expect(active.getByTestId('cn-check-price')).toBeChecked();
    await price.fill('4.80');
    await expect(active.getByTestId('cn-check-price')).not.toBeChecked();
    await expect(active.getByTestId('cn-check-terms')).toBeChecked();
    await expect(active).toContainText('48,000');
    await expect(progress.first()).toContainText('75%');
    await expect(progress.nth(2)).toContainText('100%');
    await expect(active).toContainText('65%');
    await shot(progress.first(), 'AT07-price');
    await active
      .getByRole('button', { name: /添加阶梯区间/ })
      .first()
      .click();
    await active.getByPlaceholder('单价 CNY (¥)').fill('4,50');
    await active.getByRole('button', { name: /应用阶梯价/ }).click();
    await expect(active).toContainText('45,000');
    await active.getByTestId('cn-check-price').check();
    const submit = async (options: object[], status: number, remainingDraft?: object) =>
      cn.api(
        task + '/submit-results',
        { expectedVersion: (await taskRead()).version, ...channels, options, remainingDraft },
        status,
      );
    const tiers = [
      { minQty: 100, maxQty: 9999, unitPriceCny: '4.80' },
      { minQty: 10000, unitPriceCny: '4.50' },
    ];
    for (const input of [
      { quantity: 99 },
      { tieredPrices: tiers.slice(0, 1) },
      { tieredPrices: [{ ...tiers[0], maxQty: 10000 }, tiers[1]] },
      { tieredPrices: tiers, unitPriceCny: '4.80' },
      { preliminaryPayment: { mode: 'DEPOSIT', depositPercent: '35' } },
    ])
      await submit([{ ...option(0), ...input }], 400);
    await submit(
      [
        {
          ...option(0),
          fulfillment: { sample: { available: true }, documents: { available: true } },
        },
      ],
      400,
    );
    await submit(
      [
        {
          ...option(1),
          specMatchStatus: 'EXACT_MATCH',
          specDiffNotes: '',
          product: { ...option(1).product, alternative: '' },
        },
      ],
      422,
    );
    expect((await taskRead()).submittedQuotes).toHaveLength(0);
    await back.page.getByTestId('cn-compare').click();
    const compare = back.page.getByRole('dialog');
    for (const value of ['45,000', '41,800', '47,200']) await expect(compare).toContainText(value);
    await shot(compare, 'AT08-compare');
    await capturePair(back.page, '12-cn-compare', compare);
    await back.page.keyboard.press('Escape');
    // F17: the sticky comparison panel must leave the whole submit button clickable.
    const handoffButton = back.page.locator('footer:has([data-testid="cn-preview"]) button').last();
    await handoffButton.scrollIntoViewIfNeeded();
    await handoffButton.click({ trial: true });
    await expect
      .poll(() =>
        handoffButton.evaluate((button) => {
          const { left, top, width, height } = button.getBoundingClientRect();
          return [0.05, 0.5, 0.95].every((x) =>
            button.contains(document.elementFromPoint(left + width * x, top + height / 2)),
          );
        }),
      )
      .toBe(true);
    await back.page.getByTestId('cn-preview').click();
    await expect(compare).toContainText('BD-5E');
    await shot(compare, 'TQ22-preview');
    await back.page.keyboard.press('Escape');
    await submit([option(1), { ...option(1), linkedOption: 0, model: 'bd-5e' }], 409);
    await submit([option(1)], 409);
    await expect(back.page.getByTestId('cn-result-notes')).toHaveValue('QA 3500 K');
    await expect(back.page.getByTestId('cn-batch-select').first()).not.toBeChecked();
    const first = {
      expectedVersion: (await taskRead()).version,
      ...channels,
      options: [
        option(0),
        {
          ...option(1),
          existingWarehouseSupplierId: externalId,
          sourceChannel: 'DIRECT_RECONTACT',
        },
        option(2),
      ],
      remainingDraft: { ...draft, cards: draft.cards.slice(3), active: 'opt-4' },
    };
    const sendBatch = () =>
      cn.page.request.post('http://api:3000/api/v1' + task + '/submit-results', {
        headers: { Authorization: 'Bearer ' + cn.token },
        data: first,
      });
    const results = await Promise.all([sendBatch(), sendBatch()]);
    expect(results.map((r) => r.status()).sort()).toEqual([200, 409]);
    expect((await factory()).quotes.map((q) => q.unitPriceCny)).toEqual(
      expect.arrayContaining(['4.6', '4.18']),
    );
    expect((await taskRead()).draft.cards).toHaveLength(2);
    expect((await taskRead()).submittedQuotes).toHaveLength(3);
    await submit([{ ...option(1), model: 'bd-5e' }], 409);
    await submit([option(3), option(4)], 200);

    type Row = {
      id: string;
      position: number;
      handoffRevision: {
        id: string;
        version: number;
        pending: { id: string } | null;
        history: { before: string; after: string }[];
      };
      reviewFiles: { id: string; sequence: number; decision: string }[];
      approval: { token: string; approved?: { mediaFileIds: string[] } };
      unitPriceCny: string;
      warrantyTerms: string;
    };
    const rows = () => vn.api<Row[]>(path + '/proposal-candidates');
    const get = async (i: number) => (await rows()).find((q) => q.position === i)!;
    const handoff = (actor: typeof vn, data: object, status = 201) =>
      actor.api(thread + '/handoff', data, status);
    const revisionId = (await get(0)).handoffRevision.id;
    await handoff(vn, {
      action: 'request',
      revisionId,
      field: 'warrantyTerms',
      reason: 'Xác nhận lại bảo hành',
    });
    await handoff(cn, {
      action: 'confirm',
      revisionId,
      issueId: (await get(0)).handoffRevision.pending!.id,
      confirmed: true,
      field: 'warrantyTerms',
      value: '30 tháng',
      reason: 'Bảo hành mới',
      checked: ['terms'],
    });
    expect((await get(0)).handoffRevision.history[0]).toMatchObject({
      before: '12 tháng',
      after: '30 tháng',
    });
    await visit(vn.page, path);
    const salesView = async () => {
      await vn.page.locator('#tab-optionsTab').click();
      await expect(vn.page.locator('#rfq-options')).toContainText('MOQ');
    };
    await salesView();
    const banner = vn.page.locator('#rfq-options fieldset').first();
    await shot(banner.locator('div').first(), 'AT09-return');
    await capturePair(vn.page, '06-vn-return', banner);
    const buyerPath = '/sourcing-requests/' + id + '/proposals',
      rfq = '/buyer/rfqs/' + id;
    type Published = {
      id: string;
      optionCode: string;
      displayUnitPriceVnd: string;
      boardVersion: number;
      mediaFileIds: string[];
      moq: number;
    };
    const visible = () => buyer.api<Published[]>(buyerPath);
    const salesOffer = (q: Row, priceCny = '5', moq = option(q.position).moq) => ({
      quoteId: q.id,
      priceCny,
      exchangeRate: '3980',
      terms: {
        confirmed: true,
        moq,
        leadTimeDays: option(q.position).leadTimeDays,
        incoterms: option(q.position).incoterms,
        deliveryConditions: 'Giao tại cảng',
        paymentTerms: 'Thanh toán khi nhận hàng',
        warrantyTerms: q.warrantyTerms,
      },
      notes: '',
      specs: [],
      ...(q.position === 1 ? { mediaFileIds: originalFiles.map((f) => f.id) } : {}),
    });
    const publish = async (indices: number[]) => {
      const data = await approve(
        vn.api,
        path,
        await Promise.all(indices.map(async (i) => salesOffer(await get(i)))),
      );
      await vn.api(path + '/proposals', data, 201);
      await vn.api(path + '/proposals', data, 409);
    };
    const decide = async (q: Row, fileId: string, share: boolean) => {
      const file = q.reviewFiles.find((f) => f.id === fileId)!;
      const target = path + '/quotes/' + q.id + '/materials/' + fileId;
      const proof = share ? await inspect(vn, target) : undefined;
      await vn.api(target + '/review', {
        decision: share ? 'SHARED' : 'INTERNAL',
        sequence: file.sequence,
        proof,
        checks: share
          ? { contact: true, cost: true, source: true, identity: true, internal: true }
          : undefined,
      });
    };
    for (const f of originalFiles) await decide(await get(1), f.id, true);
    await vn.api(
      path + '/proposal-preview',
      { reviewed: true, options: [salesOffer(await get(0), '')] },
      400,
    );
    await publish([0, 1, 2]);
    expect(await visible()).toHaveLength(3);
    if (acceptance) {
      await vn.page.reload();
      await salesView();
      await capturePair(vn.page, '13-vn-partial');
    }
    const time = (await detail()).intakeSheet;
    expect(time.proposalsPublishedAt).toBeTruthy();
    await publish([3]);
    expect(await visible()).toHaveLength(4);
    await publish([4]);
    expect((await detail()).intakeSheet).toMatchObject({
      proposalsPublishedAt: time.proposalsPublishedAt,
      sla: { slaDueAt: time.sla.slaDueAt },
    });
    const before = await visible();
    expect(before).toHaveLength(5);
    expect(before[0].displayUnitPriceVnd).toBe('19900');
    expect(JSON.stringify(before)).not.toMatch(
      /wechat|1688|supplierId|sourceChannel|"unitPriceCny"|QA 3500/i,
    );
    await visit(buyer.page, rfq);
    const matrix = buyer.page.getByRole('table').filter({ hasText: '199.000.000' }).first();
    await shot(matrix, 'AT10-published');
    await capturePair(
      buyer.page,
      '08-buyer-proposals',
      buyer.page
        .getByText(/199.000.000/)
        .filter({ visible: true })
        .first(),
    );
    await vn.page.reload();
    await salesView();
    await expect(vn.page.getByRole('button', { name: /Mở Deal Room/ })).toHaveCount(0);
    const checks = { company: true, product: true, pricing: true, security: true };
    const revision = async (i: number, fields: object, status = 201) =>
      handoff(
        cn,
        {
          action: 'confirm',
          confirmed: true,
          revisionId: (await get(i)).handoffRevision.id,
          reason: 'Cập nhật từ nhà máy',
          ...fields,
        },
        status,
      );
    const update = async (
      i: number,
      price: string,
      moq?: number,
      extraSpecs: { name: string; value: string }[] = [],
    ) => {
      const q = await get(i);
      await vn.api(
        path + '/proposal-update-approvals',
        {
          token: q.approval.token,
          option: { ...salesOffer(q, price, moq), mediaFileIds: undefined },
          extraSpecs,
          checks,
        },
        201,
      );
      const ready = await get(i);
      return { quoteId: q.id, token: ready.approval.token, confirmed: true };
    };
    const sendUpdate = (command: object, status = 201) =>
      vn.api(path + '/proposal-updates', command, status);
    await revision(0, { field: 'unitPriceCny', value: '4.50', checked: ['price'] }, 422);
    await revision(0, { field: 'unitPriceCny', value: '5.25', checked: ['price'] });
    const priceChange = await update(0, '6.30');
    expect(await visible()).toEqual(before);
    await vn.page.reload();
    await salesView();
    const preview = vn.page.getByRole('button', { name: 'Gửi riêng bản cập nhật' });
    if (!(await preview.isVisible()))
      await vn.page.locator('[aria-controls="offer-' + priceChange.quoteId + '"]').click();
    await preview.click();
    await expect(vn.page.getByRole('button', { name: 'Xác nhận gửi khách' })).toBeVisible();
    expect(await visible()).toEqual(before);
    await capturePair(
      vn.page,
      '07-vn-preview',
      vn.page.getByRole('table').filter({ hasText: 'Khách đã nhận' }).first(),
    );
    await vn.page.getByRole('button', { name: 'Xác nhận gửi khách' }).click();
    await expect.poll(async () => (await visible())[0].displayUnitPriceVnd).toBe('25074');
    await sendUpdate(priceChange, 409);
    const updated = await visible();
    expect(updated[0].displayUnitPriceVnd).toBe('25074');
    await buyer.page.reload();
    await shot(
      buyer.page.getByRole('table').filter({ hasText: '250.740.000' }).first(),
      'AT11-price',
    );
    await capturePair(
      buyer.page,
      '11-buyer-update',
      buyer.page
        .getByText(/250.740.000/)
        .filter({ visible: true })
        .first(),
    );
    const added = [
      { id: await upload(cn), name: 'new.png', group: 'photo' },
      { id: await upload(cn, 'video/mp4'), name: 'packing.mp4', group: 'video' },
      { id: await upload(cn, 'application/pdf'), name: 'internal.pdf', group: 'catalog' },
    ];
    await revision(1, {
      field: 'productSpec',
      specIndex: 1,
      value: '1050 lm',
      checked: ['specs', 'terms'],
      additional: [
        { field: 'warrantyTerms', value: '24 tháng' },
        { field: 'productSpec', specName: 'Đóng gói', value: '12 cái/hộp' },
        ...added.map((file) => ({ field: 'productFiles', file, value: file.id })),
      ],
    });
    for (const f of added) await decide(await get(1), f.id, f.group !== 'catalog');
    await vn.page.reload();
    await salesView();
    const reviewRow = await get(1);
    const section = vn.page.locator('#offer-' + reviewRow.id).locator('..');
    if (!(await section.locator('input[name=warrantyTerms]').isVisible()))
      await vn.page.locator('[aria-controls="offer-' + reviewRow.id + '"]').click();
    const warranty = section.locator('input[name=warrantyTerms]');
    await section.getByRole('checkbox', { name: 'Đã xác nhận giá bán và điều kiện' }).check();
    await warranty.fill('36 tháng');
    await expect(
      section.getByRole('checkbox', { name: 'Đã xác nhận giá bán và điều kiện' }),
    ).not.toBeChecked();
    await expect(
      section.getByRole('button', { name: 'Duyệt cập nhật', exact: true }),
    ).toBeDisabled();
    await warranty.fill('24 tháng');
    const more = await update(1, '6', undefined, [
      { name: 'Quang thông', value: '1050 lm' },
      { name: 'Đóng gói', value: '12 cái/hộp' },
    ]);
    expect(await visible()).toEqual(updated);
    await sendUpdate(more);
    const files = (await visible())[1].mediaFileIds;
    expect([...files].sort()).toEqual(
      [...originalFiles, ...added.slice(0, 2)].map((x) => x.id).sort(),
    );
    expect((await visible())[1].displayUnitPriceVnd).toBe('23880');
    await buyer.page.reload();
    await shot(
      buyer.page.getByRole('table').filter({ hasText: '238.800.000' }).first(),
      'AT12-update',
    );
    const replacement = { ...photo, id: await upload(cn), replaceId: photo.id };
    await revision(1, {
      field: 'productFiles',
      file: replacement,
      value: replacement.id,
      checked: ['specs'],
    });
    const replaced = await get(1);
    expect(replaced.reviewFiles.find((f) => f.id === replacement.id)?.decision).toBe('PENDING');
    await decide(replaced, replacement.id, false);
    await decide(await get(1), replacement.id, true);
    await sendUpdate(await update(1, '6'));
    const changed = (await visible())[1].mediaFileIds;
    expect(changed).not.toContain(photo.id);
    expect(changed).toContain(replacement.id);
    await revision(1, { field: 'moq', value: '600', checked: ['price'] });
    await sendUpdate(await update(1, '6', 600));
    const board = await visible();
    expect(board[1].moq).toBe(600);
    expect(board[2]).toEqual({ ...before[2], boardVersion: board[0].boardVersion });
    const history = await vn.api<{
      boards: unknown[];
      versions: { changes: unknown[]; fileChanges: unknown[] }[];
    }>(path + '/proposal-history');
    expect(history.boards).toHaveLength(7);
    expect(history.versions.flatMap((v) => v.changes)).toContainEqual({
      key: 'moq',
      before: '500',
      after: '600',
    });
    expect(JSON.stringify(history.versions.flatMap((v) => v.fileChanges))).toContain('lamp.png');
    await revision(1, { field: 'moq', value: '700', checked: ['price'] });
    const held = await update(1, '6', 700);
    await handoff(vn, {
      action: 'request',
      revisionId: (await get(1)).handoffRevision.id,
      field: 'warrantyTerms',
      reason: 'Kiểm tra lại bảo hành',
    });
    await sendUpdate(held, 409);
    expect(await visible()).toEqual(board);
    await buyer.page.reload();
    await shot(
      buyer.page.getByRole('table').filter({ hasText: '238.800.000' }).first(),
      'AT13-moq',
    );
    await old.api(path + '/proposal-history', undefined, 403);
    await buyer.api(path + '/proposal-history', undefined, 403);
    await buyer.api(
      buyerPath + '/' + before[2].id + '/select',
      { boardVersion: before[2].boardVersion },
      409,
    );
    await buyer.page.setViewportSize({ width: 360, height: 800 });
    await buyer.page.reload();
    await shot(
      buyer.page.getByRole('region').filter({ hasText: '250.740.000' }).last(),
      'AT16-mobile',
    );

    const outsider = await login(await qa.user('buyer'));
    await outsider.api(buyerPath, undefined, 404);
    await wrong.api(thread, undefined, 403);
    await old.api(path + '/proposal-candidates', undefined, 403);
    const admin = await login(qa.admin);
    const teams = '/admin/sourcing-teams';
    const members = (await admin.api<{ staff: { id: string; updatedAt: string }[] }>(teams)).staff;
    await admin.api(
      teams + '/members/' + cn.id,
      { codes: ['CN02'], updatedAt: members.find((x) => x.id === cn.id)!.updatedAt },
      200,
      'PUT',
    );
    await cn.api(task, undefined, 403);
    await cn.api(task + '/attachments/' + links[0] + '/download', undefined, 403);
    await cn.page.reload();
    await expect(cn.page.getByTestId('cn-summary')).toHaveCount(0);
    await shot(
      cn.page.getByText(/没有权限|无权|权限不足|无访问权限|没有访问|权限/).first(),
      'AT14-denied',
    );
    await capturePair(cn.page, '09-cn-denied');
    verifyChina();
    verifyReturn();
    await visit(buyer.page, '/buyer/notifications');
    const notice = buyer.page
      .locator('main li button')
      .filter({ hasText: /phương án/i })
      .first();
    await shot(notice, 'AT15-notice');
    await notice.click();
    await expect(buyer.page).toHaveURL(site + '/app' + rfq + '?option=02');
    await expect(buyer.page.locator('[data-notice-target]').first()).toBeVisible();
    const legacy = await qa.legacyRequest();
    for (const width of [1440, 360]) {
      await vn.page.setViewportSize({ width, height: 900 });
      for (const [kind, request] of [
        ['legacy', legacy.id],
        ['new', id],
      ]) {
        await visit(vn.page, '/staff/vn-intake/' + request);
        const pair = vn.page.locator('[data-pair=product]');
        await expect(pair).toBeVisible();
        for (const lang of ['vi', 'zh', 'en']) {
          await vn.page.locator('#cvc-locale-select:visible').first().selectOption(lang);
          await expect(vn.page.locator('html')).toHaveAttribute('lang', lang);
          await expect(pair).toContainText(title);
          expect(
            await vn.page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
          await shot(pair, 'AT16-' + kind + '-' + width + '-' + lang);
        }
      }
    }
  } finally {
    if (retained) {
      for (const ctx of browser.contexts()) if (ctx !== retained.context()) await ctx.close();
    }
  }
}
