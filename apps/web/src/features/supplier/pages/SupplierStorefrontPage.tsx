import { normalizeCompanyProfileGroups } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  FileUpload,
  FormField,
  Input,
  Metric,
  Notice,
  Select,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { resolvePublicMediaUrl } from '@/features/public/api';
import { ApiClientError } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';

import { supplierApi, type SupplierStoreMediaItem } from '../api';
import { CompanyProfileEditor, CompanyProfilePreview } from '../components/CompanyProfileEditor';

// Client-side mirror of G3/G10 anti-circumvention detector
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/;
const URL_RE = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|cn|vn|net|org|io|co|me)\b)/i;
const HANDLE_RE = /\b(?:zalo|wechat|weixin|whatsapp|telegram|viber|line\s*id|qq)\b/i;

function hasDirectContactInfo(...texts: Array<string | null | undefined>): boolean {
  for (const val of texts) {
    if (!val) continue;
    if (EMAIL_RE.test(val) || PHONE_RE.test(val) || URL_RE.test(val) || HANDLE_RE.test(val)) {
      return true;
    }
  }
  return false;
}

export default function SupplierStorefrontPage() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'edit' | 'profile' | 'preview' | 'guidelines'>('edit');
  const [pageError, setPageError] = useState<string | null>(null);

  // Storefront draft fields
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [province, setProvince] = useState('');
  const [country, setCountry] = useState('CN');
  const [establishedYearRaw, setEstablishedYearRaw] = useState('');
  const [factoryScale, setFactoryScale] = useState('');
  const [moqSummary, setMoqSummary] = useState('');
  const [leadTimeSummary, setLeadTimeSummary] = useState('');
  const [logoFileId, setLogoFileId] = useState<string | null>(null);
  const [bannerFileId, setBannerFileId] = useState<string | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [termsChecked, setTermsChecked] = useState(false);

  // Media adder state
  const [mediaType, setMediaType] = useState<'GALLERY' | 'CERTIFICATE' | 'VIDEO'>('GALLERY');
  const [videoUrl, setVideoUrl] = useState('');
  const [mediaCaption, setMediaCaption] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const storeQuery = useQuery({
    queryKey: ['supplier', 'storefront'],
    queryFn: ({ signal }) => supplierApi.getStorefront(signal),
  });

  const store = storeQuery.data;

  useEffect(() => {
    if (store) {
      setName(store.name ?? '');
      setTagline(store.tagline ?? '');
      setDescription(store.description ?? '');
      setProvince(store.province ?? '');
      setCountry(store.country || 'CN');
      setEstablishedYearRaw(store.establishedYear ? String(store.establishedYear) : '');
      setFactoryScale(store.factoryScale ?? '');
      setMoqSummary(store.moqSummary ?? '');
      setLeadTimeSummary(store.leadTimeSummary ?? '');
      setLogoFileId(store.logoFileId);
      setBannerFileId(store.bannerFileId);
      setSelectedProductIds(store.products.filter((p) => p.storeVisible).map((p) => p.id));
      setTermsChecked(Boolean(store.termsAcceptedAt || store.submittedAt));
    }
  }, [store]);

  const contactViolationDetected = hasDirectContactInfo(
    name,
    tagline,
    description,
    factoryScale,
    moqSummary,
    leadTimeSummary,
    mediaCaption,
  );

  const saveDraftPayload = () => ({
    name: name.trim(),
    tagline: tagline.trim() || null,
    description: description.trim() || null,
    province: province.trim() || null,
    country: country.trim().toUpperCase() || 'CN',
    establishedYear: establishedYearRaw.trim() ? Number(establishedYearRaw) : null,
    factoryScale: factoryScale.trim() || null,
    moqSummary: moqSummary.trim() || null,
    leadTimeSummary: leadTimeSummary.trim() || null,
    logoFileId,
    bannerFileId,
    displayedProductIds: selectedProductIds,
    acceptTerms: termsChecked || undefined,
  });

  const saveMutation = useMutation({
    mutationFn: () => supplierApi.updateStorefront(saveDraftPayload()),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('supplier.storefront.savedDraftToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'storefront'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const submitReviewMutation = useMutation({
    mutationFn: async () => {
      await supplierApi.updateStorefront(saveDraftPayload());
      return supplierApi.submitStorefront(termsChecked);
    },
    onSuccess: () => {
      setPageError(null);
      pushToast(t('supplier.storefront.submittedToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'storefront'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleUploadBrandAsset = async (kind: 'logo' | 'banner', files: File[]) => {
    const file = files[0];
    if (!file) return;
    setUploadPct(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'store_image', (pct) => setUploadPct(pct));
      if (kind === 'logo') setLogoFileId(uploaded.fileId);
      else setBannerFileId(uploaded.fileId);
      setUploadPct(null);
    } catch (err) {
      setUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleUploadMediaFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setUploadPct(10);
    try {
      const purpose = mediaType === 'CERTIFICATE' ? 'store_doc' : 'store_image';
      const uploaded = await uploadPlatformFile(file, purpose, (pct) => setUploadPct(pct));
      await supplierApi.addStoreMedia({
        type: mediaType === 'CERTIFICATE' ? 'CERTIFICATE' : 'GALLERY',
        fileObjectId: uploaded.fileId,
        caption: mediaCaption.trim() || undefined,
      });
      setMediaCaption('');
      setUploadPct(null);
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'storefront'] });
    } catch (err) {
      setUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleAddVideoMedia = async () => {
    if (!videoUrl.trim()) return;
    try {
      await supplierApi.addStoreMedia({
        type: 'VIDEO',
        videoUrl: videoUrl.trim(),
        caption: mediaCaption.trim() || undefined,
      });
      setVideoUrl('');
      setMediaCaption('');
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'storefront'] });
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleMoveMedia = async (index: number, direction: -1 | 1) => {
    if (!store) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= store.media.length) return;
    const reordered = [...store.media];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    try {
      await supplierApi.reorderStoreMedia(
        reordered.map((item) => ({ id: item.id, caption: item.caption ?? undefined })),
      );
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'storefront'] });
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleDeleteMedia = async (mediaId: string) => {
    try {
      await supplierApi.removeStoreMedia(mediaId);
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'storefront'] });
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleSaveForm = (e: FormEvent) => {
    e.preventDefault();
    if (contactViolationDetected || saveMutation.isPending) return;
    saveMutation.mutate();
  };

  const toggleDisplayedProduct = (productId: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId],
    );
  };

  const statusTone =
    store?.status === 'APPROVED'
      ? 'teal'
      : store?.status === 'PENDING_REVIEW'
        ? 'blue'
        : store?.status === 'REJECTED'
          ? 'red'
          : 'gray';
  const statusText =
    store?.status === 'APPROVED'
      ? t('supplier.storefront.statusApproved')
      : store?.status === 'PENDING_REVIEW'
        ? t('supplier.storefront.statusPending')
        : store?.status === 'REJECTED'
          ? t('supplier.storefront.statusRejected')
          : t('supplier.storefront.statusDraft');

  const editPanel = store ? (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader title={t('supplier.storefront.tabEdit')} />
        <form onSubmit={handleSaveForm} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label={t('supplier.storefront.nameLabel')} required fullWidth>
              {(props) => (
                <Input {...props} value={name} onChange={(e) => setName(e.target.value)} />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.taglineLabel')} fullWidth>
              {(props) => (
                <Input {...props} value={tagline} onChange={(e) => setTagline(e.target.value)} />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.descriptionLabel')} required fullWidth>
              {(props) => (
                <Textarea
                  {...props}
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.provinceLabel')}>
              {(props) => (
                <Input {...props} value={province} onChange={(e) => setProvince(e.target.value)} />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.countryLabel')}>
              {(props) => (
                <Input
                  {...props}
                  maxLength={2}
                  value={country}
                  onChange={(e) => setCountry(e.target.value.toUpperCase())}
                />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.establishedYearLabel')}>
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={1900}
                  max={2100}
                  value={establishedYearRaw}
                  onChange={(e) => setEstablishedYearRaw(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.factoryScaleLabel')}>
              {(props) => (
                <Input
                  {...props}
                  value={factoryScale}
                  onChange={(e) => setFactoryScale(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.moqSummaryLabel')}>
              {(props) => (
                <Input
                  {...props}
                  value={moqSummary}
                  onChange={(e) => setMoqSummary(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.leadTimeSummaryLabel')}>
              {(props) => (
                <Input
                  {...props}
                  value={leadTimeSummary}
                  onChange={(e) => setLeadTimeSummary(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.logoUploadLabel')}>
              {() => (
                <FileUpload
                  label={t('supplier.storefront.logoUploadLabel')}
                  accept="image/jpeg,image/png,image/webp"
                  progress={uploadPct}
                  onSelectFile={(file) => void handleUploadBrandAsset('logo', [file])}
                />
              )}
            </FormField>

            <FormField label={t('supplier.storefront.bannerUploadLabel')}>
              {() => (
                <FileUpload
                  label={t('supplier.storefront.bannerUploadLabel')}
                  accept="image/jpeg,image/png,image/webp"
                  progress={uploadPct}
                  onSelectFile={(file) => void handleUploadBrandAsset('banner', [file])}
                />
              )}
            </FormField>
          </div>

          {store.products.length > 0 ? (
            <div className="space-y-2 rounded-md border border-line p-4">
              <h3 className="text-xs font-extrabold text-ink">
                {t('supplier.storefront.displayedProductsHeading')}
              </h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {store.products.map((prod) => (
                  <Checkbox
                    key={prod.id}
                    label={`${prod.sku} · ${prod.name}`}
                    checked={selectedProductIds.includes(prod.id)}
                    onChange={() => toggleDisplayedProduct(prod.id)}
                  />
                ))}
              </div>
            </div>
          ) : null}

          <div className="rounded-md border border-line bg-surface-alt/50 p-3">
            <Checkbox
              checked={termsChecked}
              onChange={(e) => setTermsChecked(e.target.checked)}
              label={t('publicStores.storeTermsConsentLabel')}
            />
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            <Button
              type="submit"
              variant="secondary"
              disabled={contactViolationDetected || saveMutation.isPending}
              loading={saveMutation.isPending}
            >
              {t('supplier.storefront.saveDraftAction')}
            </Button>

            <Button
              type="button"
              disabled={
                contactViolationDetected ||
                !termsChecked ||
                name.trim().length < 2 ||
                description.trim().length < 20 ||
                submitReviewMutation.isPending
              }
              loading={submitReviewMutation.isPending}
              onClick={() => submitReviewMutation.mutate()}
            >
              {store.status === 'REJECTED'
                ? t('supplier.storefront.resubmitReviewAction')
                : t('supplier.storefront.submitReviewAction')}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-4">
        <CardHeader title={t('supplier.storefront.mediaHeading')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t('common.status')}>
            {(props) => (
              <Select
                {...props}
                value={mediaType}
                onChange={(e) =>
                  setMediaType(e.target.value as 'GALLERY' | 'CERTIFICATE' | 'VIDEO')
                }
                options={[
                  { value: 'GALLERY', label: t('supplier.storefront.mediaTypeGallery') },
                  { value: 'CERTIFICATE', label: t('supplier.storefront.mediaTypeCert') },
                  { value: 'VIDEO', label: t('supplier.storefront.mediaTypeVideo') },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('supplier.storefront.captionLabel')}>
            {(props) => (
              <Input
                {...props}
                value={mediaCaption}
                onChange={(e) => setMediaCaption(e.target.value)}
              />
            )}
          </FormField>
        </div>

        {mediaType === 'VIDEO' ? (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1">
              <FormField label={t('supplier.storefront.videoUrlLabel')} required>
                {(props) => (
                  <Input
                    {...props}
                    type="url"
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                  />
                )}
              </FormField>
            </div>
            <Button
              type="button"
              disabled={contactViolationDetected || !videoUrl.trim()}
              onClick={() => void handleAddVideoMedia()}
            >
              {t('supplier.storefront.addMediaAction')}
            </Button>
          </div>
        ) : (
          <FileUpload
            label={
              mediaType === 'CERTIFICATE'
                ? t('supplier.storefront.mediaTypeCert')
                : t('supplier.storefront.mediaTypeGallery')
            }
            accept={
              mediaType === 'CERTIFICATE'
                ? 'application/pdf,image/jpeg,image/png,image/webp'
                : 'image/jpeg,image/png,image/webp'
            }
            progress={uploadPct}
            onSelectFile={(file) => void handleUploadMediaFile([file])}
          />
        )}

        {store.media.length > 0 ? (
          <div className="space-y-2 border-t border-line pt-4">
            {store.media.map((m: SupplierStoreMediaItem, idx: number) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-3 text-xs"
              >
                <div>
                  <Badge tone="gray">{m.type}</Badge>{' '}
                  <span className="ml-1 font-semibold text-ink">
                    {m.caption || m.videoUrl || m.s3Key || m.id}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={idx === 0}
                    onClick={() => void handleMoveMedia(idx, -1)}
                  >
                    {t('supplier.storefront.moveUpAction')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={idx === store.media.length - 1}
                    onClick={() => void handleMoveMedia(idx, 1)}
                  >
                    {t('supplier.storefront.moveDownAction')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={() => void handleDeleteMedia(m.id)}
                  >
                    {t('common.delete')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </Card>
    </div>
  ) : null;

  // Live public preview matching public storefront layout (never exposing costPrice!)
  const previewPanel = store ? (
    <Card className="overflow-hidden p-0">
      <div className="h-40 w-full bg-gradient-to-r from-teal/20 via-mint to-surface-alt">
        {resolvePublicMediaUrl(store.bannerS3Key) ? (
          <img
            src={resolvePublicMediaUrl(store.bannerS3Key)!}
            alt={name || store.name}
            className="h-full w-full object-cover"
          />
        ) : null}
      </div>

      <div className="space-y-6 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-extrabold text-ink">{name || store.name}</h2>
              <Badge tone="teal">{t('supplier.storefront.previewBadgeVerified')}</Badge>
            </div>
            {tagline ? <p className="text-sm font-medium text-teal">{tagline}</p> : null}
            <p className="text-xs text-muted">
              {[
                province,
                country,
                establishedYearRaw ? `Est. ${establishedYearRaw}` : '',
                factoryScale,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <Button disabled>{t('supplier.storefront.previewContactCta')}</Button>
        </div>

        {description ? (
          <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{description}</p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {moqSummary ? (
            <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs">
              <span className="text-muted">MOQ:</span>{' '}
              <strong className="text-ink">{moqSummary}</strong>
            </div>
          ) : null}
          {leadTimeSummary ? (
            <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs">
              <span className="text-muted">Lead time:</span>{' '}
              <strong className="text-ink">{leadTimeSummary}</strong>
            </div>
          ) : null}
        </div>

        {selectedProductIds.length > 0 ? (
          <div className="space-y-3 border-t border-line pt-4">
            <h3 className="text-sm font-extrabold text-ink">
              {t('supplier.storefront.displayedProductsHeading')}
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {store.products
                .filter((p) => selectedProductIds.includes(p.id))
                .map((prod) => (
                  <div
                    key={prod.id}
                    className="rounded-md border border-line p-3 text-xs space-y-1"
                  >
                    <div className="font-mono text-[11px] text-muted">{prod.sku}</div>
                    <div className="font-bold text-ink">{prod.name}</div>
                    <div className="text-muted">MOQ: {prod.moq}</div>
                  </div>
                ))}
            </div>
          </div>
        ) : null}

        {/* H2 — dynamic company profile exactly as it will appear publicly. */}
        <div className="space-y-3 border-t border-line pt-4">
          <h3 className="text-sm font-extrabold text-ink">
            {t('companyProfile.profile.profileHeading')}
          </h3>
          <CompanyProfilePreview
            groups={normalizeCompanyProfileGroups(store.profileGroups)}
            capabilities={store.capabilities ?? []}
            attachments={store.profileAttachments ?? {}}
          />
        </div>
      </div>
    </Card>
  ) : null;

  const guidelinesPanel = (
    <Card className="space-y-4">
      <CardHeader title={t('supplier.storefront.tabGuidelines')} />
      <div className="space-y-4 text-xs leading-relaxed">
        <div className="rounded-md border border-line bg-surface-alt/50 p-4">
          <h3 className="text-sm font-bold text-ink">{t('supplier.storefront.guide1Title')}</h3>
          <p className="mt-1 text-muted">{t('supplier.storefront.guide1Body')}</p>
        </div>
        <div className="rounded-md border border-line bg-surface-alt/50 p-4">
          <h3 className="text-sm font-bold text-ink">{t('supplier.storefront.guide2Title')}</h3>
          <p className="mt-1 text-muted">{t('supplier.storefront.guide2Body')}</p>
        </div>
        <div className="rounded-md border border-line bg-surface-alt/50 p-4">
          <h3 className="text-sm font-bold text-ink">{t('supplier.storefront.guide3Title')}</h3>
          <p className="mt-1 text-muted">{t('supplier.storefront.guide3Body')}</p>
        </div>
      </div>
    </Card>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('supplier.storefront.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('supplier.storefront.subtitle')}</p>
        </div>
        {store ? <Badge tone={statusTone}>{statusText}</Badge> : null}
      </div>

      <Notice variant="info">{t('supplier.storefront.contactWarningBanner')}</Notice>

      {contactViolationDetected ? (
        <Notice variant="danger">{t('supplier.storefront.contactDetectedInline')}</Notice>
      ) : null}

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <AsyncStateView
        isLoading={storeQuery.isLoading}
        error={storeQuery.error}
        onRetry={() => void storeQuery.refetch()}
      >
        {store ? (
          <div className="space-y-6">
            {store.publishedAt && store.hasPendingDraft ? (
              <Notice variant="info">{t('publicStores.liveStoreDraftStagedNotice')}</Notice>
            ) : null}
            {store.status === 'REJECTED' ? (
              <Notice variant="danger">
                <div className="space-y-1">
                  <div className="font-bold">{t('supplier.storefront.rejectionBannerTitle')}</div>
                  {store.rejectionReason ? (
                    <div>
                      {t('supplier.storefront.rejectionReasonText', {
                        reason: store.rejectionReason,
                      })}
                    </div>
                  ) : null}
                </div>
              </Notice>
            ) : null}

            <div className="grid grid-cols-2 gap-4 sm:max-w-md">
              <Metric label={t('supplier.storefront.statViews')} value={String(store.viewCount)} />
              <Metric label={t('supplier.storefront.statRfqs')} value={String(store.rfqCount)} />
            </div>

            <Tabs
              value={tab}
              onChange={(v) => setTab(v as 'edit' | 'profile' | 'preview' | 'guidelines')}
              items={[
                { key: 'edit', label: t('supplier.storefront.tabEdit'), content: editPanel },
                {
                  key: 'profile',
                  label: t('companyProfile.editor.heading'),
                  content: <CompanyProfileEditor store={store} />,
                },
                {
                  key: 'preview',
                  label: t('supplier.storefront.tabPreview'),
                  content: previewPanel,
                },
                {
                  key: 'guidelines',
                  label: t('supplier.storefront.tabGuidelines'),
                  content: guidelinesPanel,
                },
              ]}
            />
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
