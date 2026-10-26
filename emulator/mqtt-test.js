// mqtt-test.js
const mqtt = require("mqtt");

const TOTAL_MESSAGES = 1000;
const payload = JSON.stringify({ temp: 75.5, vib: 0.04 });
const client = mqtt.connect("mqtt://localhost:1883");

client.on("connect", () => {
  console.log(`⏳ Отправка ${TOTAL_MESSAGES} сообщений через MQTT...`);

  let completed = 0;
  const startTime = performance.now(); // Засекаем время

  for (let i = 0; i < TOTAL_MESSAGES; i++) {
    // Отправляем в тестовый топик (не в тот, что слушает бэкенд)
    client.publish("test/topic", payload, { qos: 0 }, () => {
      completed++;

      if (completed === TOTAL_MESSAGES) {
        const endTime = performance.now();
        const totalTime = (endTime - startTime).toFixed(2);

        console.log(`\n✅ MQTT ТЕСТ ЗАВЕРШЕН!`);
        console.log(`⏱️ Общее время: ${totalTime} мс`);
        console.log(
          `⚡ Среднее время на 1 сообщение: ${(totalTime / TOTAL_MESSAGES).toFixed(2)} мс`,
        );

        client.end(); // Отключаемся
      }
    });
  }
});
