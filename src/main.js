import * as THREE from 'three';
import { createSky } from './sky.js';
import { createWorld, terrainHeight, coastRadiusAt } from './terrain.js';
import { createWater, waveHeight } from './water.js';
import { JetSki } from './jetski.js';
import { Effects } from './effects.js';
import { Rings } from './rings.js';
import { createPost } from './post.js';
import { GameAudio } from './audio.js';
import { clamp, damp } from './noise.js';

const $ = (id) => document.getElementById(id);

const isCoarse = window.matchMedia('(pointer: coarse)').matches;
const isMobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
let isNarrow = window.innerWidth < 820;
const mobile = isCoarse || isMobileUA || isNarrow;

const quality = {
  mobile,
  software: false,
  dpr: Math.min(window.devicePixelRatio || 1, mobile ? 1.4 : 2),
  shadowMap: mobile ? 1024 : 2048,
  waterSegments: mobile ? 150 : 260,
  terrainSegments: mobile ? 170 : 236,
  heightTexture: mobile ? 256 : 512,
  reflectionScale: mobile ? 0.32 : 0.5,
  reflectionStrength: mobile ? 0.78 : 0.96,
  waterDetail: mobile ? 0.85 : 1.0,
  bloomStrength: mobile ? 0.26 : 0.42,
  samples: mobile ? 2 : 4,
  reflectionEvery: mobile ? 2 : 1,
  clouds: 1,
  minScale: 0.62,
};

const SETTINGS_KEY = 'tidebreak.settings.v1';
const ROUTES = ['circle', 'figure', 'zigzag'];
const BEACON_COUNTS = [5, 8, 12];
const RACE_DURATIONS = [120, 150, 210];

function loadSettings() {
  const defaults = { route: 'circle', count: 8, duration: 150, safeVisuals: false };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return {
      route: ROUTES.includes(saved.route) ? saved.route : defaults.route,
      count: BEACON_COUNTS.includes(Number(saved.count)) ? Number(saved.count) : defaults.count,
      duration: RACE_DURATIONS.includes(Number(saved.duration)) ? Number(saved.duration) : defaults.duration,
      safeVisuals: saved.safeVisuals === true,
    };
  } catch {
    return defaults;
  }
}

const settings = loadSettings();

const state = {
  mode: 'menu',
  timeLeft: settings.duration,
  totalTime: settings.duration,
  score: 0,
  collected: 0,
  launch: 0,
  hintShown: true,
  toastUntil: 0,
  elapsed: 0,
  started: false,
  ended: false,
};

let renderer, scene, camera, sky, world, water, boat, effects, rings, post, audio;
let frame = 0;
let pixelScale = 1;
let perfAccum = 0;
let perfFrames = 0;
let perfTimer = 0;
let cameraShake = 0;
let lastTerrainH = 0;

const input = {
  throttle: 0,
  steer: 0,
  boost: false,
  touchThrottle: 0,
  touchSteer: 0,
  stickActive: false,
  keys: new Set(),
};

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const desiredCam = new THREE.Vector3();

/* ------------------------------ minimap ------------------------------ */

let coast = [];
let minimapCtx = null;

function computeCoast() {
  coast = [];
  const steps = 140;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    let found = 190;
    for (let r = 25; r < 250; r += 1.4) {
      if (terrainHeight(Math.cos(a) * r, Math.sin(a) * r) < 0.05) {
        found = r;
        break;
      }
    }
    coast.push({ x: Math.cos(a) * found, z: Math.sin(a) * found });
  }
}

