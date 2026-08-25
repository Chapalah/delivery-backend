// Единый конверт для страничных ответов — чтобы клиент получал не голый массив,
// а данные + метаданные для отрисовки пагинатора.
export interface Paginated<T> {
  data: T[];
  meta: {
    total: number; // всего записей под фильтр
    page: number; // текущая страница (с 1)
    limit: number; // размер страницы
    totalPages: number; // сколько всего страниц
  };
}

export function paginate<T>(
  data: T[],
  total: number,
  page: number,
  limit: number,
): Paginated<T> {
  return {
    data,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}
