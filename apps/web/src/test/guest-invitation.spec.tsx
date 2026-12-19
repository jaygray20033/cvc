import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sessionKey } from '@/features/deal-room/GuestEntry';
import GuestSupplierDealRoomPage from '@/features/deal-room/GuestSupplierDealRoomPage';
import { SupplierInvitation } from '@/features/deal-room/SupplierInvitation';
import { vi as labels } from '@/lib/i18n/locales/vi';
import { zh } from '@/lib/i18n/locales/zh';

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn().mockReturnThis(), off: vi.fn(), disconnect: vi.fn() }),
}));

const token = 'x'.repeat(43);
const path = '/guest/deal/' + token;
const roomId = 'c' + 'r'.repeat(24);
const guest = zh.dealRoom;
function open(url = path) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/guest/deal/:token" element={<GuestSupplierDealRoomPage />} />
          <Route path="/staff" element={<SupplierInvitation roomId={roomId} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('J2.2 supplier invitation', () => {
  afterEach(() => {
    sessionStorage.removeItem(sessionKey);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('copies the invitation URL and instructions separately without the PIN', async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, 'writeText');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ path, pin: '123456', supplierName: 'Factory' })),
    );
    open('/staff');
    const t = labels.dealRoom;
    await user.click(screen.getByText(t.createInvite));
    await user.click(await screen.findByRole('button', { name: t.copyLink }));
    expect(copy).toHaveBeenCalledWith(window.location.origin + path);
    await user.click(screen.getByRole('button', { name: t.copyHelp }));
    expect(copy).toHaveBeenLastCalledWith(guest.help + '\n' + t.help);
    await user.click(screen.getByText(t.revokeInvite));
    expect(await screen.findByText(t.revoked)).toBeVisible();
    expect(screen.queryByText('123456')).toBeNull();
  });

  it('refuses to share a session address as an invitation', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', async () => Response.json({ path: '/guest/deal/session' }));
    open('/staff');
    await user.click(screen.getByText(labels.dealRoom.createInvite));
    expect(await screen.findByText(labels.dealRoom.issueFailed)).toBeVisible();
    expect(screen.queryByText(labels.dealRoom.copyLink)).toBeNull();
  });

  it('previews without claiming, opens chat on confirmation and restores the same tab', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      calls.push(input);
      if (input.endsWith('/preview')) return Response.json({ requiresPin: false });
      if (input.endsWith('/claim')) {
        expect(JSON.parse(String(init.body))).toEqual({ token, name: '王明' });
        return Response.json({ roomId, token: 'guest-access' });
      }
      expect(input).toMatch(new RegExp('/' + roomId + '$'));
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer guest-access');
      return Response.json({
        guestName: '工厂 · 王明',
        messages: [],
        members: [],
        payments: [],
        offers: { offers: [] },
        terms: {},
        readonly: false,
      });
    });
    const first = open();
    await screen.findByText(guest.preview);
    expect(calls).toEqual(['/api/v1/guest/deals/preview']);
    expect(screen.queryByLabelText(guest.pin)).toBeNull();
    await user.type(screen.getByLabelText(guest.name), '王明');
    await user.click(screen.getByText(guest.enter));
    expect(await screen.findByText('工厂 · 王明')).toBeVisible();
    expect(screen.getByLabelText(guest.compose)).toBeVisible();
    expect(screen.getByText('提交报价')).not.toBeVisible();
    await user.click(screen.getByText(guest.details));
    expect(screen.getByText('提交报价')).toBeVisible();
    first.unmount();
    open('/guest/deal/session');
    expect(await screen.findByLabelText(guest.compose)).toBeVisible();
    expect(calls.filter((call) => call.endsWith('/claim'))).toHaveLength(1);
  });

  it('does not claim a copied session address or expose a stale room after revocation', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ code: 'GUEST_REVOKED', message: 'revoked' }, { status: 403 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const first = open('/guest/deal/session');
    expect(screen.getByText(guest.guestSession)).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
    first.unmount();
    sessionStorage.setItem(sessionKey, JSON.stringify({ roomId, token: 'old' }));
    open('/guest/deal/session');
    expect(await screen.findByText(guest.guestRevoked)).toBeVisible();
    await waitFor(() => expect(sessionStorage.getItem(sessionKey)).toBeNull());
  });
});
