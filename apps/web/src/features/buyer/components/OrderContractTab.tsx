import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Notice,
  Select,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { RoomContractReview } from '@/features/deal-room/RoomContractReview';
import { ApiClientError } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import { buyerApi, type ContractRecord } from '../api';

const customerInfoSchema = z.object({
  orgType: z.enum(['PERSONAL', 'BUSINESS_HOUSEHOLD', 'COMPANY']),
  legalName: z.string().trim().min(2).max(191),
  taxId: z.string().trim().optional(),
  representativeName: z.string().trim().optional(),
  address: z.string().trim().min(5).max(255),
  cccdNumber: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^[0-9]{12}$/.test(v)),
});

type CustomerInfoValues = z.infer<typeof customerInfoSchema>;

export function OrderContractTab({
  orderId,
  dealRoomId,
}: {
  orderId: string;
  dealRoomId: string | null;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [signFlowInfo, setSignFlowInfo] = useState<{
    driver: string;
    url?: string;
    instruction?: string;
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  const customerInfoQuery = useQuery({
    queryKey: ['buyer', 'order', orderId, 'customer-info'],
    queryFn: ({ signal }) => buyerApi.getOrderCustomerInfo(orderId, signal),
  });

  const terms = useQuery({
    queryKey: ['buyer', 'deal-room', dealRoomId, 'terms'],
    queryFn: () => buyerApi.getRoomTerms(dealRoomId!),
    enabled: !!dealRoomId,
  });
  const contractsListQuery = useQuery({
    queryKey: ['buyer', 'order', orderId, 'contracts'],
    queryFn: ({ signal }) =>
      buyerApi.listContracts({ ownerType: 'sourcing_order', ownerId: orderId }, signal),
  });

  const primaryContractId = contractsListQuery.data?.items?.[0]?.id;

  const contractDetailQuery = useQuery({
    queryKey: ['buyer', 'contract', primaryContractId],
    queryFn: ({ signal }) => buyerApi.getContract(primaryContractId!, signal),
    enabled: Boolean(primaryContractId),
  });

  // F25 DoD: realtime synchronization without page reload upon signing / status change!
  useRealtimeSubscription({
    dealRoomId,
    onEvent: (event) => {
      if (event === 'notification.new' || event === 'order.status') {
        void contractsListQuery.refetch();
        if (primaryContractId) void contractDetailQuery.refetch();
        void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', orderId] });
      }
    },
  });

  const form = useForm<CustomerInfoValues>({
    resolver: zodResolver(customerInfoSchema),
    defaultValues: {
      orgType: 'PERSONAL',
      legalName: '',
      taxId: '',
      representativeName: '',
      address: '',
      cccdNumber: '',
    },
  });

  useEffect(() => {
    const snap = customerInfoQuery.data?.snapshot;
    const sug = customerInfoQuery.data?.suggested;
    if (snap) {
      form.reset({
        orgType: snap.orgType,
        legalName: snap.legalName,
        taxId: snap.taxId ?? '',
        representativeName: snap.representativeName ?? '',
        address: snap.address,
        cccdNumber: '',
      });
    } else if (sug) {
      form.reset({
        orgType: sug.orgType ?? 'PERSONAL',
        legalName: sug.legalName ?? '',
        taxId: sug.taxId ?? '',
        representativeName: sug.representativeName ?? '',
        address: sug.address ?? '',
        cccdNumber: '',
      });
    }
  }, [customerInfoQuery.data, form]);

  const saveCustomerInfoMutation = useMutation({
    mutationFn: (values: CustomerInfoValues) =>
      buyerApi.upsertOrderCustomerInfo(orderId, {
        orgType: values.orgType,
        legalName: values.legalName,
        taxId: values.taxId?.trim() ? values.taxId.trim() : null,
        representativeName: values.representativeName?.trim()
          ? values.representativeName.trim()
          : null,
        address: values.address,
        cccdNumber: values.cccdNumber?.trim() ? values.cccdNumber.trim() : undefined,
      }),
    onSuccess: () => {
      setActionError(null);
      pushToast(t('buyer.contracts.customerInfoSaved'));
      void customerInfoQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const handleOpenSignFlow = async (contract: ContractRecord) => {
    setActionError(null);
    try {
      const res = await buyerApi.getContractSignUrl(contract.id);
      setSignFlowInfo(res);
      if (res.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleDownloadPdf = async (contractId: string, signed: boolean) => {
    setActionError(null);
    try {
      const res = signed
        ? await buyerApi.getContractSignedFileUrl(contractId)
        : await buyerApi.getContractDocumentUrl(contractId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleUploadSignedPdf = async (contractId: string, file: File) => {
    setActionError(null);
    setUploadProgress(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => setUploadProgress(pct));
      await buyerApi.uploadPartySignedContract(contractId, { fileId: uploaded.fileId });
      pushToast(t('buyer.contracts.signedUploadedToast'));
      void contractsListQuery.refetch();
      void contractDetailQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', orderId] });
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    } finally {
      setUploadProgress(null);
    }
  };

  const contract = contractDetailQuery.data ?? contractsListQuery.data?.items?.[0] ?? null;
  const infoLocked = Boolean(customerInfoQuery.data?.locked || contract);

  return (
    <div className="space-y-6">
      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      {/* Legal Customer Info Snapshot */}
      <Card className="space-y-4">
        <CardHeader title={t('buyer.contracts.customerInfoTitle')} />

        {infoLocked ? (
          <Notice variant="info">{t('buyer.contracts.customerInfoLocked')}</Notice>
        ) : null}

        <form
          onSubmit={(e) => void form.handleSubmit((v) => saveCustomerInfoMutation.mutate(v))(e)}
          className="space-y-4"
          noValidate
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label={t('account.orgTypeLabel')}>
              {(props) => (
                <Select
                  {...props}
                  disabled={infoLocked}
                  {...form.register('orgType')}
                  options={[
                    { value: 'PERSONAL', label: t('account.orgPersonal') },
                    { value: 'BUSINESS_HOUSEHOLD', label: t('account.orgHousehold') },
                    { value: 'COMPANY', label: t('account.orgCompany') },
                  ]}
                />
              )}
            </FormField>

            <div className="sm:col-span-2">
              <FormField
                label={t('buyer.contracts.legalNameLabel')}
                required
                error={form.formState.errors.legalName ? t('common.required') : undefined}
              >
                {(props) => (
                  <Input {...props} disabled={infoLocked} {...form.register('legalName')} />
                )}
              </FormField>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label={t('buyer.contracts.taxIdLabel')}>
              {(props) => <Input {...props} disabled={infoLocked} {...form.register('taxId')} />}
            </FormField>

            <FormField label={t('buyer.contracts.repNameLabel')}>
              {(props) => (
                <Input {...props} disabled={infoLocked} {...form.register('representativeName')} />
              )}
            </FormField>

            <FormField
              label={t('buyer.contracts.cccdLabel')}
              hint={customerInfoQuery.data?.snapshot?.cccdMasked ?? undefined}
            >
              {(props) => (
                <Input
                  {...props}
                  disabled={infoLocked}
                  {...form.register('cccdNumber')}
                  placeholder="079099001234"
                />
              )}
            </FormField>
          </div>

          <FormField
            label={t('buyer.contracts.addressLabel')}
            required
            error={form.formState.errors.address ? t('common.required') : undefined}
          >
            {(props) => <Input {...props} disabled={infoLocked} {...form.register('address')} />}
          </FormField>

          {!infoLocked ? (
            <div>
              <Button type="submit" size="sm" loading={saveCustomerInfoMutation.isPending}>
                {t('buyer.contracts.saveCustomerInfo')}
              </Button>
            </div>
          ) : null}
        </form>
      </Card>

      {dealRoomId && terms.data?.contract?.status === 'DRAFT' && (
        <Card>
          <RoomContractReview
            contract={terms.data.contract}
            roomId={dealRoomId}
            locale={i18n.language}
            refresh={() => void terms.refetch()}
          />
        </Card>
      )}
      {/* Contract Document & Signing Flow (F25) */}
      <AsyncStateView
        isLoading={contractsListQuery.isLoading || contractDetailQuery.isLoading}
        error={contractsListQuery.error ?? contractDetailQuery.error}
        onRetry={() => {
          void contractsListQuery.refetch();
          if (primaryContractId) void contractDetailQuery.refetch();
        }}
      >
        {!contract ? (
          <EmptyState title={t('buyer.contracts.emptyContracts')} />
        ) : (
          <Card className="space-y-5">
            <CardHeader
              title={contract.title ?? t('buyer.contracts.heading')}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={contract.provider === 'vcontract' ? 'blue' : 'teal'}>
                    {contract.provider === 'vcontract'
                      ? t('buyer.contracts.driverVcontractBadge')
                      : t('buyer.contracts.driverManualBadge')}
                  </Badge>
                  <StatusBadge status={contract.status} />
                </div>
              }
            />

            {contract.renderedContent ? (
              <div className="max-h-72 overflow-y-auto rounded-md border border-line bg-surface-alt/40 p-4 text-xs whitespace-pre-wrap leading-relaxed text-ink">
                {contract.renderedContent}
              </div>
            ) : null}

            {/* Parties list */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-ink">{t('buyer.contracts.partiesHeading')}</h4>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {(contract.parties ?? []).map((party) => (
                  <div
                    key={party.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-line p-3 text-xs"
                  >
                    <div>
                      <div className="font-bold text-ink">{party.displayName}</div>
                      <div className="text-[11px] text-muted">
                        #{party.signOrder} · {party.role}
                        {party.confirmedAt
                          ? ` · ${formatDateTime(party.confirmedAt, i18n.language)}`
                          : ''}
                      </div>
                    </div>
                    <StatusBadge status={party.signStatus} />
                  </div>
                ))}
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void handleDownloadPdf(contract.id, false)}
              >
                {t('buyer.contracts.downloadDraftPdf')}
              </Button>

              {contract.status === 'SIGNED' ||
              contract.hasSignedFile ||
              contract.signedFileObjectId ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleDownloadPdf(contract.id, true)}
                >
                  {t('buyer.contracts.downloadSignedPdf')}
                </Button>
              ) : null}

              {contract.status !== 'SIGNED' &&
              contract.status !== 'CANCELLED' &&
              contract.status !== 'EXPIRED' ? (
                <Button
                  size="sm"
                  iconRight="arrow"
                  onClick={() => void handleOpenSignFlow(contract)}
                >
                  {t('buyer.contracts.openSignFlow')}
                </Button>
              ) : null}
            </div>

            {signFlowInfo?.instruction ? (
              <Notice
                variant="info"
                title={
                  contract.provider === 'vcontract'
                    ? t('buyer.contracts.vcontractGuideTitle')
                    : t('buyer.contracts.manualGuideTitle')
                }
              >
                <div className="space-y-2">
                  <p>{signFlowInfo.instruction}</p>
                  {signFlowInfo.url ? (
                    <a
                      href={signFlowInfo.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block font-bold text-teal hover:underline"
                    >
                      {signFlowInfo.url} ↗
                    </a>
                  ) : null}
                </div>
              </Notice>
            ) : null}

            {/* Manual driver upload signed PDF (F25 supplement) */}
            {contract.provider === 'manual' && contract.status !== 'SIGNED' ? (
              <div className="space-y-3 rounded-lg border border-line bg-mint/30 p-4">
                <div className="text-xs font-bold text-ink">
                  {t('buyer.contracts.manualGuideTitle')}
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  {t('buyer.contracts.manualGuideBody')}
                </p>
                <FileUpload
                  label={t('buyer.contracts.uploadSignedPdfLabel')}
                  accept="application/pdf"
                  maxSizeBytes={10 * 1024 * 1024}
                  progress={uploadProgress}
                  onSelectFile={(file) => void handleUploadSignedPdf(contract.id, file)}
                />
              </div>
            ) : null}
          </Card>
        )}
      </AsyncStateView>
    </div>
  );
}
