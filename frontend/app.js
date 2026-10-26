// --- НАСТРОЙКИ ---
const API_URL = "http://localhost:3000";
const WS_URL = "ws://localhost:3000";
const MAX_DATA_POINTS = 20; // Сколько точек держать на графике одновременно
// --- НАСТРОЙКА 3D (Three.js) ---
const container = document.getElementById("3d-container");
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  75,
  container.clientWidth / container.clientHeight,
  0.1,
  1000,
);
const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
container.appendChild(renderer.domElement);

// Создаем куб (деталь станка)
const geometry = new THREE.BoxGeometry(1.5, 1.5, 1.5);
const material = new THREE.MeshStandardMaterial({
  color: 0x22c55e,
  wireframe: false,
}); // Зеленый по умолчанию
const cube = new THREE.Mesh(geometry, material);
scene.add(cube);

// Освещение
const light = new THREE.DirectionalLight(0xffffff, 1);
light.position.set(5, 5, 5);
scene.add(light);
scene.add(new THREE.AmbientLight(0x404040));

camera.position.z = 3;

// Функция анимации (вращение)
function animate3D() {
  requestAnimationFrame(animate3D);
  cube.rotation.x += 0.01;
  cube.rotation.y += 0.01;
  renderer.render(scene, camera);
}
animate3D();

// Обновление цвета 3D-модели в зависимости от данных
function update3DModel(isDanger) {
  if (isDanger) {
    cube.material.color.setHex(0xef4444); // Красный
  } else {
    cube.material.color.setHex(0x22c55e); // Зеленый
  }
}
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

    // Находим карточки в DOM
    const tempCard = document.querySelector(".temp-card");
    const vibCard = document.querySelector(".vib-card");

    // ПРОВЕРКА НА АВАРИЮ (классы + 3D)
    if (data.temp > 85 || data.vib > 0.08) {
      tempCard.classList.add("danger");
      vibCard.classList.add("danger");
      update3DModel(true); // Делаем куб красным
    } else {
      tempCard.classList.remove("danger");
      vibCard.classList.remove("danger");
      update3DModel(false); // Делаем куб зеленым
    }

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
