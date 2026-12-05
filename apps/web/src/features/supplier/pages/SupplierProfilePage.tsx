import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Input,
  Notice,
  Select,
  StatusBadge,
  Table,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

import { supplierApi } from '../api';

export default function SupplierProfilePage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [pageError, setPageError] = useState<string | null>(null);

  // Legal company form state
  const [name, setName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [businessRegNo, setBusinessRegNo] = useState('');
  const [representativeName, setRepresentativeName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [province, setProvince] = useState('');
  const [country, setCountry] = useState('CN');
  const [address, setAddress] = useState('');

  // Bank account form state (F46 DoD: changing account resets verificationStatus -> PENDING)
  const [bankName, setBankName] = useState('');
  const [holderName, setHolderName] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [bankCurrency, setBankCurrency] = useState<'CNY' | 'VND'>('CNY');

  const profileQuery = useQuery({
    queryKey: ['supplier', 'profile'],
    queryFn: ({ signal }) => supplierApi.getProfile(signal),
  });

  const payoutsQuery = useQuery({
    queryKey: ['supplier', 'payouts'],
    queryFn: ({ signal }) => supplierApi.listPayouts(signal),
  });

  const profile = profileQuery.data;

  useEffect(() => {
    if (profile) {
      setName(profile.name ?? '');
      setTaxId(profile.taxId ?? '');
      setBusinessRegNo(profile.businessRegNo ?? '');
      setRepresentativeName(profile.representativeName ?? '');
      setContactName(profile.contactName ?? '');
      setContactPhone(profile.contactPhone ?? '');
      setProvince(profile.province ?? '');
      setCountry(profile.country || 'CN');
      setAddress(profile.address ?? '');
      if (profile.bankAccount) {
        setBankName(profile.bankAccount.bankName);
        setHolderName(profile.bankAccount.holderName);
        setBankCurrency(profile.bankAccount.currency === 'VND' ? 'VND' : 'CNY');
      }
    }
  }, [profile]);

  const updateProfileMutation = useMutation({
    mutationFn: () =>
      supplierApi.updateProfile({
        name: name.trim(),
        taxId: taxId.trim() || null,
        businessRegNo: businessRegNo.trim() || null,
        representativeName: representativeName.trim() || null,
        contactName: contactName.trim() || null,
        contactPhone: contactPhone.trim() || null,
        province: province.trim() || null,
        country: country.trim().toUpperCase() || 'CN',
        address: address.trim() || null,
      }),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('supplier.profile.profileSavedToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'profile'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const updateBankMutation = useMutation({
    mutationFn: () =>
      supplierApi.updateBankAccount({
        bankName: bankName.trim(),
        holderName: holderName.trim(),
        accountNo: accountNo.trim(),
        currency: bankCurrency,
      }),
    onSuccess: () => {
      setPageError(null);
      setAccountNo('');
      pushToast(t('supplier.profile.bankSavedPendingToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'profile'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const confirmPayoutMutation = useMutation({
    mutationFn: (payoutId: string) => supplierApi.confirmPayoutReceived(payoutId),
    onSuccess: () => {
      void payoutsQuery.refetch();
    },
  });

  const handleViewProof = async (payoutId: string) => {
    try {
      const { url } = await supplierApi.getPayoutProofUrl(payoutId);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleProfileSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2 || updateProfileMutation.isPending) return;
    updateProfileMutation.mutate();
  };

  const handleBankSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (
      bankName.trim().length < 2 ||
      holderName.trim().length < 2 ||
      accountNo.trim().length < 6 ||
      updateBankMutation.isPending
    ) {
      return;
    }
    updateBankMutation.mutate();
  };

  const bankStatus = profile?.bankAccount?.verificationStatus ?? 'NONE';
  const bankTone =
    bankStatus === 'VERIFIED'
      ? 'teal'
      : bankStatus === 'PENDING'
        ? 'orange'
        : bankStatus === 'REJECTED'
          ? 'red'
          : 'gray';
  const bankStatusLabel =
    bankStatus === 'VERIFIED'
      ? t('supplier.profile.statusVerified')
      : bankStatus === 'PENDING'
        ? t('supplier.profile.statusPending')
        : bankStatus === 'REJECTED'
          ? t('supplier.profile.statusRejected')
          : t('supplier.profile.statusNone');

  const payouts = payoutsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('supplier.profile.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('supplier.profile.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <AsyncStateView
        isLoading={profileQuery.isLoading}
        error={profileQuery.error}
        onRetry={() => void profileQuery.refetch()}
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="space-y-4 lg:col-span-7">
            <CardHeader title={t('supplier.profile.legalCardTitle')} />
            <form
              onSubmit={handleProfileSubmit}
              className="grid grid-cols-1 gap-4 sm:grid-cols-2"
              noValidate
            >
              <FormField label={t('supplier.profile.companyNameLabel')} required fullWidth>
                {(props) => (
                  <Input {...props} value={name} onChange={(e) => setName(e.target.value)} />
                )}
              </FormField>

              <FormField label={t('supplier.profile.taxIdLabel')}>
                {(props) => (
                  <Input {...props} value={taxId} onChange={(e) => setTaxId(e.target.value)} />
                )}
              </FormField>

              <FormField label={t('supplier.profile.businessRegLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={businessRegNo}
                    onChange={(e) => setBusinessRegNo(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.representativeLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={representativeName}
                    onChange={(e) => setRepresentativeName(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.contactNameLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.contactPhoneLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.provinceLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={province}
                    onChange={(e) => setProvince(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.countryLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    maxLength={2}
                    value={country}
                    onChange={(e) => setCountry(e.target.value.toUpperCase())}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.addressLabel')} fullWidth>
                {(props) => (
                  <Input {...props} value={address} onChange={(e) => setAddress(e.target.value)} />
                )}
              </FormField>

              <div className="col-span-full">
                <Button type="submit" loading={updateProfileMutation.isPending}>
                  {t('supplier.profile.saveProfileAction')}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-4 lg:col-span-5">
            <CardHeader title={t('supplier.profile.bankCardTitle')} />
            <Notice variant="warning">{t('supplier.profile.reverifyWarning')}</Notice>

            <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">{t('supplier.profile.verificationStatusLabel')}</span>
                <Badge tone={bankTone}>{bankStatusLabel}</Badge>
              </div>

              {profile?.bankAccount ? (
                <div className="space-y-0.5 pt-1">
                  <div className="font-bold text-ink">
                    {profile.bankAccount.bankName} ·{' '}
                    <span className="font-mono">{profile.bankAccount.accountNoMasked}</span> (
                    {profile.bankAccount.currency})
                  </div>
                  <div className="text-muted">{profile.bankAccount.holderName}</div>
                </div>
              ) : null}
            </div>

            <form onSubmit={handleBankSubmit} className="space-y-4" noValidate>
              <FormField label={t('supplier.profile.bankNameInputLabel')} required>
                {(props) => (
                  <Input
                    {...props}
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.holderNameInputLabel')} required>
                {(props) => (
                  <Input
                    {...props}
                    value={holderName}
                    onChange={(e) => setHolderName(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.accountNoInputLabel')} required>
                {(props) => (
                  <Input
                    {...props}
                    value={accountNo}
                    onChange={(e) => setAccountNo(e.target.value)}
                    autoComplete="off"
                  />
                )}
              </FormField>

              <FormField label={t('supplier.profile.currencyInputLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={bankCurrency}
                    onChange={(e) => setBankCurrency(e.target.value as 'CNY' | 'VND')}
                    options={[
                      { value: 'CNY', label: 'CNY' },
                      { value: 'VND', label: 'VND' },
                    ]}
                  />
                )}
              </FormField>

              <Button
                type="submit"
                fullWidth
                disabled={
                  bankName.trim().length < 2 ||
                  holderName.trim().length < 2 ||
                  accountNo.trim().length < 6 ||
                  updateBankMutation.isPending
                }
                loading={updateBankMutation.isPending}
              >
                {t('supplier.profile.saveBankAction')}
              </Button>
            </form>
          </Card>
        </div>
      </AsyncStateView>

      <Card className="space-y-4">
        <CardHeader title={t('supplier.profile.payoutsHeading')} />
        {payouts.length === 0 ? (
          <EmptyState title={t('supplier.profile.payoutsEmpty')} />
        ) : (
          <Table
            rowKey={(r) => r.id}
            rows={payouts}
            columns={[
              {
                key: 'no',
                header: 'No.',
                render: (r) => <span className="font-mono font-bold">{r.payoutNo}</span>,
              },
              {
                key: 'order',
                header: 'Order',
                render: (r) => r.order?.orderNo ?? '—',
              },
              {
                key: 'amount',
                header: 'Amount',
                align: 'right',
                render: (r) =>
                  formatMoney(Number(r.amount), r.currency || Currency.CNY, i18n.language),
              },
              {
                key: 'paidAt',
                header: 'Time',
                render: (r) => (r.paidAt ? formatDateTime(r.paidAt, i18n.language) : '—'),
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
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {r.status === 'COMPLETED' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleViewProof(r.id)}
                      >
                        {t('supplier.profile.viewPayoutProofAction')}
                      </Button>
                    ) : null}
                    {r.status === 'COMPLETED' && !r.confirmedAt ? (
                      <Button
                        size="sm"
                        loading={confirmPayoutMutation.isPending}
                        onClick={() => confirmPayoutMutation.mutate(r.id)}
                      >
                        {t('supplier.profile.confirmPayoutAction')}
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
