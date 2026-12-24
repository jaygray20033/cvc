// Domain contract for versioned sourcing. Only pass server-validated fields,
// file grants, actor scope and checklist results. Never serialize this aggregate to buyers.
export type SourcingContent = {
  readonly fields: Readonly<Record<string, string>>;
  readonly files: readonly string[];
};
type Actor = {
  id: string;
  side: 'VN' | 'CN' | 'BUYER';
  at: string;
  canPrice?: boolean;
};
type Target = 'CN' | 'VN' | 'BUYER';
type Stamp = { by: string; at: string };
type Version = Stamp & {
  approvedBy?: Stamp;
  version: number;
  previous: number | null;
  sourceVersion: number;
  content: SourcingContent;
  reason: string;
};
type Option = {
  id: string;
  cnDraft?: SourcingContent;
  handoffs: Version[];
  salesDraft?: SourcingContent;
  salesSource?: number;
  approval?: Stamp;
  publications: Version[];
};
type Issue = {
  id: string;
  optionId: string | null;
  field: string;
  question: string;
  opened: Stamp;
  reply?: Stamp & { text: string };
  correctedIn?: number;
};
type Batch = Stamp & {
  id: string;
  target: Target;
  revision: number;
  optionIds: string[];
  confirmed?: Stamp;
  versions: { optionId: string | null; version: number }[];
};
export type SourcingFlow = {
  requestId: string;
  buyerId: string;
  waitingForBuyer?: string;
  original: Version;
  draft?: SourcingContent;
  dispatched: Version[];
  options: Option[];
  issues: Issue[];
  batches: Batch[];
  revision: number;
  boardVersion: number;
  selection?: Stamp & { optionId: string; version: number };
};
type Action =
  | { type: 'WAIT_FOR_BUYER'; question: string }
  | { type: 'RESUME'; buyerResponseId: string }
  | { type: 'EDIT_REQUEST'; content: SourcingContent }
  | { type: 'EDIT_QUOTE'; optionId: string; content: SourcingContent }
  | { type: 'EDIT_OFFER'; optionId: string; content: SourcingContent }
  | { type: 'ASK'; id: string; optionId: string | null; field: string; question: string }
  | { type: 'REPLY'; id: string; text: string }
  | { type: 'APPROVE'; optionId: string; reviewComplete: boolean }
  | { type: 'PREVIEW'; id: string; target: Target; optionIds: string[] }
  | { type: 'CONFIRM'; id: string; checksPassed: boolean; corrections: string[]; reason: string }
  | { type: 'SELECT'; optionId: string; boardVersion: number };

export class SourcingFlowError extends Error {}
function requireFlow(condition: unknown, code: string): asserts condition {
  if (!condition) throw new SourcingFlowError(code);
}
function stamp(actor: Actor): Stamp {
  requireFlow(actor.id.trim() && Number.isFinite(Date.parse(actor.at)), 'INVALID_ACTOR');
  return { by: actor.id, at: actor.at };
}
function immutable<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
function copy(content: SourcingContent): SourcingContent {
  return { fields: { ...content.fields }, files: [...content.files] };
}
function snapshot(
  actor: Actor,
  content: SourcingContent,
  sourceVersion: number,
  reason: string,
  prev?: Version,
): Version {
  return {
    ...stamp(actor),
    version: (prev?.version ?? 0) + 1,
    previous: prev?.version ?? null,
    sourceVersion,
    content: copy(content),
    reason,
  };
}
export function startSourcingFlow(
  requestId: string,
  buyer: Actor,
  content: SourcingContent,
): SourcingFlow {
  requireFlow(requestId.trim() && buyer.side === 'BUYER', 'FORBIDDEN');
  return immutable({
    requestId,
    buyerId: buyer.id,
    original: snapshot(buyer, content, 0, ''),
    dispatched: [],
    options: [],
    issues: [],
    batches: [],
    revision: 0,
    boardVersion: 0,
  });
}

