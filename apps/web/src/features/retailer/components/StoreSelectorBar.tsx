import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { Button, Card, FormField, Input, Modal, Notice, Select, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { retailerApi, type RetailStoreItem } from '../api';

// In-memory fallback for active store selection within the SPA session (never localStorage per CLAUDE.md).
let sessionSelectedStoreId = '';

export function useRetailerActiveStore() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlStoreId = searchParams.get('store') ?? '';

  const storesQuery = useQuery({
    queryKey: ['retailer', 'my-stores'],
    queryFn: ({ signal }) => retailerApi.listMyStores(signal),
  });

  const stores: RetailStoreItem[] = storesQuery.data?.items ?? [];

  const resolvedStoreId =
    (urlStoreId && stores.some((s) => s.id === urlStoreId) ? urlStoreId : '') ||
    (sessionSelectedStoreId && stores.some((s) => s.id === sessionSelectedStoreId)
      ? sessionSelectedStoreId
      : '') ||
    (stores[0]?.id ?? '');

  useEffect(() => {
    if (resolvedStoreId) {
      sessionSelectedStoreId = resolvedStoreId;
    }
  }, [resolvedStoreId]);

  const setActiveStoreId = (nextId: string) => {
    sessionSelectedStoreId = nextId;
    const next = new URLSearchParams(searchParams);
    if (nextId) next.set('store', nextId);
    else next.delete('store');
    setSearchParams(next, { replace: true });
  };

  const activeStore = stores.find((s) => s.id === resolvedStoreId) ?? null;

  return {
    stores,
    activeStore,
    activeStoreId: resolvedStoreId,
    setActiveStoreId,
    isLoadingStores: storesQuery.isLoading,
    storesError: storesQuery.error,
    refetchStores: storesQuery.refetch,
  };
}

export function StoreSelectorBar({
  stores,
  activeStoreId,
  onSelectStore,
}: {
  stores: RetailStoreItem[];
  activeStoreId: string;
  onSelectStore: (storeId: string) => void;
}) {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [province, setProvince] = useState('');
  const [district, setDistrict] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      retailerApi.createStore({
        name: name.trim(),
        code: code.trim() ? code.trim().toUpperCase() : undefined,
        province: province.trim() || undefined,
        district: district.trim() || undefined,
        address: address.trim() || undefined,
        phone: phone.trim() || undefined,
      }),
    onSuccess: (created) => {
      setFormError(null);
      setCreateOpen(false);
      setName('');
      setCode('');
      setProvince('');
      setDistrict('');
      setAddress('');
      setPhone('');
      pushToast(t('retailer.storeSelector.createdToast'));
      void queryClient.invalidateQueries({ queryKey: ['retailer', 'my-stores'] });
      onSelectStore(created.id);
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setFormError(t('common.required'));
      return;
    }
    createMutation.mutate();
  };

  return (
    <>
      <Card className="p-4">
        {stores.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted">{t('retailer.storeSelector.emptyHint')}</p>
            <Button size="sm" icon="plus" onClick={() => setCreateOpen(true)}>
              {t('retailer.storeSelector.createAction')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[240px] flex-1 max-w-md">
              <FormField label={t('retailer.storeSelector.label')}>
                {(props) => (
                  <Select
                    {...props}
                    value={activeStoreId}
                    onChange={(e) => onSelectStore(e.target.value)}
                    options={stores.map((s) => ({
                      value: s.id,
                      label: `${s.name}${s.code ? ` (${s.code})` : ''}${s.province ? ` · ${s.province}` : ''}`,
                    }))}
                  />
                )}
              </FormField>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              icon="plus"
              onClick={() => setCreateOpen(true)}
            >
              {t('retailer.storeSelector.createAction')}
            </Button>
          </div>
        )}
      </Card>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('retailer.storeSelector.modalTitle')}
      >
        <form onSubmit={handleCreate} className="space-y-4" noValidate>
          {formError ? <Notice variant="danger">{formError}</Notice> : null}

          <FormField label={t('retailer.storeSelector.nameLabel')} required>
            {(props) => (
              <Input {...props} value={name} onChange={(e) => setName(e.target.value)} required />
            )}
          </FormField>

          <FormField label={t('retailer.storeSelector.codeLabel')}>
            {(props) => (
              <Input
                {...props}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="STR-Q1"
              />
            )}
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label={t('retailer.storeSelector.provinceLabel')}>
              {(props) => (
                <Input {...props} value={province} onChange={(e) => setProvince(e.target.value)} />
              )}
            </FormField>
            <FormField label={t('retailer.storeSelector.districtLabel')}>
              {(props) => (
                <Input {...props} value={district} onChange={(e) => setDistrict(e.target.value)} />
              )}
            </FormField>
          </div>

          <FormField label={t('retailer.storeSelector.addressLabel')}>
            {(props) => (
              <Input {...props} value={address} onChange={(e) => setAddress(e.target.value)} />
            )}
          </FormField>

          <FormField label={t('retailer.storeSelector.phoneLabel')}>
            {(props) => (
              <Input {...props} value={phone} onChange={(e) => setPhone(e.target.value)} />
            )}
          </FormField>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
