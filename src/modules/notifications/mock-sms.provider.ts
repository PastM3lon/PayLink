import { Injectable } from '@nestjs/common';
import type { ChannelProvider } from './notification.types';

export interface SentSms {
  recipientId: string;
  body: string;
}

/**
 * Stand-in for a real SMS gateway. Set SMS_MOCK_DOWN=true (or call setDown)
 * to make it fail on purpose, like the hard case "SMS provider is down".
 */
@Injectable()
export class MockSmsProvider implements ChannelProvider {
  readonly sent: SentSms[] = [];
  private down = process.env.SMS_MOCK_DOWN === 'true';

  setDown(down: boolean): void {
    this.down = down;
  }

  send(recipientId: string, body: string): Promise<void> {
    if (this.down) {
      return Promise.reject(new Error('SMS provider unavailable'));
    }
    this.sent.push({ recipientId, body });
    return Promise.resolve();
  }
}
