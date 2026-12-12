import { ApiProperty } from '@nestjs/swagger';

export class RegisterAccountDto {
  @ApiProperty({
    description: 'Customer display name',
    example: 'Jane Customer',
    maxLength: 191,
  })
  name!: string;

  @ApiProperty({
    description: 'Customer email address; normalized before persistence',
    example: 'jane@example.com',
    format: 'email',
    maxLength: 191,
  })
  email!: string;
}

export class AccountCreatedResponseDto {
  @ApiProperty({
    description: 'UUID of the newly created customer account',
    example: '7f1e2d3c-4b5a-6789-0123-456789abcdef',
    format: 'uuid',
  })
  id!: string;
}
