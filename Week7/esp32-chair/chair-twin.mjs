import * as THREE from 'three';
import { OrbitControls } from './OrbitControls.js';
import { GLTFLoader } from './GLTFLoader.js';
import { rotationFeedback } from './gui-pose.mjs';

// The local preview server explicitly serves this module as JavaScript.

const $ = id => document.getElementById(id);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const stage = $('viewport');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe5efef);
const camera = new THREE.PerspectiveCamera(45, 1, .05, 80);
camera.position.set(3.4, 2.7, 4.4);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
stage.appendChild(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.05, 0);
controls.enableDamping = true;
controls.saveState();
scene.add(new THREE.HemisphereLight(0xffffff, 0x738e8f, 2.3));
const sunlight = new THREE.DirectionalLight(0xffffff, 3);
sunlight.position.set(3, 6, 4);
scene.add(sunlight);
scene.add(new THREE.GridHelper(10, 20, 0x8aa7a7, 0xc4d6d5));
const axes = new THREE.AxesHelper(.65);
axes.position.set(-1.65, .02, .3);
scene.add(axes);
const chair = new THREE.Group();
chair.position.y = 1.1;
scene.add(chair);
const goal = new THREE.Quaternion();
const position = new THREE.Vector3();
const angles = { rx: 0, ry: 0, rz: 0 };

function fitCamera() {
  if (!chair.children.length || !stage.clientWidth || !stage.clientHeight) return;
  const sphere = new THREE.Box3().setFromObject(chair).getBoundingSphere(new THREE.Sphere());
  const vertical = THREE.MathUtils.degToRad(camera.fov);
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
  const distance = 1.25 * sphere.radius / Math.sin(Math.min(vertical, horizontal) / 2);
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).add(new THREE.Vector3(1, .55, 1.3).normalize().multiplyScalar(distance));
  controls.update();
  controls.saveState();
}

function fallbackChair() {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: 0x8a5336, roughness: .7 });
  const part = (size, p) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...p);
    group.add(mesh);
  };
  part([1, .12, 1], [0, 0, 0]);
  part([1, .9, .12], [0, .5, -.43]);
  for (const x of [-.38, .38]) for (const z of [-.38, .38]) part([.12, .85, .12], [x, -.45, z]);
  return group;
}

async function loadChair() {
try {
  const gltf = await new GLTFLoader().loadAsync('./chair.glb');
  const model = gltf.scene;
  let box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  if (Math.max(size.x, size.y, size.z) <= 0) throw new Error('Empty chair model');
  model.scale.multiplyScalar(2 / Math.max(size.x, size.y, size.z));
  box = new THREE.Box3().setFromObject(model);
  model.position.sub(box.getCenter(new THREE.Vector3()));
  chair.add(model);
  $('modelStatus').textContent = '기존 의자 GLB · 드래그하여 시점 변경';
} catch (error) {
  chair.add(fallbackChair());
  $('modelStatus').textContent = 'GLB 로드 실패 · 기본 의자로 표시';
  $('modelStatus').classList.add('warning');
  console.error('Chair model load failed', error);
}
fitCamera();
}
loadChair();

new ResizeObserver(() => {
  camera.aspect = stage.clientWidth / stage.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(stage.clientWidth, stage.clientHeight);
  fitCamera();
}).observe(stage);
$('cameraReset').addEventListener('click', () => controls.reset());

let client = null, count = 0, lastReceived = 0, lastRun = null;
let demoTimer = null, replayTimer = null, inputMode = 'idle';
let manualMode = false, manualTimer = null, guiSequence = 0, guiAckCount = 0, lastAck = 0;
const guiSource = 'gui-' + crypto.randomUUID();
const guiAngles = [0, 0, 0], guiRates = [0, 0, 0], guiMoves = [0, 0, 0];
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  chair.quaternion.slerp(goal, 1 - Math.exp(-12 * Math.min(clock.getDelta(), .2)));
  chair.position.set(position.x, 1.1 + position.y, position.z);
  controls.update();
  renderer.render(scene, camera);
  if (inputMode === 'live' && lastReceived && Date.now() - lastReceived > 2000) {
    $('streamState').textContent = '새 데이터 없음 · 마지막 자세 유지';
  }
});

function status(text, state = '') {
  $('status').textContent = text;
  $('status').dataset.state = state;
}

