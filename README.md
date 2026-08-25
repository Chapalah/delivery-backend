# delivery-backend

NestJS + PostgreSQL + TypeORM + Docker. Авторизация (JWT + роли) и управление пользователями.

## Быстрый старт (всё в докере — одна команда)

```bash
cp .env.example .env      # если ещё нет .env
docker compose up -d --build
```

## Только база в Docker (для локальной разработки)
## Если нужен hot-reload без пересборки образа:

```bash
docker compose up -d db
npm install
npm run start:dev
```

Поднимется два контейнера:
- `delivery-db` — PostgreSQL 16 (порт `5432`)
- `delivery-app` — приложение NestJS (порт `3000`)

Приложение стартует только после того, как база пройдёт healthcheck (`depends_on: condition: service_healthy`), так что «база не успела подняться» — не про нас.

Проверка, что всё живо:

```bash
curl http://localhost:3000/health
# {"status":"ok","info":{"database":{"status":"up"}}, ...}
```

`/health` реально пингует базу (`SELECT 1` через TypeORM). Если база лежит — вернёт `503`, а не соврёт.

## Локальная разработка (апп локально, база в докере)

Удобно для hot-reload: база в контейнере, приложение — локально с watch.

```bash
docker compose up -d db      # только Postgres
npm install
npm run start:dev            # NestJS с автоперезапуском
```

`.env` по умолчанию смотрит на `localhost:5432` — то, что нужно для этого режима.

## Swagger / OpenAPI

Интерактивная документация: **http://localhost:3000/docs** (JSON-схема: `/docs-json`).

Как дёргать защищённые роуты прямо из UI:
1. `POST /auth/register` (или `/auth/login`) → скопируй `access_token` из ответа.
2. Жми **Authorize** (замочек справа сверху), вставь токен, `Authorize`.
3. Теперь эндпоинты с 🔒 (например `/users`) работают из Swagger.

Поля запросов и схемы моделей генерятся автоматически из DTO (CLI-плагин `@nestjs/swagger`) —
отдельные `@ApiProperty` писать не нужно.

## API

| Метод  | Путь                  | Доступ        | Что делает                        |
|--------|-----------------------|---------------|-----------------------------------|
| GET    | `/health`             | публичный     | Health-check + пинг базы          |
| POST   | `/auth/register`      | публичный     | Регистрация (пока роль → `admin`) |
| POST   | `/auth/login`         | публичный     | Логин, возвращает JWT             |
| GET    | `/auth/me`            | 🔒 токен      | Текущий пользователь              |
| POST   | `/users`              | 🔒 `admin`    | Создать пользователя              |
| GET    | `/users`              | 🔒 `admin`    | Список пользователей              |
| GET    | `/users/:id`          | 🔒 `admin`    | Пользователь по id                |
| PATCH  | `/users/:id`          | 🔒 `admin`    | Обновить пользователя             |
| DELETE | `/users/:id`          | 🔒 `admin`    | Удалить пользователя              |
| POST   | `/customers`          | 🔒 сотрудник  | Создать клиента                   |
| POST   | `/customers/match`    | 🔒 сотрудник  | Батч-матчинг таблицы склада с базой |
| GET    | `/customers`          | 🔒 сотрудник  | Список клиентов                   |
| GET    | `/customers/:id`      | 🔒 сотрудник  | Клиент по id                      |
| PATCH  | `/customers/:id`      | 🔒 сотрудник  | Обновить клиента                  |
| DELETE | `/customers/:id`      | 🔒 сотрудник  | Удалить клиента                   |
| POST   | `/customers/:id/notes`         | 🔒 сотрудник | Добавить заметку клиенту          |
| GET    | `/customers/:id/notes`         | 🔒 сотрудник | Лента заметок клиента (свежие сверху) |
| DELETE | `/customers/:id/notes/:noteId` | 🔒 сотрудник | Удалить заметку                   |
| GET    | `/cities`             | 🔒 сотрудник  | Список городов (для селекта)      |
| POST/PATCH/DELETE | `/cities…` | 🔒 `admin` | Управление справочником городов   |
| GET    | `/tariffs`            | 🔒 сотрудник  | Тарифы (ставка/кг + минимум)      |
| POST/PATCH/DELETE | `/tariffs…`| 🔒 `admin` | Управление тарифами               |
| POST   | `/orders`             | 🔒 сотрудник  | Создать заказ                     |
| GET    | `/orders`             | 🔒 сотрудник  | Список заказов (фильтры выдачи)   |
| GET    | `/orders/:id`         | 🔒 сотрудник  | Заказ по id                       |
| PATCH  | `/orders/:id`         | 🔒 сотрудник  | Обновить заказ (деньги/статусы)   |
| DELETE | `/orders/:id`         | 🔒 сотрудник  | Удалить заказ                     |
| POST/GET/DELETE | `/orders/:id/notes` | 🔒 сотрудник | Лента заметок заказа (+обзвон) |
| POST   | `/handouts`           | 🔒 сотрудник  | Открыть выдачу (город + день)     |
| GET    | `/handouts`           | 🔒 сотрудник  | Список выдач                      |
| GET    | `/handouts/:id`       | 🔒 сотрудник  | Выдача (open → заказы, closed → слепок) |
| POST   | `/handouts/:id/orders` | 🔒 сотрудник | Путь 1: привязать заказы          |
| POST   | `/handouts/:id/orders/batch` | 🔒 сотрудник | Путь 2: батч-создание             |
| POST   | `/handouts/:id/close` | 🔒 сотрудник  | Закрыть (заморозить) выдачу        |

