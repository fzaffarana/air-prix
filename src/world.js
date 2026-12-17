// Circuito y cielo: todo lo que está pegado a la pista. El entorno (árboles, tribunas, ciudad) vive en scenery.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BRAND, brandFill, drawLogo } from './brands.js';
import { canvasTexture, seeded } from './shapes.js';
import { HALF_WIDTH, KERB } from './track.js';

export const SUN = new THREE.Vector3(0.72, 0.52, 0.3).normalize();
export const FONT = "'Bricolage Grotesque Variable', 'Arial Narrow', sans-serif";
export const PALETTE = {
  sky: '#6f93e3', haze: '#c3b5e6', horizon: '#ffd6bd', sun: '#ffdcae',
  asphalt: '#67616c', grass: '#8ba24f', grassLight: '#9db45c', violet: '#7c69c9', lilac: '#b3a3ee', ink: '#2a2148',
  coral: '#ea4a3d', cream: '#fff8ec', yellow: '#ffcf24', teal: '#1f9e8f',
};

export function createSky(radius = 1900) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      zenith: { value: new THREE.Color(PALETTE.sky) }, haze: { value: new THREE.Color(PALETTE.haze) },
      horizon: { value: new THREE.Color(PALETTE.horizon) }, sunColor: { value: new THREE.Color('#fff0cf') }, sun: { value: SUN },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 zenith, haze, horizon, sunColor, sun; varying vec3 vDir;
      void main(){
        vec3 dir = normalize(vDir);
        float up = max(dir.y, 0.0);
        float toSun = max(dot(dir, sun), 0.0);
        vec2 flatDir = normalize(dir.xz + 1e-5), flatSun = normalize(sun.xz);
        float warm = 0.5 + 0.5 * dot(flatDir, flatSun);
        vec3 low = mix(mix(haze, horizon, 0.45), horizon, warm);
        vec3 color = mix(low, haze, smoothstep(0.0, 0.2, up));
        color = mix(color, zenith, smoothstep(0.1, 0.62, up));
        color += sunColor * (pow(toSun, 900.0) * 3.0 + pow(toSun, 60.0) * 0.28 + pow(toSun, 8.0) * 0.13);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), material);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

/** Reflejos suaves para la pintura: el mismo cielo, con piso claro. */
export function createEnvironment(renderer) {
  const scene = new THREE.Scene();
  scene.add(createSky(50));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(49, 32), new THREE.MeshBasicMaterial({ color: '#8d8494' }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4;
  scene.add(floor);
  const generator = new THREE.PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0.02);
  generator.dispose();
  return texture;
}

const pick = (value, i) => (typeof value === 'function' ? value(i) : value);

/** Cinta continua con textura: u cruza la pista, v avanza con la distancia. */
function ribbon(track, { left, right, y = 0, tile }) {
  const positions = [];
  const uvs = [];
  const normals = [];
  const index = [];
  const turns = Math.round(track.length / tile); // entero, para que la textura cierre sin corte
  for (let i = 0; i <= track.count; i++) {
    const k = i % track.count;
    for (const [u, d] of [[0, pick(left, k)], [1, pick(right, k)]]) {
      positions.push(track.x[k] + track.nx[k] * d, pick(y, k), track.z[k] + track.nz[k] * d);
      uvs.push(u, (i / track.count) * turns);
      normals.push(0, 1, 0);
    }
    if (i < track.count) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

const ink = new THREE.Color();

/** Franjas de color plano: cada tramo tiene su color, o null para dejar el hueco. */
function bands(track, { left, right, yLeft = 0, yRight = yLeft, paint, stride = 1 }) {
  const positions = [];
  const colors = [];
  for (let i = 0; i < track.count; i += stride) {
    const tone = paint(i);
    if (!tone) continue;
    const j = Math.min(i + stride, track.count) % track.count;
    const point = (k, d, y) => [track.x[k] + track.nx[k] * d, y, track.z[k] + track.nz[k] * d];
    const a = point(i, pick(left, i), pick(yLeft, i));
    const b = point(i, pick(right, i), pick(yRight, i));
    const c = point(j, pick(right, j), pick(yRight, j));
    const d = point(j, pick(left, j), pick(yLeft, j));
    positions.push(...a, ...b, ...d, ...b, ...c, ...d);
    ink.set(tone);
    for (let k = 0; k < 6; k++) colors.push(ink.r, ink.g, ink.b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function asphaltTexture() {
  const random = seeded(7);
  return canvasTexture(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = PALETTE.asphalt;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 52000; i++) {
      const light = random() > 0.5;
      ctx.fillStyle = light ? `rgba(255,240,235,${0.02 + random() * 0.045})` : `rgba(24,18,40,${0.03 + random() * 0.08})`;
      const size = 1 + random() * 2.2;
      ctx.fillRect(random() * w, random() * h, size, size * (1 + random()));
    }
    // Juntas y parches apenas visibles: dan referencia de velocidad.
    ctx.fillStyle = 'rgba(28,22,44,.16)';
    ctx.fillRect(w * 0.497, 0, w * 0.006, h);
    ctx.fillRect(0, h * 0.3, w, 3);
    ctx.fillStyle = 'rgba(28,22,44,.08)';
    ctx.fillRect(w * 0.58, h * 0.52, w * 0.22, h * 0.2);
    ctx.fillStyle = PALETTE.cream;
    ctx.fillRect(w * 0.012, 0, w * 0.016, h);
    ctx.fillRect(w * 0.972, 0, w * 0.016, h);
  }, { repeat: true, anisotropy: 16 });
}

function grassTexture() {
  const random = seeded(21);
  return canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = PALETTE.grass;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = random() > 0.5 ? 'rgba(220,228,140,.10)' : 'rgba(58,84,40,.12)';
      const size = 2 + random() * 9;
      ctx.fillRect(random() * w, random() * h, size, size * 0.6);
    }
  }, { repeat: true, anisotropy: 8 });
}

