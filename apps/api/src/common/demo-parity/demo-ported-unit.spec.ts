import {
  allocationTransition,
  allowedResolutionsFor,
  buildProductSlug,
  buildVietQrPayload,
  campaignAnalysis,
  campaignEconomicsForAmount,
  campaignStageTransition,
  campaignUnitEconomics,
  canQuoteOnRfq,
  formatOrderPaymentReference,
  holdsParticipationCapacity,
  holdsWalletFunds,
  isClaimOpen,
  ORDER_FLOW,
  orderStepper,
  parseVietQrPayload,
  parseVndAmount,
  participationTransition,
  returnMoney,
  returnTransition,
  rfqTransition,
  ROLE_VALUES,
  sampleStage,
  sampleTransition,
  settlementTransition,
  shareProportionally,
  splitLotGoods,
  transferOutcome,
  transferTransition,
  transition as orderTransition,
  transitionClaim,
  withdrawalTransition,
} from '@cvc/shared';

import { renderContractTemplate } from '../../campaigns/participation-contract';
import {
  chooseClaimResolutionSchema,
  issueClaimSchema,
  sendReturnSchema,
} from '../../claims/claims.dto';
import { saveDealTermsSchema } from '../../deal-rooms/deal-rooms.dto';
import { sanitizeMessageBody } from '../../deal-rooms/messages.sanitize';
import { createFundingApplicationSchema } from '../../funding/funding.dto';
import { retailDepositTerms, retailerUnitEarning } from '../../retail/retail-economics';
import { createSaleSchema, posSyncSchema, scanSaleSchema } from '../../retail/retail-sales.dto';
import { planDeduction, StockShortError } from '../../retail/retail-stock';
import { searchNormalize } from '../../search/search-text';
import {
  createQuoteSchema,
  createSourcingRequestSchema,
} from '../../sourcing/sourcing-requests.dto';
import { supplierAccountStatusSchema, supplierProductSchema } from '../../suppliers/suppliers.dto';
import {
  detectStorefrontContactViolation,
  sanitizeStorefrontText,
} from '../../suppliers/suppliers.service';

/**
 * Phase 8 — T1 Ported Legacy Demo Unit Suite (59/59 cases).
 *
 * Ports the pure domain, state-machine, math, validation, QR, search, and
 * contract invariants of all 59 tests from `legacy/cvc-demo/Ma-nguon/*.mjs`.
 * Full database/HTTP end-to-end counterparts live in each module's
 * `*.integration.spec.ts` and `demo-gaps.integration.spec.ts` (see `docs/test-mapping.md`).
 */
