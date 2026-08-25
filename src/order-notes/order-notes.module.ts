import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { OrdersModule } from '../orders/orders.module';
import { OrderNote } from './order-note.entity';
import { OrderNotesController } from './order-notes.controller';
import { OrderNotesService } from './order-notes.service';

@Module({
  // OrdersModule — чтобы через OrdersService проверять, что заказ существует
  imports: [TypeOrmModule.forFeature([OrderNote]), OrdersModule],
  controllers: [OrderNotesController],
  providers: [OrderNotesService],
})
export class OrderNotesModule {}
