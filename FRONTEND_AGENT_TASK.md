# Задача для Codex: адаптация frontend после обновления оплат и выдач

## Рабочие проекты

- Frontend: `C:\Users\denis\OneDrive\Documents\delivery-frontend`
- Backend: `C:\Users\denis\OneDrive\Documents\delivery-backend`

Основная работа выполняется во frontend. Backend уже реализован и покрыт e2e-тестами. Не меняй backend без отдельно обнаруженного дефекта контракта; если обнаружишь такой дефект, сначала опиши его и приведи фактический запрос/ответ.

Сгенерированная OpenAPI-схема уже обновлена:

```text
C:\Users\denis\OneDrive\Documents\delivery-frontend\src\shared\api\generated\schema.ts
```

Не редактируй `schema.ts` вручную. При доступном backend на `http://localhost:3000` обновляй её командой:

```bash
npm run gen:api
```

Дополнительные описания контрактов:

- `delivery-backend/docs/frontend-payments-balance.md`
- `delivery-backend/docs/frontend-handouts.md`
- `delivery-backend/docs/frontend-orders.md`
- Swagger: `http://localhost:3000/docs`
- OpenAPI JSON: `http://localhost:3000/docs-json`

## Как работать

1. Сначала изучи существующие API-слайсы, типы и компоненты оплат, заметок и выдач. Расширяй текущую FSD/RTK Query-архитектуру, не создавай параллельные клиенты API.
2. Используй типы из `components['schemas']` сгенерированной схемы. Ручные типы оставляй только там, где OpenAPI действительно не описывает гидратируемый ответ достаточно точно.
3. Все суммы и распределение денег бери из ответа backend. Не дублируй финансовые вычисления как источник истины на frontend.
4. После каждой операции инвалидируй связанные `Order`, `Customer`, `Payment` и `Handout` tags, чтобы заказ, баланс, реестр оплат, бейдж и сводка выдачи обновлялись без ручной перезагрузки.
5. Учитывай desktop и mobile представления. В проекте уже существуют отдельные таблицы и карточки выдач.
6. В конце запусти `npm run lint` и `npm run build`.

## Изменившаяся финансовая модель

### Вес, объём и ручная стоимость позиции

Backend-контракт уже поддерживает смешанные позиции. В `OrderPositionDto` доступны:

```ts
{
  name: string
  receivedAt: string
  placesCount?: number
  weightKg?: number
  volumeM3?: number
  tariffId?: string
  freightCostOverride?: number
}
```

Хотя бы одно из `weightKg`/`volumeM3` должно быть положительным. Оба поля можно
передать одновременно. Последнюю сумму из импортированной строки передавай как
`freightCostOverride`; она приоритетнее расчёта. Если суммы нет, backend считает
`weightKg × ratePerKg + volumeM3 × ratePerM3`. Дефолт `ratePerM3` — 6500.

Исправь парсер вставки таблицы: распознавай `0,8 куб`/`3,0 куб`, а последнее
денежное число — как `freightCostOverride`, не как вес. На preview и в обычной
форме добавь редактируемые колонки `Вес`, `Кубы`, `Стоимость`. Ответ позиции
содержит `volumeM3`, `volumeRateSnapshot`, `freightCostOverride`, `freightCost`.
В выдаче показывай `summary.totalVolumeM3`; закрытая строка содержит `volumeM3`.

Платёж теперь хранит явное распределение:

```ts
type PaymentStatus = 'pending' | 'confirmed' | 'cancelled'
type OverpaymentAction = 'balance' | 'tip'

interface PaymentAllocation {
  amount: number
  appliedToOrder: number
  appliedToBalance: number
  tipAmount: number
}
```

Инвариант backend:

```text
amount = appliedToOrder + appliedToBalance + tipAmount
```

- `paidConfirmed` и `paidPending` заказа содержат только суммы, применённые к текущему заказу.
- `remaining` больше нельзя использовать для определения переплаты: он не должен становиться отрицательным из-за чаевых или пополнения баланса.
- Переплата видна в конкретной payment-записи через `appliedToBalance` и `tipAmount`, а суммарные чаевые заказа — через `order.tipsTotal`.
- Наличный платёж сразу имеет `status = confirmed`.
- Безналичный платёж создаётся с `status = pending`; до подтверждения он не меняет подтверждённую оплату, баланс и чаевые.
- `status` является основным полем состояния платежа. Не определяй отменённую оплату только по `confirmedAt`/`confirmed`.
- Отменённые платежи остаются в истории, но не влияют на финансовые суммы.
- Доставочный статус заказа не откатывается при отмене или замене оплаты.

