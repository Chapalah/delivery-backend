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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateOrderNoteDto } from './dto/create-order-note.dto';
import { UpdateOrderNoteDto } from './dto/update-order-note.dto';
import { OrderNotesService } from './order-notes.service';

// Вложенный роут: заметка не существует вне заказа. Доступ — любой сотрудник.
// Нет PATCH: лента append-only.
@ApiTags('order-notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('orders/:orderId/notes')
export class OrderNotesController {
  constructor(private readonly notesService: OrderNotesService) {}

  @Post()
  create(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateOrderNoteDto,
  ) {
    return this.notesService.create(orderId, user.userId, dto);
  }

  @Get()
  findByOrder(@Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.notesService.findByOrder(orderId);
  }

  @Patch(':noteId')
  update(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateOrderNoteDto,
  ) {
    return this.notesService.update(orderId, noteId, user, dto);
  }

  @Delete(':noteId')
  @HttpCode(204)
  remove(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ) {
    return this.notesService.remove(orderId, noteId);
  }
}
