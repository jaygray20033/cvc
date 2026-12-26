import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Badge, Button, FormField, Input, Select } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';

import { cnSourcingApi, type CnWarehouseSupplierOption } from '../cn-sourcing-api';
import { QuoteSource } from './QuoteSource';

type Supplier = CnWarehouseSupplierOption;
function accountKey(supplier: Supplier) {
  if (supplier.account === 'external') return 'cnSourcing.externalSupplier';
  return supplier.canUseInternal ? 'cnSourcing.registeredSupplier' : 'cnSourcing.unavailableLink';
}

export function SupplierOrigin({ supplier }: { supplier: Supplier }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1 text-xs [overflow-wrap:anywhere]">
      <Badge tone={supplier.canUseInternal ? 'teal' : 'gray'}>{t(accountKey(supplier))}</Badge>
      <div>
        {t('cnSourcing.firstSource')}
        <QuoteSource channel={supplier.firstSourceChannel} />
      </div>
    </div>
  );
}

export function CnSupplierLookup({
  selected,
  disabled,
  onSelect,
}: {
  selected?: Supplier;
  disabled: boolean;
  onSelect: (supplier?: Supplier) => void;
}) {
  const { t } = useTranslation();
  const { me, activeRole } = useAuth();
  const [search, setSearch] = useState('');
  const [q, setQuery] = useState('');
  const [account, setAccount] = useState<'linked' | 'external' | ''>('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const suppliers = useQuery({
    queryKey: ['staff', 'cn-sourcing', 'warehouse-suppliers', me?.id, activeRole, q, account],
    queryFn: ({ signal }) =>
      cnSourcingApi.searchSuppliers({ q: q || undefined, account: account || undefined }, signal),
    gcTime: 0,
    retry: false,
  });
  const items = suppliers.isError ? [] : (suppliers.data?.items ?? []);
  const match = items.find((s) => s.id === selected?.id);
  const detail = useQuery({
    queryKey: ['staff', 'cn-sourcing', 'warehouse-supplier', me?.id, activeRole, selected?.id],
    queryFn: ({ signal }) => cnSourcingApi.searchSuppliers({ id: selected?.id }, signal),
    enabled: !!selected && suppliers.isSuccess && !match,
    gcTime: 0,
    retry: false,
  });
  const current =
    match ??
    (suppliers.isSuccess && detail.isSuccess
      ? detail.data.items.find((s) => s.id === selected?.id)
      : undefined);
  // A historical supplier may not be in the first page. Keep the selection when filtering.
  useEffect(() => {
    if (
      current &&
      selected &&
      !disabled &&
      (current.account !== selected.account || current.canUseInternal !== selected.canUseInternal)
    ) {
      // Reconfirm the quote source if the company was linked or suspended while editing.
      onSelect(current);
    }
  }, [current, selected, disabled, onSelect]);
  const options = selected && !match ? [current ?? selected, ...items] : items;
  const contacts = [
    current?.supplierContactName,
    current?.supplierContactPhone,
    current?.supplierContactWechat,
  ].filter(Boolean);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      <FormField label={t('cnSourcing.searchWarehouse')}>
        {(props) => (
          <Input
            {...props}
            value={search}
            maxLength={120}
            disabled={disabled}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t('supplierDirectory.account')}>
        {(props) => (
          <Select
            {...props}
            disabled={disabled}
            value={account}
            onChange={(e) => setAccount(e.target.value as typeof account)}
            options={[
              { value: '', label: t('cnSourcing.allSuppliers') },
              { value: 'linked', label: t('supplierDirectory.linked') },
              { value: 'external', label: t('cnSourcing.externalSupplier') },
            ]}
          />
        )}
      </FormField>
      <FormField fullWidth label={t('cnSourcing.selectExistingSupplierLabel')} required>
        {(props) => (
          <Select
            {...props}
            disabled={disabled || suppliers.isPending}
            data-entry="lookup"
            value={selected?.id ?? ''}
            onChange={(e) => onSelect(options.find((s) => s.id === e.target.value))}
            options={[
              { value: '', label: t('cnSourcing.selectExistingSupplierPlaceholder') },
              ...options.map((s) => ({
                value: s.id,
                label: [s.legalNameZh, s.province, t(accountKey(s))].filter(Boolean).join(' · '),
              })),
            ]}
          />
        )}
      </FormField>
      {suppliers.isPending && <p role="status">{t('dealRoom.loading')}</p>}
      {(suppliers.isError || (!match && detail.isError)) && (
        <div role="alert">
          <p>{t('cnSourcing.lookupFailed')}</p>
          <Button
            type="button"
            size="sm"
            onClick={() => (suppliers.isError ? void suppliers.refetch() : void detail.refetch())}
          >
            {t('dealRoom.retry')}
          </Button>
        </div>
      )}
      {suppliers.isSuccess && !items.length && (
        <p className="text-xs text-muted">{t('cnSourcing.noMatches')}</p>
      )}
      {selected && (
        <div className="col-span-full space-y-2 rounded-md border border-line bg-surface p-3 text-xs [overflow-wrap:anywhere]">
          <SupplierOrigin supplier={current ?? selected} />
          {!!contacts.length && (
            <p>
              {t('cnSourcing.supplierContact')} · {contacts.join(' · ')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