function drawMinimap(time) {
  const canvas = $('minimap');
  if (!minimapCtx) minimapCtx = canvas.getContext('2d');
  const g = minimapCtx;
  const S = canvas.width;
  const c = S / 2;
  const scale = (S / 2 - 10) / 250;
  g.clearRect(0, 0, S, S);
  g.save();
  g.beginPath();
  g.arc(c, c, S / 2 - 3, 0, Math.PI * 2);
  g.clip();

  const grad = g.createRadialGradient(c, c, 8, c, c, S / 2);
  grad.addColorStop(0, 'rgba(22, 82, 94, 0.75)');
  grad.addColorStop(0.65, 'rgba(7, 36, 49, 0.85)');
  grad.addColorStop(1, 'rgba(3, 16, 24, 0.95)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);

  // radar sweep (static in safe visuals; beacon cues remain explicit)
  const sweep = settings.safeVisuals ? 0 : time * 0.55;
  const sg = g.createConicGradient ? g.createConicGradient(sweep, c, c) : null;
  if (sg) {
    sg.addColorStop(0, 'rgba(126,246,255,0.14)');
    sg.addColorStop(0.1, 'rgba(126,246,255,0.0)');
    sg.addColorStop(1, 'rgba(126,246,255,0.0)');
    g.fillStyle = sg;
    g.fillRect(0, 0, S, S);
  }

  // island
  g.beginPath();
  for (let i = 0; i < coast.length; i++) {
    const p = coast[i];
    const x = c + p.x * scale;
    const y = c + p.z * scale;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  const ig = g.createRadialGradient(c, c, 4, c, c, 60);
  ig.addColorStop(0, '#4b6a3d');
  ig.addColorStop(0.7, '#39552f');
  ig.addColorStop(1, '#d9c18c');
  g.fillStyle = ig;
  g.fill();
  g.strokeStyle = 'rgba(232, 213, 166, 0.9)';
  g.lineWidth = 2;
  g.stroke();

  // rings
  for (const r of rings.rings) {
    const x = c + r.pos.x * scale;
    const y = c + r.pos.z * scale;
    if (!r.active) {
      g.fillStyle = 'rgba(120, 200, 200, 0.18)';
      g.beginPath(); g.arc(x, y, 2, 0, Math.PI * 2); g.fill();
      continue;
    }
    const isNext = rings.getNearest(boat.pos)?.ring === r;
    g.beginPath();
    g.arc(x, y, isNext ? 4.2 : 2.6, 0, Math.PI * 2);
    g.fillStyle = isNext ? '#9dfbff' : 'rgba(255, 190, 120, 0.8)';
    g.shadowColor = isNext ? '#6ff4ff' : '#ffb45e';
    g.shadowBlur = isNext ? 9 : 4;
    g.fill();
    g.shadowBlur = 0;
    if (isNext) {
      g.strokeStyle = 'rgba(157,251,255,0.55)';
      g.lineWidth = 1;
      g.beginPath(); g.arc(x, y, 7 + Math.sin(time * 4) * 1.2, 0, Math.PI * 2); g.stroke();
    }
  }

  // player arrow
  const px = c + boat.pos.x * scale;
  const py = c + boat.pos.z * scale;
  g.save();
  g.translate(px, py);
  g.rotate(-boat.yaw);
  g.beginPath();
  g.moveTo(0, -7.5);
  g.lineTo(5.2, 6);
  g.lineTo(0, 3.4);
  g.lineTo(-5.2, 6);
  g.closePath();
  g.fillStyle = '#ff8a4a';
  g.shadowColor = '#ff7a3c';
  g.shadowBlur = 8;
  g.fill();
  g.restore();

  g.restore();
}

/* ------------------------------- birds ------------------------------- */

let birds = null;
function createBirds() {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: '#3a2c25', side: THREE.DoubleSide, fog: true });
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 1.9, 0.15, 0.15, 1.15, 0, 0.95,
    0, 0, 0, 1.15, 0, -0.95, 1.9, 0.15, -0.15,
  ], 3));
  wingGeo.computeVertexNormals();
  const list = [];
  for (let i = 0; i < 9; i++) {
    const b = new THREE.Group();
    const l = new THREE.Mesh(wingGeo, mat);
    const r = new THREE.Mesh(wingGeo, mat);
    r.scale.x = -1;
    b.add(l, r);
    const rad = 190 + Math.random() * 170;
    const ang = Math.random() * Math.PI * 2;
    const y = 34 + Math.random() * 42;
    const speed = 0.018 + Math.random() * 0.02;
    b.scale.setScalar(0.85 + Math.random() * 0.6);
    b.userData = { rad, ang, y, speed, phase: Math.random() * 10 };
    group.add(b);
    list.push(b);
  }
  scene.add(group);
  return { group, list };
}

