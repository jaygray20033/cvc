import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  FileUpload,
  FormField,
  Input,
  Notice,
  NumberInput,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';
import { renderQrSvg } from '@/lib/qr-svg';
import { useRealtimeSubscription } from '@/lib/realtime';

import { buyerApi, type PaymentRecord } from '../api';

function getLocalDatetimeDefault(): string {
  const shifted = new Date(Date.now() - 60_000 + 7 * 3600_000);
  return shifted.toISOString().slice(0, 16);
}

function CopyableRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 py-2 text-xs">
      <div>
        <div className="text-[11px] text-muted">{label}</div>
        <div className={mono ? 'font-mono font-extrabold text-ink' : 'font-bold text-ink'}>
          {value}
        </div>
      </div>
      <Button size="sm" variant="ghost" icon="copy" onClick={handleCopy}>
        {copied ? t('common.copied') : t('common.copy')}
      </Button>
    </div>
  );
}

function PaymentItemCard({ payment, orderId }: { payment: PaymentRecord; orderId: string }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileResult[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [declaredAmount, setDeclaredAmount] = useState<string>(String(payment.amount));
  const [transferredAt, setTransferredAt] = useState<string>(getLocalDatetimeDefault);
  const [senderBank, setSenderBank] = useState('');
  const [senderName, setSenderName] = useState('');
  const [transactionRef, setTransactionRef] = useState('');
  const [note, setNote] = useState('');
  const [localError, setLocalError] = useState<ApiClientError | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const qrQuery = useQuery({
    queryKey: ['buyer', 'payment-qr', payment.id],
    queryFn: ({ signal }) => buyerApi.getPaymentQrJson(payment.id, signal),
    enabled:
      payment.status === 'AWAITING_PROOF' ||
      payment.status === 'REJECTED' ||
      payment.status === 'PARTIAL',
  });

  const detailQuery = useQuery({
    queryKey: ['buyer', 'payment-detail', payment.id],
    queryFn: ({ signal }) => buyerApi.getPayment(payment.id, signal),
    initialData: payment,
  });

  const currentPayment = detailQuery.data ?? payment;
  const currEnum =
    String(currentPayment.currency).toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;

  const submitProofMutation = useMutation({
    mutationFn: () =>
      buyerApi.submitPaymentProof(currentPayment.id, {
        fileObjectIds: uploadedFiles.map((f) => f.fileId),
        amount: Number(declaredAmount),
        transferredAt: new Date(transferredAt).toISOString(),
        senderBank: senderBank.trim(),
        senderName: senderName.trim() ? senderName.trim() : undefined,
        transactionRef: transactionRef.trim(),
        note: note.trim() ? note.trim() : undefined,
      }),
    onSuccess: () => {
      setUploadedFiles([]);
      setTransactionRef('');
      setNote('');
      setLocalError(null);
      pushToast(t('buyer.payments.proofSubmittedToast'));
      void detailQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', orderId] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setLocalError(err);
    },
  });

  const handleUploadProof = async (file: File) => {
    setLocalError(null);
    setUploadProgress(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'payment_proof', (pct) =>
        setUploadProgress(pct),
      );
      setUploadedFiles((prev) => [...prev, uploaded]);
    } catch (err) {
      if (err instanceof ApiClientError) setLocalError(err);
    } finally {
      setUploadProgress(null);
    }
  };

  const handleViewProofFile = async (fileId: string) => {
    try {
      const res = await buyerApi.getPaymentProofDownload(currentPayment.id, fileId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setLocalError(err);
    }
  };

  const qrPayload = qrQuery.data?.vietQr?.payload ?? qrQuery.data?.payload ?? null;
  const qrSvgMarkup =
    qrQuery.data?.vietQr?.svg ??
    qrQuery.data?.svg ??
    (qrPayload ? renderQrSvg(qrPayload, { border: 3 }) : null);
  const qrImgSrc = qrSvgMarkup
    ? `data:image/svg+xml;utf8,${encodeURIComponent(qrSvgMarkup)}`
    : null;

  const canSubmitProof =
    currentPayment.status === 'AWAITING_PROOF' ||
    currentPayment.status === 'REJECTED' ||
    currentPayment.status === 'PARTIAL';

  let countdownText: string | null = null;
  if (currentPayment.dueAt) {
    const diffMs = new Date(currentPayment.dueAt).getTime() - nowTick;
    if (diffMs <= 0) {
      countdownText = t('buyer.payments.expiredCountdown');
    } else {
      const hours = Math.floor(diffMs / 3_600_000);
      const mins = Math.floor((diffMs % 3_600_000) / 60_000);
      countdownText = t('buyer.payments.remainingHours', { hours, mins });
    }
  }

  const kindLabel =
    currentPayment.kind === 'FINAL'
      ? t('buyer.payments.kindFinal')
      : currentPayment.kind === 'SAMPLE_FEE'
        ? t('buyer.payments.kindSample')
        : t('buyer.payments.kindDeposit');

  return (
    <Card className="space-y-5">
      <CardHeader
        title={`${kindLabel} · ${currentPayment.paymentNo}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {countdownText ? <Badge tone="orange">{countdownText}</Badge> : null}
            <StatusBadge status={currentPayment.status} />
          </div>
        }
      />

      {localError ? <Notice variant="danger">{localError.message}</Notice> : null}

      {currentPayment.status === 'REJECTED' ? (
        <Notice variant="danger" title={t('buyer.payments.rejectionBannerTitle')}>
          {currentPayment.rejectionReason ?? currentPayment.reviewNote ?? '—'}
        </Notice>
      ) : null}

      {currentPayment.status === 'PARTIAL' ? (
        <Notice
          variant="warning"
          title={t('buyer.payments.partialBannerTitle', {
            shortfall: formatMoney(currentPayment.shortfallAmount ?? 0, currEnum, i18n.language),
          })}
        >
          {currentPayment.reviewNote ?? ''}
        </Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-7">
          {currentPayment.receivingAccount ? (
            <>
              <CopyableRow
                label={t('buyer.payments.receivingBankLabel')}
                value={currentPayment.receivingAccount.bankName}
              />
              <CopyableRow
                label={t('buyer.payments.receivingAccountNoLabel')}
                value={currentPayment.receivingAccount.accountNo}
                mono
              />
              <CopyableRow
                label={t('buyer.payments.receivingHolderLabel')}
                value={currentPayment.receivingAccount.holderName}
              />
            </>
          ) : null}
          <CopyableRow
            label={t('buyer.payments.amountToPayLabel')}
            value={formatMoney(currentPayment.amount, currEnum, i18n.language)}
            mono
          />
          <CopyableRow
            label={t('buyer.payments.referenceCodeLabel')}
            value={currentPayment.referenceCode}
            mono
          />
          {currentPayment.dueAt ? (
            <div className="text-xs text-muted">
              {t('buyer.payments.dueAtLabel')}:{' '}
              <span className="font-semibold text-ink">
                {formatDateTime(currentPayment.dueAt, i18n.language)}
              </span>
            </div>
          ) : null}
        </div>

        {/* Server-generated VietQR */}
        <div className="flex flex-col items-center justify-center rounded-lg border border-line bg-surface-alt/50 p-4 text-center lg:col-span-5">
          <div className="mb-2 text-xs font-bold text-ink">{t('buyer.payments.vietQrTitle')}</div>
          {qrImgSrc ? (
            <img
              src={qrImgSrc}
              alt={`VietQR ${currentPayment.referenceCode}`}
              className="h-48 w-48 rounded-md border border-line bg-white p-2"
            />
          ) : (
            <div className="font-mono text-xs text-muted">{currentPayment.referenceCode}</div>
          )}
        </div>
      </div>

      {/* Proof upload form — F26 DoD: NO "I have paid" button without uploaded image/PDF! */}
      {canSubmitProof ? (
        <div className="space-y-4 rounded-lg border border-line bg-surface-alt/40 p-4">
          <h4 className="text-sm font-extrabold text-ink">{t('buyer.payments.proofFormTitle')}</h4>

          <FileUpload
            label={t('buyer.payments.proofUploadLabel')}
            accept="image/jpeg,image/png,image/webp,application/pdf"
            capture="environment"
            progress={uploadProgress}
            onSelectFile={(file) => void handleUploadProof(file)}
          />

          {uploadedFiles.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {uploadedFiles.map((f) => (
                <Badge key={f.fileId} tone="teal">
                  {f.name}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-[11px] font-medium text-warning">
              {t('buyer.payments.proofRequiredHint')}
            </p>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormField label={t('buyer.payments.proofAmountLabel')} required>
              {(props) => (
                <NumberInput
                  {...props}
                  currency={currEnum}
                  value={declaredAmount}
                  onChange={setDeclaredAmount}
                />
              )}
            </FormField>

            <FormField label={t('buyer.payments.proofTimeLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  type="datetime-local"
                  value={transferredAt}
                  onChange={(e) => setTransferredAt(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('buyer.payments.proofSenderBankLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  value={senderBank}
                  onChange={(e) => setSenderBank(e.target.value)}
                  placeholder={t('buyer.payments.proofSenderBankPlaceholder')}
                />
              )}
            </FormField>

            <FormField label={t('buyer.payments.proofTxRefLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  value={transactionRef}
                  onChange={(e) => setTransactionRef(e.target.value)}
                  placeholder={t('buyer.payments.proofTxRefPlaceholder')}
                />
              )}
            </FormField>

            <FormField label={t('buyer.payments.proofSenderNameLabel')}>
              {(props) => (
                <Input
                  {...props}
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('buyer.payments.proofNoteLabel')}>
              {(props) => (
                <Input {...props} value={note} onChange={(e) => setNote(e.target.value)} />
              )}
            </FormField>
          </div>

          <Button
            disabled={
              uploadedFiles.length === 0 ||
              !declaredAmount ||
              Number(declaredAmount) <= 0 ||
              senderBank.trim().length < 2 ||
              transactionRef.trim().length < 3
            }
            loading={submitProofMutation.isPending}
            onClick={() => submitProofMutation.mutate()}
            iconRight="arrow"
          >
            {t('buyer.payments.submitProofAction')}
          </Button>
        </div>
      ) : null}

      {/* Immutable Proof History */}
      {currentPayment.proofs && currentPayment.proofs.length > 0 ? (
        <div className="space-y-2 border-t border-line pt-4">
          <h4 className="text-xs font-bold text-ink">{t('buyer.payments.historyHeading')}</h4>
          <ul className="space-y-2 text-xs">
            {currentPayment.proofs.map((proof, pIdx) => {
              const fileIds =
                proof.files && proof.files.length > 0
                  ? proof.files.map((f) => f.fileObjectId)
                  : proof.fileObjectId
                    ? [proof.fileObjectId]
                    : [];
              return (
                <li
                  key={proof.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-3"
                >
                  <div>
                    <div className="font-semibold text-ink">
                      {formatMoney(proof.amount, currEnum, i18n.language)} · {proof.senderBank} ·{' '}
                      <span className="font-mono">{proof.transactionRef}</span>
                    </div>
                    <div className="text-[11px] text-muted">
                      {formatDateTime(proof.transferredAt, i18n.language)}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {fileIds.map((fid, fIdx) => (
                      <Button
                        key={fid}
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleViewProofFile(fid)}
                      >
                        {t('buyer.payments.viewProofFile', { index: pIdx + 1 + fIdx })}
                      </Button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

export function OrderPaymentsTab({
  orderId,
  orderStatus,
  dealRoomId,
}: {
  orderId: string;
  orderStatus: string;
  dealRoomId: string | null;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [createError, setCreateError] = useState<ApiClientError | null>(null);

  const paymentsQuery = useQuery({
    queryKey: ['buyer', 'order', orderId, 'payments'],
    queryFn: ({ signal }) => buyerApi.listOrderPayments(orderId, signal),
  });

  // F26 DoD: realtime status update when finance admin approves/rejects!
  useRealtimeSubscription({
    dealRoomId,
    onEvent: (event) => {
      if (event === 'payment.status' || event === 'notification.new' || event === 'order.status') {
        void paymentsQuery.refetch();
        void queryClient.invalidateQueries({ queryKey: ['buyer', 'payment-detail'] });
        void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', orderId] });
      }
    },
  });

  const createPaymentMutation = useMutation({
    mutationFn: (kind: 'DEPOSIT' | 'FINAL') => buyerApi.createOrderPayment(orderId, { kind }),
    onSuccess: () => {
      setCreateError(null);
      void paymentsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setCreateError(err);
    },
  });

  const payments: PaymentRecord[] = Array.isArray(paymentsQuery.data)
    ? paymentsQuery.data
    : (paymentsQuery.data?.items ?? []);

  return (
    <div className="space-y-6">
      <Notice variant="warning" title={t('buyer.payments.heading')}>
        {t('buyer.payments.strictAccountWarning')}
      </Notice>

      {createError ? <Notice variant="danger">{createError.message}</Notice> : null}

      <div className="flex flex-wrap items-center gap-2.5">
        {orderStatus === 'DEPOSIT' || orderStatus === 'CONTRACT' ? (
          <Button
            size="sm"
            loading={createPaymentMutation.isPending}
            onClick={() => createPaymentMutation.mutate('DEPOSIT')}
          >
            {t('buyer.payments.createDepositAction')}
          </Button>
        ) : null}
        {orderStatus === 'FINAL_PAYMENT' || orderStatus === 'QC' ? (
          <Button
            size="sm"
            loading={createPaymentMutation.isPending}
            onClick={() => createPaymentMutation.mutate('FINAL')}
          >
            {t('buyer.payments.createFinalAction')}
          </Button>
        ) : null}
      </div>

      <AsyncStateView
        isLoading={paymentsQuery.isLoading}
        error={paymentsQuery.error}
        isEmpty={payments.length === 0}
        emptyTitle={t('buyer.payments.emptyPayments')}
        onRetry={() => void paymentsQuery.refetch()}
      >
        <div className="space-y-6">
          {payments.map((payment) => (
            <PaymentItemCard key={payment.id} payment={payment} orderId={orderId} />
          ))}
        </div>
      </AsyncStateView>
    </div>
  );
}