function updatePose(data, mode) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('자세 JSON 객체가 필요합니다.');
  if (data.run && data.run !== lastRun) {
    lastRun = data.run;
    count = 0;
  }
  if (data.q !== undefined) {
    if (!Array.isArray(data.q) || data.q.length !== 4 || !data.q.every(finite)) throw new Error('잘못된 quaternion');
    const q = new THREE.Quaternion(...data.q);
    if (Math.abs(q.lengthSq() - 1) > .01) throw new Error('단위 quaternion이 필요합니다.');
    goal.copy(q.normalize());
  } else {
    // Compatibility with the provided mqtt-pose-send.html and push_pose.py.
    for (const key of ['rx', 'ry', 'rz']) if (data[key] !== undefined) {
      if (!finite(data[key])) throw new Error('잘못된 회전값');
      angles[key] = data[key];
    }
    goal.setFromEuler(new THREE.Euler(...['rx', 'ry', 'rz'].map(key => THREE.MathUtils.degToRad(angles[key])), 'XYZ'));
  }
  for (const key of ['x', 'y', 'z']) if (finite(data[key])) position[key] = data[key];
  const display = new THREE.Euler().setFromQuaternion(goal, 'XYZ');
  ['rx', 'ry', 'rz'].forEach((key, i) => $(key).textContent = THREE.MathUtils.radToDeg([display.x, display.y, display.z][i]).toFixed(1));
  for (const key of ['ax', 'ay', 'az', 'gyrox', 'gyroy', 'gyroz']) $(key).textContent = finite(data[key]) ? data[key].toFixed(3) : '—';
  const led = data.led;
  if (led && Array.isArray(led.rgb) && led.rgb.length === 3 && led.rgb.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) {
    const rgb = led.rgb;
    $('ledLamp').style.backgroundColor = `rgb(${rgb.join(',')})`;
    const level = Math.round(Math.max(...rgb) / 255 * 100);
    const colors = { x: 'R', y: 'G', z: 'B' };
    $('ledLabel').textContent = level ? `${String(led.axis).toUpperCase()} · ${colors[led.axis] || ''} · ${level}%` : 'LED 꺼짐';
    $('ledDetail').textContent = led.mode === 'fast' ? '빠른 회전 · 마지막 수신' : led.mode === 'tilt' ? '기울기 · 마지막 수신' : '정지 또는 기준 설정 중';
  } else {
    $('ledLamp').style.backgroundColor = '#263440';
    $('ledLabel').textContent = 'LED 정보 없음';
    $('ledDetail').textContent = '기존 자세 메시지';
  }
  count++;
  lastReceived = Date.now();
  $('count').textContent = `${mode === 'manual' ? 'GUI 갱신' : mode === 'demo' ? '데모 갱신' : '수신'} ${count}개`;
  const label = mode === 'demo' ? '데모' : mode === 'replay' ? '기록 재생' : '센서 수신 중';
  $('streamState').textContent = data.ready === false ? `${label} · 기준 자세 설정 ${data.calibration || 0}%` : `${label}${Number.isInteger(data.seq) ? ` · #${data.seq}` : ''}`;
}

function stopLocalInputs() {
  clearInterval(demoTimer);
  clearTimeout(replayTimer);
  demoTimer = replayTimer = null;
  $('demo').textContent = '센서 없이 화면 확인';
}

function disconnect() {
  stopManual();
  if (client) client.end(true);
  client = null;
  $('connect').disabled = false;
  $('connect').hidden = false;
  $('disconnect').hidden = true;
  inputMode = 'idle';
}

