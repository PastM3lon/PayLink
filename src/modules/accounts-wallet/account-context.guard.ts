import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';

@Injectable()
export class AccountContext implements CanActivate {
  /**
   * Validates and attaches the authenticated account context to the request.
   */
  canActivate(_context: ExecutionContext): boolean {
    void _context;
    throw new Error('Not implemented: AccountContext.canActivate');
  }
}
