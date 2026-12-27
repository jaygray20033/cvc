import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  FormField,
  IconButton,
  Input,
  Notice,
  RadioGroup,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';

import { accountApi, type OrgType } from '../api';

const profileSchema = z
  .object({
    orgType: z.enum(['PERSONAL', 'BUSINESS_HOUSEHOLD', 'COMPANY']),
    displayName: z.string().trim().min(2).max(100),
    taxId: z.string().trim().optional(),
    businessRegNo: z.string().trim().optional(),
    representativeName: z.string().trim().optional(),
    address: z.string().trim().optional(),
  })
  .refine((v) => v.orgType === 'PERSONAL' || Boolean(v.taxId), {
    path: ['taxId'],
  })
  .refine((v) => v.orgType === 'PERSONAL' || Boolean(v.businessRegNo), {
    path: ['businessRegNo'],
  });

type ProfileFormValues = z.infer<typeof profileSchema>;

const bankSchema = z.object({
  bankName: z.string().trim().min(2).max(100),
  holderName: z.string().trim().min(2).max(100),
  accountNo: z
    .string()
    .trim()
    .regex(/^[0-9]{6,19}$/),
  isDefault: z.boolean().optional(),
});
type BankFormValues = z.infer<typeof bankSchema>;

const addressSchema = z.object({
  receiverName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(9).max(16),
  city: z.string().trim().min(1).max(100),
  district: z.string().trim().min(1).max(100),
  ward: z.string().trim().min(1).max(100),
  line: z.string().trim().min(1).max(255),
  isDefault: z.boolean().optional(),
});
type AddressFormValues = z.infer<typeof addressSchema>;

