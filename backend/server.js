const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const mqtt = require("mqtt");
const cors = require("cors");

const config = require("./config");
const pool = require("./db");

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

wss.on("connection", (ws) => {
    console.log("🌐 Клиент подключился к WebSocket");
    ws.on("close", () => console.log("Клиент отключился от WebSocket"));
});

function broadcast(payload) {
    const message = JSON.stringify(payload);
    wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) client.send(message);
    });
}

// ==========================================
// Валидация входящей телеметрии
// ==========================================
function parseTelemetry(buffer) {
    try {
        const data = JSON.parse(buffer.toString());
        const temp = Number(data.temp);
        const vib = Number(data.vib);
        if (typeof data.machineId !== "string" || !data.machineId) return null;
        if (!Number.isFinite(temp) || !Number.isFinite(vib)) return null;
        return { machineId: data.machineId, temp, vib };
    } catch {
        return null;
    }
}

// ==========================================
// Аварии: запись в БД только при ПЕРЕХОДЕ в аварийное состояние,
// чтобы не плодить запись каждые 2 секунды, пока авария длится
// ==========================================
const alertState = new Map(); // "станок:тип" -> true/false

async function detectAlerts({ machineId, temp, vib }) {
    const checks = [
        { type: "temperature", value: temp, limit: config.limits.temp },
        { type: "vibration", value: vib, limit: config.limits.vib },
    ];
    const active = [];

    for (const check of checks) {
        const key = `${machineId}:${check.type}`;
        const exceeded = check.value > check.limit;
        const wasExceeded = alertState.get(key) || false;
        alertState.set(key, exceeded);

        if (exceeded) {
            active.push(check.type);
            if (!wasExceeded) {
                await pool.query(
                    "INSERT INTO alerts (machine_id, type, value, threshold) VALUES ($1, $2, $3, $4)",
                    [machineId, check.type, check.value, check.limit],
                );
                console.log(
                    `🚨 АВАРИЯ ${machineId}: ${check.type}=${check.value} > ${check.limit}`,
                );
            }
        }
    }
    return active;
}

// ==========================================
// TTL телеметрии: раз в 24 часа удаляем записи старше N дней
// ==========================================
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

async function cleanupOldTelemetry() {
    try {
        const result = await pool.query(
            "DELETE FROM telemetry WHERE created_at < NOW() - make_interval(days => $1)",
            [config.retention.days],
        );
        console.log(
            `🧹 TTL: удалено записей телеметрии старше ${config.retention.days} дн.: ${result.rowCount}`,
        );
    } catch (err) {
        console.error("❌ Ошибка очистки телеметрии:", err.message);
    }
}

setInterval(cleanupOldTelemetry, CLEANUP_INTERVAL_MS);
cleanupOldTelemetry(); // первая очистка сразу при старте

// ==========================================
// MQTT
// ==========================================
const mqttClient = mqtt.connect(config.mqtt.url);

mqttClient.on("connect", () => {
    console.log("✅ Бэкенд подключен к MQTT-брокеру");
    mqttClient.subscribe(config.mqtt.topic, (err) => {
        if (!err) console.log(`📡 Подписка на топик: ${config.mqtt.topic}`);
    });
});

mqttClient.on("error", (err) => console.error("❌ MQTT:", err.message));

mqttClient.on("message", async (topic, message) => {
    const data = parseTelemetry(message);
    if (!data) {
        console.warn(`⚠️ Некорректное сообщение в ${topic}, пропущено`);
        return;
    }

    try {
        const res = await pool.query(
            "INSERT INTO telemetry (machine_id, temperature, vibration) VALUES ($1, $2, $3) RETURNING id, created_at",
            [data.machineId, data.temp, data.vib],
        );
        const alerts = await detectAlerts(data);

        broadcast({
            ...data,
            alerts,
            db_id: res.rows[0].id,
            created_at: res.rows[0].created_at,
        });
    } catch (err) {
        console.error("❌ Ошибка при обработке сообщения:", err.message);
    }
});

// ==========================================
// REST API
// (в Express 5 ошибки async-обработчиков попадают в error middleware сами)
// ==========================================
const toLimit = (value, fallback = 50) =>
    Math.min(Math.max(parseInt(value, 10) || fallback, 1), 500);

// Пороги для фронтенда
app.get("/api/config", (req, res) => {
    res.json({ limits: config.limits });
});
// Эндпоинт специально для эксперимента MQTT vs HTTP
app.post("/api/test-http", (req, res) => {
    // Мы просто принимаем данные и сразу отвечаем "ОК", ничего не сохраняя в БД
    res.status(200).json({ status: "ok" });
});

// Список станков, от которых есть данные
app.get("/api/machines", async (req, res) => {
    const result = await pool.query(
        "SELECT DISTINCT machine_id FROM telemetry ORDER BY machine_id",
    );
    res.json(result.rows.map((r) => r.machine_id));
});

