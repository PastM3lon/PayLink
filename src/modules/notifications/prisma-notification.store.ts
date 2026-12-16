import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  NewNotification,
  NotificationAttemptRecord,
  NotificationDeliveryStatus,
  NotificationStore,
} from './notification.types';

/** The error column is VARCHAR(191), so longer messages must be cut. */
const MAX_ERROR_LENGTH = 191;

@Injectable()
export class PrismaNotificationStore implements NotificationStore {
  constructor(private readonly prisma: PrismaService) {}

  async create(notification: NewNotification): Promise<string> {
    const row = await this.prisma.notification.create({
      data: {
        paymentId: notification.paymentId,
        recipientId: notification.recipientId,
        channel: notification.channel,
        templateId: notification.templateId,
        body: notification.body,
        status: 'PENDING',
      },
      select: { id: true },
    });
    return row.id;
  }

  async recordAttempt(
    notificationId: string,
    attempt: NotificationAttemptRecord,
  ): Promise<void> {
    await this.prisma.notificationAttempt.create({
      data: {
        notificationId,
        attemptNumber: attempt.attemptNumber,
        attemptedAt: new Date(),
        success: attempt.success,
        error: attempt.error?.slice(0, MAX_ERROR_LENGTH) ?? null,
      },
    });
  }

  async setStatus(
    notificationId: string,
    status: NotificationDeliveryStatus,
  ): Promise<void> {
    await this.prisma.notification.update({
      where: { id: notificationId },
      data: { status },
    });
  }
}