function updateBirds(time) {
  if (!birds) return;
  for (const b of birds.list) {
    const d = b.userData;
    const a = d.ang + time * d.speed;
    b.position.set(Math.cos(a) * d.rad, d.y + Math.sin(time * 0.4 + d.phase) * 1.4, Math.sin(a) * d.rad);
    b.rotation.y = -a + Math.PI / 2;
    b.rotation.z = Math.sin(a) * 0.12;
    const flap = Math.sin(time * 5 + d.phase) * 0.45;
    b.children[0].rotation.z = flap;
    b.children[1].rotation.z = -flap;
  }
}

/* ------------------------------- camera ------------------------------- */

function menuCamera(time) {
  const a = 0.48 + Math.sin(time * 0.11) * 0.42;
  const radius = (isNarrow ? 11.8 : 9.6) + Math.sin(time * 0.17) * 0.7;
  desiredCam.set(
    boat.pos.x + Math.sin(a) * radius,
    boat.pos.y + (isNarrow ? 2.8 : 2.25) + Math.sin(time * 0.32) * 0.14,
    boat.pos.z + Math.cos(a) * radius
  );
  camera.position.lerp(desiredCam, 0.06);
  const fwd = boat.forward;
  const composition = isNarrow ? -1.45 : -3.3;
  camTarget.set(boat.pos.x + fwd.x * 1.4 + composition, boat.pos.y + 1.2, boat.pos.z + fwd.z * 1.4);
  camera.lookAt(camTarget);
  camera.fov = damp(camera.fov, isNarrow ? 52 : 49, 2.5, 1 / 60);
  camera.updateProjectionMatrix();
}

function chaseCamera(dt, time) {
  const speed = boat.speed;
  const fwd = boat.forward;
  const mobileLift = isNarrow ? 2.45 : mobile ? 1.1 : 0;
  const dist = 8.2 + speed * 0.105 + (boat.boosting ? 1.0 : 0) + mobileLift;
  const height = 3.0 + speed * 0.012 + (isNarrow ? 0.82 : mobile ? 0.32 : 0);
  desiredCam.set(
    boat.pos.x - fwd.x * dist + Math.sin(time * 0.9) * 0.02,
    boat.pos.y + height,
    boat.pos.z - fwd.z * dist + Math.cos(time * 0.9) * 0.02
  );

  const lambda = state.started ? 4.6 : 8;
  camera.position.x = damp(camera.position.x, desiredCam.x, lambda, dt);
  camera.position.y = damp(camera.position.y, desiredCam.y, lambda * 0.85, dt);
  camera.position.z = damp(camera.position.z, desiredCam.z, lambda, dt);

  // keep the camera out of the island
  const gh = terrainHeight(camera.position.x, camera.position.z);
  if (camera.position.y < gh + 1.1) camera.position.y = gh + 1.1;

  const lookAhead = 5.2 + speed * 0.16;
  camTarget.set(
    boat.pos.x + fwd.x * lookAhead,
    boat.pos.y + 1.25 + Math.sin(time * 1.1) * 0.05,
    boat.pos.z + fwd.z * lookAhead
  );
  camera.lookAt(camTarget);

  const shake = settings.safeVisuals ? 0 : cameraShake + (speed / 26) * 0.028 + (boat.boosting ? 0.018 : 0);
  if (shake > 0.001) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
    camera.position.z += (Math.random() - 0.5) * shake;
  }
  camera.rotateZ(-boat.roll * 0.08);

  const targetFov = (isNarrow ? 65 : mobile ? 62 : 58)
    + (settings.safeVisuals ? 0 : Math.min(speed, 28) * 0.52 + (boat.boosting ? 5 : 0));
  camera.fov = damp(camera.fov, targetFov, 3.2, dt);
  camera.updateProjectionMatrix();
  cameraShake = Math.max(0, cameraShake - dt * 1.4);
}

