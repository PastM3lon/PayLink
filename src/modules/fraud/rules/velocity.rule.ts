import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditActorType } from '@prisma/client';
import { AuditLog } from '../../audit';
import { ConfigurationService, CONFIGURATION_KEYS } from '../../configuration';
import { DomainError } from '../../../shared/domain-error';
import type { Tx } from '../../accounts-wallet';
import type { FraudContext, FraudResult } from '../fraud.types';
import type { FraudRule } from './fraud-rule';

const VELOCITY_REJECTION_REASON = 'too many payment attempts';

@Injectable()
export class VelocityRule implements FraudRule {
  constructor(
    private readonly configuration: ConfigurationService,
    private readonly auditLog: AuditLog,
  ) {}

  async evaluate(context: FraudContext, tx: Tx): Promise<FraudResult> {
    const [maxAttempts, windowSeconds, blockMinutes] = await Promise.all([
      this.configuration.getInt(CONFIGURATION_KEYS.velocity.maxPayments),
      this.configuration.getDuration(
        CONFIGURATION_KEYS.velocity.windowSeconds,
      ),
      this.configuration.getDuration(CONFIGURATION_KEYS.velocity.blockMinutes),
    ]);
    if (maxAttempts < 1 || windowSeconds < 1 || blockMinutes < 1) {
      throw new DomainError(
        'CONFIGURATION_INVALID_VELOCITY',
        'Velocity thresholds and durations must be greater than zero',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const where = {
      payerId: context.payerAccountId,
      createdAt: {
        gte: new Date(context.now.getTime() - windowSeconds * 1000),
        lte: context.now,
      },
      ...(context.excludePaymentId
        ? { id: { not: context.excludePaymentId } }
        : {}),
    };
    const attempts = await tx.payment.count({ where });
    if (attempts < maxAttempts) {
      return { passed: true, blockAccount: false };
    }

    const blockedUntil = new Date(
      context.now.getTime() + blockMinutes * 60_000,
    );
    await tx.account.update({
      where: { id: context.payerAccountId },
      data: {
        blockedUntil,
        blockReason: VELOCITY_REJECTION_REASON,
      },
    });
    await this.auditLog.record(
      {
        actorType: AuditActorType.SYSTEM,
        actorId: null,
        action: 'ACCOUNT_TEMPORARILY_BLOCKED',
        reason: VELOCITY_REJECTION_REASON,
        subjectType: 'account',
        subjectId: context.payerAccountId,
        ownerAccountId: context.payerAccountId,
        occurredAt: context.now,
      },
      tx,
    );

    return {
      passed: false,
      reason: VELOCITY_REJECTION_REASON,
      blockAccount: true,
    };
  }
}
