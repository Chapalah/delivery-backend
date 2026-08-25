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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AssignOrdersDto } from './dto/assign-orders.dto';
import { CreateHandoutDto } from './dto/create-handout.dto';
import { ListHandoutsDto } from './dto/list-handouts.dto';
import { ReorderOrdersDto } from './dto/reorder-orders.dto';
import { HandoutsService } from './handouts.service';

// Выдачами управляет любой авторизованный сотрудник (как /orders): только JwtAuthGuard.
@ApiTags('handouts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('handouts')
export class HandoutsController {
  constructor(private readonly handouts: HandoutsService) {}

  @Post()
  create(@Body() dto: CreateHandoutDto) {
    return this.handouts.create(dto);
  }

  @Get()
  list(@Query() query: ListHandoutsDto) {
    return this.handouts.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.handouts.findOne(id);
  }

  // Путь 1: привязать существующие заказы.
  @Post(':id/orders')
  assignOrders(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignOrdersDto,
  ) {
    return this.handouts.assignOrders(id, dto.orderIds);
  }

  // Drag&drop: передать полный список заказов выдачи в новом порядке.
  @Patch(':id/orders')
  reorderOrders(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReorderOrdersDto,
  ) {
    return this.handouts.reorderOrders(id, dto.orderIds);
  }

  @Delete(':id/orders/:orderId')
  @HttpCode(204)
  unassignOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.handouts.unassignOrder(id, orderId);
  }

  // Заморозить выдачу. Кто закрыл — из токена.
  @Post(':id/close')
  close(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.handouts.close(id, user.userId);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.handouts.remove(id);
  }
}
