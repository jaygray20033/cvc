import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { AsyncStateView, Badge, Button, Checkbox, Modal } from '@/components/ui';
import { formatMoney } from '@/lib/format';

import { sourcingWarehouseApi } from '../sourcing-warehouse-api';
import { QuoteSource } from './QuoteSource';
import { SupplierContacts } from './SupplierContacts';
import { SupplierCooperation } from './SupplierCooperation';

export function SupplierProfile({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(1);
  const cache = useQueryClient();
  const [confirmed, setConfirmed] = useState('');
  const link = useMutation({
    mutationFn: (body: { companyId: string; creditCode: string }) =>
      sourcingWarehouseApi.linkAccount(id, body),
    onSettled: async () => {
      setConfirmed('');
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['warehouse-supplier', id] }),
        cache.invalidateQueries({ queryKey: ['warehouse-suppliers'] }),
      ]);
    },
  });
  const query = useQuery({
    queryKey: ['warehouse-supplier', id, page],
    queryFn: ({ signal }) => sourcingWarehouseApi.supplier(id, page, signal),
    gcTime: 0,
  });
  const download = useMutation({
    mutationFn: (kind: 'license' | 'card') => sourcingWarehouseApi.document(id, kind),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const s = query.data;
  const candidate = s?.candidate;
  const identity = JSON.stringify(candidate);
  return (
    <Modal open onClose={onClose} title={t('supplierDirectory.profile')} maxWidthClass="max-w-3xl">
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {s && (
          <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
            <div className="space-y-1">
              <h3 className="text-lg font-semibold">{s.legalNameZh}</h3>
              {s.displayNameVi && <p>{s.displayNameVi}</p>}
              <p>{[s.province, s.city, s.industrialCluster].filter(Boolean).join(' · ')}</p>
              <div className="flex flex-wrap gap-2">
                <Badge tone="blue">{t(`supplierDirectory.${s.account}`)}</Badge>
                <Badge tone="gray">
                  {s.legalVerificationStatus === 'VERIFIED'
                    ? t('sourcingWarehouse.verifiedBadge')
                    : s.legalVerificationStatus === 'FLAGGED'
                      ? t('sourcingWarehouse.flaggedBadge')
                      : t('sourcingWarehouse.pendingBadge')}
                </Badge>
                {s.identityReviewRequired && (
                  <Badge tone="orange">{t('cnSourcing.reviewIdentity')}</Badge>
                )}
              </div>
              <QuoteSource channel={s.firstSourceChannel} />
            </div>
            <dl className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
              {[
                [t('sourcingWarehouse.supplierUscc'), s.unifiedSocialCreditCode],
                [t('supplierDirectory.year'), s.establishedYear],
                [t('supplierDirectory.scale'), s.factoryScale],
                [t('supplierDirectory.certs'), s.certificationsSummary],
                ...(s.rights?.contacts === false
                  ? []
                  : [
                      [t('sourcingWarehouse.supplierContact'), s.supplierContactName],
                      [t('cnSourcing.contactPhoneLabel'), s.supplierContactPhone],
                      [t('sourcingWarehouse.supplierWechat'), s.supplierContactWechat],
                    ]),
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted">{label}</dt>
                  <dd>{value || '—'}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap gap-2">
              {s.rights?.contacts !== false &&
                (['license', 'card'] as const).map((kind) => (
                  <Button
                    key={kind}
                    size="sm"
                    variant="secondary"
                    disabled={
                      download.isPending || !(kind === 'license' ? s.hasLicense : s.hasCard)
                    }
                    onClick={() => download.mutate(kind)}
                  >
                    {t(`supplierDirectory.${kind}`)}
                  </Button>
                ))}
            </div>
            {download.isError && <p role="alert">{t('supplierDirectory.fileError')}</p>}
            {s.canLink &&
              (candidate ? (
                <section className="space-y-2 rounded-lg border border-line p-3">
                  <h3 className="font-semibold">{t('supplierDirectory.match')}</h3>
                  <p>
                    {candidate.name} · {candidate.creditCode}
                  </p>
                  <Checkbox
                    label={t('supplierDirectory.confirmCompany')}
                    checked={confirmed === identity}
                    disabled={link.isPending}
                    onChange={(e) => setConfirmed(e.target.checked ? identity : '')}
                  />
                  <Button
                    size="sm"
                    loading={link.isPending}
                    disabled={confirmed !== identity || link.isPending}
                    onClick={() =>
                      link.mutate({
                        companyId: candidate.companyId,
                        creditCode: candidate.creditCode,
                      })
                    }
                  >
                    {t('supplierDirectory.linkAccount')}
                  </Button>
                  {link.isError && <p role="alert">{t('supplierDirectory.linkFailed')}</p>}
                </section>
              ) : (
                <p className="text-muted">{t('supplierDirectory.noMatch')}</p>
              ))}
            <SupplierCooperation id={id} />
            {s.rights?.contacts !== false && <SupplierContacts id={id} />}
            <h3 className="font-semibold">
              {t('sourcingWarehouse.quoteCountBadge', { count: s.quoteCount })}
            </h3>
            {!s.quotes.length && <p>{t('supplierDirectory.noQuotes')}</p>}
            {s.quotes.map((q) => (
              <article key={q.id} className="space-y-1 border-t border-line pt-3">
                <h4 className="font-semibold">
                  {(i18n.language.startsWith('zh') && q.warehouseProduct.nameZh) ||
                    q.warehouseProduct.nameVi}
                </h4>
                <p>
                  {new Date(q.quotedAt).toLocaleString(i18n.language)} ·{' '}
                  {s.rights?.costs !== false &&
                    q.unitPriceCny != null &&
                    formatMoney(q.unitPriceCny, Currency.CNY, i18n.language)}{' '}
                  / {q.unit}
                </p>
                <p>
                  {t('sourcingWarehouse.colQuantity')} {q.quantity} · MOQ {q.moq}
                  {q.leadTimeDays != null &&
                    ' · ' + t('sourcingWarehouse.leadTimeDays', { days: q.leadTimeDays })}
                </p>
                {q.validUntil && (
                  <p>
                    {t('cnSourcing.validUntil')} {q.validUntil}
                  </p>
                )}
                <QuoteSource channel={q.sourceChannel} />
                {s.rights?.contacts !== false && s.rights?.costs !== false && (
                  <Link
                    className="inline-block py-2 font-semibold text-teal underline"
                    to={`/app/staff/sourcing-warehouse/${encodeURIComponent(q.warehouseProduct.id)}?quote=${encodeURIComponent(q.id)}`}
                  >
                    {t('supplierDirectory.requote')}
                  </Link>
                )}
              </article>
            ))}
            {s.quoteCount > s.limit && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  {t('common.previousPage')}
                </Button>
                <span>
                  {page} / {Math.ceil(s.quoteCount / s.limit)}
                </span>
                <Button
                  variant="secondary"
                  disabled={page * s.limit >= s.quoteCount}
                  onClick={() => setPage(page + 1)}
                >
                  {t('common.nextPage')}
                </Button>
              </div>
            )}
          </div>
        )}
      </AsyncStateView>
    </Modal>
  );
}
