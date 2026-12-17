import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AccountRole,
  AuditActorType,
  Prisma,
  VerificationLevel,
} from '@prisma/client';
import type { Account } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { isAtLeastDaysOld } from '../../shared/time';
import { AuditLog } from '../audit';
import { ConfigurationService } from '../configuration/configuration.service';
import { CONFIGURATION_KEYS } from '../configuration/configuration.keys';
import type { AccountBlockReason } from './account-block-reason';
import type { RegisterAccountInput, RegisteredAccount } from './account.types';
import { normalizeEmail } from './email';

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configuration: ConfigurationService,
    private readonly auditLog: AuditLog,
  ) {}

  async register(input: RegisterAccountInput): Promise<RegisteredAccount> {
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    const email =
      typeof input?.email === 'string' ? normalizeEmail(input.email) : '';

    if (name.length === 0 || name.length > 191) {
      throw new DomainError(
        'INVALID_REGISTRATION',
        'Name must contain between 1 and 191 characters',
        HttpStatus.BAD_REQUEST,
        { field: 'name' },
      );
    }

    if (
      email.length > 191 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new DomainError(
        'INVALID_REGISTRATION',
        'A valid email address is required',
        HttpStatus.BAD_REQUEST,
        { field: 'email' },
      );
    }

    const createdAt = new Date();
    try {
      const account = await this.prisma.$transaction(async (transaction) => {
        const createdAccount = await transaction.account.create({
          data: {
            id: randomUUID(),
            name,
            email,
            role: AccountRole.CUSTOMER,
            verificationLevel: VerificationLevel.BASIC,
            createdAt,
            wallet: {
              create: {
                id: randomUUID(),
                createdAt,
              },
            },
          },
          include: { wallet: true },
        });

        if (!createdAccount.wallet) {
          throw new Error('Registered account was created without its wallet');
        }

        return createdAccount;
      });

      return { id: account.id };
    } catch (error: unknown) {
      if (isEmailUniqueViolation(error)) {
        throw new DomainError(
          'DUPLICATE_EMAIL',
          'An account with this email already exists',
          HttpStatus.CONFLICT,
          { field: 'email' },
        );
      }
      throw error;
    }
  }

  async upgradeIfEligible(
    account: Account,
    now: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<Account> {
    if (account.verificationLevel !== VerificationLevel.BASIC) {
      return account;
    }

    let thresholdDays: number;
    try {
      thresholdDays = await this.configuration.getDuration(
        CONFIGURATION_KEYS.account.verifiedUpgradeDays,
      );
    } catch (error: unknown) {
      if (error instanceof DomainError && error.code === 'CONFIGURATION_NOT_FOUND') {
        return account;
      }
      throw error;
    }
    if (!isAtLeastDaysOld(account.createdAt, thresholdDays, now)) {
      return account;
    }

    const upgrade = async (
      transaction: Prisma.TransactionClient,
    ): Promise<Account> => {
      const result = await transaction.account.updateMany({
        where: {
          id: account.id,
          verificationLevel: VerificationLevel.BASIC,
        },
        data: { verificationLevel: VerificationLevel.VERIFIED },
      });

      if (result.count > 0) {
        await this.auditLog.record(
          {
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            action: 'ACCOUNT_VERIFICATION_UPGRADED',
            reason: `Account age reached the configured ${thresholdDays}-day threshold`,
            subjectType: 'account',
            subjectId: account.id,
            ownerAccountId: account.id,
            oldValue: VerificationLevel.BASIC,
            newValue: VerificationLevel.VERIFIED,
            occurredAt: now,
          },
          transaction,
        );
      }

      return transaction.account.findUniqueOrThrow({
        where: { id: account.id },
      });
    };

    return tx ? upgrade(tx) : this.prisma.$transaction(upgrade);
  }

  async block(
    accountId: string,
    reason: AccountBlockReason,
    by: string,
  ): Promise<{ id: string; blocked: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const account = await tx.account.findUnique({
        where: { id: accountId },
        select: { role: true },
      });
      if (!account) {
        throw new DomainError(
          'ACCOUNT_NOT_FOUND',
          'The account to block was not found',
          HttpStatus.NOT_FOUND,
          { accountId },
        );
      }
      if (
        account.role !== AccountRole.CUSTOMER &&
        account.role !== AccountRole.AGENT
      ) {
        throw new DomainError(
          'ACCOUNT_NOT_BLOCKABLE',
          'Only customer and agent accounts can be manually blocked',
          HttpStatus.CONFLICT,
          { accountId },
        );
      }

      const now = new Date();
      const updated = await tx.account.update({
        where: { id: accountId },
        data: { blocked: true, blockReason: reason },
      });
      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: by,
          action: 'ACCOUNT_BLOCKED',
          reason,
          subjectType: 'account',
          subjectId: accountId,
          ownerAccountId: accountId,
          oldValue: 'blocked=false',
          newValue: `blocked=true; reason=${reason}`,
          occurredAt: now,
        },
        tx,
      );

      return { id: updated.id, blocked: updated.blocked };
    });
  }

  async unblock(
    accountId: string,
    by: string,
  ): Promise<{ id: string; blocked: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const account = await tx.account.findUnique({
        where: { id: accountId },
        select: { id: true },
      });
      if (!account) {
        throw new DomainError(
          'ACCOUNT_NOT_FOUND',
          'The account to unblock was not found',
          HttpStatus.NOT_FOUND,
          { accountId },
        );
      }

      const now = new Date();
      const updated = await tx.account.update({
        where: { id: accountId },
        data: {
          blocked: false,
          blockedUntil: null,
          blockReason: null,
        },
      });
      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: by,
          action: 'ACCOUNT_UNBLOCKED',
          reason: 'Manual account unblock',
          subjectType: 'account',
          subjectId: accountId,
          ownerAccountId: accountId,
          oldValue: 'blocked=true or temporarily blocked',
          newValue: 'blocked=false; blocked_until=null; block_reason=null',
          occurredAt: now,
        },
        tx,
      );

      return { id: updated.id, blocked: updated.blocked };
    });
  }
}

function isEmailUniqueViolation(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.some((field) => String(field).toLowerCase().includes('email'));
  }
  return typeof target === 'string' && target.toLowerCase().includes('email');
}
