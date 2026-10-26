const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const mqtt = require("mqtt");
const cors = require("cors");
require("dotenv").config();

const pool = require("./db"); // Подключаем нашу базу данных

const app = express();
app.use(cors()); // Разрешаем запросы с других адресов (для фронтенда)
app.use(express.json());

// Создаем HTTP сервер на базе Express
const server = http.createServer(app);

// Настраиваем WebSocket сервер (для реального времени)
const wss = new WebSocket.Server({ server });

// Когда кто-то подключается к нашему WebSocket (например, будущий сайт)
wss.on("connection", (ws) => {
  console.log("🌐 Клиент подключился к WebSocket");
  ws.on("close", () => console.log("Клиент отключился от WebSocket"));
});

// --- MQTT НАСТРОЙКИ ---
const MQTT_TOPIC = "factory/line1/machine1/telemetry";
const mqttClient = mqtt.connect("mqtt://localhost:1883");

mqttClient.on("connect", () => {
  console.log("✅ Бэкенд подключен к MQTT-брокеру");
  // Подписываемся на топик эмулятора
  mqttClient.subscribe(MQTT_TOPIC, (err) => {
    if (!err) console.log(`📡 Подписка на топик: ${MQTT_TOPIC}`);
  });
});

// Когда приходит сообщение от эмулятора
mqttClient.on("message", async (topic, message) => {
  try {
    const data = JSON.parse(message.toString());

    // 1. Сохраняем в Базу Данных
    const query =
      "INSERT INTO telemetry (machine_id, temperature, vibration) VALUES ($1, $2, $3) RETURNING id";
    const values = [data.machineId, data.temp, data.vib];

    const res = await pool.query(query, values);

    // 2. Отправляем данные всем подключенным клиентам через WebSocket
    const broadcastData = JSON.stringify({ ...data, db_id: res.rows[0].id });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(broadcastData);
      }
    });

    console.log(
      `💾 Сохранено в БД (ID: ${res.rows[0].id}): T=${data.temp}°C, V=${data.vib}`,
    );
  } catch (err) {
    console.error("❌ Ошибка при обработке сообщения:", err);
  }
});

// --- API ДЛЯ ФРОНТЕНДА ---
// Эндпоинт, который будет отдавать историю за последние 50 записей
app.get("/api/history", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM telemetry ORDER BY created_at DESC LIMIT 50",
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Запуск сервера
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Сервер запущен на порту ${PORT}`);
  console.log(`🌐 Проверка API: http://localhost:${PORT}/api/history`);
});
