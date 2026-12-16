import type { HttpStatus } from '@nestjs/common';

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: HttpStatus,
    public readonly details: Readonly<Record<string, unknown>> | null = null,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
