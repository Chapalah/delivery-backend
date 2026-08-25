import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UserRole } from '../users/user.entity';
import { BatchCreateOrdersDto } from './dto/batch-create-orders.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  CancelPaymentDto,
  CreatePaymentDto,
  ReplacePaymentDto,
} from './dto/payment.dto';
import { ListOrdersDto } from './dto/list-orders.dto';
import { UpdatePositionStatusDto } from './dto/update-position-status.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { OrdersService } from './orders.service';

// Заказами управляет любой авторизованный сотрудник (как /customers): только JwtAuthGuard.
@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  create(@Body() dto: CreateOrderDto) {
    return this.ordersService.create(dto);
  }

  // Батч-создание из распарсенной таблицы склада (клиенты уже отрезолвлены фронтом).
  @Post('batch')
  batchCreate(@Body() dto: BatchCreateOrdersDto) {
    return this.ordersService.batchCreate(dto);
  }

  @Get()
  list(@Query() query: ListOrdersDto) {
    return this.ordersService.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.ordersService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOrderDto) {
    return this.ordersService.update(id, dto);
  }

  // Отменить/восстановить позицию — заказ пересчитает деньги.
  @Patch(':id/positions/:positionId')
  setPositionStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('positionId', ParseUUIDPipe) positionId: string,
    @Body() dto: UpdatePositionStatusDto,
  ) {
    return this.ordersService.setPositionStatus(id, positionId, dto.status);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.ordersService.remove(id);
  }

  // --- Оплаты заказа (реестр движений) ---

  // Записать оплату, активировать charge; markDelivered атомарно завершает доставку.
  // amount = 0 с markDelivered фиксирует полный долг без payment-строки.
  @Post(':id/payments')
  addPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePaymentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ordersService.addPayment(id, dto, user.userId);
  }

  // Подтвердить приход оплаты → сумма вливается в баланс клиента.
  @Post(':id/payments/:paymentId/confirm')
  confirmPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ordersService.confirmPayment(id, paymentId, user.userId);
  }

  @Post(':id/payments/:paymentId/cancel')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  cancelPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CancelPaymentDto,
  ) {
    return this.ordersService.cancelPayment(
      id,
      paymentId,
      user.userId,
      dto.reason,
    );
  }

  @Post(':id/payments/:paymentId/replace')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  replacePayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: ReplacePaymentDto,
  ) {
    return this.ordersService.replacePayment(id, paymentId, user.userId, dto);
  }

  // Удалить не подтверждённую оплату.
  @Delete(':id/payments/:paymentId')
  removePayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.ordersService.removePayment(id, paymentId);
  }
}
