// ==========================================
// НАСТРОЙКИ
// ==========================================
const API_URL = "http://localhost:3000";
const WS_URL = "ws://localhost:3000";
const MAX_DATA_POINTS = 20;
const HISTORY_LIMIT = MAX_DATA_POINTS;
const STATS_REFRESH_MS = 10000; // как часто обновлять статистику

const ALERT_NAMES = { temperature: "Перегрев", vibration: "Вибрация" };
const PERIOD_NAMES = { hour: "за час", day: "за сутки", week: "за неделю" };

// Пороги подтягиваются с бэкенда (/api/config); это значения на случай, если он недоступен
let limits = { temp: 85, vib: 0.08 };
let currentMachine = null;
let currentPeriod = "hour";
let lastAlertKey = "";
let selectToken = 0; // номер последнего выбора станка (защита от гонки запросов)
let statsToken = 0; // то же для запросов статистики
let loadingMachine = false; // true, пока грузится история выбранного станка

// ==========================================
// DOM
// ==========================================
const el = {
    select: document.getElementById("machine-select"),
    periodSelect: document.getElementById("period-select"),
    exportBtn: document.getElementById("export-btn"),
    machineId: document.getElementById("machine-id"),
    temp: document.getElementById("current-temp"),
    vib: document.getElementById("current-vib"),
    tempLimit: document.getElementById("temp-limit"),
    vibLimit: document.getElementById("vib-limit"),
    tempCard: document.querySelector(".temp-card"),
    vibCard: document.querySelector(".vib-card"),
    alerts: document.getElementById("alerts-list"),
    status: document.getElementById("connection-status"),
    statsPeriodLabel: document.getElementById("stats-period-label"),
    statsCount: document.getElementById("stat-count"),
    stats: {
        tempAvg: document.getElementById("stat-temp-avg"),
        tempMin: document.getElementById("stat-temp-min"),
        tempMax: document.getElementById("stat-temp-max"),
        vibAvg: document.getElementById("stat-vib-avg"),
        vibMin: document.getElementById("stat-vib-min"),
        vibMax: document.getElementById("stat-vib-max"),
    },
};

const model = createMachineModel(document.getElementById("three-container"));

