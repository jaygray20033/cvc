import { Currency, SOURCING_QUANTITY_UNITS, type SourcingReplyChannel } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import {
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardHeader,
  Checkbox,
  FileUpload,
  FormField,
  Input,
  Notice,
  NumberInput,
  Select,
  Textarea,
  useToast,
} from '@/components/ui';
import { accountApi } from '@/features/account/api';
import { useAuth } from '@/features/auth/AuthContext';
import { publicApi, type PublicCategoryItem } from '@/features/public/api';
import { readRfqPrefillExtras } from '@/features/public/rfq-prefill';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatMoney, formatNumber } from '@/lib/format';
import { formatSpec } from '@/lib/spec-unit';

import { buyerApi } from '../api';
import {
  applySpecTemplate,
  buildCategoryTrail,
  getSpecFields,
  slugKey,
  type SpecRow,
  specsFromOptions,
  suggestCategories,
} from '../rfq-form-config';

// ---------------------------------------------------------------------------
// State + validation
// ---------------------------------------------------------------------------

type TargetCurrency = 'VND' | 'CNY' | 'USD';
type EntityType = 'INDIVIDUAL' | 'BUSINESS';

interface RfqDraftState {
  productName: string;
  categoryId: string;
  categoryUnknown: boolean;
  categoryBreadcrumb: string;
  specRows: SpecRow[];
  additionalRequirements: string;
  referenceLinks: string;
  quantity: string;
  quantityUnit: string;
  quantityUndetermined: boolean;
  targetPrice: string;
  targetCurrency: TargetCurrency;
  contactFullName: string;
  entityType: EntityType;
  companyName: string;
  replyChannels: SourcingReplyChannel[];
  contactPhone: string;
  contactZalo: string;
  contactEmail: string;
}

interface StoredDraft {
  state: RfqDraftState;
  specFiles: UploadedFileResult[];
  mediaFiles: UploadedFileResult[];
}

const SPEC_DOC_ACCEPT = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/zip',
  'application/octet-stream',
].join(',');

const MEDIA_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4';

const REPLY_CHANNEL_OPTIONS: SourcingReplyChannel[] = ['PHONE', 'ZALO', 'EMAIL', 'WEB_CHAT'];

// In-memory session draft store (CLAUDE.md: never persist business data in localStorage).
let inMemoryRfqDraft: StoredDraft | null = null;

export function resetRfqDraftForTests(): void {
  inMemoryRfqDraft = null;
}

function emptyState(): RfqDraftState {
  return {
    productName: '',
    categoryId: '',
    categoryUnknown: false,
    categoryBreadcrumb: '',
    specRows: applySpecTemplate([], getSpecFields(null)),
    additionalRequirements: '',
    referenceLinks: '',
    quantity: '',
    quantityUnit: SOURCING_QUANTITY_UNITS[0],
    quantityUndetermined: false,
    targetPrice: '',
    targetCurrency: 'VND',
    contactFullName: '',
    entityType: 'INDIVIDUAL',
    companyName: '',
    replyChannels: [],
    contactPhone: '',
    contactZalo: '',
    contactEmail: '',
  };
}

function parseReferenceLinks(raw: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const line of raw.split('\n')) {
    const value = line.trim();
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') valid.push(value);
      else invalid.push(value);
    } catch {
      invalid.push(value);
    }
  }
  return { valid, invalid };
}

