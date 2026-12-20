import { Currency } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import {
  AsyncStateView,
  Badge,
  type BadgeTone,
  Button,
  Card,
  CardHeader,
  Chart,
  Checkbox,
  FormField,
  Input,
  Metric,
  Notice,
  Table,
  type TableColumn,
  useToast,
} from '@/components/ui';
import { formatMoney } from '@/lib/format';

import {
  sourcingWarehouseApi,
  type SourcingWarehouseHistoryPoint,
  type SourcingWarehouseProductListItem,
  type SourcingWarehouseReQuoteResponse,
  type SourcingWarehouseSupplier,
} from '../sourcing-warehouse-api';
import { QuoteSource } from './QuoteSource';
import { SupplierDirectory } from './SupplierDirectory';
import { WarehouseReport } from './WarehouseReport';

function verificationTone(status: string): BadgeTone {
  if (status === 'VERIFIED') return 'teal';
  if (status === 'FLAGGED') return 'red';
  return 'orange';
}

function formatDateTime(value: string | Date | null | undefined, locale: string): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}

export default function SourcingWarehousePage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'products' | 'directory' | 'report'>('products');
  const { productId } = useParams<{ productId?: string }>();
  const [params] = useSearchParams();
  const quoteId = params.get('quote');
  if (productId)
    return (
      <SourcingWarehouseDetail
        key={productId + ':' + quoteId}
        productId={productId}
        quoteId={quoteId}
      />
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button
          aria-pressed={tab === 'products'}
          variant={tab === 'products' ? 'primary' : 'secondary'}
          onClick={() => setTab('products')}
        >
          {t('supplierDirectory.products')}
        </Button>
        <Button
          aria-pressed={tab === 'directory'}
          variant={tab === 'directory' ? 'primary' : 'secondary'}
          onClick={() => setTab('directory')}
        >
          {t('supplierDirectory.title')}
        </Button>
        <Button
          aria-pressed={tab === 'report'}
          variant={tab === 'report' ? 'primary' : 'secondary'}
          onClick={() => setTab('report')}
        >
          {t('supplierDirectory.report')}
        </Button>
      </div>
      {tab === 'report' ? (
        <WarehouseReport />
      ) : tab === 'directory' ? (
        <SupplierDirectory />
      ) : (
        <SourcingWarehouseList />
      )}
    </div>
  );
}