export function sourcingRequestState(flow: SourcingFlow) {
  if (flow.selection) return 'SELECTED';
  if (flow.waitingForBuyer) return 'WAITING_CUSTOMER_INFO';
  if (flow.draft) return 'VN_DRAFT';
  if (flow.dispatched.length) return 'DISPATCHED';
  return 'SUBMITTED';
}

export function sourcingIssueState(issue: Issue) {
  if (issue.reply && issue.correctedIn) return 'RESOLVED';
  if (issue.reply) return 'AWAITING_CHANGE';
  if (issue.correctedIn) return 'AWAITING_REPLY';
  return 'OPEN';
}

function pending(flow: SourcingFlow, optionId: string | null) {
  return flow.issues.some((i) => i.optionId === optionId && sourcingIssueState(i) !== 'RESOLVED');
}

export function sourcingOptionState(flow: SourcingFlow, option: Option) {
  const sent = option.publications.at(-1);
  const received = option.handoffs.at(-1);
  const review = pending(flow, option.id)
    ? 'WAITING_CN'
    : option.approval
      ? 'APPROVED'
      : option.salesDraft && option.salesSource === received?.version
        ? 'REVIEWING'
        : received && received.version !== (sent?.sourceVersion ?? 0)
          ? 'RECEIVED'
          : 'NONE';
  return {
    cn: option.cnDraft ? 'DRAFT' : received ? 'SENT' : 'EMPTY',
    review,
    buyer: flow.selection?.optionId === option.id ? 'SELECTED' : sent ? 'PUBLISHED' : 'HIDDEN',
    locked: !!flow.selection,
  } as const;
}

export function sourcingBatchState(flow: SourcingFlow, batch: Batch) {
  if (batch.confirmed) return 'SENT';
  return flow.selection || batch.revision !== flow.revision ? 'STALE' : 'PREVIEW';
}

function changed(before: SourcingContent, after: SourcingContent, field?: string) {
  if (field === 'files') return after.files.some((id) => !before.files.includes(id));
  if (field)
    return (
      Object.hasOwn(after.fields, field) &&
      !!after.fields[field].trim() &&
      before.fields[field] !== after.fields[field]
    );
  return (
    before.files.length !== after.files.length ||
    before.files.some((id) => !after.files.includes(id)) ||
    Object.keys(before.fields).length !== Object.keys(after.fields).length ||
    Object.keys(after.fields).some((key) => before.fields[key] !== after.fields[key])
  );
}

function findOption(flow: SourcingFlow, id: string) {
  const option = flow.options.find((o) => o.id === id);
  requireFlow(option, 'UNKNOWN_OPTION');
  return option;
}

function checkScope(actor: Actor, target: Target) {
  requireFlow(['VN', 'CN', 'BUYER'].includes(target), 'INVALID_TARGET');
  requireFlow(actor.side === (target === 'VN' ? 'CN' : 'VN'), 'FORBIDDEN');
  if (target === 'BUYER') requireFlow(actor.canPrice, 'COST_PERMISSION_REQUIRED');
}

// A correction counts only on the designated stream, against its last sent content.
function correct(flow: SourcingFlow, issue: Issue, target: Target) {
  requireFlow(!issue.correctedIn && target === (issue.optionId ? 'VN' : 'CN'), 'WRONG_ISSUE');
  const history = issue.optionId ? findOption(flow, issue.optionId).handoffs : flow.dispatched;
  const previous = history.at(-2),
    current = history.at(-1);
  requireFlow(
    previous && current && changed(previous.content, current.content, issue.field),
    'WRONG_CHANGE',
  );
  issue.correctedIn = current.version;
}

