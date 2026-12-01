import {
  CAMPAIGN_STAGE_ACTORS,
  CAMPAIGN_STAGE_LABELS,
  CAMPAIGN_STAGE_ORDER,
  CAMPAIGN_STAGE_TRANSITIONS,
  campaignStageProgress,
  campaignStageTransition,
  canCancelCampaign,
  isCampaignStage,
  nextCampaignStage,
} from '@cvc/shared';

type Stage = (typeof CAMPAIGN_STAGE_ORDER)[number];
type Actor = 'admin' | 'sales' | 'inspector' | 'supplier' | 'system';

// P4.34 — the 7-step machine (pure, no DB).
type MoveResult = { ok: boolean; code: string };

// A legal move has no refusal code, so report it as "OK".
function move(from: Stage, to: Stage, role: Actor, extra: object = {}): MoveResult {
  const result = campaignStageTransition({ stage: from, ...extra }, to, { role });
  return { ok: result.ok, code: result.ok ? 'OK' : result.code };
}

const REPORT = { hasReport: true };
const QC_PASSED = { hasReport: true, qcPassed: true };
const RECEIVED = { goodsReceived: true };

// What each legal edge needs to pass its condition check.
const EDGE_NEEDS: Partial<Record<Stage, object>> = {
  PRODUCTION: REPORT,
  QC: QC_PASSED,
  WAREHOUSE: RECEIVED,
};

const ACTORS: Actor[] = ['admin', 'sales', 'inspector', 'supplier', 'system'];

