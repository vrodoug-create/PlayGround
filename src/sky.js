import * as THREE from 'three';

const skyVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const skyFrag = /* glsl */ `
  precision highp float;
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudDark;
  uniform float uTime;
  uniform float uClouds;
  varying vec3 vDir;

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
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = m * p;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -1.0, 1.0);
    float up = pow(max(h, 0.0), 0.46);
    vec3 col = mix(uHorizon, uZenith, up);

    // low warm haze hugging the horizon
    col += uSunColor * 0.06 * pow(1.0 - max(h, 0.0), 7.0);

    float sd = max(dot(dir, uSunDir), 0.0);

    // broad golden scattering around the sun
    col += uSunColor * pow(sd, 5.0) * 0.20;
    col += uSunColor * pow(sd, 42.0) * 0.38;

    // sun disc + tight halo (HDR, bloom picks this up)
    float disc = smoothstep(0.99955, 0.99978, sd);
    col += uSunColor * disc * 9.0;
    col += uSunColor * pow(sd, 900.0) * 2.4;

    // procedural cloud deck
    if (uClouds > 0.5 && h > 0.015) {
      vec2 cuv = dir.xz / (dir.y + 0.10) * 1.15;
      cuv += vec2(uTime * 0.0035, uTime * 0.0012);
      float n = fbm(cuv * 0.55);
      float n2 = fbm(cuv * 1.7 + 13.0);
      float cl = smoothstep(0.48, 0.78, n * 0.78 + n2 * 0.34);
      float band = smoothstep(0.015, 0.14, h) * (1.0 - smoothstep(0.5, 0.92, h));
      float lit = pow(sd, 2.4) * 0.85 + 0.22;
      vec3 cloudCol = mix(uCloudDark, uCloudLit, lit);
      cloudCol += uSunColor * pow(sd, 12.0) * 0.28;
      col = mix(col, cloudCol, cl * band * 0.82);
    } else if (uClouds > 0.1 && h > 0.02) {
      // cheap cloud pass for software / low-end GPUs
      vec2 cuv = dir.xz / (dir.y + 0.12) * 0.85 + vec2(uTime * 0.002, 0.0);
      float cl = noise(cuv) * 0.6 + noise(cuv * 2.7 + 9.0) * 0.4;
      cl = smoothstep(0.52, 0.78, cl);
      float band = smoothstep(0.02, 0.16, h) * (1.0 - smoothstep(0.55, 0.95, h));
      vec3 cloudCol = mix(uCloudDark, uCloudLit, pow(sd, 2.0) * 0.8 + 0.25);
      col = mix(col, cloudCol, cl * band * 0.6);
    }

    // subtle high cirrus
    if (uClouds > 0.5 && h > 0.1) {
      vec2 civ = dir.xz / (dir.y + 0.35) * 2.6;
      float c = fbm(civ + vec2(uTime * 0.004, 0.0));
      float cir = smoothstep(0.62, 0.82, c) * smoothstep(0.08, 0.3, h) * 0.18;
      col = mix(col, uCloudLit * 0.9, cir);
    }

    // deep ocean-side falloff below the horizon
    col = mix(col, uHorizon * 0.34, smoothstep(0.0, -0.22, h));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createSky(renderer, scene, quality) {
  const sunDir = new THREE.Vector3(-0.42, 0.205, -0.88).normalize();

  const uniforms = {
    uSunDir: { value: sunDir },
    uZenith: { value: new THREE.Color('#25567f') },
    uHorizon: { value: new THREE.Color('#ff9d63') },
    uSunColor: { value: new THREE.Color('#ffc48a') },
    uCloudLit: { value: new THREE.Color('#ffc196') },
    uCloudDark: { value: new THREE.Color('#5d6f8c') },
    uTime: { value: 0 },
    uClouds: { value: quality.clouds ?? 1 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: skyVert,
    fragmentShader: skyFrag,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });

  const geo = new THREE.SphereGeometry(4200, quality.software ? 32 : 48, quality.software ? 20 : 32);
  const sky = new THREE.Mesh(geo, material);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  scene.add(sky);

  // Environment lighting captured from the sky itself.
  if (quality.software) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#1e4d78');
    grad.addColorStop(0.45, '#7d9db8');
    grad.addColorStop(0.56, '#ffbd83');
    grad.addColorStop(0.62, '#d18a5e');
    grad.addColorStop(1, '#2b3a3a');
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 256);
    const sunU = (Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2) + 0.5) * 512;
    const sunV = (1 - (Math.asin(sunDir.y) / Math.PI + 0.5)) * 256;
    const sg = g.createRadialGradient(sunU, sunV, 0, sunU, sunV, 90);
    sg.addColorStop(0, 'rgba(255,240,210,1)');
    sg.addColorStop(0.2, 'rgba(255,190,130,0.85)');
    sg.addColorStop(1, 'rgba(255,150,80,0)');
    g.fillStyle = sg;
    g.fillRect(0, 0, 512, 256);
    const envTex = new THREE.CanvasTexture(c);
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    envTex.colorSpace = THREE.SRGBColorSpace;
    scene.environment = envTex;
    scene.environmentIntensity = 0.6;
  } else {
    const envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(geo, material);
    envSky.frustumCulled = false;
    envScene.add(envSky);
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromScene(envScene, 0.02, 1, 8000);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.72;
    pmrem.dispose();
  }

  scene.fog = new THREE.FogExp2(new THREE.Color('#d1936c'), 0.0017);

  const sun = new THREE.DirectionalLight(new THREE.Color('#ffd2a6'), 3.4);
  sun.position.copy(sunDir).multiplyScalar(320);
  sun.castShadow = true;
  sun.shadow.mapSize.set(quality.shadowMap, quality.shadowMap);
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 720;
  sun.shadow.camera.left = -110;
  sun.shadow.camera.right = 110;
  sun.shadow.camera.top = 110;
  sun.shadow.camera.bottom = -110;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.055;
  sun.shadow.radius = 2.2;
  sun.target.position.set(0, 0, 0);
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(new THREE.Color('#9ec9ef'), new THREE.Color('#7a5a3b'), 0.55);
  scene.add(hemi);

  const fill = new THREE.DirectionalLight(new THREE.Color('#ff9a68'), 0.65);
  fill.position.set(0.7, 0.25, 0.6).multiplyScalar(200);
  scene.add(fill);

  function update(time, camera, focus) {
    uniforms.uTime.value = time;
    if (camera) sky.position.copy(camera.position).setY(0);
    if (focus) {
      sun.target.position.set(focus.x, 0, focus.z);
      sun.position.set(focus.x + sunDir.x * 320, sunDir.y * 320, focus.z + sunDir.z * 320);
      sun.target.updateMatrixWorld();
    }
  }

  return { sky, sun, hemi, fill, sunDir, uniforms, update };
}
