import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
// (BadRequestException используется в корректировке баланса и валидации телефонов)
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository, SelectQueryBuilder } from 'typeorm';

import { CitiesService } from '../cities/cities.service';
import { LedgerService } from '../ledger/ledger.service';
import { paginate, Paginated } from '../common/pagination';
import { CreateAdjustmentDto } from './dto/adjustment.dto';
import { CreateCustomerDto } from './dto/create-customer.dto';
import {
  CustomerSort,
  ListCustomersDto,
  SortDir,
} from './dto/list-customers.dto';
import { MatchRowDto } from './dto/match-customers.dto';
import { AddPhoneDto } from './dto/phone.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { CustomerPhone } from './customer-phone.entity';
import { Customer } from './customer.entity';

// Сколько ближайших совпадений отдаём в fallback-режиме
const SUGGESTIONS_LIMIT = 5;

const round2 = (v: number) => Math.round(v * 100) / 100;

// Число заказов клиента — коррелированный подзапрос (для сортировки по нему).
const ORDER_COUNT_SQL =
  '(SELECT COUNT(*) FROM orders o WHERE o."customerId" = c.id)';

// Баланс клиента — коррелированный подзапрос (для фильтра «должники»).
// payment учитывается только с подтверждением; charge/adjustment — всегда.
const BALANCE_SQL =
  `(SELECT COALESCE(SUM(l.amount), 0) FROM customer_ledger l WHERE l."customerId" = c.id AND (l.type <> 'payment' OR l."confirmedAt" IS NOT NULL))`;

// Максимальная схожесть запроса с любым из номеров клиента (для «вы искали?»).
const PHONE_SIM_SQL =
  '(SELECT MAX(similarity(p."phoneDigits", :d)) FROM customer_phones p WHERE p."customerId" = c.id)';

// Последние 10 цифр номера (канон РФ, без кода страны 7/8).
const normalizePhone = (phone: string) =>
  (phone ?? '').replace(/\D/g, '').slice(-10);

// Приводим сырой ввод к цифрам и проверяем на «похоже на телефон».
const digitsOf = (phone: string) => (phone ?? '').replace(/\D/g, '');

// Вердикт матчинга по одной строке вставленной таблицы.
export interface MatchResult {
  row: number;
  status: 'matched' | 'ambiguous' | 'none';
  customer?: Customer; // при matched
  suggestions?: Customer[]; // при ambiguous
}

@Injectable()
export class CustomersService implements OnModuleInit {
  constructor(
    @InjectRepository(Customer)
    private readonly customers: Repository<Customer>,
    @InjectRepository(CustomerPhone)
    private readonly phones: Repository<CustomerPhone>,
    private readonly cities: CitiesService,
    private readonly ledger: LedgerService,
  ) {}

  // Миграция старых данных при старте:
  //  1) добить phoneDigits-зеркало у клиентов, где оно ещё null;
  //  2) завести строку в customer_phones (основной номер) тем, у кого их ещё нет.
  async onModuleInit() {
    const noDigits = await this.customers.find({
      where: { phoneDigits: IsNull() },
    });
    for (const c of noDigits) {
      c.phoneDigits = normalizePhone(c.phone);
      try {
        await this.customers.save(c);
      } catch {
        // конфликт по номеру — оставляем null, разрулит человек
      }
    }

    // Клиенты без единой записи телефона — переносим их основной номер в таблицу.
    const noPhones = await this.customers
      .createQueryBuilder('c')
      .where(
        `NOT EXISTS (SELECT 1 FROM customer_phones p WHERE p."customerId" = c.id)`,
      )
      .getMany();
    for (const c of noPhones) {
      const phoneDigits = c.phoneDigits ?? normalizePhone(c.phone);
      if (!phoneDigits) continue;
      try {
        await this.phones.save(
          this.phones.create({
            customerId: c.id,
            phone: c.phone,
            phoneDigits,
            isPrimary: true,
          }),
        );
      } catch {
        // номер уже занят другим клиентом — конфликт разрулит человек
      }
    }
  }

