import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BillerProtocol, FeeType } from '@prisma/client';

export class BillerServiceDto {
  @ApiProperty({ example: '11111111-1111-1111-1111-111111111111' })
  id!: string;

  @ApiProperty({ example: 'electricity' })
  name!: string;

  @ApiProperty({ example: ['meterNumber'], type: [String] })
  requiredFields!: string[];

  @ApiProperty({ example: '5.00' })
  minAmount!: string;

  @ApiProperty({ example: '10000.00' })
  maxAmount!: string;

  @ApiProperty({ enum: FeeType, example: FeeType.FIXED })
  feeType!: FeeType;
}

export class BillerCatalogItemDto {
  @ApiProperty({ example: '22222222-2222-2222-2222-222222222222' })
  id!: string;

  @ApiProperty({ example: 'ElectroCo' })
  name!: string;

  @ApiProperty({ enum: BillerProtocol, example: BillerProtocol.REST_JSON })
  protocol!: BillerProtocol;

  @ApiProperty({ example: true })
  supportsLiveInquiry!: boolean;

  @ApiProperty({ example: true })
  supportsStatusQuery!: boolean;

  @ApiProperty({ example: false })
  isAsynchronous!: boolean;

  @ApiProperty({ type: [BillerServiceDto] })
  services!: BillerServiceDto[];
}

export class CreateInquiryDto {
  @ApiProperty({ example: '11111111-1111-1111-1111-111111111111' })
  billerServiceId!: string;

  @ApiProperty({
    additionalProperties: true,
    example: { meterNumber: 'MTR-1001' },
    type: 'object',
  })
  billInput!: Record<string, unknown>;

  @ApiPropertyOptional({
    example: '33333333-3333-3333-3333-333333333333',
    description: 'Optional target customer account ID when an agent runs an inquiry',
  })
  customerId?: string;
}

export class InquiryResponseDto {
  @ApiProperty({ example: '44444444-4444-4444-4444-444444444444' })
  inquiryId!: string;

  @ApiProperty({ example: '11111111-1111-1111-1111-111111111111' })
  billerServiceId!: string;

  @ApiProperty({ example: '350.00' })
  amount!: string;

  @ApiProperty({ example: '2.50' })
  fee!: string;

  @ApiProperty({ example: '352.50' })
  total!: string;

  @ApiProperty({ example: 'EGP' })
  currency!: 'EGP';

  @ApiProperty({ example: 'Demo ElectroCo Customer' })
  customerName!: string;

  @ApiProperty({ example: false })
  isPromotional!: boolean;
}

export class CreateFeePreviewDto {
  @ApiProperty({ example: '11111111-1111-1111-1111-111111111111' })
  billerServiceId!: string;

  @ApiProperty({ example: '50.00' })
  amount!: string;
}

export class FeePreviewResponseDto {
  @ApiProperty({ example: '11111111-1111-1111-1111-111111111111' })
  billerServiceId!: string;

  @ApiProperty({ example: '50.00' })
  amount!: string;

  @ApiProperty({ example: '1.00' })
  fee!: string;

  @ApiProperty({ example: '51.00' })
  total!: string;

  @ApiProperty({ example: 'EGP' })
  currency!: 'EGP';

  @ApiProperty({ example: false })
  isPromotional!: boolean;
}
