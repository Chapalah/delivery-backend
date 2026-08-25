import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CitiesModule } from '../cities/cities.module';
import { LedgerModule } from '../ledger/ledger.module';
import { Customer } from './customer.entity';
import { CustomerPhone } from './customer-phone.entity';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Customer, CustomerPhone]),
    CitiesModule,
    LedgerModule,
  ],
  controllers: [CustomersController],
  providers: [CustomersService],
  // Экспортируем — понадобится будущему OrdersModule (заказ ссылается на клиента)
  exports: [CustomersService],
})
export class CustomersModule {}