  // Единая база для всех выборок: город вложенным + виртуальный ordersCount.
  // Телефоны сюда НЕ джойним (to-many + пагинация конфликтуют) — грузим в findOne.
  private baseQuery(): SelectQueryBuilder<Customer> {
    return this.customers
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.city', 'city')
      .loadRelationCountAndMap('c.ordersCount', 'c.orders');
  }

  async create(dto: CreateCustomerDto): Promise<Customer> {
    if (dto.cityId) await this.cities.findOne(dto.cityId); // 404, если города нет

    // Первый номер — основной, дальше дополнительные. Дубли между собой отсекаем.
    const inputs = this.buildPhoneInputs([dto.phone, ...(dto.extraPhones ?? [])]);
    for (const p of inputs) await this.assertPhoneFree(p.phoneDigits); // 409

    const primary = inputs[0];
    const customer = this.customers.create({
      fullName: dto.fullName,
      phone: primary.phone,
      phoneDigits: primary.phoneDigits,
      cityId: dto.cityId ?? null,
      address: dto.address ?? null,
      // cascade сохранит телефоны вместе с клиентом
      phones: inputs.map((p) => this.phones.create(p)),
    });
    const saved = await this.customers.save(customer);
    return this.findOne(saved.id);
  }

  // GET /customers?search=&page=&limit=
  // search пустой -> вся таблица постранично.
  // иначе -> точные совпадения (подстрока по ЛЮБОМУ номеру/имени), нет -> ближайшие.
  async list(params: ListCustomersDto): Promise<Paginated<Customer>> {
    const { page, limit } = params;
    const q = params.search?.trim();

    if (!q) {
      const qb = this.baseQuery();
      this.applyFilters(qb, params);
      this.applySort(qb, params.sort, params.order);
      const [data, total] = await qb
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();
      await this.attachBalances(data);
      return paginate(data, total, page, limit);
    }

    const digits = digitsOf(q);
    const looksLikePhone = digits.length >= 3 && /^[\d\s()+.\-]+$/.test(q);

    return looksLikePhone
      ? this.searchByPhone(digits, params)
      : this.searchByName(q, params);
  }

  // Фильтры (город/без города + должники) — применяются во всех ветках (список и поиск).
  private applyFilters(
    qb: SelectQueryBuilder<Customer>,
    params: ListCustomersDto,
  ): void {
    if (params.noCity) {
      qb.andWhere('c.cityId IS NULL');
    } else if (params.cityId) {
      qb.andWhere('c.cityId = :cityId', { cityId: params.cityId });
    }
    if (params.hasDebt) {
      // должник = отрицательный баланс лицевого счёта (коррелированный подзапрос).
      qb.andWhere(`${BALANCE_SQL} < 0`);
    }
  }

  // Сортировка. Дефолт направления зависит от поля: имя -> A→Я, остальное -> убыв.
  private applySort(
    qb: SelectQueryBuilder<Customer>,
    sort?: CustomerSort,
    order?: SortDir,
  ): void {
    const dir = order ? (order === SortDir.ASC ? 'ASC' : 'DESC') : null;
    switch (sort) {
      case CustomerSort.NAME:
        qb.orderBy('c.fullName', dir ?? 'ASC');
        break;
      case CustomerSort.ORDERS:
        // Подзапрос нельзя пихать прямо в orderBy (пагинация ломается) —
        // выносим в addSelect с алиасом и сортируем по нему.
        qb
          .addSelect(ORDER_COUNT_SQL, 'orders_count')
          .orderBy('orders_count', dir ?? 'DESC');
        break;
      default:
        qb.orderBy('c.createdAt', dir ?? 'DESC');
    }
  }

  async findOne(id: string): Promise<Customer> {
    const customer = await this.baseQuery().where('c.id = :id', { id }).getOne();
    if (!customer) {
      throw new NotFoundException(`Клиент ${id} не найден`);
    }
    customer.phones = await this.loadPhones(id);
    customer.balance = await this.ledger.balanceOf(id);
    customer.ledger = await this.ledger.entriesForCustomer(id); // выписка (детальный ответ)
    return customer;
  }

