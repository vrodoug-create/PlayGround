import * as THREE from 'three';
import { fbm } from './noise.js';

/**
 * Shared Gerstner swell definition. The GPU displaces vertices with the exact
 * same numbers the CPU uses to float the jetski, so physics and visuals agree.
 */
export const WAVES = [
  { dir: [0.94, 0.34], amp: 0.44, len: 31.0, steep: 0.62, phase: 0.0 },
  { dir: [0.62, 0.78], amp: 0.27, len: 17.0, steep: 0.55, phase: 1.9 },
  { dir: [-0.36, 0.93], amp: 0.15, len: 9.5, steep: 0.5, phase: 4.3 },
  { dir: [0.18, 0.98], amp: 0.075, len: 5.6, steep: 0.45, phase: 2.1 },
].map((w) => {
  const l = Math.hypot(w.dir[0], w.dir[1]);
  const k = (Math.PI * 2) / w.len;
  return {
    ...w,
    dx: w.dir[0] / l,
    dz: w.dir[1] / l,
    k,
    omega: Math.sqrt(9.8 * k),
  };
});

const TWO_PI = Math.PI * 2;

/** Vertical Gerstner height at a world x/z (iteratively inverts horizontal drift). */
export function waveHeight(x, z, time) {
  let qx = x;
  let qz = z;
  for (let it = 0; it < 2; it++) {
    let dx = 0;
    let dz = 0;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      const theta = w.k * (w.dx * qx + w.dz * qz) - w.omega * time + w.phase;
      const c = Math.cos(theta);
      dx += w.steep * w.amp * w.dx * c;
      dz += w.steep * w.amp * w.dz * c;
    }
    qx = x - dx;
    qz = z - dz;
  }
  let y = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    const theta = w.k * (w.dx * qx + w.dz * qz) - w.omega * time + w.phase;
    y += w.amp * Math.sin(theta);
  }
  return y;
}

/** Surface height and an approximate normal at a world position. */
export function sampleWater(x, z, time, out = {}) {
  const e = 0.65;
  const h = waveHeight(x, z, time);
  const hx = waveHeight(x + e, z, time);
  const hz = waveHeight(x, z + e, time);
  out.height = h;
  out.nx = h - hx;
  out.nz = h - hz;
  out.ny = e;
  const l = Math.hypot(out.nx, out.ny, out.nz) || 1;
  out.nx /= l; out.ny /= l; out.nz /= l;
  return out;
}

const waveBlock = WAVES.map((w) => {
  return `  {
    float theta = ${w.k.toFixed(6)} * dot(vec2(${w.dx.toFixed(5)}, ${w.dz.toFixed(5)}), q) - ${w.omega.toFixed(5)} * uTime + ${w.phase.toFixed(4)};
    float a = ${w.amp.toFixed(4)} * uAmp * fade;
    float c = cos(theta);
    float s = sin(theta);
    pos.x += ${w.steep.toFixed(3)} * a * ${w.dx.toFixed(5)} * c;
    pos.z += ${w.steep.toFixed(3)} * a * ${w.dz.toFixed(5)} * c;
    pos.y += a * s;
    tangent.x -= ${w.steep.toFixed(3)} * a * ${w.k.toFixed(6)} * ${(w.dx * w.dx).toFixed(6)} * s;
    tangent.y += a * ${w.k.toFixed(6)} * ${w.dx.toFixed(5)} * c;
    tangent.z -= ${w.steep.toFixed(3)} * a * ${w.k.toFixed(6)} * ${(w.dx * w.dz).toFixed(6)} * s;
    binormal.x -= ${w.steep.toFixed(3)} * a * ${w.k.toFixed(6)} * ${(w.dx * w.dz).toFixed(6)} * s;
    binormal.y += a * ${w.k.toFixed(6)} * ${w.dz.toFixed(5)} * c;
    binormal.z -= ${w.steep.toFixed(3)} * a * ${w.k.toFixed(6)} * ${(w.dz * w.dz).toFixed(6)} * s;
  }`;
}).join('\n');

