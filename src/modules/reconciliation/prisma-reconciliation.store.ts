import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import type { Money } from '../../shared/money';
import type {
  ReconciliationReportToSave,
  ReconciliationStore,
} from './reconciliation.types';

/** New differences start here; support moves them on after reviewing them. */
export const REVIEW_STATUS_PENDING = 'PENDING_REVIEW';

/** Database adapter of the ReconciliationStore port. */
@Injectable()
export class PrismaReconciliationStore implements ReconciliationStore {
  constructor(private readonly prisma: PrismaService) {}

  async fileExists(billerId: string, fileDate: Date): Promise<boolean> {
    const file = await this.prisma.settlementFile.findUnique({
      where: { billerId_fileDate: { billerId, fileDate } },
      select: { id: true },
    });
    return file !== null;
  }

  async saveReport(report: ReconciliationReportToSave): Promise<string> {
    const { billerId, fileDate, lines, differences } = report;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const file = await tx.settlementFile.create({
          data: { billerId, fileDate },
          select: { id: true },
        });

        if (lines.length > 0) {
          await tx.settlementLine.createMany({
            data: lines.map((line) => ({
              settlementFileId: file.id,
              paymentReference: line.paymentReference,
              amount: toDecimal(line.amount),
              status: line.status,
            })),
          });
        }

        if (differences.length > 0) {
          await tx.reconciliationDifference.createMany({
            data: differences.map((difference) => ({
              reportDate: fileDate,
              settlementFileId: file.id,
              paymentId: difference.paymentId ?? null,
              paymentReference: difference.paymentReference,
              type: difference.type,
              paylinkAmount: difference.paylinkAmount
                ? toDecimal(difference.paylinkAmount)
                : null,
              fileAmount: difference.fileAmount
                ? toDecimal(difference.fileAmount)
                : null,
              paylinkState: difference.paylinkState ?? null,
              reviewStatus: REVIEW_STATUS_PENDING,
            })),
          });
        }

        return file.id;
      });
    } catch (error) {
      // Two uploads of the same biller and day at the same moment: the unique
      // (biller, date) key lets only one of them in.
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw new DomainError(
          'SETTLEMENT_FILE_ALREADY_RECONCILED',
          'A settlement file for this biller and date was already reconciled',
          HttpStatus.CONFLICT,
          { billerId },
        );
      }
      throw error;
    }
  }
}

function toDecimal(value: Money): Prisma.Decimal {
  return new Prisma.Decimal(value.toFixed(2));
}
