// http-test.js
const http = require("http");

const TOTAL_MESSAGES = 1000;
const payload = JSON.stringify({ temp: 75.5, vib: 0.04 });

const options = {
  hostname: "localhost",
  port: 3000,
  path: "/api/test-http",
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  },
};

let completed = 0;
const startTime = performance.now(); // Засекаем время

console.log(`⏳ Отправка ${TOTAL_MESSAGES} сообщений через HTTP...`);

function sendRequest() {
  if (completed >= TOTAL_MESSAGES) {
    const endTime = performance.now();
    const totalTime = (endTime - startTime).toFixed(2);
    console.log(`\n✅ HTTP ТЕСТ ЗАВЕРШЕН!`);
    console.log(`⏱️ Общее время: ${totalTime} мс`);
    console.log(
      `⚡ Среднее время на 1 сообщение: ${(totalTime / TOTAL_MESSAGES).toFixed(2)} мс`,
    );
    return;
  }

  const req = http.request(options, (res) => {
    res.on("data", () => {}); // Ждем ответ
    res.on("end", () => {
      completed++;
      // Отправляем следующее
      sendRequest();
    });
  });

  req.on("error", (e) => console.error(`Ошибка: ${e.message}`));
  req.write(payload);
  req.end();
}

// Запускаем
sendRequest();
