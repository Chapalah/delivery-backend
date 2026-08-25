import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExtraModels, ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ListPaymentsDto } from './dto/list-payments.dto';
import { LedgerService } from './ledger.service';

@ApiTags('payments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@ApiExtraModels(ListPaymentsDto)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly ledger: LedgerService) {}

  // Общий реестр оплат. Для бейджа ожидающего безнала достаточно
  // confirmed=false&method=cashless&limit=1 и взять meta.total.
  @Get()
  list(@Query() query: ListPaymentsDto) {
    return this.ledger.listPayments(query);
  }
}
