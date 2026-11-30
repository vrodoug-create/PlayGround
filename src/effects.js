import * as THREE from 'three';
import { clamp } from './noise.js';
import { waveHeight } from './water.js';

function foamTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 128;
    const y = Math.random() * 128;
    const r = 4 + Math.random() * 18;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

const particleVert = /* glsl */ `
  attribute float aLife;
  attribute float aSize;
  attribute vec3 aColor;
  varying float vLife;
  varying vec3 vColor;
  void main() {
    vLife = aLife;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * (420.0 / max(-mv.z, 0.5)), 1.0, 90.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const particleFrag = /* glsl */ `
  precision mediump float;
  varying float vLife;
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    float a = smoothstep(0.5, 0.12, d) * vLife;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

class Particles {
  constructor(scene, max = 1100) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max);
    this.maxAge = new Float32Array(max);
    this.cursor = 0;
    this.alive = 0;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = geo;

    const mat = new THREE.ShaderMaterial({
      vertexShader: particleVert,
      fragmentShader: particleFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this._c = new THREE.Color();
  }

  spawn(x, y, z, vx, vy, vz, size, life, color) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.size[i] = size;
    this.age[i] = 0;
    this.maxAge[i] = life;
    this.life[i] = 1;
    const c = color || this._c.setRGB(0.86, 0.95, 1.0);
    this.col[k] = c.r; this.col[k + 1] = c.g; this.col[k + 2] = c.b;
  }

  reset() {
    this.life.fill(0);
    this.cursor = 0;
    this.geo.attributes.aLife.needsUpdate = true;
  }

  update(dt) {
    const { pos, vel, age, maxAge, life, max } = this;
    for (let i = 0; i < max; i++) {
      if (life[i] <= 0) continue;
      age[i] += dt;
      const t = age[i] / maxAge[i];
      if (t >= 1) {
        life[i] = 0;
        continue;
      }
      const k = i * 3;
      vel[k + 1] -= 9.2 * dt;
      vel[k] *= 1 - 1.2 * dt;
      vel[k + 2] *= 1 - 1.2 * dt;
      pos[k] += vel[k] * dt;
      pos[k + 1] += vel[k + 1] * dt;
      pos[k + 2] += vel[k + 2] * dt;
      life[i] = Math.pow(1 - t, 1.35);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
  }
}

