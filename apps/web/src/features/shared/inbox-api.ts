import { Role } from '@cvc/shared';
import { useEffect } from 'react';

import { roleMessagesPath } from '@/components/layout/role-nav';
import { apiRequest } from '@/lib/api-client';

export type NotificationCategoryFilter =
  '' | 'security' | 'order' | 'campaign' | 'finance' | 'retail' | 'support' | 'store';

export interface SharedNotificationItem {
  id: string;
  event: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  isMandatory?: boolean;
  createdAt: string;
}

export interface SharedNotificationsListResponse {
  items: SharedNotificationItem[];
  total: number;
  unreadCount: number;
  page: number;
  limit: number;
}

export interface NotificationPreferencesView {
  userId: string;
  email: boolean;
  inApp: boolean;
  availableChannels: string[];
  mandatoryAlwaysSent: boolean;
  updatedAt: string;
}

export type SupportTicketStatus = 'OPEN' | 'PENDING' | 'RESOLVED';
export type SupportTicketPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type SupportTicketCategory = 'ORDER' | 'PAYMENT' | 'ACCOUNT' | 'SHIPPING' | 'OTHER';

export interface SupportAttachmentItem {
  id: string;
  fileObjectId: string;
  mime: string;
  sizeBytes: number;
  scanStatus: string;
  purpose: string | null;
  createdAt: string;
}

export interface SupportMessageItem {
  id: string;
  ownerUnread?: boolean;
  authorId: string | null;
  author: { id: string; email: string } | null;
  fromStaff: boolean;
  internal: boolean;
  body: string;
  attachments?: SupportAttachmentItem[];
  createdAt: string;
}

export interface SupportTicketSummary {
  id: string;
  ticketNo: string;
  userId: string | null;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  subject: string;
  category: SupportTicketCategory;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  assignedToId: string | null;
  user?: { id: string; email: string } | null;
  assignedTo?: { id: string; email: string } | null;
  messageCount: number;
  lastMessageAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
}

export interface SupportTicketDetail extends Omit<SupportTicketSummary, 'messageCount'> {
  resolvedBy?: { id: string; email: string } | null;
  messages: SupportMessageItem[];
  events: Array<{
    id: string;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    note: string | null;
    actor: { id: string; email: string } | null;
    createdAt: string;
  }>;
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

const SYNC_CHANNEL_NAME = 'cvc-notifications-sync';

export interface NotificationSyncMessage {
  type: 'read' | 'read-all' | 'new';
  notificationId?: string;
  timestamp: number;
}

export function broadcastNotificationSync(msg: Omit<NotificationSyncMessage, 'timestamp'>): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.postMessage({ ...msg, timestamp: Date.now() });
    channel.close();
  } catch {
    // Ignore in unsupported environments
  }
}

export function useNotificationsSyncSubscription(
  onSync: (msg: NotificationSyncMessage) => void,
): void {
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<NotificationSyncMessage>) => {
        if (event.data && typeof event.data.type === 'string') {
          onSync(event.data);
        }
      };
    } catch {
      return;
    }
    return () => {
      channel?.close();
    };
  }, [onSync]);
}

