import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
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
  Metric,
  Modal,
  Notice,
  Select,
  Table,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';

import { staffApi, type StaffCrmContact } from '../api';
import { SourcingBuyerDirectory } from './SourcingBuyerDirectory';

export default function StaffNetworkCrmPage() {
  const { t } = useTranslation();
  const [service, setService] = useState(false);
  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap gap-2">
        <Button
          aria-pressed={!service}
          variant={!service ? 'primary' : 'secondary'}
          onClick={() => setService(false)}
        >
          {t('staff.crm.network')}
        </Button>
        <Button
          aria-pressed={service}
          variant={service ? 'primary' : 'secondary'}
          onClick={() => setService(true)}
        >
          {t('staff.crm.buyers')}
        </Button>
      </div>
      {service ? <SourcingBuyerDirectory /> : <ManualContacts />}
    </div>
  );
}

function ManualContacts() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [contactType, setContactType] = useState('lead');
  const [stage, setStage] = useState('NEW');
  const [followUpDate, setFollowUpDate] = useState('');
  const [pageError, setPageError] = useState<string | null>(null);

  // Activity modal
  const [activeContact, setActiveContact] = useState<StaffCrmContact | null>(null);
  const [actType, setActType] = useState<'CALL' | 'VISIT' | 'NOTE' | 'EMAIL'>('CALL');
  const [actSubject, setActSubject] = useState('');
  const [actContent, setActContent] = useState('');
  const [nextStage, setNextStage] = useState('QUALIFIED');

  const pipelineQuery = useQuery({
    queryKey: ['staff', 'crm-pipeline'],
    queryFn: ({ signal }) => staffApi.getCrmPipeline(signal),
  });

  const contactsQuery = useQuery({
    queryKey: ['staff', 'crm-contacts'],
    queryFn: ({ signal }) => staffApi.listCrmContacts({}, signal),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      staffApi.createCrmContact({
        name: name.trim(),
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        type: contactType,
        stage,
        nextFollowUpAt: followUpDate ? new Date(followUpDate).toISOString() : undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setName('');
      setPhone('');
      setEmail('');
      pushToast(t('staff.crm.contactSavedToast'));
      void queryClient.invalidateQueries({ queryKey: ['staff', 'crm-pipeline'] });
      void queryClient.invalidateQueries({ queryKey: ['staff', 'crm-contacts'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const logActivityMutation = useMutation({
    mutationFn: () => {
      if (!activeContact) throw new Error('Missing contact');
      return staffApi.logCrmActivity(activeContact.id, {
        type: actType,
        subject: actSubject.trim(),
        content: actContent.trim() || undefined,
        stage: nextStage,
      });
    },
    onSuccess: () => {
      setPageError(null);
      setActiveContact(null);
      setActSubject('');
      setActContent('');
      pushToast(t('staff.crm.activitySavedToast'));
      void queryClient.invalidateQueries({ queryKey: ['staff', 'crm-pipeline'] });
      void queryClient.invalidateQueries({ queryKey: ['staff', 'crm-contacts'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    createMutation.mutate();
  };

  const pipeline = pipelineQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('staff.crm.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('staff.crm.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      {pipeline ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Metric label="Contacts" value={String(pipeline.totals.contacts)} />
          <Metric label="Active" value={String(pipeline.totals.active)} />
          <Metric label="Won" value={String(pipeline.totals.won)} />
          <Metric label="Overdue Follow-Ups" value={String(pipeline.kpis.overdueFollowUps)} />
        </div>
      ) : null}

      <Card className="space-y-4">
        <CardHeader title={t('staff.crm.addContactTitle')} />
        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6"
          noValidate
        >
          <FormField label={t('staff.crm.nameLabel')} required>
            {(props) => <Input {...props} value={name} onChange={(e) => setName(e.target.value)} />}
          </FormField>

          <FormField label={t('staff.crm.phoneLabel')}>
            {(props) => (
              <Input {...props} value={phone} onChange={(e) => setPhone(e.target.value)} />
            )}
          </FormField>

          <FormField label={t('staff.crm.emailLabel')}>
            {(props) => (
              <Input
                {...props}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            )}
          </FormField>

          <FormField label={t('staff.crm.typeLabel')}>
            {(props) => (
              <Select
                {...props}
                value={contactType}
                onChange={(e) => setContactType(e.target.value)}
                options={[
                  { value: 'lead', label: 'Lead' },
                  { value: 'buyer', label: 'Buyer' },
                  { value: 'retailer', label: 'Retailer' },
                  { value: 'supplier', label: 'Supplier' },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('staff.crm.stageLabel')}>
            {(props) => (
              <Select
                {...props}
                value={stage}
                onChange={(e) => setStage(e.target.value)}
                options={[
                  { value: 'NEW', label: 'NEW' },
                  { value: 'CONTACTED', label: 'CONTACTED' },
                  { value: 'QUALIFIED', label: 'QUALIFIED' },
                  { value: 'PROPOSAL', label: 'PROPOSAL' },
                  { value: 'NEGOTIATION', label: 'NEGOTIATION' },
                  { value: 'WON', label: 'WON' },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('staff.crm.followUpLabel')}>
            {(props) => (
              <Input
                {...props}
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
              />
            )}
          </FormField>

          <div className="col-span-full">
            <Button
              type="submit"
              disabled={!name.trim() || createMutation.isPending}
              loading={createMutation.isPending}
            >
              {t('staff.crm.createContactAction')}
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <AsyncStateView
          isLoading={contactsQuery.isLoading}
          error={contactsQuery.error}
          onRetry={() => void contactsQuery.refetch()}
        >
          {(contactsQuery.data?.items ?? []).length === 0 ? (
            <EmptyState title={t('common.noResults')} />
          ) : (
            <Table
              rowKey={(r) => r.id}
              rows={contactsQuery.data?.items ?? []}
              columns={[
                {
                  key: 'name',
                  header: t('staff.crm.nameLabel'),
                  render: (r) => <span className="font-bold text-ink">{r.name}</span>,
                },
                {
                  key: 'type',
                  header: t('staff.crm.typeLabel'),
                  render: (r) => <Badge tone="gray">{r.type}</Badge>,
                },
                {
                  key: 'stage',
                  header: t('staff.crm.stageLabel'),
                  render: (r) => <Badge tone="teal">{r.stage}</Badge>,
                },
                {
                  key: 'contact',
                  header: t('staff.crm.phoneLabel'),
                  render: (r) => [r.phone, r.email].filter(Boolean).join(' · ') || '—',
                },
                {
                  key: 'follow',
                  header: t('staff.crm.followUpLabel'),
                  render: (r) =>
                    r.nextFollowUpAt ? formatDate(r.nextFollowUpAt, i18n.language) : '—',
                },
                {
                  key: 'actions',
                  header: t('common.actions'),
                  align: 'right',
                  render: (r) => (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setActiveContact(r);
                        setNextStage(r.stage);
                      }}
                    >
                      {t('staff.crm.logActivityAction')}
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </AsyncStateView>
      </Card>

      <Modal
        open={Boolean(activeContact)}
        onClose={() => setActiveContact(null)}
        title={activeContact ? `${t('staff.crm.logActivityAction')}: ${activeContact.name}` : ''}
      >
        <div className="space-y-4">
          <FormField label={t('staff.crm.typeLabel')}>
            {(props) => (
              <Select
                {...props}
                value={actType}
                onChange={(e) => setActType(e.target.value as 'CALL' | 'VISIT' | 'NOTE' | 'EMAIL')}
                options={[
                  { value: 'CALL', label: 'CALL' },
                  { value: 'VISIT', label: 'VISIT' },
                  { value: 'EMAIL', label: 'EMAIL' },
                  { value: 'NOTE', label: 'NOTE' },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('staff.crm.stageLabel')}>
            {(props) => (
              <Select
                {...props}
                value={nextStage}
                onChange={(e) => setNextStage(e.target.value)}
                options={[
                  { value: 'CONTACTED', label: 'CONTACTED' },
                  { value: 'QUALIFIED', label: 'QUALIFIED' },
                  { value: 'PROPOSAL', label: 'PROPOSAL' },
                  { value: 'NEGOTIATION', label: 'NEGOTIATION' },
                  { value: 'WON', label: 'WON' },
                  { value: 'LOST', label: 'LOST' },
                ]}
              />
            )}
          </FormField>

          <FormField label="Subject" required>
            {(props) => (
              <Input
                {...props}
                value={actSubject}
                onChange={(e) => setActSubject(e.target.value)}
              />
            )}
          </FormField>

          <FormField label="Notes">
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={actContent}
                onChange={(e) => setActContent(e.target.value)}
              />
            )}
          </FormField>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setActiveContact(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={!actSubject.trim() || logActivityMutation.isPending}
              loading={logActivityMutation.isPending}
              onClick={() => logActivityMutation.mutate()}
            >
              {t('common.save')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
