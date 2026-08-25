import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CustomersService } from '../customers/customers.service';
import { CreateNoteDto } from './dto/create-note.dto';
import { Note } from './note.entity';

@Injectable()
export class NotesService {
  constructor(
    @InjectRepository(Note)
    private readonly notes: Repository<Note>,
    private readonly customers: CustomersService,
  ) {}

  async create(
    customerId: string,
    authorId: string,
    dto: CreateNoteDto,
  ): Promise<Note> {
    // Родитель обязан существовать — иначе 404, не плодим висячие ссылки.
    await this.customers.findOne(customerId);

    const note = this.notes.create({
      body: dto.body,
      customerId,
      authorId, // <- из токена, не из тела запроса
    });
    const saved = await this.notes.save(note);

    // Возвращаем с подгруженным автором (password вырежет ClassSerializerInterceptor)
    return this.findOne(saved.id);
  }

  async findByCustomer(customerId: string): Promise<Note[]> {
    await this.customers.findOne(customerId);

    return this.notes.find({
      where: { customerId },
      relations: { author: true },
      order: { createdAt: 'DESC' }, // лента: свежие сверху
    });
  }

  async findOne(id: string): Promise<Note> {
    const note = await this.notes.findOne({
      where: { id },
      relations: { author: true },
    });
    if (!note) {
      throw new NotFoundException(`Заметка ${id} не найдена`);
    }
    return note;
  }

  async remove(customerId: string, id: string): Promise<void> {
    // Удаляем только если заметка принадлежит именно этому клиенту.
    const result = await this.notes.delete({ id, customerId });
    if (!result.affected) {
      throw new NotFoundException(`Заметка ${id} не найдена`);
    }
  }
}
