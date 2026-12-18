import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SettlementFileIntake } from './settlement-file.intake';

/**
 * The nightly reconciliation job (decision 49: midnight). It polls a folder
 * and only takes files whose day is already over in Egypt time (plus a grace
 * period), so the real work starts right after midnight without a cron string.
 *
 * Environment:
 *   SETTLEMENT_DIR                    folder with the files (default /data/settlements)
 *   RECONCILIATION_POLL_SECONDS       how often to look (default 60)
 *   RECONCILIATION_GRACE_MINUTES      wait after midnight (default 30)
 */
@Injectable()
export class ReconciliationRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReconciliationRunner.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly intake: SettlementFileIntake) {}

  onModuleInit(): void {
    void this.tick();
    const seconds = Number(process.env.RECONCILIATION_POLL_SECONDS ?? '60');
    this.timer = setInterval(() => void this.tick(), seconds * 1_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.intake.processDirectory(
        process.env.SETTLEMENT_DIR ?? '/data/settlements',
        new Date(),
        Number(process.env.RECONCILIATION_GRACE_MINUTES ?? '30'),
      );
    } catch (error) {
      this.logger.error(
        'Reconciliation run failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
