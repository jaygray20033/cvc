import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Button, Input, Select } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { FilePreview } from '@/features/shared/FilePreview';
import { formatMoney } from '@/lib/format';

import { cnSourcingApi, type CnWarehouseSupplierOption } from '../cn-sourcing-api';
import { sourcingWarehouseApi as api, type SupplierProfile } from '../sourcing-warehouse-api';
import { SupplierCooperation } from './SupplierCooperation';

type Directory = { q: string; account: string; page: number; selected: string };
const tabs = ['overview', 'files', 'products', 'history'] as const;
const box = 'space-y-2 rounded-lg border border-line bg-surface p-3';

function Pager({ page, count, set }: { page: number; count: number; set: (page: number) => void }) {
  const { t } = useTranslation();
  return count > 1 ? (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={page <= 1} onClick={() => set(page - 1)}>
        {t('common.previousPage')}
      </Button>
      {page} / {count}
      <Button size="sm" disabled={page >= count} onClick={() => set(page + 1)}>
        {t('common.nextPage')}
      </Button>
    </div>
  ) : null;
}

type Picking = {
  pick?: (supplier: CnWarehouseSupplierOption, name?: string) => void;
  find?: (id: string, name?: string) => number;
};
export function CnWarehouse({
  state,
  change,
  pick,
  find,
}: Picking & {
  state: Directory;
  change: (next: Directory) => void;
}) {
  const { t } = useTranslation();
  const { me, activeRole } = useAuth();
  const { q, account, page, selected } = state;
  const [term, setTerm] = useState(q);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(q), 300);
    return () => clearTimeout(timer);
  }, [q]);
  const list = useQuery({
    queryKey: ['cn-directory', me?.id, activeRole, term, account, page],
    gcTime: 0,
    retry: false,
    enabled: term === q && !selected,
    queryFn: ({ signal }) => api.suppliers({ q: term.trim(), account, page, limit: 8 }, signal),
  });
  return (
    <section
      data-testid="cn-directory"
      className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]"
    >
      {selected ? (
        <Profile
          pick={pick}
          find={find}
          key={selected}
          id={selected}
          back={() => change({ ...state, selected: '' })}
        />
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
            <Input
              type="search"
              aria-label={t('cnLibrary.search')}
              placeholder={t('cnLibrary.search')}
              maxLength={120}
              value={q}
              onChange={(e) => change({ ...state, q: e.target.value, page: 1 })}
            />
            <Select
              aria-label={t('supplierDirectory.account')}
              value={account}
              onChange={(e) => change({ ...state, account: e.target.value, page: 1 })}
              options={['', 'linked', 'external'].map((value) => ({
                value,
                label: value
                  ? t('supplierDirectory.' + value)
                  : t('supplierDirectory.all') + ' · TTH',
              }))}
            />
          </div>
          <AsyncStateView
            isLoading={list.isLoading || term !== q}
            error={list.error}
            onRetry={() => void list.refetch()}
            isEmpty={list.data?.total === 0}
            emptyTitle={t('supplierDirectory.empty')}
          >
            {list.data && term === q && (
              <>
                <p className="text-xs text-muted">
                  {t('supplierDirectory.totalLabel')} · {list.data.total}
                </p>
                <ul className="grid gap-2 md:grid-cols-2">
                  {list.data.items.map((s) => (
                    <li key={s.id} className={box}>
                      <button
                        type="button"
                        className="w-full text-left font-semibold text-teal hover:underline [overflow-wrap:anywhere]"
                        onClick={() => change({ ...state, selected: s.id })}
                      >
                        {s.legalNameZh}
                      </button>
                      <p>{s.displayNameVi}</p>
                      <p className="text-xs text-muted">
                        {[s.province, s.city, t('supplierDirectory.' + s.account)]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </li>
                  ))}
                </ul>
                <Pager
                  page={page}
                  count={Math.ceil(list.data.total / 8)}
                  set={(next) => change({ ...state, page: next })}
                />
              </>
            )}
          </AsyncStateView>
        </>
      )}
    </section>
  );
}

function Video({ url }: { url?: string | null }) {
  const { t } = useTranslation();
  return url && /^https?:\/\//i.test(url) ? (
    <a className="block text-teal underline" href={url} target="_blank" rel="noopener noreferrer">
      {t('cnLibrary.video')}
    </a>
  ) : null;
}

