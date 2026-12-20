import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  Badge,
  Button,
  Card,
  CardHeader,
  FormField,
  Input,
  Notice,
  NumberInput,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { RoomContractReview } from '@/features/deal-room/RoomContractReview';
import { RoomConversation } from '@/features/deal-room/RoomConversation';
import { RoomSupport, useRoomSupport } from '@/features/deal-room/RoomSupport';
import {
  type EditableTerms,
  ThreePartyDealRoomView,
} from '@/features/deal-room/ThreePartyDealRoomView';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import { buyerApi, type DealOfferItem, type DealRoomMemberItem } from '../api';

export function DealRoomWorkspace({
  roomId,
  orderCurrency,
}: {
  roomId: string;
  orderCurrency: string;
}) {
  const { t, i18n } = useTranslation();
  const { me, activeRole } = useAuth();
  const support = useRoomSupport(roomId);
  const isSales = activeRole === 'sales';
  const chatting = !isSales || (!support.state.isError && !!support.state.data?.canLeave);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  // Offer form state
  const [offerPrice, setOfferPrice] = useState('');
  const [offerQty, setOfferQty] = useState('500');
  const [offerConditions, setOfferConditions] = useState('');
  const [counterTargetId, setCounterTargetId] = useState<string | null>(null);

  const membersQuery = useQuery({
    queryKey: ['buyer', 'deal-room', roomId, 'members'],
    queryFn: ({ signal }) => buyerApi.listRoomMembers(roomId, signal),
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
    dealRoomId: chatting ? roomId : null,
    onReady: () => {
      void queryClient.invalidateQueries({ queryKey: ['room-support', roomId] });
      void queryClient.invalidateQueries({ queryKey: ['conversation', roomId] });
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'deal-room', roomId] });
    },
    onEvent: (event) => {
      if (event === 'support.changed' || event === 'order.status') {
        void queryClient.invalidateQueries({ queryKey: ['room-support', roomId] });
        void queryClient.invalidateQueries({ queryKey: ['buyer', 'deal-room', roomId, 'members'] });
      }
      if (event === 'message.new' || event === 'message.read' || event === 'message.translated') {
        void queryClient.invalidateQueries({
          queryKey: ['conversation', roomId],
        });
        if (event === 'message.new')
          void queryClient.invalidateQueries({
            queryKey: ['buyer', 'deal-room', roomId, 'members'],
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

  const members: DealRoomMemberItem[] = Array.isArray(membersQuery.data)
    ? membersQuery.data
    : (membersQuery.data?.members ?? membersQuery.data?.items ?? []);
  const offers: DealOfferItem[] = Array.isArray(offersQuery.data)
    ? offersQuery.data
    : (offersQuery.data?.offers ?? offersQuery.data?.items ?? []);

  const viewerRole = isSales ? 'sales' : members.find((member) => member.userId === me?.id)?.role;
  const coordinator = viewerRole === 'sales' || viewerRole === 'admin';
  const party = viewerRole === 'buyer' || viewerRole === 'supplier';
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
  const termsLocked = Boolean(termsQuery.data?.locked || termsQuery.data?.lockedTerms);

  return (
    <div className="space-y-6">
      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(240px,28%)]">
        <div className="min-w-0 space-y-3">
          <RoomSupport key={roomId} support={support} />
          {chatting && (
            <RoomConversation
              key={roomId + '-' + me?.id + (isSales ? support.state.data?.callId : '')}
              accountId={me?.id}
              roomId={roomId}
              connected={connected}
              coordinator={coordinator}
              showSupportTemplate={
                activeRole === 'buyer' &&
                viewerRole === 'buyer' &&
                support.state.isSuccess &&
                support.state.data.state === 'idle'
              }
            />
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader title={t('buyer.dealRoom.membersHeading', { count: members.length })} />
            <ul className="space-y-2 text-xs">
              {members.map((m) => (
                <li
                  key={m.userId}
                  className="flex items-center justify-between gap-2 rounded bg-surface-alt px-3 py-2"
                >
                  <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
                    {m.name ?? m.displayName ?? t('roles.' + m.role)}
                  </span>
                  <Badge tone="gray">{t('roles.' + m.role)}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <details className="min-w-0 rounded-lg border border-line bg-surface p-3">
        <summary className="cursor-pointer font-bold text-teal">
          {t('dealRoom.dealDetails')} · {t('buyer.dealRoom.termsHeading')}
        </summary>
        <div className="mt-4 grid min-w-0 gap-4">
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
                  {t('dealRoom.state.' + p.kind, { defaultValue: p.kind })} ·{' '}
                  {formatMoney(p.amount, p.currency === 'CNY' ? 'CNY' : 'VND', i18n.language)} ·{' '}
                  <StatusBadge
                    status={p.status}
                    label={t('dealRoom.state.' + p.status, { defaultValue: p.status })}
                  />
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
      </details>
      <details className="min-w-0 rounded-lg border border-line bg-surface p-3">
        <summary className="cursor-pointer font-bold text-teal">
          {t('buyer.dealRoom.offersHeading')} ({offers.length})
        </summary>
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
                          <StatusBadge
                            status={offer.status}
                            label={t('dealRoom.state.' + offer.status, {
                              defaultValue: offer.status,
                            })}
                          />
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
      </details>
    </div>
  );
}