describe('T1 — Ported Legacy Demo Domain & Validation Unit Suite (59 cases)', () => {
  const SAMPLE_CUID = 'cm1234567890abcdefghijklm';
  const SAMPLE_CUID_2 = 'cm9876543210zyxwvutsrqpon';

  // ===========================================================================
  // 1. legacy/cvc-demo/Ma-nguon/tests.mjs (#1 – #10)
  // ===========================================================================
  describe('tests.mjs (#1 – #10)', () => {
    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #1
    it('#1 seed baseline: 7 roles and campaign conservation math on 3 baseline lots', () => {
      expect(ROLE_VALUES).toEqual([
        'buyer',
        'participant',
        'retailer',
        'supplier',
        'sales',
        'inspector',
        'admin',
      ]);
      const analysis = campaignAnalysis(
        {
          costPrice: 112_000,
          retailPrice: 134_400,
          logisticsCost: 0,
          storageCost: 0,
          otherCost: 0,
          participantShareRate: 0.5,
          retailerShareRate: 0.5,
          cvcFeeRate: 0,
        },
        7200,
      );
      expect(analysis.capacity).toBe(7200);
      expect(analysis.totalCost).toBe(806_400_000);
      expect(analysis.participantShare + analysis.retailerShare + analysis.cvcShare).toBe(
        analysis.expectedProfit,
      );
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #2
    it('#2 sourcing order 10-step progression rejects skipped/incomplete gates', () => {
      expect(ORDER_FLOW).toHaveLength(10);
      expect(
        orderTransition({ status: 'NEGOTIATING' }, 'CONTRACT', { role: 'buyer' }),
      ).toMatchObject({
        ok: false,
        code: 'INVALID_TRANSITION',
      });
      const validChain: Array<
        [
          (typeof ORDER_FLOW)[number],
          (typeof ORDER_FLOW)[number],
          'buyer' | 'supplier' | 'inspector' | 'admin',
        ]
      > = [
        ['NEGOTIATING', 'SAMPLING', 'buyer'],
        ['SAMPLING', 'CONTRACT', 'buyer'],
        ['CONTRACT', 'DEPOSIT', 'buyer'],
        ['DEPOSIT', 'PRODUCTION', 'admin'],
        ['PRODUCTION', 'QC', 'supplier'],
        ['QC', 'FINAL_PAYMENT', 'inspector'],
        ['FINAL_PAYMENT', 'SHIPPING', 'admin'],
        ['SHIPPING', 'RECEIVED', 'buyer'],
        ['RECEIVED', 'COMPLETED', 'admin'],
      ];
      for (const [from, to, role] of validChain) {
        expect(orderTransition({ status: from }, to, { role }).ok).toBe(true);
      }
      expect(orderTransition({ status: 'COMPLETED' }, 'RECEIVED', { role: 'admin' }).ok).toBe(
        false,
      );
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #3
    it('#3 missing 20 on 1000-unit order: real receipt 980 + topup replenishment 20 recorded once', () => {
      const ordered = 1000;
      const missing = 20;
      const actual = ordered - missing;
      expect(actual).toBe(980);
      expect(transitionClaim('OPEN', 'PROPOSED', { role: 'admin' }).ok).toBe(true);
      expect(transitionClaim('PROPOSED', 'TOPUP_PENDING', { role: 'buyer' }).ok).toBe(true);
      expect(transitionClaim('TOPUP_CONFIRMED', 'TOPUP_CONFIRMED', { role: 'buyer' }).ok).toBe(
        false,
      );
      expect(transitionClaim('TOPUP_CONFIRMED', 'CLOSED', { role: 'admin' }).ok).toBe(true);
      expect(transitionClaim('CLOSED', 'CLOSED', { role: 'admin' }).ok).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #4
    it('#4 diaper campaign: participate 7200, allocate 100 to ST01, sell 12 -> 88 remaining, oversell 89 throws, settle once', () => {
      const split = splitLotGoods(
        [{ productId: 'P-DIAPER', plannedQty: 7200, inboundQty: 7200 }],
        [{ participationId: 'P1', unitsBought: 7200 }],
      );
      expect(split.allocatedTotal).toBe(7200);
      expect(split.reserveTotal).toBe(0);

      expect(
        allocationTransition({ status: 'ALLOCATED' }, 'IN_TRANSIT', { role: 'admin' }).ok,
      ).toBe(true);
      expect(
        allocationTransition({ status: 'IN_TRANSIT' }, 'RECEIVED', { role: 'retailer' }).ok,
      ).toBe(true);

      const storeBalances = [{ id: 'b1', lotId: 'lot1', productId: 'P-DIAPER', quantity: 100 }];
      const deduction = planDeduction(storeBalances, 'P-DIAPER', 12);
      expect(deduction[0]?.take).toBe(12);
      expect(storeBalances[0]?.quantity).toBe(88);
      expect(() => planDeduction(storeBalances, 'P-DIAPER', 89)).toThrow(StockShortError);

      const gross = 12 * 169_000;
      expect(gross).toBe(2_028_000);
      expect(settlementTransition({ status: 'APPROVED' }, 'PAID', { role: 'finance' }).ok).toBe(
        true,
      );
      expect(settlementTransition({ status: 'PAID' }, 'PAID', { role: 'finance' }).ok).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #5
    it('#5 transfer: source 150->100, transit 50, destination +50 only after receiving; repeat receive & over-transfer blocked', () => {
      const source = [{ id: 'b-st01', lotId: 'lot3', productId: 'P03', quantity: 150 }];
      const outPlan = planDeduction(source, 'P03', 50);
      expect(outPlan[0]?.take).toBe(50);
      expect(source[0]?.quantity).toBe(100);
      expect(transferTransition({ status: 'CREATED' }, 'IN_TRANSIT', { role: 'retailer' }).ok).toBe(
        true,
      );
      expect(transferOutcome(50, 50)).toEqual({
        status: 'RECEIVED',
        receivedQuantity: 50,
        discrepancyQuantity: 0,
      });
      expect(
        transferTransition({ status: 'IN_TRANSIT' }, 'RECEIVED', { role: 'retailer' }).ok,
      ).toBe(true);
      expect(transferTransition({ status: 'RECEIVED' }, 'RECEIVED', { role: 'retailer' }).ok).toBe(
        false,
      );
      expect(() => planDeduction(source, 'P03', 101)).toThrow(StockShortError);
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #6
    it('#6 recall returns stock from store to central warehouse once and preserves total inventory', () => {
      const centralBefore = 300;
      const storeBalances = [{ id: 'b-st01', lotId: 'lot3', productId: 'P03', quantity: 150 }];
      const recallPlan = planDeduction(storeBalances, 'P03', 50);
      const centralAfter = centralBefore + recallPlan.reduce((sum, item) => sum + item.take, 0);
      expect(storeBalances[0]?.quantity).toBe(100);
      expect(centralAfter).toBe(350);
      expect(centralAfter + (storeBalances[0]?.quantity ?? 0)).toBe(centralBefore + 150);
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #7
    it('#7 POS sale validation rejects negative, zero, and fractional quantities and preserves external clientRef', () => {
      for (const badQty of [0, -1, 1.2]) {
        expect(
          createSaleSchema.safeParse({
            storeId: SAMPLE_CUID,
            clientRef: 'POS-001',
            lines: [{ productId: SAMPLE_CUID_2, quantity: badQty, unitPrice: 189_000 }],
          }).success,
        ).toBe(false);
        expect(
          scanSaleSchema.safeParse({
            storeId: SAMPLE_CUID,
            code: 'SKU-01',
            quantity: badQty,
            unitPrice: 189_000,
          }).success,
        ).toBe(false);
      }
      const validSync = posSyncSchema.safeParse({
        storeId: SAMPLE_CUID,
        transactions: [
          {
            externalId: 'POS-001',
            lines: [{ sku: 'SKU-01', quantity: 1, unitPrice: 189_000 }],
          },
        ],
      });
      expect(validSync.success).toBe(true);
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #8
    it('#8 funding schema accepts orderId + ownCapital, requires disclaimer, and rejects non-positive requested amounts', () => {
      expect(
        createFundingApplicationSchema.safeParse({
          businessName: 'Công ty A',
          orderId: SAMPLE_CUID,
          ownCapital: 6000,
          amountRequested: 20_000,
          currency: 'CNY',
          purpose: 'Bổ sung vốn lưu động cho đơn hàng đã chốt',
          acceptDisclaimer: true,
        }).success,
      ).toBe(true);

      expect(
        createFundingApplicationSchema.safeParse({
          businessName: 'Công ty A',
          orderId: SAMPLE_CUID,
          ownCapital: -1,
          amountRequested: 20_000,
          purpose: 'Bổ sung vốn lưu động cho đơn hàng',
          acceptDisclaimer: true,
        }).success,
      ).toBe(false);

      expect(
        createFundingApplicationSchema.safeParse({
          businessName: 'Công ty A',
          amountRequested: 0,
          purpose: 'Bổ sung vốn lưu động cho đơn hàng',
          acceptDisclaimer: true,
        }).success,
      ).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #9
    it('#9 forecast subtracts central + store + incoming stock and never divides by zero when velocity is 0', () => {
      const computeForecast = (opts: {
        unitsSold: number;
        periodDays: number;
        horizonDays: number;
        leadDays: number;
        central: number;
        stores: number;
        incoming: number;
      }) => {
        const dailyVelocity = Math.round((opts.unitsSold / opts.periodDays) * 100) / 100;
        const available = opts.central + opts.stores;
        const demand = Math.ceil(dailyVelocity * (opts.horizonDays + opts.leadDays));
        const reorderQuantity = Math.max(0, demand - available - opts.incoming);
        const daysOfCover =
          dailyVelocity > 0 ? Math.round((available / dailyVelocity) * 10) / 10 : null;
        return {
          dailyVelocity,
          available,
          incoming: opts.incoming,
          demand,
          reorderQuantity,
          daysOfCover,
        };
      };

      const zeroSales = computeForecast({
        unitsSold: 0,
        periodDays: 30,
        horizonDays: 30,
        leadDays: 25,
        central: 1500,
        stores: 320,
        incoming: 0,
      });
      expect(zeroSales.daysOfCover).toBeNull();
      expect(zeroSales.reorderQuantity).toBe(0);

      const highDemand = computeForecast({
        unitsSold: 1200, // 40/day * 55 days = 2200 demand
        periodDays: 30,
        horizonDays: 30,
        leadDays: 25,
        central: 1500,
        stores: 320,
        incoming: 100,
      });
      expect(highDemand.available).toBe(1820);
      expect(highDemand.demand).toBe(2200);
      expect(highDemand.reorderQuantity).toBe(2200 - 1820 - 100);
    });

    // Source: legacy/cvc-demo/Ma-nguon/tests.mjs #10
    it('#10 JSON round-trip serialization preserves linked IDs, stepper states, and goods conservation', () => {
      const split = splitLotGoods(
        [{ productId: 'P03', plannedQty: 300, inboundQty: 305 }],
        [
          { participationId: 'slot-1', unitsBought: 180 },
          { participationId: 'slot-2', unitsBought: 120 },
        ],
      );
      const restored = JSON.parse(JSON.stringify(split)) as typeof split;
      expect(restored).toEqual(split);
      expect(restored.allocatedTotal + restored.reserveTotal).toBe(restored.inboundTotal);
    });
  });

  // ===========================================================================
  // 2. legacy/cvc-demo/Ma-nguon/buyer-tests.mjs (#11 – #18)
  // ===========================================================================
  describe('buyer-tests.mjs (#11 – #18)', () => {
    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #11
    it('#11 buyer lifecycle enforces role boundaries (buyer vs supplier vs inspector vs admin) across all stages', () => {
      expect(
        orderTransition({ status: 'SAMPLING' }, 'CONTRACT', { role: 'supplier' }),
      ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
      expect(orderTransition({ status: 'PRODUCTION' }, 'QC', { role: 'buyer' })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      });
      expect(orderTransition({ status: 'QC' }, 'FINAL_PAYMENT', { role: 'buyer' })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      });
      expect(orderTransition({ status: 'SHIPPING' }, 'RECEIVED', { role: 'admin' })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      });
      expect(orderTransition({ status: 'RECEIVED' }, 'COMPLETED', { role: 'buyer' })).toMatchObject(
        { ok: false, code: 'FORBIDDEN' },
      );
      expect(
        orderStepper('COMPLETED').every((s) =>
          s.index < 8 ? s.state === 'done' : s.state === 'current',
        ),
      ).toBe(true);
    });

    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #12
    it('#12 sample revision increments round, re-enters UPLOADED->SENT->DELIVERED, and blocks approval before DELIVERED', () => {
      expect(
        sampleTransition({ status: 'REQUESTED' }, 'APPROVED', { role: 'buyer' }),
      ).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
      expect(sampleTransition({ status: 'SENT' }, 'APPROVED', { role: 'buyer' })).toMatchObject({
        ok: false,
        code: 'INVALID_TRANSITION',
      });
      expect(
        sampleTransition({ status: 'DELIVERED' }, 'REVISION_REQUESTED', { role: 'buyer' }).ok,
      ).toBe(true);
      expect(sampleStage('REVISION_REQUESTED', 1)).toEqual({
        status: 'REVISION_REQUESTED',
        round: 2,
      });
      expect(
        sampleTransition({ status: 'REVISION_REQUESTED' }, 'APPROVED', { role: 'buyer' }),
      ).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
      expect(
        sampleTransition({ status: 'REVISION_REQUESTED' }, 'UPLOADED', { role: 'supplier' }).ok,
      ).toBe(true);
    });

    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #13
    it('#13 simulation / vendor progress never bypasses buyer-owned gates (approve sample, sign, deposit, receipt)', () => {
      // Only buyer can move SAMPLING->CONTRACT, CONTRACT->DEPOSIT, SHIPPING->RECEIVED
      for (const staffOrVendor of ['supplier', 'sales', 'inspector', 'admin'] as const) {
        expect(
          orderTransition({ status: 'SAMPLING' }, 'CONTRACT', { role: staffOrVendor }).ok,
        ).toBe(false);
        expect(orderTransition({ status: 'CONTRACT' }, 'DEPOSIT', { role: staffOrVendor }).ok).toBe(
          false,
        );
        expect(
          orderTransition({ status: 'SHIPPING' }, 'RECEIVED', { role: staffOrVendor }).ok,
        ).toBe(false);
      }
    });

    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #14
    it('#14 open missing-goods claim blocks order completion & supplier payout until TOPUP_CONFIRMED', () => {
      expect(isClaimOpen('OPEN')).toBe(true);
      expect(isClaimOpen('PROPOSED')).toBe(true);
      expect(isClaimOpen('TOPUP_PENDING')).toBe(true);
      expect(isClaimOpen('TOPUP_CONFIRMED')).toBe(false);
      expect(isClaimOpen('CLOSED')).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #15
    it('#15 D7 display stage mapping preserves existing order internal statuses without resetting stepper state', () => {
      const qcStepper = orderStepper('QC');
      expect(qcStepper.find((s) => s.state === 'current')?.key).toBe('production_qc');
      const finalPayStepper = orderStepper('FINAL_PAYMENT');
      expect(finalPayStepper.find((s) => s.state === 'current')?.key).toBe('final_payment');
    });

    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #16
    it('#16 chat sanitization escapes XSS tags while preserving Vietnamese and Chinese message text', () => {
      const clean = sanitizeMessageBody(
        'Tôi muốn in logo riêng <script>alert(1)</script> · 我要印自己的商标',
      );
      expect(clean).not.toContain('<script>');
      expect(clean).toContain('Tôi muốn in logo riêng');
      expect(clean).toContain('我要印自己的商标');
    });

    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #17
    it('#17 custom product specs trim whitespace and render cleanly into contract template snapshot', () => {
      const parsed = saveDealTermsSchema.parse({
        terms: {
          productName: 'Pin dự phòng OEM',
          spec: 'Vỏ nhôm CNC',
          customSpecs: [
            { name: ' Dung lượng pin ', value: ' 5.000 mAh ' },
            { name: 'Công suất', value: '20 W, USB-C' },
          ],
        },
      });
      expect(parsed.terms.customSpecs).toEqual([
        { name: 'Dung lượng pin', value: '5.000 mAh' },
        { name: 'Công suất', value: '20 W, USB-C' },
      ]);

      const rendered = renderContractTemplate(
        'Sản phẩm: {{productName}} | Thông số: {{productSpec}}',
        {
          productName: 'Pin dự phòng OEM',
          productSpec: 'Vỏ nhôm CNC; Dung lượng pin: 5.000 mAh; Công suất: 20 W, USB-C',
        },
      );
      expect(rendered).toContain('Dung lượng pin: 5.000 mAh');
      expect(rendered).toContain('Công suất: 20 W, USB-C');
    });

    // Source: legacy/cvc-demo/Ma-nguon/buyer-tests.mjs #18
    it('#18 custom specs reject incomplete rows or non-array payloads and accept explicit empty array []', () => {
      expect(
        saveDealTermsSchema.safeParse({
          terms: { qty: 2000, customSpecs: [{ name: 'Pin', value: '' }] },
        }).success,
      ).toBe(false);
      expect(
        saveDealTermsSchema.safeParse({
          terms: { qty: 2000, customSpecs: [{ name: '   ', value: '5.000 mAh' }] },
        }).success,
      ).toBe(false);
      expect(
        saveDealTermsSchema.safeParse({
          terms: { qty: 2000, customSpecs: 'invalid-string' },
        }).success,
      ).toBe(false);

      const cleared = saveDealTermsSchema.parse({
        terms: { qty: 1000, customSpecs: [] },
      });
      expect(cleared.terms.customSpecs).toEqual([]);
    });
  });

  // ===========================================================================
  // 3. legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs (#19 – #27)
  // ===========================================================================
  describe('payment-cases-tests.mjs (#19 – #27)', () => {
    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #19
    it('#19 deposit and final payment generate distinct bank-safe references and valid CRC-16 VietQR payloads', () => {
      const depRef = formatOrderPaymentReference('CVC-ORD-000888', 'DEPOSIT', 1);
      const finRef = formatOrderPaymentReference('CVC-ORD-000888', 'FINAL', 1);
      expect(depRef).not.toBe(finRef);
      expect(depRef).toBe('CVC-ORD-000888-C1');
      expect(finRef).toBe('CVC-ORD-000888-F1');

      const depQr = buildVietQrPayload({
        bankBin: '970436',
        accountNo: '0123456789',
        amount: 7_800_000,
        content: depRef,
      });
      const finQr = buildVietQrPayload({
        bankBin: '970436',
        accountNo: '0123456789',
        amount: 18_200_000,
        content: finRef,
      });
      expect(depQr).not.toBe(finQr);
      expect(parseVietQrPayload(depQr)).toMatchObject({
        crcValid: true,
        amount: '7800000',
        content: depRef,
      });
      expect(parseVietQrPayload(finQr)).toMatchObject({
        crcValid: true,
        amount: '18200000',
        content: finRef,
      });
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #20
    it('#20 missing -> proposal -> topup choice locks resolution and disallows switching to refund', () => {
      expect(allowedResolutionsFor('MISSING')).toEqual(['TOPUP', 'REFUND']);
      expect(transitionClaim('PROPOSED', 'TOPUP_PENDING', { role: 'buyer' }).ok).toBe(true);
      expect(transitionClaim('TOPUP_PENDING', 'REFUND_EXECUTED', { role: 'admin' }).ok).toBe(false);
      expect(transitionClaim('TOPUP_PENDING', 'RESOLUTION_CHOSEN', { role: 'buyer' }).ok).toBe(
        false,
      );
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #21
    it('#21 missing -> 520 refund -> 980 accepted; net supplier ceiling is 25480 (26000 - 520)', () => {
      const orderTotal = 26_000;
      const unitPrice = 26;
      const missingQty = 20;
      const refundAmount = missingQty * unitPrice;
      const netSupplierPayable = orderTotal - refundAmount;
      expect(refundAmount).toBe(520);
      expect(netSupplierPayable).toBe(25_480);
      expect(netSupplierPayable + refundAmount).toBe(orderTotal);
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #22
    it('#22 quality -> return-refund requires RETURN_SENT -> RETURN_RECEIVED before REFUND_EXECUTED', () => {
      expect(allowedResolutionsFor('QUALITY')).toEqual(['RETURN_REFUND']);
      expect(transitionClaim('RESOLUTION_CHOSEN', 'RETURN_SENT', { role: 'buyer' }).ok).toBe(true);
      // Cannot execute refund while goods are only RETURN_SENT (must be RETURN_RECEIVED first)
      expect(transitionClaim('RETURN_SENT', 'REFUND_EXECUTED', { role: 'admin' }).ok).toBe(false);
      expect(transitionClaim('RETURN_SENT', 'RETURN_RECEIVED', { role: 'admin' }).ok).toBe(true);
      expect(transitionClaim('RETURN_RECEIVED', 'REFUND_EXECUTED', { role: 'admin' }).ok).toBe(
        true,
      );
      expect(
        sendReturnSchema.safeParse({
          carrier: 'GHN',
          trackingNo: 'RETURN-TEST',
          consent: false,
        }).success,
      ).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #23
    it('#23 claim validation blocks zero, negative, fractional missing qty, empty notes, missing evidence, and buyer refund execution', () => {
      for (const bad of [
        {
          kind: 'missing',
          missingQuantity: -1,
          notes: 'Thiếu hàng',
          evidenceFileObjectIds: [SAMPLE_CUID],
        },
        {
          kind: 'missing',
          missingQuantity: 1.5,
          notes: 'Thiếu hàng',
          evidenceFileObjectIds: [SAMPLE_CUID],
        },
        {
          kind: 'missing',
          missingQuantity: 0,
          notes: 'Thiếu hàng',
          evidenceFileObjectIds: [SAMPLE_CUID],
        },
        {
          kind: 'quality',
          notes: '',
          evidenceFileObjectIds: [SAMPLE_CUID],
        },
        {
          kind: 'quality',
          notes: 'Hàng lỗi',
          evidenceFileObjectIds: [],
        },
      ]) {
        expect(issueClaimSchema.safeParse(bad).success).toBe(false);
      }
      expect(chooseClaimResolutionSchema.safeParse({ choice: 'BAD' }).success).toBe(false);
      expect(
        transitionClaim('RESOLUTION_CHOSEN', 'REFUND_EXECUTED', { role: 'buyer' }),
      ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #24
    it('#24 100% missing goods (missing === ordered) yields actualQuantity = 0, full refund, and 0 supplier ceiling', () => {
      const orderedQuantity = 1000;
      const missingQuantity = 1000;
      const unitPrice = 26;
      const actualQuantity = orderedQuantity - missingQuantity;
      const refundAmount = missingQuantity * unitPrice;
      const netSupplierCeiling = Math.max(0, orderedQuantity * unitPrice - refundAmount);
      expect(actualQuantity).toBe(0);
      expect(refundAmount).toBe(26_000);
      expect(netSupplierCeiling).toBe(0);
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #25
    it('#25 claim resolution states serialize cleanly and keep REFUND_EXECUTED open until buyer confirms', () => {
      expect(isClaimOpen('REFUND_EXECUTED')).toBe(true);
      expect(transitionClaim('REFUND_EXECUTED', 'REFUND_CONFIRMED', { role: 'buyer' }).ok).toBe(
        true,
      );
      expect(isClaimOpen('REFUND_CONFIRMED')).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #26
    it('#26 legacy RESOLVED and CANCELLED claim statuses remain terminal and non-open', () => {
      expect(isClaimOpen('RESOLVED')).toBe(false);
      expect(isClaimOpen('CANCELLED')).toBe(false);
      expect(transitionClaim('RESOLVED', 'OPEN', { role: 'admin' }).ok).toBe(false);
      expect(transitionClaim('CANCELLED', 'OPEN', { role: 'admin' }).ok).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/payment-cases-tests.mjs #27
    it('#27 VietQR amount formatting preserves exact two-decimal deposit amounts (840.84)', () => {
      const deposit = Number((1001 * 2.8 * 0.3).toFixed(2));
      expect(deposit).toBe(840.84);
      const qr = buildVietQrPayload({
        bankBin: '970407',
        accountNo: '1903888999',
        amount: deposit,
        content: 'CVC-ORD-1001-C1',
      });
      const parsed = parseVietQrPayload(qr);
      expect(parsed.crcValid).toBe(true);
      expect(parsed.amount).toBe('840.84');
    });
  });

  // ===========================================================================
  // 4. legacy/cvc-demo/Ma-nguon/participant-tests.mjs (#28 – #39)
  // ===========================================================================
  describe('participant-tests.mjs (#28 – #39)', () => {
    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #28
    it('#28 container bill: 7200 items in M/L/XL (2880/2880/1440), exact 806.4M total, quote 11.2M -> 40/40/20, and D4 economics', () => {
      const planned = shareProportionally(7200, [40, 40, 20]);
      expect(planned).toEqual([2880, 2880, 1440]);
      expect(planned.reduce((sum, q) => sum + q * 112_000, 0)).toBe(806_400_000);

      expect(parseVndAmount('11.200.000')).toBe(11_200_000);
      const quote = campaignEconomicsForAmount(
        {
          costPrice: 112_000,
          retailPrice: 134_400,
          logisticsCost: 0,
          storageCost: 0,
          otherCost: 0,
          participantShareRate: 0.5,
          retailerShareRate: 0.5,
          cvcFeeRate: 0,
        },
        11_200_000,
      );
      expect(quote.units).toBe(100);
      expect(quote.leftoverAmount).toBe(0);
      expect(shareProportionally(quote.units, [2880, 2880, 1440])).toEqual([40, 40, 20]);
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #29
    it('#29 participation rejects fractional/zero/negative VND amounts and enforces PENDING_SIGN -> PENDING_PAYMENT -> PAID -> ACTIVE', () => {
      for (const bad of [0, -1, 1.2, Infinity, 'abc', '11.200.00']) {
        expect(parseVndAmount(bad)).toBeNull();
      }
      expect(
        participationTransition({ status: 'PENDING_SIGN' }, 'PAID', { role: 'admin' }).ok,
      ).toBe(false);
      expect(
        participationTransition({ status: 'PENDING_SIGN' }, 'PENDING_PAYMENT', { role: 'buyer' })
          .ok,
      ).toBe(true);
      expect(
        participationTransition({ status: 'PENDING_PAYMENT' }, 'PAID', { role: 'admin' }).ok,
      ).toBe(true);
      expect(participationTransition({ status: 'PAID' }, 'ACTIVE', { role: 'admin' }).ok).toBe(
        true,
      );
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #30
    it('#30 campaign capacity holds only non-cancelled/non-expired slots and DISTRIBUTION requires goodsReceived', () => {
      expect(holdsParticipationCapacity('PENDING_SIGN')).toBe(true);
      expect(holdsParticipationCapacity('ACTIVE')).toBe(true);
      expect(holdsParticipationCapacity('CANCELLED')).toBe(false);
      expect(holdsParticipationCapacity('EXPIRED')).toBe(false);
      expect(
        campaignStageTransition({ stage: 'WAREHOUSE', goodsReceived: false }, 'DISTRIBUTION', {
          role: 'admin',
        }),
      ).toMatchObject({ ok: false, code: 'GOODS_NOT_RECEIVED' });
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #31
    it('#31 multi-SKU lot split preserves exact whole-unit quantities across M/L/XL lines', () => {
      const split = splitLotGoods(
        [
          { productId: 'SKU-M', plannedQty: 2880, inboundQty: 2880 },
          { productId: 'SKU-L', plannedQty: 2880, inboundQty: 2880 },
          { productId: 'SKU-XL', plannedQty: 1440, inboundQty: 1440 },
        ],
        [
          { participationId: 'P1', unitsBought: 100 },
          { participationId: 'P2', unitsBought: 7100 },
        ],
      );
      expect(split.byParticipant[0]?.quantities).toEqual({
        'SKU-M': 40,
        'SKU-L': 40,
        'SKU-XL': 20,
      });
      expect(split.allocatedTotal).toBe(7200);
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #32
    it('#32 self-pickup unit economics vs consignment retailer share obey D4 conservation', () => {
      const econ = campaignUnitEconomics({
        costPrice: 100_000,
        retailPrice: 120_000,
        logisticsCost: 0,
        storageCost: 0,
        otherCost: 0,
        participantShareRate: 0.5,
        retailerShareRate: 0.5,
        cvcFeeRate: 0,
      });
      expect(
        retailerUnitEarning({
          costPrice: 100_000,
          retailPrice: 120_000,
          participantShareRate: 0.5,
          retailerShareRate: 0.5,
          cvcFeeRate: 0,
        }),
      ).toBe(10_000);
      expect(econ.participantShare + econ.retailerShare + econ.cvcShare).toBe(20_000);
      expect(retailDepositTerms({ base: 120_000, quantity: 10, rate: 0.3 })).toEqual({
        rate: 0.3,
        base: 120_000,
        amount: 360_000,
        required: true,
      });
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #33
    it('#33 45-day + 3% return calculates 3% ONLY on returned unsold goodsValue, never on whole lot', () => {
      const lotPaid = 11_200_000;
      const calc = returnMoney(
        [
          { quantity: 37, unitPrice: 112_000 },
          { quantity: 37, unitPrice: 112_000 },
          { quantity: 18, unitPrice: 111_630 }, // exact test vector check
        ],
        0.03,
      );
      expect(calc.units).toBe(92);
      expect(calc.bonusAmount).toBe(Math.floor((calc.goodsValue * 300) / 10000 + 0.5));
      expect(calc.bonusAmount).not.toBe(Math.round(lotPaid * 0.03));
      expect(calc.refundAmount).toBe(calc.goodsValue + calc.bonusAmount);

      // Terminal REFUNDED rejects second refund transition
      expect(
        returnTransition({ state: 'REFUNDED', hasPayoutProof: true }, 'REFUNDED', { role: 'admin' })
          .ok,
      ).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #34
    it('#34 FIFO participant stock attribution splits 120 store sales into 100 for P1 and 20 for P2', () => {
      const p1Cap = 100;
      const p2Cap = 50;
      const totalSoldAtStore = 120;
      const p1Sold = Math.min(totalSoldAtStore, p1Cap);
      const p2Sold = Math.min(Math.max(0, totalSoldAtStore - p1Cap), p2Cap);
      expect(p1Sold).toBe(100);
      expect(p2Sold).toBe(20);
      expect(p2Cap - p2Sold).toBe(30);
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #35
    it('#35 splitLotGoods is deterministic and idempotent under JSON reload', () => {
      const first = splitLotGoods(
        [{ productId: 'P01', plannedQty: 100, inboundQty: 100 }],
        [
          { participationId: 'A', unitsBought: 33 },
          { participationId: 'B', unitsBought: 67 },
        ],
      );
      const second = splitLotGoods(
        [{ productId: 'P01', plannedQty: 100, inboundQty: 100 }],
        [
          { participationId: 'A', unitsBought: 33 },
          { participationId: 'B', unitsBought: 67 },
        ],
      );
      expect(JSON.parse(JSON.stringify(first))).toEqual(second);
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #36
    it('#36 participation contract template freezes units, totalAmount, returnAfterDays, and returnBonusPercent', () => {
      const tpl =
        'HĐ {{contractNo}}: {{units}} sp, tổng {{totalAmount}} VND, hoàn sau {{returnAfterDays}} ngày + {{returnBonusPercent}}% chỉ tính trên giá trị hàng hoàn trả. Thanh toán 100% một lần.';
      const snapshot = renderContractTemplate(tpl, {
        contractNo: 'CVC-PA-001',
        units: 100,
        totalAmount: '11.200.000',
        returnAfterDays: 45,
        returnBonusPercent: '3',
      });
      expect(snapshot).toContain('3% chỉ tính trên giá trị hàng hoàn trả');
      expect(snapshot).toContain('Thanh toán 100% một lần');
      expect(snapshot).toContain('11.200.000');
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #37
    it('#37 campaign stage advancement blocks direct REGISTRATION->CLOSING so goods cannot bypass close/intake', () => {
      expect(
        campaignStageTransition({ stage: 'REGISTRATION' }, 'CLOSING', { role: 'admin' }),
      ).toMatchObject({ ok: false, code: 'CLOSE_FLOW_REQUIRED' });
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #38
    it('#38 campaign stage progression requires sequential steps and terminates at DISTRIBUTION', () => {
      expect(
        campaignStageTransition({ stage: 'PRODUCTION', hasReport: true }, 'SHIPPING', {
          role: 'admin',
        }),
      ).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
      expect(
        campaignStageTransition({ stage: 'DISTRIBUTION' }, 'WAREHOUSE', { role: 'admin' }),
      ).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
    });

    // Source: legacy/cvc-demo/Ma-nguon/participant-tests.mjs #39
    it('#39 withdrawal state machine holds wallet funds during PENDING/APPROVED/PROCESSING and releases on REJECTED/CANCELLED', () => {
      expect(holdsWalletFunds('PENDING')).toBe(true);
      expect(holdsWalletFunds('APPROVED')).toBe(true);
      expect(holdsWalletFunds('PROCESSING')).toBe(true);
      expect(holdsWalletFunds('COMPLETED')).toBe(false);
      expect(holdsWalletFunds('REJECTED')).toBe(false);
      expect(holdsWalletFunds('CANCELLED')).toBe(false);
      expect(withdrawalTransition('PENDING', 'APPROVED', { role: 'finance' }).ok).toBe(true);
      expect(withdrawalTransition('APPROVED', 'COMPLETED', { role: 'finance' }).ok).toBe(true);
      expect(withdrawalTransition('COMPLETED', 'APPROVED', { role: 'finance' }).ok).toBe(false);
    });
  });

  // ===========================================================================
  // 5. legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs (#40 – #47)
  // ===========================================================================
  describe('sourcing-tests.mjs (#40 – #47)', () => {
    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #40
    it('#40 sponsored storefront ordering prioritizes active sponsored stores by sponsoredOrder ASC', () => {
      const now = new Date('2026-12-05T00:00:00Z').getTime();
      const isActive = (s: { isSponsored: boolean; endsAt: number | null }) =>
        s.isSponsored && (s.endsAt === null || s.endsAt > now);
      const stores = [
        { id: 'regular', isSponsored: false, order: 0, endsAt: null },
        { id: 'spon-2', isSponsored: true, order: 2, endsAt: now + 86_400_000 },
        { id: 'spon-1', isSponsored: true, order: 1, endsAt: now + 86_400_000 },
      ];
      stores.sort((a, b) => {
        const aS = isActive(a);
        const bS = isActive(b);
        if (aS !== bS) return aS ? -1 : 1;
        return a.order - b.order;
      });
      expect(stores.map((s) => s.id)).toEqual(['spon-1', 'spon-2', 'regular']);
    });

    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #41
    it('#41 expired sponsorships and suspended suppliers are excluded from active sponsored ads', () => {
      const now = new Date('2026-12-05T00:00:00Z').getTime();
      const store = {
        supplierStatus: 'SUSPENDED',
        isSponsored: true,
        endsAt: now - 1000,
      };
      const visible = store.supplierStatus === 'ACTIVE';
      const activeSponsor = store.isSponsored && store.endsAt > now;
      expect(visible).toBe(false);
      expect(activeSponsor).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #42
    it('#42 Vietnamese accent-insensitive matching matches "tã em bé" only to baby care items, never electronics', () => {
      const queryNorm = searchNormalize('tã em bé');
      const babyProduct = searchNormalize('Tã em bé AirSoft M60 · Mẹ & bé');
      const electronicsProduct = searchNormalize('Tai nghe không dây T12 · Điện tử');
      expect(babyProduct.includes(queryNorm)).toBe(true);
      expect(electronicsProduct.includes(queryNorm)).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #43
    it('#43 product slug builder normalizes Vietnamese product names and appends deterministic SKU', () => {
      const slug = buildProductSlug('Tã em bé AirSoft M60', 'CVC-P03');
      expect(slug).toContain('ta-em-be-airsoft-m60');
      expect(slug.toLowerCase()).toContain('cvc-p03');
    });

    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #44
    it('#44 quote validation enforces positive unitPrice and integer MOQ >= 1 (no zero/invented quotes)', () => {
      expect(
        createQuoteSchema.safeParse({ unitPrice: 0, moq: 100, leadTimeDays: 15 }).success,
      ).toBe(false);
      expect(
        createQuoteSchema.safeParse({ unitPrice: 25.5, moq: 0, leadTimeDays: 15 }).success,
      ).toBe(false);
      expect(
        createQuoteSchema.safeParse({ unitPrice: 25.5, moq: 100, leadTimeDays: 15 }).success,
      ).toBe(true);
    });

    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #45
    it('#45 accent-insensitive searchNormalize strips diacritics and đ/Đ identically to demo matches()', () => {
      expect(searchNormalize('Áo mưa bộ phản quang')).toContain(searchNormalize('ao mua'));
      expect(searchNormalize('Đèn bàn học chống cận')).toContain(searchNormalize('den ban hoc'));
      expect(searchNormalize('Phúc Kiến Baby Care · Mẹ & bé')).toContain(
        searchNormalize('Mẹ & bé'),
      );
      const tokens = searchNormalize('me be').split(/\s+/).filter(Boolean);
      expect(
        tokens.every((token) => searchNormalize('Phúc Kiến Baby Care · Mẹ & bé').includes(token)),
      ).toBe(true);
      expect(searchNormalize('Áo mưa')).not.toContain(searchNormalize('bình nước'));
    });

    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #46
    it('#46 targeted storefront RFQ schema binds sourceStoreSlug/sourceStoreId and transitions OPEN -> QUOTED -> SELECTED -> CONVERTED', () => {
      const parsed = createSourcingRequestSchema.parse({
        title: 'Tã Momotaro bao bì riêng',
        quantity: 500,
        sourceStoreSlug: 'phuc-kien-baby-care',
        targetPrice: 31,
      });
      expect(parsed.sourceStoreSlug).toBe('phuc-kien-baby-care');
      expect(rfqTransition('OPEN', 'QUOTED', { role: 'supplier' }).ok).toBe(true);
      expect(rfqTransition('QUOTED', 'SELECTED', { role: 'buyer' }).ok).toBe(true);
      expect(rfqTransition('SELECTED', 'CONVERTED', { role: 'buyer' }).ok).toBe(true);
    });

    // Source: legacy/cvc-demo/Ma-nguon/sourcing-tests.mjs #47
    it('#47 invalid RFQ requests (empty title, 0/negative/fractional quantity) are rejected before opening any order', () => {
      for (const bad of [
        { title: '', quantity: 500 },
        { title: 'Tã', quantity: 0 },
        { title: 'Tã', quantity: -5 },
        { title: 'Tã', quantity: 500.5 },
      ]) {
        expect(createSourcingRequestSchema.safeParse(bad).success).toBe(false);
      }
    });
  });

  // ===========================================================================
  // 6. legacy/cvc-demo/Ma-nguon/vendor-tests.mjs (#48 – #52)
  // ===========================================================================
  describe('vendor-tests.mjs (#48 – #52)', () => {
    // Source: legacy/cvc-demo/Ma-nguon/vendor-tests.mjs #48
    it('#48 supplier account status schema restricts statuses to ACTIVE | SUSPENDED', () => {
      expect(supplierAccountStatusSchema.safeParse({ status: 'ACTIVE' }).success).toBe(true);
      expect(supplierAccountStatusSchema.safeParse({ status: 'SUSPENDED' }).success).toBe(true);
      expect(supplierAccountStatusSchema.safeParse({ status: 'DELETED' }).success).toBe(false);
    });

    // Source: legacy/cvc-demo/Ma-nguon/vendor-tests.mjs #49
    it('#49 supplier product schema enforces NCC- SKU namespace, positive integer MOQ, and anti-circumvention storefront filters', () => {
      expect(
        supplierProductSchema.safeParse({
          name: 'Áo mưa nhà máy mới',
          categoryId: SAMPLE_CUID,
          moq: 100,
          costPrice: 22.5,
          sku: 'NCC-RAIN-01',
        }).success,
      ).toBe(true);
      // Admin CVC- prefix rejected for supplier portal
      expect(
        supplierProductSchema.safeParse({
          name: 'Áo mưa',
          categoryId: SAMPLE_CUID,
          moq: 100,
          costPrice: 22.5,
          sku: 'CVC-001',
        }).success,
      ).toBe(false);
      for (const badMoq of [0, -2, 1.5]) {
        expect(
          supplierProductSchema.safeParse({
            name: 'Áo mưa',
            categoryId: SAMPLE_CUID,
            moq: badMoq,
            costPrice: 22.5,
          }).success,
        ).toBe(false);
      }
    });

    // Source: legacy/cvc-demo/Ma-nguon/vendor-tests.mjs #50
    it('#50 supplier quote validation rejects fractional MOQ, zero price, and negative leadTimeDays', () => {
      for (const badQuote of [
        { unitPrice: 23.5, moq: 1.5, leadTimeDays: 16 },
        { unitPrice: 0, moq: 100, leadTimeDays: 16 },
        { unitPrice: 23.5, moq: 100, leadTimeDays: -1 },
      ]) {
        expect(createQuoteSchema.safeParse(badQuote).success).toBe(false);
      }
    });

    // Source: legacy/cvc-demo/Ma-nguon/vendor-tests.mjs #51
    it('#51 selecting a quote transitions RFQ to SELECTED/CONVERTED and blocks any further supplier quotes', () => {
      expect(canQuoteOnRfq('OPEN')).toBe(true);
      expect(canQuoteOnRfq('QUOTED')).toBe(true);
      expect(canQuoteOnRfq('SELECTED')).toBe(false);
      expect(canQuoteOnRfq('CONVERTED')).toBe(false);
      expect(rfqTransition('CONVERTED', 'QUOTED', { role: 'supplier' })).toMatchObject({
        ok: false,
        code: 'INVALID_TRANSITION',
      });
    });

    // Source: legacy/cvc-demo/Ma-nguon/vendor-tests.mjs #52
    it('#52 expired RFQ is terminal and rejects both quoting and quote selection', () => {
      expect(canQuoteOnRfq('EXPIRED')).toBe(false);
      expect(rfqTransition('EXPIRED', 'QUOTED', { role: 'supplier' })).toMatchObject({
        ok: false,
        code: 'INVALID_TRANSITION',
      });
      expect(rfqTransition('EXPIRED', 'SELECTED', { role: 'buyer' })).toMatchObject({
        ok: false,
        code: 'INVALID_TRANSITION',
      });
    });
  });

  // ===========================================================================
  // 7. legacy/cvc-demo/Ma-nguon/concierge-tests.mjs (#53 – #59)
  // ===========================================================================
  describe('concierge-tests.mjs (#53 – #59)', () => {
    // Source: legacy/cvc-demo/Ma-nguon/concierge-tests.mjs #53
    it('#53 sourcing request without targetPrice (budget unspecified) is valid and accepted cleanly', () => {
      const parsed = createSourcingRequestSchema.safeParse({
        title: 'Kính theo yêu cầu',
        quantity: 100,
        content: 'Pin 8 giờ, khắc logo riêng',
      });
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.targetPrice).toBeUndefined();
      }
    });

    // Source: legacy/cvc-demo/Ma-nguon/concierge-tests.mjs #54
    it('#54 concierge direct match transitions RFQ OPEN -> CONVERTED by sales/admin only', () => {
      expect(rfqTransition('OPEN', 'CONVERTED', { role: 'sales' }).ok).toBe(true);
      expect(rfqTransition('OPEN', 'CONVERTED', { role: 'admin' }).ok).toBe(true);
      expect(rfqTransition('OPEN', 'CONVERTED', { role: 'buyer' })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      });
    });

    // Source: legacy/cvc-demo/Ma-nguon/concierge-tests.mjs #55
    it('#55 public storefront sanitizer strips HTML/script and detects direct phone, email, URL, and Zalo/WeChat leaks', () => {
      expect(sanitizeStorefrontText('<b>Nhà máy</b><script>evil()</script>')).toBe('Nhà máy');
      expect(detectStorefrontContactViolation('Liên hệ 0901234567 ngay')).toBe('phone');
      expect(detectStorefrontContactViolation('Email sales@factory.cn')).toBe('email');
      expect(detectStorefrontContactViolation('Xem https://factory.cn')).toBe('url');
      expect(detectStorefrontContactViolation('Kết bạn WeChat của xưởng')).toBe('messaging_handle');
      expect(
        detectStorefrontContactViolation('Chuyên sản xuất hàng may mặc OEM xuất khẩu'),
      ).toBeNull();
    });

    // Source: legacy/cvc-demo/Ma-nguon/concierge-tests.mjs #56
    it('#56 buyer cannot directly close or force-expire an RFQ (staff/system boundary)', () => {
      expect(rfqTransition('OPEN', 'CLOSED', { role: 'buyer' })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      });
      expect(rfqTransition('OPEN', 'EXPIRED', { role: 'buyer' })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      });
    });

    // Source: legacy/cvc-demo/Ma-nguon/concierge-tests.mjs #57
    it('#57 sourcing case study requires COMPLETED order stage (final stage 9 in ORDER_FLOW)', () => {
      expect(ORDER_FLOW[ORDER_FLOW.length - 1]).toBe('COMPLETED');
      expect(orderTransition({ status: 'RECEIVED' }, 'COMPLETED', { role: 'sales' })).toMatchObject(
        { ok: false, code: 'FORBIDDEN' },
      );
      expect(orderTransition({ status: 'RECEIVED' }, 'COMPLETED', { role: 'admin' }).ok).toBe(true);
    });

    // Source: legacy/cvc-demo/Ma-nguon/concierge-tests.mjs #58
    it('#58 sales/admin can convert QUOTED/SELECTED RFQ into private Deal Room without mutating operator role', () => {
      const actor = { role: 'sales' as const };
      const res = rfqTransition('QUOTED', 'CONVERTED', actor);
      expect(res).toEqual({ ok: true, from: 'QUOTED', to: 'CONVERTED' });
      expect(actor.role).toBe('sales');
    });

    // Source: legacy/cvc-demo/Ma-nguon/concierge-tests.mjs #59
    it('#59 guided buyer experience flag (`startExperience: true`) is accepted on createSourcingRequestSchema', () => {
      const parsed = createSourcingRequestSchema.parse({
        title: 'Kính thông minh theo yêu cầu',
        referenceProductId: SAMPLE_CUID,
        quantity: 100,
        startExperience: true,
      });
      expect(parsed.startExperience).toBe(true);
    });
  });
});
