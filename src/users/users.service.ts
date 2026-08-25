import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { Repository } from 'typeorm';

import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { User, UserRole } from './user.entity';

const BCRYPT_ROUNDS = 10;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  async create(dto: CreateUserDto): Promise<User> {
    await this.assertEmailFree(dto.email);

    const user = this.users.create({
      name: dto.name,
      email: dto.email,
      password: await bcrypt.hash(dto.password, BCRYPT_ROUNDS),
      role: dto.role ?? UserRole.USER,
    });

    return this.users.save(user);
  }

  count(): Promise<number> {
    return this.users.count();
  }

  findAll(): Promise<User[]> {
    return this.users.find({ order: { createdAt: 'DESC' } });
  }

  async findOne(id: string): Promise<User> {
    const user = await this.users.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException(`Пользователь ${id} не найден`);
    }
    return user;
  }

  // Для авторизации: ищем по email. Возвращает null, если нет.
  findByEmail(email: string): Promise<User | null> {
    return this.users.findOne({ where: { email } });
  }

  async update(id: string, dto: UpdateUserDto): Promise<User> {
    const user = await this.findOne(id);

    if (dto.email && dto.email !== user.email) {
      await this.assertEmailFree(dto.email);
      user.email = dto.email;
    }
    if (dto.name !== undefined) user.name = dto.name;
    if (dto.role !== undefined) user.role = dto.role;
    if (dto.password) {
      user.password = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    }

    return this.users.save(user);
  }

  async remove(id: string): Promise<void> {
    const result = await this.users.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`Пользователь ${id} не найден`);
    }
  }

  private async assertEmailFree(email: string): Promise<void> {
    const exists = await this.users.findOne({ where: { email } });
    if (exists) {
      throw new ConflictException('Пользователь с таким email уже существует');
    }
  }
}