export default function BuyerCreateRfqPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();
  const { me } = useAuth();

  const prefillExtras = readRfqPrefillExtras(searchParams);
  const prefillTitle = searchParams.get('title') ?? searchParams.get('sku') ?? '';
  const prefillQty = Number(searchParams.get('quantity') ?? '0');
  const prefillCategoryId = searchParams.get('category')?.trim() ?? '';
  const prefillCategoryName = searchParams.get('categoryName')?.trim() ?? '';
  const referenceProductId = searchParams.get('product')?.trim() ?? '';
  const sourceStoreSlug = searchParams.get('store')?.trim() ?? '';
  const sourceStoreName = searchParams.get('storeName')?.trim() ?? sourceStoreSlug;

  const [state, setState] = useState<RfqDraftState>(() => {
    if (inMemoryRfqDraft) return inMemoryRfqDraft.state;
    const base = emptyState();
    const template = getSpecFields(null);
    return {
      ...base,
      productName: prefillTitle,
      categoryId: prefillCategoryId,
      categoryBreadcrumb: prefillCategoryName,
      quantity: prefillQty > 0 ? String(prefillQty) : '',
      additionalRequirements: prefillExtras.note,
      specRows:
        prefillExtras.options.length > 0
          ? specsFromOptions(prefillExtras.options, template)
          : applySpecTemplate([], template),
      contactEmail: me?.email ?? '',
      replyChannels: me?.email ? ['EMAIL'] : [],
    };
  });

  const [specFiles, setSpecFiles] = useState<UploadedFileResult[]>(
    () => inMemoryRfqDraft?.specFiles ?? [],
  );
  const [mediaFiles, setMediaFiles] = useState<UploadedFileResult[]>(
    () => inMemoryRfqDraft?.mediaFiles ?? [],
  );
  const [specUploadProgress, setSpecUploadProgress] = useState<number | null>(null);
  const [mediaUploadProgress, setMediaUploadProgress] = useState<number | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [hasRestoredDraft, setHasRestoredDraft] = useState(() => Boolean(inMemoryRfqDraft));
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiClientError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const prefilledContact = useRef(Boolean(inMemoryRfqDraft));

  const categoriesQuery = useQuery({
    queryKey: ['public', 'categories', 'rfq-form'],
    queryFn: ({ signal }) => publicApi.listCategories(signal),
  });

  const profileQuery = useQuery({
    queryKey: ['me', 'profile', 'rfq-prefill'],
    queryFn: ({ signal }) => accountApi.getProfile(signal),
    enabled: !prefilledContact.current,
  });

  const addressesQuery = useQuery({
    queryKey: ['me', 'addresses', 'rfq-prefill'],
    queryFn: ({ signal }) => accountApi.listAddresses(signal),
    enabled: !prefilledContact.current,
  });

  const categories = Array.isArray(categoriesQuery.data) ? categoriesQuery.data : [];

  // Section 4 prefill: name/company/phone from the signed-in account.
  useEffect(() => {
    if (prefilledContact.current) return;
    if (!profileQuery.isSuccess && !addressesQuery.isSuccess) return;
    prefilledContact.current = true;
    const profile = profileQuery.data;
    const addresses = Array.isArray(addressesQuery.data) ? addressesQuery.data : [];
    const defaultAddress = addresses.find((addr) => addr.isDefault) ?? addresses[0];
    setState((prev) => {
      const isBusiness =
        profile?.orgType === 'COMPANY' || profile?.orgType === 'BUSINESS_HOUSEHOLD';
      const phone = defaultAddress?.phone ?? prev.contactPhone;
      const channels = [...prev.replyChannels];
      if (phone && !channels.includes('PHONE') && channels.length === 0) channels.push('PHONE');
      return {
        ...prev,
        contactFullName:
          prev.contactFullName ||
          profile?.representativeName ||
          profile?.displayName ||
          defaultAddress?.receiverName ||
          '',
        entityType: isBusiness ? 'BUSINESS' : prev.entityType,
        companyName: isBusiness
          ? prev.companyName || (profile?.displayName ?? '')
          : prev.companyName,
        contactPhone: phone,
        replyChannels: channels,
      };
    });
  }, [profileQuery.isSuccess, profileQuery.data, addressesQuery.isSuccess, addressesQuery.data]);

  // Apply the spec template for the prefilled/current category once loaded.
  const appliedCategoryRef = useRef('');
  useEffect(() => {
    if (!state.categoryId || categories.length === 0) return;
    const key = `${state.categoryId}:${categories.length}`;
    if (appliedCategoryRef.current === key) return;
    const category = categories.find((item) => item.id === state.categoryId);
    if (!category) return;
    appliedCategoryRef.current = key;
    setState((prev) => ({
      ...prev,
      categoryBreadcrumb:
        prev.categoryBreadcrumb ||
        buildCategoryTrail(category, prev.productName, categories).join(' › '),
      specRows: applySpecTemplate(prev.specRows, getSpecFields(category)),
    }));
  }, [state.categoryId, categories]);

  const suggestions = useMemo(
    () => suggestCategories(state.productName, categories, 5),
    [state.productName, categories],
  );

  const selectedCategory: PublicCategoryItem | null =
    categories.find((item) => item.id === state.categoryId) ?? null;

  const patch = (next: Partial<RfqDraftState>) => setState((prev) => ({ ...prev, ...next }));

  const clearError = (key: string) =>
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });

  const selectCategory = (category: PublicCategoryItem) => {
    clearError('category');
    const trail = buildCategoryTrail(category, state.productName, categories);
    setState((prev) => ({
      ...prev,
      categoryId: category.id,
      categoryUnknown: false,
      categoryBreadcrumb: trail.join(' › '),
      specRows: applySpecTemplate(prev.specRows, getSpecFields(category)),
    }));
  };

  const chooseUnknownCategory = () => {
    clearError('category');
    setState((prev) => ({
      ...prev,
      categoryId: '',
      categoryUnknown: true,
      categoryBreadcrumb: '',
      specRows: applySpecTemplate(prev.specRows, getSpecFields(null)),
    }));
  };

  const clearCategory = () => {
    setState((prev) => ({
      ...prev,
      categoryId: '',
      categoryUnknown: false,
      categoryBreadcrumb: '',
    }));
  };

  const toggleChannel = (channel: SourcingReplyChannel) => {
    clearError(`channel_${channel}`);
    setState((prev) => ({
      ...prev,
      replyChannels: prev.replyChannels.includes(channel)
        ? prev.replyChannels.filter((item) => item !== channel)
        : [...prev.replyChannels, channel],
    }));
  };

  const updateSpecRow = (index: number, next: Partial<SpecRow>) => {
    setState((prev) => ({
      ...prev,
      specRows: prev.specRows.map((row, i) => (i === index ? { ...row, ...next } : row)),
    }));
  };

  const addSpecRow = () => {
    setState((prev) => ({
      ...prev,
      specRows: [
        ...prev.specRows,
        { key: `custom_${Date.now()}`, label: '', value: '', custom: true },
      ],
    }));
  };

  const removeSpecRow = (index: number) => {
    setState((prev) => ({
      ...prev,
      specRows: prev.specRows.filter((_, i) => i !== index),
    }));
  };

  const uploadFile = async (
    file: File,
    target: 'spec' | 'media',
    setProgress: (pct: number | null) => void,
  ) => {
    setServerError(null);
    setProgress(5);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => setProgress(pct));
      if (target === 'spec') {
        setSpecFiles((prev) => (prev.length >= 10 ? prev : [...prev, uploaded]));
      } else {
        setMediaFiles((prev) => (prev.length >= 20 ? prev : [...prev, uploaded]));
      }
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
      setProgress(null);
    }
  };

  const handleSaveDraft = () => {
    inMemoryRfqDraft = { state, specFiles, mediaFiles };
    setHasRestoredDraft(true);
    pushToast(t('buyer.rfq.draftSavedToast'));
  };

  const handleClearDraft = () => {
    inMemoryRfqDraft = null;
    setHasRestoredDraft(false);
    setSpecFiles([]);
    setMediaFiles([]);
    setErrors({});
    setState(() => {
      const base = emptyState();
      return { ...base, contactEmail: me?.email ?? '', replyChannels: me?.email ? ['EMAIL'] : [] };
    });
  };

  const validate = (): Record<string, string> => {
    const next: Record<string, string> = {};
    if (state.specRows.some((r) => r.custom && Boolean(r.label.trim()) !== Boolean(r.value.trim())))
      next.specRows = t('reviewFiles.incomplete');
    if (state.productName.trim().length < 2)
      next.productName = t('buyer.rfq.form4.errors.productName');
    if (!state.categoryId && !state.categoryUnknown) {
      next.category = t('buyer.rfq.form4.errors.category');
    }
    if (!state.quantityUndetermined) {
      const qty = Number(state.quantity);
      if (!state.quantity.trim() || !Number.isInteger(qty) || qty < 1) {
        next.quantity = t('buyer.rfq.form4.errors.quantity');
      }
    }
    if (state.targetPrice.trim()) {
      const price = Number(state.targetPrice);
      const validDecimal = /^\d+(\.\d{1,2})?$/.test(state.targetPrice.trim());
      const validInteger = /^\d+$/.test(state.targetPrice.trim());
      const allowed = state.targetCurrency === 'VND' ? validInteger : validDecimal;
      if (!Number.isFinite(price) || price < 0 || !allowed) {
        next.targetPrice = t('buyer.rfq.form4.errors.targetPrice');
      }
    }
    const links = parseReferenceLinks(state.referenceLinks);
    if (links.invalid.length > 0) next.referenceLinks = t('buyer.rfq.form4.errors.referenceLinks');
    if (!state.contactFullName.trim()) {
      next.contactFullName = t('buyer.rfq.form4.errors.contactFullName');
    }
    if (state.entityType === 'BUSINESS' && !state.companyName.trim()) {
      next.companyName = t('buyer.rfq.form4.errors.companyName');
    }
    if (state.replyChannels.length === 0) {
      next.replyChannels = t('buyer.rfq.form4.errors.replyChannels');
    }
    if (state.replyChannels.includes('PHONE') && state.contactPhone.trim().length < 6) {
      next.contactPhone = t('buyer.rfq.form4.errors.contactPhone');
    }
    if (state.replyChannels.includes('ZALO') && state.contactZalo.trim().length < 6) {
      next.contactZalo = t('buyer.rfq.form4.errors.contactZalo');
    }
    if (
      state.replyChannels.includes('EMAIL') &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.contactEmail.trim())
    ) {
      next.contactEmail = t('buyer.rfq.form4.errors.contactEmail');
    }
    return next;
  };

  const submit = async () => {
    setServerError(null);
    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      pushToast(t('buyer.rfq.form4.fixErrorsToast'));
      return;
    }

    const structuredSpecs = state.specRows
      .map((row) => ({
        key: (row.key || slugKey(row.label)).slice(0, 100),
        label: row.label.trim().slice(0, 200),
        value: row.value.trim().slice(0, 1000),
        ...(row.unit?.trim() ? { unit: row.unit.trim().slice(0, 50) } : {}),
      }))
      .filter((row) => row.label && row.value);

    const links = parseReferenceLinks(state.referenceLinks).valid.slice(0, 10);
    const quantity = state.quantityUndetermined ? undefined : Number(state.quantity);
    const targetPrice = state.targetPrice.trim() ? Number(state.targetPrice) : undefined;

    setSubmitting(true);
    try {
      const created = await buyerApi.createRfq({
        title: state.productName.trim(),
        productName: state.productName.trim(),
        content: state.additionalRequirements.trim() || undefined,
        quantity,
        quantityUndetermined: state.quantityUndetermined || undefined,
        quantityUnit: state.quantityUnit,
        categoryId: state.categoryId || undefined,
        categoryUnknownByCustomer: state.categoryUnknown || undefined,
        categoryBreadcrumbSnapshot: state.categoryBreadcrumb || undefined,
        referenceProductId: referenceProductId || undefined,
        sourceStoreSlug: sourceStoreSlug || undefined,
        targetPrice,
        targetUnitPrice: targetPrice,
        currency: state.targetCurrency === 'CNY' ? 'CNY' : 'VND',
        targetCurrency: state.targetCurrency,
        specFilesProvided: specFiles.length > 0 || undefined,
        specFileObjectIds: specFiles.length > 0 ? specFiles.map((f) => f.fileId) : undefined,
        structuredSpecs: structuredSpecs.length > 0 ? structuredSpecs : undefined,
        additionalRequirements: state.additionalRequirements.trim() || undefined,
        mediaFileIds: mediaFiles.length > 0 ? mediaFiles.map((f) => f.fileId) : undefined,
        referenceLinks: links.length > 0 ? links : undefined,
        contactFullName: state.contactFullName.trim(),
        customerEntityType: state.entityType,
        companyName: state.entityType === 'BUSINESS' ? state.companyName.trim() : undefined,
        preferredReplyChannels: state.replyChannels,
        contactPhone:
          state.replyChannels.includes('PHONE') || state.contactPhone.trim()
            ? state.contactPhone.trim()
            : undefined,
        contactZalo:
          state.replyChannels.includes('ZALO') || state.contactZalo.trim()
            ? state.contactZalo.trim()
            : undefined,
        contactEmail:
          state.replyChannels.includes('EMAIL') || state.contactEmail.trim()
            ? state.contactEmail.trim()
            : undefined,
        contactName: state.contactFullName.trim(),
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
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  const channelLabels: Record<SourcingReplyChannel, string> = {
    PHONE: t('buyer.rfq.form4.channelPhone'),
    ZALO: t('buyer.rfq.form4.channelZalo'),
    EMAIL: t('buyer.rfq.form4.channelEmail'),
    WEB_CHAT: t('buyer.rfq.form4.channelWebChat'),
  };

  const filledSpecs = state.specRows.filter((row) => row.label.trim() && row.value.trim());
  const parsedLinks = parseReferenceLinks(state.referenceLinks).valid;

  const currencyDisplay = (value: string) => {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return value;
    if (state.targetCurrency === 'USD') {
      return `${formatNumber(amount, i18n.language)} USD`;
    }
    return formatMoney(
      value,
      state.targetCurrency === 'CNY' ? Currency.CNY : Currency.VND,
      i18n.language,
    );
  };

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
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={handleSaveDraft}>
            {t('buyer.rfq.saveDraft')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setPreviewMode((prev) => !prev)}
          >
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
            <Button type="button" variant="ghost" size="sm" onClick={handleClearDraft}>
              {t('buyer.rfq.clearDraft')}
            </Button>
          </div>
        </Notice>
      ) : null}

      {serverError ? <Notice variant="danger">{serverError.message}</Notice> : null}

      {previewMode ? (
        <Card className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <h2 className="text-lg font-extrabold text-ink">{state.productName || '—'}</h2>
            <Badge tone="teal">
              {state.quantityUndetermined
                ? t('buyer.rfq.form4.quantityUndeterminedLabel')
                : `${state.quantity || '—'} ${state.quantityUnit}`}
            </Badge>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-ink">{t('buyer.rfq.form4.section1Title')}</h3>
            <p className="text-xs text-muted">
              {t('buyer.rfq.form4.selectedCategoryLabel')}:{' '}
              {state.categoryBreadcrumb ||
                (state.categoryUnknown
                  ? t('buyer.rfq.form4.categoryUnknownShort')
                  : t('buyer.rfq.form4.noCategory'))}
            </p>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-ink">{t('buyer.rfq.form4.section2Title')}</h3>
            {filledSpecs.length > 0 ? (
              <dl className="grid grid-cols-1 gap-2 rounded-md bg-surface-alt p-3 text-xs sm:grid-cols-2">
                {filledSpecs.map((row) => (
                  <div key={`${row.key}-${row.label}`}>
                    <dt className="font-semibold text-muted">{row.label}</dt>
                    <dd className="text-ink">{formatSpec(row.value, row.unit)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-xs text-muted">{t('buyer.rfq.form4.previewNoSpecs')}</p>
            )}
            <p className="text-xs text-muted">
              {t('buyer.rfq.form4.specFilesAttached', { n: specFiles.length })} ·{' '}
              {t('buyer.rfq.form4.mediaFilesAttached', { n: mediaFiles.length })}
            </p>
            {state.additionalRequirements ? (
              <div className="rounded-md bg-surface-alt p-3 text-xs whitespace-pre-wrap text-ink">
                {state.additionalRequirements}
              </div>
            ) : null}
            {parsedLinks.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-xs text-teal">
                {parsedLinks.map((link) => (
                  <li key={link} className="break-all">
                    {link}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-ink">{t('buyer.rfq.form4.section3Title')}</h3>
            <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-muted">{t('buyer.rfq.quantityLabel')}</dt>
                <dd className="text-ink">
                  {state.quantityUndetermined
                    ? t('buyer.rfq.form4.quantityUndeterminedLabel')
                    : `${state.quantity} ${state.quantityUnit}`}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-muted">{t('buyer.rfq.targetPriceLabel')}</dt>
                <dd className="text-ink">
                  {state.targetPrice ? currencyDisplay(state.targetPrice) : '—'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-ink">{t('buyer.rfq.form4.section4Title')}</h3>
            <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-muted">
                  {t('buyer.rfq.form4.contactFullNameLabel')}
                </dt>
                <dd className="text-ink">{state.contactFullName || '—'}</dd>
              </div>
              <div>
                <dt className="font-semibold text-muted">{t('buyer.rfq.form4.entityTypeLabel')}</dt>
                <dd className="text-ink">
                  {state.entityType === 'BUSINESS'
                    ? `${t('buyer.rfq.form4.entityBusiness')} · ${state.companyName}`
                    : t('buyer.rfq.form4.entityIndividual')}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold text-muted">
                  {t('buyer.rfq.form4.replyChannelsLabel')}
                </dt>
                <dd className="text-ink">
                  {state.replyChannels.map((channel) => channelLabels[channel]).join(', ') || '—'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
            <Button type="button" variant="secondary" onClick={() => setPreviewMode(false)}>
              {t('buyer.rfq.editToggle')}
            </Button>
            <Button
              type="button"
              onClick={() => void submit()}
              loading={submitting}
              iconRight="arrow"
            >
              {t('buyer.rfq.submitRfq')}
            </Button>
          </div>
        </Card>
      ) : (
        <form onSubmit={onSubmit} className="space-y-6" noValidate>
          {/* ------------------------------ Phần 1 ------------------------------ */}
          <Card className="space-y-5">
            <CardHeader
              title={t('buyer.rfq.form4.section1Title')}
              subtitle={t('buyer.rfq.form4.section1Hint')}
            />

            <FormField
              label={t('buyer.rfq.productNameLabel')}
              required
              error={errors.productName}
              hint={t('buyer.rfq.form4.productNameHint')}
            >
              {(props) => (
                <Input
                  {...props}
                  value={state.productName}
                  onChange={(e) => {
                    clearError('productName');
                    patch({ productName: e.target.value });
                  }}
                  placeholder={t('buyer.rfq.productNamePlaceholder')}
                />
              )}
            </FormField>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-ink">
                  {t('buyer.rfq.form4.suggestionsLabel')}
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllCategories((prev) => !prev)}
                >
                  {showAllCategories
                    ? t('buyer.rfq.form4.hideAllCategories')
                    : t('buyer.rfq.form4.showAllCategories')}
                </Button>
              </div>

              {suggestions.length > 0 ? (
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label={t('buyer.rfq.form4.suggestionsLabel')}
                >
                  {suggestions.map(({ category, trail }) => (
                    <button
                      key={category.id}
                      type="button"
                      aria-pressed={state.categoryId === category.id}
                      onClick={() => selectCategory(category)}
                      className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                        state.categoryId === category.id
                          ? 'border-teal bg-mint text-teal'
                          : 'border-line bg-surface text-ink hover:border-teal'
                      }`}
                    >
                      <span className="font-semibold">{trail.join(' › ')}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted">
                  {state.productName.trim()
                    ? t('buyer.rfq.form4.suggestionsEmpty')
                    : t('buyer.rfq.form4.suggestionsHint')}
                </p>
              )}

              {selectedCategory ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-mint/60 px-3 py-2 text-xs text-ink">
                  <span className="font-semibold">
                    {t('buyer.rfq.form4.selectedCategoryLabel')}:
                  </span>
                  <span>{state.categoryBreadcrumb || selectedCategory.name}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={clearCategory}>
                    {t('buyer.rfq.form4.clearCategory')}
                  </Button>
                </div>
              ) : null}

              {state.categoryUnknown ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning-bg px-3 py-2 text-xs text-warning">
                  <span className="font-semibold">
                    {t('buyer.rfq.form4.categoryUnknownSelected')}
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={clearCategory}>
                    {t('buyer.rfq.form4.clearCategory')}
                  </Button>
                </div>
              ) : null}

              {errors.category ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {errors.category}
                </p>
              ) : null}

              {showAllCategories ? (
                <div className="max-h-72 overflow-y-auto rounded-md border border-line p-3">
                  <p className="mb-2 text-[11px] font-semibold text-muted">
                    {t('buyer.rfq.form4.allCategoriesHeading', { n: categories.length })}
                  </p>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {categories.map((category) => (
                      <button
                        key={category.id}
                        type="button"
                        aria-pressed={state.categoryId === category.id}
                        onClick={() => selectCategory(category)}
                        className={`rounded-sm px-2.5 py-2 text-left text-xs transition ${
                          state.categoryId === category.id
                            ? 'bg-mint font-semibold text-teal'
                            : 'text-ink hover:bg-surface-alt'
                        }`}
                      >
                        {buildCategoryTrail(category, '', categories).join(' › ')}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <button
                type="button"
                aria-pressed={state.categoryUnknown}
                onClick={chooseUnknownCategory}
                className={`w-full rounded-md border border-dashed px-3 py-2.5 text-left text-xs font-semibold transition ${
                  state.categoryUnknown
                    ? 'border-warning-border bg-warning-bg text-warning'
                    : 'border-line text-ink hover:border-teal hover:text-teal'
                }`}
              >
                {t('buyer.rfq.form4.categoryUnknownOption')}
              </button>
            </div>
          </Card>

          {/* ------------------------------ Phần 2 ------------------------------ */}
          <Card className="space-y-5">
            <CardHeader
              title={t('buyer.rfq.form4.section2Title')}
              subtitle={t('buyer.rfq.form4.section2Hint')}
            />

            <div className="space-y-2">
              <p className="text-xs font-semibold text-ink">{t('buyer.rfq.form4.specDocLabel')}</p>
              <Notice variant="info">{t('buyer.rfq.form4.specDocReassurance')}</Notice>
              <FileUpload
                label={t('buyer.rfq.form4.specDocUploadLabel')}
                accept={SPEC_DOC_ACCEPT}
                maxSizeBytes={20 * 1024 * 1024}
                progress={specUploadProgress}
                onSelectFile={(file) => void uploadFile(file, 'spec', setSpecUploadProgress)}
              />
              {specFiles.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {specFiles.map((file) => (
                    <li key={file.fileId}>
                      <Badge tone="teal" className="gap-2">
                        <span className="max-w-[220px] truncate">{file.name}</span>
                        <button
                          type="button"
                          aria-label={t('buyer.rfq.form4.removeFile', { name: file.name })}
                          className="text-teal hover:text-danger"
                          onClick={() =>
                            setSpecFiles((prev) =>
                              prev.filter((item) => item.fileId !== file.fileId),
                            )
                          }
                        >
                          ×
                        </button>
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-ink">
                  {t('buyer.rfq.form4.specFieldsLabel')}
                </h3>
                <span className="text-[11px] text-muted">
                  {t('buyer.rfq.form4.specFieldsHint')}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {errors.specRows && (
                  <p role="alert" className="text-danger">
                    {errors.specRows}
                  </p>
                )}
                {state.specRows.map((row, index) =>
                  row.custom ? (
                    <div
                      key={`${row.key}-${index}`}
                      className="space-y-2 rounded-md border border-dashed border-line p-3"
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Input
                          aria-label={t('buyer.rfq.form4.specLabelPlaceholder')}
                          value={row.label}
                          onChange={(e) =>
                            updateSpecRow(index, {
                              label: e.target.value,
                              key: row.key.startsWith('custom_')
                                ? row.key
                                : slugKey(e.target.value),
                            })
                          }
                          placeholder={t('buyer.rfq.form4.specLabelPlaceholder')}
                        />
                        <Input
                          aria-label={t('buyer.rfq.form4.specValuePlaceholder')}
                          value={row.value}
                          onChange={(e) => updateSpecRow(index, { value: e.target.value })}
                          placeholder={t('buyer.rfq.form4.specValuePlaceholder')}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeSpecRow(index)}
                      >
                        {t('buyer.rfq.form4.removeSpecRow')}
                      </Button>
                    </div>
                  ) : (
                    <FormField
                      key={`${row.key}-${index}`}
                      label={row.unit ? `${row.label} (${row.unit})` : row.label}
                    >
                      {(props) => (
                        <Input
                          {...props}
                          value={row.value}
                          onChange={(e) => updateSpecRow(index, { value: e.target.value })}
                          placeholder={t('buyer.rfq.form4.specValuePlaceholder')}
                        />
                      )}
                    </FormField>
                  ),
                )}
              </div>
              <Button type="button" variant="secondary" size="sm" icon="plus" onClick={addSpecRow}>
                {t('buyer.rfq.form4.addSpecRow')}
              </Button>
            </div>

            <FormField label={t('buyer.rfq.form4.additionalRequirementsLabel')}>
              {(props) => (
                <Textarea
                  {...props}
                  value={state.additionalRequirements}
                  onChange={(e) => patch({ additionalRequirements: e.target.value })}
                  rows={3}
                  placeholder={t('buyer.rfq.form4.additionalRequirementsPlaceholder')}
                />
              )}
            </FormField>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-ink">{t('buyer.rfq.form4.mediaLabel')}</p>
              <p className="text-[11px] text-muted">{t('buyer.rfq.form4.mediaHint')}</p>
              <FileUpload
                label={t('buyer.rfq.form4.mediaUploadLabel')}
                accept={MEDIA_ACCEPT}
                maxSizeBytes={50 * 1024 * 1024}
                progress={mediaUploadProgress}
                onSelectFile={(file) => void uploadFile(file, 'media', setMediaUploadProgress)}
              />
              {mediaFiles.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {mediaFiles.map((file) => (
                    <li key={file.fileId}>
                      <Badge tone="blue" className="gap-2">
                        <span className="max-w-[220px] truncate">{file.name}</span>
                        <button
                          type="button"
                          aria-label={t('buyer.rfq.form4.removeFile', { name: file.name })}
                          className="text-info hover:text-danger"
                          onClick={() =>
                            setMediaFiles((prev) =>
                              prev.filter((item) => item.fileId !== file.fileId),
                            )
                          }
                        >
                          ×
                        </button>
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <FormField
              label={t('buyer.rfq.form4.referenceLinksLabel')}
              hint={t('buyer.rfq.form4.referenceLinksHint')}
              error={errors.referenceLinks}
            >
              {(props) => (
                <Textarea
                  {...props}
                  value={state.referenceLinks}
                  onChange={(e) => {
                    clearError('referenceLinks');
                    patch({ referenceLinks: e.target.value });
                  }}
                  rows={2}
                  placeholder={t('buyer.rfq.form4.referenceLinksPlaceholder')}
                />
              )}
            </FormField>
          </Card>

          {/* ------------------------------ Phần 3 ------------------------------ */}
          <Card className="space-y-5">
            <CardHeader
              title={t('buyer.rfq.form4.section3Title')}
              subtitle={t('buyer.rfq.form4.section3Hint')}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField
                label={t('buyer.rfq.quantityLabel')}
                required={!state.quantityUndetermined}
                error={errors.quantity}
                hint={
                  state.quantityUndetermined
                    ? t('buyer.rfq.form4.quantityUndeterminedHint')
                    : undefined
                }
              >
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={1}
                    max={1_000_000}
                    inputMode="numeric"
                    disabled={state.quantityUndetermined}
                    value={state.quantity}
                    onChange={(e) => {
                      clearError('quantity');
                      patch({ quantity: e.target.value });
                    }}
                  />
                )}
              </FormField>

              <FormField label={t('buyer.rfq.form4.quantityUnitLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={state.quantityUnit}
                    onChange={(e) => patch({ quantityUnit: e.target.value })}
                    options={SOURCING_QUANTITY_UNITS.map((unit) => ({ value: unit, label: unit }))}
                  />
                )}
              </FormField>

              <div className="flex items-start pt-5 sm:pt-7">
                <Checkbox
                  label={t('buyer.rfq.form4.quantityUndeterminedLabel')}
                  checked={state.quantityUndetermined}
                  onChange={(e) => {
                    clearError('quantity');
                    patch(
                      e.target.checked
                        ? { quantityUndetermined: true, quantity: '' }
                        : { quantityUndetermined: false },
                    );
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <FormField
                  label={t('buyer.rfq.targetPriceLabel')}
                  error={errors.targetPrice}
                  hint={t('buyer.rfq.form4.targetPriceHint')}
                >
                  {(props) =>
                    state.targetCurrency === 'USD' ? (
                      <div className="relative flex items-center">
                        <Input
                          {...props}
                          type="text"
                          inputMode="decimal"
                          className="pr-14 font-mono"
                          value={state.targetPrice}
                          onChange={(e) => {
                            clearError('targetPrice');
                            patch({
                              targetPrice: e.target.value.replace(/[^0-9.]/g, ''),
                            });
                          }}
                          placeholder="0.00"
                        />
                        <span className="pointer-events-none absolute right-3 text-xs font-bold text-muted">
                          USD
                        </span>
                      </div>
                    ) : (
                      <NumberInput
                        {...props}
                        currency={state.targetCurrency === 'CNY' ? Currency.CNY : Currency.VND}
                        value={state.targetPrice}
                        onChange={(value) => {
                          clearError('targetPrice');
                          patch({ targetPrice: value });
                        }}
                      />
                    )
                  }
                </FormField>
              </div>
              <FormField label={t('buyer.rfq.form4.targetCurrencyLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={state.targetCurrency}
                    onChange={(e) => {
                      clearError('targetPrice');
                      patch({
                        targetCurrency: e.target.value as TargetCurrency,
                        targetPrice: '',
                      });
                    }}
                    options={[
                      { value: 'VND', label: 'VND (₫)' },
                      { value: 'CNY', label: 'CNY (NDT)' },
                      { value: 'USD', label: 'USD ($)' },
                    ]}
                  />
                )}
              </FormField>
            </div>
          </Card>

          {/* ------------------------------ Phần 4 ------------------------------ */}
          <Card className="space-y-5">
            <CardHeader
              title={t('buyer.rfq.form4.section4Title')}
              subtitle={t('buyer.rfq.form4.section4Hint')}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                label={t('buyer.rfq.form4.contactFullNameLabel')}
                required
                error={errors.contactFullName}
              >
                {(props) => (
                  <Input
                    {...props}
                    value={state.contactFullName}
                    onChange={(e) => {
                      clearError('contactFullName');
                      patch({ contactFullName: e.target.value });
                    }}
                    placeholder={t('buyer.rfq.form4.contactFullNamePlaceholder')}
                  />
                )}
              </FormField>

              <FormField label={t('buyer.rfq.form4.entityTypeLabel')} required>
                {(props) => (
                  <Select
                    {...props}
                    value={state.entityType}
                    onChange={(e) => {
                      clearError('companyName');
                      patch({ entityType: e.target.value as EntityType });
                    }}
                    options={[
                      { value: 'INDIVIDUAL', label: t('buyer.rfq.form4.entityIndividual') },
                      { value: 'BUSINESS', label: t('buyer.rfq.form4.entityBusiness') },
                    ]}
                  />
                )}
              </FormField>
            </div>

            {state.entityType === 'BUSINESS' ? (
              <FormField
                label={t('buyer.rfq.form4.companyNameLabel')}
                required
                error={errors.companyName}
              >
                {(props) => (
                  <Input
                    {...props}
                    value={state.companyName}
                    onChange={(e) => {
                      clearError('companyName');
                      patch({ companyName: e.target.value });
                    }}
                    placeholder={t('buyer.rfq.form4.companyNamePlaceholder')}
                  />
                )}
              </FormField>
            ) : null}

            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold text-ink">
                {t('buyer.rfq.form4.replyChannelsLabel')}
                <span className="ml-1 text-danger">*</span>
              </legend>
              <p className="text-[11px] text-muted">{t('buyer.rfq.form4.replyChannelsHint')}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {REPLY_CHANNEL_OPTIONS.map((channel) => (
                  <label
                    key={channel}
                    className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-xs transition ${
                      state.replyChannels.includes(channel)
                        ? 'border-teal bg-mint text-teal'
                        : 'border-line text-ink'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#0a7a70]"
                      checked={state.replyChannels.includes(channel)}
                      onChange={() => toggleChannel(channel)}
                    />
                    <span>{channelLabels[channel]}</span>
                  </label>
                ))}
              </div>
              {errors.replyChannels ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {errors.replyChannels}
                </p>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {state.replyChannels.includes('PHONE') ? (
                  <FormField
                    label={t('buyer.rfq.form4.contactPhoneLabel')}
                    required
                    error={errors.contactPhone}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        type="tel"
                        value={state.contactPhone}
                        onChange={(e) => {
                          clearError('contactPhone');
                          patch({ contactPhone: e.target.value });
                        }}
                        placeholder={t('buyer.rfq.form4.contactPhonePlaceholder')}
                      />
                    )}
                  </FormField>
                ) : null}

                {state.replyChannels.includes('ZALO') ? (
                  <FormField
                    label={t('buyer.rfq.form4.contactZaloLabel')}
                    required
                    error={errors.contactZalo}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        type="tel"
                        value={state.contactZalo}
                        onChange={(e) => {
                          clearError('contactZalo');
                          patch({ contactZalo: e.target.value });
                        }}
                        placeholder={t('buyer.rfq.form4.contactZaloPlaceholder')}
                      />
                    )}
                  </FormField>
                ) : null}

                {state.replyChannels.includes('EMAIL') ? (
                  <FormField
                    label={t('buyer.rfq.form4.contactEmailLabel')}
                    required
                    error={errors.contactEmail}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        type="email"
                        value={state.contactEmail}
                        onChange={(e) => {
                          clearError('contactEmail');
                          patch({ contactEmail: e.target.value });
                        }}
                        placeholder={t('buyer.rfq.form4.contactEmailPlaceholder')}
                      />
                    )}
                  </FormField>
                ) : null}
              </div>

              {state.replyChannels.includes('WEB_CHAT') ? (
                <Notice variant="info">{t('buyer.rfq.form4.webChatNote')}</Notice>
              ) : null}
            </fieldset>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <Link to="/app/buyer/rfqs">
              <Button type="button" variant="secondary">
                {t('common.cancel')}
              </Button>
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" onClick={handleSaveDraft}>
                {t('buyer.rfq.saveDraft')}
              </Button>
              <Button type="submit" loading={submitting} iconRight="arrow">
                {t('buyer.rfq.submitRfq')}
              </Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
