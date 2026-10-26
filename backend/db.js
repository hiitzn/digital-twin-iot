const { Pool } = require("pg");
require("dotenv").config();

// Создаем пул подключений
const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

// Проверка подключения при старте
pool.connect((err, client, release) => {
  if (err) {
    return console.error("❌ Ошибка подключения к БД:", err.stack);
  }
  console.log("✅ Успешное подключение к PostgreSQL");
  release(); // Возвращаем соединение в пул
});

module.exports = pool;
