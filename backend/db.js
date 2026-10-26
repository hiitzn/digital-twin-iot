const { Pool } = require("pg");
const config = require("./config");

const pool = new Pool(config.db);

// Ошибки неактивных соединений не должны валить процесс
pool.on("error", (err) => {
  console.error("❌ Ошибка пула PostgreSQL:", err.message);
});

// Проверка подключения при старте
pool
  .query("SELECT 1")
  .then(() => console.log("✅ Успешное подключение к PostgreSQL"))
  .catch((err) => console.error("❌ Ошибка подключения к БД:", err.message));

module.exports = pool;
