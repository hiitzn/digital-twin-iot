"use strict";
const { describe, it, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createFakes, loadFresh, tick } = require("./helpers");
const { parseTelemetry, toLimit, csvCell } = require("../utils");

// ------------------------------------------------------------
describe("utils.parseTelemetry", () => {
    it("разбирает корректное сообщение (Buffer)", () => {
        const msg = Buffer.from(
            JSON.stringify({ machineId: "M1", temp: 55.5, vib: 0.03, timestamp: 1 }),
        );
        assert.deepEqual(parseTelemetry(msg), {
            machineId: "M1",
            temp: 55.5,
            vib: 0.03,
        });
    });

    it("принимает и обычную строку", () => {
        const res = parseTelemetry('{"machineId":"M2","temp":1,"vib":0}');
        assert.deepEqual(res, { machineId: "M2", temp: 1, vib: 0 });
    });

    it("числа в виде строк приводятся к числам", () => {
        const res = parseTelemetry('{"machineId":"M3","temp":"55.5","vib":"0.03"}');
        assert.deepEqual(res, { machineId: "M3", temp: 55.5, vib: 0.03 });
    });

    it("невалидный JSON -> null", () => {
        assert.equal(parseTelemetry("{не json"), null);
    });

    it("JSON null (ошибка при чтении полей) -> null", () => {
        assert.equal(parseTelemetry("null"), null);
    });

    it("JSON не объект -> null", () => {
        assert.equal(parseTelemetry("42"), null);
        assert.equal(parseTelemetry("[]"), null);
    });

    it("нет, пустой или нестроковый machineId -> null", () => {
        assert.equal(parseTelemetry('{"temp":1,"vib":1}'), null);
        assert.equal(parseTelemetry('{"machineId":"","temp":1,"vib":1}'), null);
        assert.equal(parseTelemetry('{"machineId":5,"temp":1,"vib":1}'), null);
    });

    it("temp или vib не числа -> null", () => {
        assert.equal(parseTelemetry('{"machineId":"M","temp":"abc","vib":1}'), null);
        assert.equal(parseTelemetry('{"machineId":"M","temp":5}'), null); // vib отсутствует
        assert.equal(parseTelemetry('{"machineId":"M","temp":{},"vib":1}'), null);
        assert.equal(parseTelemetry('{"machineId":"M","temp":1e999,"vib":1}'), null); // Infinity
    });
});

// ------------------------------------------------------------
describe("utils.toLimit", () => {
    it("значение по умолчанию (50)", () => {
        assert.equal(toLimit(undefined), 50);
    });

    it("свой fallback", () => {
        assert.equal(toLimit(undefined, 20), 20);
        assert.equal(toLimit("abc", 20), 20);
    });

    it("корректные значения", () => {
        assert.equal(toLimit("100"), 100);
        assert.equal(toLimit("7.9"), 7);
        assert.equal(toLimit("500"), 500);
    });

    it("верхняя граница 500", () => {
        assert.equal(toLimit("5000"), 500);
    });

    it("ноль -> fallback, отрицательные -> 1", () => {
        assert.equal(toLimit("0"), 50);
        assert.equal(toLimit("-3"), 1);
    });
});

// ------------------------------------------------------------
describe("utils.csvCell", () => {
    it("обычные значения без изменений", () => {
        assert.equal(csvCell("Line1-Machine1"), "Line1-Machine1");
        assert.equal(csvCell(12.5), "12.5");
    });

    it("разделитель ; -> значение в кавычках", () => {
        assert.equal(csvCell("a;b"), '"a;b"');
    });

    it("кавычки удваиваются", () => {
        assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    });

    it("перенос строки -> в кавычках", () => {
        assert.equal(csvCell("a\nb"), '"a\nb"');
        assert.equal(csvCell("a\rb"), '"a\rb"');
    });
});

// ------------------------------------------------------------
describe("config.js", () => {
    const KEYS = [
        "PORT", "DB_USER", "DB_HOST", "DB_NAME", "DB_PASSWORD", "DB_PORT",
        "MQTT_URL", "MQTT_TOPIC", "TEMP_LIMIT", "VIB_LIMIT", "RETENTION_DAYS",
    ];
    let saved;

    beforeEach(() => {
        saved = {};
        for (const k of KEYS) {
            saved[k] = process.env[k];
            delete process.env[k];
        }
    });

    afterEach(() => {
        for (const k of KEYS) {
            if (saved[k] === undefined) delete process.env[k];
            else process.env[k] = saved[k];
        }
    });

    it("значения по умолчанию", () => {
        assert.deepEqual(loadFresh("config.js"), {
            port: 3000,
            db: {
                user: undefined,
                host: "localhost",
                database: undefined,
                password: undefined,
                port: 5432,
            },
            mqtt: { url: "mqtt://localhost:1883", topic: "factory/+/+/telemetry" },
            limits: { temp: 85, vib: 0.08 },
            retention: { days: 7 },
        });
    });

    it("значения из переменных окружения", () => {
        Object.assign(process.env, {
            PORT: "4000",
            DB_USER: "u",
            DB_HOST: "db",
            DB_NAME: "n",
            DB_PASSWORD: "p",
            DB_PORT: "5433",
            MQTT_URL: "mqtt://broker:1883",
            MQTT_TOPIC: "t/#",
            TEMP_LIMIT: "90",
            VIB_LIMIT: "0.1",
            RETENTION_DAYS: "30",
        });
        assert.deepEqual(loadFresh("config.js"), {
            port: 4000,
            db: { user: "u", host: "db", database: "n", password: "p", port: 5433 },
            mqtt: { url: "mqtt://broker:1883", topic: "t/#" },
            limits: { temp: 90, vib: 0.1 },
            retention: { days: 30 },
        });
    });
});

// ------------------------------------------------------------
describe("db.js", () => {
    afterEach(() => mock.restoreAll());

    it("создаёт пул и проверяет подключение (успех)", async () => {
        const log = mock.method(console, "log", () => { });
        mock.method(console, "error", () => { });
        const fakes = createFakes();
        fakes.state.queryImpl = async () => ({ rows: [{}] });

        const pool = loadFresh("db.js", fakes);
        await tick();

        assert.ok(pool instanceof fakes.pg.Pool);
        assert.equal(fakes.state.queries[0].sql, "SELECT 1");
        assert.equal(typeof fakes.state.poolConfig.port, "number");
        assert.match(log.mock.calls[0].arguments[0], /Успешное подключение/);
    });

    it("логирует ошибку подключения к БД", async () => {
        mock.method(console, "log", () => { });
        const err = mock.method(console, "error", () => { });
        const fakes = createFakes();
        fakes.state.queryImpl = async () => {
            throw new Error("нет связи");
        };

        loadFresh("db.js", fakes);
        await tick();

        assert.match(err.mock.calls[0].arguments[0], /Ошибка подключения к БД/);
        assert.equal(err.mock.calls[0].arguments[1], "нет связи");
    });

    it("обработчик ошибок пула не роняет процесс", async () => {
        mock.method(console, "log", () => { });
        const err = mock.method(console, "error", () => { });
        const fakes = createFakes();

        loadFresh("db.js", fakes);
        await tick();
        fakes.state.poolHandlers.error(new Error("idle client"));

        const last = err.mock.calls.at(-1).arguments;
        assert.match(last[0], /Ошибка пула PostgreSQL/);
        assert.equal(last[1], "idle client");
    });
});