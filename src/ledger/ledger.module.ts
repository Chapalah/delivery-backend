import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { LedgerEntry } from './ledger-entry.entity';
import { LedgerService } from './ledger.service';
import { PaymentsController } from './payments.controller';

// Лицевой счёт клиента: начисления за заказы, оплаты (с подтверждением), корректировки.
// Импортируется в Orders/Customers/Handouts — они читают баланс и двигают движения.
@Module({
  imports: [TypeOrmModule.forFeature([LedgerEntry])],
  controllers: [PaymentsController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
