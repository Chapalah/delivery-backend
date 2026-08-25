import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { AuthUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '../users/user.entity';
import {
  CreateHandoutExpenseDto,
  UpdateHandoutExpenseDto,
} from './dto/handout-expense.dto';
import { HandoutExpense } from './handout-expense.entity';
import { Handout, HandoutStatus } from './handout.entity';

@Injectable()
export class HandoutExpensesService {
  constructor(
    @InjectRepository(HandoutExpense)
    private readonly expenses: Repository<HandoutExpense>,
    @InjectRepository(Handout)
    private readonly handouts: Repository<Handout>,
  ) {}

  async list(handoutId: string): Promise<HandoutExpense[]> {
    await this.getHandout(handoutId);
    return this.expenses.find({
      where: { handoutId },
      relations: { createdBy: true },
      order: { createdAt: 'ASC' },
    });
  }

  async create(
    handoutId: string,
    actor: AuthUser,
    dto: CreateHandoutExpenseDto,
  ): Promise<HandoutExpense> {
    const handout = await this.getHandout(handoutId);
    this.assertCanMutate(handout, actor);
    const saved = await this.expenses.save(
      this.expenses.create({
        handoutId,
        category: dto.category,
        amount: dto.amount,
        comment: dto.comment ?? null,
        createdById: actor.userId,
      }),
    );
    return this.findOne(handoutId, saved.id);
  }

  async update(
    handoutId: string,
    expenseId: string,
    actor: AuthUser,
    dto: UpdateHandoutExpenseDto,
  ): Promise<HandoutExpense> {
    const handout = await this.getHandout(handoutId);
    const expense = await this.findOne(handoutId, expenseId);
    this.assertCanMutate(handout, actor, expense);
    if (dto.category !== undefined) expense.category = dto.category;
    if (dto.amount !== undefined) expense.amount = dto.amount;
    if (dto.comment !== undefined) expense.comment = dto.comment;
    await this.expenses.save(expense);
    return this.findOne(handoutId, expenseId);
  }

  async remove(
    handoutId: string,
    expenseId: string,
    actor: AuthUser,
  ): Promise<void> {
    const handout = await this.getHandout(handoutId);
    const expense = await this.findOne(handoutId, expenseId);
    this.assertCanMutate(handout, actor, expense);
    expense.deletedById = actor.userId;
    expense.deletedAt = new Date();
    await this.expenses.save(expense);
  }

  private async getHandout(id: string): Promise<Handout> {
    const handout = await this.handouts.findOne({ where: { id } });
    if (!handout) throw new NotFoundException(`Выдача ${id} не найдена`);
    return handout;
  }

  private async findOne(
    handoutId: string,
    expenseId: string,
  ): Promise<HandoutExpense> {
    const expense = await this.expenses.findOne({
      where: { id: expenseId, handoutId },
      relations: { createdBy: true },
    });
    if (!expense) {
      throw new NotFoundException(`Расход ${expenseId} не найден в выдаче`);
    }
    return expense;
  }

  private assertCanMutate(
    handout: Handout,
    actor: AuthUser,
    expense?: HandoutExpense,
  ): void {
    if (actor.role === UserRole.ADMIN) return;
    if (handout.status === HandoutStatus.CLOSED) {
      throw new ConflictException(
        'Водитель не может менять расходы закрытой выдачи',
      );
    }
    if (expense && expense.createdById !== actor.userId) {
      throw new ForbiddenException(
        'Водитель может менять только собственные расходы',
      );
    }
  }
}
