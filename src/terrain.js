import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, smoothstep, lerp, fbm, ridge, mulberry32 } from './noise.js';
import { waveHeight } from './water.js';

export const WORLD = {
  shore: 128,
  mapExtent: 320,
  terrainSize: 470,
  waterSize: 820,
};

/**
 * Height of the island at a world position. Negative values are seabed.
 * The coastline sits around radius 100-155, with a soft beach and a
 * lagoon-like sand shelf before the deep drop-off.
 */
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const ang = Math.atan2(z, x);
  const warp =
    (fbm(x * 0.011 + 13.2, z * 0.011 - 7.4, 4, 3) - 0.5) * 42 +
    Math.sin(ang * 2.7 + 1.3) * 7 +
    Math.sin(ang * 5.1 - 0.6) * 3.2;
  const shore = WORLD.shore + warp;
  const d = shore - r;

  if (d >= 0) {
    const beach = smoothstep(0, 14, d);
    const inland = Math.pow(smoothstep(6, 112, d), 1.28);
    let h = beach * 1.35 + inland * 41 - 0.55;
    h += (fbm(x * 0.03, z * 0.03, 4, 11) - 0.5) * 10.5 * smoothstep(12, 46, d);
    h += (ridge(x * 0.017, z * 0.017, 3, 9) - 0.42) * 7.5 * smoothstep(24, 95, d);
    h += (fbm(x * 0.11, z * 0.11, 3, 29) - 0.5) * 1.6 * smoothstep(3, 18, d);
    return h;
  }

  const t = -d;
  let h = -0.55 - Math.pow(t, 0.84) * 0.33;
  h -= smoothstep(28, 155, t) * 17;
  h += (fbm(x * 0.055, z * 0.055, 2, 5) - 0.5) * 1.6 * smoothstep(3, 32, t);
  return h;
}

export function terrainNormal(x, z, eps = 0.7) {
  const hL = terrainHeight(x - eps, z);
  const hR = terrainHeight(x + eps, z);
  const hD = terrainHeight(x, z - eps);
  const hU = terrainHeight(x, z + eps);
  return new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize();
}

