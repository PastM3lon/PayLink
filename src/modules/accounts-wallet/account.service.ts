import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AccountRole,
  Prisma,
  VerificationLevel,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import type { RegisterAccountInput, RegisteredAccount } from './account.types';
import { normalizeEmail } from './email';

@Injectable()
export class AccountService {
  constructor(private readonly prisma: PrismaService) {}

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
