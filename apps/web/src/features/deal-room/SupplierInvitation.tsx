import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { Button, Notice } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';

export function SupplierInvitation({ roomId }: { roomId: string }) {
  const [withPin, setPin] = useState(true);
  const [invitation, setInvitation] = useState('');
  const base = '/api/v1/deal-rooms/' + encodeURIComponent(roomId) + '/guest-invite';
  const issue = useMutation({
    mutationFn: () =>
      apiRequest<{ path: string; pin: string | null }>(base, { method: 'POST', body: { withPin } }),
    onSuccess: (data) =>
      setInvitation(
        `请通过此一次性链接加入本次交易洽谈室。\nVui lòng dùng link một lần để tham gia Deal Room.\n${new URL(data.path, window.location.origin).href}${data.pin ? '\nPIN: ' + data.pin : ''}`,
      ),
  });
  const revoke = useMutation({
    mutationFn: () => apiRequest(base + '/revoke', { method: 'POST' }),
    onSuccess: () => setInvitation(''),
  });
  return (
    <section className="space-y-2">
      <label>
        <input type="checkbox" checked={withPin} onChange={(e) => setPin(e.target.checked)} /> PIN
      </label>
      <Button onClick={() => issue.mutate()} disabled={issue.isPending}>
        Tạo link tham gia 1 lần cho Nhà cung cấp
      </Button>
      <Button variant="secondary" onClick={() => revoke.mutate()} disabled={revoke.isPending}>
        Thu hồi link
      </Button>
      {invitation && (
        <textarea
          aria-label="Lời mời song ngữ"
          className="w-full"
          readOnly
          rows={4}
          value={invitation}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      {(issue.error || revoke.error) && (
        <Notice variant="danger">{(issue.error || revoke.error)?.message}</Notice>
      )}
      {revoke.isSuccess && !invitation && <p>Đã thu hồi link.</p>}
    </section>
  );
}