> **`users` vs `customers`** — это разные сущности. `users` = персонал компании
> (логинятся, роли). `customers` = клиенты (не логинятся, их ведут сотрудники).
> Поэтому `/customers` требует лишь валидный токен (любой сотрудник), без роли `admin`.
> Поля клиента: `fullName`, `phone` + основной адрес `city` (FK на справочник) и `address`
> (свободный текст). Адрес — прямо на клиенте (без отдельной таблицы/эндпоинтов); заказ потом
> снимет с него слепок. Город приезжает вложенным в ответ (`customer.city`).

### Список клиентов: пагинация

`GET /customers?page=1&limit=20` — ответ приходит **конвертом**, а не голым массивом:

```json
{
  "data": [ /* клиенты страницы */ ],
  "meta": { "total": 42, "page": 1, "limit": 20, "totalPages": 3 }
}
```

- **offset-пагинация** (`page`+`limit`) — то, что нужно для бэк-офиса: номера страниц, общий счётчик, прыжки по страницам. Дефолт `page=1, limit=20`, потолок `limit=100`.
- Работает вместе с `search` (см. ниже) — поиск тоже страничный.
- Для огромных таблиц/бесконечной ленты берут cursor-пагинацию (keyset) — быстрее и стабильнее, но без «прыжка на страницу N»; здесь оверкилл.

### Поиск клиентов

`GET /customers?search=<строка>` — умный поиск по **телефону или ФИО**:

- строка похожа на номер (в основном цифры) → ищем по `phone` (сравниваются только цифры,
  формат `+7 (900) ...` не важен);
- иначе → ищем по `fullName` (`ILIKE`, без учёта регистра);
- **если точных совпадений нет — возвращаются ближайшие** (топ-5) через триграммную
  похожесть Postgres (`pg_trgm`, `similarity()`). То есть при опечатке всё равно придут
  наиболее близкие клиенты.
- пустой `search` → полный список.

```bash
curl "http://localhost:3000/customers?search=Иванов"  -H "Authorization: Bearer $TOKEN"
curl "http://localhost:3000/customers?search=79001"   -H "Authorization: Bearer $TOKEN"
curl "http://localhost:3000/customers?search=Ивонов"  -H "Authorization: Bearer $TOKEN"  # опечатка → ближайшие
```

> Требуется расширение `pg_trgm` (включается автоматически на чистом томе через
> `db/init/01-extensions.sql`; на существующий том — вручную одним `CREATE EXTENSION`).

### Заметки клиента (лента)

Заметки — отдельная таблица `notes` (не поле на клиенте): каждая запись это
`{ body, author (сотрудник), createdAt }`. Лента append-only — не редактируется.

Ключевые решения (почему так):
- **Отдельная таблица one-to-many** — нужна история и автор; поле-блоб их теряет.
- **Автор из токена, не из тела** — клиент не может выдать заметку за другого сотрудника.
- **Вложенный роут** `/customers/:id/notes` — заметка не существует вне клиента.
- **FK-политики**: клиента удалили → его заметки `CASCADE`; сотрудника удалили →
  заметка остаётся, `author` становится `null` (`SET NULL`) — история не теряется.
- **Нет `PATCH`** — историю взаимодействий не переписывают задним числом.

```bash
# добавить заметку (author проставится из токена)
curl -X POST http://localhost:3000/customers/<customerId>/notes \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "body": "Созвонился, перенёс доставку на завтра" }'

# лента заметок клиента
curl http://localhost:3000/customers/<customerId>/notes -H "Authorization: Bearer $TOKEN"
```

## Справочники: города и тарифы

- **`City`** — главная ось выдачи (заказы группируются по городу). Сидится при первом запуске: `Адлер`, `Сочи`. Читают все сотрудники (для селекта), меняет только `admin`.
- **`Tariff`** — настройки цены доставки: `ratePerKg` (ставка за кг) + `minCharge` (минимальный чек для лёгких заказов). Сидится один глобальный тариф `42 / 800`.
  - У тарифа есть `cityId` (пока `null` = глобальный) — задел под **разные тарифы по городам**: позже добавляется строка с городом, глобальный остаётся фолбэком (`resolveForCity`).

## Заказы

Заказ — центральная сущность (`customer` + `city` + слепок адреса + груз + деньги + статусы).
Подробный контракт для фронта — в [`docs/frontend-orders.md`](docs/frontend-orders.md).

- **Слепки на момент создания.** `addressText` (куда везли) и `ratePerKgSnapshot`/`minChargeSnapshot`
  (по какому тарифу считали) фиксируются в заказе — смена адреса клиента или тарифа не трогает историю.
