"use strict";
const { describe, it, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const WebSocket = require("ws");
const { createFakes, loadFresh, freePort } = require("./helpers");
const { toLimit } = require("../utils");

const logMock = mock.method(console, "log", () => { });
const warnMock = mock.method(console, "warn", () => { });
const errMock = mock.method(console, "error", () => { });

const defaultQuery = async (sql) => {
    if (sql.startsWith("INSERT INTO telemetry")) {
        return { rows: [{ id: 42, created_at: new Date("2026-01-01T00:00:00Z") }] };
    }
    return { rows: [], rowCount: 0 };
};

describe("server.js", () => {
    const fakes = createFakes();
    const state = fakes.state;
    const timers = [];
    let server;
    let wss;
    let port;
    let base;
    let startupQueries;

    before(async () => {
        port = await freePort();
        process.env.PORT = String(port);
        for (const k of ["MQTT_URL", "MQTT_TOPIC", "TEMP_LIMIT", "VIB_LIMIT", "RETENTION_DAYS"]) {
            delete process.env[k];
        }
        state.queryImpl = defaultQuery;

        // Перехватываем http-сервер, ws-сервер и setInterval, чтобы управлять ими из тестов
        const realCreate = http.createServer;
        http.createServer = (...args) => (server = realCreate.apply(http, args));
        const RealWss = WebSocket.Server;
        WebSocket.Server = class extends RealWss {
            constructor(...args) {
                super(...args);
                wss = this;
            }
        };
        const realSetInterval = global.setInterval;
        global.setInterval = (fn, ms) => {
            timers.push({ fn, ms });
            return { unref() { } };
        };

        try {
            loadFresh("server.js", fakes);
        } finally {
            http.createServer = realCreate;
            WebSocket.Server = RealWss;
            global.setInterval = realSetInterval;
        }

        await new Promise((resolve) =>
            server.listening ? resolve() : server.once("listening", resolve),
        );
        base = `http://127.0.0.1:${port}`;
        startupQueries = [...state.queries];
    });

    after(async () => {
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        mock.restoreAll();
    });

    beforeEach(() => {
        state.queries.length = 0;
        state.queryImpl = defaultQuery;
        state.subscribeError = null;
        for (const m of [logMock, warnMock, errMock]) m.mock.resetCalls();
    });

    // ---------- вспомогательные функции ----------
    const getJson = async (path, init) => {
        const res = await fetch(base + path, init);
        return { status: res.status, body: await res.json() };
    };
    const lastQuery = () => state.queries.at(-1);
    const alertInserts = () => state.queries.filter((q) => q.sql.startsWith("INSERT INTO alerts"));
    const publish = (obj, topic = "factory/line1/machine1/telemetry") =>
        state.mqttClient.listeners("message")[0](topic, Buffer.from(typeof obj === "string" ? obj : JSON.stringify(obj)));

    async function connectClient() {
        const client = new WebSocket(`ws://127.0.0.1:${port}`);
        await once(client, "open");
        return client;
    }
    async function publishAndGet(client, payload) {
        const next = once(client, "message");
        await publish(payload);
        const [raw] = await next;
        return JSON.parse(raw.toString());
    }

    // ---------- запуск ----------
    it("при старте: подключение к MQTT и первая очистка телеметрии", () => {
        assert.equal(state.mqttUrl, "mqtt://localhost:1883");

        // Ищем запрос на удаление среди всех стартовых запросов (пропуская SELECT 1 из db.js)
        const deleteQuery = startupQueries.find((q) => q.sql.includes("DELETE FROM telemetry"));

        assert.ok(deleteQuery, "Запрос DELETE FROM telemetry не был вызван при старте");
        assert.deepEqual(deleteQuery.params, [7]);

        assert.equal(timers.length, 1);
        assert.equal(timers[0].ms, 24 * 60 * 60 * 1000);
    });

    // ---------- TTL ----------
    it("TTL: плановая очистка пишет в лог число удалённых записей", async () => {
        state.queryImpl = async () => ({ rowCount: 5 });
        await timers[0].fn();
        assert.match(lastQuery().sql, /DELETE FROM telemetry/);
        assert.match(logMock.mock.calls.at(-1).arguments[0], /TTL: удалено записей.*: 5/);
    });

    it("TTL: ошибка очистки логируется и не падает", async () => {
        state.queryImpl = async () => {
            throw new Error("db down");
        };
        await timers[0].fn();
        assert.match(errMock.mock.calls.at(-1).arguments[0], /Ошибка очистки телеметрии/);
    });

    // ---------- MQTT: подключение ----------
    it("MQTT: подписка на топик после подключения", () => {
        state.mqttClient.emit("connect");
        assert.equal(state.subscribedTopic, "factory/+/+/telemetry");
        assert.ok(logMock.mock.calls.some((c) => /Подписка на топик/.test(c.arguments[0])));
    });

    it("MQTT: ошибка подписки не приводит к падению", () => {
        state.subscribeError = new Error("denied");
        state.mqttClient.emit("connect");
        assert.ok(!logMock.mock.calls.some((c) => /Подписка на топик/.test(c.arguments[0])));
    });

    it("MQTT: ошибка брокера пишется в лог", () => {
        state.mqttClient.emit("error", new Error("broker down"));
        const args = errMock.mock.calls.at(-1).arguments;
        assert.equal(args[0], "❌ MQTT:");
        assert.equal(args[1], "broker down");
    });

    // ---------- WebSocket ----------
    it("WebSocket: подключение и отключение клиента логируются", async () => {
        const closed = new Promise((resolve) =>
            wss.once("connection", (sock) => sock.once("close", resolve)),
        );
        const client = await connectClient();
        client.close();
        await closed;
        const lines = logMock.mock.calls.map((c) => c.arguments[0]);
        assert.ok(lines.some((l) => /Клиент подключился/.test(l)));
        assert.ok(lines.some((l) => /Клиент отключился/.test(l)));
    });

    // ---------- MQTT: сообщения ----------
    it("сообщение: сохраняется в БД и рассылается открытым WS-клиентам", async () => {
        const client = await connectClient();
        const fake = {
            readyState: WebSocket.CLOSED,
            send() {
                throw new Error("в закрытый сокет отправлять нельзя");
            },
        };
        wss.clients.add(fake);
        try {
            const data = await publishAndGet(client, { machineId: "Norm-1", temp: 50, vib: 0.02, timestamp: 1 });
            assert.deepEqual(data, {
                machineId: "Norm-1",
                temp: 50,
                vib: 0.02,
                alerts: [],
                db_id: 42,
                created_at: "2026-01-01T00:00:00.000Z",
            });
            assert.deepEqual(state.queries[0].params, ["Norm-1", 50, 0.02]);
            assert.equal(alertInserts().length, 0);
        } finally {
            wss.clients.delete(fake);
            client.terminate();
        }
    });

    it("сообщение: некорректные данные пропускаются", async () => {
        await publish("не json", "factory/line9/machine9/telemetry");
        assert.equal(state.queries.length, 0);
        assert.match(warnMock.mock.calls.at(-1).arguments[0], /Некорректное сообщение в factory\/line9\/machine9\/telemetry/);
    });

    it("аварии: запись только при переходе в аварийное состояние", async () => {
        const client = await connectClient();
        try {
            const id = "Alert-1";

            let data = await publishAndGet(client, { machineId: id, temp: 90, vib: 0.02 });
            assert.deepEqual(data.alerts, ["temperature"]);
            assert.equal(alertInserts().length, 1);
            assert.deepEqual(alertInserts()[0].params, [id, "temperature", 90, 85]);
            assert.ok(logMock.mock.calls.some((c) => /АВАРИЯ Alert-1/.test(c.arguments[0])));

            // авария продолжается -> новой записи нет
            data = await publishAndGet(client, { machineId: id, temp: 91, vib: 0.02 });
            assert.deepEqual(data.alerts, ["temperature"]);
            assert.equal(alertInserts().length, 1);

            // вернулись в норму
            data = await publishAndGet(client, { machineId: id, temp: 50, vib: 0.02 });
            assert.deepEqual(data.alerts, []);

            // снова авария + вибрация -> две новые записи
            data = await publishAndGet(client, { machineId: id, temp: 90, vib: 0.09 });
            assert.deepEqual(data.alerts, ["temperature", "vibration"]);
            assert.equal(alertInserts().length, 3);
            assert.deepEqual(alertInserts()[2].params, [id, "vibration", 0.09, 0.08]);
        } finally {
            client.terminate();
        }
    });

    it("сообщение: ошибка БД логируется, рассылки нет", async () => {
        const client = await connectClient();
        const received = [];
        client.on("message", (d) => received.push(d));
        try {
            state.queryImpl = async () => {
                throw new Error("insert failed");
            };
            await publish({ machineId: "Err-1", temp: 50, vib: 0.02 });
            await new Promise((r) => setTimeout(r, 30));
            assert.match(errMock.mock.calls.at(-1).arguments[0], /Ошибка при обработке сообщения/);
            assert.equal(received.length, 0);
        } finally {
            client.terminate();
        }
    });

    // ---------- REST ----------
    it("GET /api/config отдаёт пороги", async () => {
        const { status, body } = await getJson("/api/config");
        assert.equal(status, 200);
        assert.deepEqual(body, { limits: { temp: 85, vib: 0.08 } });
    });

    it("POST /api/test-http отвечает ok и ничего не пишет в БД", async () => {
        const { status, body } = await getJson("/api/test-http", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ temp: 75.5, vib: 0.04 }),
        });
        assert.equal(status, 200);
        assert.deepEqual(body, { status: "ok" });
        assert.equal(state.queries.length, 0);
    });

    it("GET /api/machines возвращает список id", async () => {
        state.queryImpl = async () => ({ rows: [{ machine_id: "A" }, { machine_id: "B" }] });
        const { status, body } = await getJson("/api/machines");
        assert.equal(status, 200);
        assert.deepEqual(body, ["A", "B"]);
    });

    describe("GET /api/history", () => {
        it("без фильтров", async () => {
            state.queryImpl = async () => ({ rows: [{ id: 1 }] });
            const { status, body } = await getJson("/api/history");
            assert.equal(status, 200);
            assert.deepEqual(body, [{ id: 1 }]);
            assert.doesNotMatch(lastQuery().sql, /WHERE/);
            assert.deepEqual(lastQuery().params, [toLimit(undefined)]);
        });

        it("со станком, датами и лимитом", async () => {
            const from = "2026-01-01T00:00:00Z";
            const to = "2026-01-02T00:00:00Z";
            await getJson(`/api/history?machine_id=M1&from=${from}&to=${to}&limit=5`);
            assert.match(lastQuery().sql, /machine_id = \$1 AND created_at >= \$2 AND created_at <= \$3/);
            assert.deepEqual(lastQuery().params, ["M1", new Date(from), new Date(to), 5]);
        });

        it("только to", async () => {
            await getJson("/api/history?to=2026-01-02T00:00:00Z");
            assert.match(lastQuery().sql, /WHERE created_at <= \$1/);
        });

        it("некорректная дата from -> 400", async () => {
            const { status, body } = await getJson("/api/history?from=вчера");
            assert.equal(status, 400);
            assert.deepEqual(body, { error: "Некорректная дата" });
            assert.equal(state.queries.length, 0);
        });

        it("некорректная дата to -> 400", async () => {
            const { status, body } = await getJson("/api/history?to=завтра");
            assert.equal(status, 400);
            assert.deepEqual(body, { error: "Некорректная дата" });
        });
    });

    describe("GET /api/telemetry/stats", () => {
        it("нет станка -> 400", async () => {
            const { status, body } = await getJson("/api/telemetry/stats");
            assert.equal(status, 400);
            assert.match(body.error, /Не указан станок/);
        });

        it("неверный period -> 400", async () => {
            const { status, body } = await getJson("/api/telemetry/stats?machine_id=M1&period=year");
            assert.equal(status, 400);
            assert.match(body.error, /period должен быть/);
        });

        it("период по умолчанию (hour), параметр machine, числа из NUMERIC", async () => {
            state.queryImpl = async () => ({
                rows: [{
                    count: 3,
                    avg_temp: "50.50", min_temp: "40.00", max_temp: "60.00",
                    avg_vib: "0.030", min_vib: "0.010", max_vib: "0.050",
                }],
            });
            const { status, body } = await getJson("/api/telemetry/stats?machine=M1");
            assert.equal(status, 200);
            assert.deepEqual(body, {
                machine_id: "M1",
                period: "hour",
                count: 3,
                temperature: { avg: 50.5, min: 40, max: 60 },
                vibration: { avg: 0.03, min: 0.01, max: 0.05 },
            });
            assert.deepEqual(lastQuery().params, ["M1", "1 hour"]);
        });

        it("нет данных за период -> null", async () => {
            state.queryImpl = async () => ({
                rows: [{
                    count: 0,
                    avg_temp: null, min_temp: null, max_temp: null,
                    avg_vib: null, min_vib: null, max_vib: null,
                }],
            });
            const { body } = await getJson("/api/telemetry/stats?machine_id=M1&period=week");
            assert.equal(body.count, 0);
            assert.deepEqual(body.temperature, { avg: null, min: null, max: null });
            assert.deepEqual(body.vibration, { avg: null, min: null, max: null });
            assert.deepEqual(lastQuery().params, ["M1", "7 days"]);
        });

        it("период day", async () => {
            state.queryImpl = async () => ({
                rows: [{ count: 0, avg_temp: null, min_temp: null, max_temp: null, avg_vib: null, min_vib: null, max_vib: null }],
            });
            await getJson("/api/telemetry/stats?machine_id=M1&period=day");
            assert.deepEqual(lastQuery().params, ["M1", "1 day"]);
        });
    });

    describe("GET /api/telemetry/export", () => {
        it("нет станка -> 400", async () => {
            const { status, body } = await getJson("/api/telemetry/export");
            assert.equal(status, 400);
            assert.match(body.error, /Не указан станок/);
        });

        it("отдаёт CSV с BOM, заголовками и экранированием", async () => {
            state.queryImpl = async () => ({
                rows: [{
                    id: 1,
                    machine_id: "M;1",
                    temperature: 55.5,
                    vibration: 0.03,
                    created_at: new Date("2026-01-01T00:00:00Z"),
                }],
            });
            const res = await fetch(`${base}/api/telemetry/export?machine_id=${encodeURIComponent("Line 1/M#1")}`);
            assert.equal(res.status, 200);
            assert.equal(res.headers.get("content-type"), "text/csv; charset=utf-8");
            assert.equal(
                res.headers.get("content-disposition"),
                'attachment; filename="telemetry_Line_1_M_1.csv"',
            );

            const buf = Buffer.from(await res.arrayBuffer());
            assert.equal(buf.subarray(0, 3).toString("hex"), "efbbbf"); // BOM
            const lines = buf.toString("utf8").slice(1).split("\r\n");
            assert.deepEqual(lines, [
                "id;machine_id;temperature;vibration;created_at",
                '1;"M;1";55.5;0.03;2026-01-01T00:00:00.000Z',
                "",
            ]);
            assert.deepEqual(lastQuery().params, ["Line 1/M#1", 1000]);
        });

        it("параметр machine работает как алиас", async () => {
            const res = await fetch(`${base}/api/telemetry/export?machine=M2`);
            assert.equal(res.status, 200);
            assert.deepEqual(lastQuery().params, ["M2", 1000]);
            await res.arrayBuffer();
        });
    });

    describe("GET /api/alerts", () => {
        it("без фильтров, лимит по умолчанию 20", async () => {
            state.queryImpl = async () => ({ rows: [{ id: 1, type: "temperature" }] });
            const { status, body } = await getJson("/api/alerts");
            assert.equal(status, 200);
            assert.deepEqual(body, [{ id: 1, type: "temperature" }]);
            assert.doesNotMatch(lastQuery().sql, /WHERE/);
            assert.deepEqual(lastQuery().params, [toLimit(undefined, 20)]);
        });

        it("по станку и с лимитом", async () => {
            await getJson("/api/alerts?machine_id=M1&limit=5");
            assert.match(lastQuery().sql, /WHERE machine_id = \$1/);
            assert.deepEqual(lastQuery().params, ["M1", 5]);
        });
    });

    it("ошибка БД в API -> 500 с общим сообщением", async () => {
        state.queryImpl = async () => {
            throw new Error("secret db details");
        };
        const { status, body } = await getJson("/api/machines");
        assert.equal(status, 500);
        assert.deepEqual(body, { error: "Внутренняя ошибка сервера" });
        assert.equal(errMock.mock.calls.at(-1).arguments[0], "❌ API:");
        assert.equal(errMock.mock.calls.at(-1).arguments[1], "secret db details");
    });
});