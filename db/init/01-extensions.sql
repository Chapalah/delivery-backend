-- Выполняется автоматически при ПЕРВОЙ инициализации базы (пустой том pgdata),
-- т.к. смонтирован в /docker-entrypoint-initdb.d/ (см. docker-compose.yml).
-- Для уже существующего тома не запустится — там расширение включили вручную.

-- pg_trgm: триграммная похожесть для fuzzy-поиска (similarity, ILIKE по индексу).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