  // Проставить баланс пачкой в список клиентов (без N+1). В списке — без выписки.
  private async attachBalances(list: Customer[]): Promise<Customer[]> {
    if (!list.length) return list;
    const balances = await this.ledger.balancesFor(list.map((c) => c.id));
    for (const c of list) c.balance = balances.get(c.id) ?? 0;
    return list;
  }

  // Ручная корректировка баланса (менеджер). amount со знаком, ≠ 0.
  async addAdjustment(
    id: string,
    dto: CreateAdjustmentDto,
    userId?: string,
  ): Promise<Customer> {
    await this.findOne(id); // 404, если клиента нет
    if (round2(dto.amount) === 0) {
      throw new BadRequestException('Сумма корректировки не может быть 0');
    }
    await this.ledger.addAdjustment({
      customerId: id,
      amount: dto.amount,
      comment: dto.comment,
      createdById: userId ?? null,
    });
    return this.findOne(id);
  }

  async update(id: string, dto: UpdateCustomerDto): Promise<Customer> {
    const customer = await this.findOne(id);

    if (dto.fullName !== undefined) customer.fullName = dto.fullName;

    // dto.phone редактирует НОМЕР основного телефона (не добавляет новый — для этого /phones).
    if (dto.phone !== undefined) {
      await this.renamePrimaryPhone(id, dto.phone, customer);
    }

    if (dto.cityId !== undefined) {
      // Клиент загружен со связью city (старый объект). Если поменять только
      // cityId, при save() TypeORM возьмёт загруженную связь, а не сырой FK, и
      // перезапишет id обратно на старый. Поэтому синхроним и объект связи.
      customer.city = await this.cities.findOne(dto.cityId); // 404, если города нет
      customer.cityId = dto.cityId;
    }
    if (dto.address !== undefined) customer.address = dto.address;

    await this.customers.save(customer);
    return this.findOne(id);
  }

