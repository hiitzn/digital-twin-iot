// Юнит-тесты чистых функций. Ничего запускать не нужно.
// Запуск: npm run test:unit
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { parseTelemetry, toLimit, csvCell } = require("../utils");

const buf = (obj) => Buffer.from(JSON.stringify(obj));

describe("parseTelemetry", () => {
    test("корректное сообщение разбирается", () => {
        const result = parseTelemetry(buf({ machineId: "M1", temp: 75.5, vib: 0.04 }));
        assert.deepEqual(result, { machineId: "M1", temp: 75.5, vib: 0.04 });
    });

    test("числа в виде строк приводятся к числам", () => {
        const result = parseTelemetry(buf({ machineId: "M1", temp: "70", vib: "0.05" }));
        assert.deepEqual(result, { machineId: "M1", temp: 70, vib: 0.05 });
    });

    test("лишние поля (timestamp) игнорируются", () => {
        const result = parseTelemetry(
            buf({ machineId: "M1", temp: 50, vib: 0.02, timestamp: 1700000000000 }),
        );
        assert.deepEqual(result, { machineId: "M1", temp: 50, vib: 0.02 });
    });

    test("невалидный JSON -> null", () => {
        assert.equal(parseTelemetry(Buffer.from("{oops")), null);
    });

    test("нет machineId -> null", () => {
        assert.equal(parseTelemetry(buf({ temp: 50, vib: 0.02 })), null);
    });

    test("пустой machineId -> null", () => {
        assert.equal(parseTelemetry(buf({ machineId: "", temp: 50, vib: 0.02 })), null);
    });

    test("machineId не строка -> null", () => {
        assert.equal(parseTelemetry(buf({ machineId: 123, temp: 50, vib: 0.02 })), null);
    });

    test("temp не число -> null", () => {
        assert.equal(parseTelemetry(buf({ machineId: "M1", temp: "abc", vib: 0.02 })), null);
    });

    test("нет vib -> null", () => {
        assert.equal(parseTelemetry(buf({ machineId: "M1", temp: 50 })), null);
    });
});

describe("toLimit", () => {
    test("значение по умолчанию 50", () => {
        assert.equal(toLimit(undefined), 50);
    });

    test("свой fallback", () => {
        assert.equal(toLimit(undefined, 20), 20);
    });

    test("обычное значение проходит как есть", () => {
        assert.equal(toLimit("20"), 20);
    });

    test("верхняя граница 500", () => {
        assert.equal(toLimit("9999"), 500);
    });

    test("отрицательное значение -> 1", () => {
        assert.equal(toLimit("-5"), 1);
    });

    test("не число -> fallback", () => {
        assert.equal(toLimit("abc"), 50);
    });
});

describe("csvCell", () => {
    test("обычный текст без изменений", () => {
        assert.equal(csvCell("Line1-Machine1"), "Line1-Machine1");
    });

    test("число приводится к строке", () => {
        assert.equal(csvCell(5), "5");
    });

    test("разделитель ';' экранируется кавычками", () => {
        assert.equal(csvCell("a;b"), '"a;b"');
    });

    test("кавычки удваиваются", () => {
        assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    });

    test("перенос строки экранируется", () => {
        assert.equal(csvCell("a\nb"), '"a\nb"');
    });
});