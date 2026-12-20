import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';

import { Button, Card, Notice } from '@/components/ui';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { resolveWsOrigin } from '@/lib/realtime';

import { GuestEntry, GuestFailure, readSession, sessionKey } from './GuestEntry';
import { type RoomContract, RoomContractReview } from './RoomContractReview';
import { RoomConversation } from './RoomConversation';
import { RoomSupport, useRoomSupport } from './RoomSupport';
import { type EditableTerms, ThreePartyDealRoomView } from './ThreePartyDealRoomView';

interface GuestSession {
  roomId: string;
  token: string;
}
interface GuestView {
  guestName: string;
  currency: string;
  readonly: boolean;
  orderStatus?: string;
  members: Array<{ userId: string; role: string; name?: string | null }>;
  payments: Array<{ id: string; kind: string; amount: string; currency: string; status: string }>;
  samples: Array<{
    id: string;
    sampleNo: string;
    status: string;
    note: string | null;
    carrier: string | null;
    trackingNo: string | null;
  }>;
  offers: {
    offers: Array<{
      id: string;
      mine: boolean;
      conditions: string | null;
      unitPrice: string;
      quantity: number;
      currency: string;
      status: string;
    }>;
  };
  terms: {
    contract?: RoomContract | null;
    draft: { version: number; terms: Record<string, unknown> } | null;
    snapshot: { version: number; terms: Record<string, unknown> } | null;
  };
}

export default function GuestSupplierDealRoomPage() {
  const { token = '' } = useParams();
  const { t } = useTranslation(undefined, { lng: 'zh' });
  return (
    <main lang="zh" className="mx-auto max-w-4xl space-y-4 p-3 sm:p-6">
      <h1 className="text-2xl font-bold">{t('dealRoom.guestTitle')}</h1>
      {token === 'session' ? <SessionPage /> : <GuestEntry key={token} token={token} />}
    </main>
  );
}

function SessionPage() {
  const { t } = useTranslation(undefined, { lng: 'zh' });
  const [session] = useState(readSession);
  return session ? (
    <GuestChat session={session} />
  ) : (
    <Notice variant="danger">{t('dealRoom.guestSession')}</Notice>
  );
}

