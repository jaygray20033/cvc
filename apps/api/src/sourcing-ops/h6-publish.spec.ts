jest.mock('./proposal-approval', () => ({
  proposalVersion: jest.fn().mockReturnValue('version'),
  checkApproval: jest
    .fn()
    .mockResolvedValue({ position: 0, view: { token: 'approved' }, source: { fields: {} } }),
  approvalReader: jest.fn(),
}));
jest.mock('./sourcing-write', () => ({
  ...jest.requireActual('./sourcing-write'),
  recordBatch: jest.fn(),
}));
import { ConflictException, UnprocessableEntityException } from '@nestjs/common';

import type { AuditService } from '../common/audit/audit.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { publishOptionsSchema } from './vn-intake.dto';
import { VnIntakeService } from './vn-intake.service';

const actor = { sub: 'staff', role: 'sales', email: 'staff@example.test', sid: 'session' };
const option = {
  quoteId: 'q',
  priceCny: '1.2345',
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
  specs: [{ key: 'spec_1', offered: '12' }],
};

function harness() {
  const tx = {
    $queryRaw: jest.fn(),
    sourcingIntakeSheet: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        claimedByVnUserId: 'staff',
        updatedAt: new Date(),
        status: 'CN_QUOTED',
        request: {
          status: 'OPEN',
          buyerId: 'buyer',
          assignedToId: 'staff',
          requestNo: 'RFQ',
          structuredSpecs: [{ label: 'Length', value: '10', unit: 'cm' }],
        },
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    warehouseQuoteHistory: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'q',
          warehouseSupplierId: 'factory',
          warehouseSupplier: { province: 'GD', contactPhone: 'secret' },
          moq: 3,
          incoterms: 'FOB',
          taxIncluded: false,
          specMatchStatus: 'EXACT_MATCH',
        },
      ]),
    },
    sourcingOptionProposal: { create: jest.fn().mockResolvedValue({ id: 'proposal' }) },
  };
  const emit = jest.fn();
  const service = new VnIntakeService(
    { $transaction: (fn: (client: typeof tx) => unknown) => fn(tx) } as unknown as PrismaService,
    {
      assertVnIntakeOrAdmin: jest.fn(),
      resolveStaffContext: jest
        .fn()
        .mockResolvedValue({ isVnSide: true, sourcingRole: 'VN_INTAKE' }),
    } as unknown as SourcingDataSeparationService,
    {} as AuditService,
    {
      emit,
      stage:
        async (_tx: unknown, ...args: unknown[]) =>
        () =>
          emit(...args),
    } as unknown as NotificationsService,
  );
  return { service, tx, emit };
}

describe('H6 sourcing option publication', () => {
  it('rejects duplicate candidates and invalid decimal inputs', () => {
    expect(publishOptionsSchema.safeParse({ options: [option] }).success).toBe(false);
    expect(publishOptionsSchema.safeParse({ reviewed: true, options: [option] }).success).toBe(
      true,
    );
    for (const priceCny of ['0', '1e2', '-2', '1.00001'])
      expect(
        publishOptionsSchema.safeParse({ reviewed: true, options: [{ ...option, priceCny }] })
          .success,
      ).toBe(false);
    expect(
      publishOptionsSchema.safeParse({ reviewed: true, options: [option, option] }).success,
    ).toBe(false);
  });
  it('publishes decimal prices and reviewed specifications, then notifies the owner', async () => {
    const { service, tx, emit } = harness();
    await service.publishOptions(actor, 'r', {
      previewVersion: 'version',
      reviewed: true,
      options: [option],
    });
    expect(tx.warehouseQuoteHistory.findMany.mock.calls[0]?.[0].where.rfqId).toBe('r');
    const data = tx.sourcingOptionProposal.create.mock.calls[0]?.[0].data;
    expect(data.displayUnitPriceVnd.toString()).toBe('4320.75');
    expect(data.specComparisonRows).toEqual([
      {
        key: 'spec_1',
        label: 'Length',
        requested: '10',
        offered: '12',
        unit: 'cm',
        matches: false,
      },
    ]);
    expect(data.anonymizedSupplierSummary).not.toHaveProperty('contactPhone');
    expect(emit).toHaveBeenCalledWith(
      'sourcing.proposals_published',
      'buyer',
      expect.objectContaining({ requestId: 'r', count: 1 }),
    );
  });
  it('rejects stale publication and missing quote or specification before notifying', async () => {
    const { service, tx, emit } = harness();
    tx.sourcingIntakeSheet.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.publishOptions(actor, 'r', { reviewed: true, options: [option] }),
    ).rejects.toThrow(ConflictException);
    tx.warehouseQuoteHistory.findMany.mockResolvedValueOnce([]);
    await expect(
      service.publishOptions(actor, 'r', { reviewed: true, options: [option] }),
    ).rejects.toThrow(UnprocessableEntityException);
    await expect(
      service.publishOptions(actor, 'r', { reviewed: true, options: [{ ...option, specs: [] }] }),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(emit).not.toHaveBeenCalled();
  });
});
