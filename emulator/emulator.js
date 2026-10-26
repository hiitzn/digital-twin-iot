const mqtt = require("mqtt");

const MQTT_URL = process.env.MQTT_URL || "mqtt://localhost:1883";
const INTERVAL_MS = 2000;
// Вероятность начала перегрева за один тик (раз в 2 с). 0.003 = в среднем раз в ~11 минут на станок.
// Для демонстрации можно ускорить: ANOMALY_CHANCE=0.02 npm start
const ANOMALY_CHANCE = Number(process.env.ANOMALY_CHANCE) || 0.003;

// Несколько станков: у каждого свой топик и своё состояние
const machines = [
  { id: "Line1-Machine1", topic: "factory/line1/machine1/telemetry" },
  { id: "Line1-Machine2", topic: "factory/line1/machine2/telemetry" },
  { id: "Line2-Machine1", topic: "factory/line2/machine1/telemetry" },
].map((m) => ({ ...m, temp: 55, vib: 0.03, anomalyTicks: 0 }));

const rand = (min, max) => Math.random() * (max - min) + min;
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

// Случайное блуждание вместо равномерного random():
// значения меняются плавно, возвращаются к норме, иногда случается аномалия.
function step(m) {
  if (m.anomalyTicks > 0) {
    // Аномалия: температура и вибрация растут
    m.anomalyTicks--;
    m.temp += rand(2, 5);
    m.vib += rand(0.003, 0.012);
  } else {
    if (Math.random() < ANOMALY_CHANCE)
      m.anomalyTicks = Math.floor(rand(6, 12));
    // Возврат к норме (55 °C, 0.03) + небольшой шум
    m.temp += (55 - m.temp) * 0.1 + rand(-1.5, 1.5);
    m.vib += (0.03 - m.vib) * 0.2 + rand(-0.004, 0.004);
  }
  m.temp = clamp(m.temp, 20, 110);
  m.vib = clamp(m.vib, 0, 0.15);
}

const client = mqtt.connect(MQTT_URL);

client.on("connect", () => {
  console.log(
    `✅ Эмулятор подключен к MQTT (${MQTT_URL}), станков: ${machines.length}`,
  );

  setInterval(() => {
    for (const m of machines) {
      step(m);
      const payload = {
        machineId: m.id,
        temp: Number(m.temp.toFixed(2)),
        vib: Number(m.vib.toFixed(3)),
        timestamp: Date.now(),
      };
      client.publish(m.topic, JSON.stringify(payload));
      console.log(
        `📤 ${m.id}: T=${payload.temp}°C, V=${payload.vib}${m.anomalyTicks ? " ⚠️ аномалия" : ""}`,
      );
    }
  }, INTERVAL_MS);
});

client.on("error", (err) => console.error("❌ Ошибка:", err.message));
