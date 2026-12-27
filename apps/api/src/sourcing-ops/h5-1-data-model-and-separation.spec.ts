import fs from 'node:fs';
import path from 'node:path';

import {
  CN_SOURCING_CHANNELS,
  CN_SOURCING_TEAMS,
  CN_TEAM_CODES,
  computeInitialSlaDueAt,
  computeSourcingSlaState,
  EMPTY_INTAKE_CHECKLIST,
  FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN,
  FORBIDDEN_SUPPLIER_INTERNAL_KEYS_FOR_BUYER,
  intakeStatusToCustomerStep,
  isIntakeChecklistComplete,
  normalizeCnSourcingChannels,
  Role,
  sourcingIntakeTransition,
} from '@cvc/shared';
import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { SourcingGroups } from '../common/decorators/sourcing-groups.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import {
  assertNoCustomerPiiInCnPayload,
  assertNoSupplierSecretsInBuyerPayload,
  assertPiiFreeNotesForCn,
  buildAnonymizedSupplierSummary,
  BUYER_OPTION_PROPOSAL_SELECT,
  CN_SOURCING_INTAKE_SELECT,
  CN_SOURCING_TASK_SELECT,
} from './sourcing-data-access';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';

describe('H5.1 — VN <-> CN Sourcing Data Model, 48h SLA, Checklist & Strict Data Separation', () => {
  describe('1. Prisma DMMF & Migration DDL verification', () => {
    const migrationPath = path.resolve(
      __dirname,
      '../../prisma/migrations/20261212140000_h5_1_vn_cn_coordination_and_warehouse/migration.sql',
    );
    const migrationSql = fs.readFileSync(migrationPath, 'utf8');

    it('declares all 9 H5.1 models in Prisma DMMF and matching CREATE TABLE DDL in migration.sql', () => {
      const expectedModels: Array<{ model: string; table: string; requiredFields: string[] }> = [
        {
          model: 'SourcingStaffProfile',
          table: 'sourcing_staff_profiles',
          requiredFields: ['userId', 'sourcingRole', 'cnTeamCodes', 'isActive'],
        },
        {
          model: 'SourcingIntakeSheet',
          table: 'sourcing_intake_sheets',
          requiredFields: [
            'requestId',
            'status',
            'claimedByVnUserId',
            'claimedAt',
            'slaDueAt',
            'slaPausedAt',
            'slaBreached',
            'normalizedProductNameVi',
            'normalizedProductNameZh',
            'confirmedCategoryId',
            'targetCnTeamCode',
            'normalizedSpecs',
            'normalizedQuantity',
            'normalizedUnit',
            'internalNotesForCn',
            'checklistState',
          ],
        },
        {
          model: 'SourcingCustomerContactLog',
          table: 'sourcing_customer_contact_logs',
          requiredFields: ['intakeSheetId', 'channel', 'staffUserId', 'contactedAt', 'summary'],
        },
        {
          model: 'CnSourcingTask',
          table: 'cn_sourcing_tasks',
          requiredFields: [
            'intakeSheetId',
            'requestId',
            'teamCode',
            'taskKind',
            'dispatchedAt',
            'acceptedByCnUserId',
            'acceptedAt',
            'sourcingChannelsUsed',
            'completedAt',
          ],
        },
        {
          model: 'CnSourcingClarification',
          table: 'cn_sourcing_clarifications',
          requiredFields: ['cnTaskId', 'authorUserId', 'authorSide', 'message', 'replyToId'],
        },
        {
          model: 'WarehouseSupplier',
          table: 'warehouse_suppliers',
          requiredFields: [
            'supplierId',
            'legalNameZh',
            'unifiedSocialCreditCode',
            'province',
            'industrialCluster',
            'source1688Url',
            'contactPhone',
            'contactWechat',
            'businessCardFileId',
            'businessLicenseFileId',
            'legalVerificationStatus',
          ],
        },
        {
          model: 'WarehouseProductSpec',
          table: 'warehouse_product_specs',
          requiredFields: [
            'catalogProductId',
            'categoryId',
            'nameVi',
            'nameZh',
            'canonicalSpecs',
            'imageFileIds',
            'searchKeywords',
          ],
        },
        {
          model: 'WarehouseQuoteHistory',
          table: 'warehouse_quote_histories',
          requiredFields: [
            'warehouseSupplierId',
            'warehouseProductId',
            'rfqId',
            'quotedByUserId',
            'quotedAt',
            'quantity',
            'unit',
            'unitPriceCny',
            'tieredPrices',
            'moq',
            'incoterms',
            'taxIncluded',
            'leadTimeDays',
            'warrantyTerms',
            'specMatchStatus',
            'specDiffNotes',
            'quoteAttachmentFileIds',
          ],
        },
        {
          model: 'SourcingOptionProposal',
          table: 'sourcing_option_proposals',
          requiredFields: [
            'requestId',
            'quoteHistoryId',
            'warehouseSupplierId',
            'optionCode',
            'optionLabel',
            'displayUnitPriceVnd',
            'moq',
            'incoterms',
            'specMatchStatus',
            'anonymizedSupplierSummary',
            'status',
          ],
        },
      ];

      for (const expected of expectedModels) {
        const dmmfModel = Prisma.dmmf.datamodel.models.find((m) => m.name === expected.model);
        expect(dmmfModel).toBeDefined();
        expect(dmmfModel?.dbName).toBe(expected.table);
        expect(migrationSql).toContain(`CREATE TABLE \`${expected.table}\``);

        const fieldNames = new Set(dmmfModel!.fields.map((f) => f.name));
        for (const col of expected.requiredFields) {
          expect(fieldNames.has(col)).toBe(true);
          expect(migrationSql).toContain(`\`${col}\``);
        }
      }

      // Migration must be strictly additive (no DROP TABLE / DROP COLUMN).
      expect(migrationSql).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
    });
  });

  describe('2. Checklist, 48h SLA, 9 CN Teams & Intake State Machine preconditions', () => {
    it('defines 9 CN teams (CN01..CN09) and 6 sourcing channels', () => {
      expect(CN_TEAM_CODES).toHaveLength(9);
      expect(CN_SOURCING_TEAMS.map((t) => t.code)).toEqual([...CN_TEAM_CODES]);
      expect(CN_SOURCING_CHANNELS).toHaveLength(6);
      expect(normalizeCnSourcingChannels(['1688', 'INTERNAL_DB', '1688', 'INVALID'])).toEqual([
        '1688',
        'INTERNAL_DB',
      ]);
    });

    it('blocks READY_FOR_CN and SENT_TO_CN until all 5 mandatory checklist items are ticked and CN team is set', () => {
      expect(isIntakeChecklistComplete(EMPTY_INTAKE_CHECKLIST)).toBe(false);

      const partialChecklist = {
        hasClearProductAndCategory: true,
        hasSufficientSpecsOrSample: true,
        hasConfirmedPurchaseDemand: true,
        hasReviewedFiles: false,
        hasProtectedCustomerData: false,
      };
      expect(
        sourcingIntakeTransition(
          'IN_REVIEW',
          'READY_FOR_CN',
          { role: 'vn_intake' },
          { checklist: partialChecklist },
        ),
      ).toMatchObject({ ok: false, code: 'CHECKLIST_INCOMPLETE' });

      const fullChecklist = {
        ...partialChecklist,
        hasReviewedFiles: true,
        hasProtectedCustomerData: true,
      };
      expect(
        sourcingIntakeTransition(
          'IN_REVIEW',
          'READY_FOR_CN',
          { role: 'vn_intake' },
          { checklist: fullChecklist },
        ),
      ).toEqual({ ok: true, from: 'IN_REVIEW', to: 'READY_FOR_CN' });

      expect(
        sourcingIntakeTransition(
          'READY_FOR_CN',
          'SENT_TO_CN',
          { role: 'vn_intake' },
          { checklist: fullChecklist, targetCnTeamCode: null },
        ),
      ).toMatchObject({ ok: false, code: 'CN_TEAM_REQUIRED' });

      expect(
        sourcingIntakeTransition(
          'READY_FOR_CN',
          'SENT_TO_CN',
          { role: 'vn_intake' },
          { checklist: fullChecklist, targetCnTeamCode: 'CN01' },
        ),
      ).toEqual({ ok: true, from: 'READY_FOR_CN', to: 'SENT_TO_CN' });
    });

    it('computes 48h SLA warning/breach/pause states and maps internal statuses to 5 customer steps', () => {
      const t0 = new Date('2026-12-12T00:00:00.000Z');
      const due = computeInitialSlaDueAt(t0);
      expect(due.toISOString()).toBe('2026-12-14T00:00:00.000Z');

      const healthy = computeSourcingSlaState(
        { slaDueAt: due },
        new Date('2026-12-12T10:00:00.000Z'),
      );
      expect(healthy).toMatchObject({ isPaused: false, isWarning: false, isBreached: false });

      const warning = computeSourcingSlaState(
        { slaDueAt: due },
        new Date('2026-12-13T15:00:00.000Z'),
      );
      expect(warning).toMatchObject({ isWarning: true, isBreached: false });

      const paused = computeSourcingSlaState(
        { slaDueAt: due, slaPausedAt: new Date('2026-12-12T12:00:00.000Z') },
        new Date('2026-12-15T00:00:00.000Z'),
      );
      expect(paused).toMatchObject({ isPaused: true, isBreached: false });

      const breached = computeSourcingSlaState(
        { slaDueAt: due },
        new Date('2026-12-14T00:00:01.000Z'),
      );
      expect(breached.isBreached).toBe(true);

      expect(intakeStatusToCustomerStep('NEW')).toEqual({ stepIndex: 0, stepCode: 'SUBMITTED' });
      expect(intakeStatusToCustomerStep('WAITING_CUSTOMER_INFO')).toEqual({
        stepIndex: 1,
        stepCode: 'RECEIVED',
      });
      expect(intakeStatusToCustomerStep('CN_ACCEPTED')).toEqual({
        stepIndex: 2,
        stepCode: 'SOURCING',
      });
      expect(intakeStatusToCustomerStep('PROPOSALS_PUBLISHED')).toEqual({
        stepIndex: 3,
        stepCode: 'PROPOSALS_READY',
      });
      expect(intakeStatusToCustomerStep('DEAL_ROOM_OPENED')).toEqual({
        stepIndex: 4,
        stepCode: 'DEAL_OPENED',
      });
    });
  });

  describe('3. Strict Data Separation — CN_SOURCING never joins/returns VN Customer PII', () => {
    it('statically verifies CN_SOURCING_TASK_SELECT and CN_SOURCING_INTAKE_SELECT never select any customer PII columns or contactLogs', () => {
      const requestSelectKeys = Object.keys(CN_SOURCING_INTAKE_SELECT.request.select);
      for (const piiKey of FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN) {
        expect(requestSelectKeys).not.toContain(piiKey);
        expect(Object.keys(CN_SOURCING_INTAKE_SELECT)).not.toContain(piiKey);
        expect(Object.keys(CN_SOURCING_TASK_SELECT)).not.toContain(piiKey);
      }
      expect(requestSelectKeys).toEqual([
        'id',
        'requestNo',
        'quantityUndetermined',
        'quantityUnit',
        'targetUnitPrice',
        'targetPrice',
        'targetCurrency',
        'specFilesProvided',
        'createdAt',
        'attachments',
      ]);
    });

    it('blocks VN customer phone/email/Zalo inside internalNotesForCn and catches PII leaks at runtime', () => {
      expect(() => assertPiiFreeNotesForCn('Gọi khách số 0909 123 456 để chốt mẫu')).toThrow(
        UnprocessableEntityException,
      );
      expect(() => assertPiiFreeNotesForCn('Email khách: buyer@company.vn')).toThrow(
        UnprocessableEntityException,
      );
      expect(() => assertPiiFreeNotesForCn('Zalo: minhkhoi_vn')).toThrow(
        UnprocessableEntityException,
      );
      expect(() =>
        assertPiiFreeNotesForCn('Yêu cầu vỏ nhôm đúc IP66, đóng thùng carton 5 lớp in mã SKU'),
      ).not.toThrow();

      expect(() =>
        assertNoCustomerPiiInCnPayload([{ id: 't1', intakeSheet: { contactPhone: '0909' } }]),
      ).toThrow(/forbidden PII key "contactPhone"/);
    });

    it('blocks CN_SOURCING staff from VN customer endpoints (403) and scopes CN queries strictly to assigned CN01..CN09 teams', async () => {
      const cnTaskFindMany = jest.fn().mockResolvedValue([
        {
          id: 'task-1',
          intakeSheetId: 'sheet-1',
          requestId: 'rfq-1',
          teamCode: 'CN01',
          taskKind: 'FULL_SOURCING',
          dispatchedAt: new Date('2026-12-12T01:00:00Z'),
          acceptedByCnUserId: null,
          acceptedAt: null,
          sourcingChannelsUsed: ['1688'],
          cnResultNotes: null,
          completedAt: null,
          createdAt: new Date('2026-12-12T01:00:00Z'),
          updatedAt: new Date('2026-12-12T01:00:00Z'),
          intakeSheet: {
            id: 'sheet-1',
            requestId: 'rfq-1',
            status: 'SENT_TO_CN',
            slaDueAt: new Date('2026-12-14T00:00:00Z'),
            slaPausedAt: null,
            slaBreached: false,
            normalizedProductNameVi: 'Đèn pha LED 200W',
            normalizedProductNameZh: '200W 户外LED投光灯',
            confirmedCategoryId: 'cat-1',
            confirmedCategory: {
              id: 'cat-1',
              name: 'Đèn thành phẩm',
              slug: 'den-thanh-pham',
              nameZh: '成品灯具',
              nameEn: 'Finished Lighting',
              cnTeamCode: 'CN01',
            },
            targetCnTeamCode: 'CN01',
            normalizedSpecs: [{ key: 'power', labelVi: 'Công suất', valueVi: '200W' }],
            normalizedQuantity: 500,
            normalizedUnit: 'Cái',
            internalNotesForCn: 'IP66 waterproof',
            dispatchedToCnAt: new Date('2026-12-12T01:00:00Z'),
            createdAt: new Date('2026-12-12T00:00:00Z'),
            updatedAt: new Date('2026-12-12T01:00:00Z'),
            request: {
              id: 'rfq-1',
              requestNo: 'CVC-RFQ-001',
              quantityUndetermined: false,
              quantityUnit: 'Cái',
              specFilesProvided: false,
              referenceLinks: [],
              createdAt: new Date('2026-12-12T00:00:00Z'),
              attachments: [],
            },
          },
          clarifications: [],
          quoteHistories: [],
        },
      ]);

      const mockPrisma = {
        sourcingStaffProfile: {
          findUnique: jest.fn(({ where }: { where: { userId: string } }) => {
            if (where.userId === 'cn-user-1') {
              return Promise.resolve({
                sourcingRole: 'CN_SOURCING',
                cnTeamCodes: ['CN01'],
                isActive: true,
              });
            }
            return Promise.resolve(null);
          }),
        },
        userRole: {
          findMany: jest.fn(({ where }: { where: { userId: string } }) => {
            if (where.userId === 'cn-user-1') {
              return Promise.resolve([{ role: 'cn_sourcing' }]);
            }
            return Promise.resolve([]);
          }),
        },
        cnSourcingTask: {
          findMany: cnTaskFindMany,
        },
      };

      const service = new SourcingDataSeparationService(mockPrisma as never);
      const cnActor: AccessPayload = {
        sub: 'cn-user-1',
        email: 'linwei@qq.com',
        sid: 'sid-cn',
        role: 'sales',
      };

      // CN-only staff CANNOT pass VN intake customer guard.
      await expect(service.assertVnIntakeOrAdmin(cnActor)).rejects.toThrow(ForbiddenException);

      // CN staff assigned to CN01 CANNOT query CN02.
      await expect(service.listTasksForCnActor(cnActor, { teamCode: 'CN02' })).rejects.toThrow(
        ForbiddenException,
      );

      // CN staff querying own queue uses CN_SOURCING_TASK_SELECT and returns 0 customer PII.
      const tasks = await service.listTasksForCnActor(cnActor);
      expect(tasks).toHaveLength(1);
      expect(cnTaskFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            request: { deletedAt: null },
            OR: [{ acceptedByCnUserId: null }, { acceptedByCnUserId: cnActor.sub }],
            teamCode: { in: ['CN01'] },
          },
          select: CN_SOURCING_TASK_SELECT,
        }),
      );
      const rawJson = JSON.stringify(tasks);
      for (const piiKey of FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN) {
        expect(rawJson).not.toContain(`"${piiKey}"`);
      }
    });
  });

  describe('4. Strict Data Separation — BUYER never receives WarehouseSupplier WeChat / Phone / 1688 URLs', () => {
    it('statically verifies BUYER_OPTION_PROPOSAL_SELECT never joins warehouseSupplier or internal quote relations', () => {
      const selectKeys = Object.keys(BUYER_OPTION_PROPOSAL_SELECT);
      for (const secretKey of FORBIDDEN_SUPPLIER_INTERNAL_KEYS_FOR_BUYER) {
        expect(selectKeys).not.toContain(secretKey);
      }
      expect(selectKeys).not.toContain('warehouseSupplierId');
      expect(selectKeys).not.toContain('quoteHistory');
      expect(selectKeys).not.toContain('quoteHistoryId');
    });

    it('anonymizes supplier summaries and enforces RFQ ownership + secret-free buyer queries', async () => {
      const summary = buildAnonymizedSupplierSummary({
        province: 'Quảng Đông (https://shop123.1688.com)',
        industrialCluster: 'Cổ Trấn - Trung Sơn WeChat: factory_led88',
        establishedYear: 2016,
        factoryScale: '300 công nhân · +86 138 0013 8000',
        certificationsSummary: 'CE, RoHS · sales@ledfactory.cn',
        legalVerificationStatus: 'VERIFIED',
      });
      const serializedSummary = JSON.stringify(summary);
      expect(serializedSummary).not.toContain('1688.com');
      expect(serializedSummary).not.toContain('factory_led88');
      expect(serializedSummary).not.toContain('138 0013 8000');
      expect(serializedSummary).not.toContain('sales@ledfactory.cn');
      expect(summary.legalVerified).toBe(true);

      const proposalFindMany = jest.fn().mockResolvedValue([
        {
          id: 'prop-1',
          requestId: 'rfq-buyer-1',
          optionCode: 'OPTION_A',
          optionLabel: 'Phương án NCC 01',
          displayUnitPriceCny: new Prisma.Decimal('42.5000'),
          displayUnitPriceVnd: new Prisma.Decimal('153000.00'),
          displayCurrency: 'VND',
          exchangeRateUsed: new Prisma.Decimal('3600.00'),
          moq: 200,
          incoterms: 'EXW',
          taxIncluded: true,
          leadTimeDays: 12,
          warrantyTerms: '24 tháng',
          deliveryConditions: 'Giao tại kho Quảng Châu',
          specMatchStatus: 'EXACT_MATCH',
          specComparisonRows: [],
          anonymizedSupplierSummary: summary,
          mediaFileIds: [],
          cvcAdvisorNotes: 'Xưởng chuyên đèn xuất EU',
          status: 'PUBLISHED',
          publishedAt: new Date('2026-12-12T08:00:00Z'),
          selectedAt: null,
          sortOrder: 0,
        },
      ]);

      const mockPrisma = {
        $transaction: (run: (db: unknown) => unknown) => run(mockPrisma),
        sourcingRequest: {
          findFirst: jest.fn(({ where }: { where: { id: string; buyerId: string } }) =>
            Promise.resolve(
              where.id === 'rfq-buyer-1' && where.buyerId === 'buyer-1'
                ? { id: 'rfq-buyer-1' }
                : null,
            ),
          ),
        },
        sourcingOptionProposal: {
          findMany: proposalFindMany,
        },
      };

      const service = new SourcingDataSeparationService(mockPrisma as never);

      // Cross-owner IDOR returns 404.
      await expect(service.listProposalsForBuyer('other-buyer', 'rfq-buyer-1')).rejects.toThrow(
        NotFoundException,
      );

      const proposals = await service.listProposalsForBuyer('buyer-1', 'rfq-buyer-1');
      expect(proposals).toHaveLength(1);
      expect(proposalFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            requestId: 'rfq-buyer-1',
            publishedAt: { not: null },
            flowRevisions: { none: { kind: 'PUBLICATION' } },
            status: { in: ['PUBLISHED', 'SELECTED'] },
          },
          select: BUYER_OPTION_PROPOSAL_SELECT,
        }),
      );

      const rawBuyerJson = JSON.stringify(proposals);
      for (const secretKey of FORBIDDEN_SUPPLIER_INTERNAL_KEYS_FOR_BUYER) {
        expect(rawBuyerJson).not.toContain(`"${secretKey}"`);
      }

      expect(() =>
        assertNoSupplierSecretsInBuyerPayload([{ id: 'prop-1', contactWechat: 'wx_secret' }]),
      ).toThrow(/forbidden supplier key "contactWechat"/);
    });
  });

  describe('5. RolesGuard @SourcingGroups sub-role enforcement', () => {
    class DummyController {
      @Roles(Role.Admin, Role.Sales)
      @SourcingGroups('cn_sourcing', 'cn_sourcing_lead')
      cnQueue() {
        return true;
      }
    }

    it('denies VN sales without cn_sourcing group, allows cn_sourcing staff and platform admin', async () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector, {
        userRole: {
          count: jest.fn(({ where }: { where: { userId: string; role: { in: string[] } } }) =>
            Promise.resolve(
              where.userId === 'cn-1' && where.role.in.includes('cn_sourcing') ? 1 : 0,
            ),
          ),
        },
        sourcingStaffProfile: {
          count: jest.fn(() => Promise.resolve(0)),
        },
      } as never);

      const makeCtx = (user: AccessPayload) =>
        ({
          getHandler: () => DummyController.prototype.cnQueue,
          getClass: () => DummyController,
          switchToHttp: () => ({ getRequest: () => ({ user }) }),
        }) as never;

      await expect(
        guard.canActivate(makeCtx({ sub: 'vn-1', email: 'vn@cvc.vn', sid: 's1', role: 'sales' })),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        guard.canActivate(makeCtx({ sub: 'cn-1', email: 'cn@qq.com', sid: 's2', role: 'sales' })),
      ).resolves.toBe(true);

      await expect(
        guard.canActivate(
          makeCtx({ sub: 'adm-1', email: 'admin@cvc.vn', sid: 's3', role: 'admin' }),
        ),
      ).resolves.toBe(true);
    });
  });
});
