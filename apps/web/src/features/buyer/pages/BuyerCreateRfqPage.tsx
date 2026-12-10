import { Currency } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import {
  Badge,
  Breadcrumb,
  Button,
  Card,
  DatePicker,
  FileUpload,
  FormField,
  Input,
  Notice,
  NumberInput,
  Select,
  Textarea,
  useToast,
} from '@/components/ui';
import { publicApi } from '@/features/public/api';
import { readRfqPrefillExtras } from '@/features/public/rfq-prefill';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatMoney } from '@/lib/format';

import { buyerApi } from '../api';

const rfqFormSchema = z.object({
  title: z.string().trim().min(2).max(200),
  categoryId: z.string().optional(),
  description: z.string().trim().max(1200).optional(),
  specs: z.string().trim().max(800).optional(),
  quantity: z.coerce.number().int().positive().max(1_000_000),
  currency: z.enum(['VND', 'CNY']),
  targetPrice: z.string().optional(),
  market: z.string().trim().max(100).optional(),
  expiresAt: z.string().optional(),
});

type RfqFormValues = z.infer<typeof rfqFormSchema>;

// In-memory session draft store (CLAUDE.md: never persist business data in localStorage).
let inMemoryRfqDraft: (RfqFormValues & { files: UploadedFileResult[] }) | null = null;

export function resetRfqDraftForTests(): void {
  inMemoryRfqDraft = null;
}