// История: ?machine_id=&limit=&from=&to=  (from/to - ISO-даты)
app.get("/api/history", async (req, res) => {
    const { machine_id, from, to } = req.query;
    const conditions = [];
    const values = [];

    if (machine_id) {
        values.push(machine_id);
        conditions.push(`machine_id = $${values.length}`);
    }
    for (const [param, op] of [
        [from, ">="],
        [to, "<="],
    ]) {
        if (!param) continue;
        const date = new Date(param);
        if (Number.isNaN(date.getTime())) {
            return res.status(400).json({ error: "Некорректная дата" });
        }
        values.push(date);
        conditions.push(`created_at ${op} $${values.length}`);
    }

    values.push(toLimit(req.query.limit));
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await pool.query(
        `SELECT * FROM telemetry ${where} ORDER BY created_at DESC LIMIT $${values.length}`,
        values,
    );
    res.json(result.rows);
});

// ==========================================
// Статистика: ?machine_id=&period=hour|day|week
// ==========================================
const PERIODS = {
    hour: "1 hour",
    day: "1 day",
    week: "7 days",
};

app.get("/api/telemetry/stats", async (req, res) => {
    const machineId = req.query.machine_id || req.query.machine;
    const period = req.query.period || "hour";

    if (!machineId) {
        return res.status(400).json({ error: "Не указан станок (machine_id)" });
    }
    if (!PERIODS[period]) {
        return res
            .status(400)
            .json({ error: "period должен быть hour, day или week" });
    }

    // REAL -> NUMERIC для ROUND; temp до 2 знаков, вибрация до 3
    const result = await pool.query(
        `SELECT
       COUNT(*)::int AS count,
       ROUND(AVG(temperature)::numeric, 2) AS avg_temp,
       ROUND(MIN(temperature)::numeric, 2) AS min_temp,
       ROUND(MAX(temperature)::numeric, 2) AS max_temp,
       ROUND(AVG(vibration)::numeric, 3)   AS avg_vib,
       ROUND(MIN(vibration)::numeric, 3)   AS min_vib,
       ROUND(MAX(vibration)::numeric, 3)   AS max_vib
     FROM telemetry
     WHERE machine_id = $1 AND created_at >= NOW() - $2::interval`,
        [machineId, PERIODS[period]],
    );

    // NUMERIC приходит строкой; при отсутствии данных AVG/MIN/MAX = null
    const num = (v) => (v === null ? null : Number(v));
    const row = result.rows[0];
    res.json({
        machine_id: machineId,
        period,
        count: row.count,
        temperature: {
            avg: num(row.avg_temp),
            min: num(row.min_temp),
            max: num(row.max_temp),
        },
        vibration: {
            avg: num(row.avg_vib),
            min: num(row.min_vib),
            max: num(row.max_vib),
        },
    });
});

// ==========================================
// Экспорт в CSV: ?machine_id=  (последние 1000 записей)
// ==========================================
const CSV_DELIMITER = ";"; // русский Excel по умолчанию ждёт ";"
const CSV_LIMIT = 1000;

const csvCell = (value) => {
    const text = String(value);
    return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

app.get("/api/telemetry/export", async (req, res) => {
    const machineId = req.query.machine_id || req.query.machine;
    if (!machineId) {
        return res.status(400).json({ error: "Не указан станок (machine_id)" });
    }

    const result = await pool.query(
        `SELECT id, machine_id, temperature, vibration, created_at
     FROM telemetry
     WHERE machine_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
        [machineId, CSV_LIMIT],
    );

    const lines = [
        ["id", "machine_id", "temperature", "vibration", "created_at"].join(
            CSV_DELIMITER,
        ),
        ...result.rows.map((r) =>
            [
                r.id,
                csvCell(r.machine_id),
                r.temperature,
                r.vibration,
                r.created_at.toISOString(),
            ].join(CSV_DELIMITER),
        ),
    ];

    const safeName = String(machineId).replace(/[^\w.-]/g, "_");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
        "Content-Disposition",
        `attachment; filename="telemetry_${safeName}.csv"`,
    );
    // BOM в начале, чтобы Excel корректно распознал UTF-8
    res.send("\uFEFF" + lines.join("\r\n") + "\r\n");
});

// Журнал аварий: ?machine_id=&limit=
app.get("/api/alerts", async (req, res) => {
    const values = [];
    let where = "";
    if (req.query.machine_id) {
        values.push(req.query.machine_id);
        where = "WHERE machine_id = $1";
    }
    values.push(toLimit(req.query.limit, 20));
    const result = await pool.query(
        `SELECT * FROM alerts ${where} ORDER BY created_at DESC LIMIT $${values.length}`,
        values,
    );
    res.json(result.rows);
});

// Единый обработчик ошибок: детали в лог, клиенту - общее сообщение
app.use((err, req, res, next) => {
    console.error("❌ API:", err.message);
    res.status(500).json({ error: "Внутренняя ошибка сервера" });
});

server.listen(config.port, () => {
    console.log(`🚀 Сервер запущен на порту ${config.port}`);
    console.log(`🌐 Проверка API: http://localhost:${config.port}/api/history`);
});