const waterVert = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uAmp;
  uniform mat4 uTextureMatrix;
  varying vec3 vWorld;
  varying vec3 vNrm;
  varying float vCrest;
  varying vec4 vRefl;
  varying float vEdge;

  void main() {
    vec3 pos = position;
    vec2 q = pos.xz;
    vec3 tangent = vec3(1.0, 0.0, 0.0);
    vec3 binormal = vec3(0.0, 0.0, 1.0);

    float radial = length(pos.xz);
    float fade = 1.0 - smoothstep(330.0, 420.0, radial);
    vEdge = fade;

${waveBlock}

    vWorld = pos;
    vNrm = normalize(cross(binormal, tangent));
    vCrest = pos.y / max(uAmp, 0.001);
    vRefl = uTextureMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
  }
`;

const waterFrag = /* glsl */ `
  precision highp float;
  uniform sampler2D uReflection;
  uniform sampler2D uHeightTex;
  uniform sampler2D uNormalTex;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSand;
  uniform vec3 uFogColor;
  uniform vec3 uHorizon;
  uniform float uFogDensity;
  uniform float uTime;
  uniform float uReflect;
  uniform float uDetail;
  uniform float uLow;
  uniform float uMapExtent;
  uniform float uHeightMin;
  uniform float uHeightRange;
  uniform vec3 uBoatPos;
  uniform float uBoatSpeed;
  varying vec3 vWorld;
  varying vec3 vNrm;
  varying float vCrest;
  varying vec4 vRefl;
  varying float vEdge;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 V = normalize(cameraPosition - vWorld);

    vec2 huv = vWorld.xz / (uMapExtent * 2.0) + 0.5;
    float bed = uHeightMin + texture2D(uHeightTex, clamp(huv, vec2(0.0015), vec2(0.9985))).r * uHeightRange;
    float depth = max(0.0, -bed);

    // two scrolling detail normal maps
    vec2 uvA = vWorld.xz * 0.068 + uTime * vec2(0.010, 0.016);
    vec2 uvB = vWorld.xz * 0.157 - uTime * vec2(0.017, 0.009);
    vec3 nA = texture2D(uNormalTex, uvA).xyz * 2.0 - 1.0;
    vec3 nB = texture2D(uNormalTex, uvB).xyz * 2.0 - 1.0;
    vec2 dN = (nA.xy + nB.xy) * 0.5 * uDetail;
    vec3 N = normalize(vNrm + vec3(dN.x, 0.0, dN.y));

    // base water body
    vec3 waterCol = mix(uShallow * 0.82, uDeep, smoothstep(1.0, 17.0, depth));
    waterCol += uShallow * 0.22 * smoothstep(0.0, 1.8, depth) * (1.0 - smoothstep(1.8, 5.0, depth));

    // planar reflection, distorted by the ripples
    vec2 ruv = vRefl.xy / max(vRefl.w, 0.0001);
    vec2 distort = N.xz * (0.042 + 0.018 * (1.0 - smoothstep(0.0, 4.0, depth)));
    ruv = clamp(ruv + distort, vec2(0.002), vec2(0.998));
    vec3 refl = texture2D(uReflection, ruv).rgb;
    refl *= vec3(0.80, 0.90, 1.02);

    float fres = 0.025 + 0.975 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
    fres = clamp(fres, 0.0, 0.94);

    // sun glitter
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);
    float nh = max(dot(N, H), 0.0);
    float spec = pow(nh, 460.0) * 8.0 + pow(nh, 60.0) * 0.22 + pow(nh, 12.0) * 0.02;

    vec3 col = mix(waterCol, refl, fres * uReflect);
    col += uSunColor * spec;

    // ---- foam ----
    float fn = fbm2(vWorld.xz * 0.42 + vec2(uTime * 0.20, -uTime * 0.16));
    float fn2 = fn;
    if (uLow < 0.5) {
      fn2 = fbm2(vWorld.xz * 1.35 - vec2(uTime * 0.34, uTime * 0.22));
    }
    float shoreBand = 1.0 - smoothstep(0.15, 1.35, depth + (fn - 0.5) * 0.55);
    float shoreFoam = shoreBand * smoothstep(0.30, 0.72, fn * 0.72 + fn2 * 0.48);
    float crestFoam = smoothstep(0.62, 1.05, vCrest + (fn2 - 0.5) * 0.32) * 0.38;
    crestFoam *= smoothstep(1.5, 3.5, depth);

    float bd = length(vWorld.xz - uBoatPos.xz);
    float bowFoam = smoothstep(4.5, 1.0, bd) * smoothstep(2.0, 12.0, uBoatSpeed) * 0.30;
    bowFoam *= 0.55 + fn2 * 0.6;

    float foam = clamp(shoreFoam * 0.95 + crestFoam + bowFoam, 0.0, 0.92);
    foam *= smoothstep(0.2, 0.55, vEdge + 0.4);

    vec3 foamCol = vec3(0.90, 0.955, 0.97) * (0.72 + 0.38 * max(dot(N, L), 0.0));
    col = mix(col, foamCol, foam);

    float alpha = mix(0.34, 0.972, smoothstep(0.15, 6.0, depth));
    alpha = clamp(alpha + foam * 0.8, 0.0, 1.0);

    // aerial perspective, matched to the scene fog
    float dist = length(cameraPosition - vWorld);
    float fogF = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    col = mix(col, uFogColor, fogF);

    // faint horizon sheen at the far edge of the tessellated water
    col += uHorizon * 0.06 * (1.0 - vEdge);

    gl_FragColor = vec4(col, alpha);
  }
