// Чистые функции без побочных эффектов: их можно тестировать отдельно от сервера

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

// Ограничение LIMIT в запросах: от 1 до 500
const toLimit = (value, fallback = 50) =>
    Math.min(Math.max(parseInt(value, 10) || fallback, 1), 500);

// Ячейка CSV: кавычки, разделитель и переносы строк требуют экранирования
const csvCell = (value) => {
    const text = String(value);
    return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

module.exports = { parseTelemetry, toLimit, csvCell };