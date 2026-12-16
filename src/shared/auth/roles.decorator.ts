import { SetMetadata } from '@nestjs/common';
import type { AccountRole } from '@prisma/client';

export const ROLES_KEY = 'paylink:roles';

export const Roles = (...roles: AccountRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
