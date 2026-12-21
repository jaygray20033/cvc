import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RoomConversation } from '@/features/deal-room/RoomConversation';
import * as uploadApi from '@/lib/files-upload';
import { vi as labels } from '@/lib/i18n/locales/vi';
import { zh } from '@/lib/i18n/locales/zh';

const roomId = 'c' + 'a'.repeat(24);
const item = {
  id: 'c' + '1'.repeat(24),
  roomId,
  body: '工厂 &amp; 买家',
  sender: { id: 'vendor', name: '张伟' },
  senderRole: 'supplier',
  createdAt: '2026-12-19T02:00:00Z',
  readByMe: true,
  readByOthers: 1,
};
const page = {
  viewerId: 'buyer',
  productName: 'Áo khoác',
  messages: [item],
  translationConfig: { autoTranslateEnabled: true },
};
function open(guestToken?: string, showSupportTemplate = false, coordinator = false) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RoomConversation
        roomId={roomId}
        connected
        coordinator={coordinator}
        guestToken={guestToken}
        showSupportTemplate={showSupportTemplate}
      />
    </QueryClientProvider>,
  );
}
describe('G7 contact warning', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it.each([
    { coordinator: true, guest: undefined, visible: true },
    { coordinator: false, guest: undefined, visible: false },
    { coordinator: false, guest: 'guest-test', visible: false },
  ])(
    'keeps messages visible and restricts flags to staff ($visible)',
    async ({ coordinator, guest, visible }) => {
      vi.stubGlobal('fetch', async () =>
        Response.json({
          ...page,
          messages: [{ ...item, contactWarning: { flaggedAt: item.createdAt } }],
        }),
      );
      open(guest, false, coordinator);
      expect(await screen.findByText('工厂 & 买家')).toBeVisible();
      const flag = screen.queryByText(labels.buyer.dealRoom.contactWarning);
      if (visible) expect(flag).toBeVisible();
      else expect(flag).not.toBeInTheDocument();
      expect(screen.queryByText(zh.buyer.dealRoom.contactWarning)).not.toBeInTheDocument();
    },
  );
});

