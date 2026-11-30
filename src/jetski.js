import * as THREE from 'three';
import { clamp, damp } from './noise.js';
import { sampleWater } from './water.js';
import { terrainHeight, terrainNormal } from './terrain.js';

const MASS = 330;
const UP = new THREE.Vector3(0, 1, 0);

function buildHullGeometry() {
  const stations = [
    { z: -1.95, w: 0.035, b: 0.28, d: 0.5 },
    { z: -1.58, w: 0.24, b: 0.05, d: 0.49 },
    { z: -1.15, w: 0.4, b: -0.12, d: 0.46 },
    { z: -0.62, w: 0.52, b: -0.22, d: 0.42 },
    { z: 0.0, w: 0.58, b: -0.27, d: 0.4 },
    { z: 0.7, w: 0.6, b: -0.28, d: 0.38 },
    { z: 1.26, w: 0.56, b: -0.24, d: 0.36 },
    { z: 1.72, w: 0.46, b: -0.16, d: 0.34 },
  ];

  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];

  const white = new THREE.Color('#f4f0e6');
  const whiteDim = new THREE.Color('#cfc9ba');
  const orange = new THREE.Color('#ff5c22');
  const orangeDeep = new THREE.Color('#d63f10');

  const sectionPoint = (s, idx) => {
    const { w, b, d } = s;
    switch (idx) {
      case 0: return [0, b, s.z];
      case 1: return [-w * 0.84, b + 0.1, s.z];
      case 2: return [-w, d, s.z];
      case 3: return [0, d + 0.025, s.z];
      case 4: return [w, d, s.z];
      default: return [w * 0.84, b + 0.1, s.z];
    }
  };

  for (let i = 0; i < stations.length; i++) {
    for (let k = 0; k < 6; k++) {
      const [x, y, z] = sectionPoint(stations[i], k);
      positions.push(x, y, z);
      uvs.push(i / (stations.length - 1), k / 6);
      let c;
      if (k === 0) c = whiteDim;
      else if (k === 1 || k === 5) c = white;
      else c = orange.clone().lerp(orangeDeep, i / stations.length);
      colors.push(c.r, c.g, c.b);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < 6; k++) {
      const a = i * 6 + k;
      const b = i * 6 + ((k + 1) % 6);
      const c = (i + 1) * 6 + k;
      const d = (i + 1) * 6 + ((k + 1) % 6);
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function sideStripeGeometry() {
  const stations = [
    { z: -1.35, w: 0.36, y: 0.22 },
    { z: -0.62, w: 0.525, y: 0.24 },
    { z: 0.0, w: 0.588, y: 0.23 },
    { z: 0.7, w: 0.608, y: 0.21 },
    { z: 1.26, w: 0.568, y: 0.2 },
    { z: 1.58, w: 0.5, y: 0.19 },
  ];
  const pos = [];
  const idx = [];
  for (let side = 0; side < 2; side++) {
    const s = side === 0 ? -1 : 1;
    const base = pos.length / 3;
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      pos.push(s * st.w * 1.005, st.y, st.z);
      pos.push(s * st.w * 1.005, st.y + 0.055, st.z);
    }
    for (let i = 0; i < stations.length - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function numberTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 128);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.font = 'italic 900 84px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('09', 128, 56);
  g.fillStyle = 'rgba(255,90,34,0.95)';
  g.fillRect(58, 100, 140, 5);
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.font = '700 13px Arial, sans-serif';
  g.fillText('T I D E B R E A K', 128, 114);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function cylinderBetween(a, b, radius, material, radialSegments = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  mesh.castShadow = true;
  return mesh;
}

function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.62)');
  grad.addColorStop(0.45, 'rgba(0,0,0,0.34)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

function buildModel() {
  const root = new THREE.Group();
  const model = new THREE.Group();
  root.add(model);

  const hullMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.24,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.05,
  });
  const white = new THREE.MeshStandardMaterial({ color: '#f2eee2', roughness: 0.3, metalness: 0.12, envMapIntensity: 0.9 });
  const dark = new THREE.MeshStandardMaterial({ color: '#15191c', roughness: 0.5, metalness: 0.35, envMapIntensity: 0.6 });
  const seatMat = new THREE.MeshStandardMaterial({ color: '#171b1e', roughness: 0.78, metalness: 0.05 });
  const chrome = new THREE.MeshStandardMaterial({ color: '#d6dcde', roughness: 0.14, metalness: 1.0, envMapIntensity: 1.2 });
  const orangeMat = new THREE.MeshPhysicalMaterial({
    color: '#ff5b22',
    roughness: 0.28,
    metalness: 0.15,
    clearcoat: 0.9,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.0,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#a9dcea',
    transparent: true,
    opacity: 0.34,
    roughness: 0.06,
    metalness: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 1.4,
  });
  const suitMat = new THREE.MeshStandardMaterial({ color: '#152a33', roughness: 0.82, metalness: 0.02 });
  const vestMat = new THREE.MeshStandardMaterial({ color: '#ff6a2a', roughness: 0.6, metalness: 0.05 });
  const helmetMat = new THREE.MeshPhysicalMaterial({ color: '#f7f2e6', roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
  const visorMat = new THREE.MeshStandardMaterial({ color: '#081114', roughness: 0.08, metalness: 0.8 });

  const hull = new THREE.Mesh(buildHullGeometry(), hullMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  model.add(hull);

  const stripe = new THREE.Mesh(sideStripeGeometry(), white);
  stripe.castShadow = false;
  model.add(stripe);

  // seat
  const seat = new THREE.Mesh(new THREE.CapsuleGeometry(0.235, 0.86, 4, 14), seatMat);
  seat.scale.set(1.34, 1, 0.68);
  seat.rotation.x = Math.PI / 2;
  seat.position.set(0, 0.44, 0.42);
  seat.castShadow = true;
  model.add(seat);

  const seatTrim = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.018, 6, 22, Math.PI), orangeMat);
  seatTrim.rotation.set(0, 0, 0);
  seatTrim.scale.set(1.2, 1.5, 0.8);
  seatTrim.position.set(0, 0.6, 0.42);
  seatTrim.rotation.x = Math.PI / 2;
  seatTrim.rotation.z = Math.PI;
  model.add(seatTrim);

  // rear deck + nozzle
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.06, 0.44), white);
  rearDeck.position.set(0, 0.34, 1.4);
  rearDeck.castShadow = true;
  model.add(rearDeck);

  const transom = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.3, 0.035), orangeMat);
  transom.position.set(0, 0.18, 1.775);
  model.add(transom);

  const rearTrim = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.045, 0.04), white);
  rearTrim.position.set(0, 0.33, 1.782);
  model.add(rearTrim);

  const tailLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 10, 8),
    new THREE.MeshBasicMaterial({ color: '#ff3d1e' })
  );
  tailLight.scale.set(2.2, 0.6, 0.5);
  tailLight.position.set(0, 0.38, 1.795);
  model.add(tailLight);

  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 0.36), chrome);
    rail.position.set(s * 0.37, 0.37, 1.4);
    model.add(rail);
  }

  // transom wordmark
  const rearCanvas = document.createElement('canvas');
  rearCanvas.width = 256;
  rearCanvas.height = 96;
  const rg = rearCanvas.getContext('2d');
  rg.clearRect(0, 0, 256, 96);
  rg.fillStyle = 'rgba(255,255,255,0.95)';
  rg.font = '900 30px Arial, sans-serif';
  rg.textAlign = 'center';
  rg.textBaseline = 'middle';
  rg.fillText('TIDEBREAK', 128, 36);
  rg.fillStyle = 'rgba(255,255,255,0.75)';
  rg.font = '700 15px Arial, sans-serif';
  rg.fillText('R X - 9', 128, 68);
  const rearTex = new THREE.CanvasTexture(rearCanvas);
  rearTex.colorSpace = THREE.SRGBColorSpace;
  const rearDecal = new THREE.Mesh(
    new THREE.PlaneGeometry(0.6, 0.225),
    new THREE.MeshBasicMaterial({ map: rearTex, transparent: true, depthWrite: false })
  );
  rearDecal.position.set(0, 0.17, 1.795);
  model.add(rearDecal);

  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.28, 12), dark);
  nozzle.rotation.x = Math.PI / 2;
  nozzle.position.set(0, -0.04, 1.8);
  model.add(nozzle);
  const nozzleGlow = new THREE.Mesh(
    new THREE.CircleGeometry(0.115, 16),
    new THREE.MeshBasicMaterial({ color: '#ffb066', transparent: true, opacity: 0.9, side: THREE.DoubleSide })
  );
  nozzleGlow.position.set(0, -0.04, 1.945);
  nozzleGlow.rotation.y = Math.PI;
  model.add(nozzleGlow);

  // sponsons
  for (const s of [-1, 1]) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.17, 0.62), dark);
    sp.position.set(s * 0.6, -0.1, 0.88);
    sp.rotation.z = s * 0.16;
    sp.castShadow = true;
    model.add(sp);
  }

  // front cowl
  const cowl = new THREE.Mesh(new THREE.SphereGeometry(0.46, 18, 12), orangeMat);
  cowl.scale.set(1.02, 0.42, 1.08);
  cowl.position.set(0, 0.5, -0.82);
  cowl.castShadow = true;
  model.add(cowl);

  const headlight = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffe6bd' }));
  headlight.scale.set(1.4, 0.7, 0.5);
  headlight.position.set(0, 0.52, -1.28);
  model.add(headlight);

  // windshield
  const shieldGeo = new THREE.PlaneGeometry(0.62, 0.34, 6, 4);
  const sp = shieldGeo.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const y = sp.getY(i);
    sp.setZ(i, -Math.pow(x / 0.31, 2) * 0.06 + Math.pow((y + 0.17) / 0.34, 2) * 0.05);
  }
  shieldGeo.computeVertexNormals();
  const shield = new THREE.Mesh(shieldGeo, glassMat);
  shield.position.set(0, 0.83, -0.98);
  shield.rotation.x = 0.42;
  model.add(shield);

  const shieldRim = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.012, 5, 24), chrome);
  shieldRim.scale.set(1, 0.55, 1);
  shieldRim.position.set(0, 0.69, -1.02);
  shieldRim.rotation.x = 0.42;
  model.add(shieldRim);

  // handlebar column
  model.add(cylinderBetween(new THREE.Vector3(0, 0.46, -0.62), new THREE.Vector3(0, 0.96, -0.55), 0.045, dark));
  const bar = cylinderBetween(new THREE.Vector3(-0.4, 0.98, -0.55), new THREE.Vector3(0.4, 0.98, -0.55), 0.028, chrome, 10);
  model.add(bar);
  for (const s of [-1, 1]) {
    const grip = cylinderBetween(new THREE.Vector3(s * 0.31, 0.98, -0.55), new THREE.Vector3(s * 0.44, 0.98, -0.55), 0.047, dark, 10);
    model.add(grip);
    const mirrorStem = cylinderBetween(new THREE.Vector3(s * 0.37, 1.0, -0.56), new THREE.Vector3(s * 0.44, 1.14, -0.58), 0.012, chrome, 6);
    model.add(mirrorStem);
    const mirror = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), chrome);
    mirror.scale.set(1.4, 0.8, 0.35);
    mirror.position.set(s * 0.45, 1.16, -0.6);
    model.add(mirror);
  }

  // dash
  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.12), dark);
  dash.position.set(0, 0.82, -0.66);
  dash.rotation.x = 0.3;
  model.add(dash);

  // rider
  const rider = new THREE.Group();
  const hips = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), suitMat);
  hips.scale.set(1.2, 0.9, 1.1);
  hips.position.set(0, 0.64, 0.5);
  rider.add(hips);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.185, 0.46, 4, 12), suitMat);
  torso.position.set(0, 0.94, 0.27);
  torso.rotation.x = -0.46;
  rider.add(torso);

  const vest = new THREE.Mesh(new THREE.CapsuleGeometry(0.205, 0.3, 4, 12), vestMat);
  vest.position.set(0, 0.96, 0.25);
  vest.rotation.x = -0.46;
  vest.scale.set(1.02, 1, 0.94);
  rider.add(vest);

  const vestStripe = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.035, 0.02), new THREE.MeshStandardMaterial({ color: '#f3ead7', roughness: 0.5 }));
  vestStripe.position.set(0, 1.02, 0.11);
  vestStripe.rotation.x = -0.46;
  rider.add(vestStripe);

  const head = new THREE.Group();
  head.position.set(0, 1.34, 0.04);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), helmetMat);
  helmet.scale.set(1, 1.05, 1.06);
  head.add(helmet);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.172, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), visorMat);
  visor.rotation.x = Math.PI * 0.52;
  visor.position.set(0, 0.02, -0.025);
  visor.scale.set(1.01, 0.72, 1.01);
  head.add(visor);
  const helmetStripe = new THREE.Mesh(new THREE.TorusGeometry(0.171, 0.016, 5, 20), orangeMat);
  helmetStripe.rotation.x = Math.PI / 2;
  helmetStripe.position.y = 0.02;
  head.add(helmetStripe);
  rider.add(head);

  const shoulderL = new THREE.Vector3(-0.22, 1.13, 0.2);
  const shoulderR = new THREE.Vector3(0.22, 1.13, 0.2);
  const elbowL = new THREE.Vector3(-0.29, 0.99, -0.12);
  const elbowR = new THREE.Vector3(0.29, 0.99, -0.12);
  const handL = new THREE.Vector3(-0.33, 0.97, -0.52);
  const handR = new THREE.Vector3(0.33, 0.97, -0.52);
  rider.add(cylinderBetween(shoulderL, elbowL, 0.062, suitMat));
  rider.add(cylinderBetween(shoulderR, elbowR, 0.062, suitMat));
  rider.add(cylinderBetween(elbowL, handL, 0.052, suitMat));
  rider.add(cylinderBetween(elbowR, handR, 0.052, suitMat));

  const hipL = new THREE.Vector3(-0.16, 0.64, 0.48);
  const hipR = new THREE.Vector3(0.16, 0.64, 0.48);
  const kneeL = new THREE.Vector3(-0.28, 0.42, 0.06);
  const kneeR = new THREE.Vector3(0.28, 0.42, 0.06);
  rider.add(cylinderBetween(hipL, kneeL, 0.085, suitMat));
  rider.add(cylinderBetween(hipR, kneeR, 0.085, suitMat));
  rider.add(cylinderBetween(kneeL, new THREE.Vector3(-0.3, 0.26, -0.18), 0.075, suitMat));
  rider.add(cylinderBetween(kneeR, new THREE.Vector3(0.3, 0.26, -0.18), 0.075, suitMat));

  rider.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  model.add(rider);

  // side number decals
  const decalTex = numberTexture();
  const decalMat = new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  for (const s of [-1, 1]) {
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.25), decalMat);
    decal.position.set(s * 0.565, 0.17, 0.42);
    decal.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    model.add(decal);
  }

  model.traverse((o) => {
    if (o.isMesh && o !== shield) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  return { root, model, rider, head, nozzleGlow, shield };
}

export class JetSki {
  constructor(scene, start = new THREE.Vector3(0, 0, 176), yaw = 0) {
    const { root, model, rider, head, nozzleGlow, shield } = buildModel();
    this.root = root;
    this.model = model;
    this.rider = rider;
    this.head = head;
    this.nozzleGlow = nozzleGlow;
    this.shield = shield;
    scene.add(root);

    this.shadowGroup = new THREE.Group();
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTexture(),
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      color: '#000000',
    });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.scale.set(2.2, 4.6, 1);
    this.shadow.renderOrder = 3;
    this.shadowGroup.add(this.shadow);
    scene.add(this.shadowGroup);

    this.pos = start.clone();
    this.vel = new THREE.Vector3();
    this.yaw = yaw;
    this.yawRate = 0;
    this.vy = 0;
    this.pitch = 0;
    this.roll = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.boost = 1;
    this.boosting = false;
    this.throttle = 0;
    this.steer = 0;
    this.speed = 0;
    this.forwardAccel = 0;
    this.waterY = 0;
    this.airborne = false;
    this.impact = 0;
    this.landed = false;
    this.sprayLevel = 0;
    this.time = 0;

    this.start = start.clone();
    this.startYaw = yaw;
    this._surface = {};
    this._tmp = new THREE.Vector3();
    this._prev = new THREE.Vector3();
  }

  reset() {
    this.pos.copy(this.start);
    this.vel.set(0, 0, 0);
    this.yaw = this.startYaw;
    this.yawRate = 0;
    this.vy = 0;
    this.pitch = this.roll = 0;
    this.pitchVel = this.rollVel = 0;
    this.boost = 1;
    this.speed = 0;
    this.throttle = 0;
    this.steer = 0;
    this.forwardAccel = 0;
    this.sprayLevel = 0;
    this.boosting = false;
    this.impact = 0;
    this.landed = false;
    this.airborne = false;
  }

  get forward() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  update(dt, time, input) {
    this.time = time;
    const p = this.pos;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);

    const bowH = sampleWater(p.x + fx * 1.65, p.z + fz * 1.65, time, this._surface).height;
    const sternH = sampleWater(p.x - fx * 1.55, p.z - fz * 1.55, time, this._surface).height;
    const portH = sampleWater(p.x - rx * 0.62, p.z - rz * 0.62, time, this._surface).height;
    const starH = sampleWater(p.x + rx * 0.62, p.z + rz * 0.62, time, this._surface).height;
    const centerH = sampleWater(p.x, p.z, time, this._surface).height;

    const waveY = (bowH + sternH + portH + starH + centerH) / 5;
    this.waterY = waveY;

    let vF = this.vel.x * fx + this.vel.z * fz;
    let vL = this.vel.x * rx + this.vel.z * rz;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    this.speed = speed;

    const throttle = clamp(input.throttle || 0, -1, 1);
    const steer = clamp(input.steer || 0, -1, 1);
    this.throttle = throttle;
    this.steer = steer;

    const wantsBoost = Boolean(input.boost) && this.boost > 0.02 && throttle > 0.05;
    this.boosting = wantsBoost;
    if (wantsBoost) this.boost = clamp(this.boost - dt * 0.27, 0, 1);
    else this.boost = clamp(this.boost + dt * 0.095, 0, 1);

    // planing lift raises the hull as speed builds
    const plane = clamp(speed / 22, 0, 1);
    const targetY = waveY + 0.03 + plane * 0.11 + (this.boosting ? 0.035 : 0);
    const wasAir = this.airborne;
    const spring = 52;
    const damping = 9.6;
    this.vy += ((targetY - p.y) * spring - this.vy * damping) * dt;
    p.y += this.vy * dt;
    this.airborne = p.y > waveY + 0.22 && this.vy > -0.5;

    if (wasAir && !this.airborne && this.vy < -1.2) {
      this.landed = true;
      this.impact = Math.max(this.impact, Math.min(1.6, -this.vy * 0.35));
    }

    // propulsion
    let thrust;
    if (throttle > 0) thrust = throttle * (3350 + (this.boosting ? 2750 : 0));
    else thrust = throttle * 1150;

    let aF = thrust / MASS;
    aF -= 0.0165 * vF * Math.abs(vF) + 0.52 * vF;
    if (this.airborne) aF -= 0.35 * vF;

    // waves shove the hull down-slope: a crest under the bow pushes aft,
    // a crest under the starboard sponson pushes to port.
    const slopeF = (bowH - sternH) / 3.2;
    const slopeL = (starH - portH) / 1.35;
    if (!this.airborne) aF -= slopeF * 3.4;
    let aL = -vL * (this.airborne ? 0.6 : 3.1) - vL * Math.abs(vL) * 0.07;
    aL -= slopeL * (this.airborne ? 0.5 : 2.4);

    this.vel.x += (fx * aF + rx * aL) * dt;
    this.vel.z += (fz * aF + rz * aL) * dt;
    this.forwardAccel = aF;

    // steering: jetski needs thrust/flow to turn
    const authority = clamp(speed / 3.2, 0, 1);
    const targetYawRate = -steer * (0.16 + 0.047 * Math.min(speed, 28)) * authority * (this.boosting ? 1.12 : 1);
    this.yawRate = damp(this.yawRate, targetYawRate, 5.2, dt);
    this.yaw += this.yawRate * dt;

    const prevX = p.x;
    const prevZ = p.z;
    p.x += this.vel.x * dt;
    p.z += this.vel.z * dt;

    // shoreline collision — push back down the beach gradient
    const ground = terrainHeight(p.x, p.z);
    if (ground > -0.55) {
      p.x = prevX;
      p.z = prevZ;
      const n = terrainNormal(p.x, p.z);
      const vn = this.vel.x * n.x + this.vel.z * n.z;
      if (vn < 0) {
        this.vel.x -= 1.35 * vn * n.x;
        this.vel.z -= 1.35 * vn * n.z;
      }
      this.vel.multiplyScalar(0.78);
      this.impact = Math.max(this.impact, Math.min(1.2, speed * 0.05));
    }

    const radius = Math.hypot(p.x, p.z);
    if (radius > 400) {
      this.vel.x -= (p.x / radius) * 4 * dt * 10;
      this.vel.z -= (p.z / radius) * 4 * dt * 10;
    }

    // pitch / roll follow the actual wave surface, plus dynamic lean
    const pitchTarget =
      Math.atan2(bowH - sternH, 3.2) * 0.95 +
      clamp(aF * 0.011, -0.12, 0.16) -
      clamp(this.vy * 0.02, -0.08, 0.08);
    const rollTarget =
      Math.atan2(starH - portH, 1.35) * 0.8 +
      this.yawRate * Math.min(speed, 24) * 0.014 +
      steer * authority * 0.055;
    this.pitchVel += ((pitchTarget - this.pitch) * 24 - this.pitchVel * 8.2) * dt;
    this.rollVel += ((rollTarget - this.roll) * 26 - this.rollVel * 8.4) * dt;
    this.pitch = clamp(this.pitch + this.pitchVel * dt, -0.55, 0.55);
    this.roll = clamp(this.roll + this.rollVel * dt, -0.62, 0.62);

    this.sprayLevel = clamp(
      (speed / 24) * 0.85 + (this.boosting ? 0.35 : 0) + Math.max(0, throttle) * 0.12,
      0,
      1.5
    );
    this.impact = Math.max(0, this.impact - dt * 2.4);

    this.root.position.copy(p);
    this.root.rotation.y = this.yaw;
    this.model.rotation.x = this.pitch;
    this.model.rotation.z = this.roll;
    this.model.position.y = 0.02;

    this.shadowGroup.position.set(p.x, waveY + 0.06, p.z);
    this.shadowGroup.rotation.y = this.yaw;
    this.shadow.material.opacity = 0.58 - Math.min(0.22, speed * 0.008);

    // rider leans into the turn
    this.rider.rotation.z = -this.roll * 0.35;
    this.head.rotation.z = -this.roll * 0.2;
    this.rider.rotation.x = -clamp(throttle, 0, 1) * 0.06;

    this.nozzleGlow.material.opacity = this.boosting ? 1 : 0.28;
    this.nozzleGlow.scale.setScalar(this.boosting ? 1.25 + Math.sin(time * 40) * 0.12 : 1);
  }

  getWakePoints() {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const back = 1.55;
    return {
      left: new THREE.Vector3(this.pos.x - fx * back - rx * 0.5, this.waterY, this.pos.z - fz * back - rz * 0.5),
      right: new THREE.Vector3(this.pos.x - fx * back + rx * 0.5, this.waterY, this.pos.z - fz * back + rz * 0.5),
      center: new THREE.Vector3(this.pos.x - fx * back, this.waterY, this.pos.z - fz * back),
    };
  }

  getSprayOrigins() {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    return {
      bowL: new THREE.Vector3(this.pos.x + fx * 1.2 - rx * 0.4, this.pos.y - 0.12, this.pos.z + fz * 1.2 - rz * 0.4),
      bowR: new THREE.Vector3(this.pos.x + fx * 1.2 + rx * 0.4, this.pos.y - 0.12, this.pos.z + fz * 1.2 + rz * 0.4),
      sternL: new THREE.Vector3(this.pos.x - fx * 1.35 - rx * 0.42, this.pos.y - 0.05, this.pos.z - fz * 1.35 - rz * 0.42),
      sternR: new THREE.Vector3(this.pos.x - fx * 1.35 + rx * 0.42, this.pos.y - 0.05, this.pos.z - fz * 1.35 + rz * 0.42),
    };
  }
}
