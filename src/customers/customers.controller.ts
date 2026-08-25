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
import { CreateAdjustmentDto } from './dto/adjustment.dto';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { ListCustomersDto } from './dto/list-customers.dto';
import { MatchCustomersDto } from './dto/match-customers.dto';
import { AddPhoneDto } from './dto/phone.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { CustomersService } from './customers.service';

// Клиентами управляет ЛЮБОЙ авторизованный сотрудник — только JwtAuthGuard,
// без @Roles. (Сравни с /users, который admin-only.)
// Нет токена → 401.
@ApiTags('customers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post()
  create(@Body() dto: CreateCustomerDto) {
    return this.customersService.create(dto);
  }

  // Батч-матчинг вставленной таблицы склада с базой клиентов (для импорта заказов).
  @Post('match')
  match(@Body() dto: MatchCustomersDto) {
    return this.customersService.match(dto.rows);
  }

  @Get()
  list(@Query() query: ListCustomersDto) {
    return this.customersService.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.findOne(id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customersService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.remove(id);
  }

  // --- Телефоны клиента ---

  // Добавить номер (isPrimary=true — сразу сделать основным).
  @Post(':id/phones')
  addPhone(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddPhoneDto,
  ) {
    return this.customersService.addPhone(id, dto);
  }

  // Сделать номер основным.
  @Patch(':id/phones/:phoneId/primary')
  setPrimaryPhone(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('phoneId', ParseUUIDPipe) phoneId: string,
  ) {
    return this.customersService.setPrimaryPhone(id, phoneId);
  }

  // Удалить номер (единственный удалить нельзя).
  @Delete(':id/phones/:phoneId')
  removePhone(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('phoneId', ParseUUIDPipe) phoneId: string,
  ) {
    return this.customersService.removePhone(id, phoneId);
  }

  // Ручная корректировка баланса (списать долг/бонус/исправить). amount со знаком.
  @Post(':id/adjustments')
  addAdjustment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAdjustmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.customersService.addAdjustment(id, dto, user.userId);
  }
}