---

## Этап 1. Типы и API-слой

### Заказы и платежи

Расширь `src/entities/order/api/order-api.ts` и связанные типы.

Добавь mutations:

```http
POST /orders/:orderId/payments/:paymentId/cancel
POST /orders/:orderId/payments/:paymentId/replace
```

Отмена:

```ts
type CancelPaymentDto = {
  reason: string
}
```

Замена:

```ts
type ReplacePaymentDto = {
  amount: number
  method: 'cash' | 'cashless'
  overpaymentAction?: 'balance' | 'tip'
  reason: string
}
```

Обе операции возвращают актуальный гидратированный заказ. Отменять и заменять может только `admin`.

Обнови локальный `OrderPayment`: он должен отражать поля `LedgerEntry`, необходимые UI:

```ts
status: 'pending' | 'confirmed' | 'cancelled' | null
appliedToOrder: number
appliedToBalance: number
tipAmount: number
overpaymentAction: 'balance' | 'tip' | null
cancelledAt: string | null
cancelledBy: User | null
cancelReason: string | null
replacesPaymentId: string | null
replacedByPaymentId: string | null
```

Сохрани подтверждение безнала через существующий endpoint:

```http
POST /orders/:orderId/payments/:paymentId/confirm
```

Существующий `DELETE /orders/:orderId/payments/:paymentId` допустим только для активной pending-оплаты. Для подтверждённой оплаты UI должен предлагать администратору отмену с причиной, а не удаление.

### Реестр оплат

`GET /payments` теперь поддерживает:

```ts
status?: 'pending' | 'confirmed' | 'cancelled'
```

Существующие фильтры `method`, `confirmed`, `search`, `dateFrom`, `dateTo`, `page`, `limit` сохраняются.

Добавь `Payment` tag к мутациям создания, удаления, подтверждения, отмены и замены оплаты. Также должны обновляться `Order`, `Customer` и `Handout`.

### Заметки

В `src/entities/note/api/note-api.ts` добавь:

```http
PATCH /orders/:orderId/notes/:noteId
```

```ts
type UpdateOrderNoteDto = {
  body: string
}
```

Ответ — обновлённая заметка. После изменения обнови tags заметок, заказа и выдачи.

### Выдачи и расходы

Используй OpenAPI-типы:

```ts
type HandoutSummary = components['schemas']['HandoutSummary']
type HandoutExpense = components['schemas']['HandoutExpense']
type CreateHandoutExpenseDto = components['schemas']['CreateHandoutExpenseDto']
type UpdateHandoutExpenseDto = components['schemas']['UpdateHandoutExpenseDto']
```

Удали устаревший ручной интерфейс `HandoutSummary` из `src/entities/handout/model/types.ts`: теперь Swagger содержит полную схему.

Добавь API:

```http
GET    /handouts/:handoutId/expenses
POST   /handouts/:handoutId/expenses
PATCH  /handouts/:handoutId/expenses/:expenseId
DELETE /handouts/:handoutId/expenses/:expenseId
```

Категории:

```ts
'fuel' | 'tire_service' | 'repair' | 'parking' | 'other'
```

Для первоначального рендера detail используй `handout.expenses`, уже приходящий из `GET /handouts/:id`. После mutation инвалидируй detail и список выдач. Не выполняй отдельный GET без необходимости.

### Критерии готовности этапа

- новые endpoints доступны через typed hooks;
- нет ручного дублирования `HandoutSummary`;
- мутации корректно обновляют все связанные RTK Query caches;
- `npm run lint` и `npm run build` проходят.

---

## Этап 2. Ввод оплаты и переплата

Основные существующие компоненты:

- `src/features/order/ui/order-payment.tsx`
- `src/features/order/ui/add-payment-drawer.tsx`
- `src/entities/order/model/types.ts`

Расширь создание оплаты полем:

```ts
overpaymentAction?: 'balance' | 'tip'
```

### Поведение формы

1. Backend остаётся источником истины для окончательного распределения.
2. Если введённая сумма не превышает текущий `remaining`, дополнительный выбор не показывай или не учитывай.
3. Если сумма превышает `remaining`, покажи обязательный понятный выбор:
   - `На баланс / погасить общий долг` → `overpaymentAction: 'balance'`;
   - `Чаевые водителю` → `overpaymentAction: 'tip'`.
