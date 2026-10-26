// --- НАСТРОЙКИ ---
const API_URL = "http://localhost:3000";
const WS_URL = "ws://localhost:3000";
const MAX_DATA_POINTS = 20;

// Пороги по умолчанию (потом обновятся с сервера)
let TEMP_LIMIT = 85;
let VIB_LIMIT = 0.08;

// Заполняем пороги в интерфейсе
document.getElementById("temp-limit").textContent = TEMP_LIMIT;
document.getElementById("vib-limit").textContent = VIB_LIMIT.toFixed(3);

// ==========================================
// 1. 3D-МОДЕЛЬ
// ==========================================
const model = createMachineModel(document.getElementById("three-container"));

// ==========================================
// 2. ИНИЦИАЛИЗАЦИЯ ГРАФИКА (Chart.js)
// ==========================================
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
    animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: { legend: { labels: { color: "#94a3b8" } } },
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
        grid: { drawOnChartArea: false },
        title: { display: true, text: "Вибрация", color: "#3b82f6" },
      },
    },
  },
});

function addDataToChart(label, temp, vib) {
  if (chart.data.labels.length >= MAX_DATA_POINTS) {
    chart.data.labels.shift();
    chart.data.datasets[0].data.shift();
    chart.data.datasets[1].data.shift();
  }
  chart.data.labels.push(label);
  chart.data.datasets[0].data.push(temp);
  chart.data.datasets[1].data.push(vib);
  chart.update();
}

// ==========================================
// 3. ЗАГРУЗКА НАЧАЛЬНЫХ ДАННЫХ (Станки и Пороги)
// ==========================================
async function loadInitialData() {
  try {
    // 1. Получаем пороги аварий с сервера
    const configRes = await fetch(`${API_URL}/api/config`);
    const config = await configRes.json();
    TEMP_LIMIT = config.limits.temp;
    VIB_LIMIT = config.limits.vib;
    document.getElementById("temp-limit").textContent = TEMP_LIMIT;
    document.getElementById("vib-limit").textContent = VIB_LIMIT.toFixed(3);

    // 2. Получаем список станков
    const machinesRes = await fetch(`${API_URL}/api/machines`);
    const machines = await machinesRes.json();
    const select = document.getElementById("machine-select");

    machines.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      select.appendChild(opt);
    });

    if (machines.length > 0) {
      document.getElementById("machine-id").textContent = machines[0];
      select.value = machines[0];
    }

    // 3. Загружаем историю для первого станка
    loadHistory();
  } catch (error) {
    console.error("Ошибка загрузки начальных данных:", error);
  }
}

async function loadHistory() {
  const selectedMachine = document.getElementById("machine-select").value;
  if (!selectedMachine) return;

  try {
    // Очищаем график перед загрузкой новой истории
    chart.data.labels = [];
    chart.data.datasets[0].data = [];
    chart.data.datasets[1].data = [];

    const response = await fetch(
      `${API_URL}/api/history?machine_id=${selectedMachine}`,
    );
    const data = await response.json();

    data.reverse().forEach((item) => {
      addDataToChart(
        new Date(item.created_at).toLocaleTimeString("ru-RU"),
        Number(item.temperature),
        Number(item.vibration),
      );
    });
  } catch (error) {
    console.error("Ошибка загрузки истории:", error);
  }
}

// Обработчик смены станка в выпадающем списке
document.getElementById("machine-select").addEventListener("change", (e) => {
  document.getElementById("machine-id").textContent = e.target.value;
  loadHistory();
});

// ==========================================
// 4. ПОДКЛЮЧЕНИЕ К WEBSOCKET
// ==========================================
function connectWebSocket() {
  const ws = new WebSocket(WS_URL);
  const statusText = document.getElementById("connection-status");
  const tempCard = document.querySelector(".temp-card");
  const vibCard = document.querySelector(".vib-card");

  ws.onopen = () => {
    statusText.innerHTML =
      '<span class="dot connected"></span> В сети (Real-time)';
  };

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);

    // Игнорируем данные от других станков, если выбран конкретный
    const selectedMachine = document.getElementById("machine-select").value;
    if (selectedMachine && data.machineId !== selectedMachine) return;

    document.getElementById("current-temp").textContent = data.temp.toFixed(2);
    document.getElementById("current-vib").textContent = data.vib.toFixed(3);

    const tempDanger = data.temp > TEMP_LIMIT;
    const vibDanger = data.vib > VIB_LIMIT;
    tempCard.classList.toggle("danger", tempDanger);
    vibCard.classList.toggle("danger", vibDanger);

    // Обновляем 3D
    model.update(data.temp, data.vib, tempDanger || vibDanger);

    // Добавляем на график
    addDataToChart(new Date().toLocaleTimeString("ru-RU"), data.temp, data.vib);
  };

  ws.onclose = () => {
    statusText.innerHTML = '<span class="dot"></span> Нет связи';
    setTimeout(connectWebSocket, 3000); // переподключение
  };
}

// ==========================================
// 5. СТАРТ
// ==========================================
loadInitialData();
connectWebSocket();