$('identity').addEventListener('input', () => $('topic').textContent = `khu/pcomp/${$('identity').value.trim()}/pose`);
$('connect').addEventListener('click', () => {
  const id = $('identity').value.trim();
  const url = $('brokerUrl').value.trim();
  if (!/^[A-Za-z0-9_-]{1,12}$/.test(id)) return status('ID는 영문·숫자·_-로 입력하세요.', 'error');
  if (!url.startsWith('wss://')) return status('wss:// 주소를 입력하세요.', 'error');
  if (!globalThis.mqtt) return status('MQTT 라이브러리를 불러오지 못했습니다.', 'error');
  stopLocalInputs();
  disconnect();
  count = 0;
  lastReceived = 0;
  inputMode = 'live';
  const topic = `khu/pcomp/${id}/pose`;
  $('topic').textContent = topic;
  $('connect').disabled = true;
  status('TLS 브로커 연결 중…');
  const active = globalThis.mqtt.connect(url, {
    clientId: 'chair-twin-' + id + '-' + crypto.randomUUID().slice(0, 8),
    username: $('username').value.trim(), password: $('password').value,
    clean: true, reconnectPeriod: 0, connectTimeout: 8000, protocolVersion: 4,
  });
  client = active;
  active.on('connect', () => {
    if (client !== active) return;
    active.subscribe([topic, topic + '/state'], { qos: 0 }, (error, granted) => {
      if (client !== active) return;
      if (error || !granted?.length || granted.some(g => g.qos === 128)) {
        disconnect();
        return status('토픽 구독이 거부되었습니다.', 'error');
      }
      status('EMQX 연결 · 자세 토픽 구독 완료', 'connected');
      $('connect').hidden = true;
      $('disconnect').hidden = false;
      $('streamState').textContent = 'ESP32의 자세 데이터 대기';
    });
  });
  active.on('message', (topic, payload, packet) => {
    if (client !== active || packet.retain) return;
    try {
      if (payload.length > 4096) throw new Error('메시지가 너무 큽니다.');
      const data = JSON.parse(payload.toString());
      if (topic.endsWith('/state')) {
        if (data.kind === 'led_ack' && data.source === guiSource) {
          lastAck = Date.now();
          $('guiAckCount').textContent = String(++guiAckCount);
          $('guiLedStatus').textContent = data.mode === 'sensor' ? '보드 확인 · 센서 제어로 복귀' : `보드 확인 · RGB ${data.rgb.join(', ')} · 1.5초 갱신 제한`;
        } else if (data.kind === 'gui_ready') {
          $('guiLedStatus').textContent = `PC 중계 준비 완료 · ${data.seconds}초 동안 수동 조작 가능`;
        } else if (data.kind === 'gui_stopped') {
          $('guiLedStatus').textContent = 'PC 중계 종료 · 보드 LED 꺼짐';
          stopManual(false);
        } else if (!manualMode && data.phase === 'calibrating') {
          lastReceived = 0;
          lastRun = null;
          goal.identity();
          $('streamState').textContent = `센서를 가만히 놓아주세요 · 기준 보정 ${data.progress}%`;
        } else if (!manualMode && data.phase === 'ready') {
          $('streamState').textContent = '보정 완료 · 30초 동작 준비';
        } else if (!manualMode && data.phase === 'active') {
          $('streamState').textContent = `지금 움직이세요 · 보정 후 ${data.seconds}초`;
        } else if (!manualMode && data.phase === 'complete') {
          lastReceived = 0;
          $('streamState').textContent = `측정 완료 · ${data.samples}개 · 마지막 자세 유지`;
        }
        return;
      }
      if (!manualMode) updatePose(data, 'live');
    } catch (error) { $('streamState').textContent = '입력 오류: ' + error.message; }
  });
  active.on('error', error => {
    if (client !== active) return;
    disconnect();
    status('브로커 오류: ' + error.message, 'error');
  });
  active.on('close', () => {
    if (client !== active) return;
    disconnect();
    status('브로커 연결이 끊겼습니다.');
  });
});
$('disconnect').addEventListener('click', () => { disconnect(); status('연결을 종료했습니다.'); });

function sendGui(release = false) {
  if (!client?.connected) return;
  const command = { source: guiSource, seq: ++guiSequence, sent_ms: Date.now() };
  if (release) command.release = true;
  else {
    const now = performance.now();
    const rates = guiRates.map((v, i) => now - guiMoves[i] <= 400 ? v : 0);
    const led = rotationFeedback(guiAngles, rates);
    command.rgb = led.rgb;
    command.angles = [...guiAngles];
    updatePose({ rx: guiAngles[0], ry: guiAngles[1], rz: guiAngles[2], led }, 'manual');
    $('streamState').textContent = 'GUI 수동 회전 · 센서 자세 반영 일시 중지';
    if (!lastAck || Date.now() - lastAck > 2500) $('guiLedStatus').textContent = '명령 전송 중 · PC 중계 실행과 보드 확인 대기';
  }
  client.publish(`khu/pcomp/${$('identity').value.trim()}/pose/led`, JSON.stringify(command), { qos: 0, retain: false });
}

function stopManual(release = true) {
  if (manualMode && release) sendGui(true);
  clearInterval(manualTimer);
  manualTimer = null;
  manualMode = false;
  $('manualToggle').textContent = 'GUI 수동 제어 켜기';
  $('manualToggle').setAttribute('aria-pressed', 'false');
  for (const id of ['guiRX', 'guiRY', 'guiRZ', 'manualReset']) $(id).disabled = true;
}

