import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateNoteDto } from './dto/create-note.dto';
import { NotesService } from './notes.service';

// Вложенный роут: заметка не существует вне клиента, поэтому URL отражает иерархию.
// Доступ — любой авторизованный сотрудник (как и /customers).
// Нет PATCH: лента append-only, историю не переписываем.
@ApiTags('notes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('customers/:customerId/notes')
export class NotesController {
  constructor(private readonly notesService: NotesService) {}

  @Post()
  create(
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateNoteDto,
  ) {
    // Автор берётся из токена (user.userId), а не из тела — клиент не может им притвориться.
    return this.notesService.create(customerId, user.userId, dto);
  }

  @Get()
  findByCustomer(@Param('customerId', ParseUUIDPipe) customerId: string) {
    return this.notesService.findByCustomer(customerId);
  }

  @Delete(':noteId')
  @HttpCode(204)
  remove(
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ) {
    return this.notesService.remove(customerId, noteId);
  }
}
