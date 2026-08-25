// Jest globalSetup: гарантируем, что тест-БД delivery_test существует.
// Тесты гоняются против неё с dropSchema=true — боевую БД `delivery` не трогаем.
const { Client } = require('pg');

module.exports = async () => {
  const base = {
    host: process.env.POSTGRES_HOST || 'localhost',
    port: Number(process.env.POSTGRES_PORT || 5432),
    user: process.env.POSTGRES_USER || 'delivery',
    password: process.env.POSTGRES_PASSWORD || 'delivery_secret',
  };
  const client = new Client({ ...base, database: 'postgres' });
  await client.connect();
  const exists = await client.query(
    "SELECT 1 FROM pg_database WHERE datname = 'delivery_test'",
  );
  if (exists.rowCount === 0) {
    await client.query('CREATE DATABASE delivery_test');
  }
  await client.end();
};
