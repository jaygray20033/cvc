import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Modal,
  Notice,
  NumberInput,
  Pagination,
  Select,
  StatusBadge,
  Table,
  Textarea,
  useToast,
} from '@/components/ui';
import { publicApi, resolvePublicMediaUrl } from '@/features/public/api';
import { ApiClientError } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatMoney } from '@/lib/format';

import { supplierApi, type SupplierOwnProduct } from '../api';

const PAGE_SIZE = 15;

export default function SupplierProductsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [pageError, setPageError] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<SupplierOwnProduct | null>(null);
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [supplierSku, setSupplierSku] = useState('');
  const [costPriceRaw, setCostPriceRaw] = useState('');
  const [currency, setCurrency] = useState<'CNY' | 'VND'>('CNY');
  const [moq, setMoq] = useState(100);
  const [leadTimeDays, setLeadTimeDays] = useState(15);
  const [specSummary, setSpecSummary] = useState('');
  const [specRows, setSpecRows] = useState<Array<{ key: string; value: string }>>([]);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['public', 'categories'],
    queryFn: ({ signal }) => publicApi.listCategories(signal),
  });

  const productsQuery = useQuery({
    queryKey: ['supplier', 'products', page],
    queryFn: ({ signal }) => supplierApi.listProducts({ page, limit: PAGE_SIZE }, signal),
  });

  const openCreateModal = () => {
    setEditingProduct(null);
    setName('');
    setCategoryId(categoriesQuery.data?.[0]?.id ?? '');
    setSupplierSku('');
    setCostPriceRaw('');
    setCurrency('CNY');
    setMoq(100);
    setLeadTimeDays(15);
    setSpecSummary('');
    setSpecRows([{ key: '', value: '' }]);
    setModalOpen(true);
  };

  const openEditModal = (prod: SupplierOwnProduct) => {
    setEditingProduct(prod);
    setName(prod.name);
    setCategoryId(prod.category?.id ?? categoriesQuery.data?.[0]?.id ?? '');
    setSupplierSku(prod.supplierSku ?? '');
    setCostPriceRaw(String(Number(prod.costPrice)));
    setCurrency(prod.currency === 'VND' ? 'VND' : 'CNY');
    setMoq(prod.moq);
    setLeadTimeDays(prod.leadTimeDays ?? 15);
    setSpecSummary(prod.spec ?? '');
    setSpecRows(
      prod.specs.length > 0
        ? prod.specs.map((s) => ({ key: s.key, value: s.value }))
        : [{ key: '', value: '' }],
    );
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const basePayload = {
        name: name.trim(),
        categoryId,
        supplierSku: supplierSku.trim() || undefined,
        costPrice: Number(costPriceRaw || '0'),
        currency,
        moq,
        leadTimeDays,
        spec: specSummary.trim() || undefined,
      };
      const saved = editingProduct
        ? await supplierApi.updateProduct(editingProduct.id, basePayload)
        : await supplierApi.createProduct(basePayload);

      const cleanSpecs = specRows
        .map((r) => ({ key: r.key.trim(), value: r.value.trim() }))
        .filter((r) => r.key && r.value);
      if (cleanSpecs.length > 0 || editingProduct) {
        await supplierApi.replaceProductSpecs(saved.id, cleanSpecs);
      }
      return saved;
    },
    onSuccess: () => {
      setPageError(null);
      setModalOpen(false);
      pushToast(t('supplier.products.savedToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'products'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const toggleVisibilityMutation = useMutation({
    mutationFn: ({ id, visible }: { id: string; visible: boolean }) =>
      supplierApi.setProductVisibility(id, { visible }),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('supplier.products.visibilityUpdatedToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'products'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleUploadImages = async (files: File[]) => {
    if (!editingProduct || files.length === 0) return;
    setUploadPct(10);
    try {
      const ids: string[] = [];
      for (const file of files) {
        const res = await uploadPlatformFile(file, 'product_image', (pct) => setUploadPct(pct));
        ids.push(res.fileId);
      }
      const updated = await supplierApi.addProductImages(editingProduct.id, ids);
      setEditingProduct(updated);
      setUploadPct(null);
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'products'] });
    } catch (err) {
      setUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleRemoveImage = async (imageId: string) => {
    if (!editingProduct) return;
    try {
      const updated = await supplierApi.removeProductImage(editingProduct.id, imageId);
      setEditingProduct(updated);
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'products'] });
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !categoryId || saveMutation.isPending) return;
    saveMutation.mutate();
  };

  const items = productsQuery.data?.items ?? [];
  const total = productsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('supplier.products.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('supplier.products.subtitle')}</p>
        </div>
        <Button icon="plus" onClick={openCreateModal}>
          {t('supplier.products.addProductAction')}
        </Button>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Card>
        <AsyncStateView
          isLoading={productsQuery.isLoading}
          error={productsQuery.error}
          isEmpty={items.length === 0}
          emptyTitle={t('supplier.products.emptyTitle')}
          onRetry={() => void productsQuery.refetch()}
        >
          {items.length === 0 ? (
            <EmptyState
              title={t('supplier.products.emptyTitle')}
              description={t('supplier.products.emptyBody')}
              action={
                <Button icon="plus" onClick={openCreateModal}>
                  {t('supplier.products.addProductAction')}
                </Button>
              }
            />
          ) : (
            <div className="space-y-4">
              <Table
                rowKey={(r) => r.id}
                rows={items}
                columns={[
                  {
                    key: 'sku',
                    header: t('supplier.products.colSku'),
                    render: (r) => (
                      <div>
                        <div className="font-mono font-bold text-ink">{r.sku}</div>
                        {r.supplierSku ? (
                          <div className="font-mono text-[11px] text-muted">{r.supplierSku}</div>
                        ) : null}
                      </div>
                    ),
                  },
                  {
                    key: 'name',
                    header: t('supplier.products.colName'),
                    render: (r) => <span className="font-semibold text-ink">{r.name}</span>,
                  },
                  {
                    key: 'cat',
                    header: t('supplier.products.colCategory'),
                    render: (r) => r.category?.name ?? '—',
                  },
                  {
                    key: 'cost',
                    header: t('supplier.products.colCostPrice'),
                    align: 'right',
                    render: (r) =>
                      formatMoney(
                        Number(r.costPrice),
                        r.currency === 'VND' ? Currency.VND : Currency.CNY,
                        i18n.language,
                      ),
                  },
                  {
                    key: 'moq',
                    header: t('supplier.products.colMoqLead'),
                    align: 'right',
                    render: (r) => `${r.moq}${r.leadTimeDays ? ` · ~${r.leadTimeDays}d` : ''}`,
                  },
                  {
                    key: 'approval',
                    header: t('supplier.products.colApproval'),
                    render: (r) =>
                      r.approved ? (
                        <Badge tone="teal">{t('supplier.products.approvedBadge')}</Badge>
                      ) : (
                        <Badge tone="orange">{t('supplier.products.pendingApprovalBadge')}</Badge>
                      ),
                  },
                  {
                    key: 'vis',
                    header: t('supplier.products.colPublicVis'),
                    render: (r) => <StatusBadge status={r.status} />,
                  },
                  {
                    key: 'actions',
                    header: t('common.actions'),
                    align: 'right',
                    render: (r) => (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => openEditModal(r)}>
                          {t('supplier.products.editProductAction')}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!r.approved && !r.visible}
                          loading={toggleVisibilityMutation.isPending}
                          onClick={() =>
                            toggleVisibilityMutation.mutate({ id: r.id, visible: !r.visible })
                          }
                        >
                          {r.visible
                            ? t('supplier.products.toggleHideAction')
                            : t('supplier.products.togglePublishAction')}
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
              <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
            </div>
          )}
        </AsyncStateView>
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingProduct
            ? t('supplier.products.modalEditTitle', { sku: editingProduct.sku })
            : t('supplier.products.modalCreateTitle')
        }
      >
        <form onSubmit={handleSave} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label={t('supplier.products.nameLabel')} required fullWidth>
              {(props) => (
                <Input {...props} value={name} onChange={(e) => setName(e.target.value)} />
              )}
            </FormField>

            <FormField label={t('supplier.products.categoryLabel')} required>
              {(props) => (
                <Select
                  {...props}
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  options={(categoriesQuery.data ?? []).map((c) => ({
                    value: c.id,
                    label: c.name,
                  }))}
                />
              )}
            </FormField>

            <FormField label={t('supplier.products.supplierSkuLabel')}>
              {(props) => (
                <Input
                  {...props}
                  value={supplierSku}
                  onChange={(e) => setSupplierSku(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.products.costPriceLabel')} required>
              {(props) => (
                <NumberInput
                  {...props}
                  currency={currency === 'VND' ? Currency.VND : Currency.CNY}
                  value={costPriceRaw}
                  onChange={setCostPriceRaw}
                />
              )}
            </FormField>

            <FormField label={t('supplier.products.currencyLabel')}>
              {(props) => (
                <Select
                  {...props}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as 'CNY' | 'VND')}
                  options={[
                    { value: 'CNY', label: 'CNY' },
                    { value: 'VND', label: 'VND' },
                  ]}
                />
              )}
            </FormField>

            <FormField label={t('supplier.products.moqLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={1}
                  value={moq}
                  onChange={(e) => setMoq(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                />
              )}
            </FormField>

            <FormField label={t('supplier.products.leadTimeLabel')}>
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={1}
                  value={leadTimeDays}
                  onChange={(e) =>
                    setLeadTimeDays(Math.max(1, Math.floor(Number(e.target.value) || 1)))
                  }
                />
              )}
            </FormField>
          </div>

          <FormField label={t('supplier.products.specSummaryLabel')}>
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                value={specSummary}
                onChange={(e) => setSpecSummary(e.target.value)}
              />
            )}
          </FormField>

          <div className="space-y-2 rounded-md border border-line p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-ink">
                {t('supplier.products.specsHeading')}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon="plus"
                onClick={() => setSpecRows((prev) => [...prev, { key: '', value: '' }])}
              >
                {t('supplier.products.addSpecRow')}
              </Button>
            </div>
            {specRows.map((row, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <div className="col-span-5">
                  <Input
                    placeholder={t('supplier.products.specKeyPlaceholder')}
                    value={row.key}
                    onChange={(e) =>
                      setSpecRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, key: e.target.value } : item,
                        ),
                      )
                    }
                  />
                </div>
                <div className="col-span-6">
                  <Input
                    placeholder={t('supplier.products.specValPlaceholder')}
                    value={row.value}
                    onChange={(e) =>
                      setSpecRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, value: e.target.value } : item,
                        ),
                      )
                    }
                  />
                </div>
                <div className="col-span-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSpecRows((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    ×
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {editingProduct ? (
            <div className="space-y-3 rounded-md border border-line p-3">
              <span className="text-xs font-bold text-ink">
                {t('supplier.products.imagesHeading')}
              </span>
              <FileUpload
                label={t('supplier.products.imagesHeading')}
                accept="image/jpeg,image/png,image/webp"
                progress={uploadPct}
                onSelectFile={(file) => void handleUploadImages([file])}
              />
              {editingProduct.images.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {editingProduct.images.map((img) => {
                    const src = resolvePublicMediaUrl(img.s3Key);
                    return (
                      <div
                        key={img.id}
                        className="relative overflow-hidden rounded border border-line bg-surface-alt p-1 text-center text-[11px]"
                      >
                        {src ? (
                          <img
                            src={src}
                            alt={editingProduct.name}
                            className="h-16 w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-16 items-center justify-center font-mono text-muted">
                            IMG
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRemoveImage(img.id)}
                          className="mt-1 text-red-700 hover:underline"
                        >
                          {t('common.delete')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={!name.trim() || !categoryId || saveMutation.isPending}
              loading={saveMutation.isPending}
            >
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
