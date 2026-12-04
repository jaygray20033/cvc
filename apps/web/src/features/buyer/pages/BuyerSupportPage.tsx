import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Input,
  Notice,
  StatusBadge,
  Textarea,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { buyerApi } from '../api';

export default function BuyerSupportPage() {
  const { t, i18n } = useTranslation();

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [error, setError] = useState<ApiClientError | null>(null);

  const ticketsQuery = useQuery({
    queryKey: ['buyer', 'support-tickets'],
    queryFn: ({ signal }) => buyerApi.listSupportTickets({ page: 1, limit: 20 }, signal),
  });

  const detailQuery = useQuery({
    queryKey: ['buyer', 'support-ticket', activeTicketId],
    queryFn: ({ signal }) => buyerApi.getSupportTicket(activeTicketId!, signal),
    enabled: Boolean(activeTicketId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      buyerApi.createSupportTicket({
        subject: subject.trim(),
        category: 'ORDER',
        message: message.trim(),
      }),
    onSuccess: (created) => {
      setSubject('');
      setMessage('');
      setError(null);
      setActiveTicketId(created.id);
      void ticketsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setError(err);
    },
  });

  const replyMutation = useMutation({
    mutationFn: () => buyerApi.replySupportTicket(activeTicketId!, replyText.trim()),
    onSuccess: () => {
      setReplyText('');
      setError(null);
      void detailQuery.refetch();
      void ticketsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setError(err);
    },
  });

  const tickets = ticketsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('buyer.supportPage.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('buyer.supportPage.subtitle')}</p>
      </div>

      {error ? <Notice variant="danger">{error.message}</Notice> : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="space-y-3 lg:col-span-5">
          <CardHeader title={t('buyer.supportPage.newTicketHeading')} />
          <FormField label={t('buyer.supportPage.subjectLabel')} required>
            {(props) => (
              <Input {...props} value={subject} onChange={(e) => setSubject(e.target.value)} />
            )}
          </FormField>
          <FormField label={t('buyer.supportPage.messageLabel')} required>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            )}
          </FormField>
          <Button
            size="sm"
            disabled={subject.trim().length < 3 || message.trim().length < 2}
            loading={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            {t('buyer.supportPage.createAction')}
          </Button>
        </Card>

        <Card className="space-y-4 lg:col-span-7">
          <AsyncStateView
            isLoading={ticketsQuery.isLoading}
            error={ticketsQuery.error}
            onRetry={() => void ticketsQuery.refetch()}
          >
            {tickets.length === 0 ? (
              <EmptyState title={t('buyer.supportPage.empty')} />
            ) : (
              <ul className="divide-y divide-line text-xs">
                {tickets.map((tk) => (
                  <li key={tk.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTicketId((curr) => (curr === tk.id ? null : tk.id))}
                        className="text-left font-bold text-ink hover:text-teal"
                      >
                        <span className="font-mono">{tk.ticketNo}</span> — {tk.subject}
                      </button>
                      <StatusBadge status={tk.status} />
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      {formatDateTime(tk.lastMessageAt, i18n.language)}
                    </div>

                    {activeTicketId === tk.id && detailQuery.data ? (
                      <div className="mt-3 space-y-2 rounded-md bg-surface-alt p-3">
                        {(detailQuery.data.messages ?? []).map((msg) => (
                          <div key={msg.id} className="rounded border border-line bg-surface p-2">
                            <div className="text-[10px] font-bold text-teal">
                              {msg.fromStaff ? 'CVC' : 'You'}
                            </div>
                            <div className="mt-0.5 whitespace-pre-wrap text-ink">{msg.body}</div>
                          </div>
                        ))}
                        <div className="flex gap-2 pt-1">
                          <Input
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            placeholder={t('buyer.supportPage.replyPlaceholder')}
                          />
                          <Button
                            size="sm"
                            disabled={!replyText.trim()}
                            loading={replyMutation.isPending}
                            onClick={() => replyMutation.mutate()}
                          >
                            {t('buyer.supportPage.replyAction')}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </AsyncStateView>
        </Card>
      </div>
    </div>
  );
}
