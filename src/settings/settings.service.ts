import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { UpdateSettingsDto } from './dto/update-settings.dto';
import { Settings } from './settings.entity';

const SEED_MIN_CHARGE = 1000;

@Injectable()
export class SettingsService implements OnModuleInit {
  constructor(
    @InjectRepository(Settings)
    private readonly repo: Repository<Settings>,
  ) {}

  // Гарантируем единственную строку настроек.
  async onModuleInit() {
    if ((await this.repo.count()) === 0) {
      await this.repo.save(this.repo.create({ minCharge: SEED_MIN_CHARGE }));
    }
  }

  async get(): Promise<Settings> {
    const [row] = await this.repo.find({ take: 1, order: { createdAt: 'ASC' } });
    if (row) return row;
    return this.repo.save(this.repo.create({ minCharge: SEED_MIN_CHARGE }));
  }

  async update(dto: UpdateSettingsDto): Promise<Settings> {
    const row = await this.get();
    if (dto.minCharge !== undefined) row.minCharge = dto.minCharge;
    return this.repo.save(row);
  }
}
