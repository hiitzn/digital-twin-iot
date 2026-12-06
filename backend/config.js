require("dotenv").config();

// Все настройки в одном месте. Значения берутся из .env, иначе используются значения по умолчанию.
module.exports = {
    port: Number(process.env.PORT) || 3000,

    db: {
        user: process.env.DB_USER,
        host: process.env.DB_HOST || "localhost",
        database: process.env.DB_NAME,
        password: process.env.DB_PASSWORD,
        port: Number(process.env.DB_PORT) || 5432,
    },

    mqtt: {
        url: process.env.MQTT_URL || "mqtt://localhost:1883",
        // "+" - любой уровень, поэтому подходят все станки: factory/<линия>/<станок>/telemetry
        topic: process.env.MQTT_TOPIC || "factory/+/+/telemetry",
    },

    // Пороги аварий: единый источник правды для бэкенда и фронтенда (отдаются через /api/config)
    limits: {
        temp: Number(process.env.TEMP_LIMIT) || 85,
        vib: Number(process.env.VIB_LIMIT) || 0.08,
    },

    // Хранение телеметрии (TTL): записи старше N дней удаляются раз в сутки
    retention: {
        days: Number(process.env.RETENTION_DAYS) || 7,
    },
};