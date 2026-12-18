import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../shared/auth/public.decorator';
import { TopUpNetCallbackDto } from './topupnet-callback.dto';
import { TopUpNetCallbackService } from './topupnet-callback.service';

@ApiTags('Biller Callbacks')
@Controller('callbacks')
export class TopUpNetCallbackController {
  constructor(private readonly callbackService: TopUpNetCallbackService) {}

  @Post('topupnet')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Receive TopUpNet payment callback' })
  @ApiBody({ type: TopUpNetCallbackDto })
  @ApiOkResponse({
    description: 'Callback received and logged (always returns 200)',
    schema: {
      type: 'object',
      properties: {
        received: { type: 'boolean', example: true },
        callbackId: { type: 'string', format: 'uuid' },
        outcome: { type: 'string', enum: ['APPLIED', 'IGNORED'] },
        ignoreReason: { type: 'string', nullable: true },
        paymentState: { type: 'string', nullable: true },
        applied: { type: 'boolean' },
      },
    },
  })
  async handleCallback(@Body() dto: TopUpNetCallbackDto) {
    const result = await this.callbackService.handleCallback(dto);
    return {
      received: true,
      callbackId: result.callbackId,
      outcome: result.outcome,
      ignoreReason: result.ignoreReason ?? null,
      paymentState: result.paymentState ?? null,
      applied: result.applied,
    };
  }
}
