const mqtt = require("mqtt");
// Подключаемся к локальному MQTT-брокеру
const client = mqtt.connect("mqtt://localhost:1883");

client.on("connect", () => {
  console.log("✅ Эмулятор подключен к MQTT!");

  // Отправляем данные каждые 2 секунды
  setInterval(() => {
    const temp = (Math.random() * 80 + 20).toFixed(2); // Температура от 20 до 100
    const vib = (Math.random() * 0.1).toFixed(3); // Вибрация от 0 до 0.1

    const payload = JSON.stringify({
      machineId: "Line1-Machine1",
      temp: parseFloat(temp),
      vib: parseFloat(vib),
      timestamp: Date.now(),
    });

    // Публикуем данные в нужный топик
    client.publish("factory/line1/machine1/telemetry", payload);
    console.log(`📤 Отправлено: Температура=${temp}°C, Вибрация=${vib}`);
  }, 2000);
});

client.on("error", (err) => {
  console.error("❌ Ошибка:", err);
});