`;

function makeWaterNormalTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      h[y * size + x] =
        fbm(u * 9, v * 9, 4, 2) * 0.65 +
        fbm(u * 21 + 7, v * 21, 3, 9) * 0.35;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const d = h[((y - 1 + size) % size) * size + x];
      const u = h[((y + 1) % size) * size + x];
      let nx = (l - r) * 5.0;
      let ny = (d - u) * 5.0;
      const nz = 1.0;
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

export function createWater(scene, heightData, sky, quality) {
  const normalTex = makeWaterNormalTexture(256);

  const uniforms = {
    uTime: { value: 0 },
    uAmp: { value: 1.0 },
    uTextureMatrix: { value: new THREE.Matrix4() },
    uReflection: { value: null },
    uHeightTex: { value: heightData.texture },
    uNormalTex: { value: normalTex },
    uSunDir: { value: sky.sunDir.clone() },
    uSunColor: { value: new THREE.Color('#ffd9ac') },
    uDeep: { value: new THREE.Color('#083142') },
    uShallow: { value: new THREE.Color('#23bdb4') },
    uSand: { value: new THREE.Color('#cbb283') },
    uFogColor: { value: scene.fog.color.clone() },
    uHorizon: { value: new THREE.Color('#e6ab7c') },
    uFogDensity: { value: scene.fog.density },
    uReflect: { value: quality.reflectionStrength },
    uDetail: { value: quality.waterDetail },
    uLow: { value: quality.software ? 1 : 0 },
    uMapExtent: { value: heightData.extent },
    uHeightMin: { value: heightData.heightMin },
    uHeightRange: { value: heightData.heightRange },
    uBoatPos: { value: new THREE.Vector3() },
    uBoatSpeed: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: waterVert,
    fragmentShader: waterFrag,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });

  const segs = quality.waterSegments;
  const geo = new THREE.PlaneGeometry(900, 900, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(geo, material);
  water.frustumCulled = false;
  water.renderOrder = 2;
  water.receiveShadow = false;
  water.castShadow = false;
  scene.add(water);

  // Far ocean ring, fake-reflected to meet the horizon.
  const ringGeo = new THREE.RingGeometry(430, 4600, 96, 1);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.ShaderMaterial({
    uniforms: {
      uDeep: { value: new THREE.Color('#0a2c3c') },
      uHorizon: { value: new THREE.Color('#e6ab7c') },
      uFogColor: { value: scene.fog.color.clone() },
      uFogDensity: { value: scene.fog.density },
      uSunDir: { value: sky.sunDir.clone() },
      uSunColor: { value: new THREE.Color('#ffd9ac') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uDeep;
      uniform vec3 uHorizon;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vWorld;
      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
        vec3 col = mix(uDeep, uHorizon, fres * 0.78);
        float sd = max(dot(-V, normalize(uSunDir)), 0.0);
        col += uSunColor * pow(sd, 80.0) * 0.35;
        float dist = length(cameraPosition - vWorld);
        float fogF = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, fogF);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: true,
    fog: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = -0.08;
  ring.renderOrder = 1;
  scene.add(ring);

  const reflectionRT = new THREE.WebGLRenderTarget(512, 512, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    generateMipmaps: false,
  });
  reflectionRT.texture.name = 'water-reflection';
  uniforms.uReflection.value = reflectionRT.texture;

  const virtualCamera = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();
  const reflectorPlane = new THREE.Plane();
  const normal = new THREE.Vector3();
  const reflectorWorldPosition = new THREE.Vector3();
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3(0, 0, -1);
  const clipPlane = new THREE.Vector4();
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const q = new THREE.Vector4();

  function renderReflection(renderer, sceneRef, camera) {
    if (!camera) return;
    if (camera.position.y < 0.15) return;

    water.visible = false;
    ring.visible = false;

    reflectorWorldPosition.set(0, 0, 0);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);

    normal.set(0, 1, 0);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    if (view.dot(normal) > 0) {
      water.visible = true;
      ring.visible = true;
      return;
    }
    view.reflect(normal).negate();
    view.add(reflectorWorldPosition);

    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
    target.subVectors(reflectorWorldPosition, lookAtPosition);
    target.reflect(normal).negate();
    target.add(reflectorWorldPosition);

    virtualCamera.position.copy(view);
    virtualCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
    virtualCamera.lookAt(target);
    virtualCamera.far = camera.far;
    virtualCamera.near = camera.near;
    virtualCamera.fov = camera.fov;
    virtualCamera.aspect = camera.aspect;
    virtualCamera.updateMatrixWorld();
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    textureMatrix.multiply(virtualCamera.projectionMatrix);
    textureMatrix.multiply(virtualCamera.matrixWorldInverse);

    reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
    clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);

    const projectionMatrix = virtualCamera.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + projectionMatrix.elements[8]) / projectionMatrix.elements[0];
    q.y = (Math.sign(clipPlane.y) + projectionMatrix.elements[9]) / projectionMatrix.elements[5];
    q.z = -1.0;
    q.w = (1.0 + projectionMatrix.elements[10]) / projectionMatrix.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
    projectionMatrix.elements[2] = clipPlane.x;
    projectionMatrix.elements[6] = clipPlane.y;
    projectionMatrix.elements[10] = clipPlane.z + 1.0 - 0.003;
    projectionMatrix.elements[14] = clipPlane.w;

    uniforms.uTextureMatrix.value.copy(textureMatrix);

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(reflectionRT);
    renderer.clear(true, true, true);
    renderer.render(sceneRef, virtualCamera);
    renderer.setRenderTarget(prevTarget);

    water.visible = true;
    ring.visible = true;
  }

  function setSize(width, height) {
    const scale = quality.reflectionScale;
    const w = Math.max(128, Math.floor(width * scale));
    const h = Math.max(128, Math.floor(height * scale));
    reflectionRT.setSize(w, h);
  }

  function update(time, boatPos, boatSpeed) {
    uniforms.uTime.value = time;
    if (boatPos) uniforms.uBoatPos.value.copy(boatPos);
    uniforms.uBoatSpeed.value = boatSpeed || 0;
  }

  return {
    water,
    ring,
    material,
    uniforms,
    reflectionRT,
    renderReflection,
    setSize,
    update,
  };
}