  async remove(id: string): Promise<void> {
    const result = await this.customers.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`Клиент ${id} не найден`);
    }
  }

  // --- Телефоны клиента ---

  // Добавить номер. isPrimary=true -> сразу делаем основным.
  async addPhone(customerId: string, dto: AddPhoneDto): Promise<Customer> {
    await this.findOne(customerId); // 404, если клиента нет
    const { phone, phoneDigits } = this.normalizeOne(dto.phone);
    // Добавляем новый номер -> он должен быть свободен глобально (в т.ч. не быть
    // уже у этого же клиента) — иначе упрёмся в unique. Без exceptId.
    await this.assertPhoneFree(phoneDigits); // 409

    const row = await this.phones.save(
      this.phones.create({ customerId, phone, phoneDigits, isPrimary: false }),
    );
    if (dto.isPrimary) {
      await this.makePrimary(customerId, row.id, phone, phoneDigits);
    }
    return this.findOne(customerId);
  }

  // Сделать номер основным (перевесить primary + обновить зеркало на клиенте).
  async setPrimaryPhone(
    customerId: string,
    phoneId: string,
  ): Promise<Customer> {
    const target = await this.phones.findOne({
      where: { id: phoneId, customerId },
    });
    if (!target) {
      throw new NotFoundException(`Телефон ${phoneId} не найден у клиента`);
    }
    await this.makePrimary(
      customerId,
      target.id,
      target.phone,
      target.phoneDigits,
    );
    return this.findOne(customerId);
  }

  // Удалить номер. Единственный удалить нельзя; удаляя основной — назначаем новый.
  async removePhone(customerId: string, phoneId: string): Promise<Customer> {
    const list = await this.loadPhones(customerId);
    if (!list.length) {
      throw new NotFoundException(`Клиент ${customerId} не найден`);
    }
    const target = list.find((p) => p.id === phoneId);
    if (!target) {
      throw new NotFoundException(`Телефон ${phoneId} не найден у клиента`);
    }
    if (list.length === 1) {
      throw new BadRequestException('Нельзя удалить единственный телефон клиента');
    }

    await this.phones.delete(phoneId);
    if (target.isPrimary) {
      // основной сняли — назначаем самый старый из оставшихся
      const next = list
        .filter((p) => p.id !== phoneId)
        .sort((a, b) => +a.createdAt - +b.createdAt)[0];
      await this.makePrimary(
        customerId,
        next.id,
        next.phone,
        next.phoneDigits,
      );
    }
    return this.findOne(customerId);
  }

  // Переключить флаг primary + синхронизировать зеркало на customer.
  private async makePrimary(
    customerId: string,
    phoneId: string,
    phone: string,
    phoneDigits: string,
  ): Promise<void> {
    await this.phones.update({ customerId }, { isPrimary: false });
    await this.phones.update({ id: phoneId }, { isPrimary: true });
    await this.customers.update(customerId, { phone, phoneDigits });
  }

  // Переименовать основной номер (PATCH customer.phone). Меняем строку primary, не плодим новую.
  private async renamePrimaryPhone(
    customerId: string,
    raw: string,
    customer: Customer,
  ): Promise<void> {
    const { phone, phoneDigits } = this.normalizeOne(raw);
    await this.assertPhoneFree(phoneDigits, customerId); // 409 (чужой номер)

    // Если этот номер уже есть у клиента как дополнительный — просят сделать его основным.
    const own = await this.phones.findOne({
      where: { customerId, phoneDigits },
    });
    if (own && !own.isPrimary) {
      throw new ConflictException(
        'Такой номер уже есть у клиента как дополнительный — сделайте его основным',
      );
    }

    const primaryRow = await this.phones.findOne({
      where: { customerId, isPrimary: true },
    });
    if (primaryRow) {
      primaryRow.phone = phone;
      primaryRow.phoneDigits = phoneDigits;
      await this.phones.save(primaryRow);
    } else {
      await this.phones.save(
        this.phones.create({ customerId, phone, phoneDigits, isPrimary: true }),
      );
    }
    // зеркало на самом клиенте
    customer.phone = phone;
    customer.phoneDigits = phoneDigits;
  }

  private loadPhones(customerId: string): Promise<CustomerPhone[]> {
    return this.phones.find({
      where: { customerId },
      order: { isPrimary: 'DESC', createdAt: 'ASC' },
    });
  }

  // Номер должен быть свободен глобально (по 10-значному хвосту).
  // exceptCustomerId — свои номера не считаем конфликтом.
  private async assertPhoneFree(
    phoneDigits: string,
    exceptCustomerId?: string,
  ): Promise<void> {
    const existing = await this.phones.findOne({ where: { phoneDigits } });
    if (existing && existing.customerId !== exceptCustomerId) {
      throw new ConflictException('Клиент с таким номером телефона уже есть');
    }
  }

  // Валидируем один номер и приводим к канону.
  private normalizeOne(raw: string): { phone: string; phoneDigits: string } {
    const phone = (raw ?? '').trim();
    const phoneDigits = normalizePhone(phone);
    if (phoneDigits.length < 10) {
      throw new BadRequestException(`Некорректный номер телефона: «${raw}»`);
    }
    return { phone, phoneDigits };
  }

  // Список сырых номеров -> валидные позиции с флагом isPrimary (первый = основной),
  // дубли по цифрам между собой отброшены.
  private buildPhoneInputs(
    raw: string[],
  ): { phone: string; phoneDigits: string; isPrimary: boolean }[] {
    const seen = new Set<string>();
    const out: { phone: string; phoneDigits: string; isPrimary: boolean }[] = [];
    for (const r of raw) {
      if (!(r ?? '').trim()) continue;
      const { phone, phoneDigits } = this.normalizeOne(r);
      if (seen.has(phoneDigits)) continue; // дубль в рамках одного клиента
      seen.add(phoneDigits);
      out.push({ phone, phoneDigits, isPrimary: out.length === 0 });
    }
    if (!out.length) {
      throw new BadRequestException('Нужен хотя бы один телефон');
    }
    return out;
  }

  // Батч-матчинг строк вставленной таблицы склада с базой клиентов.
  // Точный (номер 1-в-1) -> matched; близкие -> ambiguous; ничего -> none.
  async match(rows: MatchRowDto[]): Promise<MatchResult[]> {
    return Promise.all(rows.map((row, i) => this.matchRow(row, i)));
  }

  private async matchRow(row: MatchRowDto, i: number): Promise<MatchResult> {
    // Сравниваем по канону 10 цифр — ищем среди ВСЕХ номеров всех клиентов.
    const d10 = normalizePhone(row.phone);
    const name = row.name ?? '';

    // 1) Точное совпадение по номеру (phoneDigits уникален -> максимум один клиент).
    const hit = await this.phones.findOne({ where: { phoneDigits: d10 } });
    if (hit) {
      return { row: i, status: 'matched', customer: await this.findOne(hit.customerId) };
    }

    // 2) Близкие: похож ЛЮБОЙ из номеров клиента ИЛИ имя (порог 0.3, топ-5).
    const suggestions = await this.baseQuery()
      .where(`${PHONE_SIM_SQL} > 0.3 OR similarity(c.fullName, :name) > 0.3`, {
        d: d10,
        name,
      })
      .orderBy(`GREATEST(${PHONE_SIM_SQL}, similarity(c.fullName, :name))`, 'DESC')
      .limit(SUGGESTIONS_LIMIT)
      .getMany();

    return suggestions.length
      ? { row: i, status: 'ambiguous', suggestions }
      : { row: i, status: 'none' };
  }

  // --- поиск по ФИО (постранично) ---
  private async searchByName(
    q: string,
    params: ListCustomersDto,
  ): Promise<Paginated<Customer>> {
    const { page, limit } = params;

    const qb = this.baseQuery().where('c.fullName ILIKE :like', {
      like: `%${q}%`,
    });
    this.applyFilters(qb, params);
    this.applySort(qb, params.sort, params.order);
    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    if (total > 0) {
      await this.attachBalances(data);
      return paginate(data, total, page, limit);
    }

    // ничего не нашли -> ближайшие (одной пачкой, без пагинации — это «вы искали?»)
    const sq = this.baseQuery()
      .orderBy('similarity(c.fullName, :q)', 'DESC')
      .setParameter('q', q)
      .limit(SUGGESTIONS_LIMIT);
    this.applyFilters(sq, params);
    const suggestions = await sq.getMany();
    await this.attachBalances(suggestions);
    return paginate(suggestions, suggestions.length, 1, SUGGESTIONS_LIMIT);
  }

  // --- поиск по телефону, только цифры: по ЛЮБОМУ номеру клиента (постранично) ---
  private async searchByPhone(
    digits: string,
    params: ListCustomersDto,
  ): Promise<Paginated<Customer>> {
    const { page, limit } = params;
    // код страны отбрасываем: ищем по хвосту (canon = последние 10 цифр).
    const needle = digits.length > 10 ? digits.slice(-10) : digits;

    const qb = this.baseQuery().where(
      `EXISTS (SELECT 1 FROM customer_phones p WHERE p."customerId" = c.id AND p."phoneDigits" LIKE :like)`,
      { like: `%${needle}%` },
    );
    this.applyFilters(qb, params);
    this.applySort(qb, params.sort, params.order);
    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    if (total > 0) {
      await this.attachBalances(data);
      return paginate(data, total, page, limit);
    }

    const sq = this.baseQuery()
      .orderBy(PHONE_SIM_SQL, 'DESC')
      .setParameter('d', needle)
      .limit(SUGGESTIONS_LIMIT);
    this.applyFilters(sq, params);
    const suggestions = await sq.getMany();
    await this.attachBalances(suggestions);
    return paginate(suggestions, suggestions.length, 1, SUGGESTIONS_LIMIT);
  }
}