/* ------------------------------- HUD ------------------------------- */

function fmtTime(t) {
  const s = Math.max(0, Math.ceil(t));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

let lastHud = {};
function updateHUD(time) {
  const speedKmh = Math.round(boat.speed * 3.6);
  if (lastHud.speed !== speedKmh) {
    $('speed').textContent = speedKmh;
    const arc = $('speed-arc');
    if (arc) arc.style.strokeDashoffset = String(176 * (1 - clamp(speedKmh / 110, 0, 1)));
    lastHud.speed = speedKmh;
  }
  const t = fmtTime(state.timeLeft);
  if (lastHud.time !== t) {
    $('timer').textContent = t;
    $('timer').parentElement.classList.toggle('low', state.timeLeft <= 30);
    lastHud.time = t;
  }
  if (lastHud.rings !== rings.collected) {
    $('ring-count').textContent = rings.collected;
    $('ring-total').textContent = rings.total;
    lastHud.rings = rings.collected;
  }
  const boostPct = Math.round(boat.boost * 100);
  if (lastHud.boost !== boostPct) {
    $('boost-fill').style.width = `${boostPct}%`;
    $('boost-pct').textContent = boostPct;
    lastHud.boost = boostPct;
  }
  document.querySelector('.boost').classList.toggle('active', boat.boosting);

  const near = rings.getNearest(boat.pos);
  if (near) {
    const dx = near.ring.pos.x - boat.pos.x;
    const dz = near.ring.pos.z - boat.pos.z;
    const desiredYaw = Math.atan2(-dx, -dz);
    let rel = desiredYaw - boat.yaw;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    $('compass-arrow').style.transform = `rotate(${(rel * 180) / Math.PI}deg)`;
    $('compass-dist').textContent = `${Math.round(near.dist)} M`;
  }

  if (state.toastUntil && time > state.toastUntil) {
    $('toast').classList.remove('show');
    state.toastUntil = 0;
  }
}

function showToast(text, cls = '', duration = 2.2) {
  const el = $('toast');
  el.textContent = text;
  el.className = `toast show ${cls}`;
  state.toastUntil = state.elapsed + duration;
}

/* ------------------------------- game flow ------------------------------- */

function startGame() {
  if (state.started) return;
  state.started = true;
  state.mode = 'riding';
  state.timeLeft = settings.duration;
  state.totalTime = settings.duration;
  state.score = 0;
  state.collected = 0;
  state.ended = false;
  state.launch = 2.4;
  $('menu').classList.add('gone');
  $('hud').classList.remove('hidden');
  if (mobile) $('touch').classList.remove('hidden');
  $('pause').classList.add('hidden');
  $('result').classList.add('hidden');
  lastHud = {};
  audio.init();
  audio.click();
  // snap the chase camera so the first frame is already cinematic
  const fwd = boat.forward;
  camera.position.set(boat.pos.x - fwd.x * 8.4, boat.pos.y + 3.1, boat.pos.z - fwd.z * 8.4);
  camera.fov = 60;
  camera.updateProjectionMatrix();
  camera.lookAt(boat.pos.x + fwd.x * 5, boat.pos.y + 1.2, boat.pos.z + fwd.z * 5);
  showToast('RIDE THE TIDE', 'accent', 2.6);
  setTimeout(() => {
    if (state.mode === 'riding') $('hint').classList.add('fade');
  }, 9000);
}

function endRun(won) {
  if (state.ended) return;
  state.ended = true;
  state.mode = won ? 'won' : 'lost';
  const score = rings.collected * 1000 + Math.floor(state.timeLeft) * 10 + (won ? 2500 : 0);
  state.score = score;
  $('result-eyebrow').textContent = won ? 'RUN COMPLETE' : 'OUT OF TIME';
  $('result-title').textContent = won ? 'ATOLL CLEARED' : 'LIGHT FADED';
  $('result-sub').textContent = won
    ? 'Every beacon lit before sundown. The atoll is yours.'
    : 'The sun slips under the horizon. Catch the last light again.';
  $('stat-rings').textContent = `${rings.collected} / ${rings.total}`;
  $('stat-time').textContent = fmtTime(state.timeLeft);
  $('stat-score').textContent = score.toLocaleString('en-US');
  $('result').classList.remove('hidden');
  if (won) audio.victory();
  else audio.click();
}

function restartRun() {
  boat.reset();
  rings.reset();
  effects.reset();
  state.timeLeft = settings.duration;
  state.totalTime = settings.duration;
  state.score = 0;
  state.collected = 0;
  state.ended = false;
  state.mode = 'riding';
  state.launch = 2.2;
  lastHud = {};
  $('pause').classList.add('hidden');
  $('result').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (mobile) $('touch').classList.remove('hidden');
  const fwd = boat.forward;
  camera.position.set(boat.pos.x - fwd.x * 8.4, boat.pos.y + 3.1, boat.pos.z - fwd.z * 8.4);
  camera.fov = 60;
  camera.updateProjectionMatrix();
  camera.lookAt(boat.pos.x + fwd.x * 5, boat.pos.y + 1.2, boat.pos.z + fwd.z * 5);
  showToast('NEW RUN', 'cyan', 2.0);
  audio.click();
}

function togglePause() {
  if (state.mode === 'riding') {
    state.mode = 'paused';
    $('pause').classList.remove('hidden');
    audio.update(0, 0, false, true);
  } else if (state.mode === 'paused') {
    state.mode = 'riding';
    $('pause').classList.add('hidden');
  }
}

function syncMuteButton() {
  const btn = $('mute-btn');
  if (!btn) return;
  btn.classList.toggle('muted', audio.muted);
  btn.setAttribute('aria-pressed', String(audio.muted));
  btn.setAttribute('aria-label', audio.muted ? 'Unmute audio' : 'Mute audio');
}

function toggleMute() {
  audio.init();
  audio.toggleMute();
  syncMuteButton();
}

/* ------------------------------- input ------------------------------- */

function bindInput() {
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    input.keys.add(k);
    if (k === 'r' && (state.mode === 'riding' || state.mode === 'paused' || state.mode === 'won' || state.mode === 'lost')) {
      if (state.mode === 'won' || state.mode === 'lost') {
        state.started = true;
      }
      restartRun();
    }
    if (k === 'escape') togglePause();
    if (k === 'm') toggleMute();
    if ((k === 'enter' || k === ' ') && state.mode === 'menu') startGame();
    if ((k === 'enter' || k === ' ') && (state.mode === 'won' || state.mode === 'lost')) {
      state.started = true;
      restartRun();
    }
    if (k === 'shift') input.boost = true;
  });
  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    input.keys.delete(k);
    if (k === 'shift') input.boost = false;
  });
  window.addEventListener('blur', () => {
    input.keys.clear();
    input.boost = false;
  });

  $('start-btn').addEventListener('click', startGame);
  $('again-btn').addEventListener('click', () => {
    state.started = true;
    restartRun();
  });
  $('restart-btn').addEventListener('click', () => {
    state.started = true;
    restartRun();
  });
  $('resume-btn').addEventListener('click', togglePause);
  $('pause-btn').addEventListener('click', togglePause);
  $('mute-btn').addEventListener('click', toggleMute);

  const maker = $('maker-panel');
  const syncMenuSummary = () => {
    $('maker-beacon-count').textContent = String(settings.count).padStart(2, '0');
    $('maker-time').textContent = fmtTime(settings.duration);
  };
  const saveSettings = () => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* storage may be unavailable */ }
  };
  const applyVisualSettings = () => {
    document.documentElement.classList.toggle('safe-visuals', settings.safeVisuals);
    if (rings) {
      rings.safeVisuals = settings.safeVisuals;
      rings.setCourse(settings.route, settings.count);
    }
    if (effects) effects.setSafeVisuals(settings.safeVisuals);
    if (post) {
      post.bloom.strength = settings.safeVisuals ? 0.12 : quality.bloomStrength;
      post.grade.uniforms.uGrain.value = settings.safeVisuals ? 0.003 : 0.012;
      post.grade.uniforms.uAberration.value = settings.safeVisuals ? 0.08 : 0.55;
      post.grade.uniforms.uVignette.value = settings.safeVisuals ? 0.16 : 0.34;
    }
  };
  const openMaker = () => {
    $('maker-route').value = settings.route;
    $('maker-count').value = String(settings.count);
    $('maker-time-select').value = String(settings.duration);
    maker.classList.remove('hidden');
  };
  const closeMaker = () => maker.classList.add('hidden');

  $('maker-open').addEventListener('click', openMaker);
  $('maker-close').addEventListener('click', closeMaker);
  maker.addEventListener('click', (e) => { if (e.target === maker) closeMaker(); });
  $('maker-apply').addEventListener('click', () => {
    settings.route = ROUTES.includes($('maker-route').value) ? $('maker-route').value : 'circle';
    settings.count = BEACON_COUNTS.includes(Number($('maker-count').value)) ? Number($('maker-count').value) : 8;
    settings.duration = RACE_DURATIONS.includes(Number($('maker-time-select').value)) ? Number($('maker-time-select').value) : 150;
    state.timeLeft = settings.duration;
    state.totalTime = settings.duration;
    if (rings) rings.setCourse(settings.route, settings.count);
    syncMenuSummary();
    saveSettings();
    closeMaker();
  });

  $('safe-mode').checked = settings.safeVisuals;
  $('safe-mode').addEventListener('change', (e) => {
    settings.safeVisuals = e.target.checked;
    applyVisualSettings();
    syncMenuSummary();
    saveSettings();
  });
  syncMenuSummary();
  applyVisualSettings();

  const stick = $('stick');
  const knob = $('stick-knob');
  let stickId = null;

  const setStick = (dx, dy) => {
    const max = 46;
    const len = Math.hypot(dx, dy);
    const cl = len > max ? max / len : 1;
    const x = dx * cl;
    const y = dy * cl;
    knob.style.transform = `translate(${x}px, ${y}px)`;
    input.touchSteer = clamp(x / max, -1, 1);
    input.touchThrottle = clamp(-y / max, -1, 1);
    input.stickActive = true;
  };

  stick.addEventListener('pointerdown', (e) => {
    stickId = e.pointerId;
    try { stick.setPointerCapture(stickId); } catch { /* synthetic pointer */ }
    const r = stick.getBoundingClientRect();
    setStick(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
    audio.init();
  });
  stick.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickId) return;
    const r = stick.getBoundingClientRect();
    setStick(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
  });
  const releaseStick = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    input.stickActive = false;
    input.touchSteer = 0;
    input.touchThrottle = 0;
    knob.style.transform = 'translate(0px, 0px)';
  };
  stick.addEventListener('pointerup', releaseStick);
  stick.addEventListener('pointercancel', releaseStick);

  const boostBtn = $('boost-btn');
  boostBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    boostBtn.classList.add('down');
    input.boost = true;
    audio.init();
  });
  const boostUp = () => {
    boostBtn.classList.remove('down');
    input.boost = false;
  };
  boostBtn.addEventListener('pointerup', boostUp);
  boostBtn.addEventListener('pointercancel', boostUp);
  boostBtn.addEventListener('pointerleave', boostUp);

  $('scene').addEventListener('pointerdown', () => audio.init());

  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.mode === 'riding') togglePause();
  });
}

