import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Notice,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';

import { buyerApi, type ClaimRecord } from '../api';

export function resolveClaimNextStepText(
  claim: ClaimRecord,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  switch (claim.status) {
    case 'OPEN':
      return t('buyer.claims.nextStepOpen');
    case 'PROPOSED':
      return t('buyer.claims.nextStepProposed');
    case 'RESOLUTION_CHOSEN':
      if (claim.resolutionKind === 'RETURN_REFUND') {
        return t('buyer.claims.nextStepReturnNeeded');
      }
      return t('buyer.claims.nextStepChosen');
    case 'TOPUP_PENDING':
      return t('buyer.claims.nextStepTopupPending', {
        stage: claim.topupStageLabel ?? `#${claim.topupStage ?? 1}`,
      });
    case 'TOPUP_CONFIRMED':
      return t('buyer.claims.nextStepTopupConfirmed');
    case 'RETURN_SENT':
      return t('buyer.claims.nextStepReturnSent');
    case 'RETURN_RECEIVED':
      return t('buyer.claims.nextStepReturnReceived');
    case 'REFUND_EXECUTED':
      return t('buyer.claims.nextStepRefundExecuted');
    default:
      return t('buyer.claims.nextStepTerminal');
  }
}

export function ClaimItemCard({
  claim,
  showOrderLink = false,
}: {
  claim: ClaimRecord;
  showOrderLink?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();

  const [returnCarrier, setReturnCarrier] = useState('');
  const [returnTracking, setReturnTracking] = useState('');
  const [returnConsent, setReturnConsent] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [localError, setLocalError] = useState<ApiClientError | null>(null);

  const detailQuery = useQuery({
    queryKey: ['buyer', 'claim', claim.id],
    queryFn: ({ signal }) => buyerApi.getClaim(claim.id, signal),
    initialData: claim,
  });

  const current = detailQuery.data ?? claim;
  const currEnum = String(current.currency).toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;

  const refreshClaim = () => {
    void detailQuery.refetch();
    void queryClient.invalidateQueries({ queryKey: ['buyer', 'claims'] });
    void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', current.orderId] });
  };

  const chooseMutation = useMutation({
    mutationFn: (choice: 'TOPUP' | 'REFUND' | 'RETURN_REFUND') =>
      buyerApi.chooseClaimResolution(current.id, { choice }),
    onSuccess: () => {
      setLocalError(null);
      refreshClaim();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setLocalError(err);
    },
  });

  const confirmTopupMutation = useMutation({
    mutationFn: () => buyerApi.confirmClaimTopup(current.id),
    onSuccess: () => {
      setLocalError(null);
      refreshClaim();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setLocalError(err);
    },
  });

  const sendReturnMutation = useMutation({
    mutationFn: () =>
      buyerApi.sendClaimReturn(current.id, {
        carrier: returnCarrier.trim(),
        trackingNo: returnTracking.trim(),
        consent: true,
      }),
    onSuccess: () => {
      setLocalError(null);
      setReturnCarrier('');
      setReturnTracking('');
      setReturnConsent(false);
      refreshClaim();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setLocalError(err);
    },
  });

  const confirmRefundMutation = useMutation({
    mutationFn: () => buyerApi.confirmClaimRefund(current.id, { received: true, match: true }),
    onSuccess: () => {
      setLocalError(null);
      refreshClaim();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setLocalError(err);
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: () => buyerApi.withdrawClaim(current.id, withdrawReason.trim()),
    onSuccess: () => {
      setLocalError(null);
      setWithdrawReason('');
      refreshClaim();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setLocalError(err);
    },
  });

  const canWithdraw =
    current.status === 'OPEN' ||
    current.status === 'PROPOSED' ||
    current.status === 'RESOLUTION_CHOSEN';

  return (
    <Card className="space-y-4">
      <CardHeader
        title={`${current.claimNo} · ${current.type}`}
        subtitle={`${formatMoney(current.amount, currEnum, i18n.language)} · ${formatDateTime(
          current.createdAt,
          i18n.language,
        )}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {showOrderLink && current.orderId ? (
              <Link to={`/app/buyer/orders/${encodeURIComponent(current.orderId)}?tab=claims`}>
                <Button size="sm" variant="secondary">
                  {current.order?.orderNo ?? current.orderId}
                </Button>
              </Link>
            ) : null}
            <StatusBadge status={current.status} />
          </div>
        }
      />

      {localError ? <Notice variant="danger">{localError.message}</Notice> : null}

      {/* F28 DoD: Every claim status explicitly renders Next Step guidance */}
      <Notice variant="info" title={t('buyer.claims.nextStepTitle')}>
        {resolveClaimNextStepText(current, t)}
      </Notice>

      <p className="rounded-md bg-surface-alt p-3 text-xs whitespace-pre-wrap text-ink">
        {current.reason}
      </p>

      {/* Proposals list + resolution choice */}
      {current.proposals && current.proposals.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-xs font-bold text-ink">{t('buyer.claims.proposalsHeading')}</h4>
          <ul className="space-y-2 text-xs">
            {current.proposals.map((prop) => (
              <li
                key={prop.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-3"
              >
                <div>
                  <span className="font-bold text-ink">{prop.kind}</span>
                  {prop.amount !== null && prop.amount !== undefined ? (
                    <span className="ml-2 font-mono text-teal">
                      {formatMoney(prop.amount, currEnum, i18n.language)}
                    </span>
                  ) : null}
                  {prop.note ? <div className="mt-0.5 text-muted">{prop.note}</div> : null}
                </div>
                <span className="text-[11px] text-muted">
                  {formatDateTime(prop.createdAt, i18n.language)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {current.status === 'PROPOSED' ? (
        <div className="flex flex-wrap gap-2">
          {current.type === 'MISSING' ? (
            <>
              <Button
                size="sm"
                loading={chooseMutation.isPending}
                onClick={() => chooseMutation.mutate('TOPUP')}
              >
                {t('buyer.claims.chooseTopup')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={chooseMutation.isPending}
                onClick={() => chooseMutation.mutate('REFUND')}
              >
                {t('buyer.claims.chooseRefund')}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              loading={chooseMutation.isPending}
              onClick={() => chooseMutation.mutate('RETURN_REFUND')}
            >
              {t('buyer.claims.chooseReturnRefund')}
            </Button>
          )}
        </div>
      ) : null}

      {current.status === 'TOPUP_PENDING' && (current.topupStage ?? 0) >= 3 ? (
        <div>
          <Button
            size="sm"
            loading={confirmTopupMutation.isPending}
            onClick={() => confirmTopupMutation.mutate()}
          >
            {t('buyer.claims.confirmTopupAction')}
          </Button>
        </div>
      ) : null}

      {current.status === 'RESOLUTION_CHOSEN' && current.resolutionKind === 'RETURN_REFUND' ? (
        <div className="space-y-3 rounded-md border border-line bg-surface-alt/50 p-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label={t('buyer.claims.returnCarrierLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  value={returnCarrier}
                  onChange={(e) => setReturnCarrier(e.target.value)}
                />
              )}
            </FormField>
            <FormField label={t('buyer.claims.returnTrackingLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  value={returnTracking}
                  onChange={(e) => setReturnTracking(e.target.value)}
                />
              )}
            </FormField>
          </div>
          <Checkbox
            checked={returnConsent}
            onChange={(e) => setReturnConsent(e.target.checked)}
            label={t('buyer.claims.returnConsentLabel')}
          />
          <Button
            size="sm"
            disabled={
              returnCarrier.trim().length < 2 || returnTracking.trim().length < 3 || !returnConsent
            }
            loading={sendReturnMutation.isPending}
            onClick={() => sendReturnMutation.mutate()}
          >
            {t('buyer.claims.sendReturnAction')}
          </Button>
        </div>
      ) : null}

      {current.status === 'REFUND_EXECUTED' ? (
        <div>
          <Button
            size="sm"
            loading={confirmRefundMutation.isPending}
            onClick={() => confirmRefundMutation.mutate()}
          >
            {t('buyer.claims.confirmRefundAction')}
          </Button>
        </div>
      ) : null}

      {canWithdraw ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <div className="min-w-[200px] flex-1">
            <Input
              value={withdrawReason}
              onChange={(e) => setWithdrawReason(e.target.value)}
              placeholder={t('buyer.claims.withdrawReasonPlaceholder')}
            />
          </div>
          <Button
            size="sm"
            variant="danger"
            disabled={withdrawReason.trim().length < 3}
            loading={withdrawMutation.isPending}
            onClick={() => withdrawMutation.mutate()}
          >
            {t('buyer.claims.withdrawAction')}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

export function OrderClaimsPanel({ orderId }: { orderId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [claimType, setClaimType] = useState<'MISSING' | 'QUALITY' | 'DAMAGED' | 'WRONG_ITEM'>(
    'MISSING',
  );
  const [missingQty, setMissingQty] = useState('10');
  const [notes, setNotes] = useState('');
  const [evidenceFiles, setEvidenceFiles] = useState<UploadedFileResult[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [formError, setFormError] = useState<ApiClientError | null>(null);

  const claimsQuery = useQuery({
    queryKey: ['buyer', 'order', orderId, 'claims'],
    queryFn: ({ signal }) => buyerApi.listOrderClaims(orderId, signal),
  });

  const handleUploadEvidence = async (file: File) => {
    setFormError(null);
    setUploadProgress(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => setUploadProgress(pct));
      setEvidenceFiles((prev) => [...prev, uploaded]);
    } catch (err) {
      if (err instanceof ApiClientError) setFormError(err);
    } finally {
      setUploadProgress(null);
    }
  };

  const createClaimMutation = useMutation({
    mutationFn: () =>
      buyerApi.createOrderClaim(orderId, {
        type: claimType,
        missingQuantity: claimType === 'MISSING' ? Number(missingQty) : undefined,
        notes: notes.trim(),
        evidenceFileObjectIds: evidenceFiles.map((f) => f.fileId),
      }),
    onSuccess: () => {
      setNotes('');
      setEvidenceFiles([]);
      setFormError(null);
      pushToast(t('buyer.claims.claimCreatedToast'));
      void claimsQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', orderId] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setFormError(err);
    },
  });

  const claims = claimsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader title={t('buyer.claims.createHeading')} />

        {formError ? <Notice variant="danger">{formError.message}</Notice> : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t('buyer.claims.typeLabel')}>
            {(props) => (
              <Select
                {...props}
                value={claimType}
                onChange={(e) => setClaimType(e.target.value as typeof claimType)}
                options={[
                  { value: 'MISSING', label: t('buyer.claims.typeMissing') },
                  { value: 'QUALITY', label: t('buyer.claims.typeQuality') },
                  { value: 'DAMAGED', label: t('buyer.claims.typeDamaged') },
                  { value: 'WRONG_ITEM', label: t('buyer.claims.typeWrongItem') },
                ]}
              />
            )}
          </FormField>

          {claimType === 'MISSING' ? (
            <FormField label={t('buyer.claims.missingQtyLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={1}
                  value={missingQty}
                  onChange={(e) => setMissingQty(e.target.value)}
                />
              )}
            </FormField>
          ) : null}
        </div>

        <FormField label={t('buyer.claims.notesLabel')} required>
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t('buyer.claims.notesPlaceholder')}
            />
          )}
        </FormField>

        <FileUpload
          label={t('buyer.claims.evidenceLabel')}
          accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm"
          maxSizeBytes={25 * 1024 * 1024}
          progress={uploadProgress}
          onSelectFile={(file) => void handleUploadEvidence(file)}
        />

        {evidenceFiles.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {evidenceFiles.map((f) => (
              <Badge key={f.fileId} tone="teal">
                {f.name}
              </Badge>
            ))}
          </div>
        ) : null}

        <Button
          disabled={
            evidenceFiles.length === 0 ||
            notes.trim().length < 3 ||
            (claimType === 'MISSING' && Number(missingQty) <= 0)
          }
          loading={createClaimMutation.isPending}
          onClick={() => createClaimMutation.mutate()}
        >
          {t('buyer.claims.submitClaimAction')}
        </Button>
      </Card>

      {claims.length === 0 ? (
        <EmptyState title={t('buyer.claims.emptyClaims')} />
      ) : (
        <div className="space-y-4">
          {claims.map((claim) => (
            <ClaimItemCard key={claim.id} claim={claim} />
          ))}
        </div>
      )}
    </div>
  );
}
