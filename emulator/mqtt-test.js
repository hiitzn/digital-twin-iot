// mqtt-test.js
// Сравнимо с http-test.js: QoS 1 по одному (ждём подтверждение PUBACK) = аналог "запрос -> ответ".
// QoS 0 добавлен отдельно как режим "отправил и забыл" (без подтверждения).
// Запуск: node mqtt-test.js   (MQTT-брокер должен быть запущен)
const mqtt = require("mqtt");

const TOTAL_MESSAGES = 1000;
const RUNS = 5;
const WARMUP = 50;
const TOPIC = "test/topic"; // не тот топик, что слушает бэкенд

const payload = JSON.stringify({ temp: 75.5, vib: 0.04 });

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// Размер PUBLISH-пакета: фиксированный заголовок (2) + длина топика (2) + топик
// + идентификатор пакета (2, только для QoS 1) + нагрузка (без MQTT 5 properties)
function packetBytes(qos) {
  return (
    2 +
    2 +
    Buffer.byteLength(TOPIC) +
    (qos > 0 ? 2 : 0) +
    Buffer.byteLength(payload)
  );
}

async function runBatch(client, count, qos) {
  const start = performance.now();
  for (let i = 0; i < count; i++) {
    // Для QoS 1 промис завершается после получения PUBACK от брокера,
    // для QoS 0 - сразу после записи в сокет
    await client.publishAsync(TOPIC, payload, { qos });
  }
  return performance.now() - start;
}

async function measure(client, qos) {
  await runBatch(client, WARMUP, qos); // прогрев

  const times = [];
  for (let r = 1; r <= RUNS; r++) {
    const ms = await runBatch(client, TOTAL_MESSAGES, qos);
    times.push(ms);
    console.log(
      `  прогон ${r}: ${ms.toFixed(2)} мс (${(ms / TOTAL_MESSAGES).toFixed(3)} мс/сообщ.)`,
    );
  }

  const med = median(times);
  console.log(
    `⏱️ Медиана за ${TOTAL_MESSAGES} сообщений: ${med.toFixed(2)} мс`,
  );
  console.log(
    `⚡ Среднее на 1 сообщение (медиана): ${(med / TOTAL_MESSAGES).toFixed(3)} мс`,
  );
  console.log(
    `📦 Размер пакета: ~${packetBytes(qos)} байт, из них полезная нагрузка ${Buffer.byteLength(payload)} байт\n`,
  );
}

async function main() {
  const client = await mqtt.connectAsync("mqtt://localhost:1883");
  console.log(
    `⏳ MQTT: прогрев (${WARMUP}), затем ${RUNS} прогонов по ${TOTAL_MESSAGES} сообщений\n`,
  );

  console.log("--- QoS 1 (с подтверждением, сравнимо с HTTP) ---");
  await measure(client, 1);

  console.log("--- QoS 0 (без подтверждения, 'отправил и забыл') ---");
  await measure(client, 0);

  console.log("✅ MQTT ТЕСТ ЗАВЕРШЁН");
  await client.endAsync();
}

main().catch((err) => {
  console.error("❌ Ошибка:", err.message);
  process.exit(1);
});