function makeNormalTexture(size, freq, seed, strength) {
  const data = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      h[y * size + x] = fbm(x * freq, y * freq, 4, seed);
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const d = h[((y - 1 + size) % size) * size + x];
      const u = h[((y + 1) % size) * size + x];
      let nx = (l - r) * strength;
      let ny = (d - u) * strength;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len;
      const i = (y * size + x) * 4;
      data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz / len * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Bakes the island height into a texture the water shader uses for depth/foam. */
export function createHeightTexture(size = 512) {
  const extent = WORLD.mapExtent;
  const data = new Uint8Array(size * size * 4);
  const heightMin = -46;
  const heightRange = 96;
  for (let j = 0; j < size; j++) {
    const z = -extent + ((j + 0.5) / size) * extent * 2;
    for (let i = 0; i < size; i++) {
      const x = -extent + ((i + 0.5) / size) * extent * 2;
      const h = terrainHeight(x, z);
      const v = Math.round(clamp((h - heightMin) / heightRange, 0, 1) * 255);
      const k = (j * size + i) * 4;
      data[k] = v;
      data[k + 1] = v;
      data[k + 2] = v;
      data[k + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, extent, heightMin, heightRange };
}

function buildTerrain(quality = {}) {
  const seg = quality.terrainSegments || 236;
  const geo = new THREE.PlaneGeometry(WORLD.terrainSize, WORLD.terrainSize, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, terrainHeight(x, z));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const normal = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const sandDry = new THREE.Color('#e6cfa0');
  const sandWet = new THREE.Color('#b99a6a');
  const sandUnder = new THREE.Color('#a58f62');
  const deepUnder = new THREE.Color('#33554e');
  const grassLight = new THREE.Color('#6e8a42');
  const grassDark = new THREE.Color('#3d5b2c');
  const rock = new THREE.Color('#726b5c');
  const rockDark = new THREE.Color('#4f4b42');
  const c = new THREE.Color();
  const g = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = pos.getY(i);
    const slope = 1 - clamp(normal.getY(i), 0, 1);
    const grain = fbm(x * 0.14 + 3, z * 0.14 - 2, 3, 71);
    const patch = fbm(x * 0.025, z * 0.025, 3, 5);

    c.copy(sandDry);
    c.lerp(sandWet, smoothstep(2.6, 0.25, h));
    c.lerp(sandUnder, smoothstep(0.1, -2.2, h));
    c.lerp(deepUnder, smoothstep(-5, -24, h));

    const grassMask = smoothstep(2.8, 6.5, h) * (1 - smoothstep(0.42, 0.68, slope));
    g.copy(grassDark).lerp(grassLight, clamp(patch * 1.35 - 0.1, 0, 1));
    g.offsetHSL((grain - 0.5) * 0.025, (grain - 0.5) * 0.08, (grain - 0.5) * 0.05);
    c.lerp(g, grassMask);

    const rockMask = clamp(smoothstep(0.38, 0.62, slope) * 0.85 + smoothstep(26, 39, h) * 0.35, 0, 1);
    g.copy(rockDark).lerp(rock, grain);
    c.lerp(g, rockMask * (h > 1.2 ? 1 : 0.15));

    const beachGrain = (grain - 0.5) * 0.06;
    c.offsetHSL(0, 0, beachGrain * (1 - grassMask));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const normalMap = makeNormalTexture(128, 0.06, 12, 2.4);
  normalMap.repeat.set(90, 90);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.0,
    normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    envMapIntensity: 0.45,
    dithering: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

/* ------------------------------- palms ------------------------------- */

function taperedTrunk(height, lean, seed) {
  const geo = new THREE.CylinderGeometry(0.27, 0.44, height, 7, 9, true);
  geo.translate(0, height / 2, 0);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const base = new THREE.Color('#5c432c');
  const light = new THREE.Color('#8a6a45');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = clamp(y / height, 0, 1);
    const taper = 1 - 0.34 * t;
    let x = pos.getX(i) * taper;
    let z = pos.getZ(i) * taper;
    x += lean.x * t * t * height;
    z += lean.z * t * t * height;
    // gentle organic wobble
    x += Math.sin(t * 7 + seed) * 0.05 * t;
    z += Math.cos(t * 6 + seed) * 0.05 * t;
    pos.setXYZ(i, x, y, z);
    c.copy(base).lerp(light, t * 0.7 + fbm(x * 3, y * 1.5, 2, seed) * 0.18);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function frondGeometry(len, droop, rise, width, colorA, colorB, seed) {
  const segments = 10;
  const pos = [];
  const col = [];
  const uv = [];
  const idx = [];
  const c = new THREE.Color();
  let vi = 0;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = t * len;
    const y = rise * t * len - droop * t * t * len;
    const w = width * Math.sin(Math.PI * Math.min(1, t * 1.12)) * (1 - t * 0.2) * (0.78 + 0.22 * Math.sin(i * 2.3 + seed));
    // two vertices: spine left/right edge
    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? -1 : 1;
      pos.push(x, y - Math.abs(w) * 0.14, sign * w);
      const k = 0.55 + 0.45 * Math.sin(Math.PI * t);
      c.copy(colorA).lerp(colorB, clamp(k + (s === 0 ? 0.06 : -0.04), 0, 1));
      col.push(c.r, c.g, c.b);
      uv.push(t, s);
      vi++;
    }
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildPalms(seed = 21) {
  const rng = mulberry32(seed);
  const trunkGeos = [];
  const frondGeos = [];
  const nutGeos = [];
  const placed = [];
  let attempts = 0;
  while (placed.length < 38 && attempts < 600) {
    attempts++;
    const a = rng() * Math.PI * 2;
    const r = 26 + Math.sqrt(rng()) * 84;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = terrainHeight(x, z);
    if (h < 2.1 || h > 24) continue;
    const n = terrainNormal(x, z);
    if (n.y < 0.82) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 7)) continue;
    placed.push({ x, z, h, r });
  }

  for (let p = 0; p < placed.length; p++) {
    const { x, z, h } = placed[p];
    const height = 6.5 + rng() * 6.5;
    const leanAng = rng() * Math.PI * 2;
    const leanAmt = 0.1 + rng() * 0.26;
    const lean = new THREE.Vector3(Math.cos(leanAng) * leanAmt, 0, Math.sin(leanAng) * leanAmt);
    const trunk = taperedTrunk(height, lean, p * 3.7);
    trunk.translate(x, h - 0.15, z);
    trunkGeos.push(trunk);

    const crown = new THREE.Vector3(x + lean.x * height, h - 0.15 + height, z + lean.z * height);
    const frondCount = 8 + Math.floor(rng() * 3);
    const leafA = new THREE.Color().setHSL(0.24 + rng() * 0.035, 0.42 + rng() * 0.14, 0.24 + rng() * 0.06);
    const leafB = new THREE.Color().setHSL(0.2 + rng() * 0.05, 0.5, 0.4 + rng() * 0.06);
    for (let f = 0; f < frondCount; f++) {
      const ang = (f / frondCount) * Math.PI * 2 + rng() * 0.5;
      const len = 3.1 + rng() * 1.7;
      const geo = frondGeometry(len, 1.15 + rng() * 0.4, 0.72 + rng() * 0.4, 0.52 + rng() * 0.18, leafA, leafB, p * 5 + f);
      const m = new THREE.Matrix4();
      m.makeRotationY(ang);
      m.setPosition(crown.x, crown.y, crown.z);
      geo.applyMatrix4(m);
      frondGeos.push(geo);
    }
    // crown core
    const crownGeo = new THREE.IcosahedronGeometry(0.42, 1);
    crownGeo.translate(crown.x, crown.y - 0.1, crown.z);
    const cc = new Float32Array(crownGeo.attributes.position.count * 3);
    const crownColor = new THREE.Color('#4b5c28');
    for (let i = 0; i < crownGeo.attributes.position.count; i++) {
      cc[i * 3] = crownColor.r; cc[i * 3 + 1] = crownColor.g; cc[i * 3 + 2] = crownColor.b;
    }
    crownGeo.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    nutGeos.push(crownGeo);

    for (let n = 0; n < 3; n++) {
      const nut = new THREE.IcosahedronGeometry(0.17 + rng() * 0.05, 1);
      const a = rng() * Math.PI * 2;
      nut.translate(crown.x + Math.cos(a) * 0.35, crown.y - 0.35 - rng() * 0.15, crown.z + Math.sin(a) * 0.35);
      const nc = new Float32Array(nut.attributes.position.count * 3);
      const ncColor = new THREE.Color('#4a3520');
      for (let i = 0; i < nut.attributes.position.count; i++) {
        nc[i * 3] = ncColor.r; nc[i * 3 + 1] = ncColor.g; nc[i * 3 + 2] = ncColor.b;
      }
      nut.setAttribute('color', new THREE.BufferAttribute(nc, 3));
      nutGeos.push(nut);
    }
  }

  const matTrunk = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 0.4 });
  const matLeaf = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.5,
  });
  const matNut = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, envMapIntensity: 0.3 });

  const group = new THREE.Group();
  const trunkMesh = new THREE.Mesh(mergeGeometries(trunkGeos, false), matTrunk);
  const leafMesh = new THREE.Mesh(mergeGeometries(frondGeos, false), matLeaf);
  const nutMesh = new THREE.Mesh(mergeGeometries(nutGeos, false), matNut);
  for (const m of [trunkMesh, leafMesh, nutMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  leafMesh.castShadow = true;
  return { group, count: placed.length };
}

/* ------------------------------- rocks ------------------------------- */

function buildRocks(seed = 77) {
  const rng = mulberry32(seed);
  const geos = [];
  for (let i = 0; i < 26; i++) {
    const a = rng() * Math.PI * 2;
    const r = 92 + rng() * 68;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = terrainHeight(x, z);
    if (h < -2.4 || h > 4.5) continue;
    const geo = new THREE.IcosahedronGeometry(1, 2);
    const pos = geo.attributes.position;
    const scale = 0.7 + rng() * 2.1;
    const colors = new Float32Array(pos.count * 3);
    const cA = new THREE.Color('#4c4a42');
    const cB = new THREE.Color('#8a8172');
    const c = new THREE.Color();
    for (let v = 0; v < pos.count; v++) {
      let vx = pos.getX(v);
      let vy = pos.getY(v);
      let vz = pos.getZ(v);
      const n = fbm(vx * 1.8 + i, vz * 1.8, 3, 4);
      const d = 0.75 + n * 0.55;
      vx *= d; vy *= d * 0.75; vz *= d;
      pos.setXYZ(v, vx, vy, vz);
      c.copy(cA).lerp(cB, clamp(n * 1.2, 0, 1));
      colors[v * 3] = c.r; colors[v * 3 + 1] = c.g; colors[v * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geo.scale(scale, scale * (0.55 + rng() * 0.5), scale);
    geo.rotateY(rng() * Math.PI);
    geo.translate(x, h + scale * 0.1, z);
    geos.push(geo);
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.5, flatShading: false });
  if (geos.length === 0) {
    const g = new THREE.IcosahedronGeometry(1.4, 1);
    const cc = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i++) { cc[i * 3] = 0.24; cc[i * 3 + 1] = 0.23; cc[i * 3 + 2] = 0.2; }
    g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    g.computeVertexNormals();
    g.translate(0, 0.2, 130);
    geos.push(g);
  }
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* --------------------------- distant islands --------------------------- */

function buildDistantIslands(seed = 303) {
  const rng = mulberry32(seed);
  const geos = [];
  const specs = [
    { a: -0.55, r: 610, s: 150, h: 52 },
    { a: 0.42, r: 780, s: 210, h: 74 },
    { a: 1.55, r: 700, s: 180, h: 40 },
    { a: 2.55, r: 900, s: 260, h: 66 },
    { a: -1.5, r: 860, s: 240, h: 58 },
  ];
  for (let k = 0; k < specs.length; k++) {
    const sp = specs[k];
    const cx = Math.cos(sp.a) * sp.r;
    const cz = Math.sin(sp.a) * sp.r;
    const geo = new THREE.PlaneGeometry(sp.s, sp.s, 34, 34);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cA = new THREE.Color('#3c5a4b');
    const cB = new THREE.Color('#6d7f65');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rr = Math.hypot(px, pz) / (sp.s * 0.5);
      const hill = Math.max(0, 1 - rr * rr);
      let y = Math.pow(hill, 1.35) * sp.h;
      y += (fbm(px * 0.03 + k * 9, pz * 0.03, 4, k) - 0.5) * sp.h * 0.35 * hill;
      y -= 5;
      pos.setY(i, y);
      c.copy(cA).lerp(cB, clamp(y / sp.h + 0.25, 0, 1));
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geo.translate(cx, 0, cz);
    geos.push(geo);
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  return mesh;
}

/* ------------------------------- buoys ------------------------------- */

export function buildBuoys() {
  const group = new THREE.Group();
  const buoys = [];
  const rng = mulberry32(404);
  const matRed = new THREE.MeshStandardMaterial({ color: '#c9382a', roughness: 0.55, metalness: 0.1 });
  const matWhite = new THREE.MeshStandardMaterial({ color: '#e9e2d1', roughness: 0.5, metalness: 0.1 });
  const matDark = new THREE.MeshStandardMaterial({ color: '#22292c', roughness: 0.6, metalness: 0.3 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rng() * 0.3;
    const r = 78 + rng() * 28;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const b = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.7, 10), matRed);
    body.position.y = 0.18;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.16, 10), matWhite);
    band.position.y = 0.34;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.32, 10), matRed);
    cap.position.y = 0.7;
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd9a0' }));
    lamp.position.y = 0.9;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 10), matDark);
    base.position.y = -0.16;
    for (const m of [body, band, cap, base]) { m.castShadow = true; }
    b.add(body, band, cap, lamp, base);
    b.position.set(x, 0, z);
    b.userData.phase = rng() * Math.PI * 2;
    group.add(b);
    buoys.push(b);
  }
  return { group, buoys };
}