- **Деньги — три составляющих, итог считает бэк:**
  - `freightCost` — **авто**, перевозка по весу: `max(weightKg × ставка, минимум)`;
  - `deliveryCost` — **руками**, доставка;
  - `loaderCost` — **руками**, грузчик;
  - `totalCost` — **авто**: `freight + delivery + loader`. Пересчитывается на каждом `PATCH`.
- **Два независимых статуса:** `status` (этап: `pending`→`picked_up`→`delivered`, плюс `cancelled`)
  и `paymentStatus` (`unpaid`/`cash`/`card`/`debt`). Любые сочетания валидны; должники = `?paymentStatus=debt`.
- **Список = вид выдачи:** `GET /orders?cityId=&status=&paymentStatus=&customerId=` (страничный конверт).
- **Связь с клиентом:** в ответах клиента есть `ordersCount`; заказы клиента — `GET /orders?customerId=…`.
- **Заметки заказа** (`/orders/:id/notes`) — append-only лента, автор из токена; сюда же пишется обзвон.
- **FK-политики:** удалили клиента/город — заказ остаётся, ссылка обнуляется (`SET NULL`); удалили заказ — его заметки уходят каскадом.

## Выдача (handout)

Документ за **город + день**, который наполняют заказами и потом **закрывают** (замораживают).
То, ради чего всё затевалось вместо Excel. Контракт для фронта — [`docs/frontend-handouts.md`](docs/frontend-handouts.md).

- **Две фазы:** `open` (черновик — живой список + сводка на лету, можно менять) → `closed`
  (документ — слепок строк `handout_lines` + замороженная `summary`, только чтение; правка → `409`).
- **Сводка (`summary`):** итог + разбивка доставлено / оплачено (нал+безнал) / долг (кол-во и суммы).
- **Два пути наполнения:**
  - **Путь 1** — выбрать из списка заказов и привязать (`POST /handouts/:id/orders`).
  - **Путь 2** — вставить таблицу склада: `POST /customers/match` матчит строки с базой клиентов
    по телефону/имени (`matched` / `ambiguous` / `none`), оператор разруливает, затем
    `POST /handouts/:id/orders/batch` создаёт заказы **построчно** (`{ created, errors }`).
- **Слепок при закрытии** — как адрес/тариф на заказе: закрытая выдача помнит состав и суммы,
  даже если заказы потом отредактируют.

## Авторизация (JWT + роли)

- Пароли хранятся хэшами (bcrypt), поле `password` никогда не отдаётся в ответах (`@Exclude`).
- Логин/регистрация возвращают `access_token`. Дальше его шлём в заголовке:
  `Authorization: Bearer <token>`.
- Роли: `admin` | `user`. Роут закрывается связкой `JwtAuthGuard` + `RolesGuard` + `@Roles(UserRole.ADMIN)`.
- CRUD пользователей (`/users`) — только для `admin`. Юзер с ролью `user` получит `403`.

> ⚠️ Пока `POST /auth/register` выдаёт роль `admin` — чтобы сразу был админ для управления
> юзерами. В проде self-registration должна давать `user`, а админов заводит другой админ
> через `POST /users`. См. комментарий в `src/auth/auth.service.ts`.

### Пример: регистрация → логин → защищённый роут

```bash
# 1) Регистрируемся — сразу получаем токен и юзера (роль admin)
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{ "name": "Денис", "email": "denis@example.com", "password": "secret123" }'

# 2) Логин (если токен протух) — тот же ответ с access_token
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{ "email": "denis@example.com", "password": "secret123" }'

# 3) Дёргаем защищённый эндпоинт с токеном
TOKEN=<вставь access_token>
curl http://localhost:3000/auth/me -H "Authorization: Bearer $TOKEN"

# 4) Админский CRUD: создать обычного пользователя
curl -X POST http://localhost:3000/users \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Вася", "email": "vasya@example.com", "password": "secret123", "role": "user" }'
```

Без токена `/users` вернёт `401`, с токеном роли `user` — `403`.

## Конфиг (env)

| Переменная          | По умолчанию      | Назначение                                   |
|---------------------|-------------------|----------------------------------------------|
| `PORT`              | `3000`            | Порт приложения                              |
| `POSTGRES_HOST`     | `localhost`       | Хост БД (в докере compose ставит `db`)       |
| `POSTGRES_PORT`     | `5432`            | Порт БД                                      |
| `POSTGRES_USER`     | `delivery`        | Пользователь БД                              |
| `POSTGRES_PASSWORD` | `delivery_secret` | Пароль БД                                    |
| `POSTGRES_DB`       | `delivery`        | Имя базы                                      |
| `DB_SYNCHRONIZE`    | `true`            | Автосоздание таблиц по сущностям             |

> `DB_SYNCHRONIZE=true` удобно для дева/демо — таблицы создаются сами.
> Для реального прода выключить и перейти на TypeORM-миграции.

## Полезное

```bash
docker compose logs -f app     # логи приложения
docker compose logs -f db      # логи базы
docker compose down            # остановить
docker compose down -v         # остановить и снести данные БД (том pgdata)
```
