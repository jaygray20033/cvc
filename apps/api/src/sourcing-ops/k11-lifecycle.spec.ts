import {
  sourcingBatchState,
  type SourcingFlow,
  sourcingIssueState,
  sourcingOptionState,
  sourcingRequestState,
  startSourcingFlow,
  transitionSourcingFlow as step,
} from '@cvc/shared';
import { PrismaClient } from '@prisma/client';

const at = '2026-12-24T08:00:00.000Z';
const buyer = { id: 'buyer', side: 'BUYER', at } as const;
const vn = { id: 'sales', side: 'VN', canPrice: true, at } as const;
const cn = { id: 'cn01', side: 'CN', at } as const;
const data = (price: string) => ({ fields: { price }, files: [] });
const draft = { fields: { lamp: 'LED' }, files: ['file1'] };
const initial = startSourcingFlow('rfq', buyer, draft);
function preview(s: SourcingFlow, target: 'CN' | 'VN' | 'BUYER', optionIds: string[] = []) {
  return step(s, target === 'VN' ? cn : vn, {
    type: 'PREVIEW',
    target,
    id: 'send' + s.revision,
    optionIds,
  });
}
function confirm(s: SourcingFlow, corrections: string[] = [], reason = 'updated') {
  const b = s.batches.at(-1)!;
  return step(s, b.target === 'VN' ? cn : vn, {
    type: 'CONFIRM',
    id: b.id,
    checksPassed: true,
    reason,
    corrections,
  });
}
const dispatched = confirm(
  preview(step(initial, vn, { type: 'EDIT_REQUEST', content: draft }), 'CN'),
);
const quote = (s: SourcingFlow, optionId: string, price = '4.50') =>
  step(s, cn, { type: 'EDIT_QUOTE', optionId, content: data(price) });
const edit = (s: SourcingFlow, optionId: string, price = '5') =>
  step(s, vn, {
    type: 'EDIT_OFFER',
    optionId,
    content: { fields: { price, fx: '3980' }, files: [] },
  });
const approve = (s: SourcingFlow, optionId: string) =>
  step(s, vn, { type: 'APPROVE', optionId, reviewComplete: true });
const delivered = confirm(preview(quote(quote(dispatched, 'A'), 'B'), 'VN', ['A', 'B']));
const ready = approve(edit(approve(edit(delivered, 'A'), 'A'), 'B'), 'B');
const first = confirm(preview(ready, 'BUYER', ['A']));
const ask = {
  type: 'ASK',
  question: 'Which socket?',
  field: 'socket',
  id: 'q',
  optionId: null,
} as const;
const reply = { type: 'REPLY', id: 'q', text: 'E27' } as const;
const correct = {
  type: 'EDIT_REQUEST',
  content: { fields: { lamp: 'LED', socket: 'E27' }, files: ['file1'] },
} as const;