class Wake {
  constructor(scene, maxPoints = 96) {
    this.maxPoints = maxPoints;
    this.points = [];
    this.sides = 3;
    this.vertsPerPoint = 2;
    const total = maxPoints * this.sides * 2;
    this.pos = new Float32Array(total * 3);
    this.alpha = new Float32Array(total);
    this.uv = new Float32Array(total * 2);
    const idx = [];
    for (let s = 0; s < this.sides; s++) {
      for (let i = 0; i < maxPoints - 1; i++) {
        const a = s * maxPoints * 2 + i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    this.geo = geo;

    const mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: foamTexture() } },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying float vA;
        varying vec2 vUv;
        void main() {
          vA = aAlpha;
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        varying float vA;
        varying vec2 vUv;
        void main() {
          float tex = texture2D(uTex, vUv * vec2(1.6, 1.0)).a;
          float a = tex * vA;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vec3(0.69, 0.83, 0.89), a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    scene.add(this.mesh);
    this.emitAccum = 0;
    this.emitTimer = 0;
  }

  reset() {
    this.points.length = 0;
  }

  update(dt, time, boat) {
    const speed = boat.speed;
    this.emitTimer += dt;
    if (speed > 1.6 && this.emitTimer > 0.045) {
      this.emitTimer = 0;
      const w = boat.getWakePoints();
      const rx = Math.cos(boat.yaw);
      const rz = -Math.sin(boat.yaw);
      this.points.unshift({
        x: w.center.x,
        z: w.center.z,
        rx,
        rz,
        age: 0,
        life: 2.9 + Math.min(1.8, speed * 0.05),
        speed,
      });
      if (this.points.length > this.maxPoints) this.points.pop();
    }

    for (let i = this.points.length - 1; i >= 0; i--) {
      const p = this.points[i];
      p.age += dt;
      if (p.age > p.life) this.points.splice(i, 1);
    }

    const n = this.points.length;
    const total = this.maxPoints * this.sides * 2;
    for (let i = 0; i < total; i++) {
      this.alpha[i] = 0;
      this.pos[i * 3] = 0;
      this.pos[i * 3 + 1] = -5;
      this.pos[i * 3 + 2] = 0;
    }

    for (let s = 0; s < this.sides; s++) {
      const side = s === 0 ? 0 : s === 1 ? -1 : 1;
      for (let i = 0; i < n; i++) {
        const p = this.points[i];
        const t = clamp(p.age / p.life, 0, 1);
        const spread = side === 0 ? 0 : 0.34 + t * 1.9;
        const halfW = side === 0 ? 0.28 + t * 0.9 : 0.24 + t * 0.72;
        const cx = p.x + p.rx * side * spread;
        const cz = p.z + p.rz * side * spread;
        const y = waveHeight(cx, cz, time) + 0.055;
        const base = (s * this.maxPoints + i) * 2;
        this.pos[base * 3] = cx - p.rx * halfW;
        this.pos[base * 3 + 1] = y;
        this.pos[base * 3 + 2] = cz - p.rz * halfW;
        this.pos[(base + 1) * 3] = cx + p.rx * halfW;
        this.pos[(base + 1) * 3 + 1] = y;
        this.pos[(base + 1) * 3 + 2] = cz + p.rz * halfW;
        const a = Math.pow(1 - t, 1.45) * clamp(p.speed / 14, 0.12, 1) * 0.54;
        const sideFade = side === 0 ? 0.58 : 0.85;
        this.alpha[base] = a * sideFade;
        this.alpha[base + 1] = a * sideFade;
        this.uv[base * 2] = i * 0.16;
        this.uv[base * 2 + 1] = 0;
        this.uv[(base + 1) * 2] = i * 0.16;
        this.uv[(base + 1) * 2 + 1] = 1;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.particles = new Particles(scene, 1200);
    this.wake = new Wake(scene, 96);
    this.emitAccum = 0;
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.9, 1.05, 40);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#dff7ff',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 6;
      scene.add(mesh);
      this.rings.push({ mesh, t: 1, dur: 1, scale: 1 });
    }
    this.ringCursor = 0;
    this.safeVisuals = false;
    this._white = new THREE.Color(0.80, 0.89, 0.94);
    this._gold = new THREE.Color(1.0, 0.62, 0.25);
    this._cyan = new THREE.Color(0.42, 0.96, 1.0);
  }

  splash(pos, power = 1, color) {
    const count = Math.floor(34 * clamp(power, 0.4, 2.2));
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.8 + Math.random() * 3.6) * power;
      this.particles.spawn(
        pos.x + Math.cos(a) * 0.4,
        Math.max(pos.y, 0) + 0.08,
        pos.z + Math.sin(a) * 0.4,
        Math.cos(a) * sp,
        1.4 + Math.random() * 4.2 * power,
        Math.sin(a) * sp,
        0.14 + Math.random() * 0.34,
        0.6 + Math.random() * 0.7,
        color || this._white
      );
    }
    this.shockwave(pos, clamp(power * 0.7, 0.4, 2.2), color || this._white);
  }

  shockwave(pos, scale = 1, color) {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    r.t = 0;
    r.dur = 1.0 + scale * 0.2;
    r.scale = scale;
    r.mesh.position.set(pos.x, 0.08, pos.z);
    r.mesh.visible = true;
    r.mesh.material.color.copy(color || this._white);
    r.mesh.material.opacity = 0.55;
  }

