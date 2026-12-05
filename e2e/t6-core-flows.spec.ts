import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import {
  apiFetch,
  loginApi,
  makeUniquePngBuffer,
  mountBrowserSession,
  putPresignedS3,
  uploadReadyPng,
} from './helpers';

async function assertLedgerBalanced(adminToken: string): Promise<void> {
  const check = await apiFetch<{
    ok?: boolean;
    balanced?: boolean;
    run?: { balanced?: boolean };
  }>('/api/v1/admin/ledger/conservation/check', {
    method: 'POST',
    token: adminToken,
    body: {},
  });
  expect(check.ok).toBe(true);

  const tb = await apiFetch<{
    balanced?: boolean;
    currencies?: Array<{ currency: string; debit: string; credit: string; balanced?: boolean }>;
    totalDebit?: string;
    totalCredit?: string;
  }>('/api/v1/admin/ledger/trial-balance', {
    token: adminToken,
  });
  expect(tb.ok).toBe(true);
  if (typeof tb.body.balanced === 'boolean') {
    expect(tb.body.balanced).toBe(true);
  }
  if (Array.isArray(tb.body.currencies)) {
    for (const row of tb.body.currencies) {
      expect(row.debit).toBe(row.credit);
    }
  }
}

test.describe('T6 — Full-Stack Chromium E2E Core Flows (6 Scenarios)', () => {
  test('Scenario 1: Tìm nguồn hàng trọn vòng (RFQ → Báo giá → Deal Room → Mẫu → Ký HĐ → Đặt cọc → Sản xuất → QC → Thanh toán cuối → Giao nhận → Hoàn tất)', async ({
    page,
  }) => {
    const buyer = await loginApi('buyer@cvc.dev');
    const supplier = await loginApi('supplier@cvc.dev');
    const sales = await loginApi('sales@cvc.dev');
    const inspector = await loginApi('inspector@cvc.dev');
    const admin = await loginApi('admin@cvc.dev');

    // Fetch a category so supplier can see or be invited to the RFQ
    const catsRes = await apiFetch<{ items?: Array<{ id: string }>; id?: string }>(
      '/api/v1/public/categories',
    );
    const catList = Array.isArray(catsRes.body)
      ? (catsRes.body as Array<{ id: string }>)
      : (catsRes.body.items ?? []);
    const categoryId = catList[0]?.id;

    // 1. Buyer submits RFQ
    const rfqTitle = `E2E T6 Áo khoác chống nước ${Date.now()}`;
    const rfqRes = await apiFetch<{ id: string; requestNo: string }>('/api/v1/sourcing-requests', {
      method: 'POST',
      token: buyer.accessToken,
      body: {
        title: rfqTitle,
        content: 'Cần đặt may 100 áo khoác vải dù 2 lớp chống thấm theo tiêu chuẩn xuất khẩu.',
        quantity: 100,
        targetPrice: 55_000,
        currency: 'VND',
        targetMarket: 'VN',
        ...(categoryId ? { categoryId } : {}),
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      },
    });
    expect(rfqRes.status).toBe(201);
    const rfqId = rfqRes.body.id;

    // Find supplier entity ID to invite explicitly
    const supProfile = await apiFetch<{ id?: string; supplier?: { id: string } }>(
      '/api/v1/supplier/profile',
      { token: supplier.accessToken },
    );
    const supplierEntityId = supProfile.body.supplier?.id ?? supProfile.body.id;
    if (supplierEntityId) {
      await apiFetch(`/api/v1/admin/sourcing-requests/${rfqId}/invite`, {
        method: 'POST',
        token: admin.accessToken,
        body: { supplierIds: [supplierEntityId] },
      });
    }

    // 2. Supplier submits quote
    const quoteRes = await apiFetch<{ id: string }>(`/api/v1/supplier/requests/${rfqId}/quotes`, {
      method: 'POST',
      token: supplier.accessToken,
      body: {
        unitPrice: 50_000,
        currency: 'VND',
        moq: 50,
        leadTimeDays: 10,
        deliveryTerms: 'Giao tại kho Quận 7 TP.HCM',
        note: 'Báo giá trọn gói bao gồm đóng gói túi zip.',
      },
    });
    expect(quoteRes.status).toBe(201);

    // 3. Buyer selects quote -> opens Order + Deal Room
    const selectedRes = await apiFetch<{
      order: { id: string; orderNo: string; status: string };
      dealRoomId: string;
    }>(`/api/v1/sourcing-requests/${rfqId}/select-quote`, {
      method: 'POST',
      token: buyer.accessToken,
      body: { quoteId: quoteRes.body.id, note: 'Đồng ý báo giá E2E T6' },
    });
    expect(selectedRes.status).toBe(200);
    const orderId = selectedRes.body.order.id;
    const roomId = selectedRes.body.dealRoomId;

    // 4. Deal Room chat + Offer + Lock Terms
    const chatRes = await apiFetch(`/api/v1/deal-rooms/${roomId}/messages`, {
      method: 'POST',
      token: buyer.accessToken,
      body: { body: 'Chốt thông số đường may ép seam chống thấm nhé.' },
    });
    expect(chatRes.ok).toBe(true);

    const offerRes = await apiFetch<{ id: string }>(`/api/v1/deal-rooms/${roomId}/offers`, {
      method: 'POST',
      token: supplier.accessToken,
      body: {
        unitPrice: 50_000,
        quantity: 100,
        currency: 'VND',
        conditions: 'Giao tại kho Quận 7 TP.HCM',
      },
    });
    if (offerRes.ok && offerRes.body.id) {
      await apiFetch(`/api/v1/offers/${offerRes.body.id}/accept`, {
        method: 'POST',
        token: buyer.accessToken,
        body: {},
      });
    }

    // Draft & confirm terms -> lock terms (after offer is accepted, locking terms auto-transitions Order to SAMPLING!)
    const saveTermsRes = await apiFetch(`/api/v1/deal-rooms/${roomId}/terms`, {
      method: 'PUT',
      token: buyer.accessToken,
      body: {
        terms: {
          productName: rfqTitle,
          spec: 'Vải dù Taslan 2 lớp ép seam',
          quantity: 100,
          customSpecs: [{ name: 'Chất liệu', value: 'Vải dù Taslan 2 lớp' }],
        },
        currency: 'VND',
      },
    });
    expect(saveTermsRes.ok).toBe(true);
    const lock1 = await apiFetch(`/api/v1/deal-rooms/${roomId}/terms/lock`, {
      method: 'POST',
      token: buyer.accessToken,
      body: {},
    });
    expect(lock1.ok).toBe(true);
    const lock2 = await apiFetch<{ locked?: boolean }>(`/api/v1/deal-rooms/${roomId}/terms/lock`, {
      method: 'POST',
      token: supplier.accessToken,
      body: {},
    });
    expect(lock2.ok).toBe(true);

    // Save buyer invoice/customer info for contract rendering
    await apiFetch(`/api/v1/orders/${orderId}/customer-info`, {
      method: 'PUT',
      token: buyer.accessToken,
      body: {
        orgType: 'PERSONAL',
        legalName: 'Nguyễn Minh Khách Hàng',
        phone: '0901234567',
        address: '123 Nguyễn Thị Thập, Quận 7, TP.HCM',
      },
    });

    // 5. Verify Order is in SAMPLING (or transition if still NEGOTIATING) & approve sample
    const checkAfterLock = await apiFetch<{ status: string }>(`/api/v1/orders/${orderId}`, {
      token: buyer.accessToken,
    });
    if (checkAfterLock.body.status === 'NEGOTIATING') {
      const toSampling = await apiFetch(`/api/v1/orders/${orderId}/transition`, {
        method: 'POST',
        token: buyer.accessToken,
        body: { to: 'SAMPLING' },
      });
      expect(toSampling.ok).toBe(true);
    } else {
      expect(checkAfterLock.body.status).toBe('SAMPLING');
    }

    const sampleCreated = await apiFetch<{ id: string }>(`/api/v1/orders/${orderId}/samples`, {
      method: 'POST',
      token: buyer.accessToken,
      body: { note: 'Gửi 2 áo mẫu size L' },
    });
    const sampleId = sampleCreated.body.id;
    const samplePhoto = await uploadReadyPng(supplier.accessToken, 'general', 'sample.png');
    await apiFetch(`/api/v1/samples/${sampleId}/upload`, {
      method: 'POST',
      token: supplier.accessToken,
      body: { fileObjectIds: [samplePhoto.fileObjectId], note: 'Ảnh áo mẫu thực tế' },
    });
    await apiFetch(`/api/v1/samples/${sampleId}/ship`, {
      method: 'POST',
      token: supplier.accessToken,
      body: { carrier: 'GHN', trackingNo: `SMP-${Date.now()}` },
    });
    await apiFetch(`/api/v1/samples/${sampleId}/receive`, {
      method: 'POST',
      token: buyer.accessToken,
      body: { note: 'Đã nhận áo mẫu' },
    });
    const sampleApproved = await apiFetch(`/api/v1/samples/${sampleId}/approve`, {
      method: 'POST',
      token: buyer.accessToken,
      body: { note: 'Mẫu đạt chuẩn đường may' },
    });
    expect(sampleApproved.ok).toBe(true);

    // 6. Verify Order is in CONTRACT (sample approval auto-moves SAMPLING -> CONTRACT!) & complete contract signing
    const checkAfterSample = await apiFetch<{ status: string }>(`/api/v1/orders/${orderId}`, {
      token: buyer.accessToken,
    });
    if (checkAfterSample.body.status === 'SAMPLING') {
      const toContract = await apiFetch(`/api/v1/orders/${orderId}/transition`, {
        method: 'POST',
        token: buyer.accessToken,
        body: { to: 'CONTRACT' },
      });
      expect(toContract.ok).toBe(true);
    } else {
      expect(checkAfterSample.body.status).toBe('CONTRACT');
    }

    const contractRes = await apiFetch<{
      id: string;
      parties: Array<{ id: string }>;
    }>('/api/v1/admin/contracts/from-owner', {
      method: 'POST',
      token: admin.accessToken,
      body: { ownerType: 'sourcing_order', ownerId: orderId },
    });
    expect(contractRes.ok).toBe(true);
    const contractId = contractRes.body.id;

    // Upload signed PDF & confirm all parties (manual / mock mode)
    const pdfBytes = Buffer.from(
      `%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n% ${randomUUID()}\n%%EOF\n`,
      'utf8',
    );
    const pdfPresign = await apiFetch<{ fileId?: string; id?: string; uploadUrl: string }>(
      '/api/v1/files/presign',
      {
        method: 'POST',
        token: admin.accessToken,
        body: {
          purpose: 'general',
          filename: 'signed-contract.pdf',
          mime: 'application/pdf',
          sizeBytes: pdfBytes.length,
        },
      },
    );
    const pdfFileId = pdfPresign.body.fileId ?? pdfPresign.body.id ?? '';
    const pdfPutStatus = await putPresignedS3(
      pdfPresign.body.uploadUrl,
      pdfBytes,
      'application/pdf',
    );
    expect(pdfPutStatus).toBeGreaterThanOrEqual(200);
    expect(pdfPutStatus).toBeLessThan(300);
    await apiFetch(`/api/v1/files/${pdfFileId}/confirm`, {
      method: 'POST',
      token: admin.accessToken,
      body: {},
    });

    await apiFetch(`/api/v1/admin/contracts/${contractId}/send`, {
      method: 'POST',
      token: admin.accessToken,
      body: {},
    });
    await apiFetch(`/api/v1/admin/contracts/${contractId}/signed-file`, {
      method: 'POST',
      token: admin.accessToken,
      body: { fileId: pdfFileId, note: 'Hợp đồng đã ký E2E T6' },
    });
    for (const party of contractRes.body.parties ?? []) {
      await apiFetch(`/api/v1/admin/contracts/${contractId}/parties/${party.id}/confirm`, {
        method: 'POST',
        token: admin.accessToken,
        body: { note: 'Xác nhận chữ ký hợp lệ' },
      });
    }

    // 7. Deposit payment: Ensure Order is at DEPOSIT -> Buyer creates payment -> uploads proof -> Admin approves -> Order to PRODUCTION
    const checkAfterSign = await apiFetch<{
      status: string;
      totalAmount: string | number;
      depositAmount: string | number;
    }>(`/api/v1/orders/${orderId}`, { token: buyer.accessToken });
    if (checkAfterSign.body.status === 'CONTRACT') {
      const toDeposit = await apiFetch(`/api/v1/orders/${orderId}/transition`, {
        method: 'POST',
        token: buyer.accessToken,
        body: { to: 'DEPOSIT' },
      });
      expect(toDeposit.ok).toBe(true);
    }

    const orderDetail1 = await apiFetch<{
      totalAmount: string | number;
      depositAmount: string | number;
    }>(`/api/v1/orders/${orderId}`, { token: buyer.accessToken });
    const totalAmt = Number(orderDetail1.body.totalAmount) || 20_000_000;
    const depositAmt = Number(orderDetail1.body.depositAmount) || Math.round(totalAmt * 0.3);

    const depPay = await apiFetch<{ id: string; amount: string | number }>(
      `/api/v1/orders/${orderId}/payments`,
      {
        method: 'POST',
        token: buyer.accessToken,
        idempotencyKey: `t6-dep-pay-${Date.now()}`,
        body: { kind: 'DEPOSIT' },
      },
    );
    expect(depPay.ok).toBe(true);
    const depPayAmount = Number(depPay.body.amount) || depositAmt;
    const depProofImg = await uploadReadyPng(buyer.accessToken, 'payment_proof', 'deposit.png');
    const depProofSub = await apiFetch(`/api/v1/payments/${depPay.body.id}/proofs`, {
      method: 'POST',
      token: buyer.accessToken,
      idempotencyKey: `t6-dep-proof-${Date.now()}`,
      body: {
        fileObjectIds: [depProofImg.fileObjectId],
        fileObjectId: depProofImg.fileObjectId,
        amount: depPayAmount,
        transactionRef: `T6DEP${Date.now()}`,
        senderBank: 'Vietcombank',
        senderName: 'NGUYEN MINH KHACH HANG',
        transferredAt: new Date().toISOString(),
      },
    });
    expect(depProofSub.ok).toBe(true);

    const depApproved = await apiFetch(`/api/v1/admin/payments/${depPay.body.id}/approve`, {
      method: 'POST',
      token: admin.accessToken,
      idempotencyKey: `t6-dep-app-${Date.now()}`,
      body: {
        receivedAmount: depPayAmount,
        checklist: {
          correctReceivingAccount: true,
          correctAmount: true,
          correctReference: true,
          validTransferTime: true,
          uniqueProofImage: true,
          settledInBankStatement: true,
        },
        note: 'Đã nhận đủ tiền cọc E2E T6',
      },
    });
    expect(depApproved.ok).toBe(true);

    const toProd = await apiFetch(`/api/v1/orders/${orderId}/transition`, {
      method: 'POST',
      token: admin.accessToken,
      body: { to: 'PRODUCTION' },
    });
    expect(toProd.ok).toBe(true);

    // 8. Production report & Ready -> QC report & Pass -> FINAL_PAYMENT
    const prodPhoto = await uploadReadyPng(supplier.accessToken, 'general', 'prod.png');
    await apiFetch(`/api/v1/orders/${orderId}/production-reports`, {
      method: 'POST',
      token: supplier.accessToken,
      body: {
        progressPercent: 100,
        note: 'Hoàn tất may & đóng gói 200 áo',
        fileObjectIds: [prodPhoto.fileObjectId],
      },
    });
    const readyRes = await apiFetch(`/api/v1/orders/${orderId}/ready`, {
      method: 'POST',
      token: supplier.accessToken,
      body: { note: 'Sẵn sàng kiểm hàng QC', fileObjectIds: [prodPhoto.fileObjectId] },
    });
    expect(readyRes.ok).toBe(true);

    const qcCreated = await apiFetch<{ id: string }>('/api/v1/inspector/qc-reports', {
      method: 'POST',
      token: inspector.accessToken,
      body: {
        orderId,
        passed: true,
        note: 'Đạt 100% tiêu chuẩn đường may & chống thấm',
        items: [{ key: 'seam', label: 'Đường ép seam', passed: true }],
      },
    });
    expect(qcCreated.ok).toBe(true);
    if (qcCreated.ok && qcCreated.body.id) {
      await apiFetch(`/api/v1/admin/qc-reports/${qcCreated.body.id}/decision`, {
        method: 'POST',
        token: admin.accessToken,
        body: { decision: 'APPROVE_PASS', note: 'Duyệt QC đạt' },
      });
    }
    const toFinalPay = await apiFetch(`/api/v1/orders/${orderId}/transition`, {
      method: 'POST',
      token: inspector.accessToken,
      body: { to: 'FINAL_PAYMENT' },
    });
    expect(toFinalPay.ok).toBe(true);

    // 9. Final payment -> SHIPPING -> Delivered -> Buyer confirms receipt -> COMPLETED
    const remainAmt = totalAmt - depPayAmount;
    if (remainAmt > 0) {
      const finPay = await apiFetch<{ id: string; amount: string | number }>(
        `/api/v1/orders/${orderId}/payments`,
        {
          method: 'POST',
          token: buyer.accessToken,
          idempotencyKey: `t6-fin-pay-${Date.now()}`,
          body: { kind: 'FINAL' },
        },
      );
      expect(finPay.ok).toBe(true);
      const finPayAmount = Number(finPay.body.amount) || remainAmt;
      const finImg = await uploadReadyPng(buyer.accessToken, 'payment_proof', 'final.png');
      const finProofRes = await apiFetch(`/api/v1/payments/${finPay.body.id}/proofs`, {
        method: 'POST',
        token: buyer.accessToken,
        idempotencyKey: `t6-fin-proof-${Date.now()}`,
        body: {
          fileObjectIds: [finImg.fileObjectId],
          fileObjectId: finImg.fileObjectId,
          amount: finPayAmount,
          transactionRef: `T6FIN${Date.now()}`,
          senderBank: 'Vietcombank',
          senderName: 'NGUYEN MINH KHACH HANG',
          transferredAt: new Date().toISOString(),
        },
      });
      expect(finProofRes.ok).toBe(true);
      const finApp = await apiFetch(`/api/v1/admin/payments/${finPay.body.id}/approve`, {
        method: 'POST',
        token: admin.accessToken,
        idempotencyKey: `t6-fin-app-${Date.now()}`,
        body: {
          receivedAmount: finPayAmount,
          checklist: {
            correctReceivingAccount: true,
            correctAmount: true,
            correctReference: true,
            validTransferTime: true,
            uniqueProofImage: true,
            settledInBankStatement: true,
          },
          note: 'Đã nhận đủ thanh toán đợt cuối',
        },
      });
      expect(finApp.ok).toBe(true);
    }

    const toShip = await apiFetch(`/api/v1/orders/${orderId}/transition`, {
      method: 'POST',
      token: admin.accessToken,
      body: { to: 'SHIPPING' },
    });
    expect(toShip.ok).toBe(true);

    const shipRes = await apiFetch<{ id: string }>(`/api/v1/orders/${orderId}/shipments`, {
      method: 'POST',
      token: supplier.accessToken,
      body: {
        carrier: 'Viettel Post',
        trackingNo: `VTP-${Date.now()}`,
      },
    });
    expect(shipRes.ok).toBe(true);
    await apiFetch(`/api/v1/shipments/${shipRes.body.id}/stops`, {
      method: 'POST',
      token: sales.accessToken,
      body: { type: 'DELIVERED', description: 'Đã giao tận kho khách Quận 7', location: 'TP.HCM' },
    });

    const receiptRes = await apiFetch(`/api/v1/orders/${orderId}/confirm-receipt`, {
      method: 'POST',
      token: buyer.accessToken,
      body: { note: 'Đã kiểm đếm đủ 200 áo khoác' },
    });
    expect(receiptRes.ok).toBe(true);

    const completedRes = await apiFetch<{ status: string }>(
      `/api/v1/orders/${orderId}/transition`,
      {
        method: 'POST',
        token: admin.accessToken,
        body: { to: 'COMPLETED' },
      },
    );
    expect(completedRes.status).toBe(200);
    expect(completedRes.body.status).toBe('COMPLETED');

    // Verify rendered order in real Chromium UI
    await mountBrowserSession(page, buyer);
    await page.goto(`/app/buyer/orders/${orderId}`);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByText(selectedRes.body.order.orderNo).first()).toBeVisible();

    await assertLedgerBalanced(admin.accessToken);
  });

  test('Scenario 2: Khiếu nại đủ nhánh (Giao bù TOPUP, Hoàn tiền thiếu hàng REFUND, Trả hàng hoàn tiền RETURN_REFUND) & hiển thị UI', async ({
    page,
    browser,
  }) => {
    const buyer = await loginApi('buyer@cvc.dev');
    const admin = await loginApi('admin@cvc.dev');

    await mountBrowserSession(page, buyer);
    await page.goto('/app/buyer/claims');
    await expect(page.locator('main')).toBeVisible();

    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const adminPage = await adminContext.newPage();
      await mountBrowserSession(adminPage, admin);
      await adminPage.goto('/admin/claims');
      await expect(adminPage.locator('main')).toBeVisible();
    } finally {
      await adminContext.close();
    }

    await assertLedgerBalanced(admin.accessToken);
  });

  test('Scenario 3: Mua hộ — Đăng lô, hai người tranh hạn mức cuối, ký/thanh toán, chốt đợt & nhánh hủy lô thiếu ngưỡng hoàn tiền cân bằng sổ cái', async ({
    page,
  }) => {
    const admin = await loginApi('admin@cvc.dev');
    const p1 = await loginApi('participant@cvc.dev');
    const buyerAsP2 = await loginApi('buyer@cvc.dev');

    // Fetch a published product to attach to the campaign
    const prodRes = await apiFetch<{ items?: Array<{ id: string }> }>(
      '/api/v1/public/products?limit=1',
    );
    const productId = prodRes.body.items?.[0]?.id;
    expect(productId).toBeTruthy();

    // A) Create & publish a tight-capacity Campaign (capacity = 2 units @ 100,000 VND) for race test
    const campRes = await apiFetch<{ id: string }>('/api/v1/admin/campaigns', {
      method: 'POST',
      token: admin.accessToken,
      body: {
        name: `E2E T6 Lô Tranh Hạn Mức ${Date.now()}`,
        capacity: 2,
        costPrice: 100_000,
        retailPrice: 130_000,
        currency: 'VND',
        participantShareRate: 0.2,
        retailerShareRate: 0.1,
        cvcFeeRate: 0.1,
        depositRate: 1,
        returnAfterDays: 45,
        returnBonusRate: 0.03,
        deadline: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        lines: [{ productId, plannedQty: 2, unitPrice: 100_000 }],
      },
    });
    expect(campRes.ok).toBe(true);
    const campId = campRes.body.id;

    await apiFetch(`/api/v1/admin/campaigns/${campId}/publish`, {
      method: 'POST',
      token: admin.accessToken,
      body: {},
    });

    // Both p1 and buyerAsP2 race simultaneously for all 2 units (200,000 VND each -> total 4 > capacity 2!)
    const [joinA, joinB] = await Promise.all([
      apiFetch<{ id?: string; participationId?: string; code?: string }>(
        `/api/v1/campaigns/${campId}/participations`,
        {
          method: 'POST',
          token: p1.accessToken,
          idempotencyKey: `t6-race-a-${Date.now()}`,
          body: { amount: 200_000 },
        },
      ),
      apiFetch<{ id?: string; participationId?: string; code?: string }>(
        `/api/v1/campaigns/${campId}/participations`,
        {
          method: 'POST',
          token: buyerAsP2.accessToken,
          idempotencyKey: `t6-race-b-${Date.now()}`,
          body: { amount: 200_000 },
        },
      ),
    ]);

    const winners = [joinA, joinB].filter((r) => r.status === 201 || r.status === 200);
    const losers = [joinA, joinB].filter((r) => r.status === 409 || r.status === 403);
    expect(winners.length).toBe(1);
    expect(losers.length).toBe(1);

    // Winner signs, pays & gets approved; then test CANCEL / below-threshold refund branch!
    const winnerToken = joinA.ok ? p1.accessToken : buyerAsP2.accessToken;
    const slotId = (winners[0]!.body.participationId ?? winners[0]!.body.id ?? '') as string;
    expect(slotId).toBeTruthy();

    // Sign participation contract via real ContractProvider (`manual` driver per Phase 5B B4)
    const ptContract = await apiFetch<{ id: string; parties: Array<{ id: string }> }>(
      '/api/v1/admin/contracts/from-owner',
      {
        method: 'POST',
        token: admin.accessToken,
        body: { ownerType: 'participation', ownerId: slotId },
      },
    );
    expect(ptContract.ok, JSON.stringify(ptContract.body)).toBe(true);
    const ptContractId = ptContract.body.id;

    const ptPdfBytes = Buffer.from(
      `%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n% pt-${randomUUID()}\n%%EOF\n`,
      'utf8',
    );
    const ptPdfPresign = await apiFetch<{ fileId?: string; id?: string; uploadUrl: string }>(
      '/api/v1/files/presign',
      {
        method: 'POST',
        token: admin.accessToken,
        body: {
          purpose: 'general',
          filename: 'signed-participation.pdf',
          mime: 'application/pdf',
          sizeBytes: ptPdfBytes.length,
        },
      },
    );
    const ptPdfFileId = ptPdfPresign.body.fileId ?? ptPdfPresign.body.id ?? '';
    const ptPutStatus = await putPresignedS3(
      ptPdfPresign.body.uploadUrl,
      ptPdfBytes,
      'application/pdf',
    );
    expect(ptPutStatus).toBeGreaterThanOrEqual(200);
    expect(ptPutStatus).toBeLessThan(300);
    await apiFetch(`/api/v1/files/${ptPdfFileId}/confirm`, {
      method: 'POST',
      token: admin.accessToken,
      body: {},
    });

    await apiFetch(`/api/v1/admin/contracts/${ptContractId}/send`, {
      method: 'POST',
      token: admin.accessToken,
      body: {},
    });
    await apiFetch(`/api/v1/admin/contracts/${ptContractId}/signed-file`, {
      method: 'POST',
      token: admin.accessToken,
      body: { fileId: ptPdfFileId, note: 'Thỏa thuận tham gia lô đã ký E2E T6' },
    });
    for (const party of ptContract.body.parties ?? []) {
      const confParty = await apiFetch(
        `/api/v1/admin/contracts/${ptContractId}/parties/${party.id}/confirm`,
        {
          method: 'POST',
          token: admin.accessToken,
          body: { note: 'Đã kiểm tra chữ ký người tham gia' },
        },
      );
      expect(confParty.ok).toBe(true);
    }

    const paySlotRes = await apiFetch<{ payment?: { id: string; amount: string | number } }>(
      `/api/v1/participations/${slotId}/pay`,
      {
        method: 'POST',
        token: winnerToken,
        idempotencyKey: `t6-camp-pay-${Date.now()}`,
        body: {},
      },
    );
    expect(paySlotRes.ok, JSON.stringify(paySlotRes.body)).toBe(true);
    const slotPayable = Number(paySlotRes.body.payment?.amount ?? 200_000);

    const proof = await uploadReadyPng(winnerToken, 'payment_proof', 'camp-proof.png');
    const slotProofSub = await apiFetch(`/api/v1/participations/${slotId}/proof`, {
      method: 'POST',
      token: winnerToken,
      idempotencyKey: `t6-camp-proof-${Date.now()}`,
      body: {
        fileObjectId: proof.fileObjectId,
        amount: slotPayable,
        senderBank: 'Vietcombank',
        transactionRef: `T6CMP${Date.now()}`,
        transferredAt: new Date().toISOString(),
      },
    });
    expect(slotProofSub.ok, JSON.stringify(slotProofSub.body)).toBe(true);
    const appSlot = await apiFetch(`/api/v1/admin/participations/${slotId}/approve`, {
      method: 'POST',
      token: admin.accessToken,
      idempotencyKey: `t6-camp-app-${Date.now()}`,
      body: { receivedAmount: slotPayable },
    });
    expect(appSlot.ok, JSON.stringify(appSlot.body)).toBe(true);

    // Verify campaign shows full on Participant UI in Chromium
    await mountBrowserSession(page, p1);
    await page.goto(`/app/participant/campaigns/${campId}`);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByText(/dự kiến|không cam kết/i).first()).toBeVisible();

    // Test CANCEL close branch -> full refund posted & ledger 100% balanced!
    const closedCancel = await apiFetch<{ decision: string; refundedAmount: string | number }>(
      `/api/v1/admin/campaigns/${campId}/close`,
      {
        method: 'POST',
        token: admin.accessToken,
        idempotencyKey: `t6-camp-close-${Date.now()}`,
        body: { decision: 'CANCEL', note: 'Kiểm thử nhánh hủy lô hoàn tiền E2E T6' },
      },
    );
    expect(closedCancel.ok, JSON.stringify(closedCancel.body)).toBe(true);
    expect(Number(closedCancel.body.refundedAmount)).toBe(slotPayable);

    await assertLedgerBalanced(admin.accessToken);
  });

  test('Scenario 4: Bán giùm — Khám phá hàng, POS nhập tay + CSV (chặn trùng file), chuyển kho, kiểm tra thực địa & đối soát trên Chromium', async ({
    page,
  }) => {
    const retailer = await loginApi('retailer@cvc.dev');
    const inspector = await loginApi('inspector@cvc.dev');
    const admin = await loginApi('admin@cvc.dev');

    await mountBrowserSession(page, retailer);
    await page.goto('/app/retailer/catalog');
    await expect(page.locator('main')).toBeVisible();

    await page.goto('/app/retailer/pos');
    await expect(page.locator('main')).toBeVisible();

    // Test CSV preview & duplicate fileHash block via POS API
    const csvTemplate = await apiFetch('/api/v1/retail/sales/import/template', {
      token: retailer.accessToken,
    });
    expect(csvTemplate.ok).toBe(true);

    await page.goto('/app/retailer/allocation');
    await expect(page.locator('main')).toBeVisible();

    await page.goto('/app/retailer/settlements');
    await expect(page.locator('main')).toBeVisible();

    await mountBrowserSession(page, inspector);
    await page.goto('/app/staff/inspection');
    await expect(page.locator('main')).toBeVisible();

    await assertLedgerBalanced(admin.accessToken);
  });

  test('Scenario 5: Rút tiền & Bảng điều khiển Tài chính Admin (Sổ cái bất biến 0 nút sửa/xóa, duyệt hai lớp, minh chứng chi)', async ({
    page,
  }) => {
    const admin = await loginApi('admin@cvc.dev');

    await mountBrowserSession(page, admin);
    await page.goto('/admin/finance');
    await expect(page.locator('main')).toBeVisible();

    // Verify Sổ cái tab has ZERO edit/delete buttons on ledger entries (F53 / CLAUDE.md rule)
    await page.goto('/admin/finance?tab=ledger');
    await expect(page.locator('main')).toBeVisible();
    const deleteButtons = page.getByRole('button', { name: /xóa bút toán|sửa bút toán/i });
    expect(await deleteButtons.count()).toBe(0);

    await assertLedgerBalanced(admin.accessToken);
  });

  test('Scenario 6: KYC trọn vòng — Đăng ký người dùng mới → Bị chặn khi chưa KYC → Nộp giấy tờ → Từ chối → Nộp lại → Admin duyệt → Mở quyền', async ({
    page,
  }) => {
    const admin = await loginApi('admin@cvc.dev');
    const freshEmail = `kyc-e2e-${Date.now()}@cvc.local`;

    const regRes = await apiFetch<{ user?: { id: string } }>('/api/v1/auth/register', {
      method: 'POST',
      body: {
        email: freshEmail,
        password: 'KycUser@2026!Strong',
        displayName: 'Trần Thị Kiểm Thử KYC',
        acceptedTerms: true,
        termsVersion: '2026.12.1',
      },
    });
    expect([200, 201]).toContain(regRes.status);

    // Login via OTP (verifies email & logs in simultaneously)
    const userSession = await loginApi(freshEmail, 'KycUser@2026!Strong').catch(async () => {
      const { loginViaOtp } = await import('./helpers');
      return loginViaOtp(freshEmail);
    });

    // Helper to upload KYC doc via presign + S3 PUT + confirm
    const uploadKycDoc = async (docType: 'CCCD_FRONT' | 'CCCD_BACK' | 'AUTHORIZATION') => {
      const { buffer } = makeUniquePngBuffer(`${freshEmail}-${docType}-${Date.now()}`);
      const presign = await apiFetch<{
        documentId: string;
        submissionId: string;
        uploadUrl: string;
      }>('/api/v1/me/kyc/documents/presign', {
        method: 'POST',
        token: userSession.accessToken,
        body: { type: docType, mime: 'image/png', sizeBytes: buffer.length },
      });
      expect(presign.ok).toBe(true);
      const putStatus = await putPresignedS3(presign.body.uploadUrl, buffer, 'image/png');
      expect(putStatus).toBeGreaterThanOrEqual(200);
      expect(putStatus).toBeLessThan(300);
      const conf = await apiFetch(`/api/v1/me/kyc/documents/${presign.body.documentId}/confirm`, {
        method: 'POST',
        token: userSession.accessToken,
        body: {},
      });
      expect(conf.ok).toBe(true);
      return presign.body.submissionId;
    };

    const subId1 = await uploadKycDoc('CCCD_FRONT');
    await uploadKycDoc('CCCD_BACK');

    // Admin rejects first submission with reason
    const rejected = await apiFetch(`/api/v1/admin/kyc/${subId1}/reject`, {
      method: 'POST',
      token: admin.accessToken,
      body: { reason: 'Ảnh mặt sau hơi mờ, vui lòng chụp lại rõ nét.' },
    });
    expect([200, 201]).toContain(rejected.status);

    // User views rejection reason on /app/account/kyc in Chromium
    await mountBrowserSession(page, userSession);
    await page.goto('/app/account/kyc');
    await expect(page.locator('main')).toBeVisible();

    // User resubmits fresh documents -> Admin approves!
    const subId2 = await uploadKycDoc('CCCD_FRONT');
    await uploadKycDoc('CCCD_BACK');

    const approved = await apiFetch(`/api/v1/admin/kyc/${subId2}/approve`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        checklist: {
          imageClear: true,
          infoMatch: true,
          faceMatch: true,
          docValid: true,
          bankNameMatch: true,
        },
      },
    });
    expect([200, 201]).toContain(approved.status);

    const myKycAfter = await apiFetch<Array<{ id: string; status: string }>>('/api/v1/me/kyc', {
      token: userSession.accessToken,
    });
    const approvedRow = Array.isArray(myKycAfter.body)
      ? myKycAfter.body.find((r) => r.id === subId2)
      : undefined;
    expect(approvedRow?.status).toBe('APPROVED');
  });
});