export default function ProfileAndBankPage() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { refreshIdentity } = useAuth();

  const profileQuery = useQuery({
    queryKey: ['me', 'profile'],
    queryFn: ({ signal }) => accountApi.getProfile(signal),
  });

  const banksQuery = useQuery({
    queryKey: ['me', 'bank-accounts'],
    queryFn: ({ signal }) => accountApi.listBankAccounts(signal),
  });

  const addressesQuery = useQuery({
    queryKey: ['me', 'addresses'],
    queryFn: ({ signal }) => accountApi.listAddresses(signal),
  });

  const profileForm = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      orgType: 'PERSONAL',
      displayName: '',
      taxId: '',
      businessRegNo: '',
      representativeName: '',
      address: '',
    },
  });

  useEffect(() => {
    if (profileQuery.data) {
      profileForm.reset({
        orgType: profileQuery.data.orgType,
        displayName: profileQuery.data.displayName,
        taxId: profileQuery.data.taxId ?? '',
        businessRegNo: profileQuery.data.businessRegNo ?? '',
        representativeName: profileQuery.data.representativeName ?? '',
        address: profileQuery.data.address ?? '',
      });
    }
  }, [profileForm, profileQuery.data]);

  const bankForm = useForm<BankFormValues>({
    resolver: zodResolver(bankSchema),
    defaultValues: { bankName: '', holderName: '', accountNo: '', isDefault: true },
  });

  const addressForm = useForm<AddressFormValues>({
    resolver: zodResolver(addressSchema),
    defaultValues: {
      receiverName: '',
      phone: '',
      city: '',
      district: '',
      ward: '',
      line: '',
      isDefault: true,
    },
  });

  const saveProfile = useMutation({
    mutationFn: (values: ProfileFormValues) =>
      accountApi.upsertProfile({
        orgType: values.orgType,
        displayName: values.displayName,
        taxId: values.taxId?.trim() || null,
        businessRegNo: values.businessRegNo?.trim() || null,
        representativeName: values.representativeName?.trim() || null,
        address: values.address?.trim() || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me', 'profile'] });
      await refreshIdentity();
      pushToast(t('account.profileSaved'));
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const addBank = useMutation({
    mutationFn: (values: BankFormValues) => accountApi.createBankAccount(values),
    onSuccess: async () => {
      bankForm.reset({ bankName: '', holderName: '', accountNo: '', isDefault: false });
      await queryClient.invalidateQueries({ queryKey: ['me', 'bank-accounts'] });
      await refreshIdentity();
      pushToast(t('account.bankAdded'));
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const removeBank = useMutation({
    mutationFn: (id: string) => accountApi.deleteBankAccount(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me', 'bank-accounts'] });
      await refreshIdentity();
      pushToast(t('account.bankDeleted'));
    },
  });

  const addAddress = useMutation({
    mutationFn: (values: AddressFormValues) => accountApi.createAddress(values),
    onSuccess: async () => {
      addressForm.reset({
        receiverName: '',
        phone: '',
        city: '',
        district: '',
        ward: '',
        line: '',
        isDefault: false,
      });
      await queryClient.invalidateQueries({ queryKey: ['me', 'addresses'] });
      pushToast(t('account.addressAdded'));
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const removeAddress = useMutation({
    mutationFn: (id: string) => accountApi.deleteAddress(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me', 'addresses'] });
      pushToast(t('account.addressDeleted'));
    },
  });

  const selectedOrgType = profileForm.watch('orgType');

  return (
    <AsyncStateView
      isLoading={profileQuery.isLoading}
      error={profileQuery.error}
      onRetry={() => void profileQuery.refetch()}
    >
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold">{t('account.profileTitle')}</h1>
          <p className="mt-1 text-xs text-muted">{t('account.profileSubtitle')}</p>
        </div>

        <Card>
          <CardHeader title={t('nav.accountProfile')} />
          <form
            onSubmit={(e) => void profileForm.handleSubmit((v) => saveProfile.mutate(v))(e)}
            className="space-y-4"
            noValidate
          >
            <RadioGroup
              name="orgType"
              legend={t('account.orgTypeLabel')}
              value={selectedOrgType}
              onChange={(val) => profileForm.setValue('orgType', val as OrgType)}
              options={[
                { value: 'PERSONAL', label: t('account.orgPersonal') },
                { value: 'BUSINESS_HOUSEHOLD', label: t('account.orgHousehold') },
                { value: 'COMPANY', label: t('account.orgCompany') },
              ]}
            />

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField
                label={t('account.displayNameLabel')}
                required
                error={profileForm.formState.errors.displayName ? t('common.required') : undefined}
              >
                {(props) => <Input {...props} {...profileForm.register('displayName')} />}
              </FormField>

              <FormField label={t('account.addressLineLabel')}>
                {(props) => <Input {...props} {...profileForm.register('address')} />}
              </FormField>

              {selectedOrgType !== 'PERSONAL' ? (
                <>
                  <FormField
                    label={t('account.taxIdLabel')}
                    required
                    error={profileForm.formState.errors.taxId ? t('common.required') : undefined}
                  >
                    {(props) => <Input {...props} {...profileForm.register('taxId')} />}
                  </FormField>

                  <FormField
                    label={t('account.businessRegNoLabel')}
                    required
                    error={
                      profileForm.formState.errors.businessRegNo ? t('common.required') : undefined
                    }
                  >
                    {(props) => <Input {...props} {...profileForm.register('businessRegNo')} />}
                  </FormField>

                  <FormField label={t('account.representativeLabel')}>
                    {(props) => (
                      <Input {...props} {...profileForm.register('representativeName')} />
                    )}
                  </FormField>
                </>
              ) : null}
            </div>

            <Button type="submit" loading={saveProfile.isPending} icon="check">
              {t('common.save')}
            </Button>
          </form>
        </Card>

        <Card>
          <CardHeader title={t('account.bankSection')} />
          <Notice variant="warning" className="mb-4">
            {t('account.bankWarning')}
          </Notice>

          {banksQuery.data && banksQuery.data.length > 0 ? (
            <ul className="mb-5 divide-y divide-line rounded-md border border-line">
              {banksQuery.data.map((bank) => (
                <li
                  key={bank.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="font-bold text-ink">
                      {bank.bankName} · ****{bank.accountNoLast4}
                    </div>
                    <div className="text-muted">{bank.holderName}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {bank.isDefault ? <Badge tone="teal">Default</Badge> : null}
                    <IconButton
                      icon="trash"
                      variant="danger"
                      size="sm"
                      aria-label={t('common.delete')}
                      onClick={() => removeBank.mutate(bank.id)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : null}

          <form
            onSubmit={(e) => void bankForm.handleSubmit((v) => addBank.mutate(v))(e)}
            className="grid grid-cols-1 gap-4 md:grid-cols-3"
            noValidate
          >
            <FormField
              label={t('account.bankNameLabel')}
              required
              error={bankForm.formState.errors.bankName ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...bankForm.register('bankName')} />}
            </FormField>
            <FormField
              label={t('account.holderNameLabel')}
              required
              error={bankForm.formState.errors.holderName ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...bankForm.register('holderName')} />}
            </FormField>
            <FormField
              label={t('account.accountNoLabel')}
              required
              error={bankForm.formState.errors.accountNo ? t('common.required') : undefined}
            >
              {(props) => (
                <Input {...props} {...bankForm.register('accountNo')} inputMode="numeric" />
              )}
            </FormField>
            <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
              <Checkbox {...bankForm.register('isDefault')} label={t('account.defaultBankLabel')} />
              <Button type="submit" variant="secondary" loading={addBank.isPending} icon="plus">
                {t('common.add')}
              </Button>
            </div>
          </form>
        </Card>

        <Card>
          <CardHeader title={t('account.addressesSection')} />
          {addressesQuery.data && addressesQuery.data.length > 0 ? (
            <ul className="mb-5 divide-y divide-line rounded-md border border-line">
              {addressesQuery.data.map((addr) => (
                <li
                  key={addr.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="font-bold text-ink">
                      {addr.receiverName} · {addr.phone}
                    </div>
                    <div className="text-muted">
                      {addr.line}, {addr.ward}, {addr.district}, {addr.city}
                    </div>
                  </div>
                  <IconButton
                    icon="trash"
                    variant="danger"
                    size="sm"
                    aria-label={t('common.delete')}
                    onClick={() => removeAddress.mutate(addr.id)}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          <form
            onSubmit={(e) => void addressForm.handleSubmit((v) => addAddress.mutate(v))(e)}
            className="grid grid-cols-1 gap-4 md:grid-cols-3"
            noValidate
          >
            <FormField
              label={t('account.receiverNameLabel')}
              required
              error={addressForm.formState.errors.receiverName ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...addressForm.register('receiverName')} />}
            </FormField>
            <FormField
              label={t('account.receiverPhoneLabel')}
              required
              error={addressForm.formState.errors.phone ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...addressForm.register('phone')} type="tel" />}
            </FormField>
            <FormField
              label={t('account.cityLabel')}
              required
              error={addressForm.formState.errors.city ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...addressForm.register('city')} />}
            </FormField>
            <FormField
              label={t('account.districtLabel')}
              required
              error={addressForm.formState.errors.district ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...addressForm.register('district')} />}
            </FormField>
            <FormField
              label={t('account.wardLabel')}
              required
              error={addressForm.formState.errors.ward ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...addressForm.register('ward')} />}
            </FormField>
            <FormField
              label={t('account.streetLabel')}
              required
              error={addressForm.formState.errors.line ? t('common.required') : undefined}
            >
              {(props) => <Input {...props} {...addressForm.register('line')} />}
            </FormField>
            <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
              <Checkbox
                {...addressForm.register('isDefault')}
                label={t('account.defaultAddressLabel')}
              />
              <Button type="submit" variant="secondary" loading={addAddress.isPending} icon="plus">
                {t('common.add')}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </AsyncStateView>
  );
}
