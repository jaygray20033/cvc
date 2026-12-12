import {
  ALLOCATION_STATUSES,
  ALLOCATION_TRANSITION_ACTORS,
  ALLOCATION_TRANSITIONS,
  type AllocationStatusCode,
  allocationTransition,
  allowedResolutionsFor,
  CAMPAIGN_STAGE_ACTOR_ROLES,
  CAMPAIGN_STAGE_ACTORS,
  CAMPAIGN_STAGE_REQUIREMENTS,
  CAMPAIGN_STAGE_TRANSITIONS,
  CAMPAIGN_STAGES,
  type CampaignStageActorRole,
  type CampaignStageCode,
  campaignStageProgress,
  campaignStageRequirements,
  campaignStageTransition,
  canCancelCampaign,
  canQuoteOnRfq,
  CLAIM_ACTOR_ROLES,
  CLAIM_OPEN_STATUSES,
  CLAIM_RESOLUTIONS,
  CLAIM_STATUSES,
  CLAIM_TRANSITION_ACTORS,
  CLAIM_TRANSITIONS,
  type ClaimActorRole,
  type ClaimStatusCode,
  displayStageFor,
  hasParticipationPaid,
  holdsParticipationCapacity,
  holdsRetailQuantity,
  holdsTransitStock,
  holdsWalletFunds,
  INVENTORY_ACTOR_ROLES,
  type InventoryActorRole,
  isCampaignStage,
  isClaimOpen,
  isOrderStatus,
  isParticipationStatus,
  isRetailRegistrationStatus,
  isReturnState,
  isReturnTerminal,
  isRfqStatus,
  isSampleStatus,
  isWithdrawalStatus,
  nextCampaignStage,
  nextReturnState,
  ORDER_ACTOR_ROLES,
  ORDER_DISPLAY_STAGES,
  ORDER_FLOW,
  ORDER_STATUSES,
  ORDER_TRANSITION_ACTORS,
  ORDER_TRANSITIONS,
  type OrderActorRole,
  orderStageIndex,
  type OrderStatusCode,
  orderStepper,
  PARTICIPATION_ACTOR_ROLES,
  PARTICIPATION_STATUSES,
  PARTICIPATION_TRANSITION_ACTORS,
  PARTICIPATION_TRANSITIONS,
  type ParticipationActorRole,
  type ParticipationStatusCode,
  participationTransition,
  RETAIL_QUANTITY_HOLDING_STATUSES,
  RETAIL_REGISTRATION_ACTOR_ROLES,
  RETAIL_REGISTRATION_STATUSES,
  RETAIL_REGISTRATION_TRANSITION_ACTORS,
  RETAIL_REGISTRATION_TRANSITIONS,
  type RetailRegistrationActorRole,
  type RetailRegistrationStatusCode,
  retailRegistrationTransition,
  RETURN_ACTOR_ROLES,
  RETURN_ACTORS,
  RETURN_FLOW_ORDER,
  RETURN_REQUIREMENTS,
  RETURN_STATES,
  RETURN_TRANSITIONS,
  type ReturnActorRole,
  returnNext,
  returnProgress,
  returnRequirements,
  type ReturnStateCode,
  returnTransition,
  RFQ_ACTOR_ROLES,
  RFQ_STATUSES,
  RFQ_TERMINAL_STATUSES,
  RFQ_TRANSITION_ACTORS,
  RFQ_TRANSITIONS,
  type RfqActorRole,
  type RfqStatusCode,
  rfqTransition,
  ROLE_VALUES,
  SAMPLE_ACTOR_ROLES,
  SAMPLE_STATUSES,
  SAMPLE_TRANSITION_ACTORS,
  SAMPLE_TRANSITIONS,
  type SampleActorRole,
  sampleStage,
  type SampleStatusCode,
  sampleTransition,
  SETTLEMENT_ACTOR_ROLES,
  SETTLEMENT_STATUSES,
  SETTLEMENT_TRANSITION_ACTORS,
  SETTLEMENT_TRANSITIONS,
  type SettlementActorRole,
  type SettlementStatusCode,
  settlementTransition,
  SOURCING_INTAKE_ACTOR_ROLES,
  SOURCING_INTAKE_STATUSES,
  SOURCING_INTAKE_TRANSITION_ACTORS,
  SOURCING_INTAKE_TRANSITIONS,
  type SourcingIntakeActorRole,
  type SourcingIntakeStatusCode,
  sourcingIntakeTransition,
  TRANSFER_STATUSES,
  TRANSFER_TRANSITION_ACTORS,
  TRANSFER_TRANSITIONS,
  transferOutcome,
  type TransferStatusCode,
  transferTransition,
  transition as orderTransition,
  transitionClaim,
  WITHDRAWAL_ACTOR_ROLES,
  WITHDRAWAL_COMMITTED_STATUSES,
  WITHDRAWAL_STATUSES,
  WITHDRAWAL_TERMINAL_STATUSES,
  WITHDRAWAL_TRANSITION_ACTORS,
  WITHDRAWAL_TRANSITIONS,
  type WithdrawalActorRole,
  type WithdrawalStatusCode,
  withdrawalTransition,
} from '@cvc/shared';

/**
 * Phase 8 — T4 Exhaustive State Machine Matrix Suite.
 *
 * Every state machine in `@cvc/shared` is verified against:
 *  1. Exact status array & count (adds/renames fail immediately).
 *  2. Exact actor role array & count + superset of all 7 platform roles & domain actors.
 *  3. Exact valid `(from, to)` edge count & pinned edge list.
 *  4. Exact valid `(from, to, role)` triple count.
 *  5. Exhaustive evaluation of EVERY `(from, to, role)` triple in `S × S × R_superset`:
 *     - Non-edges MUST return `{ ok: false, code: 'INVALID_TRANSITION' }`.
 *     - Valid edges with unauthorized roles MUST return `{ ok: false, code: 'FORBIDDEN' }`.
 *     - Valid edges with authorized roles MUST return `{ ok: true, from, to }` (once gates pass).
 *  6. Machine-specific requirement gates, terminal invariants, and helper predicates.
 */

