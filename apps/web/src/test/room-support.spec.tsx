import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RoomSupport, useRoomSupport } from '@/features/deal-room/RoomSupport';
import { resolveNotificationTargetPath } from '@/features/shared/inbox-api';
import { vi as labels } from '@/lib/i18n/locales/vi';
import { zh } from '@/lib/i18n/locales/zh';

function Panel({ guest }: { guest: boolean }) {
  const support = useRoomSupport('room1', guest ? 'qa-guest' : undefined);
  return <RoomSupport support={support} />;
}
function open(guest = false) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Panel guest={guest} />
    </QueryClientProvider>,
  );
}
describe('J3.1 call controls', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it.each([true, false])(
    'lets supplier request assistance once and shows waiting (guest=%s)',
    async (guest) => {
      const text = guest ? zh.dealRoom.assistance : labels.dealRoom.assistance;
      const user = userEvent.setup();
      const requests: string[] = [];
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          requests.push(url);
          expect(JSON.parse(String(init.body)).requestKey).toMatch(/^[a-f0-9-]{36}$/);
          if (guest) expect(new Headers(init.headers).get('authorization')).toBe('Bearer qa-guest');
        }
        return Response.json(
          requests.length ? { state: 'waiting' } : { state: 'idle', canRequest: true },
        );
      });
      open(guest);
      await user.dblClick(await screen.findByText(text.request));
      await screen.findByText(text.waiting);
      expect(screen.queryByText(text.request)).toBeNull();
      expect(requests).toEqual([
        '/api/v1/' + (guest ? 'guest/deals' : 'deal-rooms') + '/room1/support',
      ]);
    },
  );
  it('lets Sales explicitly join and leave a call', async () => {
    const text = labels.dealRoom.assistance;
    const user = userEvent.setup();
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (init.method === 'POST') requests.push(url);
      return Response.json(
        [
          { state: 'waiting', canJoin: true, callId: 'first' },
          { state: 'active', canLeave: true, callId: 'first' },
          { state: 'idle' },
        ][requests.length],
      );
    });
    open();
    await user.click(await screen.findByText(text.join));
    await user.click(await screen.findByText(text.leave));
    await screen.findByText(text.idle);
    expect(requests).toEqual([
      '/api/v1/deal-rooms/room1/support/first/join',
      '/api/v1/deal-rooms/room1/support/first/leave',
    ]);
  });
  it('lets an admin hand off a pending call to a different representative', async () => {
    const text = labels.dealRoom.assistance;
    const user = userEvent.setup();
    let target = '';
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        expect(url).toBe('/api/v1/deal-rooms/room1/support/first/assign');
        target = JSON.parse(String(init.body)).assigneeId;
      }
      return Response.json({
        state: 'waiting',
        canAssign: true,
        callId: 'first',
        assigneeId: target || 'one',
        choices: [
          { id: 'one', label: 'A' },
          { id: 'two', label: 'B' },
        ],
      });
    });
    open();
    const choose = await screen.findByRole('combobox');
    expect(screen.queryByRole('option', { name: 'A' })).toBeNull();
    await user.selectOptions(choose, 'two');
    await user.click(screen.getByText(text.assign));
    await screen.findByRole('option', { name: 'A' });
    expect(target).toBe('two');
  });
  it('routes the sales notification to the correct room and admin to assignment', () => {
    expect(
      resolveNotificationTargetPath('sales', 'deal.support_requested', { roomId: 'abc' }),
    ).toBe('/app/staff/orders?tab=orders&roomId=abc');
    expect(
      resolveNotificationTargetPath('admin', 'deal.support_unassigned', { roomId: 'abc' }),
    ).toBe('/admin/deal-support/abc');
  });
});
