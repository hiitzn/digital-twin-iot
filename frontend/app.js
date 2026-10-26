// --- НАСТРОЙКИ ---
const API_URL = "http://localhost:3000";
const WS_URL = "ws://localhost:3000";
const MAX_DATA_POINTS = 20; // Сколько точек держать на графике одновременно

// --- ИНИЦИАЛИЗАЦИЯ ГРАФИКА (Chart.js) ---
const ctx = document.getElementById("telemetryChart").getContext("2d");
const chart = new Chart(ctx, {
  type: "line",
  data: {
    labels: [],
    datasets: [
      {
        label: "Температура (°C)",
        data: [],
        borderColor: "#ef4444",
        backgroundColor: "rgba(239, 68, 68, 0.1)",
        borderWidth: 2,
        tension: 0.4,
        fill: true,
        yAxisID: "y-temp",
      },
      {
        label: "Вибрация",
        data: [],
        borderColor: "#3b82f6",
        borderWidth: 2,
        tension: 0.4,
        yAxisID: "y-vib",
      },
    ],
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false, // Отключаем анимацию для мгновенного обновления
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { labels: { color: "#94a3b8" } },
    },
    scales: {
      x: {
        ticks: { color: "#94a3b8", maxTicksLimit: 6 },
        grid: { color: "#334155" },
      },
      "y-temp": {
        type: "linear",
        position: "left",
        ticks: { color: "#ef4444" },
        grid: { color: "#334155" },
        title: { display: true, text: "Температура", color: "#ef4444" },
      },
      "y-vib": {
        type: "linear",
        position: "right",
        ticks: { color: "#3b82f6" },
        grid: { drawOnChartArea: false }, // Чтобы сетки не накладывались
        title: { display: true, text: "Вибрация", color: "#3b82f6" },
      },
    },
  },
});

// --- ЗАГРУЗКА ИСТОРИИ (Запрос к PHP/Node серверу) ---
async function loadHistory() {
  try {
    const response = await fetch(`${API_URL}/api/history`);
    const data = await response.json();

    // Данные приходят от новых к старым, поэтому переворачиваем массив
    const history = data.reverse();

    history.forEach((item) => {
      addDataToChart(
        new Date(item.created_at).toLocaleTimeString("ru-RU"),
        item.temperature,
        item.vibration,
      );
    });
  } catch (error) {
    console.error("Ошибка загрузки истории:", error);
  }
}

// --- ПОДКЛЮЧЕНИЕ К WEBSOCKET ---
function connectWebSocket() {
  const ws = new WebSocket(WS_URL);
  const statusDot = document.querySelector(".dot");
  const statusText = document.getElementById("connection-status");

  ws.onopen = () => {
    console.log("🟢 WebSocket подключен");
    statusDot.classList.add("connected");
    statusText.innerHTML =
      '<span class="dot connected"></span> В сети (Real-time)';
  };

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);

    // Обновляем карточки с текущими значениями
    document.getElementById("current-temp").textContent = data.temp.toFixed(2);
    document.getElementById("current-vib").textContent = data.vib.toFixed(3);

    // Добавляем точку на график
    const timeLabel = new Date().toLocaleTimeString("ru-RU");
    addDataToChart(timeLabel, data.temp, data.vib);
  };

  ws.onclose = () => {
    console.log("🔴 WebSocket отключен");
    statusText.innerHTML = '<span class="dot"></span> Нет связи';
    // Пытаемся переподключиться через 3 секунды
    setTimeout(connectWebSocket, 3000);
  };
}

// --- ВСПОМОГАТЕЛЬНАЯ ФУНКЦИЯ ДЛЯ ГРАФИКА ---
function addDataToChart(label, temp, vib) {
  if (chart.data.labels.length > MAX_DATA_POINTS) {
    chart.data.labels.shift();
    chart.data.datasets[0].data.shift();
    chart.data.datasets[1].data.shift();
  }
  chart.data.labels.push(label);
  chart.data.datasets[0].data.push(temp);
  chart.data.datasets[1].data.push(vib);
  chart.update(); // Перерисовываем график
}

// --- СТАРТ ПРИЛОЖЕНИЯ ---
loadHistory(); // Сначала грузим историю
connectWebSocket(); // Потом подключаем реальное время
