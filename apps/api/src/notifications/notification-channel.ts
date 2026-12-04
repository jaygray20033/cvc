// P5.18 — Extensible notification channel boundary (D13 / Phase 5B-B1).
// Only `in_app` and `email` are active in production; SMS/ZNS are intentionally
// not registered or implemented. Future channels (e.g. web push, Telegram, Zalo
// OA) implement `NotificationChannel` and bind into `NOTIFICATION_CHANNELS`
// without changing caller code.

export const ACTIVE_NOTIFICATION_CHANNELS = ['in_app', 'email'] as const;
export type NotificationChannelName = (typeof ACTIVE_NOTIFICATION_CHANNELS)[number];

export interface NotificationChannelPayload {
  userId: string;
  event: string;
  mandatory: boolean;
  title: string;
  body: string;
  data: Record<string, unknown>;
  emailSubject?: string;
  emailHtml?: string;
  emailText?: string;
}

export interface NotificationChannel {
  readonly name: string;
  send(payload: NotificationChannelPayload): Promise<void>;
}

export const NOTIFICATION_CHANNELS = Symbol('NOTIFICATION_CHANNELS');
