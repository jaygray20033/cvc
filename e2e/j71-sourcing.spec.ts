import { randomUUID } from 'node:crypto';

import {
  type BrowserContext,
  chromium,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test';

import { createJourney } from '../apps/api/test/j71-fixture';

// Local Docker only. In the matching Playwright image on the web container's
// network namespace, start "playwright run-server --port 39271 --host 0.0.0.0"
// without publishing that port. Inside the API container run from /work:
// RUN_J71=1 pnpm exec playwright test e2e/j71-sourcing.spec.ts --output=/tmp/j71-results
// Neither the API nor the browser is mocked. Stop the private server after the run.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.skip(process.env.RUN_J71 !== '1', 'Local cvc-j22 QA stack only');
const site = 'http://127.0.0.1:5173';
const root = 'http://api:3000/api/v1';
// J7.3: only capture selected QA widgets. Never capture login, claim, invite or full pages.
const evidence = process.env.RUN_J73 === '1';
// Only for a production build pointed at the disposable DB, with synthetic messages.
const chatTranslations = process.env.RUN_J715 === '1';
async function capture(widget: Locator, name: string, mask: Locator[] = []) {
  if (!evidence) return;
  for (const field of mask) await expect(field.first()).toBeVisible();
  await widget.screenshot({
    path: test.info().outputPath(name + '.png'),
    animations: 'disabled',
    mask,
    maskColor: '#475569',
  });
}

function client(context: BrowserContext, token?: string) {
  return async function call<T = unknown>(
    path: string,
    data?: unknown,
    expected = 200,
    method = data === undefined ? 'GET' : 'POST',
  ): Promise<T> {
    const res = await context.request.fetch(root + path, {
      method,
      data,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        'Idempotency-Key': randomUUID(),
      },
      failOnStatusCode: false,
      timeout: 45000,
    });
    if (res.status() !== expected) {
      const code = (await res.json().catch(() => ({}))) as { code?: string };
      throw new Error(
        method +
          ' ' +
          path.split('?')[0] +
          ' expected ' +
          expected +
          ' received ' +
          res.status() +
          ' ' +
          (code.code ?? ''),
      );
    }
    return res.json() as Promise<T>;
  };
}

