import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CreateTariffDto } from './dto/create-tariff.dto';
import { UpdateTariffDto } from './dto/update-tariff.dto';
import { Tariff } from './tariff.entity';

// Дефолтный тариф при первом запуске.
const SEED_NAME = 'Обычный';
const SEED_RATE = 42;
export const DEFAULT_RATE_PER_M3 = 6500;

@Injectable()
export class TariffsService implements OnModuleInit {
  constructor(
    @InjectRepository(Tariff)
    private readonly tariffs: Repository<Tariff>,
  ) {}

  async onModuleInit() {
    if ((await this.tariffs.count()) === 0) {
      await this.tariffs.save(
        this.tariffs.create({
          name: SEED_NAME,
          ratePerKg: SEED_RATE,
          ratePerM3: DEFAULT_RATE_PER_M3,
        }),
      );
    }
  }

  // Порядок детерминированный — ПЕРВЫЙ и есть «тариф по умолчанию».
  findAll(): Promise<Tariff[]> {
    return this.tariffs.find({ order: { createdAt: 'ASC' } });
  }

  async findOne(id: string): Promise<Tariff> {
    const tariff = await this.tariffs.findOne({ where: { id } });
    if (!tariff) {
      throw new NotFoundException(`Тариф ${id} не найден`);
    }
    return tariff;
  }

  create(dto: CreateTariffDto): Promise<Tariff> {
    return this.tariffs.save(
      this.tariffs.create({
        name: dto.name,
        ratePerKg: dto.ratePerKg,
        ratePerM3: dto.ratePerM3 ?? DEFAULT_RATE_PER_M3,
      }),
    );
  }

  async update(id: string, dto: UpdateTariffDto): Promise<Tariff> {
    const tariff = await this.findOne(id);
    if (dto.name !== undefined) tariff.name = dto.name;
    if (dto.ratePerKg !== undefined) tariff.ratePerKg = dto.ratePerKg;
    if (dto.ratePerM3 !== undefined) tariff.ratePerM3 = dto.ratePerM3;
    return this.tariffs.save(tariff);
  }

  async remove(id: string): Promise<void> {
    const result = await this.tariffs.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`Тариф ${id} не найден`);
    }
  }
}