  burst(pos, count = 42, power = 1, color) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const el = Math.random() * Math.PI - Math.PI / 2;
      const sp = (1.5 + Math.random() * 5) * power;
      this.particles.spawn(
        pos.x, pos.y, pos.z,
        Math.cos(a) * Math.cos(el) * sp,
        Math.sin(el) * sp + 1.5,
        Math.sin(a) * Math.cos(el) * sp,
        0.16 + Math.random() * 0.4,
        0.7 + Math.random() * 0.9,
        color || this._gold
      );
    }
  }

  setSafeVisuals(enabled) {
    this.safeVisuals = enabled === true;
  }

  reset() {
    this.particles.reset();
    this.wake.reset();
    this.emitAccum = 0;
    for (const r of this.rings) { r.mesh.visible = false; r.t = 1; }
  }

  update(dt, time, boat, menu = false) {
    this.wake.update(dt, time, boat);
    this.particles.update(dt);

    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt / r.dur;
      if (r.t >= 1) {
        r.mesh.visible = false;
        continue;
      }
      const s = (0.5 + r.t * 5.5) * r.scale;
      r.mesh.scale.setScalar(s);
      r.mesh.material.opacity = (1 - r.t) * 0.5;
    }

    if (menu) return;

    const speed = boat.speed;
    const throttle = Math.max(0, boat.throttle);
    const spray = boat.sprayLevel;

    const safeScale = this.safeVisuals ? 0.35 : 1;
    this.emitAccum += dt * (speed * 2.0 + throttle * 8 + (boat.boosting ? 26 : 0)) * safeScale;
    const origins = boat.getSprayOrigins();
    let n = Math.min(12, Math.floor(this.emitAccum));
    this.emitAccum -= n;
    while (n-- > 0) {
      const side = Math.random() < 0.5;
      const o = side ? origins.sternL : origins.sternR;
      const rx = Math.cos(boat.yaw);
      const rz = -Math.sin(boat.yaw);
      const out = (side ? 1 : -1) * (0.8 + Math.random() * 2.4) * (0.5 + spray);
      const back = -1.4 - Math.random() * 2.4;
      this.particles.spawn(
        o.x + (Math.random() - 0.5) * 0.3,
        o.y + 0.1,
        o.z + (Math.random() - 0.5) * 0.3,
        -Math.sin(boat.yaw) * back + rx * out,
        1.2 + Math.random() * 3.2 * spray,
        -Math.cos(boat.yaw) * back + rz * out,
        0.09 + Math.random() * 0.22,
        0.45 + Math.random() * 0.7,
        this._white
      );
    }

    // bow spray at planing speed
    if (speed > 7) {
      const p = Math.random() < 0.5 ? origins.bowL : origins.bowR;
      if (Math.random() < 0.55) {
        const rx = Math.cos(boat.yaw);
        const rz = -Math.sin(boat.yaw);
        const side = p === origins.bowL ? -1 : 1;
        this.particles.spawn(
          p.x, p.y, p.z,
          rx * side * (2.5 + Math.random() * 3.5),
          2.0 + Math.random() * 3.2,
          rz * side * (2.5 + Math.random() * 3.5),
          0.1 + Math.random() * 0.24,
          0.5 + Math.random() * 0.6,
          this._white
        );
      }
    }

    if (boat.boosting && Math.random() < 0.7) {
      this.particles.spawn(
        origins.sternL.x, origins.sternL.y + 0.1, origins.sternL.z,
        (Math.random() - 0.5) * 2, 2.5 + Math.random() * 3, (Math.random() - 0.5) * 2,
        0.12 + Math.random() * 0.3, 0.4 + Math.random() * 0.5, this._white
      );
    }

    if (boat.landed) {
      boat.landed = false;
      this.splash(boat.pos, 1.1 + boat.impact, this._white);
    }
    if (boat.impact > 0.4 && speed > 4 && Math.random() < 0.2) {
      this.splash(boat.pos, 0.6, this._white);
    }
  }
}
