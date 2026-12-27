import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Card, Notice, StatusBadge } from '@/components/ui';
import { ApiClientError,apiRequest } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime,formatMoney } from '@/lib/format';

import type { AdminClaimDetail,AdminReturnQueueItem } from '../api';

const field = 'w-full min-w-0 rounded-md border border-line bg-surface p-2 text-sm text-ink';
export async function waitForProofScan(id: string, message: string) {
  for (let i = 0; i < 20; i++) {
    const f = await apiRequest<{ status: string; scanStatus: string }>(
      '/api/v1/files/' + encodeURIComponent(id),
    );
    if (f.status === 'READY' && f.scanStatus === 'CLEAN') return;
    if (!['PENDING', 'NOT_SCANNED'].includes(f.scanStatus)) break;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new ApiClientError({ status: 409, code: 'PROOF_NOT_CLEAN', message });
}
function post(path: string, body: Record<string, unknown>) {
  return apiRequest('/api/v1/' + path, { method: 'POST', idempotent: true, body });
}
function Failure({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return error ? (
    <Notice variant="danger">
      {error instanceof ApiClientError ? error.message : t('errors.unexpectedError')}
    </Notice>
  ) : null;
}
type Step =
  'inspect' | 'approve' | 'complete' | 'receive' | 'advance' | 'refund' | 'pay' | 'approvePeriod';
function Action({ path, step, refresh }: { path: string; step: Step; refresh: () => void }) {
  const { t } = useTranslation();
  const [proof, setProof] = useState<File>();
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [fee, setFee] = useState('');
  const needsProof = step === 'complete' || step === 'refund';
  const needsRef = needsProof || step === 'pay';
  const action = useMutation({
    mutationFn: async () => {
      const fileObjectId =
        needsProof && proof ? (await uploadPlatformFile(proof, 'payout_proof')).fileId : undefined;
      if (fileObjectId) await waitForProofScan(fileObjectId, t('closing.scan'));
      return post(path, {
        note: note.trim() || undefined,
        fileObjectId,
        ...(needsRef
          ? step === 'refund'
            ? { paymentRef: ref.trim() }
            : { transactionRef: ref.trim() }
          : {}),
        ...(step === 'approve' ? { shippingFee: parseInt(fee, 10) } : {}),
      });
    },
    onSuccess: refresh,
  });
  return (
    <form
      className="grid min-w-0 gap-2 text-left"
      onSubmit={(e) => {
        e.preventDefault();
        if (!action.isPending) action.mutate();
      }}
    >
      {step === 'inspect' && (
        <label>
          {t('closing.note')}
          <textarea
            className={field}
            value={note}
            maxLength={500}
            minLength={3}
            required
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      )}
      {step === 'approve' && (
        <label>
          {t('closing.fee')}
          <input
            className={field}
            required
            inputMode="numeric"
            pattern="[0-9]{1,10}"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
          />
        </label>
      )}
      {needsRef && (
        <label>
          {t('closing.ref')}
          <input
            className={field}
            value={ref}
            required
            minLength={3}
            maxLength={64}
            onChange={(e) => setRef(e.target.value)}
          />
        </label>
      )}
      {needsProof && (
        <label>
          {t('closing.proof')}
          <input
            className={field}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            required
            onChange={(e) => setProof(e.target.files?.[0])}
          />
        </label>
      )}
      <Failure error={action.error} />
      <Button
        type="submit"
        loading={action.isPending}
        disabled={
          action.isPending ||
          (needsProof && !proof) ||
          (needsRef && ref.trim().length < 3) ||
          (step === 'inspect' && note.trim().length < 3)
        }
      >
        {t(`closing.${step}`)}
      </Button>
    </form>
  );
}
export function ReturnAction({ row, refresh }: { row: AdminReturnQueueItem; refresh: () => void }) {
  const { i18n } = useTranslation();
  const step =
    row.status === 'REQUESTED'
      ? 'inspect'
      : row.status === 'INSPECTING'
        ? 'approve'
        : row.status === 'APPROVED'
          ? 'complete'
          : null;
  return (
    <div className="grid min-w-48 gap-2 text-sm">
      <strong>{row.campaignName}</strong>
      {row.lines?.map((line) => (
        <div key={line.productId}>
          {line.name} × {line.quantity}
        </div>
      ))}
      <div>{row.inspectionNote}</div>
      <strong>{formatMoney(row.refundAmount ?? 0, row.currency ?? 'VND', i18n.language)}</strong>
      {step && (
        <Action
          key={step}
          step={step}
          path={'admin/returns/' + row.id + '/' + step}
          refresh={refresh}
        />
      )}
    </div>
  );
}
export function ClaimAction({ claim, refresh }: { claim: AdminClaimDetail; refresh: () => void }) {
  const { i18n } = useTranslation();
  const path = 'claims/' + claim.id + '/';
  return (
    <div className="grid gap-2">
      <StatusBadge status={claim.status} />
      <p>{claim.reason}</p>
      <strong>{formatMoney(claim.amount ?? 0, claim.currency, i18n.language)}</strong>
      {claim.canAdvanceTopup && (
        <Action key={claim.topupStage} path={path + 'topup'} step="advance" refresh={refresh} />
      )}
      {claim.canReceiveReturn && (
        <Action path={path + 'return/receive'} step="receive" refresh={refresh} />
      )}
      {claim.canExecuteRefund && (
        <Action path={'admin/' + path + 'execute-refund'} step="refund" refresh={refresh} />
      )}
    </div>
  );
}
interface Period {
  id: string;
  settlementNo: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  currency: 'VND' | 'CNY';
  salesRevenue: string;
  retailerEarning: string;
  returnAmount: string;
  amountDue: string;
  debtAmount: string;
}
export function RetailPeriods() {
  const { t, i18n } = useTranslation();
  const [storeId, setStore] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [page, setPage] = useState(1);
  const stores = useQuery({
    queryKey: ['admin', 'closing-stores'],
    queryFn: () =>
      apiRequest<{ items: { id: string; name: string; code?: string }[] }>('/api/v1/retail/stores'),
  });
  const periods = useQuery({
    queryKey: ['admin', 'periods', storeId, page],
    enabled: !!storeId,
    queryFn: () =>
      apiRequest<{ items: Period[]; total: number }>(
        '/api/v1/admin/settlements?limit=20&page=' +
          page +
          '&storeId=' +
          encodeURIComponent(storeId),
      ),
  });
  const refresh = () => void periods.refetch();
  const create = useMutation({
    mutationFn: () =>
      post('admin/settlements/generate', {
        storeId,
        periodStart: new Date(start).toISOString(),
        periodEnd: new Date(end).toISOString(),
      }),
    onSuccess: () => {
      setPage(1);
      refresh();
    },
  });
  return (
    <Card className="grid min-w-0 gap-4 p-4">
      <form
        className="grid min-w-0 items-end gap-3 md:grid-cols-2 xl:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!create.isPending) create.mutate();
        }}
      >
        <label>
          {t('closing.store')}
          <select
            className={field}
            required
            value={storeId}
            onChange={(e) => {
              setStore(e.target.value);
              setPage(1);
              create.reset();
            }}
          >
            <option value="">—</option>
            {stores.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('closing.start')}
          <input
            className={field}
            required
            type="datetime-local"
            step="1"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          {t('closing.end')}
          <input
            className={field}
            required
            type="datetime-local"
            step="1"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
        <Button
          type="submit"
          disabled={!storeId || !start || end <= start || create.isPending}
          loading={create.isPending}
        >
          {t('closing.generate')}
        </Button>
      </form>
      <Failure error={stores.error || periods.error || create.error} />
      {(stores.isFetching || periods.isFetching) && (
        <div className="h-10 animate-pulse bg-surface-alt" />
      )}
      {(storeId || stores.error) && (
        <Button
          variant="secondary"
          onClick={() => (stores.error ? void stores.refetch() : refresh())}
        >
          {t('closing.refresh')}
        </Button>
      )}
      {periods.data?.items.length === 0 && <p>{t('common.noResults')}</p>}
      {periods.data?.items.map((r) => (
        <article
          key={r.id}
          className="grid gap-3 rounded-lg border border-line p-3"
          data-period={r.id}
        >
          <div className="flex flex-wrap gap-2">
            <strong>{r.settlementNo}</strong>
            <StatusBadge status={r.status} />
          </div>
          <p>
            {formatDateTime(r.periodStart, i18n.language)} –{' '}
            {formatDateTime(r.periodEnd, i18n.language)}
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {(
              [
                'salesRevenue',
                'returnAmount',
                'retailerEarning',
                'amountDue',
                'debtAmount',
              ] as const
            ).map((k) => (
              <div key={k}>
                {t(`closing.${k}`)}
                <div className="font-semibold">{formatMoney(r[k], r.currency, i18n.language)}</div>
              </div>
            ))}
          </div>
          {r.status === 'CONFIRMED_BY_RETAILER' && (
            <Action
              step="approvePeriod"
              path={'admin/settlements/' + r.id + '/approve'}
              refresh={refresh}
            />
          )}
          {r.status === 'APPROVED' && (
            <Action step="pay" path={'admin/settlements/' + r.id + '/pay'} refresh={refresh} />
          )}
        </article>
      ))}
      {(periods.data?.total ?? 0) > 20 && (
        <div>
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            ←
          </Button>{' '}
          {page}{' '}
          <Button
            disabled={page * 20 >= (periods.data?.total ?? 0)}
            onClick={() => setPage(page + 1)}
          >
            →
          </Button>
        </div>
      )}
    </Card>
  );
}
