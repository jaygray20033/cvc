import { chromium, expect, type Page, test } from '@playwright/test';

import { createJourney } from '../apps/api/test/j71-fixture';

test.skip(process.env.RUN_J71 !== '1', 'Isolated Docker RFQ only');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const site = 'http://127.0.0.1:5173';
test('J7.11 buyer upload, VN review, Chinese handoff and supplier approval images', async () => {
  test.setTimeout(210000);
  const browser = await chromium.connect('ws://web:39271');
  const qa = await createJourney();
  try {
    async function session(user: typeof qa.buyer, width = 1366) {
      const page = await browser.newPage({ viewport: { width, height: 860 } });
      const root = 'http://api:3000/api/v1';
      let token = '';
      const call = async <T = unknown>(
        path: string,
        data?: unknown,
        method = data === undefined ? 'GET' : 'POST',
      ) => {
        const result = await page.request.fetch(root + path, {
          method,
          data,
          headers: token ? { Authorization: 'Bearer ' + token } : {},
        });
        if (!result.ok())
          throw new Error(path + ' ' + result.status() + ' ' + (await result.json()).code);
        return result.json() as Promise<T>;
      };
      const login = await call<{ accessToken: string; refreshToken: string }>('/auth/login', {
        email: user.email,
        password: user.password,
      });
      token = login.accessToken;
      await page.addInitScript((refresh) => {
        if (!sessionStorage.getItem('cvc.session.refresh'))
          sessionStorage.setItem('cvc.session.refresh', refresh);
      }, login.refreshToken);
      async function upload(purpose: string) {
        const body = await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 80 } });
        const presign = await call<{ fileId: string; uploadUrl: string }>('/files/presign', {
          purpose,
          mime: 'image/png',
          sizeBytes: body.length,
        });
        if (new URL(presign.uploadUrl).origin !== site)
          throw new Error('Unexpected QA storage host');
        const put = await page.request.put(presign.uploadUrl, {
          data: body,
          headers: { 'Content-Type': 'image/png' },
        });
        expect(put.status()).toBe(200);
        await call('/files/' + presign.fileId + '/confirm', {});
        return presign.fileId;
      }
      return { page, call, upload };
    }
    async function rendered(page: Page, total: number) {
      await expect
        .poll(
          () =>
            page
              .locator('figure img')
              .evaluateAll(
                (els) =>
                  els.filter((el) => el instanceof HTMLImageElement && el.naturalWidth === 80)
                    .length,
              ),
          { timeout: 20000 },
        )
        .toBe(total);
    }
    const buyer = await session(qa.buyer, 360);
    const sales = await session(qa.sales);
    const cn = await session(qa.cn, 360);
    const images = [await buyer.upload('general'), await buyer.upload('general')];
    const name = 'Đèn bulb kín nước';
    const { id } = await buyer.call<{ id: string }>('/sourcing-requests', {
      productName: name,
      categoryId: qa.categoryId,
      quantity: 10000,
      mediaFileIds: images,
      structuredSpecs: [
        { label: 'Công suất', value: '5W', unit: 'W', key: 'power' },
        { label: 'Chất liệu vỏ', value: 'nhựa bọc nhôm', key: 'shell' },
      ],
      additionalRequirements: 'được in logo của cửa hàng lên',
    });
    const path = '/staff/vn-intake/' + id;
    await sales.call<{ intakeSheet: { version: string } }>(path + '/claim', {});
    await buyer.page.goto(site + '/app/buyer/rfqs/' + id);
    await rendered(buyer.page, 2);
    await expect(buyer.page.getByText('5 W', { exact: true })).toBeVisible();
    await sales.page.goto(site + '/app' + path);
    await rendered(sales.page, 2);
    await expect(sales.page.locator('input[value="防水球泡灯"]')).toBeVisible({ timeout: 15000 });
    const figures = sales.page.locator('figure');
    await figures.nth(1).getByRole('button', { name: 'Giữ nội bộ' }).click();
    await expect(figures.nth(1).getByText('Chỉ dùng nội bộ VN')).toBeVisible();
    await figures.first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await figures.first().getByRole('img').click();
    await sales.page.getByRole('button', { name: 'Đóng bản xem' }).click();
    await figures.first().getByRole('checkbox').check();
    await figures.first().getByRole('button', { name: 'Xác nhận tệp an toàn cho đội TQ' }).click();
    await expect(sales.page.getByText('Đã cho phép đội TQ xem')).toBeVisible();
    await sales.call(
      path,
      {
        expectedVersion: (await sales.call<{ intakeSheet: { version: string } }>(path)).intakeSheet
          .version,
        normalizedProductNameVi: name,
        confirmedCategoryId: qa.categoryId,
        targetCnTeamCode: 'CN01',
        normalizedQuantity: 10000,
        normalizedUnit: 'Cái',
        checklistState: {
          hasClearProductAndCategory: true,
          hasSufficientSpecsOrSample: true,
          hasConfirmedPurchaseDemand: true,
          hasReviewedFiles: true,
          hasProtectedCustomerData: true,
        },
      },
      'PATCH',
    );
    const result = await sales.call<{ dispatchedTask: { id: string } }>(path + '/dispatch-cn', {
      expectedVersion: (await sales.call<{ intakeSheet: { version: string } }>(path)).intakeSheet
        .version,
    });
    const task = '/staff/cn-sourcing/' + result.dispatchedTask.id;
    await cn.call(task + '/accept', {});
    await cn.page.goto(site + '/app' + task);
    await rendered(cn.page, 1);
    await expect(cn.page.getByText(/功率.*Công suất/).first()).toBeVisible();
    await expect(cn.page.getByText(/塑包铝/).first()).toBeVisible();
    await expect(cn.page.locator('figure img')).toHaveCount(1);
    const supplier = await session(qa.supplier);
    const admin = await session(qa.admin);
    const store = 'Factory ' + qa.tag;
    const logoFileId = await supplier.upload('store_image');
    const bannerFileId = await supplier.upload('store_image');
    const photo = await supplier.upload('store_image');
    await supplier.call(
      '/supplier/store',
      {
        name: store,
        description: 'Nhà máy sản xuất thiết bị chiếu sáng theo yêu cầu',
        logoFileId,
        bannerFileId,
        acceptTerms: true,
      },
      'PUT',
    );
    await supplier.call('/supplier/store/media', { type: 'GALLERY', fileObjectId: photo });
    await supplier.call('/supplier/store/submit', { acceptTerms: true });
    await admin.page.goto(site + '/admin/catalog?tab=stores');
    const queue = admin.page.locator('table').first();
    await expect(queue.locator('tbody tr button').first()).toBeVisible();
    for (
      let index = 0;
      index < 5 && !(await queue.getByText(store, { exact: true }).count());
      index++
    ) {
      const next = admin.page
        .getByRole('navigation', { name: 'Pagination' })
        .first()
        .getByRole('button')
        .last();
      await next.click({ timeout: 5000 });
    }
    await admin.page
      .getByRole('row')
      .filter({ hasText: store })
      .getByRole('button')
      .first()
      .click({ timeout: 15000 });
    await rendered(admin.page, 3);
  } finally {
    await qa.close();
    await browser.close();
  }
});