function Overview({ s }: { s: SupplierProfile }) {
  const { t } = useTranslation();
  const fields = [
    ['sourcingWarehouse.supplierUscc', s.unifiedSocialCreditCode],
    ['cnCompany.type', s.companyType ? t('cnCompany.' + s.companyType) : null],
    ['cnCompany.legalNameEn', s.legalNameEn],
    ['cnCompany.mainProducts', s.mainProducts],
    ['cnCompany.companyAddress', s.companyAddress],
    ['supplierDirectory.year', s.establishedYear],
    ['supplierDirectory.scale', s.factoryScale],
    ...(s.rights.contacts
      ? [
          ['sourcingWarehouse.supplierContact', s.supplierContactName],
          ['cnSourcing.contactPhoneLabel', s.supplierContactPhone],
          ['sourcingWarehouse.supplierWechat', s.supplierContactWechat],
        ]
      : []),
  ] as const;
  return (
    <div className={box}>
      <p>
        {[s.displayNameVi, s.province, s.city, s.industrialCluster].filter(Boolean).join(' · ')}
      </p>
      <p>
        {t(
          s.legalVerificationStatus === 'VERIFIED'
            ? 'sourcingWarehouse.verifiedBadge'
            : s.legalVerificationStatus === 'FLAGGED'
              ? 'sourcingWarehouse.flaggedBadge'
              : 'sourcingWarehouse.pendingBadge',
        )}
      </p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{t(String(label))}</dt>
            <dd>{value || '—'}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Profile({ id, back, pick, find }: Picking & { id: string; back: () => void }) {
  const { me, activeRole } = useAuth();
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<(typeof tabs)[number]>('overview');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['cn-library', me?.id, activeRole, id, page],
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => api.supplier(id, page, signal),
  });
  const lookup = useQuery({
    queryKey: ['cn-draft-supplier', me?.id, activeRole, id],
    queryFn: ({ signal }) => cnSourcingApi.searchSuppliers({ id }, signal),
    enabled: !!pick,
    gcTime: 0,
    retry: false,
  });
  const supplier = lookup.data?.items.find((row) => row.id === id);
  const add = (name = '') => {
    if (!pick) return null;
    const hit = find?.(id, name) ?? -1;
    return (
      <Button
        type="button"
        size="sm"
        data-testid="cn-pick"
        disabled={!supplier}
        onClick={() => supplier && pick(supplier, name)}
      >
        {hit < 0 ? t('cnCards.pick') : t('cnCards.view', { n: hit + 1 })}
      </Button>
    );
  };
  const s = query.data;
  const lib = s?.library;
  const base = '/api/v1/staff/sourcing-warehouse/suppliers/' + encodeURIComponent(id);
  const preview = (file: string, label: string) => (
    <FilePreview
      key={file}
      expandMedia
      label={label}
      endpoint={base + '/media/' + encodeURIComponent(file)}
    />
  );
  const products = tab === 'products';
  return (
    <>
      <Button variant="soft" size="sm" onClick={back}>
        ← {t('cnLibrary.back')}
      </Button>
      <div className="flex flex-wrap gap-1">
        {tabs.map((k) => (
          <Button
            size="sm"
            key={k}
            aria-pressed={tab === k}
            variant={tab === k ? 'soft' : 'secondary'}
            onClick={() => {
              setTab(k);
              setPage(1);
            }}
          >
            {t('cnLibrary.' + k)}
          </Button>
        ))}
      </div>
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {s && (
          <>
            <h3 className="font-bold">
              {s.legalNameZh} · {t('supplierDirectory.' + s.account)}
            </h3>
            {(!s.rights.contacts || !s.rights.costs) && <p>{t('cnLibrary.restricted')}</p>}
            {pick && lookup.isError && (
              <AsyncStateView
                isLoading={false}
                error={lookup.error}
                onRetry={() => void lookup.refetch()}
              >
                {null}
              </AsyncStateView>
            )}
            {tab === 'overview' && (
              <>
                <Overview s={s} />
                {add()}
              </>
            )}
            {tab === 'files' && (
              <div className={box}>
                <p>
                  {t('supplierDirectory.certs')} ·{' '}
                  {[s.certificationsSummary, lib?.certificates].filter(Boolean).join(' · ') || '—'}
                </p>
                {s.rights.contacts && s.hasLicense && (
                  <FilePreview
                    expandMedia
                    label={t('supplierDirectory.license')}
                    endpoint={base + '/documents/license'}
                  />
                )}
                {s.rights.contacts && s.hasCard && (
                  <FilePreview
                    expandMedia
                    label={t('supplierDirectory.card')}
                    endpoint={base + '/documents/card'}
                  />
                )}
                {s.rights.contacts &&
                  s.rights.costs &&
                  s.quotes.map((q) =>
                    q.companyFiles?.length ? (
                      <section key={q.id} className="space-y-2 [overflow-wrap:anywhere]">
                        <p>
                          {q.warehouseProduct.nameZh || q.warehouseProduct.nameVi} ·{' '}
                          {q.quotedAt.slice(0, 10)}
                        </p>
                        {q.companyFiles.map((file) =>
                          preview(file.id, t('cnCompany.' + file.group) + ' · ' + file.name),
                        )}
                      </section>
                    ) : null,
                  )}
                {lib?.media.map(
                  (m) =>
                    m.type !== 'VIDEO' && m.fileId && preview(m.fileId, t('cnLibrary.' + m.type)),
                )}
              </div>
            )}
            {products && (
              <>
                <Video url={lib?.videoUrl} />
                {lib?.media
                  .filter((m) => m.type === 'VIDEO')
                  .map((m, index) => (
                    <div key={index}>
                      <Video url={m.videoUrl} />
                      {m.fileId && preview(m.fileId, t('cnLibrary.VIDEO'))}
                    </div>
                  ))}
                {lib?.products.map((p) => (
                  <article key={p.sku} className={box}>
                    <strong>
                      {p.name} · {p.supplierSku || p.sku}
                    </strong>
                    {add(p.name)}
                    <p>{p.spec}</p>
                    {p.specs.map((spec, i) => (
                      <p key={i}>
                        {spec.key} · {spec.value}
                      </p>
                    ))}
                    <p>{p.certificationInfo}</p>
                    <Video url={p.videoUrl} />
                    {p.images.map((file) => preview(file, p.name))}
                  </article>
                ))}
              </>
            )}
            {(products || tab === 'history') && (
              <>
                {!s.quoteCount && (!products || !lib?.total) && (
                  <p>{t('supplierDirectory.noQuotes')}</p>
                )}
                {s.quotes.map(({ warehouseProduct: p, ...q }) => (
                  <article key={q.id} className={box}>
                    <strong>{p.nameZh || p.nameVi}</strong>
                    {products && add(p.nameZh || p.nameVi)}
                    <p>
                      {new Date(q.quotedAt).toLocaleDateString(i18n.language)} · {q.quantity}{' '}
                      {q.unit} · MOQ {q.moq}
                    </p>
                    {s.rights.costs && q.unitPriceCny && (
                      <p className="font-bold text-teal">
                        {formatMoney(q.unitPriceCny, Currency.CNY, i18n.language)} / {q.unit}
                      </p>
                    )}
                    {products && (
                      <>
                        {p.specs.map((v, i) => (
                          <p key={i}>
                            {v.labelZh || v.labelVi} · {v.valueZh || v.valueVi} {v.unit}
                          </p>
                        ))}
                        {q.quoteAttachmentFileIds.map((file) =>
                          preview(file, p.nameZh || p.nameVi),
                        )}
                      </>
                    )}
                  </article>
                ))}
                <Pager
                  page={page}
                  count={Math.ceil(
                    Math.max(s.quoteCount, products ? (lib?.total ?? 0) : 0) / s.limit,
                  )}
                  set={setPage}
                />
              </>
            )}
            {tab === 'history' && (
              <>
                {s.rights.contacts && s.rights.costs && (
                  <div className={box}>
                    <strong>{t('cnLibrary.review')}</strong>
                    <p className="whitespace-pre-wrap">{s.assessment || '—'}</p>
                  </div>
                )}
                <SupplierCooperation id={id} />
              </>
            )}
          </>
        )}
      </AsyncStateView>
    </>
  );
}