export default function BuyerCreateRfqPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();

  const prefillTitle = searchParams.get('title') ?? searchParams.get('sku') ?? '';
  const prefillQty = Number(searchParams.get('quantity') ?? '0');
  // H1.4 — note + selected configuration carried over from the product page.
  const prefillExtras = readRfqPrefillExtras(searchParams);
  const sourceStoreSlug = searchParams.get('store')?.trim() ?? '';
  const sourceStoreName = searchParams.get('storeName')?.trim() ?? sourceStoreSlug;

  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileResult[]>(
    () => inMemoryRfqDraft?.files ?? [],
  );
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [hasRestoredDraft, setHasRestoredDraft] = useState(() => Boolean(inMemoryRfqDraft));
  const [serverError, setServerError] = useState<ApiClientError | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['public', 'categories', 'rfq-form'],
    queryFn: ({ signal }) => publicApi.listCategories(signal),
  });

  const form = useForm<RfqFormValues>({
    resolver: zodResolver(rfqFormSchema),
    defaultValues: inMemoryRfqDraft ?? {
      title: prefillTitle,
      categoryId: '',
      description: prefillExtras.note,
      specs: prefillExtras.options.join('\n'),
      quantity: prefillQty > 0 ? prefillQty : 500,
      currency: 'VND',
      targetPrice: '',
      market: '',
      expiresAt: '',
    },
  });

  const handleUploadPhoto = async (file: File) => {
    if (uploadedFiles.length >= 10) return;
    setServerError(null);
    setUploadProgress(5);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => setUploadProgress(pct));
      setUploadedFiles((prev) => [...prev, uploaded]);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'UPLOAD_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    } finally {
      setUploadProgress(null);
    }
  };

  const handleSaveDraft = () => {
    const vals = form.getValues();
    inMemoryRfqDraft = { ...vals, files: uploadedFiles };
    setHasRestoredDraft(true);
    pushToast(t('buyer.rfq.draftSavedToast'));
  };

  const handleClearDraft = () => {
    inMemoryRfqDraft = null;
    setHasRestoredDraft(false);
    setUploadedFiles([]);
    form.reset({
      title: '',
      categoryId: '',
      description: '',
      specs: '',
      quantity: 500,
      currency: 'VND',
      targetPrice: '',
      market: '',
      expiresAt: '',
    });
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    const mergedContent = [values.description?.trim(), values.specs?.trim()]
      .filter(Boolean)
      .join('\n\n---\n')
      .slice(0, 2000);

    const parsedTarget =
      values.targetPrice && Number(values.targetPrice) > 0 ? Number(values.targetPrice) : undefined;

    const parsedExpires = values.expiresAt
      ? new Date(`${values.expiresAt}T23:59:59+07:00`).toISOString()
      : undefined;

    try {
      const created = await buyerApi.createRfq({
        title: values.title,
        content: mergedContent || undefined,
        quantity: values.quantity,
        categoryId: values.categoryId?.trim() ? values.categoryId.trim() : undefined,
        market: values.market?.trim() ? values.market.trim() : undefined,
        currency: values.currency,
        targetPrice: parsedTarget,
        expiresAt: parsedExpires,
        sourceStoreSlug: sourceStoreSlug || undefined,
        fileObjectIds: uploadedFiles.length > 0 ? uploadedFiles.map((f) => f.fileId) : undefined,
      });
      inMemoryRfqDraft = null;
      pushToast(t('buyer.rfq.submitSuccessToast'));
      navigate(`/app/buyer/rfqs/${encodeURIComponent(created.id)}`);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'RFQ_CREATE_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    }
  });

  const watched = form.watch();
  const activeCurrency = watched.currency === 'CNY' ? Currency.CNY : Currency.VND;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Breadcrumb
        items={[
          { label: t('nav.dashboard'), to: '/app/buyer/overview' },
          { label: t('nav.rfqs'), to: '/app/buyer/rfqs' },
          { label: t('buyer.rfq.formTitle') },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('buyer.rfq.formTitle')}</h1>
          <p className="mt-1 text-xs text-muted">{t('buyer.rfq.formSubtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={handleSaveDraft}>
            {t('buyer.rfq.saveDraft')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setPreviewMode((p) => !p)}>
            {previewMode ? t('buyer.rfq.editToggle') : t('buyer.rfq.previewToggle')}
          </Button>
        </div>
      </div>

      {sourceStoreSlug ? (
        <Notice variant="info">
          {t('publicStores.targetedRfqBanner', { name: sourceStoreName })}
        </Notice>
      ) : null}

      {hasRestoredDraft ? (
        <Notice variant="info">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('buyer.rfq.draftLoadedBanner')}</span>
            <Button variant="ghost" size="sm" onClick={handleClearDraft}>
              {t('buyer.rfq.clearDraft')}
            </Button>
          </div>
        </Notice>
      ) : null}

      {serverError ? <Notice variant="danger">{serverError.message}</Notice> : null}

      {previewMode ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <h2 className="text-lg font-extrabold text-ink">{watched.title || '—'}</h2>
            <Badge tone="teal">
              {watched.quantity} · {watched.currency}
            </Badge>
          </div>
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-muted">{t('buyer.rfq.targetPriceLabel')}</dt>
              <dd className="mt-0.5 text-ink">
                {watched.targetPrice
                  ? formatMoney(watched.targetPrice, activeCurrency, i18n.language)
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-muted">{t('buyer.rfq.marketLabel')}</dt>
              <dd className="mt-0.5 text-ink">{watched.market || '—'}</dd>
            </div>
            <div>
              <dt className="font-semibold text-muted">{t('buyer.rfq.expiresAtLabel')}</dt>
              <dd className="mt-0.5 text-ink">{watched.expiresAt || '—'}</dd>
            </div>
            <div>
              <dt className="font-semibold text-muted">{t('buyer.rfq.photosLabel')}</dt>
              <dd className="mt-0.5 text-ink">
                {t('buyer.rfq.uploadedFilesCount', { count: uploadedFiles.length })}
              </dd>
            </div>
          </dl>
          {watched.description ? (
            <div className="rounded-md bg-surface-alt p-3 text-xs whitespace-pre-wrap text-ink">
              {watched.description}
            </div>
          ) : null}
          {watched.specs ? (
            <div className="rounded-md bg-surface-alt p-3 text-xs whitespace-pre-wrap text-ink">
              {watched.specs}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setPreviewMode(false)}>
              {t('buyer.rfq.editToggle')}
            </Button>
            <Button
              onClick={() => void onSubmit()}
              loading={form.formState.isSubmitting}
              iconRight="arrow"
            >
              {t('buyer.rfq.submitRfq')}
            </Button>
          </div>
        </Card>
      ) : (
        <Card>
          <form onSubmit={(e) => void onSubmit(e)} className="space-y-4" noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="sm:col-span-8">
                <FormField
                  label={t('buyer.rfq.productNameLabel')}
                  required
                  error={form.formState.errors.title ? t('common.required') : undefined}
                >
                  {(props) => (
                    <Input
                      {...props}
                      {...form.register('title')}
                      placeholder={t('buyer.rfq.productNamePlaceholder')}
                    />
                  )}
                </FormField>
              </div>
              <div className="sm:col-span-4">
                <FormField label={t('buyer.rfq.categoryLabel')}>
                  {(props) => (
                    <Select
                      {...props}
                      {...form.register('categoryId')}
                      options={[
                        { value: '', label: t('buyer.rfq.categoryNone') },
                        ...(categoriesQuery.data ?? []).map((cat) => ({
                          value: cat.id,
                          label: cat.name,
                        })),
                      ]}
                    />
                  )}
                </FormField>
              </div>
            </div>

            <FormField label={t('buyer.rfq.descriptionLabel')}>
              {(props) => (
                <Textarea
                  {...props}
                  {...form.register('description')}
                  rows={3}
                  placeholder={t('buyer.rfq.descriptionPlaceholder')}
                />
              )}
            </FormField>

            <FormField label={t('buyer.rfq.specsLabel')}>
              {(props) => (
                <Textarea
                  {...props}
                  {...form.register('specs')}
                  rows={3}
                  placeholder={t('buyer.rfq.specsPlaceholder')}
                />
              )}
            </FormField>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField
                label={t('buyer.rfq.quantityLabel')}
                required
                error={form.formState.errors.quantity ? t('common.required') : undefined}
              >
                {(props) => (
                  <Input
                    {...props}
                    {...form.register('quantity')}
                    type="number"
                    min={1}
                    max={1000000}
                  />
                )}
              </FormField>

              <FormField label={t('buyer.rfq.currencyLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    {...form.register('currency')}
                    options={[
                      { value: 'VND', label: 'VND (₫)' },
                      { value: 'CNY', label: 'CNY (¥)' },
                    ]}
                  />
                )}
              </FormField>

              <Controller
                control={form.control}
                name="targetPrice"
                render={({ field }) => (
                  <FormField label={t('buyer.rfq.targetPriceLabel')}>
                    {(props) => (
                      <NumberInput
                        {...props}
                        currency={activeCurrency}
                        value={field.value ?? ''}
                        onChange={(val) => field.onChange(val)}
                      />
                    )}
                  </FormField>
                )}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField label={t('buyer.rfq.marketLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    {...form.register('market')}
                    placeholder={t('buyer.rfq.marketPlaceholder')}
                  />
                )}
              </FormField>

              <FormField label={t('buyer.rfq.expiresAtLabel')}>
                {(props) => <DatePicker {...props} {...form.register('expiresAt')} />}
              </FormField>
            </div>

            <div className="space-y-2">
              <FileUpload
                label={t('buyer.rfq.photosLabel')}
                accept="image/jpeg,image/png,image/webp,application/pdf"
                progress={uploadProgress}
                onSelectFile={(file) => void handleUploadPhoto(file)}
              />
              {uploadedFiles.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {uploadedFiles.map((f) => (
                    <Badge key={f.fileId} tone="teal">
                      {f.name}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <Link to="/app/buyer/rfqs">
                <Button type="button" variant="secondary">
                  {t('common.cancel')}
                </Button>
              </Link>
              <Button type="submit" loading={form.formState.isSubmitting} iconRight="arrow">
                {t('buyer.rfq.submitRfq')}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