4. По умолчанию выбирай `balance` для обратной совместимости.
5. Быстрая кнопка `Заказ + долг` должна отправлять `overpaymentAction: 'balance'`.
6. Сценарий `amount = 0` разрешён только при первой доставке с `markDelivered: true`; подпись `0 — в долг` можно сохранить.
7. Для cashless явно сообщай, что платёж ожидает подтверждения.

После успешного ответа перерисуй значения backend:

- `amountDue`;
- `paidConfirmed`;
- `paidPending`;
- `remaining`;
- `tipsTotal`;
- `customer.balance`;
- `payments`.

Не показывай `remaining < 0` как переплату — этот старый сценарий больше не соответствует модели.

### История оплат внутри заказа

Для каждой оплаты показывай:

- фактически полученную сумму `amount`;
- метод;
- `status`;
- распределение по заказу, балансу и чаевым, если соответствующая часть ненулевая;
- автора/подтвердившего;
- для отменённой — причину, время и сотрудника;
- связь с заменой, если есть `replacesPaymentId` или `replacedByPaymentId`.

Действия:

- pending cashless: подтверждение и допустимое удаление;
- active payment + admin: отмена и замена;
- cancelled: только просмотр аудита, повторные действия скрыты;
- не-admin: не показывать cancel/replace.

Для отмены и замены используй dialog с обязательной причиной. При замене также нужны сумма, метод и выбор назначения переплаты.

### Критерии готовности этапа

- точная/частичная оплата работает без дополнительного выбора;
- переплата может уйти на баланс или в чаевые;
- cashless остаётся pending до подтверждения;
- отменённая запись остаётся видимой в истории;
- замена отображает старую и новую связанные записи;
- после любой операции заказ, клиент, реестр и выдача обновляются.

---

## Этап 3. Страница оплат и бейдж в sidebar

Основные существующие компоненты:

- `src/pages/payments/ui/payments-list.tsx`
- `src/widgets/payment/ui/payment-columns.tsx`
- `src/widgets/layout/ui/sidebar.tsx`
- `src/widgets/layout/ui/mobile-nav.tsx`

### Фильтры страницы

Добавь фильтры с синхронизацией через URL search params:

- статус: все / pending / confirmed / cancelled;
- метод: все / cash / cashless;
- поиск;
- период дат.

Смена фильтра должна сбрасывать страницу пагинации на первую.

### Таблица/карточки

Статус бери из `payment.status`. Для cancelled покажи причину отмены и связь с заменой. Сделай видимыми распределённые суммы:

- к заказу;
- на баланс;
- чаевые.

Admin должен иметь cancel/replace actions и на общей странице оплат. Для подтверждения показывай действие только у pending cashless.

### Бейдж ожидающего безнала

В desktop sidebar и mobile navigation запрашивай:

```http
GET /payments?method=cashless&status=pending&limit=1
```

Число бери из `meta.total`. Бейдж скрывай при нуле. Он должен обновляться после создания, подтверждения, удаления, отмены или замены платежа через RTK Query invalidation, без отдельного собственного счётчика.

### Критерии готовности этапа

- список различает три статуса;
- cancelled не выглядит как pending;
- работают фильтры и пагинация;
- бейдж одинаково работает в desktop и mobile navigation;
- число бейджа меняется после финансовых mutations.

---

## Этап 4. Заметки заказа в выдаче

Backend гидратирует каждый живой заказ полями:

```ts
latestNote: OrderNote | null
notesCount: number
```

Поля доступны в `GET /handouts/:id` без дополнительных запросов на каждый заказ. Не создавай N+1 загрузку заметок для строк выдачи.

### UI

- В desktop-таблице и mobile-карточках открытой выдачи покажи короткий preview `latestNote.body` и количество заметок.
- Если заметок нет, не занимай строку постоянным пустым блоком.
- Полную ленту можно продолжать открывать через существующий `OrderSheet`.
- В `src/features/note/ui/order-notes.tsx` добавь редактирование заметки.
- Редактировать может автор или `admin`; для остальных действие скрыто.
- Поле редактирования должно trim-иться, не отправлять пустое значение и соблюдать тот же максимум длины, что создание.
- После изменения preview в выдаче должен обновиться.

Закрытая выдача показывает сохранённые `lines`, а не живые заказы, поэтому добавлять в её грузовой snapshot новые поля заметок не нужно.

