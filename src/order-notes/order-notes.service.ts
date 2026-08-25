import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { OrdersService } from '../orders/orders.service';
import { UserRole } from '../users/user.entity';
import { CreateOrderNoteDto } from './dto/create-order-note.dto';
import { UpdateOrderNoteDto } from './dto/update-order-note.dto';
import { OrderNote } from './order-note.entity';

@Injectable()
export class OrderNotesService {
  constructor(
    @InjectRepository(OrderNote)
    private readonly notes: Repository<OrderNote>,
    private readonly orders: OrdersService,
  ) {}

  async create(
    orderId: string,
    authorId: string,
    dto: CreateOrderNoteDto,
  ): Promise<OrderNote> {
    await this.orders.findOne(orderId); // родитель обязан существовать -> 404

    const note = this.notes.create({
      body: dto.body,
      orderId,
      authorId, // <- из токена, не из тела
    });
    const saved = await this.notes.save(note);
    return this.findOne(saved.id);
  }

  async findByOrder(orderId: string): Promise<OrderNote[]> {
    await this.orders.findOne(orderId);

    return this.notes.find({
      where: { orderId },
      relations: { author: true },
      order: { createdAt: 'DESC' }, // свежие сверху
    });
  }

  async findOne(id: string): Promise<OrderNote> {
    const note = await this.notes.findOne({
      where: { id },
      relations: { author: true },
    });
    if (!note) {
      throw new NotFoundException(`Заметка заказа ${id} не найдена`);
    }
    return note;
  }

  async update(
    orderId: string,
    id: string,
    actor: { userId: string; role: UserRole },
    dto: UpdateOrderNoteDto,
  ): Promise<OrderNote> {
    const note = await this.notes.findOne({
      where: { id, orderId },
      relations: { author: true },
    });
    if (!note) {
      throw new NotFoundException(`Заметка заказа ${id} не найдена`);
    }
    if (actor.role !== UserRole.ADMIN && note.authorId !== actor.userId) {
      throw new ForbiddenException(
        'Редактировать заметку может её автор или администратор',
      );
    }

    note.body = dto.body;
    await this.notes.save(note);
    return this.findOne(note.id);
  }

  async remove(orderId: string, id: string): Promise<void> {
    const result = await this.notes.delete({ id, orderId });
    if (!result.affected) {
      throw new NotFoundException(`Заметка заказа ${id} не найдена`);
    }
  }
}
