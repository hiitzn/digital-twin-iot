"use strict";
const Module = require("node:module");
const net = require("node:net");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const ROOT = path.resolve(__dirname, "..");

// Подделки для pg и mqtt: ни БД, ни брокер для тестов не нужны
function createFakes() {
    const state = {
        queries: [],
        queryImpl: async () => ({ rows: [], rowCount: 0 }),
        poolConfig: null,
        poolHandlers: {},
        mqttClient: null,
        mqttUrl: null,
        subscribeError: null,
        subscribedTopic: null,
    };

    class FakePool {
        constructor(cfg) {
            state.poolConfig = cfg;
        }
        on(event, handler) {
            state.poolHandlers[event] = handler;
        }
        query(sql, params) {
            state.queries.push({ sql, params });
            return state.queryImpl(sql, params);
        }
    }

    const mqtt = {
        connect(url) {
            const client = new EventEmitter();
            client.subscribe = (topic, cb) => {
                state.subscribedTopic = topic;
                cb(state.subscribeError);
            };
            state.mqttUrl = url;
            state.mqttClient = client;
            return client;
        },
    };

    return { state, pg: { Pool: FakePool }, mqtt };
}

// Загружает модуль бэкенда "с нуля", подменяя pg / mqtt / dotenv
function loadFresh(file, fakes = {}) {
    for (const key of Object.keys(require.cache)) {
        const isBackend = key.startsWith(ROOT + path.sep);
        const isLib = key.includes(`${path.sep}node_modules${path.sep}`);
        const isTest = key.startsWith(__dirname);
        if (isBackend && !isLib && !isTest) delete require.cache[key];
    }

    const original = Module._load;
    Module._load = function (request, ...rest) {
        if (request === "dotenv") return { config() { } }; // .env не должен влиять на тесты
        if (request === "pg" && fakes.pg) return fakes.pg;
        if (request === "mqtt" && fakes.mqtt) return fakes.mqtt;
        return original.call(this, request, ...rest);
    };
    try {
        return require(path.join(ROOT, file));
    } finally {
        Module._load = original;
    }
}

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.on("error", reject);
        srv.listen(0, () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
    });
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

module.exports = { createFakes, loadFresh, freePort, tick };