const ALL_SUPERSET_ROLES = [
  ...ROLE_VALUES, // buyer, participant, retailer, supplier, sales, inspector, admin
  'owner',
  'finance',
  'system',
  'guest_unknown',
] as const;

interface ExhaustiveMachineSpec<S extends string, R extends string> {
  name: string;
  statuses: readonly S[];
  expectedStatuses: readonly S[];
  actorRoles: readonly R[];
  expectedActorRoles: readonly R[];
  transitions: Record<S, readonly S[]>;
  transitionActors: Record<S, Partial<Record<S, readonly R[]>>>;
  expectedEdges: readonly string[];
  expectedTripleCount: number;
  invoke: (
    from: S,
    to: S,
    role: string,
  ) => { ok: boolean; from?: S; to?: S; code?: string; message?: string };
  /** Edges that remain blocked by a hard domain gate even when role is valid (e.g. REGISTRATION->CLOSING). */
  gatedOkFalseEdges?: Record<string, string>;
}

function describeExhaustiveMachine<S extends string, R extends string>(
  spec: ExhaustiveMachineSpec<S, R>,
) {
  describe(`${spec.name} state machine — exhaustive matrix`, () => {
    it(`pins exact status list (${spec.expectedStatuses.length}) and actor roles (${spec.expectedActorRoles.length})`, () => {
      expect([...spec.statuses]).toHaveLength(spec.expectedStatuses.length);
      expect([...spec.statuses]).toEqual([...spec.expectedStatuses]);
      expect(new Set(spec.statuses).size).toBe(spec.expectedStatuses.length);

      expect([...spec.actorRoles]).toHaveLength(spec.expectedActorRoles.length);
      expect([...spec.actorRoles]).toEqual([...spec.expectedActorRoles]);

      // Transition table keys must match statuses 1-to-1
      expect(Object.keys(spec.transitions).sort()).toEqual([...spec.expectedStatuses].sort());
      expect(Object.keys(spec.transitionActors).sort()).toEqual([...spec.expectedStatuses].sort());
    });

    it(`pins exact valid (from, to) edges (${spec.expectedEdges.length}) and valid (from, to, role) triples (${spec.expectedTripleCount})`, () => {
      const discoveredEdges: string[] = [];
      let discoveredTriples = 0;

      for (const from of spec.statuses) {
        const toList = spec.transitions[from];
        expect(Array.isArray(toList)).toBe(true);

        // Actors table must not define orphan edges outside `transitions[from]`
        const actorEdges = Object.keys(spec.transitionActors[from] ?? {});
        for (const ae of actorEdges) {
          expect(toList).toContain(ae as S);
        }

        for (const to of toList) {
          expect(spec.statuses).toContain(to);
          const edgeKey = `${from}->${to}`;
          discoveredEdges.push(edgeKey);
          const allowedActors = spec.transitionActors[from]?.[to] ?? [];
          expect(allowedActors.length).toBeGreaterThan(0);
          for (const actor of allowedActors) {
            expect(spec.actorRoles).toContain(actor);
          }
          discoveredTriples += allowedActors.length;
        }
      }

      expect(discoveredEdges).toHaveLength(spec.expectedEdges.length);
      expect(discoveredEdges).toEqual([...spec.expectedEdges]);
      expect(discoveredTriples).toBe(spec.expectedTripleCount);
    });

    it(`evaluates every (from, to, role) triple across ${spec.expectedStatuses.length}×${spec.expectedStatuses.length}×${ALL_SUPERSET_ROLES.length} = ${
      spec.expectedStatuses.length * spec.expectedStatuses.length * ALL_SUPERSET_ROLES.length
    } combinations`, () => {
      let okCountInDeclaredRoles = 0;
      let gatedCountInDeclaredRoles = 0;
      let invalidCount = 0;
      let forbiddenCount = 0;

      const supersetRoles = Array.from(
        new Set<string>([...spec.actorRoles, ...ALL_SUPERSET_ROLES]),
      );

      for (const from of spec.statuses) {
        const edges = spec.transitions[from];
        for (const to of spec.statuses) {
          const isEdge = edges.includes(to);
          const edgeKey = `${from}->${to}`;
          const allowedRoles = (spec.transitionActors[from]?.[to] ?? []) as readonly string[];

          for (const role of supersetRoles) {
            const res = spec.invoke(from, to, role);
            if (!isEdge) {
              expect(res).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
              expect(typeof res.message).toBe('string');
              invalidCount += 1;
            } else if (!allowedRoles.includes(role)) {
              expect(res).toMatchObject({ ok: false, code: 'FORBIDDEN' });
              expect(typeof res.message).toBe('string');
              forbiddenCount += 1;
            } else if (spec.gatedOkFalseEdges?.[edgeKey]) {
              expect(res).toMatchObject({
                ok: false,
                code: spec.gatedOkFalseEdges[edgeKey],
              });
              if ((spec.actorRoles as readonly string[]).includes(role)) {
                gatedCountInDeclaredRoles += 1;
              }
            } else {
              expect(res).toMatchObject({ ok: true, from, to });
              if ((spec.actorRoles as readonly string[]).includes(role)) {
                okCountInDeclaredRoles += 1;
              }
            }
          }
        }
      }

      expect(okCountInDeclaredRoles + gatedCountInDeclaredRoles).toBe(spec.expectedTripleCount);
      expect(invalidCount + forbiddenCount).toBeGreaterThan(0);
    });

    it('rejects all self-transitions (from === to) across all roles', () => {
      for (const status of spec.statuses) {
        for (const role of spec.actorRoles) {
          expect(spec.invoke(status, status, role)).toMatchObject({
            ok: false,
            code: 'INVALID_TRANSITION',
          });
        }
      }
    });
  });
}

