import { Role } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Drawer,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Notice,
  Pagination,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { isCustomerRole } from '@/features/auth/post-login';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime } from '@/lib/format';

import {
  inboxApi,
  type SupportAttachmentItem,
  type SupportTicketCategory,
  type SupportTicketPriority,
  type SupportTicketStatus,
} from '../inbox-api';

const PAGE_SIZE = 15;

function resolveOrdersShortcut(role: Role | string | null | undefined): string | null {
  if (role === Role.Buyer) return '/app/buyer/orders';
  if (role === Role.Supplier) return '/app/supplier/orders';
  if (role === Role.Sales || role === Role.Inspector) return '/app/staff/orders';
  if (role === Role.Admin) return '/admin/orders';
  return null;
}

export default function SharedSupportInboxPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const { activeRole } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const isAdminQueue = activeRole === Role.Admin;

  const [statusFilter, setStatusFilter] = useState<SupportTicketStatus | ''>('');
  const [priorityFilter, setPriorityFilter] = useState<SupportTicketPriority | ''>('');
  const [searchQ, setSearchQ] = useState('');
  const [page, setPage] = useState(1);

  const urlTicketId = searchParams.get('ticketId') ?? '';
  const [selectedTicketId, setSelectedTicketId] = useState<string>(urlTicketId);
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);

  // Create ticket form
  const [newSubject, setNewSubject] = useState('');
  const [newCategory, setNewCategory] = useState<SupportTicketCategory>('ORDER');
  const [newPriority, setNewPriority] = useState<SupportTicketPriority>('NORMAL');
  const [newMessage, setNewMessage] = useState('');
  const [newFiles, setNewFiles] = useState<UploadedFileResult[]>([]);
  const [newUploadPct, setNewUploadPct] = useState<number | null>(null);

  // Reply composer
  const [replyBody, setReplyBody] = useState('');
  const [replyInternal, setReplyInternal] = useState(false);
  const [replyFiles, setReplyFiles] = useState<UploadedFileResult[]>([]);
  const [replyUploadPct, setReplyUploadPct] = useState<number | null>(null);
  const [resolveNote, setResolveNote] = useState('');

  useEffect(() => {
    if (urlTicketId) setSelectedTicketId(urlTicketId);
  }, [urlTicketId]);

  const ticketsQuery = useQuery({
    queryKey: [
      'shared',
      'support-tickets',
      isAdminQueue ? 'admin' : 'mine',
      { statusFilter, priorityFilter, searchQ, page },
    ],
    queryFn: ({ signal }) =>
      isAdminQueue
        ? inboxApi.listAdminTickets(
            {
              status: statusFilter || undefined,
              priority: priorityFilter || undefined,
              q: searchQ.trim() || undefined,
              page,
              limit: PAGE_SIZE,
            },
            signal,
          )
        : inboxApi.listTickets(
            {
              status: statusFilter || undefined,
              page,
              limit: PAGE_SIZE,
            },
            signal,
          ),
  });

  const tickets = ticketsQuery.data?.items ?? [];
  const total = ticketsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    if (!selectedTicketId && tickets.length > 0) {
      setSelectedTicketId(tickets[0].id);
    }
  }, [selectedTicketId, tickets]);

  const detailQuery = useQuery({
    queryKey: [
      'shared',
      'support-ticket-detail',
      isAdminQueue ? 'admin' : 'mine',
      selectedTicketId,
    ],
    queryFn: ({ signal }) =>
      isAdminQueue
        ? inboxApi.getAdminTicket(selectedTicketId, signal)
        : inboxApi.getTicket(selectedTicketId, signal),
    enabled: Boolean(selectedTicketId),
  });

  const handleUploadAttachment = async (file: File, target: 'create' | 'reply') => {
    const current = target === 'create' ? newFiles : replyFiles;
    if (current.length >= 5) return;
    setPageError(null);
    if (target === 'create') setNewUploadPct(10);
    else setReplyUploadPct(10);

    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => {
        if (target === 'create') setNewUploadPct(pct);
        else setReplyUploadPct(pct);
      });
      if (target === 'create') setNewFiles((prev) => [...prev, uploaded]);
      else setReplyFiles((prev) => [...prev, uploaded]);
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    } finally {
      if (target === 'create') setNewUploadPct(null);
      else setReplyUploadPct(null);
    }
  };

  const createTicketMutation = useMutation({
    mutationFn: () =>
      inboxApi.createTicket({
        subject: newSubject.trim(),
        category: newCategory,
        priority: newPriority,
        message: newMessage.trim(),
        attachmentFileIds: newFiles.length > 0 ? newFiles.map((f) => f.fileId) : undefined,
      }),
    onSuccess: (created) => {
      setNewSubject('');
      setNewMessage('');
      setNewFiles([]);
      setCreateDrawerOpen(false);
      setPageError(null);
      setSelectedTicketId(created.id);
      pushToast(t('sharedInbox.support.ticketCreatedToast'));
      void ticketsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const replyMutation = useMutation({
    mutationFn: () =>
      isAdminQueue
        ? inboxApi.adminReplyTicket(selectedTicketId, {
            body: replyBody.trim(),
            internal: replyInternal,
            attachmentFileIds: replyFiles.length > 0 ? replyFiles.map((f) => f.fileId) : undefined,
          })
        : inboxApi.replyTicket(selectedTicketId, {
            body: replyBody.trim(),
            attachmentFileIds: replyFiles.length > 0 ? replyFiles.map((f) => f.fileId) : undefined,
          }),
    onSuccess: () => {
      setReplyBody('');
      setReplyFiles([]);
      setReplyInternal(false);
      setPageError(null);
      void detailQuery.refetch();
      void ticketsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const assignSelfMutation = useMutation({
    mutationFn: () => inboxApi.adminAssignTicket(selectedTicketId),
    onSuccess: () => {
      pushToast(t('sharedInbox.support.assignedToast'));
      void detailQuery.refetch();
      void ticketsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const resolveMutation = useMutation({
    mutationFn: () =>
      inboxApi.adminResolveTicket(selectedTicketId, resolveNote.trim() || undefined),
    onSuccess: () => {
      setResolveNote('');
      pushToast(t('sharedInbox.support.resolvedToast'));
      void detailQuery.refetch();
      void ticketsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleOpenAttachment = async (att: SupportAttachmentItem) => {
    try {
      const res = await inboxApi.getAttachmentDownloadUrl(selectedTicketId, att.id, isAdminQueue);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleSelectTicket = (id: string) => {
    setSelectedTicketId(id);
    const next = new URLSearchParams(searchParams);
    next.set('ticketId', id);
    setSearchParams(next, { replace: true });
  };

  const handleReplySubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!replyBody.trim() || !selectedTicketId) return;
    replyMutation.mutate();
  };

  const ordersShortcut = resolveOrdersShortcut(activeRole);
  const ticketDetail = detailQuery.data;
  const messagesRef = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const markVisible = useMutation({
    mutationFn: ({ ticketId, ids }: { ticketId: string; ids: string[] }) =>
      inboxApi.markRepliesRead(ticketId, ids),
    retry: 1,
    onSuccess: () => void client.invalidateQueries({ queryKey: ['shared', 'message-counts'] }),
  }).mutate;
  useEffect(() => {
    const list = messagesRef.current;
    if (
      !isCustomerRole(activeRole) ||
      !list ||
      !ticketDetail ||
      ticketDetail.id !== selectedTicketId ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    // A ticket can be preselected offscreen on mobile. Only acknowledge visible replies.
    const observer = new IntersectionObserver((entries) => {
      if (document.hidden) return;
      const visible = entries.filter(
        (entry) => entry.isIntersecting && entry.intersectionRect.height > 0,
      );
      const ids: string[] = [];
      for (const entry of visible) {
        const messageId = entry.target.getAttribute('data-unread-reply');
        if (messageId) ids.push(messageId);
        observer.unobserve(entry.target);
      }
      if (ids.length) markVisible({ ticketId: ticketDetail.id, ids });
    });
    const observe = () => {
      observer.disconnect();
      if (!document.hidden)
        list.querySelectorAll('[data-unread-reply]').forEach((node) => observer.observe(node));
    };
    observe();
    document.addEventListener('visibilitychange', observe);
    return () => {
      document.removeEventListener('visibilitychange', observe);
      observer.disconnect();
    };
  }, [activeRole, selectedTicketId, ticketDetail, markVisible]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">
            {isAdminQueue ? t('sharedInbox.support.adminTitle') : t('sharedInbox.support.title')}
          </h1>
          <p className="mt-1 text-xs text-muted">
            {isAdminQueue
              ? t('sharedInbox.support.adminSubtitle')
              : t('sharedInbox.support.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ordersShortcut ? (
            <Link to={ordersShortcut}>
              <Button variant="secondary" size="sm" icon="truck">
                {t('sharedInbox.support.goToDealRoomsAction')}
              </Button>
            </Link>
          ) : null}
          {!isAdminQueue ? (
            <Button size="sm" icon="plus" onClick={() => setCreateDrawerOpen(true)}>
              {t('sharedInbox.support.newTicketAction')}
            </Button>
          ) : null}
        </div>
      </div>

      <Notice variant="info">{t('sharedInbox.support.dealRoomSeparationNote')}</Notice>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Card className="grid grid-cols-1 items-end gap-4 sm:grid-cols-12">
        <div className={isAdminQueue ? 'sm:col-span-4' : 'sm:col-span-6'}>
          <FormField label={t('sharedInbox.support.statusFilterLabel')}>
            {(props) => (
              <Select
                {...props}
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as SupportTicketStatus | '');
                  setPage(1);
                }}
                options={[
                  { value: '', label: t('sharedInbox.support.statusAll') },
                  { value: 'OPEN', label: t('sharedInbox.support.statusOpen') },
                  { value: 'PENDING', label: t('sharedInbox.support.statusPending') },
                  { value: 'RESOLVED', label: t('sharedInbox.support.statusResolved') },
                ]}
              />
            )}
          </FormField>
        </div>

        {isAdminQueue ? (
          <>
            <div className="sm:col-span-3">
              <FormField label={t('sharedInbox.support.priorityLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={priorityFilter}
                    onChange={(e) => {
                      setPriorityFilter(e.target.value as SupportTicketPriority | '');
                      setPage(1);
                    }}
                    options={[
                      { value: '', label: t('sharedInbox.support.priorityAll') },
                      { value: 'URGENT', label: 'URGENT' },
                      { value: 'HIGH', label: 'HIGH' },
                      { value: 'NORMAL', label: 'NORMAL' },
                      { value: 'LOW', label: 'LOW' },
                    ]}
                  />
                )}
              </FormField>
            </div>
            <div className="sm:col-span-5">
              <FormField label={t('sharedInbox.support.searchLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    type="search"
                    value={searchQ}
                    onChange={(e) => {
                      setSearchQ(e.target.value);
                      setPage(1);
                    }}
                    placeholder={t('sharedInbox.support.searchPlaceholder')}
                  />
                )}
              </FormField>
            </div>
          </>
        ) : null}
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left pane: Ticket list */}
        <div className="space-y-4 lg:col-span-5">
          <AsyncStateView
            isLoading={ticketsQuery.isLoading}
            error={ticketsQuery.error}
            onRetry={() => void ticketsQuery.refetch()}
          >
            {tickets.length === 0 ? (
              <EmptyState
                title={t('sharedInbox.support.emptyTitle')}
                description={t('sharedInbox.support.emptyDesc')}
                action={
                  !isAdminQueue ? (
                    <Button size="sm" icon="plus" onClick={() => setCreateDrawerOpen(true)}>
                      {t('sharedInbox.support.newTicketAction')}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <Card className="p-0 overflow-hidden">
                  <ul className="divide-y divide-line text-xs">
                    {tickets.map((tk) => {
                      const active = tk.id === selectedTicketId;
                      return (
                        <li
                          key={tk.id}
                          className={
                            active
                              ? 'bg-mint/40'
                              : 'bg-surface transition-colors hover:bg-surface-alt/60'
                          }
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectTicket(tk.id)}
                            className="w-full space-y-1.5 p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-[11px] font-bold text-teal">
                                {tk.ticketNo}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <Badge tone={tk.priority === 'URGENT' ? 'red' : 'gray'}>
                                  {tk.priority}
                                </Badge>
                                <StatusBadge status={tk.status} />
                              </div>
                            </div>
                            <div className="line-clamp-1 font-bold text-ink">{tk.subject}</div>
                            {isAdminQueue ? (
                              <div className="text-[11px] text-muted">
                                {tk.user?.email ?? tk.guestEmail ?? '—'}
                              </div>
                            ) : null}
                            <div className="flex items-center justify-between text-[11px] text-muted">
                              <span>{tk.category}</span>
                              <span>{formatDateTime(tk.lastMessageAt, i18n.language)}</span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </Card>

                <Pagination page={page} totalPages={totalPages} onPageChange={(p) => setPage(p)} />
              </>
            )}
          </AsyncStateView>
        </div>

        {/* Right pane: Selected ticket thread */}
        <div className="lg:col-span-7">
          {!selectedTicketId ? (
            <Card>
              <EmptyState title={t('sharedInbox.support.selectTicketPrompt')} />
            </Card>
          ) : (
            <AsyncStateView
              isLoading={detailQuery.isLoading}
              error={detailQuery.error}
              onRetry={() => void detailQuery.refetch()}
            >
              {ticketDetail ? (
                <Card className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-teal">
                          {ticketDetail.ticketNo}
                        </span>
                        <StatusBadge status={ticketDetail.status} />
                        <Badge tone="gray">{ticketDetail.category}</Badge>
                        <Badge tone={ticketDetail.priority === 'URGENT' ? 'red' : 'blue'}>
                          {ticketDetail.priority}
                        </Badge>
                      </div>
                      <h2 className="mt-1.5 text-base font-extrabold text-ink">
                        {ticketDetail.subject}
                      </h2>
                      {isAdminQueue ? (
                        <div className="mt-1 text-xs text-muted">
                          {t('sharedInbox.support.requesterLabel')}:{' '}
                          <span className="font-semibold text-ink">
                            {ticketDetail.user?.email ??
                              ticketDetail.guestEmail ??
                              ticketDetail.guestName ??
                              '—'}
                          </span>
                          {' · '}
                          {t('sharedInbox.support.assigneeLabel')}:{' '}
                          <span className="font-semibold text-ink">
                            {ticketDetail.assignedTo?.email ?? t('sharedInbox.support.unassigned')}
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {isAdminQueue && ticketDetail.status !== 'RESOLVED' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={assignSelfMutation.isPending}
                          onClick={() => assignSelfMutation.mutate()}
                        >
                          {t('sharedInbox.support.claimTicketAction')}
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  {ticketDetail.status === 'RESOLVED' && ticketDetail.resolutionNote ? (
                    <Notice variant="info">
                      <strong>{t('sharedInbox.support.resolutionLabel')}:</strong>{' '}
                      {ticketDetail.resolutionNote}
                    </Notice>
                  ) : null}

                  <div
                    ref={messagesRef}
                    className="max-h-[420px] space-y-3 overflow-y-auto rounded-md bg-surface-alt/60 p-3"
                  >
                    {ticketDetail.messages.map((msg) => (
                      <div
                        key={msg.id}
                        data-unread-reply={
                          msg.ownerUnread && msg.fromStaff && !msg.internal ? msg.id : undefined
                        }
                        className={
                          msg.internal
                            ? 'rounded-lg border border-amber-400/60 bg-amber-50/70 p-3 dark:bg-amber-950/30'
                            : msg.fromStaff
                              ? 'rounded-lg border border-teal/30 bg-mint/35 p-3'
                              : 'rounded-lg border border-line bg-surface p-3'
                        }
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-2 font-bold text-ink">
                            <span>
                              {msg.fromStaff
                                ? t('sharedInbox.support.senderCvc')
                                : (msg.author?.email ?? t('sharedInbox.support.senderUser'))}
                            </span>
                            {msg.internal ? (
                              <Badge tone="orange">
                                {t('sharedInbox.support.internalNoteBadge')}
                              </Badge>
                            ) : null}
                          </div>
                          <span className="text-muted">
                            {formatDateTime(msg.createdAt, i18n.language)}
                          </span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-ink">
                          {msg.body}
                        </p>

                        {msg.attachments && msg.attachments.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {msg.attachments.map((att, idx) => (
                              <Button
                                key={att.id}
                                type="button"
                                size="sm"
                                variant="secondary"
                                icon="download"
                                onClick={() => void handleOpenAttachment(att)}
                              >
                                {t('sharedInbox.support.attachmentChip', { index: idx + 1 })} (
                                {Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {/* Reply composer */}
                  <form
                    onSubmit={handleReplySubmit}
                    className="space-y-3 border-t border-line pt-3"
                  >
                    <FormField label={t('sharedInbox.support.replyLabel')}>
                      {(props) => (
                        <Textarea
                          {...props}
                          rows={3}
                          value={replyBody}
                          onChange={(e) => setReplyBody(e.target.value)}
                          placeholder={t('sharedInbox.support.replyPlaceholder')}
                        />
                      )}
                    </FormField>

                    <div className="space-y-2">
                      <FileUpload
                        label={t('sharedInbox.support.attachmentsLabel')}
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        progress={replyUploadPct}
                        onSelectFile={(file) => void handleUploadAttachment(file, 'reply')}
                      />
                      {replyFiles.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {replyFiles.map((f) => (
                            <Badge key={f.fileId} tone="teal">
                              <Icon name="file" size={12} />
                              <span className="max-w-[160px] truncate">{f.name}</span>
                              <button
                                type="button"
                                className="ml-1 font-bold"
                                onClick={() =>
                                  setReplyFiles((prev) => prev.filter((x) => x.fileId !== f.fileId))
                                }
                              >
                                ×
                              </button>
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {isAdminQueue ? (
                        <Checkbox
                          checked={replyInternal}
                          onChange={(e) => setReplyInternal(e.target.checked)}
                          label={t('sharedInbox.support.internalNoteToggle')}
                        />
                      ) : (
                        <span className="text-[11px] text-muted">
                          {t('sharedInbox.support.reopenHint')}
                        </span>
                      )}

                      <Button
                        type="submit"
                        size="sm"
                        disabled={!replyBody.trim()}
                        loading={replyMutation.isPending}
                      >
                        {replyInternal
                          ? t('sharedInbox.support.saveInternalNoteAction')
                          : t('sharedInbox.support.sendReplyAction')}
                      </Button>
                    </div>
                  </form>

                  {/* Admin Resolve Box */}
                  {isAdminQueue && ticketDetail.status !== 'RESOLVED' ? (
                    <div className="space-y-2 rounded-md border border-line bg-surface-alt/50 p-3">
                      <CardHeader title={t('sharedInbox.support.resolveSectionTitle')} />
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input
                          value={resolveNote}
                          onChange={(e) => setResolveNote(e.target.value)}
                          placeholder={t('sharedInbox.support.resolveNotePlaceholder')}
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          icon="check"
                          loading={resolveMutation.isPending}
                          onClick={() => resolveMutation.mutate()}
                        >
                          {t('sharedInbox.support.resolveAction')}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </Card>
              ) : null}
            </AsyncStateView>
          )}
        </div>
      </div>

      {/* Create Ticket Drawer */}
      <Drawer
        open={createDrawerOpen}
        onClose={() => setCreateDrawerOpen(false)}
        title={t('sharedInbox.support.newTicketModalTitle')}
      >
        <div className="space-y-4">
          <FormField label={t('sharedInbox.support.categoryLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as SupportTicketCategory)}
                options={[
                  { value: 'ORDER', label: t('sharedInbox.support.catOrder') },
                  { value: 'PAYMENT', label: t('sharedInbox.support.catPayment') },
                  { value: 'SHIPPING', label: t('sharedInbox.support.catShipping') },
                  { value: 'ACCOUNT', label: t('sharedInbox.support.catAccount') },
                  { value: 'OTHER', label: t('sharedInbox.support.catOther') },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('sharedInbox.support.priorityLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as SupportTicketPriority)}
                options={[
                  { value: 'NORMAL', label: 'NORMAL' },
                  { value: 'HIGH', label: 'HIGH' },
                  { value: 'URGENT', label: 'URGENT' },
                  { value: 'LOW', label: 'LOW' },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('sharedInbox.support.subjectLabel')} required>
            {(props) => (
              <Input
                {...props}
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                placeholder={t('sharedInbox.support.subjectPlaceholder')}
              />
            )}
          </FormField>

          <FormField label={t('sharedInbox.support.messageLabel')} required>
            {(props) => (
              <Textarea
                {...props}
                rows={4}
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                placeholder={t('sharedInbox.support.messagePlaceholder')}
              />
            )}
          </FormField>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-ink">
              {t('sharedInbox.support.attachmentsLabel')}
            </div>
            <FileUpload
              label={t('sharedInbox.support.attachmentsLabel')}
              accept="image/jpeg,image/png,image/webp,application/pdf"
              progress={newUploadPct}
              onSelectFile={(file) => void handleUploadAttachment(file, 'create')}
            />
            {newFiles.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {newFiles.map((f) => (
                  <Badge key={f.fileId} tone="teal">
                    <span className="max-w-[160px] truncate">{f.name}</span>
                    <button
                      type="button"
                      className="ml-1 font-bold"
                      onClick={() =>
                        setNewFiles((prev) => prev.filter((x) => x.fileId !== f.fileId))
                      }
                    >
                      ×
                    </button>
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateDrawerOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={newSubject.trim().length < 3 || newMessage.trim().length < 2}
              loading={createTicketMutation.isPending}
              onClick={() => createTicketMutation.mutate()}
            >
              {t('sharedInbox.support.submitTicketAction')}
            </Button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
