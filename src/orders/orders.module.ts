import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CitiesModule } from '../cities/cities.module';
import { CustomersModule } from '../customers/customers.module';
import { LedgerModule } from '../ledger/ledger.module';
import { OrderNote } from '../order-notes/order-note.entity';
import { SettingsModule } from '../settings/settings.module';
import { TariffsModule } from '../tariffs/tariffs.module';
import { OrderPosition } from './order-position.entity';
import { Order } from './order.entity';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Order, OrderPosition, OrderNote]),
    CustomersModule, // проверить, что клиент существует
    CitiesModule, // проверить город + брать его для связи
    TariffsModule, // тарифы позиций (+ дефолтный)
    SettingsModule, // минимальный чек заказа
    LedgerModule, // начисления/оплаты в лицевой счёт клиента
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  // Экспорт — заметкам заказа (OrderNotesModule) нужно проверять, что заказ есть.
  exports: [OrdersService],
})
export class OrdersModule {}
