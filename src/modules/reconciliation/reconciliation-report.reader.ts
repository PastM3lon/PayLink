import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { formatFileDate } from './reconciliation-dates';

export interface SettlementFileView {
  id: string;
  billerId: string;
  billerName: string;
  fileDate: string;
  receivedAt: Date;
  lines: Array<{ paymentReference: string; amount: string; status: string }>;
}

export interface ReconciliationDifferenceView {
  id: string;
  type: string;
  paymentId: string | null;
  paymentReference: string;
  paylinkAmount: string | null;
  fileAmount: string | null;
  paylinkState: string | null;
  reviewStatus: string;
}

export interface ReconciliationReportView {
  settlementFileId: string;
  billerId: string;
  billerName: string;
  fileDate: string;
  differenceCount: number;
  differences: ReconciliationDifferenceView[];
}

/** Read side of Reconciliation: what support opens (US-26 AC-10). */
@Injectable()
export class ReconciliationReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async billerExists(billerId: string): Promise<boolean> {
    const biller = await this.prisma.biller.findUnique({
      where: { id: billerId },
      select: { id: true },
    });
    return biller !== null;
  }

  async findFiles(
    fileDate: Date,
    billerId?: string,
  ): Promise<SettlementFileView[]> {
    const files = await this.prisma.settlementFile.findMany({
      where: { fileDate, ...(billerId ? { billerId } : {}) },
      orderBy: { biller: { name: 'asc' } },
      include: {
        biller: { select: { name: true } },
        lines: { orderBy: { paymentReference: 'asc' } },
      },
    });

    return files.map((file) => ({
      id: file.id,
      billerId: file.billerId,
      billerName: file.biller.name,
      fileDate: formatFileDate(file.fileDate),
      receivedAt: file.receivedAt,
      lines: file.lines.map((line) => ({
        paymentReference: line.paymentReference,
        amount: line.amount.toFixed(2),
        status: line.status,
      })),
    }));
  }

  async findReports(
    fileDate: Date,
    billerId?: string,
  ): Promise<ReconciliationReportView[]> {
    const files = await this.prisma.settlementFile.findMany({
      where: { fileDate, ...(billerId ? { billerId } : {}) },
      orderBy: { biller: { name: 'asc' } },
      include: {
        biller: { select: { name: true } },
        reconciliationDifferences: { orderBy: { createdAt: 'asc' } },
      },
    });

    return files.map((file) => ({
      settlementFileId: file.id,
      billerId: file.billerId,
      billerName: file.biller.name,
      fileDate: formatFileDate(file.fileDate),
      differenceCount: file.reconciliationDifferences.length,
      differences: file.reconciliationDifferences.map((difference) => ({
        id: difference.id,
        type: difference.type,
        paymentId: difference.paymentId,
        paymentReference: difference.paymentReference,
        paylinkAmount: difference.paylinkAmount?.toFixed(2) ?? null,
        fileAmount: difference.fileAmount?.toFixed(2) ?? null,
        paylinkState: difference.paylinkState,
        reviewStatus: difference.reviewStatus,
      })),
    }));
  }
}