// Publicidad de las vallas: Space, con logo blanco sobre fondo oscuro y negro sobre claro, y Rocket Lab.
const ADS = [
  { fill: BRAND.ink, logo: 'spaceWhite' },
  { fill: BRAND.paper, logo: 'spaceBlack' },
  { fill: 'gradient', logo: 'spaceWhite' },
  { fill: 'holographic', logo: 'spaceBlack' },
  { fill: BRAND.paper, logo: 'rocketLabBlack' },
  { fill: BRAND.ink, logo: 'rocketLabWhite' },
];
const CELLS = ADS.length + 3; // dos flechas y gomas
const ARROW_RIGHT = ADS.length;
const ARROW_LEFT = ADS.length + 1;
const TYRES = ADS.length + 2;

function wallTexture() {
  return canvasTexture(1024, CELLS * 128, (ctx, w) => {
    // Cada celda (1024 × 120 px útiles) cubre un panel de 8 × 1,13 m, más alargado: los logos se dibujan
    // 1,2 veces más anchos para que en la valla conserven su forma. Van un poco arriba del centro
    // porque el pie del panel queda enterrado.
    ADS.forEach(({ fill, logo }, i) => {
      brandFill(ctx, fill, 0, i * 128, w, 128);
      for (const x of [w * 0.25, w * 0.75]) drawLogo(ctx, logo, x, i * 128 + 60, 74, { stretch: 1.2, font: FONT });
    });
    for (const [cell, direction] of [[ARROW_RIGHT, 1], [ARROW_LEFT, -1]]) {
      ctx.fillStyle = PALETTE.ink;
      ctx.fillRect(0, cell * 128, w, 128);
      ctx.fillStyle = PALETTE.yellow;
      for (let k = 0; k < 6; k++) {
        const x = (k + 0.5) * (w / 6);
        ctx.beginPath();
        ctx.moveTo(x - 44 * direction, cell * 128 + 10);
        ctx.lineTo(x, cell * 128 + 10);
        ctx.lineTo(x + 48 * direction, cell * 128 + 64);
        ctx.lineTo(x, cell * 128 + 118);
        ctx.lineTo(x - 44 * direction, cell * 128 + 118);
        ctx.lineTo(x + 4 * direction, cell * 128 + 64);
        ctx.fill();
      }
    }
    ctx.fillStyle = '#17151f';
    ctx.fillRect(0, TYRES * 128, w, 128);
    for (let k = 0; k < 16; k++) {
      for (let row = 0; row < 4; row++) {
        ctx.fillStyle = k % 4 < 2 ? (row % 2 ? '#e9e2d8' : '#f7f1e8') : row % 2 ? '#c93c31' : PALETTE.coral;
        ctx.beginPath();
        ctx.roundRect(k * 64 + 3, TYRES * 128 + row * 32 + 2, 58, 28, 12);
        ctx.fill();
      }
    }
  }, { anisotropy: 12 });
}

const WALL_HEIGHT = 1.05;
const PANEL = 4; // muestras por panel, unos 8 m

