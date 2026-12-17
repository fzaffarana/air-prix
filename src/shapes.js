// Piezas low-poly con color por vértice, unidas en una sola malla para dibujar con pocas llamadas.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** Azar repetible: el paisaje es el mismo en cada carga. */
export function seeded(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

export function canvasTexture(width, height, draw, { repeat = false, anisotropy = 8 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/**
 * Casco que atraviesa una serie de secciones a lo largo de z.
 * Cada sección: { z, x, w: medio ancho, y0, y1, n: 2 = óvalo, 4+ = rectángulo redondeado }.
 */
export function loftGeometry(sections, sides = 16) {
  const positions = [];
  const ring = ({ z, x = 0, w, y0, y1, n = 3.2 }) => Array.from({ length: sides }, (_, i) => {
    const angle = ((i + 0.5) / sides) * Math.PI * 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const h = (y1 - y0) / 2;
    return [x + w * Math.sign(c) * Math.abs(c) ** (2 / n), (y0 + y1) / 2 + h * Math.sign(s) * Math.abs(s) ** (2 / n), z];
  });
  const rings = sections.map(ring);
  const triangle = (a, b, c) => positions.push(...a, ...b, ...c);
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const [a, b, c, d] = [rings[r][i], rings[r][j], rings[r + 1][j], rings[r + 1][i]];
      triangle(a, b, c);
      triangle(a, c, d);
    }
  }
  const cap = (points, flip) => {
    const center = points[0].map((_, k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (flip) triangle(center, points[j], points[i]);
      else triangle(center, points[i], points[j]);
    }
  };
  cap(rings[0], true);
  cap(rings.at(-1), false);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

const color = new THREE.Color();

export class Shape {
  constructor() { this.parts = []; }

  add(geometry, paint, { at = [0, 0, 0], turn = [0, 0, 0], scale = 1, crease = 0.7, local = false } = {}) {
    let part = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(part.attributes)) if (name !== 'position' && name !== 'normal') part.deleteAttribute(name);
    if (crease !== null) part = toCreasedNormals(part, crease);
    if (local) this.paint(part, paint);
    const size = Array.isArray(scale) ? scale : [scale, scale, scale];
    part.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(...at),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)),
      new THREE.Vector3(...size),
    ));
    if (!local) this.paint(part, paint);
    this.parts.push(part);
    return this;
  }

  paint(part, paint) {
    const { position } = part.attributes;
    const colors = new Float32Array(position.count * 3);
    if (typeof paint === 'function') {
      // Se pinta por triángulo para que los cortes de color queden nítidos.
      for (let i = 0; i < position.count; i += 3) {
        const mid = [0, 1, 2].map((axis) => (position.array[i * 3 + axis] + position.array[i * 3 + 3 + axis] + position.array[i * 3 + 6 + axis]) / 3);
        color.set(paint(...mid, i / 3));
        for (let k = 0; k < 3; k++) color.toArray(colors, (i + k) * 3);
      }
    } else {
      color.set(paint);
      for (let i = 0; i < position.count; i++) color.toArray(colors, i * 3);
    }
    part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  box(w, h, d, paint, options) { return this.add(new THREE.BoxGeometry(w, h, d), paint, options); }
  cylinder(top, bottom, h, sides, paint, options) { return this.add(new THREE.CylinderGeometry(top, bottom, h, sides), paint, options); }
  sphere(r, detail, paint, options) { return this.add(new THREE.IcosahedronGeometry(r, detail), paint, options); }

  /** `paint` puede ser un color o (segmento, franja, lado): franja 3 = arriba al centro, 11 = abajo al centro. */
  loft(sections, paint, options) {
    const sides = 16;
    const byStrip = typeof paint === 'function'
      ? (x, y, z, triangle) => paint(Math.floor(triangle / (sides * 2)), Math.floor((triangle % (sides * 2)) / 2), Math.sign(x))
      : paint;
    return this.add(loftGeometry(sections, sides), byStrip, options);
  }

  /** Barra fina entre dos puntos: brazos de suspensión, soportes, caños. */
  bar(from, to, radius, paint, { flat = 1, sides = 8, ...options } = {}) {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const geometry = new THREE.CylinderGeometry(radius, radius, a.distanceTo(b), sides);
    geometry.scale(1, 1, flat);
    const turn = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    return this.add(geometry, paint, { at: a.add(b).multiplyScalar(0.5).toArray(), turn: [turn.x, turn.y, turn.z], ...options });
  }

  geometry() { return mergeGeometries(this.parts); }
  mesh(material) { return new THREE.Mesh(this.geometry(), material); }
}
