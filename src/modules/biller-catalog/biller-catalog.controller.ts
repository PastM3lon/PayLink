import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountRole } from '@prisma/client';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { Roles } from '../../shared/auth/roles.decorator';
import { DomainError } from '../../shared/domain-error';
import { BillerCatalogItemDto } from './biller-catalog.dto';
import { BillerCatalogService } from './biller-catalog.service';

function parseOptionalBoolean(
  raw: string | undefined,
  field: string,
): boolean | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new DomainError(
    'INVALID_QUERY_PARAMETER',
    `${field} must be "true" or "false"`,
    HttpStatus.BAD_REQUEST,
    { field },
  );
}

@Controller('billers')
@ApiTags('Billers')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.CUSTOMER, AccountRole.AGENT)
export class BillerCatalogController {
  constructor(private readonly billerCatalog: BillerCatalogService) {}

  @Get()
  @ApiOperation({ summary: 'List active billers and active services' })
  @ApiQuery({
    name: 'supportsLiveInquiry',
    required: false,
    type: Boolean,
    description: 'Optional filter for billers that support live inquiry',
  })
  @ApiOkResponse({ type: BillerCatalogItemDto, isArray: true })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  list(
    @Query('supportsLiveInquiry') supportsLiveInquiry?: string,
  ): Promise<BillerCatalogItemDto[]> {
    return this.billerCatalog.listBillers({
      supportsLiveInquiry: parseOptionalBoolean(
        supportsLiveInquiry,
        'supportsLiveInquiry',
      ),
    });
  }
}
