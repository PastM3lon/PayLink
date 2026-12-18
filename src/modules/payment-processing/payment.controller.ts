import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { DomainError } from '../../shared/domain-error';
import { CreatePaymentDto, PaymentResponseDto } from './payment.dto';
import { PaymentFlowService } from './payment-flow.service';

@Controller('payments')
@ApiTags('Payments')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.CUSTOMER)
export class PaymentController {
  constructor(private readonly paymentFlow: PaymentFlowService) {}

  @Post()
  @ApiOperation({ summary: 'Create and process a payment' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key for safely retrying this exact request',
  })
  @ApiBody({ type: CreatePaymentDto })
  @ApiCreatedResponse({ type: PaymentResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async create(
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() input: CreatePaymentDto,
  ): Promise<PaymentResponseDto> {
    const accountId = this.getAccountId(request);
    if (
      typeof idempotencyKey !== 'string'
      || idempotencyKey.trim().length === 0
    ) {
      throw new DomainError(
        'MISSING_IDEMPOTENCY_KEY',
        'The Idempotency-Key header is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.paymentFlow.createPayment(
      input,
      accountId,
      idempotencyKey.trim(),
      new Date(),
    );
  }

  @Get(':reference')
  @ApiOperation({ summary: 'Get a payment by reference' })
  @Roles(AccountRole.CUSTOMER, AccountRole.AGENT)
  @ApiOkResponse({ type: PaymentResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async get(
    @Req() request: AuthenticatedRequest,
    @Param('reference') reference: string,
  ): Promise<PaymentResponseDto> {
    return this.paymentFlow.getPayment(
      reference,
      this.getAccountId(request),
    );
  }

  private getAccountId(request: AuthenticatedRequest): string {
    if (!request.account) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid account identity is required',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return request.account.id;
  }
}