function send(flow: SourcingFlow, actor: Actor, batch: Batch, reason: string) {
  checkScope(actor, batch.target);
  const last = flow.dispatched.at(-1);
  if (batch.target === 'CN') {
    requireFlow(flow.draft, 'NO_DRAFT');
    requireFlow(!last || changed(last.content, flow.draft), 'UNCHANGED');
    const version = snapshot(actor, flow.draft, flow.original.version, reason, last);
    flow.dispatched.push(version);
    delete flow.draft;
    for (const o of flow.options) delete o.approval;
    return [{ optionId: null, version: version.version }];
  }
  requireFlow(last && !pending(flow, null), 'REQUEST_BLOCKED');
  return batch.optionIds.map((optionId) => {
    const o = findOption(flow, optionId);
    const received = o.handoffs.at(-1);
    if (batch.target === 'VN') {
      requireFlow(o.cnDraft, 'NO_DRAFT');
      if (received) {
        requireFlow(reason.trim(), 'REASON_REQUIRED');
        requireFlow(
          received.sourceVersion !== last.version || changed(received.content, o.cnDraft),
          'UNCHANGED',
        );
      }
      const v = snapshot(actor, o.cnDraft, last.version, reason, received);
      o.handoffs.push(v);
      delete o.cnDraft;
      delete o.approval;
      // Keep a stale Sales draft for comparison until explicitly edited.
      return { optionId, version: v.version };
    }
    requireFlow(
      received?.sourceVersion === last.version &&
        o.approval &&
        o.salesDraft &&
        !pending(flow, optionId),
      'NOT_APPROVED',
    );
    const prev = o.publications.at(-1);
    if (prev) {
      requireFlow(reason.trim(), 'REASON_REQUIRED');
      requireFlow(changed(prev.content, o.salesDraft), 'UNCHANGED');
    }
    const v = snapshot(actor, o.salesDraft, received.version, reason, prev);
    o.publications.push({ ...v, approvedBy: o.approval });
    delete o.salesDraft;
    delete o.salesSource;
    delete o.approval;
    return { optionId, version: v.version };
  });
}