describe('J3.2 buyer message template', () => {
  const text = labels.dealRoom.assistance;
  const chinese = zh.dealRoom.assistance.message;
  const both = text.message + '\n' + chinese;
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it.each([
    [text.vi, text.message],
    [text.zh, chinese],
    [text.both, both],
  ])(
    'previews and inserts %s without calling Sales or sending until confirmed',
    async (label, template) => {
      const posts: { url: string; body: string }[] = [];
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (init.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)).body });
        return Response.json(page);
      });
      const user = userEvent.setup();
      open(undefined, true);
      await screen.findByText(page.productName);
      const input = screen.getByLabelText(labels.dealRoom.compose);
      await user.type(input, 'Đơn A4');
      const toggle = screen.getByRole('button', { name: text.template });
      await user.click(toggle);
      expect(screen.getByText(chinese)).toBeVisible();
      expect(screen.getByText(text.message)).toBeVisible();
      await user.click(toggle);
      expect(input).toHaveValue('Đơn A4');
      await user.click(toggle);
      await user.click(screen.getByRole('button', { name: label }));
      expect(input).toHaveValue('Đơn A4\n' + template);
      expect(input).toHaveFocus();
      await user.type(input, ' OK');
      expect(posts).toHaveLength(0);
      await user.click(screen.getByText(labels.buyer.dealRoom.sendAction));
      await waitFor(() => expect(input).toHaveValue(''));
      expect(posts).toEqual([
        { url: '/api/v1/deal-rooms/' + roomId + '/messages', body: 'Đơn A4\n' + template + ' OK' },
      ]);
    },
  );
  it('J4.3 acknowledges only intersecting incoming messages in a visible online tab', async () => {
    let notify: (entries: Partial<IntersectionObserverEntry>[]) => void = () => undefined;
    const observe = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: typeof notify) {
          notify = cb;
        }
        observe = observe;
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') posts.push(JSON.parse(String(init.body)));
      return Response.json({
        ...page,
        messages: [
          { ...item, id: 'earlier', body: 'Earlier', readByMe: false },
          {
            ...item,
            id: 'mine',
            sender: { id: 'buyer', name: 'Me' },
            body: 'My own',
            readByMe: false,
          },
          { ...item, id: 'system', type: 'SYSTEM', body: 'System', readByMe: false },
          { ...item, body: 'Visible', readByMe: false },
        ],
      });
    });
    open();
    const target = (await screen.findByText('Visible')).closest('article')!;
    await waitFor(() => expect(observe).toHaveBeenCalledTimes(2));
    expect(observe).toHaveBeenCalledWith(target);
    const entry = { target, isIntersecting: true, intersectionRect: new DOMRect(0, 0, 100, 20) };
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      notify([entry]);
      hidden.mockReturnValue(false);
      online.mockReturnValue(false);
      notify([entry]);
      online.mockReturnValue(true);
      notify([{ ...entry, isIntersecting: false }]);
      expect(posts).toEqual([]);
      notify([entry, entry]);
      await waitFor(() => expect(posts).toEqual([{ messageIds: [item.id] }]));
    } finally {
      hidden.mockRestore();
      online.mockRestore();
    }
  });

  it('preserves long drafts without clipping either language', async () => {
    vi.stubGlobal('fetch', async () => Response.json(page));
    const user = userEvent.setup();
    open(undefined, true);
    await screen.findByText(page.productName);
    const input = screen.getByLabelText(labels.dealRoom.compose);
    const draft = 'x'.repeat(1999);
    fireEvent.change(input, { target: { value: draft } });
    await user.click(screen.getByText(text.template));
    for (const label of [text.both, text.vi, text.zh])
      expect(screen.getByRole('button', { name: label })).toBeDisabled();
    expect(input).toHaveValue(draft);
  });
  it('hides the template for other roles and guests', async () => {
    vi.stubGlobal('fetch', async () => Response.json(page));
    const view = open();
    await screen.findByText(page.productName);
    expect(screen.queryByText(text.template)).toBeNull();
    view.unmount();
    open('temporary', true);
    await screen.findByText(page.productName);
    expect(screen.queryByText(zh.dealRoom.assistance.template)).toBeNull();
  });
});
describe('J2.3 shared conversation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['sample.png', 'image/png'],
    ['spec.pdf', 'application/pdf'],
    ['sample.mp4', 'video/mp4'],
  ])('sends %s without requiring extra text', async (name, mime) => {
    const user = userEvent.setup();
    const sent: string[] = [];
    vi.spyOn(uploadApi, 'uploadPlatformFile').mockResolvedValue({
      fileId: 'uploaded',
      name,
      mime,
      sizeBytes: 1,
      isPublic: false,
    });
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      if (init.method === 'POST') sent.push(String(init.body));
      return Response.json(page);
    });
    open();
    await screen.findByText('Áo khoác');
    await user.upload(
      screen.getByLabelText(labels.dealRoom.fileHint),
      new File(['x'], name, { type: mime }),
    );
    await screen.findByText(name);
    await user.click(screen.getByText(labels.buyer.dealRoom.sendAction));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(JSON.parse(sent[0]!)).toMatchObject({ body: name, attachmentIds: ['uploaded'] });
  });

  it('shows the room, name, role and time, keeps the original and retries translation', async () => {
    let attempts = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/translate?')) {
        expect(url).toContain('lang=vi');
        attempts++;
        return attempts === 1
          ? Response.json({ code: 'ERROR', message: 'retry' }, { status: 400 })
          : Response.json({});
      }
      return Response.json(
        attempts < 2
          ? page
          : {
              ...page,
              messages: [
                {
                  ...item,
                  translations: [{ lang: 'vi', text: 'Xưởng &amp; khách', source: 'manual' }],
                },
              ],
            },
      );
    });
    const user = userEvent.setup();
    open();
    expect(await screen.findByText('Áo khoác')).toBeVisible();
    expect(screen.getByText(new RegExp(roomId))).toBeVisible();
    expect(screen.getByText('张伟')).toBeVisible();
    expect(screen.getByText(labels.roles.supplier)).toBeVisible();
    expect(screen.getByRole('article').querySelector('time')).toHaveAttribute(
      'datetime',
      item.createdAt,
    );
    await user.click(screen.getByText(labels.buyer.dealRoom.autoTranslateAction));
    await user.click(await screen.findByText(labels.dealRoom.retry));
    expect(await screen.findByText('Xưởng & khách')).toBeVisible();
    expect(screen.getByText('工厂 & 买家')).toBeVisible();
  });

  it('loads older messages in order with guest credentials only', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer temporary');
      expect(url).toContain('/guest/deals/' + roomId + '/messages');
      return Response.json(
        url.includes('cursor=')
          ? { ...page, messages: [{ ...item, id: 'other', body: '你好' }] }
          : { ...page, nextCursor: item.id },
      );
    });
    open('temporary');
    await user.click(await screen.findByText(zh.dealRoom.earlier));
    await screen.findByText('你好');
    const rows = screen.getAllByRole('article');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('你好');
    expect(rows[1]).toHaveTextContent('工厂 & 买家');
  });

  it('keeps the draft on send failure and reuses the message ID when retrying', async () => {
    const attempts: string[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      if (init.method === 'POST') {
        attempts.push(String(init.body));
        return attempts.length === 1
          ? Response.json({ code: 'ERROR', message: 'retry' }, { status: 409 })
          : Response.json({});
      }
      return Response.json(page);
    });
    const user = userEvent.setup();
    open();
    await screen.findByText('Áo khoác');
    const input = screen.getByLabelText(labels.dealRoom.compose);
    await user.type(input, 'Xác nhận');
    await user.click(screen.getByText(labels.buyer.dealRoom.sendAction));
    await screen.findByText(labels.dealRoom.unsent);
    expect(input).toHaveValue('Xác nhận');
    await user.click(screen.getByText(labels.dealRoom.retry));
    await waitFor(() => expect(input).toHaveValue(''));
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toBe(attempts[1]);
    expect(JSON.parse(attempts[0]!)).toMatchObject({
      body: 'Xác nhận',
      clientMessageId: expect.any(String),
    });
  });
});
