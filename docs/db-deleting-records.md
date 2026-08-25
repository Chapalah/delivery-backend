# Удаление записей из БД (заказы, клиенты и т.д.)

Практический ранбук: как удалять данные, что тянется за собой (внешние ключи) и на какие
грабли не наступить. Примеры под этот проект (Postgres в докере).

---

## Главное: за записью тянутся связи (foreign keys)

При удалении строки Postgres смотрит на правило `ON DELETE` у всех, кто на неё ссылается:

- **CASCADE** — дочерние строки удаляются вместе с родителем.
- **SET NULL** — дочерняя строка остаётся, но ссылка обнуляется.
- **RESTRICT / NO ACTION** — удалить не даст, пока есть дети.

### Кто ссылается на `orders`

| Дочерняя таблица | Колонка | `ON DELETE` | Что будет при удалении заказа |
|---|---|---|---|
| `order_positions` | `orderId` | **CASCADE** | позиции удалятся вместе с заказом |
| `order_notes` | `orderId` | **CASCADE** | заметки заказа удалятся вместе с ним |
| `handout_lines` | `orderId` | **SET NULL** | строка закрытой выдачи остаётся, `orderId` → `null` |

Вывод: позиции и заметки удалять руками **не нужно** — база сделает сама.

### Кто ссылается на `customers`

| Дочерняя таблица | Колонка | `ON DELETE` | Что будет при удалении клиента |
|---|---|---|---|
| `orders` | `customerId` | **SET NULL** | заказы **остаются**, `customer` становится `null` |
| `notes` | `customerId` | **CASCADE** | заметки клиента удаляются |

> То есть удаление клиента **не удаляет его заказы** — они остаются в истории без клиента.

### Как самому посмотреть правила для любой таблицы

```sql
SELECT conrelid::regclass AS child_table,
       a.attname        AS child_column,
       CASE confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL'
                        WHEN 'r' THEN 'RESTRICT' WHEN 'a' THEN 'NO ACTION'
                        WHEN 'd' THEN 'SET DEFAULT' END AS on_delete
FROM pg_constraint c
JOIN unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
WHERE c.confrelid = 'orders'::regclass AND c.contype = 'f'   -- поменяй 'orders' на нужную таблицу
ORDER BY child_table;
```

---

## Способ 1 — через API (рекомендуется)

Идёт через приложение: валидация, коды ответов (`404` если нет, `204` если удалено),
бизнес-правила. Если появится правило «нельзя удалять заказ из открытой выдачи» — API его
применит, а голый SQL нет.

```
DELETE /orders/:id
DELETE /customers/:id
```

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/orders/<id>" -Method Delete `
  -Headers @{ Authorization = "Bearer <token>" }
```

Токен получить: `POST /auth/login` → `access_token`.

---

## Способ 2 — напрямую в psql

Заход в базу (контейнер `delivery-db`):

```bash
docker exec -it -e PGPASSWORD=delivery_secret delivery-db psql -U delivery -d delivery -h localhost
```

**Один заказ:**
```sql
DELETE FROM orders WHERE id = '9dcb053b-...';
```

**Пачка по условию:**
```sql
DELETE FROM orders WHERE status = 'cancelled';
DELETE FROM orders WHERE "createdAt" < '2026-01-01';
```
> camelCase-колонки (`"createdAt"`, `"customerId"`) — только в двойных кавычках.

**Снести всю таблицу:**
```sql
TRUNCATE TABLE orders CASCADE;               -- только заказы (+ каскады)
TRUNCATE TABLE orders, customers CASCADE;    -- заказы и клиентов разом
```
`CASCADE` обязателен, потому что на эти таблицы ссылаются другие (иначе Postgres откажет).

---

## Грабли (читать перед тем, как жать Enter)

1. **`WHERE` — святое.** `DELETE FROM orders;` без условия сносит **всю** таблицу.
   Всегда сперва посчитай тем же условием:
   ```sql
   SELECT count(*) FROM orders WHERE status = 'cancelled';   -- сколько уйдёт
   DELETE FROM orders WHERE status = 'cancelled';
   ```

2. **Транзакция = кнопка «отмена».** Голый `DELETE`/`TRUNCATE` необратим. Проверяй под откатом:
   ```sql
   BEGIN;
   DELETE FROM orders WHERE status = 'cancelled';
   -- убедился, что удалилось столько, сколько ждал
   ROLLBACK;    -- откатить  (или COMMIT; чтобы зафиксировать)
   ```

3. **Закрытая выдача не ломается, но теряет ссылку.** Удалишь заказ, который был в закрытой
   выдаче — строка-слепок (`handout_lines`) останется с зафиксированными суммами и именем
   (в этом смысл заморозки), но `orderId` станет `null`: перейти из выдачи в удалённый заказ
   уже нельзя. Это by design.

4. **`TRUNCATE` vs `DELETE`:**
   - `TRUNCATE` — мгновенно чистит **всю** таблицу, требует `CASCADE`, фильтровать нельзя,
     сбрасывает данные без построчного лога.
   - `DELETE` — по условию, построчно, транзакционно, откатывается.
   - «Удалить конкретные» → `DELETE ... WHERE`. «Вайпнуть всё под ноль» → `TRUNCATE ... CASCADE`.

5. **API vs SQL.** SQL — мощно, но **в обход всех проверок приложения**. В проде для точечных
   удалений почти всегда лучше API; psql — для массовых чисток дева и разбора полётов.

6. **Клиент ≠ заказ.** Удаление клиента заказы **не удаляет** (`SET NULL`), они остаются с
   `customer: null`. Удаление заказа клиента не трогает.

---

## Шпаргалка: полная чистка заказов и клиентов

```bash
docker exec -e PGPASSWORD=delivery_secret delivery-db \
  psql -U delivery -d delivery -h localhost \
  -c "TRUNCATE TABLE orders, customers CASCADE;"
```
Каскадом уедут: `order_positions`, `order_notes`, `notes`, `handout_lines`.
Останутся: `handouts` (пустые), `cities`, `tariffs`, `users`.
```
