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
import {
  CreateHandoutExpenseDto,
  UpdateHandoutExpenseDto,
} from './dto/handout-expense.dto';
import { HandoutExpensesService } from './handout-expenses.service';

@ApiTags('handout-expenses')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.DRIVER)
@Controller('handouts/:handoutId/expenses')
export class HandoutExpensesController {
  constructor(private readonly expenses: HandoutExpensesService) {}

  @Get()
  list(@Param('handoutId', ParseUUIDPipe) handoutId: string) {
    return this.expenses.list(handoutId);
  }

  @Post()
  create(
    @Param('handoutId', ParseUUIDPipe) handoutId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateHandoutExpenseDto,
  ) {
    return this.expenses.create(handoutId, user, dto);
  }

  @Patch(':expenseId')
  update(
    @Param('handoutId', ParseUUIDPipe) handoutId: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateHandoutExpenseDto,
  ) {
    return this.expenses.update(handoutId, expenseId, user, dto);
  }

  @Delete(':expenseId')
  @HttpCode(204)
  remove(
    @Param('handoutId', ParseUUIDPipe) handoutId: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.expenses.remove(handoutId, expenseId, user);
  }
}
