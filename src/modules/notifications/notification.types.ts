export type NotificationChannelName = 'SMS' | 'PUSH' | 'EMAIL';
export type NotificationDeliveryStatus = 'PENDING' | 'DELIVERED' | 'UNDELIVERED';

/** A channel provider (SMS gateway, push service, email server). */
export interface ChannelProvider {
  /** Resolves when the message was sent; rejects when the provider fails. */
  send(recipientId: string, body: string): Promise<void>;
}

export interface NewNotification {
  paymentId: string;
  recipientId: string;
  channel: NotificationChannelName;
  templateId: string;
  body: string;
}

export interface NotificationAttemptRecord {
  attemptNumber: number;
  success: boolean;
  error?: string;
}

/** Where notifications and their delivery attempts are saved. */
export interface NotificationStore {
  create(notification: NewNotification): Promise<string>;
  recordAttempt(
    notificationId: string,
    attempt: NotificationAttemptRecord,
  ): Promise<void>;
  setStatus(
    notificationId: string,
    status: NotificationDeliveryStatus,
  ): Promise<void>;
}

export interface NotificationSettings {
  /** Waits between attempts. Three delays means 1 first try + 3 retries. */
  retryDelaysMs: number[];
}
