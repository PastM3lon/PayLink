import type {
  NewNotification,
  NotificationAttemptRecord,
  NotificationDeliveryStatus,
  NotificationStore,
} from '../modules/notifications/notification.types';

export interface StoredNotification {
  data: NewNotification;
  status: NotificationDeliveryStatus;
  attempts: NotificationAttemptRecord[];
}

/** Small in-memory store so unit tests need no database. */
export class InMemoryNotificationStore implements NotificationStore {
  readonly notifications = new Map<string, StoredNotification>();

  create(notification: NewNotification): Promise<string> {
    const id = `n-${this.notifications.size + 1}`;
    this.notifications.set(id, {
      data: notification,
      status: 'PENDING',
      attempts: [],
    });
    return Promise.resolve(id);
  }

  recordAttempt(
    notificationId: string,
    attempt: NotificationAttemptRecord,
  ): Promise<void> {
    this.notifications.get(notificationId)?.attempts.push(attempt);
    return Promise.resolve();
  }

  setStatus(
    notificationId: string,
    status: NotificationDeliveryStatus,
  ): Promise<void> {
    const found = this.notifications.get(notificationId);
    if (found) found.status = status;
    return Promise.resolve();
  }
}