function gatherInput(dt) {
  const keys = input.keys;
  let throttle = 0;
  if (keys.has('w') || keys.has('arrowup')) throttle += 1;
  if (keys.has('s') || keys.has('arrowdown')) throttle -= 1;
  let steer = 0;
  if (keys.has('a') || keys.has('arrowleft')) steer -= 1;
  if (keys.has('d') || keys.has('arrowright')) steer += 1;

  if (input.stickActive) {
    steer = input.touchSteer;
    throttle = clamp(0.42 + input.touchThrottle * 0.72, -0.5, 1);
  } else if (mobile && state.mode === 'riding') {
    throttle = Math.max(throttle, 0.3);
  }

  if (state.launch > 0) {
    state.launch -= dt;
    throttle = Math.max(throttle, 0.62);
    steer += Math.sin(state.launch * 1.6) * 0.08;
  }

  input.throttle = clamp(throttle, -1, 1);
  input.steer = clamp(steer, -1, 1);
}

/* ------------------------------- setup ------------------------------- */

function applyPixelScale() {
  renderer.setPixelRatio(quality.dpr * pixelScale);
  renderer.setSize(window.innerWidth, window.innerHeight);
  post.setSize(window.innerWidth, window.innerHeight);
  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);
  water.setSize(size.x, size.y);
}

