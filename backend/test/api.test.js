// Интеграционные тесты. Нужны ЗАПУЩЕННЫЕ бэкенд, PostgreSQL и MQTT-брокер
// (локально или через docker compose up).
// Запуск: npm run test:api
// Тесты пишут данные станков TEST-* (см. команду очистки в конце ответа).
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mqtt = require("mqtt");

const API_URL = process.env.API_URL || "http://localhost:3000";
const MQTT_URL = process.env.MQTT_URL || "mqtt://localhost:1883";

// Уникальные id, чтобы тесты не смешивались с реальными данными
const RUN_ID = Date.now();
const MACHINE = `TEST-${RUN_ID}`;
const ALERT_MACHINE = `TEST-ALERT-${RUN_ID}`;
const BAD_MACHINE = `TEST-BAD-${RUN_ID}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Повторяет fn, пока она не вернёт что-то истинное (данные идут через MQTT -> БД асинхронно)
async function waitFor(fn, timeoutMs = 5000, stepMs = 100) {
    const deadline = Date.now() + timeoutMs;
    while (true) {
        const value = await fn();
        if (value) return value;
        if (Date.now() > deadline) throw new Error("Превышено время ожидания данных");
        await sleep(stepMs);
    }
}

async function getJson(path) {
    const res = await fetch(`${API_URL}${path}`);
    return { status: res.status, body: await res.json() };
}

// Топик должен подходить под factory/+/+/telemetry
const topicOf = (machineId) => `factory/test/${machineId}/telemetry`;

describe("API бэкенда", () => {
    let client;
    let limits;

    const publish = (machineId, temp, vib) =>
        client.publishAsync(
            topicOf(machineId),
            JSON.stringify({ machineId, temp, vib }),
        );

    before(async () => {
        try {
            limits = (await getJson("/api/config")).body.limits;
        } catch {
            throw new Error(
                `Бэкенд недоступен (${API_URL}). Запусти его: npm start или docker compose up`,
            );
        }

        client = await mqtt.connectAsync(MQTT_URL);

        // Три обычных измерения: T = 50, 60, 70; V = 0.02, 0.03, 0.04
        for (const [t, v] of [
            [50, 0.02],
            [60, 0.03],
            [70, 0.04],
        ]) {
            await publish(MACHINE, t, v);
        }
        await waitFor(
            async () =>
                (await getJson(`/api/history?machine_id=${MACHINE}`)).body.length === 3,
        );
    });

    after(async () => {
        if (client) await client.endAsync();
    });

    describe("конфигурация и валидация", () => {
        test("/api/config отдаёт числовые пороги", async () => {
            const { status } = await getJson("/api/config");
            assert.equal(status, 200);
            assert.equal(typeof limits.temp, "number");
            assert.equal(typeof limits.vib, "number");
        });

        test("/api/history: некорректная дата -> 400", async () => {
            const { status, body } = await getJson("/api/history?from=не-дата");
            assert.equal(status, 400);
            assert.ok(body.error);
        });

        test("/api/telemetry/stats без станка -> 400", async () => {
            const { status } = await getJson("/api/telemetry/stats?period=day");
            assert.equal(status, 400);
        });

        test("/api/telemetry/stats с неверным period -> 400", async () => {
            const { status } = await getJson(
                `/api/telemetry/stats?machine_id=${MACHINE}&period=year`,
            );
            assert.equal(status, 400);
        });

        test("/api/telemetry/export без станка -> 400", async () => {
            const res = await fetch(`${API_URL}/api/telemetry/export`);
            assert.equal(res.status, 400);
        });
    });

    describe("история", () => {
        test("возвращает записи станка", async () => {
            const { status, body } = await getJson(
                `/api/history?machine_id=${MACHINE}&limit=10`,
            );
            assert.equal(status, 200);
            assert.equal(body.length, 3);
            const temps = body.map((r) => r.temperature).sort((a, b) => a - b);
            assert.deepEqual(temps, [50, 60, 70]);
        });

        test("limit ограничивает число записей", async () => {
            const { body } = await getJson(`/api/history?machine_id=${MACHINE}&limit=2`);
            assert.equal(body.length, 2);
        });

        test("записи идут от новых к старым", async () => {
            const { body } = await getJson(`/api/history?machine_id=${MACHINE}`);
            const times = body.map((r) => new Date(r.created_at).getTime());
            assert.deepEqual(times, [...times].sort((a, b) => b - a));
        });
    });

    describe("статистика", () => {
        test("AVG/MIN/MAX за час", async () => {
            const { status, body } = await getJson(
                `/api/telemetry/stats?machine_id=${MACHINE}&period=hour`,
            );
            assert.equal(status, 200);
            assert.equal(body.machine_id, MACHINE);
            assert.equal(body.period, "hour");
            assert.equal(body.count, 3);
            assert.deepEqual(body.temperature, { avg: 60, min: 50, max: 70 });
            assert.deepEqual(body.vibration, { avg: 0.03, min: 0.02, max: 0.04 });
        });

        for (const period of ["day", "week"]) {
            test(`period=${period} тоже считает 3 записи`, async () => {
                const { body } = await getJson(
                    `/api/telemetry/stats?machine_id=${MACHINE}&period=${period}`,
                );
                assert.equal(body.count, 3);
            });
        }

        test("period по умолчанию hour", async () => {
            const { body } = await getJson(`/api/telemetry/stats?machine_id=${MACHINE}`);
            assert.equal(body.period, "hour");
        });

        test("короткий параметр machine тоже работает", async () => {
            const { status, body } = await getJson(
                `/api/telemetry/stats?machine=${MACHINE}`,
            );
            assert.equal(status, 200);
            assert.equal(body.count, 3);
        });

        test("для станка без данных count=0 и null вместо чисел", async () => {
            const { status, body } = await getJson(
                `/api/telemetry/stats?machine_id=NO-SUCH-${RUN_ID}`,
            );
            assert.equal(status, 200);
            assert.equal(body.count, 0);
            assert.deepEqual(body.temperature, { avg: null, min: null, max: null });
            assert.deepEqual(body.vibration, { avg: null, min: null, max: null });
        });
    });

    describe("экспорт CSV", () => {
        test("заголовки, BOM и строки", async () => {
            const res = await fetch(
                `${API_URL}/api/telemetry/export?machine_id=${MACHINE}`,
            );
            assert.equal(res.status, 200);
            assert.match(res.headers.get("content-type"), /text\/csv/);
            assert.match(
                res.headers.get("content-disposition"),
                new RegExp(`attachment; filename="telemetry_${MACHINE}\\.csv"`),
            );

            // fetch.text() срезает BOM, поэтому читаем сырые байты
            const bytes = Buffer.from(await res.arrayBuffer());
            assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);

            const lines = bytes
                .toString("utf8")
                .replace(/^\uFEFF/, "")
                .split("\r\n")
                .filter(Boolean);
            assert.equal(lines[0], "id;machine_id;temperature;vibration;created_at");
            assert.equal(lines.length, 4); // заголовок + 3 записи
            assert.ok(lines.slice(1).every((l) => l.split(";")[1] === MACHINE));
        });
    });

    describe("MQTT -> БД -> аварии", () => {
        test("авария пишется один раз при переходе, а не на каждое сообщение", async () => {
            const hot = limits.temp + 10;
            // перегрев, перегрев (то же состояние), норма, снова перегрев -> ровно 2 аварии
            for (const temp of [hot, hot, 50, hot]) {
                await publish(ALERT_MACHINE, temp, 0.02);
                await sleep(250); // сообщения обрабатываются асинхронно, держим порядок
            }

            const alerts = await waitFor(async () => {
                const { body } = await getJson(
                    `/api/alerts?machine_id=${ALERT_MACHINE}&limit=20`,
                );
                return body.length >= 2 ? body : null;
            });

            assert.equal(alerts.length, 2);
            assert.ok(alerts.every((a) => a.type === "temperature"));
            assert.ok(alerts.every((a) => a.value > a.threshold));
        });

        test("некорректные сообщения не сохраняются и не роняют сервер", async () => {
            await client.publishAsync(topicOf(BAD_MACHINE), "{oops");
            await client.publishAsync(topicOf(BAD_MACHINE), JSON.stringify({ temp: 50 }));
            await sleep(500);

            const { body } = await getJson(`/api/history?machine_id=${BAD_MACHINE}`);
            assert.equal(body.length, 0);

            const { status } = await getJson("/api/config"); // сервер жив
            assert.equal(status, 200);
        });
    });
});