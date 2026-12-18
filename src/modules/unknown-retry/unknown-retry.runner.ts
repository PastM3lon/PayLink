import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { UnknownRetryService } from './unknown-retry.service';

/** Runs the retry command once at startup, then on a short poll interval. */
@Injectable()
export class UnknownRetryRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UnknownRetryRunner.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly retry: UnknownRetryService) {}

  onModuleInit(): void {
    void this.tick();
    const seconds = Number(process.env.UNKNOWN_RETRY_POLL_SECONDS ?? '30');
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
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      await this.retry.retryDue();
    } catch (error) {
      this.logger.error(
        'Unknown retry command failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
