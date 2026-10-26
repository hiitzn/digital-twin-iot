// http-test.js
// Измеряет полный цикл "запрос -> ответ" по HTTP (аналог MQTT QoS 1: ждём подтверждение).
// Запуск: node http-test.js   (бэкенд должен быть запущен)
const http = require("http");

const TOTAL_MESSAGES = 1000; // сообщений за один прогон
const RUNS = 5; // количество прогонов
const WARMUP = 50; // прогрев (не учитывается)

const payload = JSON.stringify({ temp: 75.5, vib: 0.04 });

// Одно постоянное соединение (keep-alive), как у MQTT
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });

const options = {
  hostname: "localhost",
  port: 3000,
  path: "/api/test-http",
  method: "POST",
  agent,
  headers: {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  },
};

function sendOne() {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      res.resume(); // читаем тело ответа до конца
      res.on("end", resolve);
    });
    req.on("error", reject);
    req.end(payload);
  });
}

async function runBatch(count) {
  const start = performance.now();
  for (let i = 0; i < count; i++) await sendOne();
  return performance.now() - start;
}

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// Примерный размер одного запроса на проводе: стартовая строка + заголовки + тело
function requestBytes() {
  const head =
    `POST ${options.path} HTTP/1.1\r\n` +
    `Host: ${options.hostname}:${options.port}\r\n` +
    `Content-Type: application/json\r\n` +
    `Content-Length: ${Buffer.byteLength(payload)}\r\n` +
    `Connection: keep-alive\r\n\r\n`;
  return Buffer.byteLength(head) + Buffer.byteLength(payload);
}

async function main() {
  console.log(
    `⏳ HTTP: прогрев (${WARMUP}), затем ${RUNS} прогонов по ${TOTAL_MESSAGES} сообщений...`,
  );
  await runBatch(WARMUP);

  const times = [];
  for (let r = 1; r <= RUNS; r++) {
    const ms = await runBatch(TOTAL_MESSAGES);
    times.push(ms);
    console.log(
      `  прогон ${r}: ${ms.toFixed(2)} мс (${(ms / TOTAL_MESSAGES).toFixed(3)} мс/сообщ.)`,
    );
  }

  const med = median(times);
  console.log(
    `\n✅ HTTP ТЕСТ ЗАВЕРШЁН (keep-alive, ожидание ответа на каждый запрос)`,
  );
  console.log(
    `⏱️ Медиана за ${TOTAL_MESSAGES} сообщений: ${med.toFixed(2)} мс`,
  );
  console.log(
    `⚡ Среднее на 1 сообщение (медиана): ${(med / TOTAL_MESSAGES).toFixed(3)} мс`,
  );
  console.log(
    `📦 Размер запроса: ~${requestBytes()} байт, из них полезная нагрузка ${Buffer.byteLength(payload)} байт`,
  );

  agent.destroy();
}

main().catch((err) => {
  console.error("❌ Ошибка:", err.message);
  agent.destroy();
  process.exit(1);
});