function onResize() {
  isNarrow = window.innerWidth < 820;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  applyPixelScale();
}

async function init() {
  const canvas = $('scene');
  const captureMode = navigator.webdriver === true || new URLSearchParams(location.search).has('capture');
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
    preserveDrawingBuffer: captureMode,
  });

  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    quality.glName = name;
    quality.software = /swiftshader|llvmpipe|software|mesa offscreen/i.test(name);
  } catch { /* ignore */ }

  if (quality.software) {
    quality.shadowMap = 1024;
    quality.waterSegments = 120;
    quality.terrainSegments = 150;
    quality.heightTexture = 256;
    quality.reflectionScale = 0.2;
    quality.reflectionEvery = 3;
    quality.samples = 0;
    quality.clouds = 0.5;
    quality.waterDetail = 0.65;
    quality.bloomStrength = 0.22;
    quality.reflectionStrength = 0.64;
    quality.minScale = 0.55;
    quality.dpr = 1;
  }

  if (mobile) {
    const boostHint = $('boost-hint');
    if (boostHint) boostHint.textContent = 'HOLD BOOST';
  }

  const qualityLabel = $('quality-label');
  if (qualityLabel) {
    qualityLabel.textContent = quality.software ? 'LITE' : mobile ? 'BALANCED' : 'CINEMATIC';
    qualityLabel.parentElement.title = quality.software
      ? 'Software renderer detected: reflections, shadows and resolution reduced'
      : mobile
        ? 'Mobile adaptive quality'
        : 'Desktop cinematic quality';
  }

  pixelScale = quality.software ? 0.74 : 1;
  renderer.setPixelRatio(quality.dpr * pixelScale);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = !quality.software;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.15, 5200);
  camera.position.set(0, 4, 210);

  $('load-fill').style.width = '18%';
  await new Promise((r) => requestAnimationFrame(r));

  sky = createSky(renderer, scene, quality);
  $('load-fill').style.width = '38%';
  await new Promise((r) => requestAnimationFrame(r));

  world = createWorld(scene, quality);
  $('load-fill').style.width = '58%';
  await new Promise((r) => requestAnimationFrame(r));

  water = createWater(scene, world.height, sky, quality);
  const drawSize = new THREE.Vector2();
  renderer.getDrawingBufferSize(drawSize);
  water.setSize(drawSize.x, drawSize.y);
  $('load-fill').style.width = '76%';
  await new Promise((r) => requestAnimationFrame(r));

  boat = new JetSki(scene, new THREE.Vector3(0, 0, 190), 0);
  boat.pos.y = waveHeight(boat.pos.x, boat.pos.z, 0);
  boat.root.position.copy(boat.pos);
  effects = new Effects(scene);
  rings = new Rings(scene, effects);
  $('ring-total').textContent = rings.total;

  birds = createBirds();
  computeCoast();

  post = createPost(renderer, scene, camera, quality);
  audio = new GameAudio();
  bindInput();

  // first frame / env warmup
  camera.position.set(-1.5, 3.2, 203.5);
  camera.lookAt(0, 1.6, 185);
  sky.update(0, camera, boat.pos);
  water.update(0, boat.pos, 0);
  water.renderReflection(renderer, scene, camera);
  post.render(0);
  $('load-fill').style.width = '100%';
  $('load-copy').textContent = 'SUNSET READY';

  await new Promise((r) => setTimeout(r, 80));
  $('loading').classList.add('gone');
  state.elapsed = 0;
  requestAnimationFrame(loop);
}