export function resolveNotificationTargetPath(
  role: Role | string | null | undefined,
  event: string,
  rawData: Record<string, unknown> | null | undefined,
): string | null {
  const data = rawData ?? {};
  const str = (key: string) =>
    typeof data[key] === 'string' && String(data[key]).trim() ? String(data[key]).trim() : null;

  const supportRoom = str('roomId');
  if (event === 'deal.support_requested' && role === Role.Sales && supportRoom)
    return '/app/staff/orders?tab=orders&roomId=' + encodeURIComponent(supportRoom);
  if (event === 'deal.support_unassigned' && role === Role.Admin && supportRoom)
    return '/admin/deal-support/' + encodeURIComponent(supportRoom);
  if (event.startsWith('support.')) {
    const base = roleMessagesPath(role);
    const ticketId = str('ticketId');
    return ticketId ? `${base}?ticketId=${encodeURIComponent(ticketId)}` : base;
  }

  if (event.startsWith('security.')) {
    return '/app/account/security';
  }

  if (event.startsWith('kyc.')) {
    return role === Role.Admin ? '/admin/users?tab=kyc' : '/app/account/kyc';
  }

  if (event.startsWith('supplier.store')) {
    return role === Role.Admin ? '/admin/catalog?tab=stores' : '/app/supplier/storefront';
  }

  if (role === Role.Sales && (event === 'sourcing.thread_vn' || event === 'sourcing.thread_cn')) {
    const task = str('taskId'),
      msg = str('messageId'),
      req = str('requestId');
    const handoff = str('optionId');
    if (task && msg && req)
      return (
        '/app/staff/' +
        (event === 'sourcing.thread_cn'
          ? 'cn-sourcing/' + encodeURIComponent(task)
          : 'vn-intake/' + encodeURIComponent(req)) +
        '?' +
        new URLSearchParams(handoff ? { handoff } : { thread: task, messageId: msg }).toString()
      );
  }
  if (event.startsWith('sourcing.')) {
    const taskId = str('taskId');
    const clarification = str('clarificationId');
    const req = str('requestId');
    if (role === Role.Buyer && event === 'sourcing.proposals_published' && req) {
      const code = str('updatedOptionCode');
      return (
        '/app/buyer/rfqs/' +
        encodeURIComponent(req) +
        (code && /^(0[1-9]|10)$/.test(code) ? '?option=' + code : '')
      );
    }
    if (role === Role.Sales && clarification && taskId) {
      if (event === 'sourcing.cn_clarification_asked' && req)
        return (
          '/app/staff/vn-intake/' +
          encodeURIComponent(req) +
          '?' +
          new URLSearchParams({ thread: taskId, clarification })
        );
      if (event === 'sourcing.vn_clarification_replied')
        return (
          '/app/staff/cn-sourcing/' +
          encodeURIComponent(taskId) +
          '?' +
          new URLSearchParams({ clarification })
        );
    }
    if (
      (role === Role.Sales || role === Role.Admin) &&
      ['sourcing.cn_task_dispatched', 'sourcing.vn_clarification_replied'].includes(event)
    )
      return '/app/staff/cn-sourcing' + (taskId ? '/' + encodeURIComponent(taskId) : '');
    const reqId = str('requestId');
    if (
      reqId &&
      (role === Role.Sales || role === Role.Admin) &&
      [
        'sourcing.intake_assigned',
        'sourcing.request_assigned',
        'sourcing.cn_results_submitted',
        'sourcing.cn_clarification_asked',
        'sourcing.sla_overdue',
        'sourcing.quote_received',
      ].includes(event)
    )
      return (
        '/app/staff/vn-intake/' +
        encodeURIComponent(reqId) +
        (event === 'sourcing.cn_results_submitted' ? '?offers=1' : '')
      );
    if (role === Role.Supplier) return '/app/supplier/requests';
    if (role === Role.Sales || role === Role.Inspector) return '/app/staff/pipeline';
    if (role === Role.Admin) return '/admin/orders';
    return reqId ? `/app/buyer/rfqs/${encodeURIComponent(reqId)}` : '/app/buyer/rfqs';
  }

  if (event.startsWith('claim.')) {
    if (role === Role.Admin) return '/admin/claims';
    return '/app/buyer/claims';
  }

  if (
    event.startsWith('deal.') ||
    event.startsWith('order.') ||
    event.startsWith('sample.') ||
    event.startsWith('contract.') ||
    event.startsWith('shipment.')
  ) {
    const orderId = str('orderId');
    if (role === Role.Supplier) {
      return orderId
        ? `/app/supplier/orders/${encodeURIComponent(orderId)}`
        : '/app/supplier/orders';
    }
    if (role === Role.Sales || role === Role.Inspector) return '/app/staff/orders';
    if (role === Role.Admin) return '/admin/orders';
    return orderId ? `/app/buyer/orders/${encodeURIComponent(orderId)}` : '/app/buyer/orders';
  }

  if (event.startsWith('return.') || event.startsWith('participation.return')) {
    return role === Role.Admin ? '/admin/returns' : '/app/participant/returns';
  }

  if (event.startsWith('campaign.') || event.startsWith('participation.')) {
    const partId = str('participationId');
    const campId = str('campaignId');
    if (role === Role.Admin) return '/admin/campaigns';
    if (partId) return `/app/participant/participations/${encodeURIComponent(partId)}`;
    if (campId) return `/app/participant/campaigns/${encodeURIComponent(campId)}`;
    return '/app/participant/campaigns';
  }

  if (
    event.startsWith('payment.') ||
    event.startsWith('withdrawal.') ||
    event.startsWith('payout.') ||
    event.startsWith('invoice.') ||
    event.startsWith('settlement.')
  ) {
    if (role === Role.Admin) return '/admin/finance';
    if (role === Role.Participant) return '/app/participant/wallet';
    if (role === Role.Retailer) return '/app/retailer/settlements';
    if (role === Role.Supplier) return '/app/supplier/profile';
    return '/app/buyer/orders';
  }

  if (event.startsWith('retail.') || event.startsWith('allocation.')) {
    return role === Role.Admin ? '/admin/allocation' : '/app/retailer/allocation';
  }

  return null;
}

export type StorefrontConversation = {
  reference: string;
  title: string | null;
  sender: 'self' | 'supplier' | 'staff' | 'member';
  senderName: string | null;
  preview: string;
  createdAt: string;
  unreadCount: number;
} & ({ channel: 'deal'; orderId: string } | { channel: 'support'; ticketId: string });