$('manualToggle').addEventListener('click', () => {
  if (manualMode) return stopManual();
  if (!client?.connected) return status('먼저 브로커에 연결해 주세요.', 'error');
  stopLocalInputs();
  manualMode = true;
  count = 0;
  lastAck = 0;
  $('manualToggle').textContent = 'GUI 제어 종료 · 센서로 복귀';
  $('manualToggle').setAttribute('aria-pressed', 'true');
  for (const id of ['guiRX', 'guiRY', 'guiRZ', 'manualReset']) $(id).disabled = false;
  sendGui();
  manualTimer = setInterval(sendGui, 200);
});
['guiRX', 'guiRY', 'guiRZ'].forEach((id, index) => $(id).addEventListener('input', () => {
  if (!manualMode) return;
  const now = performance.now(), value = Number($(id).value);
  const elapsed = guiMoves[index] ? Math.max(.016, Math.min(.5, (now - guiMoves[index]) / 1000)) : .2;
  guiRates[index] = (value - guiAngles[index]) / elapsed;
  guiAngles[index] = value;
  guiMoves[index] = now;
  $(id + 'Value').textContent = `${value}°`;
  const led = rotationFeedback(guiAngles, guiRates.map((v, i) => now - guiMoves[i] <= 400 ? v : 0));
  updatePose({ rx: guiAngles[0], ry: guiAngles[1], rz: guiAngles[2], led }, 'manual');
  $('streamState').textContent = 'GUI 수동 회전 · LED 명령 전송 중';
}));
$('manualReset').addEventListener('click', () => {
  guiAngles.fill(0); guiRates.fill(0); guiMoves.fill(0);
  for (const id of ['guiRX', 'guiRY', 'guiRZ']) { $(id).value = '0'; $(id + 'Value').textContent = '0°'; }
  sendGui();
});

$('demo').addEventListener('click', () => {
  const stopping = inputMode === 'demo';
  disconnect();
  stopLocalInputs();
  if (stopping) return status('데모를 종료했습니다.');
  inputMode = 'demo';
  count = 0;
  $('demo').textContent = '화면 확인 종료';
  status('데모 모드 · 실제 센서·보드 LED와 무관');
  const start = performance.now();
  demoTimer = setInterval(() => {
    const t = (performance.now() - start) / 1000;
    const axis = Math.floor(t / 3) % 3;
    const rgb = [0, 0, 0]; rgb[axis] = Math.floor(t) % 2 ? 255 : 51;
    updatePose({ rx: 20 * Math.sin(t), ry: 30 * Math.sin(t * .6), rz: 15 * Math.cos(t),
      ax: .3 * Math.sin(t), ay: .2 * Math.cos(t), az: .95, gyrox: 20 * Math.cos(t), gyroy: 18 * Math.cos(t * .6), gyroz: -15 * Math.sin(t),
      led: { rgb, axis: 'xyz'[axis], mode: Math.max(...rgb) === 255 ? 'fast' : 'tilt' } }, 'demo');
  }, 100);
});

$('capture').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 4_000_000) throw new Error('4MB 이하 JSON을 선택하세요.');
    const capture = JSON.parse(await file.text());
    if (!Array.isArray(capture.samples) || !capture.samples.length || capture.samples.length > 6000) throw new Error('samples 배열이 있는 센서 캡처를 선택하세요.');
    disconnect(); stopLocalInputs(); inputMode = 'replay'; count = 0; lastRun = null;
    status('저장 기록 재생 · 실제 보드 LED는 변경하지 않음');
    $('playbackInfo').textContent = `${file.name} · ${capture.samples.length}개`;
    let index = 0;
    const next = () => {
      try {
        updatePose(capture.samples[index], 'replay');
        if (++index < capture.samples.length) {
          const dt = capture.samples[index].elapsed_ms - capture.samples[index - 1].elapsed_ms;
          replayTimer = setTimeout(next, Math.max(10, Math.min(500, dt)));
        } else status('기록 재생 완료');
      } catch (error) { status('재생 오류: ' + error.message, 'error'); }
    };
    next();
  } catch (error) { status('기록 오류: ' + error.message, 'error'); }
});
addEventListener('beforeunload', () => { stopLocalInputs(); disconnect(); });
