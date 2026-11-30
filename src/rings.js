import * as THREE from 'three';
import { clamp } from './noise.js';
import { terrainHeight } from './terrain.js';

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(190,255,255,0.75)');
  grad.addColorStop(0.55, 'rgba(80,220,255,0.22)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function beamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#6ff4ff') },
      uTime: { value: 0 },
      uOpacity: { value: 0.34 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float fade = pow(1.0 - vUv.y, 2.6);
        float bands = 0.65 + 0.35 * sin(vUv.y * 34.0 - uTime * 3.0 + vUv.x * 6.2831 * 2.0);
        float edge = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x);
        float a = fade * edge * bands * uOpacity;
        gl_FragColor = vec4(uColor * (1.0 + bands * 0.32), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export class Rings {
  constructor(scene, effects) {
    this.scene = scene;
    this.effects = effects;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.rings = [];
    this.collected = 0;
    this.total = 8;
    this.route = 'circle';
    this.safeVisuals = false;
    this.glowTex = glowTexture();
    this.beamGeo = new THREE.CylinderGeometry(0.82, 1.28, 25, 20, 1, true);
    this.torusGeo = new THREE.TorusGeometry(2.65, 0.145, 10, 54);
    this.torusGeoInner = new THREE.TorusGeometry(2.65, 0.34, 8, 54);
    this.setCourse('circle', 8);
  }

  setCourse(route = 'circle', count = 8) {
    const validRoutes = ['circle', 'figure', 'zigzag'];
    this.route = validRoutes.includes(route) ? route : 'circle';
    this.total = [5, 8, 12].includes(Number(count)) ? Number(count) : 8;
    this.collected = 0;
    this.current = 0;

    for (const ring of this.rings) {
      this.group.remove(ring.group);
      ring.mat.dispose();
      ring.haloMat.dispose();
      ring.spriteMat.dispose();
      ring.beam.material.dispose();
      ring.group.children.find((child) => child.geometry && child.geometry.type === 'CylinderGeometry')?.geometry.dispose();
    }
    this.rings.length = 0;

    const placed = [];
    for (let i = 0; i < this.total; i++) {
      const a = Math.PI / 2 - (i / this.total) * Math.PI * 2 - 0.2;
      const wave = this.route === 'figure'
        ? Math.sin(a * 2) * 28
        : this.route === 'zigzag'
          ? (i % 2 === 0 ? -23 : 23)
          : Math.sin(i * 1.7) * 14;
      let r = 158 + wave;
      let x = Math.cos(a) * r;
      let z = Math.sin(a) * r;
      let guard = 0;
      while (terrainHeight(x, z) > -2.4 && guard++ < 40) {
        r += 5;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
      }
      placed.push({ x, z });
    }

    const start = new THREE.Vector3(0, 0, 190);
    for (let i = 0; i < placed.length; i++) {
      const { x, z } = placed[i];
      const prev = i === 0 ? start : placed[i - 1];
      const face = Math.atan2(prev.x - x, prev.z - z);
      this.addRing(i, x, z, face);
    }
  }

  addRing(index, x, z, angle) {
    const group = new THREE.Group();
    group.position.set(x, 2.55, z);
    group.rotation.y = angle;

    const mat = new THREE.MeshStandardMaterial({
      color: '#0a3438',
      emissive: new THREE.Color('#5df3ff'),
      emissiveIntensity: 2.4,
      metalness: 0.55,
      roughness: 0.22,
    });
    const torus = new THREE.Mesh(this.torusGeo, mat);
    torus.castShadow = true;
    group.add(torus);

    const haloMat = new THREE.MeshBasicMaterial({
      color: '#5df3ff',
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(this.torusGeoInner, haloMat);
    group.add(halo);

    const spriteMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: '#8ff8ff',
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.setScalar(7.4);
    group.add(sprite);

    const beam = new THREE.Mesh(this.beamGeo, beamMaterial());
    beam.position.y = 12.7;
    beam.renderOrder = 3;
    group.add(beam);

    // small marker buoy at the base
    const baseMat = new THREE.MeshStandardMaterial({ color: '#0d2a30', emissive: '#2bd9e6', emissiveIntensity: 1.3, roughness: 0.4, metalness: 0.5 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.6, 0.55, 12), baseMat);
    base.position.y = -2.32;
    group.add(base);

    this.group.add(group);
    this.rings.push({
      index, group, torus, halo, sprite, beam, mat, haloMat, spriteMat,
      pos: new THREE.Vector3(x, 2.55, z),
      active: true,
      phase: Math.random() * Math.PI * 2,
      collectT: 0,
    });
  }

  setSafeVisuals(enabled) {
    this.safeVisuals = enabled === true;
  }

  reset() {
    this.collected = 0;
    this.current = 0;
    for (const r of this.rings) {
      r.active = true;
      r.collectT = 0;
      r.group.visible = true;
      r.group.scale.setScalar(1);
      r.mat.emissiveIntensity = 2.4;
    }
  }

  update(dt, time, boat, onCollect) {
    let nearest = null;
    let nearestD = Infinity;
    for (const r of this.rings) {
      if (!r.active) {
        if (r.collectT > 0) {
          r.collectT -= dt * 2.2;
          const s = Math.max(0, r.collectT);
          r.group.scale.setScalar(1 + (1 - s) * 1.4);
          if (r.collectT <= 0) r.group.visible = false;
        }
        continue;
      }
      const d = r.pos.distanceTo(boat.pos);
      if (d < nearestD) { nearestD = d; nearest = r; }
      r.group.position.y = 2.55 + (this.safeVisuals ? 0 : Math.sin(time * 1.1 + r.phase) * 0.12);
      r.group.rotation.z = this.safeVisuals ? 0 : Math.sin(time * 0.6 + r.phase) * 0.045;
      const pulse = this.safeVisuals ? 0.75 : 0.5 + 0.5 * Math.sin(time * 2.4 + r.phase);
      r.mat.emissiveIntensity = 2.0 + pulse * 1.4;
      r.haloMat.opacity = 0.12 + pulse * 0.1;
      r.spriteMat.opacity = 0.22 + pulse * 0.15;
      r.beam.material.uniforms.uTime.value = this.safeVisuals ? 0 : time;
      r.beam.material.uniforms.uOpacity.value = this.safeVisuals ? 0.13 : 0.09 + pulse * 0.10;
      r.sprite.scale.setScalar(this.safeVisuals ? 7.4 : 6.7 + pulse * 1.2);

      const dx = boat.pos.x - r.pos.x;
      const dz = boat.pos.z - r.pos.z;
      const dy = boat.pos.y + 0.9 - r.pos.y;
      if (dx * dx + dz * dz < 3.9 * 3.9 && Math.abs(dy) < 3.4) {
        this.collect(r, time);
        if (onCollect) onCollect(r);
      }
    }

    // next beacon is highlighted
    if (nearest && this.current !== nearest.index) this.current = nearest.index;
    for (const r of this.rings) {
      if (!r.active) continue;
      const isNext = nearest && r === nearest;
      if (isNext) {
        r.spriteMat.color.set('#a9fbff');
        r.haloMat.color.set('#a9fbff');
        r.beam.material.uniforms.uColor.value.set('#8df8ff');
        r.mat.emissive.set('#7df6ff');
      } else {
        r.spriteMat.color.set('#ffd39a');
        r.haloMat.color.set('#ffc37a');
        r.beam.material.uniforms.uColor.value.set('#ffc37a');
        r.mat.emissive.set('#ffb45e');
      }
    }
    return nearest;
  }

  collect(r, time) {
    if (!r.active) return;
    r.active = false;
    r.collectT = 1;
    this.collected++;
    this.effects.burst(r.pos, 54, 1.25, new THREE.Color(0.45, 0.98, 1.0));
    this.effects.burst(r.pos, 26, 0.8, new THREE.Color(1.0, 0.7, 0.32));
    this.effects.shockwave(r.pos, 1.6, new THREE.Color(0.6, 1.0, 1.0));
  }

  getNearest(pos) {
    let best = null;
    let bd = Infinity;
    for (const r of this.rings) {
      if (!r.active) continue;
      const d = Math.hypot(pos.x - r.pos.x, pos.z - r.pos.z);
      if (d < bd) { bd = d; best = r; }
    }
    return best ? { ring: best, dist: bd } : null;
  }
}
