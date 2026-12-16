import { Global, Module } from '@nestjs/common';
import { PaymentEventPublisher } from './payment-event-publisher';

/**
 * One shared publisher for the whole application. Payment Processing injects
 * PaymentEventPublisher and calls publish(); Notifications (and later other
 * modules) subscribe to it without the payment code knowing about them.
 */
@Global()
@Module({
  providers: [PaymentEventPublisher],
  exports: [PaymentEventPublisher],
})
export class PaymentEventsModule {}
