import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';

import { Button, Card, Notice } from '@/components/ui';
import { ApiClientError, apiRequest, uploadToPresignedUrl } from '@/lib/api-client';
import { resolveWsOrigin } from '@/lib/realtime';

import { downloadGuestFile } from './guest-download';
import { GuestEntry, GuestFailure, readSession, sessionKey } from './GuestEntry';
import { type RoomContract, RoomContractReview } from './RoomContractReview';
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
  members: Array<{ userId: string; role: string }>;
  payments: Array<{ id: string; kind: string; amount: string; currency: string; status: string }>;
  samples: Array<{
    id: string;
    sampleNo: string;
    status: string;
    note: string | null;
    carrier: string | null;
    trackingNo: string | null;
  }>;
  messages: Array<{
    readCount: number;
    readByMe: boolean;
    id: string;
    body: string;
    sender: { id: string; name: string | null } | null;
    translations: Array<{ id: string; text: string }>;
    attachments: Array<{ id: string; mime: string }>;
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
    <main lang="zh" className="mx-auto max-w-3xl space-y-4 p-4">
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
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const base = '/api/v1/guest/deals';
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
    const refresh = () => void refetchRoom();
    socket.on('deal.changed', refresh).on('deal.ready', refresh).on('disconnect', refresh);
    return () => {
      socket.off('disconnect', refresh);
      socket.disconnect();
    };
  }, [session, refetchRoom, denied]);
  const lastMessage = view.data?.messages.at(-1);
  useEffect(() => {
    if (session && lastMessage && !lastMessage.readByMe && !view.data?.readonly) {
      void apiRequest(room + '/messages/' + lastMessage.id + '/read', {
        skipAuth: true,
        headers: { Authorization: 'Bearer ' + session.token },
        method: 'POST',
      }).catch(() => undefined);
    }
  }, [session, lastMessage?.id, lastMessage?.readByMe, view.data?.readonly, room]);
  const post = <T,>(path: string, body: unknown) =>
    apiRequest<T>(room + path, { ...options, method: 'POST', body });
  const uploadFile = async (attachment: File) => {
    const slot = await post<{ fileId: string; uploadUrl: string }>('/files', {
      purpose: 'general',
      mime: attachment.type,
      sizeBytes: attachment.size,
    });
    await uploadToPresignedUrl(slot.uploadUrl, attachment, attachment.type);
    await post('/files/' + slot.fileId + '/confirm', {});
    return slot.fileId;
  };
  const send = useMutation({
    mutationFn: async () => {
      const attachmentIds = file ? [await uploadFile(file)] : [];
      return post('/messages', { body: message.trim() || file?.name, attachmentIds });
    },
    onSuccess: () => {
      setMessage('');
      setFile(null);
      void view.refetch();
    },
  });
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

  const download = useMutation({
    mutationFn: (id: string) => downloadGuestFile(room + '/attachments/' + id, session.token),
  });
  const error =
    accept.error ||
    saveTerms.error ||
    send.error ||
    offer.error ||
    confirm.error ||
    updateSample.error ||
    productionReady.error ||
    download.error;
  if (view.error) return <GuestFailure error={view.error} retry={() => void refetchRoom()} />;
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
      <div hidden={details}>
        <Card className="space-y-4">
          <div className="max-h-[48vh] overflow-y-auto break-words" role="log">
            {!view.data.messages.length && <p className="text-muted">{t('dealRoom.chatEmpty')}</p>}
            {view.data.messages.map((m) => (
              <article key={m.id} className="border-b py-2">
                <strong>
                  {m.sender?.name ?? 'CVC'} ·{' '}
                  {
                    (
                      {
                        buyer: '买方',
                        supplier: '供应商',
                        sales: 'CVC 协调员',
                        admin: 'CVC 协调员',
                      } as Record<string, string>
                    )[
                      view.data?.members.find((member) => member.userId === m.sender?.id)?.role ??
                        ''
                    ]
                  }
                </strong>
                <small> 已读 {m.readCount}</small>
                <p>{m.body}</p>
                {m.translations.map((tr) => (
                  <p key={tr.id}>{tr.text}</p>
                ))}
                {m.attachments.map((a) => (
                  <Button key={a.id} onClick={() => download.mutate(a.id)}>
                    下载附件 {a.mime}
                  </Button>
                ))}
              </article>
            ))}
          </div>
          {!view.data.readonly && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send.mutate();
              }}
              className="grid gap-2"
            >
              <label className="grid gap-2">
                {t('dealRoom.compose')}
                <textarea
                  className="min-h-24 w-full rounded-lg border border-line bg-surface p-3 focus:border-teal"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={2000}
                />
              </label>
              <input
                key={file ? 'chosen' : 'empty'}
                type="file"
                className="min-w-0 max-w-full text-sm"
                aria-label="技术资料"
                accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button type="submit" disabled={send.isPending || (!message.trim() && !file)}>
                {t('dealRoom.sendGuest')}
              </Button>
            </form>
          )}
        </Card>
      </div>
      <div hidden={!details} className="space-y-4">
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
              {o.unitPrice} {o.currency} × {o.quantity} · {o.status} {o.conditions}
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
          <dl>
            {Object.entries(
              view.data.terms.snapshot?.terms ?? view.data.terms.draft?.terms ?? {},
            ).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
              </div>
            ))}
          </dl>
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
                {p.kind === 'DEPOSIT' ? '定金' : '尾款'} · {p.amount} {p.currency} · {p.status}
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