### Критерии готовности этапа

- заметка редактируется автором и admin;
- чужая заметка не предлагает действие обычному пользователю;
- выдача показывает последнюю заметку без N+1;
- mobile и desktop представления не ломают drag&drop строк.

---

## Этап 5. Финансовая сводка и расходы выдачи

`HandoutSummary` теперь содержит:

```ts
{
  paidSum: number
  cashConfirmedSum: number
  cashlessConfirmedSum: number
  cashlessPendingSum: number
  appliedToOrdersSum: number
  balanceRepaymentSum: number
  tipsSum: number
  expensesSum: number
  netCashSum: number
}
```

Старые грузовые поля и долг также сохраняются.

### Сводка

Расширь `src/pages/deliveries/ui/handout-summary-view.tsx`. Сгруппируй данные так, чтобы не смешивать понятия:

- Получено: наличные, подтверждённый безнал, ожидающий безнал.
- Распределено: текущие заказы, баланс/старый долг, чаевые.
- Касса: расходы и чистые наличные.

`netCashSum` уже рассчитан backend как:

```text
cashConfirmedSum - expensesSum
```

Не включай безнал в чистые наличные и не пересчитывай это значение самостоятельно как источник истины.

На странице списка выдач добавь компактное отображение наиболее полезных кассовых значений; детальная разбивка должна быть на странице выдачи.

Финансовые поля закрытой выдачи остаются живыми: если безнал подтвердили после закрытия, при следующем refetch сумма переходит из pending в confirmed. Заказы, порядок и грузовые `lines` при этом не меняются.

### Расходы

Добавь на detail выдачи секцию расходов:

- список категории, суммы, комментария, автора и времени;
- общая сумма расходов;
- создание;
- редактирование;
- удаление с подтверждением.

Русские подписи категорий:

```text
fuel         → Топливо
tire_service → Шиномонтаж
repair       → Ремонт
parking      → Парковка
other        → Другое
```

Права UI:

- `driver`: создать расход в открытой выдаче; менять/удалять только созданные им расходы и только пока выдача открыта;
- `admin`: создавать, менять и удалять любые расходы, включая закрытую выдачу;
- `user`: только просмотр расходов из detail выдачи, без управляющих кнопок.

Backend всё равно проверяет права; UI-ограничения нужны для корректного пользовательского сценария.

После любой mutation расходов должны обновиться одновременно:

- `handout.expenses`;
- `summary.expensesSum`;
- `summary.netCashSum`;
- соответствующая строка в списке выдач.

### Критерии готовности этапа

- CRUD расходов работает с desktop и mobile;
- роли и состояние выдачи корректно управляют видимостью действий;
- расходы и чистые наличные обновляются без reload страницы;
- финансовая сводка закрытой выдачи обновляется после подтверждения безнала.

---

## Что не делать

- Не вычисляй округление стоимости на frontend. Backend уже округляет `totalCost` и `amountDue` вверх до 50 и возвращает явный `roundingAdjustment`; frontend только отображает ответ.
- Не делай переключатель «кг или кубы»: одна позиция может содержать оба значения.
- Не меняй существующий drag&drop выдачи, кроме безопасного размещения preview заметки.
- Не возвращай старую логику `remaining < 0 = переплата`.
- Не удаляй отменённые payment-записи из UI истории.
- Не вычисляй самостоятельно баланс клиента или финансовые агрегаты выдачи.
- Не редактируй generated OpenAPI-файл вручную.

## Итоговая проверка

Перед завершением:

1. Запусти актуальный backend и `npm run gen:api` во frontend.
2. Запусти `npm run lint`.
3. Запусти `npm run build`.
4. Проверь вручную минимум следующие сценарии:
   - доставка с нулевой оплатой полностью в долг;
   - точная и частичная наличная оплата;
   - переплата на баланс;
   - переплата в чаевые;
   - pending cashless и последующее подтверждение;
   - admin cancel и replace для cash/cashless;
   - фильтр и sidebar badge ожидающих оплат;
   - редактирование заметки и preview в выдаче;
   - создание/редактирование/удаление расхода водителем;
   - изменение расхода admin после закрытия выдачи;
   - подтверждение безнала после закрытия выдачи.
5. В финальном отчёте перечисли изменённые экраны, API hooks и проверки. Отдельно укажи сценарии импорта только веса, только объёма и смешанной позиции с ручной стоимостью; округление выполняется только backend.