// ==========================================
// API
// ==========================================
async function api(path) {
    const response = await fetch(`${API_URL}${path}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

// ==========================================
// ГРАФИК
// ==========================================
const chart = new Chart(
    document.getElementById("telemetryChart").getContext("2d"),
    {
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
    },
);

function addDataToChart(label, temp, vib) {
    if (chart.data.labels.length >= MAX_DATA_POINTS) {
        chart.data.labels.shift();
        chart.data.datasets.forEach((d) => d.data.shift());
    }
    chart.data.labels.push(label);
    chart.data.datasets[0].data.push(temp);
    chart.data.datasets[1].data.push(vib);
    chart.update();
}

function clearChart() {
    chart.data.labels = [];
    chart.data.datasets.forEach((d) => (d.data = []));
    chart.update();
}

const formatTime = (value) => new Date(value).toLocaleTimeString("ru-RU");

// ==========================================
// ОТОБРАЖЕНИЕ ТЕКУЩИХ ЗНАЧЕНИЙ
// ==========================================
function showLimits() {
    el.tempLimit.textContent = limits.temp;
    el.vibLimit.textContent = limits.vib.toFixed(3);
}

function renderReading(temp, vib) {
    el.temp.textContent = temp.toFixed(2);
    el.vib.textContent = vib.toFixed(3);

    const tempDanger = temp > limits.temp;
    const vibDanger = vib > limits.vib;
    el.tempCard.classList.toggle("danger", tempDanger);
    el.vibCard.classList.toggle("danger", vibDanger);
    model.update(temp, vib, tempDanger || vibDanger);
}

// ==========================================
// СТАТИСТИКА
// ==========================================
const fmt = (value, digits) =>
    value === null || value === undefined ? "--" : Number(value).toFixed(digits);

function renderStats(stats) {
    el.statsPeriodLabel.textContent = PERIOD_NAMES[currentPeriod];
    el.statsCount.textContent = stats ? stats.count : "--";

    el.stats.tempAvg.textContent = fmt(stats?.temperature.avg, 2);
    el.stats.tempMin.textContent = fmt(stats?.temperature.min, 2);
    el.stats.tempMax.textContent = fmt(stats?.temperature.max, 2);
    el.stats.vibAvg.textContent = fmt(stats?.vibration.avg, 3);
    el.stats.vibMin.textContent = fmt(stats?.vibration.min, 3);
    el.stats.vibMax.textContent = fmt(stats?.vibration.max, 3);
}

async function loadStats() {
    if (!currentMachine) return;
    const token = ++statsToken;
    try {
        const stats = await api(
            `/api/telemetry/stats?machine_id=${encodeURIComponent(currentMachine)}&period=${currentPeriod}`,
        );
        if (token !== statsToken) return; // уже выбрали другой станок или период
        renderStats(stats);
    } catch (error) {
        console.error("Ошибка загрузки статистики:", error);
    }
}

// ==========================================
// ЖУРНАЛ АВАРИЙ
// ==========================================
async function loadAlerts() {
    if (!currentMachine) return;
    try {
        const rows = await api(
            `/api/alerts?machine_id=${encodeURIComponent(currentMachine)}&limit=10`,
        );
        el.alerts.replaceChildren();

        if (rows.length === 0) {
            const li = document.createElement("li");
            li.className = "empty";
            li.textContent = "Аварий нет";
            el.alerts.append(li);
            return;
        }

        for (const row of rows) {
            const li = document.createElement("li");
            const type = document.createElement("span");
            type.className = "alert-type";
            type.textContent = ALERT_NAMES[row.type] || row.type;

            const detail = document.createElement("span");
            detail.textContent = `${Number(row.value).toFixed(3)} > ${Number(row.threshold)}`;

            const time = document.createElement("span");
            time.className = "alert-time";
            time.textContent = new Date(row.created_at).toLocaleString("ru-RU");

            li.append(type, detail, time);
            el.alerts.append(li);
        }
    } catch (error) {
        console.error("Ошибка загрузки аварий:", error);
    }
}

// ==========================================
// ВЫБОР СТАНКА
// ==========================================
function addMachineOption(id) {
    if ([...el.select.options].some((o) => o.value === id)) return;
    const option = document.createElement("option");
    option.value = id;
    option.textContent = id;
    el.select.append(option);
}

async function selectMachine(id) {
    const token = ++selectToken;
    loadingMachine = true;
    currentMachine = id;
    lastAlertKey = "";
    el.select.value = id;
    el.machineId.textContent = id;
    el.exportBtn.disabled = false;
    clearChart();
    loadStats(); // статистика грузится параллельно с историей

    try {
        const history = await api(
            `/api/history?machine_id=${encodeURIComponent(id)}&limit=${HISTORY_LIMIT}`,
        );
        if (token !== selectToken) return; // за это время выбрали другой станок

        // Данные приходят от новых к старым
        history.reverse().forEach((item) => {
            addDataToChart(
                formatTime(item.created_at),
                Number(item.temperature),
                Number(item.vibration),
            );
        });
        const last = history[history.length - 1];
        if (last) renderReading(Number(last.temperature), Number(last.vibration));
    } catch (error) {
        console.error("Ошибка загрузки истории:", error);
    } finally {
        if (token === selectToken) loadingMachine = false;
    }
    if (token === selectToken) loadAlerts();
}

el.select.addEventListener("change", () => selectMachine(el.select.value));

// Смена периода статистики
el.periodSelect.addEventListener("change", () => {
    currentPeriod = el.periodSelect.value;
    el.statsPeriodLabel.textContent = PERIOD_NAMES[currentPeriod];
    loadStats();
});

// Экспорт CSV: браузер сам скачает файл по заголовку Content-Disposition
el.exportBtn.addEventListener("click", () => {
    if (!currentMachine) return;
    window.location.href = `${API_URL}/api/telemetry/export?machine_id=${encodeURIComponent(currentMachine)}`;
});

// ==========================================
// WEBSOCKET
// ==========================================
function connectWebSocket() {
    const ws = new WebSocket(WS_URL);

    ws.onopen = () => {
        el.status.innerHTML =
            '<span class="dot connected"></span> В сети (Real-time)';
    };

    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        addMachineOption(data.machineId);
        if (!currentMachine) selectMachine(data.machineId); // первый станок выбирается сам

        if (data.machineId !== currentMachine) return; // показываем только выбранный станок
        if (loadingMachine) return; // пока грузится история, живые точки не добавляем

        renderReading(data.temp, data.vib);
        addDataToChart(
            formatTime(data.created_at || Date.now()),
            data.temp,
            data.vib,
        );

        // Обновляем журнал, только когда набор активных аварий изменился
        const alertKey = (data.alerts || []).join(",");
        if (alertKey !== lastAlertKey) {
            lastAlertKey = alertKey;
            loadAlerts();
        }
    };

    ws.onclose = () => {
        el.status.innerHTML = '<span class="dot"></span> Нет связи';
        setTimeout(connectWebSocket, 3000);
    };
}

// ==========================================
// СТАРТ
// ==========================================
async function init() {
    el.exportBtn.disabled = true; // пока станок не выбран
    el.periodSelect.value = currentPeriod;

    try {
        limits = (await api("/api/config")).limits;
    } catch (error) {
        console.warn("Пороги не получены, используются значения по умолчанию");
    }
    showLimits();

    try {
        const machines = await api("/api/machines");
        machines.forEach(addMachineOption);
        if (machines.length) await selectMachine(machines[0]);
    } catch (error) {
        console.error("Ошибка загрузки списка станков:", error);
    }

    setInterval(loadStats, STATS_REFRESH_MS); // статистика обновляется сама
    connectWebSocket();
}

init();