import { normalizeCompanyProfileGroups } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Drawer,
  FormField,
  Input,
  Notice,
  Select,
  StatusBadge,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { FilePreview } from '@/features/shared/FilePreview';
import { CompanyProfilePreview } from '@/features/supplier/components/CompanyProfileEditor';
import { ApiClientError } from '@/lib/api-client';

import {
  adminApi,
  type AdminImportCommitResponse,
  type AdminImportDryRunResponse,
  type AdminImportEntity,
} from '../api';
import { CategoryManager } from '../components/CategoryManager';
import { SourcingTeamsPanel } from '../components/SourcingTeamsPanel';
import { StoreProfileDiff } from '../components/StoreProfileDiff';
import { TranslationReview } from '../components/TranslationReview';
import { WarehouseAccessPanel } from '../components/WarehouseAccessPanel';

export default function AdminCatalogPage() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab =
    (searchParams.get('tab') as
      'products' | 'categories' | 'suppliers' | 'stores' | 'banners' | 'translations') ??
    'products';
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  const [pageError, setPageError] = useState<string | null>(null);

  // Create product state
  const [prodSku, setProdSku] = useState('CVC-NEW-01');
  const [prodName, setProdName] = useState('');
  const [prodCatId, setProdCatId] = useState('');
  const [prodMoq, setProdMoq] = useState(100);
  // H1.4 — optional product detail page content.
  const [prodDetail, setProdDetail] = useState({
    description: '',
    options: '',
    packagingInfo: '',
    deliveryInfo: '',
    certificationInfo: '',
    videoUrl: '',
  });

  // Create supplier & account state
  const [supName, setSupName] = useState('');
  const [supCountry, setSupCountry] = useState('CN');
  const [supCode, setSupCode] = useState('');
  const [accSupplierId, setAccSupplierId] = useState('');
  const [accEmail, setAccEmail] = useState('');

  // Storefront moderation drawer & sponsor / violation reports state (G11)
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [storeReason, setStoreReason] = useState('');
  const [sponsorEnabled, setSponsorEnabled] = useState(false);
  const [sponsorOrder, setSponsorOrder] = useState(1);
  const [storeChecklist, setStoreChecklist] = useState({
    noDirectContact: true,
    noWatermarkOrCopy: true,
    authenticInfo: true,
    validCertificates: true,
  });

  // Create banner state
  const [bannerName, setBannerName] = useState('');
  const [bannerType, setBannerType] = useState<'SUPPLIER' | 'SHIPPING'>('SUPPLIER');
  const [bannerPos, setBannerPos] = useState<
    'HOME_TOP' | 'HOME_MID' | 'CATEGORY_SIDEBAR' | 'SEARCH_SIDEBAR'
  >('HOME_TOP');
  const [bannerConsentRef, setBannerConsentRef] = useState('');

  // C2 Product image license metadata state
  const [imgProductId, setImgProductId] = useState('');
  const [imgFileObjectId, setImgFileObjectId] = useState('');
  const [imgSourceUrl, setImgSourceUrl] = useState('');
  const [imgLicenseType, setImgLicenseType] = useState('CVC_ORIGINAL');

  // C1 Bulk CSV/XLSX import drawer state
  const [importOpen, setImportOpen] = useState(false);
  const [importEntity, setImportEntity] = useState<AdminImportEntity>('products');
  const [importFileName, setImportFileName] = useState('');
  const [importBase64, setImportBase64] = useState('');
  const [importOnError, setImportOnError] = useState<'abort' | 'skip'>('abort');
  const [importPreview, setImportPreview] = useState<AdminImportDryRunResponse | null>(null);
  const [importResult, setImportResult] = useState<AdminImportCommitResponse | null>(null);

  const productsQuery = useQuery({
    queryKey: ['admin', 'catalog-products'],
    queryFn: ({ signal }) => adminApi.listProducts({}, signal),
  });

  const categoriesQuery = useQuery({
    queryKey: ['admin', 'catalog-categories'],
    queryFn: ({ signal }) => adminApi.listCategories(signal),
  });

  const suppliersQuery = useQuery({
    queryKey: ['admin', 'suppliers-list'],
    queryFn: ({ signal }) => adminApi.listSuppliers(signal),
  });

  const storesQuery = useQuery({
    queryKey: ['admin', 'supplier-stores'],
    queryFn: ({ signal }) => adminApi.listSupplierStores(undefined, signal),
  });

  const storeDetailQuery = useQuery({
    queryKey: ['admin', 'supplier-store-detail', selectedStoreId],
    queryFn: ({ signal }) => adminApi.getSupplierStoreDetail(selectedStoreId, signal),
    enabled: Boolean(selectedStoreId),
  });

  const storeReportsQuery = useQuery({
    queryKey: ['admin', 'store-reports'],
    queryFn: ({ signal }) => adminApi.listStoreReports('OPEN', signal),
    enabled: tab === 'stores',
  });

  const bannersQuery = useQuery({
    queryKey: ['admin', 'partner-banners'],
    queryFn: ({ signal }) => adminApi.listBanners(signal),
  });

  const createProductMutation = useMutation({
    mutationFn: () =>
      adminApi.createProduct({
        sku: prodSku.trim().toUpperCase(),
        name: prodName.trim(),
        categoryId: prodCatId,
        moq: prodMoq,
        ...buildProductDetailPayload(prodDetail),
      }),
    onSuccess: () => {
      setPageError(null);
      setProdName('');
      setProdDetail({
        description: '',
        options: '',
        packagingInfo: '',
        deliveryInfo: '',
        certificationInfo: '',
        videoUrl: '',
      });
      pushToast(t('supplier.products.savedToast'));
      void productsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const toggleProductVisMutation = useMutation({
    mutationFn: ({ id, visible }: { id: string; visible: boolean }) =>
      adminApi.setProductVisibility(id, visible),
    onSuccess: () => {
      pushToast(t('supplier.products.visibilityUpdatedToast'));
      void productsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const createSupplierMutation = useMutation({
    mutationFn: () =>
      adminApi.createSupplier({
        name: supName.trim(),
        country: supCountry,
        businessRegNo: supCode.trim() || undefined,
      }),
    onSuccess: () => {
      setSupName('');
      setSupCode('');
      void suppliersQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const createAccountMutation = useMutation({
    mutationFn: () =>
      adminApi.createSupplierAccount({
        supplierId: accSupplierId,
        email: accEmail.trim(),
        isPrimary: true,
      }),
    onSuccess: () => {
      setAccEmail('');
      void suppliersQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const verifyBankMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'VERIFIED' | 'REJECTED' }) =>
      adminApi.verifySupplierBank(id, { decision }),
    onSuccess: () => {
      pushToast(t('admin.catalog.bankVerifiedToast'));
      void suppliersQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const reviewStoreMutation = useMutation({
    mutationFn: (decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'SUSPEND' | 'RESTORE') =>
      adminApi.reviewSupplierStore(selectedStoreId, {
        decision,
        reason: storeReason.trim() || undefined,
        verifiedBadge: decision === 'APPROVE' ? true : undefined,
        checklist: storeChecklist,
      }),
    onSuccess: () => {
      setPageError(null);
      setSelectedStoreId('');
      setStoreReason('');
      pushToast(t('admin.catalog.storeReviewedToast'));
      void storesQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const updateSponsorMutation = useMutation({
    mutationFn: () =>
      adminApi.updateStoreSponsor(selectedStoreId, {
        isSponsored: sponsorEnabled,
        sponsoredOrder: sponsorOrder,
      }),
    onSuccess: () => {
      pushToast(t('publicStores.sponsorSavedToast'));
      void storesQuery.refetch();
      void storeDetailQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const resolveReportMutation = useMutation({
    mutationFn: ({
      id,
      decision,
      suspendStore,
    }: {
      id: string;
      decision: 'RESOLVED' | 'DISMISSED';
      suspendStore?: boolean;
    }) => adminApi.resolveStoreReport(id, { decision, suspendStore }),
    onSuccess: () => {
      pushToast(t('publicStores.reportResolvedToast'));
      void storeReportsQuery.refetch();
      void storesQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const createBannerMutation = useMutation({
    mutationFn: () =>
      adminApi.createBanner({
        name: bannerName.trim(),
        partnerType: bannerType,
        position: bannerPos,
        consentReference: bannerConsentRef.trim() || undefined,
      }),
    onSuccess: () => {
      setBannerName('');
      setBannerConsentRef('');
      pushToast(t('admin.catalog.bannerSavedToast'));
      void bannersQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const attachProductImageMutation = useMutation({
    mutationFn: () =>
      adminApi.addProductImages(imgProductId, {
        fileObjectIds: [imgFileObjectId.trim()],
        sourceUrl: imgSourceUrl.trim() || undefined,
        licenseType: imgLicenseType || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setImgFileObjectId('');
      setImgSourceUrl('');
      pushToast(t('admin.catalog.imageAttachedToast'));
      void productsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const downloadTemplateMutation = useMutation({
    mutationFn: () => adminApi.getImportTemplate(importEntity),
    onSuccess: (tpl) => {
      const blob = new Blob([`\uFEFF${tpl.csvText}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = tpl.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const previewImportMutation = useMutation({
    mutationFn: () =>
      adminApi.bulkImport(importEntity, {
        fileName: importFileName,
        contentBase64: importBase64,
        dryRun: true,
        onError: importOnError,
      }),
    onSuccess: (res) => {
      setPageError(null);
      setImportResult(null);
      if (res.dryRun) {
        setImportPreview(res);
      }
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const commitImportMutation = useMutation({
    mutationFn: () =>
      adminApi.bulkImport(importEntity, {
        fileName: importFileName,
        contentBase64: importBase64,
        dryRun: false,
        onError: importOnError,
      }),
    onSuccess: (res) => {
      setPageError(null);
      if (!res.dryRun) {
        setImportResult(res);
      }
      void productsQuery.refetch();
      void suppliersQuery.refetch();
      void storesQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['public'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleImportFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setImportPreview(null);
    setImportResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
      setImportBase64(base64);
    };
    reader.readAsDataURL(file);
  };

  const bannersList = Array.isArray(bannersQuery.data)
    ? bannersQuery.data
    : (bannersQuery.data?.items ?? []);
  const storeDetail = storeDetailQuery.data;

  const productsPanel = (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader title={t('supplier.products.addProductAction')} />
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!prodName.trim() || !prodCatId) return;
            createProductMutation.mutate();
          }}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
          noValidate
        >
          <FormField label="SKU (CVC-...)" required>
            {(props) => (
              <Input {...props} value={prodSku} onChange={(e) => setProdSku(e.target.value)} />
            )}
          </FormField>
          <FormField label={t('supplier.products.nameLabel')} required>
            {(props) => (
              <Input {...props} value={prodName} onChange={(e) => setProdName(e.target.value)} />
            )}
          </FormField>
          <FormField label={t('supplier.products.categoryLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={prodCatId}
                onChange={(e) => setProdCatId(e.target.value)}
                options={[
                  { value: '', label: '—' },
                  ...(categoriesQuery.data?.items ?? []).map((c) => ({
                    value: c.id,
                    label: c.name,
                  })),
                ]}
              />
            )}
          </FormField>
          <FormField label="MOQ">
            {(props) => (
              <Input
                {...props}
                type="number"
                min={1}
                value={prodMoq}
                onChange={(e) => setProdMoq(Math.max(1, Number(e.target.value) || 1))}
              />
            )}
          </FormField>
          <div className="flex items-end">
            <Button
              type="submit"
              fullWidth
              disabled={!prodName.trim() || !prodCatId || createProductMutation.isPending}
              loading={createProductMutation.isPending}
            >
              {t('common.add')}
            </Button>
          </div>
          <details className="rounded-md border border-line p-3 sm:col-span-2 lg:col-span-5">
            <summary className="cursor-pointer text-xs font-bold text-ink">
              {t('admin.catalog.detailContentTitle')}
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField label={t('admin.catalog.detailDescription')}>
                {(props) => (
                  <Textarea
                    {...props}
                    rows={3}
                    maxLength={5000}
                    value={prodDetail.description}
                    onChange={(e) => setProdDetail((d) => ({ ...d, description: e.target.value }))}
                  />
                )}
              </FormField>
              <FormField
                label={t('admin.catalog.detailOptions')}
                hint={t('admin.catalog.detailOptionsHint')}
              >
                {(props) => (
                  <Textarea
                    {...props}
                    rows={3}
                    value={prodDetail.options}
                    onChange={(e) => setProdDetail((d) => ({ ...d, options: e.target.value }))}
                  />
                )}
              </FormField>
              {(
                [
                  ['packagingInfo', 'publicPages.productDetail.packaging'],
                  ['deliveryInfo', 'publicPages.productDetail.delivery'],
                  ['certificationInfo', 'publicPages.productDetail.certification'],
                ] as const
              ).map(([key, labelKey]) => (
                <FormField key={key} label={t(labelKey)}>
                  {(props) => (
                    <Input
                      {...props}
                      maxLength={1000}
                      value={prodDetail[key]}
                      onChange={(e) => setProdDetail((d) => ({ ...d, [key]: e.target.value }))}
                    />
                  )}
                </FormField>
              ))}
              <FormField label={t('admin.catalog.detailVideoUrl')}>
                {(props) => (
                  <Input
                    {...props}
                    type="url"
                    placeholder="https://"
                    value={prodDetail.videoUrl}
                    onChange={(e) => setProdDetail((d) => ({ ...d, videoUrl: e.target.value }))}
                  />
                )}
              </FormField>
            </div>
          </details>
        </form>
      </Card>

      <Card className="space-y-4">
        <CardHeader title={t('admin.catalog.imageAttachHeading')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <FormField label={t('admin.catalog.imageProductSelectLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={imgProductId}
                onChange={(e) => setImgProductId(e.target.value)}
                options={[
                  { value: '', label: '—' },
                  ...(productsQuery.data?.items ?? []).map((p) => ({
                    value: p.id,
                    label: `${p.sku} — ${p.name}`,
                  })),
                ]}
              />
            )}
          </FormField>
          <FormField label={t('admin.catalog.imageFileIdLabel')} required>
            {(props) => (
              <Input
                {...props}
                value={imgFileObjectId}
                onChange={(e) => setImgFileObjectId(e.target.value)}
                placeholder="cl..."
              />
            )}
          </FormField>
          <FormField label={t('admin.catalog.imageSourceUrlLabel')}>
            {(props) => (
              <Input
                {...props}
                value={imgSourceUrl}
                onChange={(e) => setImgSourceUrl(e.target.value)}
                placeholder="https://..."
              />
            )}
          </FormField>
          <FormField label={t('admin.catalog.imageLicenseTypeLabel')}>
            {(props) => (
              <Select
                {...props}
                value={imgLicenseType}
                onChange={(e) => setImgLicenseType(e.target.value)}
                options={[
                  { value: 'CVC_ORIGINAL', label: t('admin.catalog.imageLicenseOwned') },
                  { value: 'SUPPLIER_CONSENT', label: t('admin.catalog.imageLicenseSupplier') },
                  { value: 'COMMERCIAL_LICENSE', label: t('admin.catalog.imageLicenseLicensed') },
                ]}
              />
            )}
          </FormField>
          <div className="flex items-end">
            <Button
              fullWidth
              disabled={
                !imgProductId || !imgFileObjectId.trim() || attachProductImageMutation.isPending
              }
              loading={attachProductImageMutation.isPending}
              onClick={() => attachProductImageMutation.mutate()}
            >
              {t('admin.catalog.imageAttachAction')}
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <AsyncStateView
          isLoading={productsQuery.isLoading}
          error={productsQuery.error}
          onRetry={() => void productsQuery.refetch()}
        >
          <Table
            rowKey={(r) => r.id}
            rows={productsQuery.data?.items ?? []}
            columns={[
              {
                key: 'sku',
                header: 'SKU',
                render: (r) => <span className="font-mono font-bold">{r.sku}</span>,
              },
              {
                key: 'name',
                header: t('supplier.products.colName'),
                render: (r) => (
                  <div>
                    <div className="font-bold text-ink">{r.name}</div>
                    {r.supplierSubmission ? (
                      <div className="text-[11px] text-muted">
                        NCC: {r.supplierSubmission.supplierName}
                      </div>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'd12',
                header: 'D12',
                render: (r) =>
                  r.supplierSubmission && !r.supplierSubmission.approved ? (
                    <Badge tone="orange">{t('supplier.products.pendingApprovalBadge')}</Badge>
                  ) : (
                    <Badge tone="teal">OK</Badge>
                  ),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => <StatusBadge status={r.status} />,
              },
              {
                key: 'actions',
                header: t('common.actions'),
                align: 'right',
                render: (r) => (
                  <Button
                    size="sm"
                    variant={r.status === 'PUBLISHED' ? 'secondary' : 'primary'}
                    onClick={() =>
                      toggleProductVisMutation.mutate({
                        id: r.id,
                        visible: r.status !== 'PUBLISHED',
                      })
                    }
                  >
                    {r.status === 'PUBLISHED'
                      ? t('supplier.products.toggleHideAction')
                      : t('admin.catalog.approveProductD12Action')}
                  </Button>
                ),
              },
            ]}
          />
        </AsyncStateView>
      </Card>
    </div>
  );

  const categoriesPanel = (
    <div className="space-y-6">
      <CategoryManager />
      <SourcingTeamsPanel />
      <WarehouseAccessPanel />
    </div>
  );

  const suppliersPanel = (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="space-y-3">
          <CardHeader title="New Supplier" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label={t('supplier.products.colName')} required>
              {(props) => (
                <Input {...props} value={supName} onChange={(e) => setSupName(e.target.value)} />
              )}
            </FormField>
            <FormField label={t('supplier.profile.businessRegLabel')}>
              {(props) => (
                <Input
                  {...props}
                  maxLength={64}
                  value={supCode}
                  onChange={(e) => setSupCode(e.target.value)}
                />
              )}
            </FormField>
            <FormField label="Country">
              {(props) => (
                <Input
                  {...props}
                  maxLength={2}
                  value={supCountry}
                  onChange={(e) => setSupCountry(e.target.value.toUpperCase())}
                />
              )}
            </FormField>
          </div>
          <Button
            size="sm"
            disabled={!supName.trim() || createSupplierMutation.isPending}
            loading={createSupplierMutation.isPending}
            onClick={() => createSupplierMutation.mutate()}
          >
            {t('common.add')}
          </Button>
        </Card>

        <Card className="space-y-3">
          <CardHeader title="Invite Supplier Login Account" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Supplier" required>
              {(props) => (
                <Select
                  {...props}
                  value={accSupplierId}
                  onChange={(e) => setAccSupplierId(e.target.value)}
                  options={[
                    { value: '', label: '—' },
                    ...(suppliersQuery.data?.items ?? []).map((s) => ({
                      value: s.id,
                      label: s.name,
                    })),
                  ]}
                />
              )}
            </FormField>
            <FormField label="Email" required>
              {(props) => (
                <Input
                  {...props}
                  type="email"
                  value={accEmail}
                  onChange={(e) => setAccEmail(e.target.value)}
                />
              )}
            </FormField>
          </div>
          <Button
            size="sm"
            disabled={!accSupplierId || !accEmail.trim() || createAccountMutation.isPending}
            loading={createAccountMutation.isPending}
            onClick={() => createAccountMutation.mutate()}
          >
            {t('common.add')}
          </Button>
        </Card>
      </div>

      <Card>
        <Table
          rowKey={(r) => r.id}
          rows={suppliersQuery.data?.items ?? []}
          columns={[
            {
              key: 'name',
              header: 'Supplier',
              render: (r) => (
                <div>
                  <div className="font-bold text-ink">{r.name}</div>
                  <div className="text-[11px] text-muted">
                    {r.accounts.map((a) => a.email).join(', ') || '—'}
                  </div>
                </div>
              ),
            },
            {
              key: 'bank',
              header: 'Bank',
              render: (r) => (
                <div className="text-xs">
                  <div>
                    {r.bankName ?? '—'} {r.bankAccountNoMasked ?? ''}
                  </div>
                  <StatusBadge status={r.bankVerificationStatus} />
                </div>
              ),
            },
            {
              key: 'actions',
              header: t('common.actions'),
              align: 'right',
              render: (r) =>
                r.bankVerificationStatus === 'PENDING' ? (
                  <div className="flex justify-end gap-1.5">
                    <Button
                      size="sm"
                      onClick={() => verifyBankMutation.mutate({ id: r.id, decision: 'VERIFIED' })}
                    >
                      {t('admin.catalog.verifyBankAction')}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => verifyBankMutation.mutate({ id: r.id, decision: 'REJECTED' })}
                    >
                      {t('admin.catalog.rejectBankAction')}
                    </Button>
                  </div>
                ) : null,
            },
          ]}
        />
      </Card>
    </div>
  );

  const storesPanel = (
    <div className="space-y-6">
      <Card>
        <Table
          rowKey={(r) => r.id}
          rows={storesQuery.data?.items ?? []}
          columns={[
            {
              key: 'store',
              header: 'Storefront',
              render: (r) => (
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5 font-bold text-ink">
                    <span>{r.name}</span>
                    {r.isSponsored ? (
                      <Badge tone="orange">{t('publicStores.sponsoredBadge')}</Badge>
                    ) : null}
                    {r.hasPendingDraft ? (
                      <Badge tone="blue">{t('publicStores.pendingDraftBadge')}</Badge>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-muted">{r.supplierName}</div>
                </div>
              ),
            },
            {
              key: 'sla',
              header: 'SLA',
              render: (r) =>
                r.reviewSla.isOverdue ? (
                  <Badge tone="red">{t('admin.finance.slaOverdueBadge')}</Badge>
                ) : (
                  <Badge tone="gray">24h SLA</Badge>
                ),
            },
            {
              key: 'status',
              header: t('common.status'),
              render: (r) => <StatusBadge status={r.status} />,
            },
            {
              key: 'open',
              header: t('common.actions'),
              align: 'right',
              render: (r) => (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSelectedStoreId(r.id);
                    setSponsorEnabled(Boolean(r.isSponsored));
                    setSponsorOrder(r.sponsoredOrder ?? 1);
                  }}
                >
                  {t('retailer.store.openActionDrawer')}
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Card className="space-y-3">
        <CardHeader title={t('publicStores.adminReportsHeading')} />
        <Table
          rowKey={(r) => r.id}
          rows={storeReportsQuery.data?.items ?? []}
          columns={[
            {
              key: 'store',
              header: 'Storefront',
              render: (r) => r.store?.name ?? r.storeId,
            },
            {
              key: 'reason',
              header: t('publicStores.reportReasonLabel'),
              render: (r) => <Badge tone="orange">{r.reason}</Badge>,
            },
            {
              key: 'details',
              header: t('publicStores.reportDetailsLabel'),
              render: (r) => <span className="text-xs text-muted">{r.details ?? '—'}</span>,
            },
            {
              key: 'actions',
              header: t('common.actions'),
              align: 'right',
              render: (r) => (
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() =>
                      resolveReportMutation.mutate({
                        id: r.id,
                        decision: 'RESOLVED',
                        suspendStore: true,
                      })
                    }
                  >
                    {t('publicStores.resolveAndSuspendAction')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      resolveReportMutation.mutate({
                        id: r.id,
                        decision: 'DISMISSED',
                      })
                    }
                  >
                    {t('publicStores.dismissReportAction')}
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );

  const bannersPanel = (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader title={t('admin.catalog.createBannerAction')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-5">
          <FormField label={t('supplier.products.colName')} required>
            {(props) => (
              <Input
                {...props}
                value={bannerName}
                onChange={(e) => setBannerName(e.target.value)}
              />
            )}
          </FormField>
          <FormField label="Type">
            {(props) => (
              <Select
                {...props}
                value={bannerType}
                onChange={(e) => setBannerType(e.target.value as 'SUPPLIER' | 'SHIPPING')}
                options={[
                  { value: 'SUPPLIER', label: 'SUPPLIER' },
                  { value: 'SHIPPING', label: 'SHIPPING' },
                ]}
              />
            )}
          </FormField>
          <FormField label="Position">
            {(props) => (
              <Select
                {...props}
                value={bannerPos}
                onChange={(e) =>
                  setBannerPos(
                    e.target.value as
                      'HOME_TOP' | 'HOME_MID' | 'CATEGORY_SIDEBAR' | 'SEARCH_SIDEBAR',
                  )
                }
                options={[
                  { value: 'HOME_TOP', label: 'HOME_TOP' },
                  { value: 'HOME_MID', label: 'HOME_MID' },
                  { value: 'CATEGORY_SIDEBAR', label: 'CATEGORY_SIDEBAR' },
                  { value: 'SEARCH_SIDEBAR', label: 'SEARCH_SIDEBAR' },
                ]}
              />
            )}
          </FormField>
          <FormField label={t('admin.catalog.bannerConsentLabel')}>
            {(props) => (
              <Input
                {...props}
                value={bannerConsentRef}
                onChange={(e) => setBannerConsentRef(e.target.value)}
                placeholder={t('admin.catalog.bannerConsentPlaceholder')}
              />
            )}
          </FormField>
          <div className="flex items-end">
            <Button
              fullWidth
              disabled={!bannerName.trim() || createBannerMutation.isPending}
              loading={createBannerMutation.isPending}
              onClick={() => createBannerMutation.mutate()}
            >
              {t('admin.catalog.createBannerAction')}
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <Table
          rowKey={(r) => r.id}
          rows={bannersList}
          columns={[
            { key: 'name', header: 'Banner', render: (r) => r.name },
            { key: 'type', header: 'Type', render: (r) => r.partnerType },
            { key: 'pos', header: 'Position', render: (r) => r.position },
            {
              key: 'consent',
              header: 'C3 Consent',
              render: (r) => <span className="font-mono text-xs">{r.consentReference ?? '—'}</span>,
            },
          ]}
        />
      </Card>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('admin.catalog.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('admin.catalog.subtitle')}</p>
        </div>
        <Button variant="secondary" onClick={() => setImportOpen(true)}>
          {t('admin.catalog.importOpenAction')}
        </Button>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'products', label: t('admin.catalog.tabProducts'), content: productsPanel },
          { key: 'categories', label: t('admin.catalog.tabCategories'), content: categoriesPanel },
          { key: 'suppliers', label: t('admin.catalog.tabSuppliers'), content: suppliersPanel },
          { key: 'stores', label: t('admin.catalog.tabStores'), content: storesPanel },
          { key: 'banners', label: t('admin.catalog.tabBanners'), content: bannersPanel },
          {
            key: 'translations',
            label: t('admin.catalog.translations'),
            content: <TranslationReview />,
          },
        ]}
      />

      {/* G11 Storefront Moderation Drawer */}
      <Drawer
        open={Boolean(selectedStoreId)}
        onClose={() => setSelectedStoreId('')}
        title={storeDetail ? `${storeDetail.name} (${storeDetail.slug})` : 'Storefront'}
      >
        {storeDetail ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-md border border-line bg-surface-alt/50 p-3 space-y-1">
              <div className="font-bold text-ink">{storeDetail.tagline ?? storeDetail.name}</div>
              <p className="text-muted">{storeDetail.description ?? '—'}</p>
              <StatusBadge status={storeDetail.status} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {(['logoFileId', 'bannerFileId'] as const).map((field) => {
                const current = storeDetail[field];
                const proposed = storeDetail.draftData?.[field];
                const title = t(field === 'logoFileId' ? 'reviewFiles.logo' : 'reviewFiles.cover');
                return (
                  <div key={field} className="space-y-2">
                    {current && (
                      <FilePreview
                        label={title + ' · ' + t('reviewFiles.current')}
                        endpoint={'/api/v1/files/' + encodeURIComponent(current) + '/download'}
                      />
                    )}
                    {typeof proposed === 'string' && proposed && proposed !== current && (
                      <FilePreview
                        label={title + ' · ' + t('reviewFiles.proposed')}
                        endpoint={'/api/v1/files/' + encodeURIComponent(proposed) + '/download'}
                      />
                    )}
                  </div>
                );
              })}
              {storeDetail.media
                ?.filter((m) => m.type === 'GALLERY' && m.fileObjectId)
                .map((m, i) => (
                  <FilePreview
                    key={m.id}
                    label={
                      t('reviewFiles.gallery') +
                      ' ' +
                      (i + 1) +
                      (m.approvalStatus === 'PENDING' ? ' · ' + t('reviewFiles.pending') : '') +
                      (m.caption ? ' · ' + m.caption : '')
                    }
                    endpoint={'/api/v1/files/' + encodeURIComponent(m.fileObjectId!) + '/download'}
                  />
                ))}
            </div>
            {storeDetail.diff && storeDetail.diff.length > 0 ? (
              <div className="space-y-2 rounded-md border border-teal/40 bg-mint/20 p-3">
                <div className="font-bold text-ink">{t('publicStores.diffHeading')}</div>
                <StoreProfileDiff diff={storeDetail.diff} />
              </div>
            ) : null}

            {/* H2 — live company profile as the public sees it. */}
            <details className="rounded-md border border-line p-3">
              <summary className="cursor-pointer font-bold text-ink">
                {t('companyProfile.profile.profileHeading')}
              </summary>
              <div className="mt-3">
                <CompanyProfilePreview
                  groups={normalizeCompanyProfileGroups(storeDetail.profileGroups)}
                  capabilities={storeDetail.capabilities ?? []}
                  attachments={storeDetail.profileAttachments ?? {}}
                />
              </div>
            </details>

            <div className="space-y-2 rounded-md border border-line p-3">
              <Checkbox
                label="1. No direct contact info (phone/email/WeChat/Zalo)"
                checked={storeChecklist.noDirectContact}
                onChange={(e) =>
                  setStoreChecklist((c) => ({ ...c, noDirectContact: e.target.checked }))
                }
              />
              <Checkbox
                label="2. Original factory photos (no external watermark)"
                checked={storeChecklist.noWatermarkOrCopy}
                onChange={(e) =>
                  setStoreChecklist((c) => ({ ...c, noWatermarkOrCopy: e.target.checked }))
                }
              />
              <Checkbox
                label="3. Authentic factory scale & MOQ claims"
                checked={storeChecklist.authenticInfo}
                onChange={(e) =>
                  setStoreChecklist((c) => ({ ...c, authenticInfo: e.target.checked }))
                }
              />
              <Checkbox
                label="4. Valid quality certificates"
                checked={storeChecklist.validCertificates}
                onChange={(e) =>
                  setStoreChecklist((c) => ({ ...c, validCertificates: e.target.checked }))
                }
              />
            </div>

            <FormField label={t('admin.users.lockReasonLabel')}>
              {(props) => (
                <Textarea
                  {...props}
                  rows={2}
                  value={storeReason}
                  onChange={(e) => setStoreReason(e.target.value)}
                />
              )}
            </FormField>

            <div className="grid grid-cols-2 gap-2">
              <Button
                size="sm"
                loading={reviewStoreMutation.isPending}
                onClick={() => reviewStoreMutation.mutate('APPROVE')}
              >
                {t('admin.catalog.reviewStoreApprove')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={storeReason.trim().length < 3 || reviewStoreMutation.isPending}
                onClick={() => reviewStoreMutation.mutate('REQUEST_CHANGES')}
              >
                {t('publicStores.requestChangesAction')}
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={storeReason.trim().length < 3 || reviewStoreMutation.isPending}
                loading={reviewStoreMutation.isPending}
                onClick={() => reviewStoreMutation.mutate('REJECT')}
              >
                {t('admin.catalog.reviewStoreReject')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={storeReason.trim().length < 3 || reviewStoreMutation.isPending}
                onClick={() => reviewStoreMutation.mutate('SUSPEND')}
              >
                {t('admin.catalog.reviewStoreSuspend')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => reviewStoreMutation.mutate('RESTORE')}
              >
                {t('admin.catalog.reviewStoreRestore')}
              </Button>
            </div>

            <div className="space-y-2 rounded-md border border-line bg-surface-alt/50 p-3">
              <div className="font-bold text-ink">{t('publicStores.sponsorConfigHeading')}</div>
              <Checkbox
                checked={sponsorEnabled}
                onChange={(e) => setSponsorEnabled(e.target.checked)}
                label={t('publicStores.sponsoredBadge')}
              />
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={0}
                  value={String(sponsorOrder)}
                  onChange={(e) => setSponsorOrder(Number(e.target.value) || 0)}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  loading={updateSponsorMutation.isPending}
                  onClick={() => updateSponsorMutation.mutate()}
                >
                  {t('common.save')}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>
      {/* C1 Bulk CSV/XLSX Data Import Drawer */}
      <Drawer
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t('admin.catalog.importDrawerTitle')}
      >
        <div className="space-y-4 text-xs">
          <FormField label={t('admin.catalog.importEntityLabel')}>
            {(props) => (
              <Select
                {...props}
                value={importEntity}
                onChange={(e) => {
                  setImportEntity(e.target.value as AdminImportEntity);
                  setImportPreview(null);
                  setImportResult(null);
                }}
                options={[
                  { value: 'products', label: t('admin.catalog.importEntityProducts') },
                  { value: 'suppliers', label: t('admin.catalog.importEntitySuppliers') },
                  { value: 'stores', label: t('admin.catalog.importEntityStores') },
                ]}
              />
            )}
          </FormField>

          <div>
            <Button
              size="sm"
              variant="secondary"
              loading={downloadTemplateMutation.isPending}
              onClick={() => downloadTemplateMutation.mutate()}
            >
              {t('admin.catalog.importDownloadSampleAction')}
            </Button>
          </div>

          <FormField label={t('admin.catalog.importFileLabel')} required>
            {(props) => (
              <Input
                {...props}
                type="file"
                accept=".csv,.tsv,.xlsx"
                onChange={handleImportFileChange}
              />
            )}
          </FormField>

          <FormField label={t('admin.catalog.importOnErrorLabel')}>
            {(props) => (
              <Select
                {...props}
                value={importOnError}
                onChange={(e) => setImportOnError(e.target.value as 'abort' | 'skip')}
                options={[
                  { value: 'abort', label: t('admin.catalog.importOnErrorAbort') },
                  { value: 'skip', label: t('admin.catalog.importOnErrorSkip') },
                ]}
              />
            )}
          </FormField>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!importBase64 || previewImportMutation.isPending}
              loading={previewImportMutation.isPending}
              onClick={() => previewImportMutation.mutate()}
            >
              {t('admin.catalog.importPreviewAction')}
            </Button>
            <Button
              size="sm"
              disabled={
                !importBase64 ||
                commitImportMutation.isPending ||
                (importPreview !== null &&
                  importOnError === 'abort' &&
                  importPreview.invalidRows > 0)
              }
              loading={commitImportMutation.isPending}
              onClick={() => commitImportMutation.mutate()}
            >
              {t('admin.catalog.importConfirmAction')}
            </Button>
          </div>

          {importResult ? (
            <Notice variant="info">
              {t('admin.catalog.importSummaryDone', {
                created: importResult.created,
                updated: importResult.updated,
                skipped: importResult.skipped,
              })}
            </Notice>
          ) : null}

          {importPreview ? (
            <div className="space-y-3">
              <Notice variant={importPreview.invalidRows > 0 ? 'warning' : 'info'}>
                {t('admin.catalog.importSummaryPreview', {
                  total: importPreview.totalRows,
                  valid: importPreview.validRows,
                  invalid: importPreview.invalidRows,
                })}
              </Notice>

              {importPreview.errors.length > 0 ? (
                <Table
                  rowKey={(r) => `${r.rowNo}-${r.field}-${r.message}`}
                  rows={importPreview.errors}
                  columns={[
                    {
                      key: 'rowNo',
                      header: t('admin.catalog.importRowCol'),
                      render: (r) => <span className="font-mono font-bold">{r.rowNo}</span>,
                    },
                    {
                      key: 'field',
                      header: t('admin.catalog.importFieldCol'),
                      render: (r) => <span className="font-mono text-teal">{r.field}</span>,
                    },
                    {
                      key: 'message',
                      header: t('admin.catalog.importErrorCol'),
                      render: (r) => r.message,
                    },
                  ]}
                />
              ) : null}

              {importPreview.preview.length > 0 ? (
                <Table
                  rowKey={(r) => String(r.rowNo ?? r.key)}
                  rows={importPreview.preview}
                  columns={[
                    {
                      key: 'rowNo',
                      header: t('admin.catalog.importRowCol'),
                      render: (r) => <span className="font-mono">{String(r.rowNo ?? '')}</span>,
                    },
                    {
                      key: 'key',
                      header: t('admin.catalog.importKeyCol'),
                      render: (r) => (
                        <span className="font-mono font-bold">{String(r.key ?? '')}</span>
                      ),
                    },
                    {
                      key: 'name',
                      header: t('admin.catalog.importNameCol'),
                      render: (r) => String(r.name ?? ''),
                    },
                  ]}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </Drawer>
    </div>
  );
}

/**
 * H1.4 — Converts the admin "detail content" inputs into the API payload.
 * Options use one line per option: "Dung tích: 500 ml | 700 ml | 1000 ml".
 */
function buildProductDetailPayload(input: {
  description: string;
  options: string;
  packagingInfo: string;
  deliveryInfo: string;
  certificationInfo: string;
  videoUrl: string;
}) {
  const text = (value: string) => value.trim() || undefined;
  const options = input.options
    .split('\n')
    .map((line) => {
      const match = line.match(/^([^:]{1,60}):(.+)$/);
      if (!match) return null;
      const values = match[2]
        .split('|')
        .map((value) => value.trim())
        .filter(Boolean)
        .slice(0, 20);
      return values.length ? { label: match[1].trim(), values } : null;
    })
    .filter((option): option is { label: string; values: string[] } => option !== null)
    .slice(0, 5);
  return {
    description: text(input.description),
    options: options.length ? options : undefined,
    packagingInfo: text(input.packagingInfo),
    deliveryInfo: text(input.deliveryInfo),
    certificationInfo: text(input.certificationInfo),
    videoUrl: text(input.videoUrl),
  };
}