// Copy before applying any guards or writes. A failed multi-option send cannot
// leave a partial history in the caller's state. Persistence is a separate transaction.
export function transitionSourcingFlow(
  current: SourcingFlow,
  actor: Actor,
  a: Action,
): SourcingFlow {
  requireFlow(!current.selection, 'BOARD_LOCKED');
  const who = stamp(actor);
  const flow: SourcingFlow = {
    ...current,
    dispatched: [...current.dispatched],
    issues: current.issues.map((i) => ({ ...i })),
    batches: current.batches.map((b) => ({ ...b })),
    options: current.options.map((o) => ({
      ...o,
      handoffs: [...o.handoffs],
      publications: [...o.publications],
    })),
  };
  const last = flow.dispatched.at(-1);
  switch (a.type) {
    case 'WAIT_FOR_BUYER':
      checkScope(actor, 'CN');
      requireFlow(!flow.waitingForBuyer && a.question.trim(), 'INVALID_WAIT');
      flow.waitingForBuyer = a.question;
      break;
    case 'RESUME':
      checkScope(actor, 'CN');
      requireFlow(flow.waitingForBuyer && a.buyerResponseId.trim(), 'RESPONSE_REQUIRED');
      delete flow.waitingForBuyer;
      break;
    case 'EDIT_REQUEST':
      checkScope(actor, 'CN');
      flow.draft = copy(a.content);
      break;
    case 'EDIT_QUOTE': {
      checkScope(actor, 'VN');
      requireFlow(last && a.optionId.trim(), 'NO_REQUEST');
      let o = flow.options.find((row) => row.id === a.optionId);
      if (!o) {
        requireFlow(flow.options.length < 10, 'OPTION_LIMIT');
        o = { id: a.optionId, handoffs: [], publications: [] };
        flow.options.push(o);
      }
      o.cnDraft = copy(a.content);
      break;
    }
    case 'EDIT_OFFER':
    case 'APPROVE': {
      checkScope(actor, 'BUYER');
      const o = findOption(flow, a.optionId);
      requireFlow(last && o.handoffs.at(-1)?.sourceVersion === last.version, 'STALE_HANDOFF');
      if (a.type === 'EDIT_OFFER') {
        o.salesDraft = copy(a.content);
        o.salesSource = o.handoffs.at(-1)?.version;
        delete o.approval;
      } else {
        requireFlow(
          o.salesDraft &&
            o.salesSource === o.handoffs.at(-1)?.version &&
            a.reviewComplete &&
            !pending(flow, null) &&
            !pending(flow, o.id),
          'NOT_READY',
        );
        o.approval = who;
      }
      break;
    }
    case 'ASK': {
      const { id, optionId, field, question } = a;
      requireFlow(
        last &&
          id.trim() &&
          !flow.issues.some((i) => i.id === id) &&
          field.trim() &&
          question.trim(),
        'INVALID_ISSUE',
      );
      requireFlow(actor.side === (optionId === null ? 'CN' : 'VN'), 'FORBIDDEN');
      if (optionId !== null) {
        const o = findOption(flow, optionId);
        requireFlow(o.handoffs.length, 'NO_HANDOFF');
        delete o.approval;
      }
      flow.issues.push({ id, optionId, field, question, opened: who });
      break;
    }
    case 'REPLY': {
      const issue = flow.issues.find((i) => i.id === a.id);
      requireFlow(issue && !issue.reply && a.text.trim(), 'INVALID_REPLY');
      requireFlow(actor.side === (issue.optionId ? 'CN' : 'VN'), 'FORBIDDEN');
      issue.reply = { ...who, text: a.text };
      break;
    }
    case 'PREVIEW': {
      checkScope(actor, a.target);
      requireFlow(!flow.waitingForBuyer, 'WAITING_CUSTOMER_INFO');
      requireFlow(a.id.trim() && !flow.batches.some((b) => b.id === a.id), 'INVALID_BATCH');
      const ids = a.optionIds;
      requireFlow(
        (a.target === 'CN' ? ids.length === 0 : ids.length > 0) && new Set(ids).size === ids.length,
        'INVALID_SELECTION',
      );
      if (a.target === 'CN') requireFlow(flow.draft, 'NO_DRAFT');
      else {
        requireFlow(!pending(flow, null), 'REQUEST_BLOCKED');
        for (const id of ids) {
          const o = findOption(flow, id);
          requireFlow(
            a.target === 'VN' ? o.cnDraft : o.approval && !pending(flow, id),
            'NOT_READY',
          );
        }
      }
      flow.batches.push({
        ...who,
        id: a.id,
        target: a.target,
        optionIds: [...ids],
        revision: current.revision + 1,
        versions: [],
      });
      break;
    }
    case 'CONFIRM': {
      const batch = flow.batches.find((b) => b.id === a.id);
      requireFlow(batch && sourcingBatchState(flow, batch) === 'PREVIEW', 'STALE_BATCH');
      requireFlow(a.checksPassed, 'CHECKS_REQUIRED');
      batch.versions = send(flow, actor, batch, a.reason);
      for (const id of a.corrections) {
        const issue = flow.issues.find((i) => i.id === id);
        requireFlow(
          issue && batch.versions.some((v) => v.optionId === issue.optionId),
          'WRONG_ISSUE',
        );
        correct(flow, issue, batch.target);
      }
      batch.confirmed = who;
      if (batch.target === 'BUYER') flow.boardVersion++;
      break;
    }
    case 'SELECT':
      requireFlow(actor.side === 'BUYER' && actor.id === flow.buyerId, 'FORBIDDEN');
      requireFlow(a.boardVersion === flow.boardVersion, 'STALE_BOARD');
      {
        const version = findOption(flow, a.optionId).publications.at(-1);
        requireFlow(version, 'NOT_PUBLISHED');
        flow.selection = { ...who, optionId: a.optionId, version: version.version };
      }
      break;
    default:
      throw new SourcingFlowError('INVALID_ACTION');
  }
  flow.revision++;
  return immutable(flow);
}
