import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Button, Card, Notice } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';

interface GuestSession {
  roomId: string;
  token: string;
}
interface GuestView {
  currency: string;
  readonly: boolean;
  messages: Array<{
    id: string;
    body: string;
    sender: { name: string | null } | null;
    translations: Array<{ id: string; text: string }>;
    attachments: Array<{ id: string; mime: string }>;
  }>;
  offers: {
    offers: Array<{
      id: string;
      unitPrice: string;
      quantity: number;
      currency: string;
      status: string;
    }>;
  };
  terms: {
    draft: { terms: Record<string, unknown> } | null;
    snapshot: { terms: Record<string, unknown> } | null;
  };
}

export default function GuestSupplierDealRoomPage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const sessionKey = 'cvc:guest-room';
  const [session, setSession] = useState<GuestSession | null>(() =>
    token === 'session'
      ? (JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null') as GuestSession | null)
      : null,
  );
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const base = '/api/v1/guest/deals';
  const room = base + '/' + encodeURIComponent(session?.roomId ?? '');
  const options = {
    skipAuth: true,
    headers: { Authorization: 'Bearer ' + (session?.token ?? '') },
  };
  const view = useQuery({
    queryKey: ['guest-room', session?.roomId],
    queryFn: () => apiRequest<GuestView>(room, options),
    enabled: !!session,
    refetchInterval: 3000,
    retry: false,
  });
  const claim = useMutation({
    mutationFn: (form: FormData) =>
      apiRequest<GuestSession>(base + '/claim', {
        skipAuth: true,
        method: 'POST',
        body: { token, name: form.get('name'), pin: form.get('pin') || undefined },
      }),
    onSuccess: (s) => {
      sessionStorage.setItem(sessionKey, JSON.stringify(s));
      setSession(s);
      navigate('/guest/deal/session', { replace: true });
    },
  });
  const post = <T,>(path: string, body: unknown) =>
    apiRequest<T>(room + path, { ...options, method: 'POST', body });
  const send = useMutation({
    mutationFn: async () => {
      const attachmentIds: string[] = [];
      if (file) {
        const slot = await post<{ fileId: string; uploadUrl: string }>('/files', {
          purpose: 'general',
          mime: file.type,
          sizeBytes: file.size,
        });
        const put = await fetch(slot.uploadUrl, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': file.type },
        });
        if (!put.ok) throw new Error('上传失败');
        await post('/files/' + slot.fileId + '/confirm', {});
        attachmentIds.push(slot.fileId);
      }
      return post('/messages', { body: message.trim() || file?.name, attachmentIds });
    },
    onSuccess: () => {
      setMessage('');
      setFile(null);
      void view.refetch();
    },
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
  const confirm = useMutation({
    mutationFn: () => post('/confirm-terms', {}),
    onSuccess: () => void view.refetch(),
  });
  const download = useMutation({
    mutationFn: (id: string) => apiRequest<{ url: string }>(room + '/attachments/' + id, options),
    onSuccess: (data) => window.location.assign(data.url),
  });
  const error =
    claim.error || view.error || send.error || offer.error || confirm.error || download.error;
  return (
    <main lang="zh" className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-2xl font-bold">供应商洽谈室</h1>
      {error && <Notice variant="danger">{error.message}</Notice>}
      {!session ? (
        <Card>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              claim.mutate(new FormData(e.currentTarget));
            }}
          >
            <label>
              代表姓名 <input required name="name" maxLength={120} />
            </label>
            <label>
              邀请码 PIN（如有） <input name="pin" pattern="[0-9]{6}" inputMode="numeric" />
            </label>
            <Button type="submit" disabled={claim.isPending}>
              加入洽谈室
            </Button>
          </form>
        </Card>
      ) : (
        view.data &&
        !view.error && (
          <>
            <Card>
              <h2>洽谈记录</h2>
              {view.data.messages.map((m) => (
                <article key={m.id} className="border-b py-2">
                  <strong>{m.sender?.name ?? 'CVC'}</strong>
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
              {!view.data.readonly && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    send.mutate();
                  }}
                  className="grid gap-2"
                >
                  <label>
                    留言
                    <textarea
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      maxLength={2000}
                    />
                  </label>
                  <input
                    key={file ? 'chosen' : 'empty'}
                    type="file"
                    aria-label="技术资料"
                    accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                  <Button type="submit" disabled={send.isPending || (!message.trim() && !file)}>
                    发送
                  </Button>
                </form>
              )}
            </Card>
            <Card>
              <h2>报价</h2>
              {view.data.offers.offers.map((o) => (
                <p key={o.id}>
                  {o.unitPrice} {o.currency} × {o.quantity} · {o.status}
                </p>
              ))}
              {!view.data.readonly && (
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
            {view.data.readonly && (
              <p>
                本次交易已停止接受更新。 <Link to="/register">注册正式供应商账号</Link>
              </p>
            )}
          </>
        )
      )}
    </main>
  );
}
