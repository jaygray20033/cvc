import { Currency } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  FormField,
  Input,
  Metric,
  Notice,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';

import { retailerApi } from '../api';
import { StoreSelectorBar, useRetailerActiveStore } from '../components/StoreSelectorBar';

function freshIdemKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function RetailerListingDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { stores, activeStoreId, setActiveStoreId } = useRetailerActiveStore();

  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [idemKey, setIdemKey] = useState(() => freshIdemKey('retail-reg'));
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);

  const detailQuery = useQuery({
    queryKey: ['retailer', 'listing', id],
    queryFn: ({ signal }) => retailerApi.getListingDetail(id, signal),
    enabled: Boolean(id),
  });

  const item = detailQuery.data;

  useEffect(() => {
    if (item) {
      setQuantity(Math.max(1, item.cooperationTerms.minQuantity));
    }
  }, [item]);

  const registerMutation = useMutation({
    mutationFn: () =>
      retailerApi.createRegistration(
        {
          listingId: id,
          storeId: activeStoreId,
          quantity,
          note: note.trim() || undefined,
        },
        idemKey,
      ),
    onSuccess: (created) => {
      setSubmitError(null);
      pushToast(t('retailer.catalog.registeredToast'));
      navigate(
        `/app/retailer/store?store=${encodeURIComponent(created.storeId)}&reg=${encodeURIComponent(created.id)}`,
      );
    },
    onError: (err) => {
      setIdemKey(freshIdemKey('retail-reg'));
      if (err instanceof ApiClientError) setSubmitError(err);
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeStoreId || registerMutation.isPending) return;
    registerMutation.mutate();
  };

  const currency = item?.currency || Currency.VND;
  const unitEarning = item?.retailerEarning ?? 0;
  const unitDeposit = item?.cooperationTerms.depositAmountPerUnit ?? 0;
  const maxAvailable = item?.cooperationTerms.maxQuantityAvailable ?? 1;
  const minQty = item?.cooperationTerms.minQuantity ?? 1;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/app/retailer/catalog" className="text-xs font-bold text-teal hover:underline">
          ← {t('retailer.catalog.detailBack')}
        </Link>
      </div>

      <AsyncStateView
        isLoading={detailQuery.isLoading}
        error={detailQuery.error}
        onRetry={() => void detailQuery.refetch()}
      >
        {item ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-muted">
                    {item.product.sku}
                  </span>
                  {item.product.category ? (
                    <Badge tone="gray">{item.product.category.name}</Badge>
                  ) : null}
                </div>
                <h1 className="mt-1 text-2xl font-extrabold text-ink">
                  {item.title ?? item.product.name}
                </h1>
                {item.product.spec ? (
                  <p className="mt-1 text-xs text-muted">{item.product.spec}</p>
                ) : null}
              </div>

              {item.cooperationTerms.depositRequired === true &&
              item.cooperationTerms.depositRate !== null ? (
                <Badge tone="orange">
                  {t('retailer.catalog.depositRequiredBadge', {
                    rate: Math.round(item.cooperationTerms.depositRate * 100),
                  })}
                </Badge>
              ) : item.cooperationTerms.depositRequired === false ? (
                <Badge tone="teal">{t('retailer.catalog.noDepositBadge')}</Badge>
              ) : null}
            </div>

            {item.economicsLocked ? (
              <Notice variant="warning">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{t('retailer.catalog.kycLockedNotice')}</span>
                  <Link to="/app/account/kyc">
                    <Button size="sm" variant="secondary">
                      {t('kyc.goToKyc')}
                    </Button>
                  </Link>
                </div>
              </Notice>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Metric
                label={t('retailer.catalog.shelfPriceLabel')}
                value={formatMoney(item.salePrice, currency, i18n.language)}
              />
              <Metric
                label={t('retailer.catalog.earningPerUnitLabel')}
                value={
                  item.economicsLocked || item.retailerEarning === null
                    ? t('retailer.catalog.earningLockedValue')
                    : formatMoney(item.retailerEarning, currency, i18n.language)
                }
              />
              <Metric
                label={t('retailer.catalog.remainingQtyLabel')}
                value={String(item.quantityRemaining)}
              />
              <Metric
                label={t('retailer.catalog.totalEarningPoolLabel')}
                value={
                  item.economics
                    ? formatMoney(item.economics.retailerEarningTotal, currency, i18n.language)
                    : t('retailer.catalog.earningLockedValue')
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <Card className="space-y-4 lg:col-span-6">
                <CardHeader title={t('retailer.catalog.termsCardTitle')} />
                <dl className="space-y-2.5 text-xs">
                  <div className="flex justify-between gap-2 border-b border-line/60 pb-2">
                    <dt className="text-muted">{t('retailer.catalog.campaignOriginLabel')}</dt>
                    <dd className="font-bold text-ink">
                      {item.campaign ? item.campaign.name : t('retailer.catalog.cvcStockLabel')}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-line/60 pb-2">
                    <dt className="text-muted">
                      {t('retailer.catalog.minMaxQtyLabel', {
                        min: minQty,
                        max: maxAvailable,
                      })}
                    </dt>
                    <dd className="font-bold text-ink">
                      {minQty} – {maxAvailable}
                    </dd>
                  </div>
                  {!item.economicsLocked ? (
                    <div className="flex justify-between gap-2 border-b border-line/60 pb-2">
                      <dt className="text-muted">{t('retailer.catalog.depositPerUnitLabel')}</dt>
                      <dd className="font-bold text-ink">
                        {item.cooperationTerms.depositRequired
                          ? formatMoney(unitDeposit, currency, i18n.language)
                          : t('retailer.catalog.noDepositBadge')}
                      </dd>
                    </div>
                  ) : null}
                </dl>
                <Notice variant="info">{item.cooperationTerms.note}</Notice>
              </Card>

              <div className="space-y-4 lg:col-span-6">
                <StoreSelectorBar
                  stores={stores}
                  activeStoreId={activeStoreId}
                  onSelectStore={setActiveStoreId}
                />

                <Card className="space-y-4">
                  <CardHeader title={t('retailer.catalog.registerCardTitle')} />
                  {submitError ? <Notice variant="danger">{submitError.message}</Notice> : null}

                  <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                    <FormField label={t('retailer.catalog.quantityInputLabel')} required>
                      {(props) => (
                        <Input
                          {...props}
                          type="number"
                          min={minQty}
                          max={maxAvailable}
                          value={quantity}
                          disabled={!item.canRegister}
                          onChange={(e) =>
                            setQuantity(
                              Math.max(
                                minQty,
                                Math.min(
                                  maxAvailable,
                                  Math.floor(Number(e.target.value) || minQty),
                                ),
                              ),
                            )
                          }
                        />
                      )}
                    </FormField>

                    {!item.economicsLocked ? (
                      <div className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface-alt/50 p-3 text-xs sm:grid-cols-2">
                        <div>
                          <div className="text-[11px] text-muted">
                            {t('retailer.catalog.estimatedEarningLabel')}
                          </div>
                          <div className="mt-0.5 text-sm font-extrabold text-teal">
                            {formatMoney(unitEarning * quantity, currency, i18n.language)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">
                            {t('retailer.catalog.estimatedDepositLabel')}
                          </div>
                          <div className="mt-0.5 text-sm font-extrabold text-ink">
                            {item.cooperationTerms.depositRequired
                              ? formatMoney(unitDeposit * quantity, currency, i18n.language)
                              : t('retailer.catalog.noDepositBadge')}
                          </div>
                        </div>
                      </div>
                    ) : null}

                    <FormField label={t('retailer.catalog.noteInputLabel')}>
                      {(props) => (
                        <Textarea
                          {...props}
                          rows={2}
                          value={note}
                          disabled={!item.canRegister}
                          onChange={(e) => setNote(e.target.value)}
                        />
                      )}
                    </FormField>

                    <Button
                      type="submit"
                      fullWidth
                      disabled={!item.canRegister || !activeStoreId || registerMutation.isPending}
                      loading={registerMutation.isPending}
                    >
                      {t('retailer.catalog.submitRegisterAction')}
                    </Button>
                  </form>
                </Card>
              </div>
            </div>
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