/* ------------------------------- world ------------------------------- */

export function createWorld(scene, quality = {}) {
  const group = new THREE.Group();
  const terrain = buildTerrain(quality);
  group.add(terrain);

  const palms = buildPalms();
  group.add(palms.group);

  const rocks = buildRocks();
  group.add(rocks);

  const islands = buildDistantIslands();
  group.add(islands);

  const buoys = buildBuoys();
  group.add(buoys.group);

  scene.add(group);

  const height = createHeightTexture(quality.heightTexture || 512);

  function update(time) {
    for (const b of buoys.buoys) {
      const p = b.userData.phase;
      const surf = waveHeight(b.position.x, b.position.z, time);
      b.position.y = surf + Math.sin(time * 0.9 + p) * 0.1 + Math.sin(time * 1.7 + p * 2) * 0.04;
      b.rotation.z = Math.sin(time * 0.7 + p) * 0.08;
      b.rotation.x = Math.cos(time * 0.8 + p) * 0.06;
    }
  }

  return { group, terrain, palms, rocks, islands, buoys, height, update };
}

export function coastRadiusAt(angle) {
  for (let r = 40; r < 240; r += 1) {
    const h = terrainHeight(Math.cos(angle) * r, Math.sin(angle) * r);
    if (h < 0.15) return r;
  }
  return 160;
}