test('J7.1 registered and guest suppliers complete two support cycles with real homepage unread state', async () => {
  test.setTimeout(540000);
  const browser = await chromium.connect('ws://web:39271');
  try {
    if (evidence)
      test.info().annotations.push({ type: 'Chromium', description: browser.version() });
    const qa = await createJourney();
    try {
      async function tab(width = 1280) {
        const context = await browser.newContext({
          locale: 'vi-VN',
          viewport: { width, height: 900 },
        });
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === site ? route.continue() : route.abort(),
        );
        const page = await context.newPage();
        page.setDefaultTimeout(60000);
        return page;
      }
      async function signIn(user: typeof qa.buyer) {
        const page = await tab();
        const login = await client(page.context())<{ accessToken: string; refreshToken: string }>(
          '/auth/login',
          { email: user.email, password: user.password },
        );
        const api = client(page.context(), login.accessToken);
        expect((await api<{ id: string }>('/me')).id).toBe(user.id);
        await page.addInitScript((refresh) => {
          if (!sessionStorage.getItem('cvc.session.refresh'))
            sessionStorage.setItem('cvc.session.refresh', refresh);
        }, login.refreshToken);
        return { api, page };
      }
      const buyer = await signIn(qa.buyer);
      const sales = await signIn(qa.sales);
      const lead = await signIn(qa.lead);
      const cn = await signIn(qa.cn);
      const member = await signIn(qa.supplier);
      const guestPage = await tab(360);
      async function notices(account: typeof sales, event: string, key: string, id: string) {
        const { items } = await account.api<{
          items: { event: string; data: Record<string, unknown> | null }[];
        }>('/notifications?limit=30');
        return items.filter((n) => n.event === event && n.data?.[key] === id).length;
      }
      const unread = async () =>
        (await buyer.api<{ dealCount: number }>('/support/unread-summary')).dealCount;
      const enter = async (page: Page, path: string) =>
        page.goto(site + path, { waitUntil: 'domcontentloaded', timeout: 120000 });
      async function send(page: Page, body: string) {
        const box = page.locator('textarea[name="body"]:visible');
        await box.fill(body);
        await box.locator('xpath=ancestor::form').locator('button[type=submit]').click();
        await expect(box).toHaveValue('');
      }
      for (const guest of [false, true]) {
        const mode = guest ? 'guest' : 'registered';
        await test.step(mode + ' supplier from RFQ to closure', async () => {
          const title = 'LED ' + qa.tag + ' ' + mode;
          const { id, requestNo } = await buyer.api<{ id: string; requestNo: string }>(
            '/sourcing-requests',
            {
              title,
              quantity: 200,
              categoryId: qa.categoryId,
              contactEmail: qa.buyer.email,
            },
            201,
          );
          const path = '/staff/vn-intake/' + id;
          const claimed = await sales.api<{ intakeSheet: { version: string } }>(
            path + '/claim',
            {},
          );
          const timing = await sales.api<{ createdAt: string; slaDueAt: string }>(
            '/admin/sourcing-requests/' + id,
          );
          expect(Date.parse(timing.slaDueAt) - Date.parse(timing.createdAt)).toBe(48 * 3_600_000);
          await sales.api(
            path,
            {
              expectedVersion: claimed.intakeSheet.version,
              normalizedProductNameVi: title,
              normalizedProductNameZh: '灯具 ' + qa.tag,
              confirmedCategoryId: qa.categoryId,
              targetCnTeamCode: 'CN01',
              normalizedSpecs: [
                {
                  key: 'power',
                  labelVi: 'Công suất',
                  labelZh: '功率',
                  valueVi: '200W',
                  valueZh: '200W',
                },
              ],
              normalizedQuantity: 200,
              normalizedUnit: '个',
              checklistState: {
                hasClearProductAndCategory: true,
                hasSufficientSpecsOrSample: true,
                hasConfirmedPurchaseDemand: true,
                hasReviewedFiles: true,
                hasProtectedCustomerData: true,
              },
            },
            200,
            'PATCH',
          );
          const dispatch = await sales.api<{ dispatchedTask: { id: string } }>(
            path + '/dispatch-cn',
            {
              expectedVersion: (await sales.api<{ intakeSheet: { version: string } }>(path))
                .intakeSheet.version,
            },
          );
          const task = '/staff/cn-sourcing/' + dispatch.dispatchedTask.id;
          await lead.api(path);
          await enter(lead.page, '/app' + path);
          await expect(lead.page.getByText(requestNo, { exact: true }).first()).toBeVisible();
          await cn.api(path, undefined, 403);
          const ticket = await cn.api(task);
          expect(JSON.stringify(ticket).includes(qa.buyer.email)).toBe(false);
          await enter(cn.page, '/app' + task);
          await expect(cn.page.getByText(requestNo, { exact: true }).first()).toBeVisible();
          const accepted = cn.page.waitForResponse((res) => res.url().endsWith(task + '/accept'));
          await cn.page
            .getByRole('button', { name: /接单处理/ })
            .first()
            .click();
          expect((await accepted).status()).toBe(200);
          const image = await cn.page.screenshot({ clip: { x: 0, y: 0, width: 20, height: 20 } });
          const file = await cn.api<{ fileId: string; uploadUrl: string }>('/files/presign', {
            purpose: 'general',
            mime: 'image/png',
            sizeBytes: image.length,
          });
          expect(new URL(file.uploadUrl).hostname).toBe('127.0.0.1');
          expect(
            (
              await cn.page.request.put(file.uploadUrl, {
                headers: { 'Content-Type': 'image/png' },
                data: image,
                maxRedirects: 0,
              })
            ).ok(),
          ).toBe(true);
          await cn.api('/files/' + file.fileId + '/confirm', {});
          await expect
            .poll(
              async () =>
                (await cn.api<{ scanStatus: string }>('/files/' + file.fileId)).scanStatus,
              { timeout: 20000 },
            )
            .toBe('CLEAN');
          const product = {
            title: '灯具',
            values: ['200W'],
            confirmed: true,
            brand: '',
            alternative: '',
            link: '',
            files: [{ id: file.fileId, name: 'lamp.png', group: 'photo' }],
          };
          await cn.api(task + '/submit-results', {
            expectedVersion: (await cn.api<{ task: { version: string } }>(task)).task.version,
            sourcingChannelsUsed: ['INTERNAL_DB', '1688'],
            options: [
              {
                product,
                sourceChannel: 'INTERNAL_DB',
                existingWarehouseSupplierId: qa.factoryId,
                unit: 'pcs',
                moq: 1,
                taxIncluded: false,
                incoterms: 'EXW',
                leadTimeDays: 15,
                deliveryPlace: 'Shanghai',
                manualReview: {
                  checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'],
                },
                fulfillment: {
                  sample: { available: true },
                  packaging: { available: true },
                  documents: { available: true },
                },
                preliminaryPayment: { mode: 'UNCONFIRMED' },
                validUntil: '2099-12-31',
                unitPriceCny: '11.11',
                quantity: 200,
              },
              {
                product,
                sourceChannel: '1688',
                companyType: 'MANUFACTURER',
                companyAddress: '古镇12',
                mainProducts: 'LED',
                province: '广东',
                city: '中山',
                contactName: '王',
                contactWechat: 'wx-test',
                unifiedSocialCreditCode: (
                  'Q' +
                  mode[0] +
                  qa.tag.replace(/[^a-z0-9]/gi, '').slice(-16)
                ).padEnd(18, 'A'),
                legalNameZh: '灯具厂 ' + qa.tag + ' ' + mode,
                unit: 'pcs',
                moq: 1,
                taxIncluded: false,
                incoterms: 'EXW',
                leadTimeDays: 15,
                deliveryPlace: 'Shanghai',
                manualReview: {
                  checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'],
                },
                fulfillment: {
                  sample: { available: true },
                  packaging: { available: true },
                  documents: { available: true },
                },
                preliminaryPayment: { mode: 'UNCONFIRMED' },
                validUntil: '2099-12-31',
                unitPriceCny: '12.02',
                quantity: 200,
              },
            ],
          });
          const quotes = await sales.api<{ id: string; sourceChannel: string }[]>(
            path + '/proposal-candidates',
          );
          expect(quotes).toHaveLength(2);
          quotes.sort((a, b) => a.sourceChannel.localeCompare(b.sourceChannel));
          await sales.api(
            path + '/proposals',
            {
              reviewed: true,
              options: quotes.map((q, i) => ({
                quoteId: q.id,
                priceCny: i ? '18' : '16',
                exchangeRate: '3500',
                terms: {
                  confirmed: true,
                  moq: 1,
                  leadTimeDays: 15,
                  incoterms: 'FOB',
                  deliveryConditions: 'Giao tại cảng',
                  paymentTerms: 'Thanh toán khi nhận hàng',
                  warrantyTerms: '12 tháng',
                } as const,
                notes: '',
                specs: [],
              })),
            },
            201,
          );
          const choices = '/sourcing-requests/' + id + '/proposals';
          await expect
            .poll(() => notices(buyer, 'sourcing.proposals_published', 'requestId', id))
            .toBe(1);
          const offers =
            await buyer.api<{ id: string; boardVersion: number; optionCode: string }[]>(choices);
          expect(offers).toHaveLength(2);
          const selected = quotes.findIndex(
            (q) => q.sourceChannel === (guest ? '1688' : 'INTERNAL_DB'),
          );
          expect(selected).toBeGreaterThanOrEqual(0);
          const select = choices + '/' + offers[selected].id + '/select';
          const selection = { boardVersion: offers[selected].boardVersion };
          const deal = await buyer.api<{ dealRoomId: string; orderId: string }>(select, selection);
          expect(await buyer.api(select, selection)).toEqual(deal);
          const room = '/deal-rooms/' + deal.dealRoomId;
          async function sendAcrossReconnect(page: Page, body: string, lang: 'vi' | 'zh') {
            await test.step(
              'J7.2 ' + lang + ' chat at 360/1280 px and offline delivery',
              async () => {
                const box = page.getByRole('textbox', {
                  name: lang === 'vi' ? 'Nhập tin nhắn' : '输入消息',
                  exact: true,
                });
                const form = box.locator('xpath=ancestor::form');
                const submit = form.locator('button[type=submit]');
                const viewport = page.viewportSize()!;
                for (const width of [viewport.width === 360 ? 1280 : 360, viewport.width]) {
                  await page.setViewportSize({ width, height: viewport.height });
                  await expect(box).toBeVisible();
                  await expect(submit).toBeVisible();
                  await expect
                    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
                    .toBeLessThanOrEqual(width);
                }
                const copies = async () => {
                  const history = await buyer.api<{ messages: { body: string }[] }>(
                    room + '/messages',
                  );
                  return history.messages.filter((m) => m.body === body).length;
                };
                // Browser offline mode leaves the separate APIRequestContext online.
                await page.context().setOffline(true);
                try {
                  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
                  await box.fill(body);
                  await submit.click();
                  await expect(form.getByRole('status')).toHaveText(
                    lang === 'vi' ? 'Chờ có mạng để gửi…' : '网络恢复后将自动发送…',
                  );
                  await expect(box).toHaveValue(body);
                  await expect(submit).toBeDisabled();
                  expect(await copies()).toBe(0);
                  await capture(form, 'offline-' + lang);
                } finally {
                  await page.context().setOffline(false);
                }
                await expect(box).toHaveValue('', { timeout: 30000 });
                await expect(form.getByRole('status')).toHaveCount(0);
                expect(await copies()).toBe(1);
              },
            );
          }
          const vendorRoom = guest ? '/guest/deals/' + deal.dealRoomId : room;
          const vendorPage = guest ? guestPage : member.page;
          let vendor = member.api;
          let invitation: string | undefined;
          if (guest) {
            const invite = await sales.api<{ path: string; pin: string }>(
              room + '/guest-invite',
              { withPin: true },
              201,
            );
            invitation = invite.path.split('/').pop();
            await enter(guestPage, invite.path);
            await guestPage.locator('input[name=name]').fill('李明');
            await guestPage.locator('input[name=pin]').fill(invite.pin);
            await guestPage.locator('button[type=submit]').click();
            await guestPage.waitForURL('**/guest/deal/session');
            const session = await guestPage.evaluate(
              () =>
                JSON.parse(sessionStorage.getItem('cvc:guest-room') ?? 'null') as {
                  token: string;
                  roomId: string;
                },
            );
            expect(session.roomId).toBe(deal.dealRoomId);
            vendor = client(guestPage.context(), session.token);
            await client(guestPage.context())(
              '/guest/deals/claim',
              { name: '李明', token: invitation, pin: invite.pin },
              403,
            );
            await member.api(room + '/messages', undefined, 404);
          } else {
            await enter(member.page, '/app/supplier/orders/' + deal.orderId);
          }
          const hello = chatTranslations
            ? '样品已经准备好了，可以在 3 天内发货。'
            : '样品已准备 ' + mode;
          await enter(sales.page, '/app' + path);
          await expect(sales.page.getByText(requestNo, { exact: false }).first()).toBeVisible();
          if (guest) await sendAcrossReconnect(vendorPage, hello, 'zh');
          else await send(vendorPage, hello);
          await expect.poll(unread).toBe(1);
          await enter(buyer.page, '/');
          const inbox = buyer.page.getByRole('button', { name: /Tin nhắn \(1 chưa đọc\)/ }).first();
          await inbox.click();
          const link = buyer.page
            .getByRole('link', { name: /Deal Room/ })
            .filter({ hasText: hello });
          await expect(link).toHaveAttribute(
            'href',
            '/app/buyer/orders/' + deal.orderId + '?tab=deal',
          );
          expect(await unread()).toBe(1);
          if (!guest && evidence) {
            const panel = link.locator('xpath=ancestor::section[1]');
            await expect(panel.getByRole('listitem')).toHaveCount(1);
            await capture(panel, 'inbox-vi', [link.locator('.truncate'), link.locator('p span')]);
          }
          await link.click();
          await expect(buyer.page.getByText(hello, { exact: true }).first()).toBeVisible();
          await expect.poll(unread).toBe(0);
          const response = chatTranslations
            ? 'Vui lòng báo giá cho 200 chiếc đèn.'
            : 'Đã nhận mẫu ' + mode;
          if (guest) await send(buyer.page, response);
          else await sendAcrossReconnect(buyer.page, response, 'vi');
          await expect(vendorPage.getByText(response, { exact: true }).first()).toBeVisible({
            timeout: 30000,
          });
          if (chatTranslations) {
            const { messages } = await buyer.api<{
              messages: { id: string; body: string; translations: unknown[] }[];
            }>(room + '/messages');
            for (const [page, original, target, qty] of [
              [buyer.page, hello, 'vi', '3'],
              [vendorPage, response, 'zh', '200'],
            ] as const) {
              const msg = messages.find((m) => m.body === original)!;
              expect(msg.translations).toHaveLength(0);
              const article = page
                .getByText(original, { exact: true })
                .locator('xpath=ancestor::article[1]');
              const action = article.getByRole('button', {
                name: /Dịch sang tiếng|翻译成|Translate to/,
              });
              const endpoint = '/messages/' + msg.id + '/translate?lang=' + target;
              const url = guest && target === 'zh' ? vendorRoom + endpoint : endpoint;
              const result = page.waitForResponse(
                (r) => r.url().endsWith(url) && r.request().method() === 'POST',
                { timeout: 55000 },
              );
              await action.click();
              const res = await result;
              expect(res.ok(), mode + ' ' + target + ' ' + res.status()).toBe(true);
              const data = await res.json();
              expect(data).toMatchObject({
                provider: 'free',
                cached: false,
                lang: target,
                originalText: original,
              });
              expect(data.text).toContain(qty);
              expect(data.text).toMatch(target === 'zh' ? /报价|价格|报个价|价钱/u : /mẫu/i);
              expect(data.text).not.toMatch(/⟦|⟧|^\[(vi|zh)\]/);
              await expect(article.locator('p[lang="' + target + '"]')).toHaveText(data.text, {
                timeout: 25000,
              });
              await expect(article.getByText(original, { exact: true })).toBeVisible();
              const cached = await (target === 'vi' ? buyer.api : vendor)(
                url,
                {},
                guest && target === 'zh' ? 201 : 200,
              );
              expect(cached).toMatchObject({ cached: true, text: data.text });
              await sales.api(endpoint, {}, 404);
              test.info().annotations.push({ type: mode + ' ' + target, description: data.text });
              await capture(article, 'chat-' + mode + '-' + target, [article.locator('header')]);
            }
          }
          if (chatTranslations) {
            const privateText = 'Liên hệ qa@example.invalid để đặt hàng';
            await send(buyer.page, privateText);
            const vendorMessage = vendorPage
              .getByText(privateText, { exact: true })
              .locator('xpath=ancestor::article[1]');
            await vendorMessage
              .getByRole('button', { name: /Dịch sang tiếng|翻译成|Translate to/ })
              .click();
            await expect(
              vendorMessage.getByText(/thông tin riêng tư|隐私信息|private information/),
            ).toBeVisible();
            await expect(vendorMessage.locator('p[lang]')).toHaveCount(0);
          }
          const calls = new Set<string>();
          for (const attempt of [1, 2]) {
            await sales.api(room + '/messages', undefined, 404);
            const requestButton = vendorPage.getByRole('button', {
              name: /Cần CVC hỗ trợ|请求 CVC 协助|Request CVC support/,
            });
            await requestButton.click();
            const support = room + '/support';
            const getSupport = () => sales.api<{ state: string; callId: string }>(support);
            await expect.poll(async () => (await getSupport()).state).toBe('waiting');
            const { callId } = await getSupport();
            expect(await notices(sales, 'deal.support_requested', 'callId', callId)).toBe(1);
            expect(await notices(lead, 'deal.support_requested', 'callId', callId)).toBe(0);
            calls.add(callId);
            const call = support + '/' + callId;
            await lead.api(call + '/join', {}, 404);
            await sales.page.getByRole('button', { name: 'Nhận hỗ trợ và vào chat' }).click();
            await expect.poll(async () => (await getSupport()).state).toBe('active');
            const chat = await sales.api<{ messages: { body: string }[] }>(room + '/messages');
            expect(chat.messages.some((m) => m.body === hello)).toBe(true);
            const message = 'Hỗ trợ ' + mode + ' ' + attempt;
            await send(sales.page, message);
            for (const page of [vendorPage, buyer.page]) {
              await page.bringToFront();
              const bubble = page.getByText(message, { exact: true }).first();
              await expect(bubble).toBeVisible({ timeout: 30000 });
              await bubble.scrollIntoViewIfNeeded();
              await expect(bubble).toBeInViewport();
            }
            await expect.poll(unread).toBe(0);
            if (attempt === 1 && evidence) {
              const log = vendorPage.getByRole('log');
              await expect(log.getByText(message, { exact: true })).toBeVisible();
              if (guest) {
                const chat = log.locator('xpath=ancestor::div[ul][1]');
                await capture(chat, 'guest-zh', [
                  chat.locator('strong'),
                  chat.locator('h2'),
                  chat.locator('header small'),
                ]);
              } else {
                const cookies = vendorPage.getByRole('button', { name: 'Chỉ dùng thiết yếu' });
                if (await cookies.isVisible()) await cookies.click();
                await capture(log, 'supplier-vi', [log.locator('strong')]);
                const buyerLog = buyer.page.getByRole('log');
                await capture(buyerLog, 'buyer-vi', [buyerLog.locator('strong')]);
              }
            }
            if (attempt === 2) {
              // A possible contact detail stays visible. Only the active coordinator sees the flag.
              const flagged = 'Kiểm tra mã vận đơn 1234567890';
              await send(buyer.page, flagged);
              await expect(vendorPage.getByText(flagged, { exact: true })).toBeVisible();
              await expect(sales.page.getByText(flagged, { exact: true })).toBeVisible();
              const flaggedArticle = sales.page
                .getByText(flagged, { exact: true })
                .locator('xpath=ancestor::article[1]');
              await expect(flaggedArticle.getByText(/Chỉ nội bộ · Tin nhắn/)).toBeVisible();
              for (const page of [vendorPage, buyer.page]) {
                await expect(page.getByText(/Chỉ nội bộ · Tin nhắn|仅内部可见/)).toHaveCount(0);
              }
            }
            await sales.page.getByRole('button', { name: 'Kết thúc hỗ trợ và rời chat' }).click();
            await expect.poll(async () => (await getSupport()).state).toBe('idle');
            await expect(sales.page.locator('textarea[name=body]')).toHaveCount(0);
            await sales.api(room + '/messages', undefined, 404);
            await sales.api(room + '/messages', { body: 'after leave' }, 404);
          }
          expect(calls.size).toBe(2);
          await buyer.api('/orders/' + deal.orderId + '/transition', {
            to: 'CANCELLED',
            reason: 'J7.1 end of isolated QA journey',
          });
          await sales.api(room + '/messages', undefined, 404);
          expect((await buyer.api<{ state: string }>(room + '/support')).state).toBe('closed');
          if (guest) {
            await client(guestPage.context())('/guest/deals/preview', { token: invitation }, 403);
            expect((await vendor<{ readonly: boolean }>(vendorRoom)).readonly).toBe(true);
            await vendor(vendorRoom + '/messages', { body: 'closed' }, 403);
            await vendor(vendorRoom + '/support', { requestKey: randomUUID() }, 403);
            await sales.api(room + '/guest-invite/revoke', {}, 201);
            await vendor(vendorRoom + '/messages', undefined, 403);
          } else {
            await vendor(room + '/support', { requestKey: randomUUID() }, 409);
          }
          await expect.poll(unread).toBe(0);
          await buyer.page.goto('about:blank');
        });
      }
    } finally {
      await qa.close();
    }
  } finally {
    await browser.close();
  }
});
