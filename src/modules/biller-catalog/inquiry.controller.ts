import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGatewayTimeoutResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AccountRole } from '@prisma/client';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { DomainError } from '../../shared/domain-error';
import {
  CreateFeePreviewDto,
  CreateInquiryDto,
  FeePreviewResponseDto,
  InquiryResponseDto,
} from './biller-catalog.dto';
import { BillerCatalogService } from './biller-catalog.service';

@Controller('inquiries')
@ApiTags('Inquiries')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.CUSTOMER, AccountRole.AGENT)
export class InquiryController {
  constructor(private readonly billerCatalog: BillerCatalogService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Run a live bill inquiry and quote amount, fee, and total' })
  @ApiBody({ type: CreateInquiryDto })
  @ApiCreatedResponse({ type: InquiryResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  @ApiBadGatewayResponse({ type: ApiErrorResponseDto })
  @ApiGatewayTimeoutResponse({ type: ApiErrorResponseDto })
  inquire(
    @Req() request: AuthenticatedRequest,
    @Body() input: CreateInquiryDto,
  ): Promise<InquiryResponseDto> {
    if (!request.account) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid account identity is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    return this.billerCatalog.runLiveInquiry(
      input,
      { id: request.account.id, role: request.account.role },
      new Date(),
    );
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate a local fee and total preview without calling a biller' })
  @ApiBody({ type: CreateFeePreviewDto })
  @ApiOkResponse({ type: FeePreviewResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  preview(
    @Body() input: CreateFeePreviewDto,
  ): Promise<FeePreviewResponseDto> {
    return this.billerCatalog.previewFee(input, new Date());
  }
}