describe('K1.1 sourcing lifecycle', () => {
  it('separates the original, draft, dispatch and customer wait', () => {
    expect(sourcingRequestState(initial)).toBe('SUBMITTED');
    const s = step(dispatched, vn, correct);
    expect(sourcingRequestState(s)).toBe('VN_DRAFT');
    expect(s.original.content).toEqual(draft);
    expect(s.dispatched[0].content).toEqual(draft);
    const wait = step(s, vn, { type: 'WAIT_FOR_BUYER', question: 'More info?' });
    expect(() => preview(wait, 'CN')).toThrow('WAITING_CUSTOMER_INFO');
    expect(() => step(wait, vn, { type: 'RESUME', buyerResponseId: ' ' })).toThrow(
      'RESPONSE_REQUIRED',
    );
    const sent = confirm(
      preview(step(wait, vn, { type: 'RESUME', buyerResponseId: 'log1' }), 'CN'),
    );
    expect(sent.dispatched[1]).toMatchObject({ previous: 1, version: 2, by: vn.id, at });
    expect(Object.isFrozen(sent.dispatched[0].content.fields)).toBe(true);
  });
  it.each([true, false])('requires reply + sent change, reply first = %s', (replyFirst) => {
    let s = step(dispatched, cn, ask);
    s = step(s, cn, { ...ask, id: 'other', field: 'files' });
    expect(sourcingIssueState(s.issues[0])).toBe('OPEN');
    if (replyFirst) s = step(s, vn, reply);
    s = confirm(preview(step(s, vn, correct), 'CN'), ['q']);
    if (!replyFirst) {
      expect(sourcingIssueState(s.issues[0])).toBe('AWAITING_REPLY');
      s = step(s, vn, reply);
    }
    expect(sourcingIssueState(s.issues[0])).toBe('RESOLVED');
    expect(sourcingIssueState(s.issues[1])).toBe('OPEN');
    expect(() => preview(quote(s, 'A'), 'VN', ['A'])).toThrow('REQUEST_BLOCKED');
  });
  it('rejects unrelated fields, empty replies and previously shared files', () => {
    const s = step(dispatched, cn, { ...ask, field: 'files' });
    expect(() => step(s, vn, { ...reply, text: ' ' })).toThrow('INVALID_REPLY');
    expect(() => confirm(preview(step(s, vn, correct), 'CN'), ['q'])).toThrow('WRONG_CHANGE');
    const withFile = step(s, vn, { type: 'EDIT_REQUEST', content: { ...draft, files: ['file2'] } });
    expect(confirm(preview(withFile, 'CN'), ['q']).issues[0].correctedIn).toBe(2);
  });
  it('keeps option-specific clarification local and invalidates prior approval', () => {
    const s = step(ready, vn, { ...ask, optionId: 'A', field: 'price' });
    expect(sourcingOptionState(s, s.options[0]).review).toBe('WAITING_CN');
    const sent = confirm(preview(s, 'BUYER', ['B']));
    const answered = step(sent, cn, reply);
    expect(() => approve(answered, 'A')).toThrow('NOT_READY');
    const next = confirm(preview(quote(answered, 'A', '4.70'), 'VN', ['A']), ['q']);
    expect(() => approve(next, 'A')).toThrow('NOT_READY');
    expect(sourcingOptionState(next, next.options[0]).review).toBe('RECEIVED');
    expect(next.options[1].publications).toHaveLength(1);
  });
  it('checks scope, pricing permission, batch membership, stale preview and repeated send', () => {
    expect(() => step(initial, cn, correct)).toThrow('FORBIDDEN');
    expect(() =>
      step(
        ready,
        { ...vn, canPrice: false },
        { type: 'APPROVE', optionId: 'A', reviewComplete: true },
      ),
    ).toThrow('COST_PERMISSION_REQUIRED');
    expect(() => preview(ready, 'BUYER', ['A', 'A'])).toThrow('INVALID_SELECTION');
    expect(() => preview(ready, 'BUYER', [])).toThrow('INVALID_SELECTION');
    const staged = preview(ready, 'BUYER', ['A']);
    const changed = edit(staged, 'A', '6');
    expect(sourcingBatchState(changed, changed.batches.at(-1)!)).toBe('STALE');
    expect(() => confirm(changed)).toThrow('STALE_BATCH');
    expect(() => confirm(first)).toThrow('STALE_BATCH');
    expect(() => preview(changed, 'BUYER', ['A'])).toThrow('NOT_READY');
  });
  it('keeps the previous buyer version until explicit confirmation, then locks the board', () => {
    const extra = confirm(preview(first, 'BUYER', ['B']));
    const received = confirm(preview(quote(extra, 'A', '4.80'), 'VN', ['A']));
    expect(sourcingOptionState(received, received.options[0])).toMatchObject({
      buyer: 'PUBLISHED',
      review: 'RECEIVED',
    });
    const staged = preview(approve(edit(received, 'A', '6'), 'A'), 'BUYER', ['A']);
    expect(staged.options[0].publications[0].content.fields.price).toBe('5');
    expect(() => confirm(staged, [], '')).toThrow('REASON_REQUIRED');
    const next = confirm(staged);
    expect(next.options[0].publications[1]).toMatchObject({
      previous: 1,
      sourceVersion: 2,
      version: 2,
      content: { fields: { price: '6', fx: '3980' } },
    });
    expect(next.options[1].publications).toEqual(extra.options[1].publications);
    const select = { type: 'SELECT', optionId: 'A', boardVersion: next.boardVersion } as const;
    expect(() => step(next, buyer, { ...select, boardVersion: 2 })).toThrow('STALE_BOARD');
    expect(() => step(next, { ...buyer, id: 'other' }, select)).toThrow('FORBIDDEN');
    const locked = step(next, buyer, select);
    expect(locked.selection?.version).toBe(2);
    expect(() => edit(locked, 'B')).toThrow('BOARD_LOCKED');
  });
  it('keeps a failed multi-option confirmation atomic and caps options, not sends', () => {
    const staged = preview(approve(edit(first, 'A'), 'A'), 'BUYER', ['B', 'A']);
    expect(() => confirm(staged)).toThrow('UNCHANGED');
    expect(staged.options[1].publications).toHaveLength(0);
    let s = first;
    for (let i = 0; i < 10; i++)
      s = confirm(preview(approve(edit(s, 'A', String(i + 6)), 'A'), 'BUYER', ['A']));
    expect(s.boardVersion).toBe(11);
    for (let i = 0; i < 8; i++) s = quote(s, String(i));
    expect(() => quote(s, 'extra')).toThrow('OPTION_LIMIT');
  });
});

const dbTest = process.env.RUN_K11_DB === '1' ? test : test.skip;
dbTest(
  'K1.1 MySQL JSON round trip keeps published history separate from a price-only draft',
  async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    expect(process.env.NODE_ENV).toBe('development');
    expect(['mysql/cvc_j22', 'k91-db/k91']).toContain(url.hostname + url.pathname);
    const db = new PrismaClient();
    try {
      await db.$transaction(async (tx) => {
        // Connection-local only. No permanent table or change to the application schema.
        await tx.$executeRaw`CREATE TEMPORARY TABLE k11_snapshots (revision INT PRIMARY KEY, payload JSON NOT NULL)`;
        const next = edit(first, 'A', '6');
        for (const state of [first, next]) {
          await tx.$executeRaw`INSERT INTO k11_snapshots VALUES (${state.revision}, ${JSON.stringify(state)})`;
        }
        const rows = await tx.$queryRaw<
          { payload: SourcingFlow }[]
        >`SELECT payload FROM k11_snapshots ORDER BY revision`;
        expect(rows.map((row) => row.payload)).toEqual([first, next]);
        const loaded = rows[1].payload;
        const confirmed = confirm(preview(approve(loaded, 'A'), 'BUYER', ['A']));
        expect(confirmed.options[0].publications.map((v) => v.content.fields.price)).toEqual([
          '5',
          '6',
        ]);
        expect(loaded.options[0].publications).toHaveLength(1);
      });
    } finally {
      await db.$disconnect();
    }
  },
);
