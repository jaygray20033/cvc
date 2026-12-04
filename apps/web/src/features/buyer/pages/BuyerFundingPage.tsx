import { Currency } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import {
  AsyncStateView,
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
  NumberInput,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';

import { buyerApi, type FundingApplicationRecord } from '../api';

const fundingFormSchema = z.object({
  businessName: z.string().trim().min(1).max(191),
  businessType: z.string().trim().max(64).optional(),
  taxCode: z.string().trim().max(64).optional(),
  contactName: z.string().trim().max(191).optional(),
  contactPhone: z.string().trim().max(32).optional(),
  contactEmail: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)),
  amountRequested: z.string().min(1),
  currency: z.enum(['CNY', 'VND']),
  purpose: z.string().trim().min(5).max(1000),
  acceptDisclaimer: z.literal(true),
});

type FundingFormValues = z.infer<typeof fundingFormSchema>;

type FundingDocKind = 'BUSINESS_LICENSE' | 'FINANCIAL_STATEMENT' | 'BANK_STATEMENT' | 'OTHER';

export default function BuyerFundingPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();

  const [docKind, setDocKind] = useState<FundingDocKind>('BUSINESS_LICENSE');
  const [uploadedDocs, setUploadedDocs] = useState<
    Array<UploadedFileResult & { kind: FundingDocKind }>
  >([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [serverError, setServerError] = useState<ApiClientError | null>(null);

  const applicationsQuery = useQuery({
    queryKey: ['buyer', 'funding-applications'],
    queryFn: ({ signal }) => buyerApi.listFundingApplications({ page: 1, limit: 20 }, signal),
  });

  const form = useForm<FundingFormValues>({
    resolver: zodResolver(fundingFormSchema),
    defaultValues: {
      businessName: '',
      businessType: '',
      taxCode: '',
      contactName: '',
      contactPhone: '',
      contactEmail: '',
      amountRequested: '',
      currency: 'CNY',
      purpose: '',
      acceptDisclaimer: undefined as unknown as true,
    },
  });

  const watchedCurrency = form.watch('currency') === 'VND' ? Currency.VND : Currency.CNY;

  const handleUploadDoc = async (file: File) => {
    setServerError(null);
    setUploadProgress(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => setUploadProgress(pct));
      setUploadedDocs((prev) => [...prev, { ...uploaded, kind: docKind }]);
    } catch (err) {
      if (err instanceof ApiClientError) setServerError(err);
    } finally {
      setUploadProgress(null);
    }
  };

  const handleUploadAdditionalDoc = async (applicationId: string, file: File) => {
    setServerError(null);
    setUploadProgress(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => setUploadProgress(pct));
      await buyerApi.addFundingDocuments(applicationId, [
        { fileObjectId: uploaded.fileId, kind: 'OTHER', name: uploaded.name },
      ]);
      void applicationsQuery.refetch();
    } catch (err) {
      if (err instanceof ApiClientError) setServerError(err);
    } finally {
      setUploadProgress(null);
    }
  };

  const submitMutation = useMutation({
    mutationFn: (values: FundingFormValues) =>
      buyerApi.createFundingApplication({
        businessName: values.businessName,
        businessType: values.businessType?.trim() ? values.businessType.trim() : undefined,
        taxCode: values.taxCode?.trim() ? values.taxCode.trim() : undefined,
        contactName: values.contactName?.trim() ? values.contactName.trim() : undefined,
        contactPhone: values.contactPhone?.trim() ? values.contactPhone.trim() : undefined,
        contactEmail: values.contactEmail?.trim() ? values.contactEmail.trim() : undefined,
        amountRequested: Number(values.amountRequested),
        currency: values.currency,
        purpose: values.purpose,
        documents:
          uploadedDocs.length > 0
            ? uploadedDocs.map((d) => ({
                fileObjectId: d.fileId,
                kind: d.kind,
                name: d.name,
              }))
            : undefined,
        acceptDisclaimer: true,
      }),
    onSuccess: () => {
      setServerError(null);
      setUploadedDocs([]);
      form.reset();
      pushToast(t('buyer.funding.submittedToast'));
      void applicationsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setServerError(err);
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('buyer.funding.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('buyer.funding.subtitle')}</p>
      </div>

      {/* F29 DoD: Mandatory non-credit institution disclaimer is ALWAYS visible! */}
      <Notice variant="warning" title={t('buyer.funding.mandatoryDisclaimerTitle')}>
        {t('buyer.funding.mandatoryDisclaimerBody')}
      </Notice>

      {serverError ? <Notice variant="danger">{serverError.message}</Notice> : null}

      <Card className="space-y-4">
        <CardHeader title={t('buyer.funding.formHeading')} />

        <form
          onSubmit={(e) => void form.handleSubmit((v) => submitMutation.mutate(v))(e)}
          className="space-y-4"
          noValidate
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <FormField
                label={t('buyer.funding.businessNameLabel')}
                required
                error={form.formState.errors.businessName ? t('common.required') : undefined}
              >
                {(props) => <Input {...props} {...form.register('businessName')} />}
              </FormField>
            </div>
            <FormField label={t('buyer.funding.taxCodeLabel')}>
              {(props) => <Input {...props} {...form.register('taxCode')} />}
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label={t('buyer.funding.contactNameLabel')}>
              {(props) => <Input {...props} {...form.register('contactName')} />}
            </FormField>
            <FormField label={t('buyer.funding.contactPhoneLabel')}>
              {(props) => <Input {...props} type="tel" {...form.register('contactPhone')} />}
            </FormField>
            <FormField label={t('buyer.funding.contactEmailLabel')}>
              {(props) => <Input {...props} type="email" {...form.register('contactEmail')} />}
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label={t('buyer.funding.currencyLabel')}>
              {(props) => (
                <Select
                  {...props}
                  {...form.register('currency')}
                  options={[
                    { value: 'CNY', label: 'CNY (¥)' },
                    { value: 'VND', label: 'VND (₫)' },
                  ]}
                />
              )}
            </FormField>

            <div className="sm:col-span-2">
              <Controller
                control={form.control}
                name="amountRequested"
                render={({ field }) => (
                  <FormField
                    label={t('buyer.funding.amountLabel')}
                    required
                    error={form.formState.errors.amountRequested ? t('common.required') : undefined}
                  >
                    {(props) => (
                      <NumberInput
                        {...props}
                        currency={watchedCurrency}
                        value={field.value}
                        onChange={(val) => field.onChange(val)}
                      />
                    )}
                  </FormField>
                )}
              />
            </div>
          </div>

          <FormField
            label={t('buyer.funding.purposeLabel')}
            required
            error={form.formState.errors.purpose ? t('common.required') : undefined}
          >
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                {...form.register('purpose')}
                placeholder={t('buyer.funding.purposePlaceholder')}
              />
            )}
          </FormField>

          <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-12">
            <div className="sm:col-span-4">
              <FormField label={t('buyer.funding.docKindLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={docKind}
                    onChange={(e) => setDocKind(e.target.value as FundingDocKind)}
                    options={[
                      { value: 'BUSINESS_LICENSE', label: t('buyer.funding.docKindLicense') },
                      { value: 'FINANCIAL_STATEMENT', label: t('buyer.funding.docKindFinancial') },
                      { value: 'BANK_STATEMENT', label: t('buyer.funding.docKindBank') },
                      { value: 'OTHER', label: t('buyer.funding.docKindOther') },
                    ]}
                  />
                )}
              </FormField>
            </div>
            <div className="sm:col-span-8">
              <FileUpload
                label={t('buyer.funding.docsUploadLabel')}
                accept="image/jpeg,image/png,image/webp,application/pdf"
                progress={uploadProgress}
                onSelectFile={(file) => void handleUploadDoc(file)}
              />
              {uploadedDocs.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {uploadedDocs.map((d) => (
                    <Badge key={d.fileId} tone="teal">
                      {d.kind}: {d.name}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div>
            <Checkbox
              {...form.register('acceptDisclaimer')}
              label={t('buyer.funding.acceptDisclaimerCheckbox')}
            />
            {form.formState.errors.acceptDisclaimer ? (
              <p role="alert" className="mt-1 text-xs font-medium text-danger">
                {t('common.required')}
              </p>
            ) : null}
          </div>

          <Button type="submit" loading={submitMutation.isPending} iconRight="arrow">
            {t('buyer.funding.submitApplication')}
          </Button>
        </form>
      </Card>

      {/* Existing funding applications */}
      <Card>
        <CardHeader title={t('buyer.funding.listHeading')} />
        <AsyncStateView
          isLoading={applicationsQuery.isLoading}
          error={applicationsQuery.error}
          onRetry={() => void applicationsQuery.refetch()}
        >
          {(applicationsQuery.data?.items.length ?? 0) === 0 ? (
            <EmptyState title={t('buyer.funding.listEmpty')} />
          ) : (
            <div className="space-y-4">
              {(applicationsQuery.data?.items ?? []).map((app: FundingApplicationRecord) => {
                const curr =
                  String(app.currency).toUpperCase() === 'VND' ? Currency.VND : Currency.CNY;
                return (
                  <div
                    key={app.id}
                    className="space-y-3 rounded-lg border border-line bg-surface-alt/30 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-extrabold text-ink">
                          {app.applicationNo}
                        </span>{' '}
                        · <span className="font-bold text-ink">{app.businessName}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-teal">
                          {formatMoney(app.amountRequested, curr, i18n.language)}
                        </span>
                        <StatusBadge status={app.status} />
                        {app.decision ? <StatusBadge status={app.decision} /> : null}
                      </div>
                    </div>

                    <p className="text-muted">{app.purpose}</p>
                    <p className="text-[11px] italic text-muted">{app.disclaimer}</p>
                    <div className="text-[11px] text-muted">
                      {formatDateTime(app.createdAt, i18n.language)}
                    </div>

                    {app.status === 'NEED_MORE_DOCS' ? (
                      <div className="space-y-2 border-t border-line pt-3">
                        <Notice variant="warning">
                          {t('buyer.funding.needMoreDocsPrompt', {
                            note: app.reviewNote ?? '—',
                          })}
                        </Notice>
                        <FileUpload
                          label={t('buyer.funding.addMoreDocsAction')}
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          progress={uploadProgress}
                          onSelectFile={(file) => void handleUploadAdditionalDoc(app.id, file)}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </AsyncStateView>
      </Card>
    </div>
  );
}
