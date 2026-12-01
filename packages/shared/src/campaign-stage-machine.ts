// P4.34 — 7-step campaign stage machine (mua hộ):
// registration -> closing -> production -> qc -> shipping -> warehouse -> distribution.
// Every move goes through campaignStageTransition so no caller can skip a step.
// Cancel is NOT a stage: it sets Campaign.status = CANCELLED from any stage and
// is checked with canCancelCampaign.

export const CAMPAIGN_STAGES = [
  'REGISTRATION',
  'CLOSING',
  'PRODUCTION',
  'QC',
  'SHIPPING',
  'WAREHOUSE',
  'DISTRIBUTION',
] as const;

export type CampaignStageCode = (typeof CAMPAIGN_STAGES)[number];

// Order used by the timeline endpoint, so the web can render a full stepper.
export const CAMPAIGN_STAGE_ORDER: readonly CampaignStageCode[] = CAMPAIGN_STAGES;

export const CAMPAIGN_STAGE_LABELS: Record<CampaignStageCode, string> = {
  REGISTRATION: 'Đăng ký',
  CLOSING: 'Chốt đợt',
  PRODUCTION: 'Sản xuất',
  QC: 'QC',
  SHIPPING: 'Vận chuyển',
  WAREHOUSE: 'Nhập kho',
  DISTRIBUTION: 'Phân phối',
};

export const CAMPAIGN_STAGE_TRANSITIONS: Record<CampaignStageCode, readonly CampaignStageCode[]> = {
  REGISTRATION: ['CLOSING'],
  CLOSING: ['PRODUCTION'],
  PRODUCTION: ['QC'],
  QC: ['SHIPPING'],
  SHIPPING: ['WAREHOUSE'],
  WAREHOUSE: ['DISTRIBUTION'],
  DISTRIBUTION: [],
};

export const CAMPAIGN_STAGE_ACTOR_ROLES = [
  'admin',
  'sales',
  'inspector',
  'supplier',
  'system',
] as const;

export type CampaignStageActorRole = (typeof CAMPAIGN_STAGE_ACTOR_ROLES)[number];

// Who may run each step (the "Ai" column of the stage table in docs/todo.md).
export const CAMPAIGN_STAGE_ACTORS: Record<
  CampaignStageCode,
  Partial<Record<CampaignStageCode, readonly CampaignStageActorRole[]>>
> = {
  REGISTRATION: { CLOSING: ['admin', 'sales', 'system'] },
  CLOSING: { PRODUCTION: ['admin'] },
  PRODUCTION: { QC: ['admin', 'supplier'] },
  QC: { SHIPPING: ['admin', 'inspector'] },
  SHIPPING: { WAREHOUSE: ['admin'] },
  WAREHOUSE: { DISTRIBUTION: ['admin'] },
  DISTRIBUTION: {},
};

// What a step needs before it can run. Checked by the caller-provided snapshot:
// - close_flow: the P4.33 threshold + refund logic owns this edge.
// - production_report / qc_report: a note or an attached file is mandatory.
// - goods_received: inbound stock must be recorded before handing goods out.
export const CAMPAIGN_STAGE_REQUIREMENTS = [
  'close_flow',
  'production_report',
  'qc_report',
  'qc_passed',
  'goods_received',
] as const;

export type CampaignStageRequirement = (typeof CAMPAIGN_STAGE_REQUIREMENTS)[number];

const REQUIREMENTS: Record<
  CampaignStageCode,
  Partial<Record<CampaignStageCode, readonly CampaignStageRequirement[]>>
> = {
  REGISTRATION: { CLOSING: ['close_flow'] },
  CLOSING: { PRODUCTION: [] },
  PRODUCTION: { QC: ['production_report'] },
  // P4.47 — a failed lot QC report blocks the shipping step until a newer
  // passing report is submitted.
  QC: { SHIPPING: ['qc_report', 'qc_passed'] },
  SHIPPING: { WAREHOUSE: [] },
  WAREHOUSE: { DISTRIBUTION: ['goods_received'] },
  DISTRIBUTION: {},
};

