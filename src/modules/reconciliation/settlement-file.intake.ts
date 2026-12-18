import { Injectable, Logger } from '@nestjs/common';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';
import {
  isReadyForReconciliation,
  parseFileDate,
} from './reconciliation-dates';
import { ReconciliationService } from './reconciliation.service';
import { parseSettlementCsv } from './settlement-file.parser';

/** `<biller name>_<YYYY-MM-DD>.csv`, for example `ElectroCo_2026-12-10.csv`. */
const FILE_NAME = /^(.+)_(\d{4}-\d{2}-\d{2})\.csv$/i;

export interface SettlementIntakeSummary {
  reconciled: number;
  alreadyReconciled: number;
  waiting: number;
  failed: number;
}

/**
 * Reads the settlement files that billers drop in a folder (SETTLEMENT_DIR)
 * and reconciles each one. Used by the nightly worker.
 *
 * A file is only taken when its day is over in Egypt time plus a grace period,
 * and it is reconciled once: the unique (biller, date) key makes a second run
 * a no-op, so the worker can poll safely.
 */
@Injectable()
export class SettlementFileIntake {
  private readonly logger = new Logger(SettlementFileIntake.name);
  /** name + modified time of files already handled, so polling stays quiet. */
  private readonly handled = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  async processDirectory(
    directory: string,
    now: Date = new Date(),
    graceMinutes = 30,
  ): Promise<SettlementIntakeSummary> {
    const summary: SettlementIntakeSummary = {
      reconciled: 0,
      alreadyReconciled: 0,
      waiting: 0,
      failed: 0,
    };

    let names: string[];
    try {
      names = await readdir(directory);
    } catch (error) {
      if (isNotFound(error)) {
        return summary;
      }
      throw error;
    }

    const billers = await this.prisma.biller.findMany({
      select: { id: true, name: true },
    });
    const billerByName = new Map<string, string>(
      billers.map((biller): [string, string] => [
        biller.name.toLowerCase(),
        biller.id,
      ]),
    );

    for (const name of names.sort()) {
      const match = FILE_NAME.exec(name);
      if (!match) continue;

      const fileDate = parseFileDate(match[2]);
      const billerId = billerByName.get(match[1].toLowerCase());
      if (!fileDate || !billerId) {
        this.logger.warn(`Ignoring ${name}: unknown biller or invalid date`);
        continue;
      }
      if (!isReadyForReconciliation(fileDate, now, graceMinutes)) {
        summary.waiting += 1;
        continue;
      }

      const path = join(directory, name);
      try {
        const { mtimeMs } = await stat(path);
        const key = `${name}:${mtimeMs}`;
        if (this.handled.has(key)) continue;

        const lines = parseSettlementCsv(await readFile(path, 'utf8'));
        const result = await this.reconciliation.reconcile({
          billerId,
          fileDate,
          lines,
          now,
        });
        this.handled.add(key);

        if (result.status === 'ALREADY_RECONCILED') {
          summary.alreadyReconciled += 1;
        } else {
          summary.reconciled += 1;
          this.logger.log(
            `Reconciled ${name}: ${result.differences.length} difference(s), ` +
              `${result.resolutions.completed.length} completed, ` +
              `${result.resolutions.refunded.length} refunded`,
          );
        }
      } catch (error) {
        summary.failed += 1;
        this.logger.error(
          `Could not reconcile ${name}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return summary;
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}