function SourcingWarehouseList() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchDraft, setSearchDraft] = useState('');
  const [review, setReview] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ['sourcing-warehouse', search, page, review],
    queryFn: ({ signal }) =>
      sourcingWarehouseApi.searchProducts({ q: search, page, limit: 20, review }, signal),
  });

  const items = query.data?.items ?? [];
  const totals = useMemo(
    () => ({
      products: query.data?.total ?? 0,
      suppliers: items.reduce((sum, item) => sum + item.supplierCount, 0),
      quotes: items.reduce((sum, item) => sum + item.quoteCount, 0),
    }),
    [items, query.data?.total],
  );

  const columns: TableColumn<SourcingWarehouseProductListItem>[] = [
    {
      key: 'product',
      header: t('sourcingWarehouse.colProduct'),
      render: (row) => (
        <div className="space-y-1">
          <div className="font-semibold text-ink">{row.nameZh || row.nameVi}</div>
          {row.nameZh ? <div className="text-[11px] text-muted">{row.nameVi}</div> : null}
        </div>
      ),
      sortValue: (row) => row.nameZh || row.nameVi,
    },
    {
      key: 'category',
      header: t('sourcingWarehouse.colCategory'),
      render: (row) =>
        row.category ? row.category.nameZh || row.category.name : t('sourcingWarehouse.noCategory'),
      sortValue: (row) => row.category?.nameZh ?? row.category?.name ?? '',
    },
    {
      key: 'suppliers',
      header: t('sourcingWarehouse.colSuppliers'),
      align: 'right',
      render: (row) => row.supplierCount,
      sortValue: (row) => row.supplierCount,
    },
    {
      key: 'quotes',
      header: t('sourcingWarehouse.colQuotes'),
      align: 'right',
      render: (row) => row.quoteCount,
      sortValue: (row) => row.quoteCount,
    },
    {
      key: 'latest',
      header: t('sourcingWarehouse.colLatestPrice'),
      align: 'right',
      render: (row) =>
        row.latestQuote?.unitPriceCny != null ? (
          <div className="space-y-0.5">
            <div className="font-semibold text-ink">
              {formatMoney(row.latestQuote.unitPriceCny, Currency.CNY, i18n.language)}
            </div>
            <div className="text-[11px] text-muted">
              {row.latestQuote.quantity.toLocaleString(i18n.language)} {row.latestQuote.unit}
            </div>
          </div>
        ) : (
          '—'
        ),
      sortValue: (row) => Number(row.latestQuote?.unitPriceCny ?? 0),
    },
    {
      key: 'updated',
      header: t('sourcingWarehouse.colUpdated'),
      render: (row) => formatDateTime(row.updatedAt, i18n.language),
      sortValue: (row) => new Date(row.updatedAt).getTime(),
    },
    {
      key: 'actions',
      header: t('sourcingWarehouse.colActions'),
      align: 'right',
      render: (row) => (
        <Button
          size="sm"
          variant="secondary"
          icon="eye"
          onClick={() => navigate(`/app/staff/sourcing-warehouse/${row.id}`)}
        >
          {t('sourcingWarehouse.openProductAction')}
        </Button>
      ),
    },
  ];

  function onSearch(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setSearch(searchDraft.trim());
  }

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-teal">
          {t('sourcingWarehouse.pageEyebrow')}
        </div>
        <h1 className="text-xl font-semibold text-ink">{t('sourcingWarehouse.pageTitle')}</h1>
        <h2 className="sr-only">{t('sourcingWarehouse.listTitle')}</h2>
        <p className="max-w-3xl text-sm text-muted">{t('sourcingWarehouse.pageSubtitle')}</p>
      </header>

      <Card>
        <form onSubmit={onSearch} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <FormField label={t('sourcingWarehouse.searchLabel')} className="flex-1">
            {(control) => (
              <Input
                {...control}
                value={searchDraft}
                placeholder={t('sourcingWarehouse.searchPlaceholder')}
                onChange={(event) => setSearchDraft(event.target.value)}
              />
            )}
          </FormField>
          <Button type="submit" icon="search">
            {t('sourcingWarehouse.searchAction')}
          </Button>
        </form>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={review}
            onChange={(e) => {
              setReview(e.target.checked);
              setPage(1);
            }}
          />
          {t('cnSourcing.reviewOnly')}
        </label>
      </Card>

      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        isEmpty={!query.isLoading && items.length === 0}
        emptyTitle={t('sourcingWarehouse.listEmptyTitle')}
        onRetry={() => void query.refetch()}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Metric
            label={t('sourcingWarehouse.kpiProducts')}
            value={totals.products}
            icon="box"
            hint={t('sourcingWarehouse.kpiProductsHint')}
          />
          <Metric
            label={t('sourcingWarehouse.kpiSuppliers')}
            value={totals.suppliers}
            icon="factory"
            hint={t('sourcingWarehouse.kpiSuppliersHint')}
          />
          <Metric
            label={t('sourcingWarehouse.kpiQuotePoints')}
            value={totals.quotes}
            icon="chart"
            hint={t('sourcingWarehouse.kpiQuotePointsHint')}
          />
        </div>

        <Card>
          <CardHeader
            title={t('sourcingWarehouse.listTitle')}
            subtitle={t('sourcingWarehouse.listSubtitle', { total: query.data?.total ?? 0 })}
          />
          <Table
            columns={columns}
            rows={items}
            rowKey={(row) => row.id}
            caption={t('sourcingWarehouse.listTitle')}
            emptyTitle={t('sourcingWarehouse.listEmptyTitle')}
            pageSize={12}
          />
        </Card>
        <p className="text-[11px] text-muted">{t('sourcingWarehouse.listEmptyDesc')}</p>
      </AsyncStateView>

      {query.data && query.data.total > query.data.limit ? (
        <div className="flex items-center justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon="chevronLeft"
            disabled={page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            {t('common.previousPage')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={page * query.data.limit >= query.data.total}
            onClick={() => setPage((current) => current + 1)}
          >
            {t('common.nextPage')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function SourcingWarehouseDetail({
  productId,
  quoteId,
}: {
  productId: string;
  quoteId: string | null;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const query = useQuery({
    queryKey: ['sourcing-warehouse-product', productId],
    queryFn: ({ signal }) => sourcingWarehouseApi.getProduct(productId, signal),
  });

  const detail = query.data;
  const [quantity, setQuantity] = useState('');
  const [selectedSupplierIds, setSelectedSupplierIds] = useState<string[]>([]);
  const [requestId, setRequestId] = useState('');
  const [dispatchToCn, setDispatchToCn] = useState(false);

  useEffect(() => {
    if (!detail) return;
    const selected = quoteId
      ? detail.priceHistory.find((item) => item.quoteId === quoteId)
      : undefined;
    setSelectedSupplierIds((current) =>
      current.length > 0
        ? current
        : quoteId
          ? selected
            ? [selected.supplierId]
            : []
          : detail.suppliers.slice(0, 10).map((supplier) => supplier.id),
    );
    setQuantity((current) => {
      if (current) return current;
      const latest = selected ?? detail.priceHistory[detail.priceHistory.length - 1];
      return String(latest?.quantity ?? 100);
    });
  }, [detail, quoteId]);

  const reQuote = useMutation({
    mutationFn: () =>
      sourcingWarehouseApi.reQuote({
        productId,
        quantity: Number(quantity),
        unit: detail?.product.defaultUnit,
        supplierIds: selectedSupplierIds,
        requestId: requestId.trim() || undefined,
        dispatchToCn,
      }),
    onSuccess: (result) => {
      pushToast(t('sourcingWarehouse.requoteSuccessToast', { count: result.targets.length }));
    },
    onError: (error) => {
      pushToast(
        error instanceof Error ? error.message : t('sourcingWarehouse.requoteErrorToast'),
        'error',
      );
    },
  });

  function onRequote(event: FormEvent) {
    event.preventDefault();
    if (selectedSupplierIds.length === 0) {
      pushToast(t('sourcingWarehouse.selectAtLeastOne'), 'error');
      return;
    }
    const parsed = Number(quantity);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 100_000_000) {
      pushToast(t('sourcingWarehouse.invalidQuantity'), 'error');
      return;
    }
    reQuote.mutate();
  }

  function toggleSupplier(supplierId: string) {
    setSelectedSupplierIds((current) =>
      current.includes(supplierId)
        ? current.filter((id) => id !== supplierId)
        : [...current, supplierId],
    );
  }

  async function copyMessage(message: string) {
    try {
      await navigator.clipboard.writeText(message);
      pushToast(t('sourcingWarehouse.copiedToast'));
    } catch {
      pushToast(t('sourcingWarehouse.copyFailedToast'), 'error');
    }
  }

  return (
    <div className="space-y-6">
      <Button
        variant="ghost"
        size="sm"
        icon="arrowLeft"
        onClick={() => navigate('/app/staff/sourcing-warehouse')}
      >
        {t('sourcingWarehouse.backToWarehouse')}
      </Button>

      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {detail ? (
          <div className="space-y-6">
            <header className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-teal">
                {detail.product.category?.nameZh ||
                  detail.product.category?.name ||
                  t('sourcingWarehouse.noCategory')}
              </div>
              <h1 className="text-xl font-semibold text-ink">
                {detail.product.nameZh || detail.product.nameVi}
              </h1>
              <h2 className="sr-only">{t('sourcingWarehouse.pageTitle')}</h2>
              {detail.product.nameZh ? (
                <p className="text-sm text-muted">{detail.product.nameVi}</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Badge tone="blue">
                  {t('sourcingWarehouse.supplierCountBadge', {
                    count: detail.summary.supplierCount,
                  })}
                </Badge>
                <Badge tone="gray">
                  {t('sourcingWarehouse.quoteCountBadge', { count: detail.summary.quoteCount })}
                </Badge>
                {detail.summary.unitPriceRangeCny ? (
                  <Badge tone="teal">
                    {t('sourcingWarehouse.priceRangeBadge', {
                      min: formatMoney(
                        detail.summary.unitPriceRangeCny.min,
                        Currency.CNY,
                        i18n.language,
                      ),
                      max: formatMoney(
                        detail.summary.unitPriceRangeCny.max,
                        Currency.CNY,
                        i18n.language,
                      ),
                    })}
                  </Badge>
                ) : null}
              </div>
            </header>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader
                  title={t('sourcingWarehouse.productSpecsTitle')}
                  subtitle={t('sourcingWarehouse.productSpecsSubtitle')}
                />
                {detail.product.specifications.length === 0 ? (
                  <p className="text-xs text-muted">{t('sourcingWarehouse.productSpecsEmpty')}</p>
                ) : (
                  <dl className="space-y-2">
                    {detail.product.specifications.map((spec) => (
                      <div key={spec.key} className="flex justify-between gap-4 text-xs">
                        <dt className="text-muted">{spec.labelZh || spec.labelVi}</dt>
                        <dd className="text-right font-medium text-ink">
                          {spec.valueZh || spec.valueVi}
                          {spec.unit ? ` ${spec.unit}` : ''}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </Card>

              <Card>
                <CardHeader
                  title={t('sourcingWarehouse.productImagesTitle')}
                  subtitle={t('sourcingWarehouse.productImagesSubtitle', {
                    count: detail.product.imageFileIds.length,
                  })}
                />
                {detail.product.imageFileIds.length === 0 ? (
                  <p className="text-xs text-muted">{t('sourcingWarehouse.productImagesEmpty')}</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {detail.product.imageFileIds.map((fileId) => (
                      <li
                        key={fileId}
                        className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-muted"
                      >
                        <Icon name="camera" size={12} />
                        <span className="font-mono">{fileId}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            <Card>
              <CardHeader
                title={t('sourcingWarehouse.historyTitle')}
                subtitle={t('sourcingWarehouse.historySubtitle')}
              />
              {detail.rights?.costs === false ? (
                '—'
              ) : detail.priceHistory.length === 0 ? (
                <p className="text-xs text-muted">{t('sourcingWarehouse.historyEmpty')}</p>
              ) : (
                <div className="space-y-4">
                  <Chart
                    kind="line"
                    title={t('sourcingWarehouse.historyChartTitle')}
                    data={detail.priceHistory.map((point) => ({
                      label: `${formatDateTime(point.quotedAt, i18n.language)} · ${point.quantity}`,
                      value: Number(point.unitPriceCny),
                    }))}
                  />
                  <HistoryTable points={detail.priceHistory} locale={i18n.language} />
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title={t('sourcingWarehouse.suppliersTitle')}
                subtitle={t('sourcingWarehouse.suppliersSubtitle', {
                  count: detail.suppliers.length,
                })}
              />
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {detail.suppliers.map((supplier) => (
                  <SupplierCard
                    key={supplier.id}
                    supplier={supplier}
                    locale={i18n.language}
                    selected={selectedSupplierIds.includes(supplier.id)}
                    onToggle={() => toggleSupplier(supplier.id)}
                  />
                ))}
              </div>
            </Card>

            {detail.rights?.contacts !== false && detail.rights?.costs !== false && (
              <Card>
                <CardHeader
                  title={t('sourcingWarehouse.requoteTitle')}
                  subtitle={t('sourcingWarehouse.requoteSubtitle')}
                />
                <form onSubmit={onRequote} className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-2">
                    <FormField
                      label={t('sourcingWarehouse.requoteQuantityLabel')}
                      hint={t('sourcingWarehouse.requoteQuantityHint')}
                      required
                    >
                      {(control) => (
                        <Input
                          {...control}
                          type="number"
                          min={1}
                          value={quantity}
                          onChange={(event) => setQuantity(event.target.value)}
                        />
                      )}
                    </FormField>
                    <FormField
                      label={t('sourcingWarehouse.requoteRequestLabel')}
                      hint={t('sourcingWarehouse.requoteRequestHint')}
                    >
                      {(control) => (
                        <Input
                          {...control}
                          value={requestId}
                          required={dispatchToCn}
                          placeholder={t('sourcingWarehouse.requoteRequestPlaceholder')}
                          onChange={(event) => setRequestId(event.target.value)}
                        />
                      )}
                    </FormField>
                  </div>

                  <Checkbox
                    checked={dispatchToCn}
                    label={t('sourcingWarehouse.requoteDispatchLabel')}
                    onChange={(event) => setDispatchToCn(event.target.checked)}
                  />

                  <Notice variant="info" title={t('sourcingWarehouse.requoteReuseTitle')}>
                    {t('sourcingWarehouse.requoteReuseBody', {
                      specs: detail.product.specifications.length,
                      images: detail.product.imageFileIds.length,
                    })}
                  </Notice>

                  <Button type="submit" icon="refresh" loading={reQuote.isPending}>
                    {t('sourcingWarehouse.reQuoteAction')}
                  </Button>
                </form>

                {reQuote.data ? (
                  <ReQuoteResult
                    result={reQuote.data}
                    onCopy={(message) => void copyMessage(message)}
                  />
                ) : null}
              </Card>
            )}
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}

function HistoryTable({
  points,
  locale,
}: {
  points: SourcingWarehouseHistoryPoint[];
  locale: string;
}) {
  const { t } = useTranslation();
  const columns: TableColumn<SourcingWarehouseHistoryPoint>[] = [
    {
      key: 'quotedAt',
      header: t('sourcingWarehouse.colQuotedAt'),
      render: (row) => formatDateTime(row.quotedAt, locale),
      sortValue: (row) => new Date(row.quotedAt).getTime(),
    },
    {
      key: 'supplier',
      header: t('sourcingWarehouse.colSupplier'),
      render: (row) => (
        <>
          {row.supplierNameZh}
          <QuoteSource channel={row.sourceChannel} note={row.sourceNote} />
          {row.validUntil && (
            <p>
              {t('cnSourcing.validUntil')} {row.validUntil}
            </p>
          )}
        </>
      ),
      sortValue: (row) => row.supplierNameZh,
    },
    {
      key: 'quantity',
      header: t('sourcingWarehouse.colQuantity'),
      align: 'right',
      render: (row) => `${row.quantity.toLocaleString(locale)} ${row.unit}`,
      sortValue: (row) => row.quantity,
    },
    {
      key: 'unitPrice',
      header: t('sourcingWarehouse.colUnitPrice'),
      align: 'right',
      render: (row) => formatMoney(row.unitPriceCny, Currency.CNY, locale),
      sortValue: (row) => Number(row.unitPriceCny),
    },
    {
      key: 'leadTime',
      header: t('sourcingWarehouse.colLeadTime'),
      align: 'right',
      render: (row) =>
        row.leadTimeDays
          ? t('sourcingWarehouse.leadTimeDays', { days: row.leadTimeDays })
          : t('sourcingWarehouse.noLeadTime'),
      sortValue: (row) => row.leadTimeDays ?? 9999,
    },
    {
      key: 'terms',
      header: t('sourcingWarehouse.colIncoterms'),
      render: (row) =>
        `${row.incoterms} · ${row.taxIncluded ? t('sourcingWarehouse.taxIncluded') : t('sourcingWarehouse.taxExcluded')}`,
      sortValue: (row) => row.incoterms,
    },
  ];

  return (
    <Table
      columns={columns}
      rows={points}
      rowKey={(row) => row.quoteId}
      caption={t('sourcingWarehouse.historyTitle')}
      emptyTitle={t('sourcingWarehouse.historyEmpty')}
      pageSize={10}
    />
  );
}

function SupplierCard({
  supplier,
  locale,
  selected,
  onToggle,
}: {
  supplier: SourcingWarehouseSupplier;
  locale: string;
  selected: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const verificationLabel =
    supplier.legalVerificationStatus === 'VERIFIED'
      ? t('sourcingWarehouse.verifiedBadge')
      : supplier.legalVerificationStatus === 'FLAGGED'
        ? t('sourcingWarehouse.flaggedBadge')
        : t('sourcingWarehouse.pendingBadge');

  return (
    <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
      <Checkbox
        checked={selected}
        label={<span className="font-semibold text-ink">{supplier.legalNameZh}</span>}
        onChange={onToggle}
      />
      {supplier.identityReviewRequired && (
        <Badge tone="orange">{t('cnSourcing.reviewIdentity')}</Badge>
      )}
      <div className="text-xs">
        {t('cnSourcing.firstSource')}
        <QuoteSource channel={supplier.firstSourceChannel} />
      </div>
      {supplier.displayNameVi ? (
        <div className="text-[11px] text-muted">{supplier.displayNameVi}</div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={verificationTone(supplier.legalVerificationStatus)}>{verificationLabel}</Badge>
        {supplier.province ? <Badge tone="gray">{supplier.province}</Badge> : null}
        <Badge tone="blue">
          {t('sourcingWarehouse.quoteCountBadge', { count: supplier.quoteCount })}
        </Badge>
      </div>
      <dl className="space-y-1 text-[11px] text-muted">
        {supplier.unifiedSocialCreditCode ? (
          <div className="flex justify-between gap-3">
            <dt>{t('sourcingWarehouse.supplierUscc')}</dt>
            <dd className="font-mono text-ink">{supplier.unifiedSocialCreditCode}</dd>
          </div>
        ) : null}
        {supplier.supplierContactWechat ? (
          <div className="flex justify-between gap-3">
            <dt>{t('sourcingWarehouse.supplierWechat')}</dt>
            <dd className="font-mono text-ink">{supplier.supplierContactWechat}</dd>
          </div>
        ) : null}
        {supplier.supplierContactName ? (
          <div className="flex justify-between gap-3">
            <dt>{t('sourcingWarehouse.supplierContact')}</dt>
            <dd className="text-ink">{supplier.supplierContactName}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-3">
          <dt>{t('sourcingWarehouse.supplierLastQuote')}</dt>
          <dd className="text-ink">
            {supplier.latestQuote.unitPriceCny == null
              ? '—'
              : formatMoney(supplier.latestQuote.unitPriceCny, Currency.CNY, locale)}
          </dd>
        </div>
      </dl>
      {supplier.source1688Url ? (
        <a
          href={supplier.source1688Url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-teal hover:underline"
        >
          <Icon name="link" size={12} />
          {t('sourcingWarehouse.supplier1688Link')}
        </a>
      ) : null}
    </div>
  );
}

function ReQuoteResult({
  result,
  onCopy,
}: {
  result: SourcingWarehouseReQuoteResponse;
  onCopy: (message: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 space-y-3 border-t border-line pt-4" data-testid="requote-result">
      <h3 className="text-sm font-semibold text-ink">
        {t('sourcingWarehouse.requoteResultTitle')}
      </h3>
      <p className="text-xs text-muted">
        {t('sourcingWarehouse.requoteResultSummary', {
          count: result.targets.length,
          quantity: result.quantity,
          unit: result.unit,
          specs: result.specificationCount,
          images: result.imageFileIds.length,
        })}
      </p>
      {result.dispatchedTaskId ? (
        <Notice variant="info" title={t('sourcingWarehouse.requoteDispatchedTitle')}>
          {t('sourcingWarehouse.requoteDispatchedBody', {
            taskId: result.dispatchedTaskId,
            team: result.dispatchedTeamCode ?? '',
          })}
        </Notice>
      ) : null}
      <div className="space-y-3">
        {result.targets.map((target) => (
          <div key={target.supplierId} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">{target.supplierNameZh}</span>
              <Button
                size="sm"
                variant="secondary"
                icon="copy"
                onClick={() => onCopy(target.messageZh)}
              >
                {t('sourcingWarehouse.copyMessageAction')}
              </Button>
            </div>
            <pre className="whitespace-pre-wrap rounded-md bg-black/5 p-2 text-[11px] leading-relaxed text-ink">
              {target.messageZh}
            </pre>
            <details>
              <summary className="cursor-pointer text-[11px] font-medium text-teal">
                {t('sourcingWarehouse.showViMessage')}
              </summary>
              <pre className="mt-2 whitespace-pre-wrap rounded-md bg-black/5 p-2 text-[11px] leading-relaxed text-ink">
                {target.messageVi}
              </pre>
            </details>
          </div>
        ))}
      </div>
    </div>
  );
}