export interface CampaignStageSnapshot {
  stage: CampaignStageCode;
  /** A progress report (note or attached file) was provided for this move. */
  hasReport?: boolean;
  /** The latest QC report for this lot/campaign passed (P4.47). */
  qcPassed?: boolean;
  /** Inbound goods are recorded for this lot (P4.35). */
  goodsReceived?: boolean;
}

export type CampaignStageTransitionResult =
  | {
      ok: true;
      from: CampaignStageCode;
      to: CampaignStageCode;
      requirements: readonly CampaignStageRequirement[];
    }
  | {
      ok: false;
      code:
        | 'INVALID_TRANSITION'
        | 'FORBIDDEN'
        | 'CLOSE_FLOW_REQUIRED'
        | 'REPORT_REQUIRED'
        | 'QC_NOT_PASSED'
        | 'GOODS_NOT_RECEIVED';
      message: string;
    };

export function isCampaignStage(value: unknown): value is CampaignStageCode {
  return typeof value === 'string' && (CAMPAIGN_STAGES as readonly string[]).includes(value);
}

export function campaignStageRequirements(
  from: CampaignStageCode,
  to: CampaignStageCode,
): readonly CampaignStageRequirement[] {
  return REQUIREMENTS[from]?.[to] ?? [];
}

export function nextCampaignStage(stage: CampaignStageCode): CampaignStageCode | null {
  const [next] = CAMPAIGN_STAGE_TRANSITIONS[stage] ?? [];
  return next ?? null;
}

// How many steps are done, for the progress bar (DISTRIBUTION = 7/7).
export function campaignStageProgress(stage: CampaignStageCode): {
  index: number;
  total: number;
  label: string;
} {
  const index = CAMPAIGN_STAGE_ORDER.indexOf(stage);
  return {
    index,
    total: CAMPAIGN_STAGE_ORDER.length,
    label: CAMPAIGN_STAGE_LABELS[stage],
  };
}

// Cancellation is allowed until goods are handed out; after DISTRIBUTION the
// lot is settled and only the P4.36 return flow applies.
export function canCancelCampaign(stage: CampaignStageCode): boolean {
  return stage !== 'DISTRIBUTION';
}

export function campaignStageTransition(
  campaign: CampaignStageSnapshot,
  to: CampaignStageCode,
  actor: { role: CampaignStageActorRole },
): CampaignStageTransitionResult {
  const from = campaign.stage;
  const allowed = CAMPAIGN_STAGE_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Không thể chuyển giai đoạn lô từ ${from} sang ${to}.`,
    };
  }
  const roles = CAMPAIGN_STAGE_ACTORS[from]?.[to] ?? [];
  if (!roles.includes(actor.role)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: `Vai trò ${actor.role} không được thực hiện bước ${from} -> ${to}.`,
    };
  }
  const requirements = campaignStageRequirements(from, to);
  if (requirements.includes('close_flow')) {
    return {
      ok: false,
      code: 'CLOSE_FLOW_REQUIRED',
      message: 'Bước chốt đợt phải dùng API chốt đợt (kiểm tra ngưỡng và hoàn tiền).',
    };
  }
  if (
    (requirements.includes('production_report') || requirements.includes('qc_report')) &&
    campaign.hasReport !== true
  ) {
    return {
      ok: false,
      code: 'REPORT_REQUIRED',
      message: 'Bước này cần báo cáo tiến độ (ghi chú hoặc ảnh/file đính kèm).',
    };
  }
  if (requirements.includes('qc_passed') && campaign.qcPassed !== true) {
    return {
      ok: false,
      code: 'QC_NOT_PASSED',
      message: 'Lô chưa đạt QC; cần báo cáo QC đạt mới chuyển sang vận chuyển.',
    };
  }
  if (requirements.includes('goods_received') && campaign.goodsReceived !== true) {
    return {
      ok: false,
      code: 'GOODS_NOT_RECEIVED',
      message: 'Chưa ghi nhận hàng nhập kho cho lô này.',
    };
  }
  return { ok: true, from, to, requirements };
}