function GuestChat({ session }: { session: GuestSession }) {
  const { t } = useTranslation(undefined, { lng: 'zh' });
  const key = useId();
  const [details, setDetails] = useState(false);
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);
  const base = '/api/v1/guest/deals';
  const support = useRoomSupport(session.roomId, session.token);
  const room = base + '/' + encodeURIComponent(session?.roomId ?? '');
  const options = {
    skipAuth: true,
    headers: { Authorization: 'Bearer ' + (session?.token ?? '') },
  };
  const view = useQuery({
    queryKey: ['guest-room', session.roomId, key],
    queryFn: ({ signal }) => apiRequest<GuestView>(room, { ...options, signal }),
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.error instanceof ApiClientError && query.state.error.status === 403
        ? false
        : 15000,
    retry: false,
  });
  const refetchRoom = view.refetch;
  const denied = view.error instanceof ApiClientError && view.error.status === 403;
  useEffect(() => {
    if (denied) {
      if (readSession()?.token === session.token) sessionStorage.removeItem(sessionKey);
      return;
    }
    const socket = io(resolveWsOrigin(), {
      path: '/ws',
      forceNew: true,
      auth: { token: session.token, guestRoom: session.roomId },
    });
    const refresh = () => {
      void client.invalidateQueries({ queryKey: ['room-support', session.roomId] });
      void client.invalidateQueries({ queryKey: ['conversation', session.roomId] });
      void refetchRoom();
    };
    const ready = () => {
      setConnected(true);
      refresh();
    };
    const dropped = () => {
      setConnected(false);
      refresh();
    };
    socket.on('deal.changed', refresh).on('deal.ready', ready).on('disconnect', dropped);
    return () => {
      socket.off('disconnect', dropped);
      socket.off('deal.changed', refresh);
      socket.off('deal.ready', ready);
      socket.disconnect();
    };
  }, [session, refetchRoom, denied, client]);
  const post = <T,>(path: string, body: unknown) =>
    apiRequest<T>(room + path, { ...options, method: 'POST', body });
  const updateSample = useMutation({
    mutationFn: ({ id, form, action }: { id: string; form: FormData; action: 'upload' | 'ship' }) =>
      post('/samples/' + id + '/' + action, Object.fromEntries(form)),
    onSuccess: () => void view.refetch(),
  });
  const productionReady = useMutation({
    mutationFn: () => post('/production/ready', {}),
    onSuccess: () => void view.refetch(),
  });
  const offer = useMutation({
    mutationFn: (form: FormData) =>
      post('/offers', {
        currency: view.data?.currency,
        unitPrice: Number(form.get('price')),
        quantity: Number(form.get('qty')),
        conditions: form.get('conditions') || undefined,
      }),
    onSuccess: () => void view.refetch(),
  });
  const accept = useMutation({
    mutationFn: (id: string) => post('/offers/' + id + '/accept', {}),
    onSuccess: () => void view.refetch(),
  });
  const saveTerms = useMutation({
    mutationFn: (terms: EditableTerms) => post('/terms', { terms }),
    onSuccess: () => void view.refetch(),
  });
  const confirm = useMutation({
    mutationFn: () => post('/confirm-terms', {}),
    onSuccess: () => void view.refetch(),
  });

  const error =
    accept.error ||
    saveTerms.error ||
    offer.error ||
    confirm.error ||
    updateSample.error ||
    productionReady.error;
  if (view.error && (!view.data || denied))
    return <GuestFailure error={view.error} retry={() => void refetchRoom()} />;
  if (!view.data) return <p role="status">{t('dealRoom.loadingGuest')}</p>;
  return (
    <>
      <p className="break-words font-semibold">{view.data.guestName}</p>
      {view.data.readonly && <Notice>{t('dealRoom.guestClosed')}</Notice>}
      <div className="grid grid-cols-2 gap-2">
        <Button
          aria-pressed={!details}
          variant={details ? 'secondary' : 'primary'}
          onClick={() => setDetails(false)}
        >
          {t('dealRoom.chat')}
        </Button>
        <Button
          aria-pressed={details}
          variant={details ? 'primary' : 'secondary'}
          onClick={() => setDetails(true)}
        >
          {t('dealRoom.details')}
        </Button>
      </div>
      {error && <GuestFailure error={error} />}
      <div hidden={details} className="space-y-3">
        {!view.data.readonly && <RoomSupport support={support} />}
        <ul
          className="flex flex-wrap gap-2 text-xs"
          aria-label={t('buyer.dealRoom.membersHeading', { count: view.data.members.length })}
        >
          {view.data.members.map((member) => (
            <li
              key={member.userId}
              className="max-w-full break-words rounded-md bg-surface-alt px-3 py-2"
            >
              {member.name && <strong>{member.name} · </strong>}
              {t('roles.' + member.role)}
            </li>
          ))}
        </ul>
        <RoomConversation
          roomId={session.roomId}
          guestToken={session.token}
          connected={connected}
          active={!details}
          readonly={view.data.readonly}
        />
      </div>
      <div
        hidden={!details}
        className="space-y-4 [overflow-wrap:anywhere] [&_label]:grid [&_label]:gap-1 [&_input]:min-w-0 [&_input]:rounded-md [&_input]:border [&_input]:border-line [&_input]:bg-surface [&_input]:p-2 [&_textarea]:rounded-md [&_textarea]:border [&_textarea]:border-line [&_textarea]:p-2"
      >
        {!!view.data.samples?.length && (
          <Card className="space-y-3">
            <h2>样品</h2>
            {view.data.samples.map((sample) => (
              <section key={sample.id} className="space-y-2">
                <p>
                  {sample.sampleNo} ·{' '}
                  {(
                    {
                      REQUESTED: '已申请',
                      REVISION_REQUESTED: '待修改',
                      UPLOADED: '已更新',
                      SENT: '已发货',
                      DELIVERED: '已收货',
                      APPROVED: '已确认',
                      REJECTED: '已拒绝',
                      STOPPED: '已终止',
                    } as Record<string, string>
                  )[sample.status] ?? sample.status}
                </p>
                {sample.note && <p>{sample.note}</p>}
                {sample.trackingNo && (
                  <p>
                    {sample.carrier} · {sample.trackingNo}
                  </p>
                )}
                {!view.data?.readonly &&
                  ['REQUESTED', 'REVISION_REQUESTED'].includes(sample.status) && (
                    <form
                      className="grid gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        updateSample.mutate({
                          id: sample.id,
                          action: 'upload',
                          form: new FormData(event.currentTarget),
                        });
                      }}
                    >
                      <label>
                        样品说明 <input name="note" maxLength={500} />
                      </label>
                      <Button type="submit" disabled={updateSample.isPending}>
                        更新样品
                      </Button>
                    </form>
                  )}
                {!view.data?.readonly && sample.status === 'UPLOADED' && (
                  <form
                    className="grid gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      updateSample.mutate({
                        id: sample.id,
                        action: 'ship',
                        form: new FormData(event.currentTarget),
                      });
                    }}
                  >
                    <label>
                      承运商 <input name="carrier" required maxLength={100} />
                    </label>
                    <label>
                      运单号 <input name="trackingNo" required maxLength={100} />
                    </label>
                    <Button type="submit" disabled={updateSample.isPending}>
                      确认寄出样品
                    </Button>
                  </form>
                )}
              </section>
            ))}
          </Card>
        )}
        {!view.data.readonly && view.data.orderStatus === 'PRODUCTION' && (
          <Card>
            <Button
              disabled={productionReady.isPending}
              onClick={() => {
                if (window.confirm('确认生产已完成并提交验货？')) productionReady.mutate();
              }}
            >
              生产完成，提交验货
            </Button>
          </Card>
        )}
        <Card>
          <h2>报价</h2>
          {view.data.offers.offers.map((o) => (
            <p key={o.id}>
              {formatMoney(o.unitPrice, o.currency === 'CNY' ? 'CNY' : 'VND', 'zh')} × {o.quantity}{' '}
              · {t('dealRoom.state.' + o.status, { defaultValue: o.status })} {o.conditions}
              {!view.data?.readonly &&
                !view.data?.terms.snapshot &&
                !o.mine &&
                o.status === 'PENDING' &&
                o.id === view.data?.offers.offers.at(-1)?.id && (
                  <Button disabled={accept.isPending} onClick={() => accept.mutate(o.id)}>
                    接受报价
                  </Button>
                )}
            </p>
          ))}
          {!view.data.readonly && !view.data.terms.snapshot && (
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                offer.mutate(new FormData(e.currentTarget));
              }}
            >
              <label>
                单价 {view.data.currency}{' '}
                <input required type="number" min="0.01" step="0.01" name="price" />
              </label>
              <label>
                数量 <input required type="number" min="1" name="qty" />
              </label>
              <label>
                报价条件 <textarea name="conditions" />
              </label>
              <Button type="submit" disabled={offer.isPending}>
                提交报价
              </Button>
            </form>
          )}
        </Card>
        <Card>
          <h2>交易条款</h2>
          <ThreePartyDealRoomView
            key={
              String(view.data.terms.snapshot?.version ?? 'draft') +
              '-' +
              (view.data.terms.draft?.version ?? 0)
            }
            locale="zh"
            terms={
              (view.data.terms.snapshot?.terms ??
                view.data.terms.draft?.terms ??
                {}) as EditableTerms
            }
            readonly={view.data.readonly || !!view.data.terms.snapshot}
            pending={saveTerms.isPending}
            onSave={(terms) => saveTerms.mutate(terms)}
          />
          {view.data.terms.draft && !view.data.terms.snapshot && !view.data.readonly && (
            <Button onClick={() => confirm.mutate()} disabled={confirm.isPending}>
              确认本版条款
            </Button>
          )}
        </Card>
        {view.data.terms.contract && (
          <Card>
            <h2>合同</h2>
            <RoomContractReview
              contract={view.data.terms.contract}
              roomId={session.roomId}
              guestToken={session.token}
              locale="zh"
              readonly={view.data.readonly}
              refresh={() => void view.refetch()}
            />
          </Card>
        )}
        <Card>
          <h2>付款进度</h2>
          {view.data.payments.length === 0 ? (
            <p>暂无付款记录</p>
          ) : (
            view.data.payments.map((p) => (
              <p key={p.id}>
                {t('dealRoom.state.' + p.kind, { defaultValue: p.kind })} ·{' '}
                {formatMoney(p.amount, p.currency === 'CNY' ? 'CNY' : 'VND', 'zh')} ·{' '}
                {t('dealRoom.state.' + p.status, { defaultValue: p.status })}
              </p>
            ))
          )}
        </Card>
        {view.data.readonly && (
          <p>
            本次交易已停止接受更新。 <Link to="/contact">联系 CVC 申请正式供应商账号</Link>
          </p>
        )}
      </div>
    </>
  );
}