export const inboxApi = {
  conversations: (page: number, signal?: AbortSignal) =>
    apiRequest<{ items: StorefrontConversation[]; hasMore: boolean }>(
      '/api/v1/support/conversations?page=' + page,
      { signal },
    ),
  unreadSummary: (signal?: AbortSignal) =>
    apiRequest<{
      unreadCount: number;
      dealCount: number;
      supportCount: number;
      orderId: string | null;
      ticketId: string | null;
    }>('/api/v1/support/unread-summary', { signal }),
  markRepliesRead: (ticketId: string, messageIds: string[]) =>
    apiRequest<{ marked: number }>(
      '/api/v1/support/tickets/' + encodeURIComponent(ticketId) + '/read',
      { method: 'POST', body: { messageIds } },
    ),
  // ---- Notifications ----
  listNotifications: (
    params: {
      page?: number;
      limit?: number;
      unreadOnly?: boolean;
      category?: NotificationCategoryFilter;
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<SharedNotificationsListResponse>(
      `/api/v1/notifications${buildQuery({
        page: params.page ?? 1,
        limit: params.limit ?? 20,
        unreadOnly: params.unreadOnly ? 'true' : undefined,
        category: params.category || undefined,
      })}`,
      { signal },
    ),

  markRead: (id: string) =>
    apiRequest<{ message: string }>(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST',
    }),

  markAllRead: () =>
    apiRequest<{ message: string }>('/api/v1/notifications/read-all', {
      method: 'POST',
    }),

  getPreferences: (signal?: AbortSignal) =>
    apiRequest<NotificationPreferencesView>('/api/v1/me/notification-preferences', { signal }),

  updatePreferences: (body: { email?: boolean; inApp?: boolean }) =>
    apiRequest<NotificationPreferencesView>('/api/v1/me/notification-preferences', {
      method: 'PUT',
      body,
    }),

  // ---- User Support Tickets ----
  listTickets: (
    params: { status?: SupportTicketStatus; page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: SupportTicketSummary[]; total: number; page: number; limit: number }>(
      `/api/v1/support/tickets${buildQuery(params)}`,
      { signal },
    ),

  getTicket: (id: string, signal?: AbortSignal) =>
    apiRequest<SupportTicketDetail>(`/api/v1/support/tickets/${encodeURIComponent(id)}`, {
      signal,
    }),

  createTicket: (body: {
    subject: string;
    category: SupportTicketCategory;
    priority: SupportTicketPriority;
    message: string;
    attachmentFileIds?: string[];
  }) =>
    apiRequest<SupportTicketDetail>('/api/v1/support/tickets', {
      method: 'POST',
      body,
    }),

  replyTicket: (id: string, body: { body: string; attachmentFileIds?: string[] }) =>
    apiRequest<SupportTicketDetail>(`/api/v1/support/tickets/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body,
    }),

  getAttachmentDownloadUrl: (ticketId: string, attachmentId: string, asAdmin = false) =>
    apiRequest<{ url: string; expiresIn: number }>(
      asAdmin
        ? `/api/v1/admin/support/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}/download`
        : `/api/v1/support/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}/download`,
    ),

  // ---- Admin Support Queue ----
  listAdminTickets: (
    params: {
      status?: SupportTicketStatus;
      priority?: SupportTicketPriority;
      q?: string;
      page?: number;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ) =>
    apiRequest<{ items: SupportTicketSummary[]; total: number; page: number; limit: number }>(
      `/api/v1/admin/support/tickets${buildQuery(params)}`,
      { signal },
    ),

  getAdminTicket: (id: string, signal?: AbortSignal) =>
    apiRequest<SupportTicketDetail>(`/api/v1/admin/support/tickets/${encodeURIComponent(id)}`, {
      signal,
    }),

  adminReplyTicket: (
    id: string,
    body: { body: string; internal?: boolean; attachmentFileIds?: string[] },
  ) =>
    apiRequest<SupportTicketDetail>(
      `/api/v1/admin/support/tickets/${encodeURIComponent(id)}/messages`,
      {
        method: 'POST',
        body,
      },
    ),

  adminAssignTicket: (id: string, assignedToId?: string) =>
    apiRequest<SupportTicketDetail>(
      `/api/v1/admin/support/tickets/${encodeURIComponent(id)}/assign`,
      {
        method: 'POST',
        body: assignedToId ? { assignedToId } : {},
      },
    ),

  adminResolveTicket: (id: string, note?: string) =>
    apiRequest<SupportTicketDetail>(
      `/api/v1/admin/support/tickets/${encodeURIComponent(id)}/resolve`,
      {
        method: 'POST',
        body: note ? { note } : {},
      },
    ),
};
