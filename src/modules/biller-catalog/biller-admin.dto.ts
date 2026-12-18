import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BillerProtocol, FeeType } from '@prisma/client';
import { BillerCatalogItemDto, BillerServiceDto } from './biller-catalog.dto';

export class AdminBillerServiceDto extends BillerServiceDto {
  @ApiProperty({ example: true })
  active!: boolean;
}

export class AdminBillerCatalogItemDto extends BillerCatalogItemDto {
  @ApiProperty({ example: true })
  active!: boolean;

  @ApiProperty({ type: [AdminBillerServiceDto] })
  declare services: AdminBillerServiceDto[];
}

export class CreateBillerServiceDto {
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

  @ApiPropertyOptional({ example: true, default: true })
  active?: boolean;

  @ApiPropertyOptional({ example: 'Add electricity service' })
  reason?: string;
}

export class CreateBillerDto {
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

  @ApiPropertyOptional({ example: true, default: true })
  active?: boolean;

  @ApiPropertyOptional({ type: [CreateBillerServiceDto] })
  services?: CreateBillerServiceDto[];

  @ApiPropertyOptional({ example: 'Onboard new biller' })
  reason?: string;
}

export class UpdateBillerDto {
  @ApiPropertyOptional({ example: 'ElectroCo v2' })
  name?: string;

  @ApiPropertyOptional({ enum: BillerProtocol, example: BillerProtocol.REST_JSON })
  protocol?: BillerProtocol;

  @ApiPropertyOptional({ example: true })
  supportsLiveInquiry?: boolean;

  @ApiPropertyOptional({ example: true })
  supportsStatusQuery?: boolean;

  @ApiPropertyOptional({ example: false })
  isAsynchronous?: boolean;

  @ApiPropertyOptional({ example: true })
  active?: boolean;

  @ApiPropertyOptional({ example: 'Update biller capabilities' })
  reason?: string;
}

export class UpdateBillerServiceDto {
  @ApiPropertyOptional({ example: 'electricity' })
  name?: string;

  @ApiPropertyOptional({ example: ['meterNumber'], type: [String] })
  requiredFields?: string[];

  @ApiPropertyOptional({ example: '10.00' })
  minAmount?: string;

  @ApiPropertyOptional({ example: '5000.00' })
  maxAmount?: string;

  @ApiPropertyOptional({ enum: FeeType, example: FeeType.FIXED })
  feeType?: FeeType;

  @ApiPropertyOptional({ example: true })
  active?: boolean;

  @ApiPropertyOptional({ example: 'Adjust service amount bounds' })
  reason?: string;
}

export class DisableCatalogItemDto {
  @ApiPropertyOptional({ example: 'Maintenance window' })
  reason?: string;
}
