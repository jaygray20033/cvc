import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Notice,
  NumberInput,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { RoomContractReview } from '@/features/deal-room/RoomContractReview';
import {
  type EditableTerms,
  ThreePartyDealRoomView,
} from '@/features/deal-room/ThreePartyDealRoomView';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import {
  buyerApi,
  type DealOfferItem,
  type DealRoomMemberItem,
  type DealRoomMessageItem,
} from '../api';

// In-memory unsent message buffer per Deal Room so reconnections/tab switches never drop typed text.
const unsentMessageBuffer = new Map<string, string>();

export function DealRoomWorkspace({
  roomId,
  orderCurrency,
}: {
  roomId: string;
  orderCurrency: string;
}) {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [draftText, setDraftText] = useState<string>(() => unsentMessageBuffer.get(roomId) ?? '');
  const [pendingAttachments, setPendingAttachments] = useState<UploadedFileResult[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [translatingMsgId, setTranslatingMsgId] = useState<string | null>(null);
  const [manualTransText, setManualTransText] = useState('');
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  // Offer form state
  const [translationLang, setTranslationLang] = useState('vi');
  const [offerPrice, setOfferPrice] = useState('');
  const [offerQty, setOfferQty] = useState('500');
  const [offerConditions, setOfferConditions] = useState('');
  const [counterTargetId, setCounterTargetId] = useState<string | null>(null);

  useEffect(() => {
    unsentMessageBuffer.set(roomId, draftText);
  }, [draftText, roomId]);

  const membersQuery = useQuery({
    queryKey: ['buyer', 'deal-room', roomId, 'members'],
    queryFn: ({ signal }) => buyerApi.listRoomMembers(roomId, signal),
  });

  const messagesQuery = useQuery({
    queryKey: ['buyer', 'deal-room', roomId, 'messages'],
    queryFn: ({ signal }) => buyerApi.listRoomMessages(roomId, { limit: 50 }, signal),
  });

  const offersQuery = useQuery({
    queryKey: ['buyer', 'deal-room', roomId, 'offers'],
    queryFn: ({ signal }) => buyerApi.listRoomOffers(roomId, signal),
  });

  const termsQuery = useQuery({
    queryKey: ['buyer', 'deal-room', roomId, 'terms'],
    queryFn: ({ signal }) => buyerApi.getRoomTerms(roomId, signal),
  });

  const sourceTerms =
    termsQuery.data?.snapshot ?? termsQuery.data?.lockedTerms ?? termsQuery.data?.draft;
  const currency = termsQuery.data?.currency ?? orderCurrency;
  const orderId = termsQuery.data?.orderId;

  const { connected } = useRealtimeSubscription({
    dealRoomId: roomId,
    onEvent: (event) => {
      if (event === 'message.new' || event === 'message.read' || event === 'message.translated') {
        void queryClient.invalidateQueries({
          queryKey: ['buyer', 'deal-room', roomId, 'messages'],
        });
      }
      if (
        event === 'order.status' ||
        event === 'payment.status' ||
        event === 'sample.status' ||
        event === 'message.new'
      ) {
        void queryClient.invalidateQueries({
          queryKey: ['buyer', 'deal-room', roomId, 'offers'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['buyer', 'deal-room', roomId, 'terms'],
        });
        void queryClient.invalidateQueries({ queryKey: ['buyer', 'order'] });
      }
    },
  });

  const messages: DealRoomMessageItem[] =
    messagesQuery.data?.messages ?? messagesQuery.data?.items ?? [];
  const members: DealRoomMemberItem[] = Array.isArray(membersQuery.data)
    ? membersQuery.data
    : (membersQuery.data?.members ?? membersQuery.data?.items ?? []);
  const offers: DealOfferItem[] = Array.isArray(offersQuery.data)
    ? offersQuery.data
    : (offersQuery.data?.offers ?? offersQuery.data?.items ?? []);

  const viewerRole = members.find((member) => member.userId === me?.id)?.role;
  const coordinator = viewerRole === 'sales' || viewerRole === 'admin';
  const party = viewerRole === 'buyer' || viewerRole === 'supplier';
  // Automatically mark latest message read when messages arrive
  const latestMessageId = messages[messages.length - 1]?.id;
  useEffect(() => {
    if (!latestMessageId) return;
    void buyerApi.markRoomRead(roomId, latestMessageId).catch(() => undefined);
  }, [latestMessageId, roomId]);

  const sendMessageMutation = useMutation({
    mutationFn: () =>
      buyerApi.sendRoomMessage(roomId, {
        body: draftText.trim(),
        attachmentIds:
          pendingAttachments.length > 0 ? pendingAttachments.map((f) => f.fileId) : undefined,
      }),
    onSuccess: () => {
      setDraftText('');
      unsentMessageBuffer.delete(roomId);
      setPendingAttachments([]);
      setActionError(null);
      void messagesQuery.refetch();
    },
    onError: (err) => {
      // Unsent draft stays intact so user never loses typed content on network error!
      setActionError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'MESSAGE_SEND_ERROR',
              message: t('errors.networkError'),
            }),
      );
    },
  });

  const handleAttachFile = async (file: File) => {
    setActionError(null);
    setUploadProgress(10);
    try {
      const res = await uploadPlatformFile(file, 'general', (pct) => setUploadProgress(pct));
      setPendingAttachments((prev) => [...prev, res]);
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'ATTACH_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    } finally {
      setUploadProgress(null);
    }
  };

  const handleOpenAttachment = async (attachmentId: string) => {
    try {
      const res = await buyerApi.getRoomAttachmentDownload(roomId, attachmentId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const saveManualTransMutation = useMutation({
    mutationFn: ({ messageId, text }: { messageId: string; text: string }) =>
      buyerApi.saveManualTranslation(messageId, translationLang, text),
    onSuccess: () => {
      setTranslatingMsgId(null);
      setManualTransText('');
      void messagesQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const autoTranslateMutation = useMutation({
    mutationFn: (messageId: string) =>
      buyerApi.autoTranslateMessage(messageId, i18n.language || 'vi'),
    onSuccess: () => void messagesQuery.refetch(),
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const submitOfferMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        unitPrice: Number(offerPrice),
        quantity: Number(offerQty),
        currency,
        conditions: offerConditions.trim() ? offerConditions.trim() : undefined,
      };
      if (counterTargetId) {
        return buyerApi.counterOffer(counterTargetId, payload);
      }
      return buyerApi.createRoomOffer(roomId, payload);
    },
    onSuccess: () => {
      setOfferPrice('');
      setOfferConditions('');
      setCounterTargetId(null);
      void offersQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const decideOfferMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'accept' | 'reject' }) =>
      decision === 'accept' ? buyerApi.acceptOffer(id) : buyerApi.rejectOffer(id),
    onSuccess: () => {
      void offersQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const saveTermsMutation = useMutation({
    mutationFn: (terms: EditableTerms) => buyerApi.saveRoomTerms(roomId, { terms }),
    onSuccess: () => {
      void termsQuery.refetch();
      pushToast(t('common.save'));
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const contract = termsQuery.data?.contract;
  const prepareContract = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/admin/contracts/from-owner', {
        method: 'POST',
        body: {
          ownerType: 'sourcing_order',
          ownerId: termsQuery.data?.orderId,
          locale: 'vi-en',
          autoRender: false,
        },
      }),
    onSuccess: () => void termsQuery.refetch(),
  });

  const lockTermsMutation = useMutation({
    mutationFn: () => buyerApi.lockRoomTerms(roomId),
    onSuccess: () => {
      void termsQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const currEnum = currency.toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;
  const autoTranslateEnabled = Boolean(
    messagesQuery.data?.translationConfig?.autoTranslateEnabled ??
    termsQuery.data?.translationConfig?.autoTranslateEnabled,
  );
  const termsLocked = Boolean(termsQuery.data?.locked || termsQuery.data?.lockedTerms);

  const handleMessageFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!draftText.trim()) return;
    sendMessageMutation.mutate();
  };

  return (
    <div className="space-y-6">
      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Live Chat Column */}
        <Card className="flex flex-col gap-4 lg:col-span-8">
          <CardHeader
            title={t('buyer.dealRoom.chatHeading')}
            actions={
              <Badge tone={connected ? 'teal' : 'orange'}>
                {connected ? t('buyer.dealRoom.wsOnline') : t('buyer.dealRoom.wsReconnecting')}
              </Badge>
            }
          />

          <div className="max-h-[420px] space-y-3 overflow-y-auto rounded-md border border-line bg-surface-alt/40 p-3.5">
            {messages.length === 0 ? (
              <EmptyState title={t('buyer.dealRoom.chatEmpty')} />
            ) : (
              messages.map((msg) => {
                const senderId = msg.sender?.id ?? msg.senderId;
                const senderRole =
                  members.find((m) => m.userId === senderId)?.role ?? msg.senderRole;
                const isMine = Boolean(me?.id && senderId === me.id);
                const readCount = msg.readCount ?? msg.reads?.length ?? 0;
                return (
                  <div
                    key={msg.id}
                    className={`rounded-lg border p-3 text-xs ${
                      msg.isSystem || msg.type === 'SYSTEM'
                        ? 'border-mint-strong bg-mint/50 text-ink'
                        : isMine
                          ? 'ml-6 border-teal/40 bg-surface'
                          : 'mr-6 border-line bg-surface'
                    }`}
                  >
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="font-bold text-ink">
                        {msg.sender?.name ?? msg.senderName ?? 'CVC'}{' '}
                        {senderRole && <Badge tone="gray">{t('roles.' + senderRole)}</Badge>}
                      </span>
                      <span>{formatDateTime(msg.createdAt, i18n.language)}</span>
                    </div>

                    <p className="whitespace-pre-wrap leading-relaxed text-ink">{msg.body}</p>

                    {msg.attachments && msg.attachments.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {msg.attachments.map((att) => (
                          <Button
                            key={att.id}
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleOpenAttachment(att.id)}
                          >
                            {t('buyer.dealRoom.downloadAttachment')}
                          </Button>
                        ))}
                      </div>
                    ) : null}

                    {msg.translations && msg.translations.length > 0 ? (
                      <div className="mt-2 space-y-1 border-t border-line/70 pt-2">
                        {msg.translations.map((tr) => (
                          <div key={`${msg.id}-${tr.lang}`} className="rounded bg-mint/40 p-2">
                            <div className="text-[10px] font-bold text-teal">
                              {tr.label ?? `${tr.lang.toUpperCase()} (${tr.source})`}
                            </div>
                            <div className="mt-0.5 text-ink">{tr.text}</div>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                      <span>{t('buyer.dealRoom.readByCount', { count: readCount })}</span>
                      <div className="flex items-center gap-2">
                        {autoTranslateEnabled ? (
                          <button
                            type="button"
                            onClick={() => autoTranslateMutation.mutate(msg.id)}
                            className="font-semibold text-teal hover:underline"
                          >
                            {t('buyer.dealRoom.autoTranslateAction')}
                          </button>
                        ) : null}
                        {(isMine || coordinator) && senderId ? (
                          <button
                            type="button"
                            onClick={() => {
                              setTranslatingMsgId((curr) => (curr === msg.id ? null : msg.id));
                              setManualTransText('');
                              setTranslationLang(senderRole === 'buyer' ? 'zh' : 'vi');
                            }}
                            className="font-semibold text-teal hover:underline"
                          >
                            {t('buyer.dealRoom.translateToggle')}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {translatingMsgId === msg.id ? (
                      <div className="mt-2 flex items-center gap-2 pt-1">
                        <select
                          aria-label={t('buyer.dealRoom.translateToggle')}
                          value={translationLang}
                          onChange={(e) => setTranslationLang(e.target.value)}
                        >
                          <option value="vi">
                            {new Intl.DisplayNames(['vi'], { type: 'language' }).of('vi')}
                          </option>
                          <option value="zh">中文</option>
                          <option value="en">English</option>
                        </select>
                        <Input
                          value={manualTransText}
                          onChange={(e) => setManualTransText(e.target.value)}
                          placeholder={t('buyer.dealRoom.manualTranslationLabel', {
                            lang: translationLang,
                          })}
                        />
                        <Button
                          size="sm"
                          disabled={!manualTransText.trim()}
                          loading={saveManualTransMutation.isPending}
                          onClick={() =>
                            saveManualTransMutation.mutate({
                              messageId: msg.id,
                              text: manualTransText.trim(),
                            })
                          }
                        >
                          {t('buyer.dealRoom.saveTranslation')}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={handleMessageFormSubmit} className="space-y-3">
            <Input
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder={t('buyer.dealRoom.messagePlaceholder')}
              aria-label={t('buyer.dealRoom.chatHeading')}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-[220px] flex-1">
                <FileUpload
                  label={t('buyer.dealRoom.attachButton')}
                  accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm"
                  maxSizeBytes={25 * 1024 * 1024}
                  progress={uploadProgress}
                  onSelectFile={(file) => void handleAttachFile(file)}
                />
                {pendingAttachments.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {pendingAttachments.map((f) => (
                      <Badge key={f.fileId} tone="teal">
                        {f.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>

              <Button
                type="submit"
                disabled={!draftText.trim()}
                loading={sendMessageMutation.isPending}
                iconRight="arrow"
              >
                {t('buyer.dealRoom.sendAction')}
              </Button>
            </div>
          </form>
        </Card>

        {/* Members + Terms Sidebar */}
        <div className="space-y-6 lg:col-span-4">
          <Card>
            <CardHeader title={t('buyer.dealRoom.membersHeading', { count: members.length })} />
            <ul className="space-y-2 text-xs">
              {members.map((m) => (
                <li
                  key={m.userId}
                  className="flex items-center justify-between gap-2 rounded bg-surface-alt px-3 py-2"
                >
                  <span className="truncate font-semibold text-ink">
                    {m.name ?? m.displayName ?? m.email ?? m.userId}
                  </span>
                  <Badge tone="gray">{t('roles.' + m.role)}</Badge>
                </li>
              ))}
            </ul>
          </Card>

          {termsQuery.data?.snapshot && (
            <Card className="space-y-3">
              <CardHeader title={t('buyer.orders.tabContract')} />
              {contract ? (
                <RoomContractReview
                  contract={contract}
                  roomId={roomId}
                  locale={i18n.language}
                  coordinator={coordinator}
                  readonly={!party && !coordinator}
                  refresh={() => void termsQuery.refetch()}
                />
              ) : (
                coordinator &&
                termsQuery.data.orderStatus === 'CONTRACT' && (
                  <Button
                    disabled={prepareContract.isPending}
                    onClick={() => prepareContract.mutate()}
                  >
                    {t('buyer.orders.tabContract')} · PDF (VI/EN)
                  </Button>
                )
              )}
              {prepareContract.error && (
                <Notice variant="danger">{prepareContract.error.message}</Notice>
              )}
              <CardHeader title={t('buyer.orders.tabPayments')} />
              {viewerRole === 'buyer' && orderId && (
                <Link
                  className="font-semibold text-teal underline"
                  to={`/app/buyer/orders/${orderId}?tab=payments`}
                >
                  {t('buyer.orders.tabPayments')}
                </Link>
              )}
              {termsQuery.data.payments?.map((p) => (
                <p key={p.id}>
                  {p.kind} · {p.amount} {p.currency} · <StatusBadge status={p.status} />
                </p>
              ))}
            </Card>
          )}
          {/* Deal Terms Panel */}
          <Card className="space-y-3">
            <CardHeader
              title={t('buyer.dealRoom.termsHeading')}
              actions={
                termsLocked ? (
                  <Badge tone="teal">
                    {t('buyer.dealRoom.termsLockedBadge', {
                      version:
                        termsQuery.data?.snapshot?.version ??
                        termsQuery.data?.lockedTerms?.version ??
                        1,
                    })}
                  </Badge>
                ) : (
                  <Badge tone="orange">
                    {t('buyer.dealRoom.termsDraftBadge', {
                      version: termsQuery.data?.draft?.version ?? 1,
                    })}
                  </Badge>
                )
              }
            />

            <ThreePartyDealRoomView
              key={roomId + '-' + (sourceTerms?.version ?? 0) + '-' + termsLocked}
              terms={(sourceTerms?.terms ?? {}) as EditableTerms}
              locale={i18n.language}
              readonly={termsLocked || !(coordinator || party)}
              pending={saveTermsMutation.isPending}
              onSave={(terms) => saveTermsMutation.mutate(terms)}
            />
            {!termsLocked ? (
              <div className="space-y-2 pt-2">
                <div>
                  <span>
                    {t('buyer.dealRoom.confirmationsCount', {
                      count:
                        termsQuery.data?.confirmedSides?.length ??
                        termsQuery.data?.confirmations?.length ??
                        0,
                    })}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={!party}
                    loading={lockTermsMutation.isPending}
                    onClick={() => lockTermsMutation.mutate()}
                  >
                    {t('buyer.dealRoom.lockTermsAction')}
                  </Button>
                </div>
              </div>
            ) : null}
          </Card>
        </div>
      </div>

      {/* Price Offers Table */}
      <Card className="space-y-4">
        <CardHeader title={t('buyer.dealRoom.offersHeading')} />

        {offers.length > 0 ? (
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="bg-surface-alt text-[11px] font-semibold text-muted">
                  <th scope="col" className="px-3 py-2.5">
                    {t('buyer.dealRoom.offerUnitPrice')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {t('buyer.dealRoom.offerQuantity')}
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    {t('buyer.dealRoom.offerConditions')}
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    {t('common.status')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {t('common.actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {offers.map((offer) => {
                  const isCounterpartyPending =
                    party &&
                    !termsLocked &&
                    offer.status === 'PENDING' &&
                    offer.id === offers.at(-1)?.id &&
                    Boolean(me?.id && offer.createdById !== me.id);
                  return (
                    <tr key={offer.id} className="border-t border-line/80">
                      <td className="px-3 py-2.5 font-mono font-bold text-ink">
                        {formatMoney(offer.unitPrice, currEnum, i18n.language)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {offer.quantity.toLocaleString(i18n.language)}
                      </td>
                      <td className="px-3 py-2.5 text-muted">{offer.conditions ?? '—'}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={offer.status} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {isCounterpartyPending ? (
                          <div className="inline-flex flex-wrap gap-1.5">
                            <Button
                              size="sm"
                              onClick={() =>
                                decideOfferMutation.mutate({ id: offer.id, decision: 'accept' })
                              }
                            >
                              {t('buyer.dealRoom.acceptOffer')}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setCounterTargetId(offer.id);
                                setOfferQty(String(offer.quantity));
                              }}
                            >
                              {t('buyer.dealRoom.counterOffer')}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() =>
                                decideOfferMutation.mutate({ id: offer.id, decision: 'reject' })
                              }
                            >
                              {t('buyer.dealRoom.rejectOffer')}
                            </Button>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-muted">{t('buyer.dealRoom.offersEmpty')}</p>
        )}

        {!termsLocked ? (
          <div className="grid grid-cols-1 items-end gap-3 border-t border-line pt-4 sm:grid-cols-12">
            <div className="sm:col-span-4">
              <FormField label={t('buyer.dealRoom.offerUnitPrice')}>
                {(props) => (
                  <NumberInput
                    {...props}
                    currency={currEnum}
                    value={offerPrice}
                    onChange={setOfferPrice}
                  />
                )}
              </FormField>
            </div>
            <div className="sm:col-span-2">
              <FormField label={t('buyer.dealRoom.offerQuantity')}>
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={1}
                    value={offerQty}
                    onChange={(e) => setOfferQty(e.target.value)}
                  />
                )}
              </FormField>
            </div>
            <div className="sm:col-span-4">
              <FormField label={t('buyer.dealRoom.offerConditions')}>
                {(props) => (
                  <Input
                    {...props}
                    value={offerConditions}
                    onChange={(e) => setOfferConditions(e.target.value)}
                  />
                )}
              </FormField>
            </div>
            <div className="sm:col-span-2">
              <Button
                fullWidth
                disabled={!offerPrice || Number(offerPrice) <= 0 || Number(offerQty) <= 0}
                loading={submitOfferMutation.isPending}
                onClick={() => submitOfferMutation.mutate()}
              >
                {counterTargetId
                  ? t('buyer.dealRoom.counterOffer')
                  : t('buyer.dealRoom.submitOffer')}
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