describe('T4 — Exhaustive @cvc/shared State Machines Matrix', () => {
  // ---------------------------------------------------------------------------
  // 1. Order State Machine (11 statuses, 20 edges, 29 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<OrderStatusCode, OrderActorRole>({
    name: '1. Order',
    statuses: ORDER_STATUSES,
    expectedStatuses: [
      'NEGOTIATING',
      'SAMPLING',
      'CONTRACT',
      'DEPOSIT',
      'PRODUCTION',
      'QC',
      'FINAL_PAYMENT',
      'SHIPPING',
      'RECEIVED',
      'COMPLETED',
      'CANCELLED',
    ],
    actorRoles: ORDER_ACTOR_ROLES,
    expectedActorRoles: ['buyer', 'supplier', 'sales', 'inspector', 'admin'],
    transitions: ORDER_TRANSITIONS,
    transitionActors: ORDER_TRANSITION_ACTORS,
    expectedEdges: [
      'NEGOTIATING->SAMPLING',
      'NEGOTIATING->CANCELLED',
      'SAMPLING->CONTRACT',
      'SAMPLING->CANCELLED',
      'CONTRACT->DEPOSIT',
      'CONTRACT->SAMPLING',
      'CONTRACT->CANCELLED',
      'DEPOSIT->PRODUCTION',
      'DEPOSIT->CANCELLED',
      'PRODUCTION->QC',
      'PRODUCTION->CANCELLED',
      'QC->FINAL_PAYMENT',
      'QC->PRODUCTION',
      'QC->CANCELLED',
      'FINAL_PAYMENT->SHIPPING',
      'FINAL_PAYMENT->CANCELLED',
      'SHIPPING->RECEIVED',
      'SHIPPING->CANCELLED',
      'RECEIVED->COMPLETED',
      'RECEIVED->CANCELLED',
    ],
    expectedTripleCount: 29,
    invoke: (from, to, role) =>
      orderTransition({ status: from, stageIndex: 3 }, to, { role: role as OrderActorRole }),
  });

  describe('1b. Order helpers & display stage invariants', () => {
    it('validates isOrderStatus, 10-step ORDER_FLOW, 8-stage stepper, and stageIndex preservation on CANCELLED', () => {
      expect(ORDER_FLOW).toHaveLength(10);
      expect(ORDER_DISPLAY_STAGES).toHaveLength(8);

      for (const s of ORDER_STATUSES) {
        expect(isOrderStatus(s)).toBe(true);
      }
      expect(isOrderStatus('UNKNOWN')).toBe(false);
      expect(isOrderStatus(null)).toBe(false);

      expect(orderStageIndex('NEGOTIATING')).toBe(0);
      expect(orderStageIndex('COMPLETED')).toBe(9);
      expect(orderStageIndex('CANCELLED')).toBe(-1);

      expect(displayStageFor('PRODUCTION')?.key).toBe('production_qc');
      expect(displayStageFor('QC')?.key).toBe('production_qc');
      expect(displayStageFor('RECEIVED')?.key).toBe('received_completed');
      expect(displayStageFor('COMPLETED')?.key).toBe('received_completed');
      expect(displayStageFor('CANCELLED')).toBeNull();

      const cancelledStepper = orderStepper('CANCELLED');
      expect(cancelledStepper.every((st) => st.state === 'pending')).toBe(true);

      const cancelFromQc = orderTransition({ status: 'QC', stageIndex: 5 }, 'CANCELLED', {
        role: 'admin',
      });
      expect(cancelFromQc).toEqual({
        ok: true,
        from: 'QC',
        to: 'CANCELLED',
        stageIndex: 5,
        displayStageIndex: null,
        displayStage: null,
      });

      const cancelWithoutExplicitIndex = orderTransition({ status: 'CONTRACT' }, 'CANCELLED', {
        role: 'buyer',
      });
      expect(cancelWithoutExplicitIndex).toMatchObject({
        ok: true,
        stageIndex: 2,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 2. CampaignStage State Machine (7 stages, 6 edges, 10 actor triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<CampaignStageCode, CampaignStageActorRole>({
    name: '2. CampaignStage',
    statuses: CAMPAIGN_STAGES,
    expectedStatuses: [
      'REGISTRATION',
      'CLOSING',
      'PRODUCTION',
      'QC',
      'SHIPPING',
      'WAREHOUSE',
      'DISTRIBUTION',
    ],
    actorRoles: CAMPAIGN_STAGE_ACTOR_ROLES,
    expectedActorRoles: ['admin', 'sales', 'inspector', 'supplier', 'system'],
    transitions: CAMPAIGN_STAGE_TRANSITIONS,
    transitionActors: CAMPAIGN_STAGE_ACTORS,
    expectedEdges: [
      'REGISTRATION->CLOSING',
      'CLOSING->PRODUCTION',
      'PRODUCTION->QC',
      'QC->SHIPPING',
      'SHIPPING->WAREHOUSE',
      'WAREHOUSE->DISTRIBUTION',
    ],
    expectedTripleCount: 10,
    gatedOkFalseEdges: {
      'REGISTRATION->CLOSING': 'CLOSE_FLOW_REQUIRED',
    },
    invoke: (from, to, role) =>
      campaignStageTransition(
        {
          stage: from,
          hasReport: true,
          qcPassed: true,
          goodsReceived: true,
        },
        to,
        { role: role as CampaignStageActorRole },
      ),
  });

  describe('2b. CampaignStage requirement gates & helpers', () => {
    it('enforces close_flow, production_report, qc_report, qc_passed, and goods_received gates', () => {
      expect([...CAMPAIGN_STAGE_REQUIREMENTS]).toEqual([
        'close_flow',
        'production_report',
        'qc_report',
        'qc_passed',
        'goods_received',
      ]);

      expect(campaignStageRequirements('REGISTRATION', 'CLOSING')).toEqual(['close_flow']);
      expect(campaignStageRequirements('PRODUCTION', 'QC')).toEqual(['production_report']);
      expect(campaignStageRequirements('QC', 'SHIPPING')).toEqual(['qc_report', 'qc_passed']);
      expect(campaignStageRequirements('WAREHOUSE', 'DISTRIBUTION')).toEqual(['goods_received']);
      expect(campaignStageRequirements('CLOSING', 'PRODUCTION')).toEqual([]);

      // REGISTRATION -> CLOSING always requires dedicated close flow
      expect(
        campaignStageTransition({ stage: 'REGISTRATION' }, 'CLOSING', { role: 'admin' }),
      ).toMatchObject({ ok: false, code: 'CLOSE_FLOW_REQUIRED' });

      // PRODUCTION -> QC requires hasReport
      expect(
        campaignStageTransition({ stage: 'PRODUCTION', hasReport: false }, 'QC', {
          role: 'supplier',
        }),
      ).toMatchObject({ ok: false, code: 'REPORT_REQUIRED' });
      expect(
        campaignStageTransition({ stage: 'PRODUCTION', hasReport: true }, 'QC', {
          role: 'supplier',
        }),
      ).toMatchObject({ ok: true, from: 'PRODUCTION', to: 'QC' });

      // QC -> SHIPPING requires both hasReport and qcPassed
      expect(
        campaignStageTransition({ stage: 'QC', hasReport: false, qcPassed: true }, 'SHIPPING', {
          role: 'inspector',
        }),
      ).toMatchObject({ ok: false, code: 'REPORT_REQUIRED' });
      expect(
        campaignStageTransition({ stage: 'QC', hasReport: true, qcPassed: false }, 'SHIPPING', {
          role: 'inspector',
        }),
      ).toMatchObject({ ok: false, code: 'QC_NOT_PASSED' });
      expect(
        campaignStageTransition({ stage: 'QC', hasReport: true, qcPassed: true }, 'SHIPPING', {
          role: 'inspector',
        }),
      ).toMatchObject({ ok: true, from: 'QC', to: 'SHIPPING' });

      // WAREHOUSE -> DISTRIBUTION requires goodsReceived
      expect(
        campaignStageTransition({ stage: 'WAREHOUSE', goodsReceived: false }, 'DISTRIBUTION', {
          role: 'admin',
        }),
      ).toMatchObject({ ok: false, code: 'GOODS_NOT_RECEIVED' });
      expect(
        campaignStageTransition({ stage: 'WAREHOUSE', goodsReceived: true }, 'DISTRIBUTION', {
          role: 'admin',
        }),
      ).toMatchObject({ ok: true, from: 'WAREHOUSE', to: 'DISTRIBUTION' });
    });

    it('verifies isCampaignStage, nextCampaignStage, campaignStageProgress, and canCancelCampaign', () => {
      for (const s of CAMPAIGN_STAGES) {
        expect(isCampaignStage(s)).toBe(true);
      }
      expect(isCampaignStage('CANCELLED')).toBe(false);

      expect(nextCampaignStage('REGISTRATION')).toBe('CLOSING');
      expect(nextCampaignStage('DISTRIBUTION')).toBeNull();

      expect(campaignStageProgress('REGISTRATION')).toEqual({
        index: 0,
        total: 7,
        label: 'Đăng ký',
      });
      expect(campaignStageProgress('DISTRIBUTION')).toEqual({
        index: 6,
        total: 7,
        label: 'Phân phối',
      });

      for (const s of CAMPAIGN_STAGES) {
        expect(canCancelCampaign(s)).toBe(s !== 'DISTRIBUTION');
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Claim State Machine (14 statuses, 20 edges, 22 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<ClaimStatusCode, ClaimActorRole>({
    name: '3. Claim',
    statuses: CLAIM_STATUSES,
    expectedStatuses: [
      'OPEN',
      'PROPOSED',
      'RESOLUTION_CHOSEN',
      'TOPUP_PENDING',
      'TOPUP_CONFIRMED',
      'RETURN_SENT',
      'RETURN_RECEIVED',
      'REFUND_EXECUTED',
      'REFUND_CONFIRMED',
      'CLOSED',
      'REJECTED',
      'WITHDRAWN',
      'RESOLVED',
      'CANCELLED',
    ],
    actorRoles: CLAIM_ACTOR_ROLES,
    expectedActorRoles: ['buyer', 'supplier', 'sales', 'inspector', 'admin'],
    transitions: CLAIM_TRANSITIONS,
    transitionActors: CLAIM_TRANSITION_ACTORS,
    expectedEdges: [
      'OPEN->PROPOSED',
      'OPEN->REJECTED',
      'OPEN->WITHDRAWN',
      'PROPOSED->RESOLUTION_CHOSEN',
      'PROPOSED->TOPUP_PENDING',
      'PROPOSED->REJECTED',
      'PROPOSED->WITHDRAWN',
      'RESOLUTION_CHOSEN->RETURN_SENT',
      'RESOLUTION_CHOSEN->REFUND_EXECUTED',
      'RESOLUTION_CHOSEN->REJECTED',
      'RESOLUTION_CHOSEN->WITHDRAWN',
      'TOPUP_PENDING->TOPUP_CONFIRMED',
      'TOPUP_PENDING->REJECTED',
      'TOPUP_CONFIRMED->CLOSED',
      'RETURN_SENT->RETURN_RECEIVED',
      'RETURN_SENT->REJECTED',
      'RETURN_RECEIVED->REFUND_EXECUTED',
      'RETURN_RECEIVED->REJECTED',
      'REFUND_EXECUTED->REFUND_CONFIRMED',
      'REFUND_CONFIRMED->CLOSED',
    ],
    expectedTripleCount: 22,
    invoke: (from, to, role) => transitionClaim(from, to, { role }),
  });

  describe('3b. Claim helpers (allowedResolutionsFor & isClaimOpen)', () => {
    it('pins CLAIM_OPEN_STATUSES (7) vs settled/terminal statuses (7) and allowedResolutionsFor', () => {
      expect([...CLAIM_OPEN_STATUSES]).toEqual([
        'OPEN',
        'PROPOSED',
        'RESOLUTION_CHOSEN',
        'TOPUP_PENDING',
        'RETURN_SENT',
        'RETURN_RECEIVED',
        'REFUND_EXECUTED',
      ]);

      for (const s of CLAIM_STATUSES) {
        const expectedOpen = (CLAIM_OPEN_STATUSES as readonly string[]).includes(s);
        expect(isClaimOpen(s)).toBe(expectedOpen);
      }
      expect(isClaimOpen('NON_EXISTENT')).toBe(false);

      expect([...CLAIM_RESOLUTIONS]).toEqual(['TOPUP', 'REFUND', 'RETURN_REFUND']);
      expect(allowedResolutionsFor('MISSING')).toEqual(['TOPUP', 'REFUND']);
      expect(allowedResolutionsFor('DEFECT')).toEqual(['RETURN_REFUND']);
      expect(allowedResolutionsFor('WRONG_SPEC')).toEqual(['RETURN_REFUND']);
      expect(allowedResolutionsFor('DAMAGED')).toEqual(['RETURN_REFUND']);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Sample State Machine (10 statuses, 17 edges, 39 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<SampleStatusCode, SampleActorRole>({
    name: '4. Sample',
    statuses: SAMPLE_STATUSES,
    expectedStatuses: [
      'REQUESTED',
      'UPLOADED',
      'SENT',
      'SHIPPED',
      'IN_TRANSIT',
      'DELIVERED',
      'REVISION_REQUESTED',
      'APPROVED',
      'REJECTED',
      'STOPPED',
    ],
    actorRoles: SAMPLE_ACTOR_ROLES,
    expectedActorRoles: ['buyer', 'supplier', 'sales', 'admin'],
    transitions: SAMPLE_TRANSITIONS,
    transitionActors: SAMPLE_TRANSITION_ACTORS,
    expectedEdges: [
      'REQUESTED->UPLOADED',
      'REQUESTED->STOPPED',
      'UPLOADED->SENT',
      'UPLOADED->STOPPED',
      'SENT->IN_TRANSIT',
      'SENT->DELIVERED',
      'SENT->STOPPED',
      'SHIPPED->IN_TRANSIT',
      'SHIPPED->DELIVERED',
      'SHIPPED->STOPPED',
      'IN_TRANSIT->DELIVERED',
      'IN_TRANSIT->STOPPED',
      'DELIVERED->REVISION_REQUESTED',
      'DELIVERED->APPROVED',
      'DELIVERED->STOPPED',
      'REVISION_REQUESTED->UPLOADED',
      'REVISION_REQUESTED->STOPPED',
    ],
    expectedTripleCount: 39,
    invoke: (from, to, role) =>
      sampleTransition({ status: from }, to, { role: role as SampleActorRole }),
  });

  describe('4b. Sample helpers', () => {
    it('validates isSampleStatus and sampleStage round counter', () => {
      for (const s of SAMPLE_STATUSES) {
        expect(isSampleStatus(s)).toBe(true);
      }
      expect(isSampleStatus('UNKNOWN')).toBe(false);
      expect(sampleStage('REQUESTED')).toEqual({ status: 'REQUESTED', round: 1 });
      expect(sampleStage('REVISION_REQUESTED', 2)).toEqual({
        status: 'REVISION_REQUESTED',
        round: 3,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 5. RFQ State Machine (7 statuses, 14 edges, 34 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<RfqStatusCode, RfqActorRole>({
    name: '5. RFQ',
    statuses: RFQ_STATUSES,
    expectedStatuses: ['OPEN', 'QUOTED', 'SELECTED', 'CONVERTED', 'EXPIRED', 'CLOSED', 'CANCELLED'],
    actorRoles: RFQ_ACTOR_ROLES,
    expectedActorRoles: ['buyer', 'supplier', 'sales', 'admin', 'system'],
    transitions: RFQ_TRANSITIONS,
    transitionActors: RFQ_TRANSITION_ACTORS,
    expectedEdges: [
      'OPEN->QUOTED',
      'OPEN->CONVERTED',
      'OPEN->EXPIRED',
      'OPEN->CLOSED',
      'OPEN->CANCELLED',
      'QUOTED->OPEN',
      'QUOTED->SELECTED',
      'QUOTED->CONVERTED',
      'QUOTED->EXPIRED',
      'QUOTED->CLOSED',
      'QUOTED->CANCELLED',
      'SELECTED->CONVERTED',
      'SELECTED->CLOSED',
      'CONVERTED->CLOSED',
    ],
    expectedTripleCount: 34,
    invoke: (from, to, role) => rfqTransition(from, to, { role }),
  });

  describe('5b. RFQ helpers', () => {
    it('validates isRfqStatus, canQuoteOnRfq, and RFQ_TERMINAL_STATUSES', () => {
      expect([...RFQ_TERMINAL_STATUSES]).toEqual(['EXPIRED', 'CLOSED', 'CANCELLED']);
      for (const s of RFQ_STATUSES) {
        expect(isRfqStatus(s)).toBe(true);
        expect(canQuoteOnRfq(s)).toBe(s === 'OPEN' || s === 'QUOTED');
      }
      expect(isRfqStatus('DRAFT')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Withdrawal State Machine (7 statuses, 11 edges, 26 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<WithdrawalStatusCode, WithdrawalActorRole>({
    name: '6. Withdrawal',
    statuses: WITHDRAWAL_STATUSES,
    expectedStatuses: [
      'PENDING',
      'APPROVED',
      'PROCESSING',
      'COMPLETED',
      'FAILED',
      'REJECTED',
      'CANCELLED',
    ],
    actorRoles: WITHDRAWAL_ACTOR_ROLES,
    expectedActorRoles: ['owner', 'admin', 'finance', 'system'],
    transitions: WITHDRAWAL_TRANSITIONS,
    transitionActors: WITHDRAWAL_TRANSITION_ACTORS,
    expectedEdges: [
      'PENDING->APPROVED',
      'PENDING->REJECTED',
      'PENDING->CANCELLED',
      'APPROVED->PROCESSING',
      'APPROVED->COMPLETED',
      'APPROVED->REJECTED',
      'APPROVED->CANCELLED',
      'PROCESSING->COMPLETED',
      'PROCESSING->FAILED',
      'FAILED->APPROVED',
      'FAILED->CANCELLED',
    ],
    expectedTripleCount: 26,
    invoke: (from, to, role) => withdrawalTransition(from, to, { role }),
  });

  describe('6b. Withdrawal helpers', () => {
    it('validates holdsWalletFunds, committed statuses, and terminal statuses', () => {
      expect([...WITHDRAWAL_COMMITTED_STATUSES]).toEqual([
        'PENDING',
        'APPROVED',
        'PROCESSING',
        'COMPLETED',
      ]);
      expect([...WITHDRAWAL_TERMINAL_STATUSES]).toEqual(['COMPLETED', 'REJECTED', 'CANCELLED']);
      for (const s of WITHDRAWAL_STATUSES) {
        expect(isWithdrawalStatus(s)).toBe(true);
        expect(holdsWalletFunds(s)).toBe(s === 'PENDING' || s === 'APPROVED' || s === 'PROCESSING');
      }
      expect(isWithdrawalStatus('DRAFT')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 7. ReturnRequest State Machine (7 states, 9 edges, 21 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<ReturnStateCode, ReturnActorRole>({
    name: '7. ReturnRequest',
    statuses: RETURN_STATES,
    expectedStatuses: [
      'ELIGIBLE',
      'REQUESTED',
      'INSPECTING',
      'APPROVED',
      'REFUNDED',
      'REJECTED',
      'CANCELLED',
    ],
    actorRoles: RETURN_ACTOR_ROLES,
    expectedActorRoles: ['owner', 'admin', 'sales', 'system'],
    transitions: RETURN_TRANSITIONS,
    transitionActors: RETURN_ACTORS,
    expectedEdges: [
      'ELIGIBLE->REQUESTED',
      'ELIGIBLE->CANCELLED',
      'REQUESTED->INSPECTING',
      'REQUESTED->REJECTED',
      'REQUESTED->CANCELLED',
      'INSPECTING->APPROVED',
      'INSPECTING->REJECTED',
      'APPROVED->REFUNDED',
      'APPROVED->CANCELLED',
    ],
    expectedTripleCount: 21,
    invoke: (from, to, role) =>
      returnTransition(
        {
          state: from,
          hasInspectionNote: true,
          refundAmount: 1_030_000,
          hasPayoutProof: true,
        },
        to,
        { role: role as ReturnActorRole },
      ),
  });

  describe('7b. ReturnRequest requirement gates & helpers', () => {
    it('enforces inspection_note, refund_amount, and payout_proof gates', () => {
      expect([...RETURN_REQUIREMENTS]).toEqual([
        'inspection_note',
        'refund_amount',
        'payout_proof',
      ]);
      expect([...RETURN_FLOW_ORDER]).toEqual([
        'ELIGIBLE',
        'REQUESTED',
        'INSPECTING',
        'APPROVED',
        'REFUNDED',
      ]);

      expect(returnRequirements('INSPECTING', 'APPROVED')).toEqual([
        'inspection_note',
        'refund_amount',
      ]);
      expect(returnRequirements('INSPECTING', 'REJECTED')).toEqual(['inspection_note']);
      expect(returnRequirements('APPROVED', 'REFUNDED')).toEqual(['payout_proof']);

      // Missing inspection note blocks both APPROVED and REJECTED
      expect(
        returnTransition(
          { state: 'INSPECTING', hasInspectionNote: false, refundAmount: 100_000 },
          'APPROVED',
          { role: 'admin' },
        ),
      ).toMatchObject({ ok: false, code: 'INSPECTION_NOTE_REQUIRED' });
      expect(
        returnTransition({ state: 'INSPECTING', hasInspectionNote: false }, 'REJECTED', {
          role: 'admin',
        }),
      ).toMatchObject({ ok: false, code: 'INSPECTION_NOTE_REQUIRED' });

      // Zero/negative refund amount blocks APPROVED
      expect(
        returnTransition(
          { state: 'INSPECTING', hasInspectionNote: true, refundAmount: 0 },
          'APPROVED',
          { role: 'admin' },
        ),
      ).toMatchObject({ ok: false, code: 'REFUND_AMOUNT_REQUIRED' });

      // Missing payout proof blocks REFUNDED
      expect(
        returnTransition({ state: 'APPROVED', hasPayoutProof: false }, 'REFUNDED', {
          role: 'admin',
        }),
      ).toMatchObject({ ok: false, code: 'PAYOUT_PROOF_REQUIRED' });
    });

    it('validates isReturnState, isReturnTerminal, nextReturnState, returnProgress, and returnNext', () => {
      for (const s of RETURN_STATES) {
        expect(isReturnState(s)).toBe(true);
        expect(isReturnTerminal(s)).toBe(s === 'REFUNDED' || s === 'REJECTED' || s === 'CANCELLED');
      }
      expect(isReturnState('UNKNOWN')).toBe(false);

      expect(nextReturnState('ELIGIBLE')).toBe('REQUESTED');
      expect(nextReturnState('REFUNDED')).toBeNull();
      expect(nextReturnState('REJECTED')).toBeNull();

      expect(returnProgress('ELIGIBLE')).toEqual({
        index: 0,
        total: 5,
        label: 'Đủ điều kiện',
        done: false,
      });
      expect(returnProgress('REFUNDED')).toEqual({
        index: 4,
        total: 5,
        label: 'Đã hoàn tiền',
        done: true,
      });
      expect(returnProgress('CANCELLED')).toEqual({
        index: 4,
        total: 5,
        label: 'Đã huỷ',
        done: false,
      });

      expect(returnNext({ state: 'ELIGIBLE' }, { role: 'owner' })).toMatchObject({
        ok: true,
        from: 'ELIGIBLE',
        to: 'REQUESTED',
      });
      expect(returnNext({ state: 'REFUNDED' }, { role: 'admin' })).toMatchObject({
        ok: false,
        code: 'INVALID_TRANSITION',
        to: null,
      });
      expect(
        returnNext({ state: 'INSPECTING', hasInspectionNote: false }, { role: 'admin' }),
      ).toMatchObject({
        ok: false,
        code: 'INSPECTION_NOTE_REQUIRED',
        to: null,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 8. Participation State Machine (9 statuses, 17 edges, 37 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<ParticipationStatusCode, ParticipationActorRole>({
    name: '8. Participation',
    statuses: PARTICIPATION_STATUSES,
    expectedStatuses: [
      'PENDING_SIGN',
      'PENDING_PAYMENT',
      'PAID',
      'ACTIVE',
      'CANCELLED',
      'EXPIRED',
      'PENDING',
      'CONFIRMED',
      'COMPLETED',
    ],
    actorRoles: PARTICIPATION_ACTOR_ROLES,
    expectedActorRoles: ['buyer', 'admin', 'system'],
    transitions: PARTICIPATION_TRANSITIONS,
    transitionActors: PARTICIPATION_TRANSITION_ACTORS,
    expectedEdges: [
      'PENDING_SIGN->PENDING_PAYMENT',
      'PENDING_SIGN->CANCELLED',
      'PENDING_SIGN->EXPIRED',
      'PENDING_PAYMENT->PAID',
      'PENDING_PAYMENT->CANCELLED',
      'PENDING_PAYMENT->EXPIRED',
      'PAID->ACTIVE',
      'PAID->CANCELLED',
      'ACTIVE->CANCELLED',
      'PENDING->PENDING_PAYMENT',
      'PENDING->CANCELLED',
      'PENDING->EXPIRED',
      'CONFIRMED->PAID',
      'CONFIRMED->ACTIVE',
      'CONFIRMED->CANCELLED',
      'CONFIRMED->EXPIRED',
      'COMPLETED->CANCELLED',
    ],
    expectedTripleCount: 37,
    invoke: (from, to, role) =>
      participationTransition({ status: from }, to, { role: role as ParticipationActorRole }),
  });

  describe('8b. Participation helpers', () => {
    it('validates isParticipationStatus, holdsParticipationCapacity, and hasParticipationPaid', () => {
      for (const s of PARTICIPATION_STATUSES) {
        expect(isParticipationStatus(s)).toBe(true);
        expect(holdsParticipationCapacity(s)).toBe(s !== 'CANCELLED' && s !== 'EXPIRED');
        expect(hasParticipationPaid(s)).toBe(s === 'PAID' || s === 'ACTIVE' || s === 'COMPLETED');
      }
      expect(isParticipationStatus('DRAFT')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 9. RetailRegistration State Machine (6 statuses, 10 edges, 17 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<RetailRegistrationStatusCode, RetailRegistrationActorRole>({
    name: '9. RetailRegistration',
    statuses: RETAIL_REGISTRATION_STATUSES,
    expectedStatuses: [
      'REGISTERED',
      'PENDING_SIGN',
      'PENDING_DEPOSIT',
      'ACTIVE',
      'REJECTED',
      'CANCELLED',
    ],
    actorRoles: RETAIL_REGISTRATION_ACTOR_ROLES,
    expectedActorRoles: ['retailer', 'admin', 'system'],
    transitions: RETAIL_REGISTRATION_TRANSITIONS,
    transitionActors: RETAIL_REGISTRATION_TRANSITION_ACTORS,
    expectedEdges: [
      'REGISTERED->PENDING_SIGN',
      'REGISTERED->REJECTED',
      'REGISTERED->CANCELLED',
      'PENDING_SIGN->PENDING_DEPOSIT',
      'PENDING_SIGN->ACTIVE',
      'PENDING_SIGN->REJECTED',
      'PENDING_SIGN->CANCELLED',
      'PENDING_DEPOSIT->ACTIVE',
      'PENDING_DEPOSIT->REJECTED',
      'PENDING_DEPOSIT->CANCELLED',
    ],
    expectedTripleCount: 17,
    invoke: (from, to, role) =>
      retailRegistrationTransition({ status: from }, to, {
        role: role as RetailRegistrationActorRole,
      }),
  });

  describe('9b. RetailRegistration helpers', () => {
    it('validates isRetailRegistrationStatus and holdsRetailQuantity', () => {
      expect([...RETAIL_QUANTITY_HOLDING_STATUSES]).toEqual([
        'REGISTERED',
        'PENDING_SIGN',
        'PENDING_DEPOSIT',
      ]);
      for (const s of RETAIL_REGISTRATION_STATUSES) {
        expect(isRetailRegistrationStatus(s)).toBe(true);
        expect(holdsRetailQuantity(s)).toBe(
          s === 'REGISTERED' || s === 'PENDING_SIGN' || s === 'PENDING_DEPOSIT',
        );
      }
      expect(isRetailRegistrationStatus('EXPIRED')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 10a. Allocation State Machine (4 statuses, 4 edges, 10 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<AllocationStatusCode, InventoryActorRole>({
    name: '10a. Allocation',
    statuses: ALLOCATION_STATUSES,
    expectedStatuses: ['ALLOCATED', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'],
    actorRoles: INVENTORY_ACTOR_ROLES,
    expectedActorRoles: ['retailer', 'sales', 'admin', 'system'],
    transitions: ALLOCATION_TRANSITIONS,
    transitionActors: ALLOCATION_TRANSITION_ACTORS,
    expectedEdges: [
      'ALLOCATED->IN_TRANSIT',
      'ALLOCATED->CANCELLED',
      'IN_TRANSIT->RECEIVED',
      'IN_TRANSIT->CANCELLED',
    ],
    expectedTripleCount: 10,
    invoke: (from, to, role) =>
      allocationTransition({ status: from }, to, { role: role as InventoryActorRole }),
  });

  // ---------------------------------------------------------------------------
  // 10b. Transfer State Machine (5 statuses, 5 edges, 14 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<TransferStatusCode, InventoryActorRole>({
    name: '10b. Transfer',
    statuses: TRANSFER_STATUSES,
    expectedStatuses: ['CREATED', 'IN_TRANSIT', 'RECEIVED', 'DISCREPANCY', 'CANCELLED'],
    actorRoles: INVENTORY_ACTOR_ROLES,
    expectedActorRoles: ['retailer', 'sales', 'admin', 'system'],
    transitions: TRANSFER_TRANSITIONS,
    transitionActors: TRANSFER_TRANSITION_ACTORS,
    expectedEdges: [
      'CREATED->IN_TRANSIT',
      'CREATED->CANCELLED',
      'IN_TRANSIT->RECEIVED',
      'IN_TRANSIT->DISCREPANCY',
      'IN_TRANSIT->CANCELLED',
    ],
    expectedTripleCount: 14,
    invoke: (from, to, role) =>
      transferTransition({ status: from }, to, { role: role as InventoryActorRole }),
  });

  describe('10b-helpers. Transfer outcome & transit bucket helpers', () => {
    it('validates transferOutcome conservation and holdsTransitStock', () => {
      expect(transferOutcome(20, 20)).toEqual({
        status: 'RECEIVED',
        receivedQuantity: 20,
        discrepancyQuantity: 0,
      });
      expect(transferOutcome(20, 17)).toEqual({
        status: 'DISCREPANCY',
        receivedQuantity: 17,
        discrepancyQuantity: 3,
      });
      expect(() => transferOutcome(-1, 0)).toThrow();
      expect(() => transferOutcome(10, -1)).toThrow();
      expect(() => transferOutcome(10, 1.5)).toThrow();
      expect(() => transferOutcome(10, 11)).toThrow();

      for (const s of TRANSFER_STATUSES) {
        expect(holdsTransitStock(s)).toBe(s === 'IN_TRANSIT');
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 10c. Settlement State Machine (7 statuses, 13 edges, 31 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<SettlementStatusCode, SettlementActorRole>({
    name: '10c. Settlement',
    statuses: SETTLEMENT_STATUSES,
    expectedStatuses: [
      'DRAFT',
      'CONFIRMED_BY_RETAILER',
      'PENDING',
      'APPROVED',
      'DISPUTED',
      'PAID',
      'CANCELLED',
    ],
    actorRoles: SETTLEMENT_ACTOR_ROLES,
    expectedActorRoles: ['retailer', 'sales', 'admin', 'finance', 'system'],
    transitions: SETTLEMENT_TRANSITIONS,
    transitionActors: SETTLEMENT_TRANSITION_ACTORS,
    expectedEdges: [
      'DRAFT->CONFIRMED_BY_RETAILER',
      'DRAFT->DISPUTED',
      'DRAFT->CANCELLED',
      'CONFIRMED_BY_RETAILER->APPROVED',
      'CONFIRMED_BY_RETAILER->DISPUTED',
      'CONFIRMED_BY_RETAILER->CANCELLED',
      'PENDING->APPROVED',
      'PENDING->DISPUTED',
      'PENDING->CANCELLED',
      'APPROVED->PAID',
      'APPROVED->DISPUTED',
      'DISPUTED->DRAFT',
      'DISPUTED->CANCELLED',
    ],
    expectedTripleCount: 31,
    invoke: (from, to, role) =>
      settlementTransition({ status: from }, to, { role: role as SettlementActorRole }),
  });

  // ---------------------------------------------------------------------------
  // 10d. SourcingIntake State Machine (H5.1 — 9 statuses, 16 edges, 64 triples)
  // ---------------------------------------------------------------------------
  describeExhaustiveMachine<SourcingIntakeStatusCode, SourcingIntakeActorRole>({
    name: '10d. SourcingIntake',
    statuses: SOURCING_INTAKE_STATUSES,
    expectedStatuses: [
      'NEW',
      'IN_REVIEW',
      'WAITING_CUSTOMER_INFO',
      'READY_FOR_CN',
      'SENT_TO_CN',
      'CN_ACCEPTED',
      'CN_QUOTED',
      'PROPOSALS_PUBLISHED',
      'DEAL_ROOM_OPENED',
    ],
    actorRoles: SOURCING_INTAKE_ACTOR_ROLES,
    expectedActorRoles: [
      'vn_intake',
      'vn_intake_lead',
      'cn_sourcing',
      'cn_sourcing_lead',
      'buyer',
      'sales',
      'admin',
      'system',
    ],
    transitions: SOURCING_INTAKE_TRANSITIONS,
    transitionActors: SOURCING_INTAKE_TRANSITION_ACTORS,
    expectedEdges: [
      'NEW->IN_REVIEW',
      'IN_REVIEW->WAITING_CUSTOMER_INFO',
      'IN_REVIEW->READY_FOR_CN',
      'IN_REVIEW->PROPOSALS_PUBLISHED',
      'WAITING_CUSTOMER_INFO->IN_REVIEW',
      'READY_FOR_CN->IN_REVIEW',
      'READY_FOR_CN->SENT_TO_CN',
      'READY_FOR_CN->PROPOSALS_PUBLISHED',
      'SENT_TO_CN->IN_REVIEW',
      'SENT_TO_CN->CN_ACCEPTED',
      'CN_ACCEPTED->CN_QUOTED',
      'CN_QUOTED->CN_ACCEPTED',
      'CN_QUOTED->PROPOSALS_PUBLISHED',
      'PROPOSALS_PUBLISHED->IN_REVIEW',
      'PROPOSALS_PUBLISHED->CN_ACCEPTED',
      'PROPOSALS_PUBLISHED->DEAL_ROOM_OPENED',
    ],
    expectedTripleCount: 64,
    invoke: (from, to, role) =>
      sourcingIntakeTransition(from, to, { role: role as SourcingIntakeActorRole }),
  });
});
