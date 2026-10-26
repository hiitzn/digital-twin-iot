// ==========================================
// 3D-модель станка из примитивов (Three.js r128)
// Модель ОТРАЖАЕТ состояние реального станка:
//  - температура -> цвет корпуса двигателя (зелёный -> красный) и скорость вала
//  - вибрация    -> реальное дрожание всей модели
//  - авария      -> сигнальная лампа на стойке
// ==========================================
function createMachineModel(container) {
  // Запасной вариант, если WebGL недоступен (старый браузер, отключено аппаратное ускорение)
  const probe = document.createElement("canvas");
  if (!(probe.getContext("webgl") || probe.getContext("experimental-webgl"))) {
    container.textContent =
      "3D-модель недоступна: браузер не поддерживает WebGL";
    return { update() {} };
  }

  const TEMP_MIN = 20;
  const TEMP_MAX = 100;
  const VIB_SHAKE = 2; // множитель амплитуды дрожания

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(4.5, 3.2, 6);

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.domElement.style.display = "block"; // убирает зазор под canvas
  container.appendChild(renderer.domElement);

  // Управление мышью: вращение, зум, перемещение
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.set(0.5, 1.1, 0);
  controls.enableDamping = true;
  controls.minDistance = 3;
  controls.maxDistance = 12;
  controls.maxPolarAngle = Math.PI / 2.05; // не уходить под пол
  controls.update();

  // Освещение и пол
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(5, 8, 5);
  scene.add(sun);
  scene.add(new THREE.GridHelper(12, 12, 0x475569, 0x334155));

  // ---------- Сборка станка ----------
  const machine = new THREE.Group();
  scene.add(machine);

  const material = (color) =>
    new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.5 });

  function addMesh(geometry, mat, x, y, z, parent = machine) {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  // Основание и стойка
  addMesh(
    new THREE.BoxGeometry(4.4, 0.4, 2.4),
    material(0x475569),
    0.4,
    0.2,
    0,
  );
  addMesh(new THREE.BoxGeometry(0.8, 2, 0.8), material(0x64748b), -1.4, 1.4, 0);

  // Корпус двигателя (цвет меняется по температуре)
  const motorMat = material(0x22c55e);
  const motor = addMesh(
    new THREE.CylinderGeometry(0.7, 0.7, 1.6, 32),
    motorMat,
    0.3,
    1.2,
    0,
  );
  motor.rotation.z = Math.PI / 2; // ось цилиндра вдоль X

  // Ребра охлаждения на корпусе
  for (let i = -2; i <= 2; i++) {
    const fin = addMesh(
      new THREE.CylinderGeometry(0.75, 0.75, 0.05, 32),
      material(0x334155),
      0.3 + i * 0.3,
      1.2,
      0,
    );
    fin.rotation.z = Math.PI / 2;
  }

  // Вращающийся узел: вал + диск + спицы
  const spindle = new THREE.Group();
  spindle.position.set(1.1, 1.2, 0);
  machine.add(spindle);

  const shaft = addMesh(
    new THREE.CylinderGeometry(0.12, 0.12, 1.0, 16),
    material(0xcbd5e1),
    0.5,
    0,
    0,
    spindle,
  );
  shaft.rotation.z = Math.PI / 2;

  const disc = addMesh(
    new THREE.CylinderGeometry(0.7, 0.7, 0.08, 32),
    material(0x94a3b8),
    1.0,
    0,
    0,
    spindle,
  );
  disc.rotation.z = Math.PI / 2;

  // Спицы нужны, чтобы вращение было заметно глазу
  addMesh(
    new THREE.BoxGeometry(0.06, 1.3, 0.14),
    material(0x0f172a),
    1.05,
    0,
    0,
    spindle,
  );
  addMesh(
    new THREE.BoxGeometry(0.06, 0.14, 1.3),
    material(0x0f172a),
    1.05,
    0,
    0,
    spindle,
  );

  // Сигнальная лампа на стойке
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x22c55e,
    emissiveIntensity: 0.8,
  });
  addMesh(new THREE.SphereGeometry(0.18, 16, 16), lampMat, -1.4, 2.6, 0);

  // ---------- Состояние и анимация ----------
  const target = { t: 0, vib: 0 }; // куда стремимся (из данных)
  const current = { t: 0, vib: 0 }; // что показываем (сглаженно)
  const clamp01 = (v) => Math.min(Math.max(v, 0), 1);

  function animate() {
    requestAnimationFrame(animate);

    // Плавный переход к новым значениям
    current.t += (target.t - current.t) * 0.05;
    current.vib += (target.vib - current.vib) * 0.2;

    // Температура: зелёный (hue 0.33) -> красный (hue 0)
    const hue = 0.33 * (1 - current.t);
    motorMat.color.setHSL(hue, 0.75, 0.45);
    motorMat.emissive.setHSL(hue, 0.9, 0.12 * current.t);

    // Чем горячее, тем быстрее вращается вал
    spindle.rotation.x += 0.03 + current.t * 0.25;

    // Вибрация: случайное дрожание всей модели
    const shake = current.vib * VIB_SHAKE;
    machine.position.x = (Math.random() - 0.5) * shake;
    machine.position.y = (Math.random() - 0.5) * shake * 0.5;

    controls.update();
    renderer.render(scene, camera);
  }
  animate();

  // Подстройка под размер контейнера
  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  return {
    // Вызывается при каждом новом пакете телеметрии
    update(temp, vib, isDanger) {
      target.t = clamp01((temp - TEMP_MIN) / (TEMP_MAX - TEMP_MIN));
      target.vib = vib;
      const color = isDanger ? 0xef4444 : 0x22c55e;
      lampMat.color.setHex(color);
      lampMat.emissive.setHex(color);
    },
  };
}
