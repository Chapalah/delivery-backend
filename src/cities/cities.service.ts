import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CreateCityDto } from './dto/create-city.dto';
import { UpdateCityDto } from './dto/update-city.dto';
import { City } from './city.entity';

// Города, которыми сидим справочник при первом запуске (пустая таблица).
const SEED_CITIES = ['Адлер', 'Сочи'];

@Injectable()
export class CitiesService implements OnModuleInit {
  constructor(
    @InjectRepository(City)
    private readonly cities: Repository<City>,
  ) {}

  // Сид только если таблица пуста — чтобы не воскрешать удалённые вручную города.
  async onModuleInit() {
    if ((await this.cities.count()) === 0) {
      await this.cities.save(SEED_CITIES.map((name) => this.cities.create({ name })));
    }
  }

  async create(dto: CreateCityDto): Promise<City> {
    await this.assertNameFree(dto.name);
    return this.cities.save(this.cities.create({ name: dto.name }));
  }

  findAll(): Promise<City[]> {
    return this.cities.find({ order: { name: 'ASC' } });
  }

  async findOne(id: string): Promise<City> {
    const city = await this.cities.findOne({ where: { id } });
    if (!city) {
      throw new NotFoundException(`Город ${id} не найден`);
    }
    return city;
  }

  async update(id: string, dto: UpdateCityDto): Promise<City> {
    const city = await this.findOne(id);
    if (dto.name && dto.name !== city.name) {
      await this.assertNameFree(dto.name);
      city.name = dto.name;
    }
    if (dto.isActive !== undefined) city.isActive = dto.isActive;
    return this.cities.save(city);
  }

  async remove(id: string): Promise<void> {
    const result = await this.cities.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`Город ${id} не найден`);
    }
  }

  private async assertNameFree(name: string): Promise<void> {
    const exists = await this.cities.findOne({ where: { name } });
    if (exists) {
      throw new ConflictException('Город с таким названием уже есть');
    }
  }
}
