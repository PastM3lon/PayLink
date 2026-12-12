import { SetMetadata } from '@nestjs/common';

export const PUBLIC_KEY = 'paylink:public';

export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(PUBLIC_KEY, true);