function wallGeometry(track) {
  const random = seeded(5);
  const positions = [];
  const uvs = [];
  for (const side of [-1, 1]) {
    const wall = side < 0 ? track.wallL : track.wallR;
    let ad = 0;
    let run = 0;
    for (let i = 0; i < track.count; i += PANEL) {
      const j = Math.min(i + PANEL, track.count) % track.count;
      if (run-- <= 0) { ad = Math.floor(random() * ADS.length); run = 2 + Math.floor(random() * 4); }
      const bend = track.curvature[i];
      const outside = Math.sign(bend) === -side && Math.abs(bend) > 0.009;
      // Las flechas apuntan hacia donde dobla la pista, vistas desde el auto.
      const cell = outside ? (Math.floor(i / PANEL) % 3 === 2 ? TYRES : bend > 0 ? ARROW_RIGHT : ARROW_LEFT) : ad;
      const at = (k, y) => [track.x[k] + track.nx[k] * wall[k] * side, y, track.z[k] + track.nz[k] * wall[k] * side];
      const v1 = 1 - (cell + 0.03) / CELLS;
      const v0 = 1 - (cell + 0.97) / CELLS;
      // Mirando el muro izquierdo, la marcha va de izquierda a derecha; en el derecho es al revés.
      const [start, end] = side < 0 ? [i, j] : [j, i];
      const quad = [[start, 0, 0, v0], [end, 0, 1, v0], [end, 1, 1, v1], [start, 0, 0, v0], [end, 1, 1, v1], [start, 1, 0, v1]];
      for (const [k, top, u, v] of quad) {
        positions.push(...at(k, top ? WALL_HEIGHT : -0.08));
        uvs.push(u, v);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/** Caucho sobre la trazada ideal: oscurece el asfalto por donde pasan todos. */
function rubberGeometry(track) {
  const geometry = ribbon(track, { left: (i) => track.line[i] - 1.7, right: (i) => track.line[i] + 1.7, y: 0.008, tile: 30 });
  return geometry;
}

function rubberTexture() {
  const random = seeded(3);
  return canvasTexture(128, 512, (ctx, w, h) => {
    for (const center of [0.27, 0.73]) {
      const gradient = ctx.createLinearGradient((center - 0.27) * w, 0, (center + 0.27) * w, 0);
      gradient.addColorStop(0, 'rgba(22,17,34,0)');
      gradient.addColorStop(0.5, 'rgba(30,24,42,.34)');
      gradient.addColorStop(1, 'rgba(22,17,34,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    }
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(24,19,34,${0.04 + random() * 0.1})`;
      ctx.fillRect(w * (0.15 + random() * 0.7), random() * h, 2 + random() * 4, h * (0.2 + random() * 0.5));
    }
  }, { repeat: true, anisotropy: 12 });
}

function paintedMarks(track, slots) {
  const parts = [];
  const mark = (s, d, length, width) => {
    const i = Math.round((((s % track.length) + track.length) % track.length) / track.spacing) % track.count;
    const geometry = new THREE.PlaneGeometry(width, length);
    geometry.rotateX(-Math.PI / 2);
    geometry.rotateY(track.heading[i]);
    geometry.translate(track.x[i] + track.nx[i] * d, 0.014, track.z[i] + track.nz[i] * d);
    parts.push(geometry);
  };
  for (const slot of slots) {
    mark(slot.s + 2.9, slot.d, 0.2, 2.5);
    mark(slot.s + 2.4, slot.d - 1.2, 1.1, 0.16);
    mark(slot.s + 2.4, slot.d + 1.2, 1.1, 0.16);
  }
  // Línea de largada a cuadros
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 24; k++) if ((k + row) % 2) mark(row * 0.56, -HALF_WIDTH + 0.45 + (k + 0.5) * ((HALF_WIDTH * 2 - 0.9) / 24), 0.56, (HALF_WIDTH * 2 - 0.9) / 24);
  }
  return mergeGeometries(parts);
}

export function createCircuit(track, slots) {
  const group = new THREE.Group();
  const add = (geometry, material, { cast = false } = {}) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    group.add(mesh);
    return mesh;
  };
  const flat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });

  const grass = grassTexture();
  grass.repeat.set(90, 90);
  const field = new THREE.Mesh(new THREE.PlaneGeometry(4200, 4200), new THREE.MeshStandardMaterial({ map: grass, roughness: 1 }));
  field.rotation.x = -Math.PI / 2;
  field.position.set(320, -0.09, -100);
  field.receiveShadow = true;
  group.add(field);

  add(ribbon(track, { left: -HALF_WIDTH, right: HALF_WIDTH, tile: 14 }), new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.88 }));

  const strips = [];
  for (const side of [-1, 1]) {
    const run = side < 0 ? track.runoffL : track.runoffR;
    const wall = side < 0 ? track.wallL : track.wallR;
    const kerb = side < 0 ? track.kerbL : track.kerbR;
    const edge = HALF_WIDTH;
    const strip = (from, to, options) => {
      const [left, right] = side < 0 ? [(i) => -pick(to, i), (i) => -pick(from, i)] : [from, to];
      const [yLeft, yRight] = side < 0 ? [options.yOut ?? options.y, options.y] : [options.y, options.yOut ?? options.y];
      strips.push(bands(track, { left, right, yLeft, yRight, paint: options.paint, stride: options.stride }));
    };
    // Pasto cortado en franjas: se lee como velocidad por el costado del ojo.
    strip(edge, (i) => wall[i], { y: -0.035, stride: 4, paint: (i) => (Math.floor(i / 4) % 2 ? PALETTE.grassLight : PALETTE.grass) });
    strip(edge, edge + KERB, { y: 0.004, yOut: 0.05, paint: (i) => (kerb[i] ? (i % 2 ? PALETTE.coral : PALETTE.cream) : null) });
    strip(edge + KERB, (i) => edge + KERB + run[i] * 0.34, { y: -0.012, paint: (i) => (run[i] > 0.25 ? PALETTE.violet : null) });
    strip((i) => edge + KERB + run[i] * 0.34, (i) => edge + KERB + run[i] * 0.4, { y: -0.011, paint: (i) => (run[i] > 0.25 ? PALETTE.cream : null) });
    strip((i) => edge + KERB + run[i] * 0.4, (i) => edge + KERB + run[i], { y: -0.012, paint: (i) => (run[i] > 0.25 ? '#9384d8' : null) });
    // Lomo y cara de atrás del muro
    strip((i) => wall[i], (i) => wall[i] + 0.32, { y: WALL_HEIGHT, stride: PANEL, paint: () => PALETTE.cream });
    strip((i) => wall[i] + 0.32, (i) => wall[i] + 0.34, { y: WALL_HEIGHT, yOut: -0.1, stride: PANEL, paint: () => '#cfc6d2' });
  }
  add(mergeGeometries(strips), flat);
  add(wallGeometry(track), new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.7, side: THREE.DoubleSide }), { cast: true });
  const rubber = add(rubberGeometry(track), new THREE.MeshStandardMaterial({ map: rubberTexture(), transparent: true, roughness: 0.7, depthWrite: false }));
  rubber.renderOrder = 1;
  const marks = add(paintedMarks(track, slots), new THREE.MeshStandardMaterial({ color: PALETTE.cream, roughness: 0.8 }));
  marks.renderOrder = 2;
  return group;
}

/** Ayuda de trazada: cinta con flechas cuyo color depende de si hay que frenar a esta velocidad. */
export function createGuide(track) {
  const AHEAD = 78; // muestras visibles por delante del auto
  const positions = new Float32Array((AHEAD + 1) * 6);
  const colors = new Float32Array((AHEAD + 1) * 8);
  const uvs = new Float32Array((AHEAD + 1) * 4);
  const index = [];
  for (let i = 0; i < AHEAD; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(index);
  const chevron = canvasTexture(64, 128, (ctx, w, h) => {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.62);
    ctx.lineTo(w / 2, h * 0.2);
    ctx.lineTo(w, h * 0.62);
    ctx.lineTo(w, h * 0.95);
    ctx.lineTo(w / 2, h * 0.53);
    ctx.lineTo(0, h * 0.95);
    ctx.fill();
  }, { repeat: true, anisotropy: 12 });
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: chevron, vertexColors: true, transparent: true, depthWrite: false, fog: false }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  const go = new THREE.Color('#37d68b');
  const lift = new THREE.Color('#ffd23a');
  const stop = new THREE.Color('#ff3b2f');
  const tone = new THREE.Color();
  const tile = track.length / Math.round(track.length / 3.2);
  return {
    mesh,
    update(car) {
      const first = car.index + 3;
      for (let i = 0; i <= AHEAD; i++) {
        const k = (first + i) % track.count;
        const excess = car.v / track.brakeLimit[k];
        if (excess > 1.02) tone.lerpColors(lift, stop, Math.min(1, (excess - 1.02) / 0.1));
        else tone.lerpColors(go, lift, Math.max(0, (excess - 0.9) / 0.12));
        const fade = Math.min(1, i / 5) * Math.min(1, (AHEAD - i) / 26) * 0.82;
        for (const side of [0, 1]) {
          const d = track.line[k] + (side ? 0.42 : -0.42);
          const at = i * 2 + side;
          positions[at * 3] = track.x[k] + track.nx[k] * d;
          positions[at * 3 + 1] = 0.022;
          positions[at * 3 + 2] = track.z[k] + track.nz[k] * d;
          tone.toArray(colors, at * 4);
          colors[at * 4 + 3] = fade;
          uvs[at * 2] = side;
          uvs[at * 2 + 1] = ((first + i) * track.spacing) / tile;
        }
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.color.needsUpdate = true;
      geometry.attributes.uv.needsUpdate = true;
    },
  };
}
