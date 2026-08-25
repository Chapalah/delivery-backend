import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CitiesModule } from '../cities/cities.module';
import { LedgerModule } from '../ledger/ledger.module';
import { Order } from '../orders/order.entity';
import { OrdersModule } from '../orders/orders.module';
import { HandoutExpense } from './handout-expense.entity';
import { HandoutExpensesController } from './handout-expenses.controller';
import { HandoutExpensesService } from './handout-expenses.service';
import { HandoutLine } from './handout-line.entity';
import { Handout } from './handout.entity';
import { HandoutsController } from './handouts.controller';
import { HandoutsService } from './handouts.service';

@Module({
  imports: [
    // Order тут для прямых запросов (привязка/сводка); Handout/HandoutLine — свои таблицы.
    TypeOrmModule.forFeature([Handout, HandoutLine, HandoutExpense, Order]),
    CitiesModule, // проверка города при создании выдачи
    LedgerModule, // подтверждённые оплаты для сводок
    OrdersModule, // общий hydrate живых заказов выдачи
  ],
  controllers: [HandoutsController, HandoutExpensesController],
  providers: [HandoutsService, HandoutExpensesService],
})
export class HandoutsModule {}
