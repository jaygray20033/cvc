import { Currency } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';

import {
  AsyncStateView,
  Breadcrumb,
  Button,
  Card,
  CardHeader,
  FileUpload,
  FormField,
  Input,
  Notice,
  NumberInput,
  StatusBadge,
  Stepper,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';
import { renderQrSvg } from '@/lib/qr-svg';
import { useRealtimeSubscription } from '@/lib/realtime';

import { participantApi, type PreparedContractDetail } from '../api';

function getLocalDatetimeDefault(): string {
  const shifted = new Date(Date.now() - 60_000 + 7 * 3600_000);
  return shifted.toISOString().slice(0, 16);
}

const PAID_SLOT_STATUSES = new Set(['PAID', 'ACTIVE', 'CONFIRMED', 'COMPLETED']);

export default function ParticipantSlotDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [actionError, setActionError] = useState<ApiClientError | null>(null);
  const [preparedContract, setPreparedContract] = useState<PreparedContractDetail | null>(null);
  const [contractUploadPct, setContractUploadPct] = useState<number | null>(null);

  // Proof upload state
  const [uploadedProofFile, setUploadedProofFile] = useState<UploadedFileResult | null>(null);
  const [proofUploadPct, setProofUploadPct] = useState<number | null>(null);
  const [declaredAmount, setDeclaredAmount] = useState('');
  const [transferredAt, setTransferredAt] = useState(getLocalDatetimeDefault);
  const [senderBank, setSenderBank] = useState('');
  const [txRef, setTxRef] = useState('');

  const slotQuery = useQuery({
    queryKey: ['participant', 'slot', id],
    queryFn: ({ signal }) => participantApi.getParticipation(id, signal),
    enabled: Boolean(id),
  });

  const slot = slotQuery.data;

  const contractPreviewQuery = useQuery({
    queryKey: ['participant', 'slot', id, 'contract-preview'],
    queryFn: ({ signal }) => participantApi.getParticipationContractPreview(id, signal),
    enabled: Boolean(id && slot?.status === 'PENDING_SIGN'),
  });

  const activePayment = slot?.payments?.[0] ?? null;

  const qrQuery = useQuery({
    queryKey: ['participant', 'payment-qr', activePayment?.id],
    queryFn: ({ signal }) => participantApi.getPaymentQr(activePayment!.id, signal),
    enabled: Boolean(activePayment?.id && !activePayment?.vietQr?.payload),
  });

  useEffect(() => {
    if (activePayment && !declaredAmount) {
      setDeclaredAmount(String(Math.round(Number(activePayment.amount))));
    }
  }, [activePayment, declaredAmount]);

  // Realtime sync on payment approval / contract confirmation
  useRealtimeSubscription({
    onEvent: (event) => {
      if (event === 'payment.status' || event === 'notification.new') {
        void slotQuery.refetch();
      }
    },
  });

  const prepareContractMutation = useMutation({
    mutationFn: () => participantApi.prepareParticipationContract(id),
    onSuccess: (res) => {
      setActionError(null);
      setPreparedContract(res);
      void slotQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const quickSignMutation = useMutation({
    mutationFn: () => participantApi.signParticipationSimulated(id, 'MANUAL'),
    onSuccess: () => {
      setActionError(null);
      void slotQuery.refetch();
    },
    onError: async (err) => {
      if (err instanceof ApiClientError && err.code === 'SIMULATED_SIGN_DISABLED') {
        // Production/manual mode: transparently prepare formal ContractProvider workflow
        prepareContractMutation.mutate();
        return;
      }
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const requestPaymentMutation = useMutation({
    mutationFn: () => participantApi.requestParticipationPayment(id),
    onSuccess: () => {
      setActionError(null);
      void slotQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const submitProofMutation = useMutation({
    mutationFn: () => {
      if (!uploadedProofFile) {
        throw new Error('Missing proof file');
      }
      return participantApi.submitParticipationProof(id, {
        fileObjectId: uploadedProofFile.fileId,
        amount: Number(declaredAmount),
        transferredAt: new Date(transferredAt).toISOString(),
        senderBank: senderBank.trim(),
        transactionRef: txRef.trim(),
      });
    },
    onSuccess: () => {
      setActionError(null);
      setUploadedProofFile(null);
      void slotQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const cancelSlotMutation = useMutation({
    mutationFn: () => participantApi.cancelParticipation(id),
    onSuccess: () => {
      pushToast(t('participant.join.cancelledToast'));
      void slotQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      pushToast(t('common.copied'));
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleSelectProofFile = async (file: File) => {
    setActionError(null);
    setProofUploadPct(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'payment_proof', (pct) =>
        setProofUploadPct(pct),
      );
      setUploadedProofFile(uploaded);
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    } finally {
      setProofUploadPct(null);
    }
  };

  const handleUploadSignedPdf = async (contractId: string, file: File) => {
    setActionError(null);
    setContractUploadPct(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) =>
        setContractUploadPct(pct),
      );
      const updated = await participantApi.uploadSignedContractPdf(contractId, uploaded.fileId);
      setPreparedContract(updated);
      void slotQuery.refetch();
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    } finally {
      setContractUploadPct(null);
    }
  };

  const handleOpenVcontract = async (contractId: string) => {
    setActionError(null);
    try {
      const res = await participantApi.getContractSignUrl(contractId);
      if (res.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleDownloadDraftPdf = async (contractId: string) => {
    setActionError(null);
    try {
      const res = await participantApi.getContractDocumentUrl(contractId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const isActivated = Boolean(slot && PAID_SLOT_STATUSES.has(slot.status));
  const stepIndex = !slot
    ? 0
    : slot.status === 'PENDING_SIGN'
      ? 1
      : slot.status === 'PENDING_PAYMENT'
        ? 2
        : isActivated
          ? 3
          : 0;

  const flowSteps = [
    { key: 'reserve', label: t('participant.join.step1QuoteJoin'), state: 'done' as const },
    {
      key: 'sign',
      label: t('participant.join.step2Sign'),
      state:
        stepIndex > 1
          ? ('done' as const)
          : stepIndex === 1
            ? ('current' as const)
            : ('pending' as const),
    },
    {
      key: 'pay',
      label: t('participant.join.step3PayProof'),
      state:
        stepIndex > 2
          ? ('done' as const)
          : stepIndex === 2
            ? ('current' as const)
            : ('pending' as const),
    },
    {
      key: 'active',
      label: t('participant.join.step4Active'),
      state: stepIndex >= 3 ? ('current' as const) : ('pending' as const),
    },
  ];

  const qrPayload =
    activePayment?.vietQr?.payload ??
    qrQuery.data?.vietQr?.payload ??
    qrQuery.data?.payload ??
    null;

  const qrSvgDataUri = qrPayload
    ? `data:image/svg+xml;utf8,${encodeURIComponent(renderQrSvg(qrPayload))}`
    : null;

  const activeContractId = preparedContract?.id ?? slot?.contract?.id ?? null;

  return (
    <div className="space-y-6">
      <Breadcrumb
        items={[
          { label: t('participant.campaigns.title'), to: '/app/participant/campaigns' },
          {
            label: slot?.campaign?.name ?? slot?.campaignName ?? id,
            to: slot?.campaignId
              ? `/app/participant/campaigns/${encodeURIComponent(slot.campaignId)}`
              : undefined,
          },
          { label: t('participant.join.slotFlowTitle') },
        ]}
      />

      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      <AsyncStateView
        isLoading={slotQuery.isLoading}
        error={slotQuery.error}
        onRetry={() => void slotQuery.refetch()}
      >
        {slot ? (
          <div className="space-y-6">
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 max-w-full">
                  <h1 className="text-xl font-extrabold text-ink [overflow-wrap:anywhere]">
                    {slot.campaign?.name ?? slot.campaignName ?? slot.id}
                  </h1>
                  <p className="mt-1 text-xs text-muted">
                    {t('participant.join.wholeUnitsLabel')}:{' '}
                    <strong className="font-mono text-ink">{slot.unitsBought}</strong> ·{' '}
                    {t('participant.join.payableLabel')}:{' '}
                    <strong className="font-mono text-teal">
                      {formatMoney(String(slot.amountPayable), Currency.VND, i18n.language)}
                    </strong>
                  </p>
                </div>
                <StatusBadge status={slot.status} />
              </div>

              <Stepper steps={flowSteps} ariaLabel={t('participant.join.slotFlowTitle')} />
            </Card>

            {/* STEP 2: Sign Agreement */}
            {slot.status === 'PENDING_SIGN' ? (
              <Card className="space-y-4">
                <CardHeader title={t('participant.join.agreementHeading')} />

                {contractPreviewQuery.data?.content ? (
                  <div className="max-h-72 overflow-y-auto rounded-md border border-line bg-surface-alt/40 p-4 text-xs whitespace-pre-wrap leading-relaxed text-ink">
                    {contractPreviewQuery.data.content}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    loading={quickSignMutation.isPending || prepareContractMutation.isPending}
                    onClick={() => quickSignMutation.mutate()}
                  >
                    {t('participant.join.signQuickAction')}
                  </Button>

                  <Button
                    variant="secondary"
                    loading={prepareContractMutation.isPending}
                    onClick={() => prepareContractMutation.mutate()}
                  >
                    {t('participant.join.prepareManualContractAction')}
                  </Button>

                  <Button
                    variant="ghost"
                    loading={cancelSlotMutation.isPending}
                    onClick={() => cancelSlotMutation.mutate()}
                  >
                    {t('participant.join.cancelSlotAction')}
                  </Button>
                </div>

                {activeContractId ? (
                  <div className="space-y-3 rounded-lg border border-line bg-mint/25 p-4 text-xs">
                    <div className="flex flex-wrap gap-2.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="download"
                        onClick={() => void handleDownloadDraftPdf(activeContractId)}
                      >
                        {t('participant.join.downloadContractPdf')}
                      </Button>

                      {preparedContract?.provider === 'vcontract' ? (
                        <Button
                          size="sm"
                          iconRight="arrow"
                          onClick={() => void handleOpenVcontract(activeContractId)}
                        >
                          {t('participant.join.openVcontractLink')}
                        </Button>
                      ) : null}
                    </div>

                    {(!preparedContract || preparedContract.provider === 'manual') && (
                      <FileUpload
                        label={t('participant.join.uploadSignedPdfLabel')}
                        accept="application/pdf"
                        maxSizeBytes={10 * 1024 * 1024}
                        progress={contractUploadPct}
                        onSelectFile={(file) => void handleUploadSignedPdf(activeContractId, file)}
                      />
                    )}
                  </div>
                ) : null}
              </Card>
            ) : null}

            {/* STEP 3: VietQR Transfer & Proof Upload */}
            {slot.status === 'PENDING_PAYMENT' ? (
              <Card className="space-y-5">
                <CardHeader title={t('participant.join.step3PayProof')} />

                <Notice variant="warning">{t('participant.join.accountSafetyBanner')}</Notice>

                {!activePayment ? (
                  <div>
                    <Button
                      loading={requestPaymentMutation.isPending}
                      onClick={() => requestPaymentMutation.mutate()}
                    >
                      {t('participant.join.createPaymentAction')}
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
                      <div className="space-y-3 md:col-span-7">
                        {activePayment.receivingAccount ? (
                          <dl className="space-y-2.5 rounded-lg border border-line bg-surface-alt/50 p-4 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-muted">{t('participant.join.bankLabel')}</dt>
                              <dd className="font-bold text-ink">
                                {activePayment.receivingAccount.bankName}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-muted">{t('participant.join.accountNoLabel')}</dt>
                              <dd className="flex items-center gap-2 font-mono font-bold text-ink">
                                <span>{activePayment.receivingAccount.accountNo}</span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    void handleCopy(activePayment.receivingAccount!.accountNo)
                                  }
                                >
                                  {t('common.copy')}
                                </Button>
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-muted">{t('participant.join.holderLabel')}</dt>
                              <dd className="font-bold text-ink">
                                {activePayment.receivingAccount.holderName}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
                              <dt className="font-semibold text-ink">
                                {t('participant.join.transferMemoLabel')}
                              </dt>
                              <dd className="flex items-center gap-2 font-mono font-extrabold text-teal">
                                <span>{activePayment.referenceCode}</span>
                                {activePayment.referenceCode ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void handleCopy(activePayment.referenceCode!)}
                                  >
                                    {t('common.copy')}
                                  </Button>
                                ) : null}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <dt className="font-semibold text-ink">
                                {t('participant.join.amountToTransferLabel')}
                              </dt>
                              <dd className="font-mono text-sm font-extrabold text-ink">
                                {formatMoney(
                                  String(activePayment.amount),
                                  Currency.VND,
                                  i18n.language,
                                )}
                              </dd>
                            </div>
                            {activePayment.dueAt ? (
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-muted">{t('participant.join.dueAtLabel')}</dt>
                                <dd className="font-semibold text-ink">
                                  {formatDateTime(activePayment.dueAt, i18n.language)}
                                </dd>
                              </div>
                            ) : null}
                          </dl>
                        ) : null}
                      </div>

                      <div className="flex flex-col items-center justify-center rounded-lg border border-line bg-white p-4 md:col-span-5">
                        {qrSvgDataUri ? (
                          <img
                            src={qrSvgDataUri}
                            alt={`VietQR ${activePayment.referenceCode ?? activePayment.paymentNo}`}
                            className="h-52 w-52 object-contain"
                          />
                        ) : null}
                      </div>
                    </div>

                    {activePayment.status === 'PROOF_SUBMITTED' ? (
                      <Notice variant="info">{t('participant.join.awaitingAdminNotice')}</Notice>
                    ) : (
                      <div className="space-y-4 border-t border-line pt-4">
                        <h3 className="text-sm font-bold text-ink">
                          {t('participant.join.uploadProofHeading')}
                        </h3>

                        <FileUpload
                          label={t('participant.join.proofImageLabel')}
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          capture="environment"
                          maxSizeBytes={10 * 1024 * 1024}
                          progress={proofUploadPct}
                          onSelectFile={(file) => void handleSelectProofFile(file)}
                        />

                        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                          <FormField label={t('participant.join.declaredAmountLabel')} required>
                            {(props) => (
                              <NumberInput
                                {...props}
                                currency={Currency.VND}
                                value={declaredAmount}
                                onChange={setDeclaredAmount}
                              />
                            )}
                          </FormField>

                          <FormField label={t('participant.join.transferredAtLabel')} required>
                            {(props) => (
                              <Input
                                {...props}
                                type="datetime-local"
                                value={transferredAt}
                                onChange={(e) => setTransferredAt(e.target.value)}
                              />
                            )}
                          </FormField>

                          <FormField label={t('participant.join.senderBankLabel')} required>
                            {(props) => (
                              <Input
                                {...props}
                                value={senderBank}
                                onChange={(e) => setSenderBank(e.target.value)}
                              />
                            )}
                          </FormField>

                          <FormField label={t('participant.join.txRefLabel')} required>
                            {(props) => (
                              <Input
                                {...props}
                                value={txRef}
                                onChange={(e) => setTxRef(e.target.value)}
                              />
                            )}
                          </FormField>
                        </div>

                        <Button
                          loading={submitProofMutation.isPending}
                          disabled={
                            !uploadedProofFile ||
                            !declaredAmount ||
                            senderBank.trim().length < 2 ||
                            txRef.trim().length < 3 ||
                            submitProofMutation.isPending
                          }
                          onClick={() => submitProofMutation.mutate()}
                        >
                          {t('participant.join.submitProofAction')}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            ) : null}

            {/* STEP 4: Activated */}
            {isActivated ? (
              <Card className="space-y-4">
                <Notice variant="info">{t('participant.join.activeSuccessBanner')}</Notice>
                <div className="flex flex-wrap gap-3">
                  <Button
                    iconRight="arrow"
                    onClick={() =>
                      navigate(
                        `/app/participant/overview?participationId=${encodeURIComponent(id)}`,
                      )
                    }
                  >
                    {t('participant.container.title')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      navigate(`/app/participant/goods?participationId=${encodeURIComponent(id)}`)
                    }
                  >
                    {t('participant.container.goToHandover')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      navigate(`/app/participant/returns?participationId=${encodeURIComponent(id)}`)
                    }
                  >
                    {t('participant.container.goToReturns')}
                  </Button>
                </div>
              </Card>
            ) : null}
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
