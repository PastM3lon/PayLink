import { Injectable } from '@nestjs/common';
import {
  BillerCallType,
  BillerProtocol,
  PaymentState,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { money } from '../../shared/money';
import { cairoBoundsOfFileDate } from './reconciliation-dates';
import type {
  PayLinkPaymentRecord,
  PaymentSource,
} from './reconciliation.types';

/** Unknown payments are re-queried 3 times (1, 5 and 15 minutes). */
const STATUS_QUERY_ATTEMPTS = 3;

/**
 * Database adapter of the PaymentSource port. Read only.
 *
 * "Handled by the biller on day D" means the payment was sent to the biller
 * during Egypt calendar day D (the markSentToBiller transition), so a payment
 * sent at 23:50 on 10 December belongs to the 10 December file (AC-13).
 * Rejected payments never reach a biller, so they are not part of any file.
 */
@Injectable()
export class PrismaPaymentSource implements PaymentSource {
  constructor(private readonly prisma: PrismaService) {}

  async findForBillerOnDate(
    billerId: string,
    fileDate: Date,
  ): Promise<PayLinkPaymentRecord[]> {
    const { startUtc, endUtc } = cairoBoundsOfFileDate(fileDate);

    const rows = await this.prisma.payment.findMany({
      where: {
        billerService: { billerId },
        state: {
          in: [
            PaymentState.COMPLETED,
            PaymentState.FAILED,
            PaymentState.REFUNDED,
            PaymentState.UNKNOWN,
          ],
        },
        transitions: {
          some: {
            event: 'markSentToBiller',
            occurredAt: { gte: startUtc, lte: endUtc },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        reference: true,
        amount: true,
        state: true,
        responseLogs: {
          where: { callType: BillerCallType.STATUS_QUERY },
          select: { attemptNumber: true },
        },
        billerService: {
          select: {
            biller: {
              select: {
                protocol: true,
                supportsStatusQuery: true,
                isAsynchronous: true,
              },
            },
          },
        },
      },
    });

    return rows.map((row) => {
      const biller = row.billerService.biller;
      const supportsQueries =
        biller.supportsStatusQuery &&
        !biller.isAsynchronous &&
        biller.protocol !== BillerProtocol.REST_JSON_ASYNC;

      return {
        id: row.id,
        reference: row.reference,
        // The bill amount sent to the biller, not the total with PayLink's fee.
        amount: money(row.amount.toString()),
        state: row.state,
        statusQueriesExhausted:
          !supportsQueries || row.responseLogs.length >= STATUS_QUERY_ATTEMPTS,
      };
    });
  }
}