describe('campaign stage machine (P4.34)', () => {
  it('exposes the 7 steps in order with Vietnamese labels', () => {
    expect(CAMPAIGN_STAGE_ORDER).toEqual([
      'REGISTRATION',
      'CLOSING',
      'PRODUCTION',
      'QC',
      'SHIPPING',
      'WAREHOUSE',
      'DISTRIBUTION',
    ]);
    for (const stage of CAMPAIGN_STAGE_ORDER) {
      expect(CAMPAIGN_STAGE_LABELS[stage]).toBeTruthy();
      expect(isCampaignStage(stage)).toBe(true);
    }
    expect(isCampaignStage('CANCELLED')).toBe(false);
    expect(isCampaignStage(undefined)).toBe(false);
  });

  it('walks the whole funnel forward one step at a time', () => {
    // The lot reaches CLOSING through the close API, so the walk starts there.
    let stage: Stage = 'CLOSING';
    const stops: string[] = ['Chốt đợt'];
    for (const to of ['PRODUCTION', 'QC', 'SHIPPING', 'WAREHOUSE', 'DISTRIBUTION']) {
      const role: Actor = to === 'QC' ? 'supplier' : to === 'SHIPPING' ? 'inspector' : 'admin';
      const result = move(stage, to as Stage, role, EDGE_NEEDS[stage]);
      expect(result.ok).toBe(true);
      stops.push(CAMPAIGN_STAGE_LABELS[to as Stage]);
      stage = to as Stage;
    }
    expect(stage).toBe('DISTRIBUTION');
    expect(stops).toEqual(['Chốt đợt', 'Sản xuất', 'QC', 'Vận chuyển', 'Nhập kho', 'Phân phối']);
  });

  it('matches the full (from, to, actor) matrix', () => {
    for (const from of CAMPAIGN_STAGE_ORDER) {
      for (const to of CAMPAIGN_STAGE_ORDER) {
        const allowed = CAMPAIGN_STAGE_ACTORS[from]?.[to] ?? [];
        for (const role of ACTORS) {
          const result = move(from, to, role, EDGE_NEEDS[from]);
          const isCloseEdge = from === 'REGISTRATION' && to === 'CLOSING';
          if (!CAMPAIGN_STAGE_TRANSITIONS[from].includes(to)) {
            expect(result).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
          } else if (!allowed.includes(role)) {
            expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN' });
          } else if (isCloseEdge) {
            // The close API owns the threshold + refunds, so advance refuses it.
            expect(result).toMatchObject({ ok: false, code: 'CLOSE_FLOW_REQUIRED' });
          } else {
            expect(result).toMatchObject({ ok: true, code: 'OK' });
          }
        }
      }
    }
    // Sanity: only the 6 funnel edges exist at all.
    expect(CAMPAIGN_STAGE_ORDER.filter((s) => CAMPAIGN_STAGE_TRANSITIONS[s].length === 0)).toEqual([
      'DISTRIBUTION',
    ]);
  });

  it('never allows skipping a step or moving backwards', () => {
    expect(move('REGISTRATION', 'PRODUCTION', 'admin').code).toBe('INVALID_TRANSITION');
    expect(move('REGISTRATION', 'DISTRIBUTION', 'admin').code).toBe('INVALID_TRANSITION');
    expect(move('PRODUCTION', 'REGISTRATION', 'admin').code).toBe('INVALID_TRANSITION');
    expect(move('PRODUCTION', 'WAREHOUSE', 'admin', REPORT).code).toBe('INVALID_TRANSITION');
    expect(move('DISTRIBUTION', 'WAREHOUSE', 'admin').code).toBe('INVALID_TRANSITION');
    expect(move('DISTRIBUTION', 'DISTRIBUTION', 'admin', RECEIVED).code).toBe('INVALID_TRANSITION');
    expect(move('WAREHOUSE', 'PRODUCTION', 'admin').code).toBe('INVALID_TRANSITION');
    expect(nextCampaignStage('QC')).toBe('SHIPPING');
    expect(nextCampaignStage('DISTRIBUTION')).toBeNull();
  });

  it('restricts each step to the roles named in the stage table', () => {
    expect(move('CLOSING', 'PRODUCTION', 'sales', REPORT).code).toBe('FORBIDDEN');
    expect(move('CLOSING', 'PRODUCTION', 'inspector').code).toBe('FORBIDDEN');
    expect(move('CLOSING', 'PRODUCTION', 'system').code).toBe('FORBIDDEN');
    expect(move('PRODUCTION', 'QC', 'sales', REPORT).code).toBe('FORBIDDEN');
    expect(move('PRODUCTION', 'QC', 'inspector', REPORT).code).toBe('FORBIDDEN');
    expect(move('QC', 'SHIPPING', 'supplier', REPORT).code).toBe('FORBIDDEN');
    expect(move('QC', 'SHIPPING', 'sales', REPORT).code).toBe('FORBIDDEN');
    expect(move('SHIPPING', 'WAREHOUSE', 'inspector').code).toBe('FORBIDDEN');
    expect(move('SHIPPING', 'WAREHOUSE', 'system').code).toBe('FORBIDDEN');
    expect(move('WAREHOUSE', 'DISTRIBUTION', 'sales', RECEIVED).code).toBe('FORBIDDEN');
    expect(move('WAREHOUSE', 'DISTRIBUTION', 'inspector', RECEIVED).code).toBe('FORBIDDEN');
    expect(move('REGISTRATION', 'CLOSING', 'system')).toMatchObject({
      code: 'CLOSE_FLOW_REQUIRED',
    });
  });

  it('requires a progress report for the production and QC steps', () => {
    expect(move('PRODUCTION', 'QC', 'admin').code).toBe('REPORT_REQUIRED');
    expect(move('PRODUCTION', 'QC', 'admin', { hasReport: false }).code).toBe('REPORT_REQUIRED');
    expect(move('QC', 'SHIPPING', 'inspector').code).toBe('REPORT_REQUIRED');
    // P4.47 — a progress report alone is not enough; QC must have passed.
    expect(move('QC', 'SHIPPING', 'inspector', REPORT).code).toBe('QC_NOT_PASSED');
    expect(move('QC', 'SHIPPING', 'inspector', { ...REPORT, qcPassed: false }).code).toBe(
      'QC_NOT_PASSED',
    );
    expect(move('QC', 'SHIPPING', 'inspector', QC_PASSED).ok).toBe(true);
    expect(move('PRODUCTION', 'QC', 'supplier', REPORT).ok).toBe(true);
    // Shipping and warehouse moves are plain confirmations.
    expect(move('SHIPPING', 'WAREHOUSE', 'admin').ok).toBe(true);
    expect(move('CLOSING', 'PRODUCTION', 'admin').ok).toBe(true);
  });

  it('requires inbound stock before distribution', () => {
    expect(move('WAREHOUSE', 'DISTRIBUTION', 'admin').code).toBe('GOODS_NOT_RECEIVED');
    expect(move('WAREHOUSE', 'DISTRIBUTION', 'admin', { goodsReceived: false }).code).toBe(
      'GOODS_NOT_RECEIVED',
    );
    expect(move('WAREHOUSE', 'DISTRIBUTION', 'admin', RECEIVED).ok).toBe(true);
  });

  it('allows cancelling a lot until goods are distributed', () => {
    for (const stage of CAMPAIGN_STAGE_ORDER) {
      expect(canCancelCampaign(stage)).toBe(stage !== 'DISTRIBUTION');
    }
  });

  it('reports progress for the stepper', () => {
    expect(campaignStageProgress('REGISTRATION')).toEqual({
      index: 0,
      total: 7,
      label: 'Đăng ký',
    });
    expect(campaignStageProgress('DISTRIBUTION').index).toBe(6);
    expect(campaignStageProgress('SHIPPING').label).toBe('Vận chuyển');
  });
});