/* ------------------------------- loop ------------------------------- */

const clock = new THREE.Clock();

function loop() {
  requestAnimationFrame(loop);
  let dt = clock.getDelta();
  dt = Math.min(dt, 1 / 20);
  state.elapsed += dt;
  frame++;
  const time = state.elapsed;

  if (quality.software) {
    renderer.shadowMap.needsUpdate = frame % 3 === 0;
  }

  gatherInput(dt);

  const riding = state.mode === 'riding';
  const active = riding || state.mode === 'menu' || state.mode === 'won' || state.mode === 'lost';

  if (state.mode === 'riding') {
    state.timeLeft -= dt;
    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endRun(false);
    }
  }

  if (active) {
    boat.update(dt, time, {
      throttle: state.mode === 'riding' ? input.throttle : 0,
      steer: state.mode === 'riding' ? input.steer : 0,
      boost: state.mode === 'riding' ? input.boost : false,
    });
    effects.update(dt, time, boat, state.mode !== 'riding');
    rings.update(dt, time, boat, (ring) => {
      if (state.mode !== 'riding') return;
      state.timeLeft = Math.min(999, state.timeLeft + 10);
      state.collected = rings.collected;
      state.score += 1000;
      showToast(`BEACON ${rings.collected} / ${rings.total}   +10s`, 'cyan', 2.0);
      audio.chime();
      cameraShake = Math.max(cameraShake, 0.07);
      if (rings.collected >= rings.total) {
        setTimeout(() => {
          if (rings.collected >= rings.total && state.mode === 'riding') endRun(true);
        }, 700);
      }
    });
    updateBirds(time);
    world.update(time);
  }

  sky.update(time, camera, boat.pos);
  water.update(time, boat.pos, boat.speed);

  if (state.mode === 'menu') {
    menuCamera(time);
  } else if (state.mode === 'paused') {
    // hold camera
  } else {
    chaseCamera(dt, time);
  }

  if (riding) {
    updateHUD(time);
    audio.update(boat.speed, boat.throttle, boat.boosting, false);
  } else if (state.mode === 'menu') {
    audio.update(0, 0, false, true);
  }

  if (frame % quality.reflectionEvery === 0) {
    water.renderReflection(renderer, scene, camera);
  }
  post.render(time);
  if (riding) drawMinimap(time);

  // adaptive resolution
  perfAccum += dt;
  perfFrames++;
  perfTimer += dt;
  if (perfTimer > 2.2 && state.elapsed > 3) {
    const avg = perfAccum / perfFrames;
    if (avg > 1 / 42 && pixelScale > quality.minScale) {
      pixelScale = Math.max(quality.minScale, pixelScale - 0.08);
      applyPixelScale();
    } else if (avg < 1 / 57 && pixelScale < 1) {
      pixelScale = Math.min(1, pixelScale + 0.05);
      applyPixelScale();
    }
    perfAccum = 0;
    perfFrames = 0;
    perfTimer = 0;
  }
}

window.addEventListener('error', (e) => {
  const el = $('load-copy');
  if (el) el.textContent = 'ERROR: ' + (e.message || 'unknown');
});

window.__game = {
  get state() { return state; },
  get boat() { return boat; },
  get rings() { return rings; },
  get camera() { return camera; },
  get water() { return water; },
  get renderer() { return renderer; },
  get post() { return post; },
  get sky() { return sky; },
  get effects() { return effects; },
  get quality() { return quality; },
  start: startGame,
  restart: restartRun,
  end: endRun,
};

init().catch((err) => {
  console.error(err);
  const el = $('load-copy');
  if (el) el.textContent = 'FAILED TO START: ' + err.message;
});
