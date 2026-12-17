// Etiquetas con el nombre de cada rival: flotan sobre su auto con una flechita que lo señala.
import * as THREE from 'three';
import { DRIVERS } from './race.js';

const WIDTH = 512;
const HEIGHT = 160;
const FOOT = 6; // margen bajo la punta de la flecha, en píxeles del canvas
const [TOP, TALL] = [6, 92]; // la placa con el nombre, en píxeles del canvas
const PLATE_TOP = (HEIGHT - FOOT - TOP) / HEIGHT; // bordes de la placa medidos desde la punta, en altos de etiqueta
const PLATE_BOTTOM = (HEIGHT - FOOT - TOP - TALL) / HEIGHT;
const TIP = 1.45; // altura de la punta sobre el piso, en metros: apenas arriba del casco
const REAL = 0.9; // alto que tendría de cerca, en metros
const NEAR = 120; // se ve entera hasta acá; después se desvanece
const FAR = 170;
const DIM = 0.25; // opacidad de una etiqueta tapada por la de un auto más cercano
const PLATE = 'rgba(28, 21, 51, 0.9)'; // el mismo fondo que la torre de posiciones
const FONT = "'DM Sans Variable', system-ui, sans-serif";
const { clamp, smoothstep, degToRad } = THREE.MathUtils;
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Color de la marca de cada auto; los oscuros usan el mismo tono que en la torre. */
function tone(car) {
  return car.chip ?? (car.human ? null : DRIVERS.find((driver) => driver.short === car.short)?.chip) ?? car.color;
}

function draw(ctx, name, color) {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  ctx.font = `700 56px ${FONT}`;
  const [padLeft, bar, gap, padRight] = [26, 10, 18, 30];
  const room = WIDTH - 12 - padLeft - bar - gap - padRight;
  const text = Math.min(ctx.measureText(name).width, room);
  const plate = padLeft + bar + gap + text + padRight;
  const x = (WIDTH - plate) / 2;
  const [top, tall] = [TOP, TALL];
  ctx.fillStyle = PLATE;
  ctx.beginPath();
  ctx.roundRect(x, top, plate, tall, 22);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x + padLeft, top + 22, bar, tall - 44, 3);
  ctx.fill();
  ctx.fillStyle = '#fff8ec';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, x + padLeft + bar + gap, top + tall / 2 + 2, room);
  // Flechita hacia abajo, del color del auto y con borde oscuro para que se vea sobre el cielo.
  ctx.beginPath();
  ctx.moveTo(WIDTH / 2 - 27, top + tall + 9);
  ctx.lineTo(WIDTH / 2 + 27, top + tall + 9);
  ctx.lineTo(WIDTH / 2, HEIGHT - FOOT - 4);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = PLATE;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  return plate;
}

export function createNameTags() {
  const group = new THREE.Group();
  const tags = [];
  let shown = 0; // cuántas etiquetas usa la carrera actual
  let appear = 0; // fundido de entrada y salida, de 0 a 1
  const point = new THREE.Vector3();

  function make() {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, fog: false, toneMapped: false });
    const sprite = new THREE.Sprite(material);
    sprite.center.set(0.5, FOOT / HEIGHT);
    sprite.layers.set(1); // solo la cámara principal: en los espejos el texto saldría al revés
    sprite.visible = false;
    group.add(sprite);
    return { sprite, material, texture, ctx: canvas.getContext('2d'), key: '', plate: 0, clear: 1, box: null };
  }

  return {
    group,

    /** Una etiqueta por rival, en el mismo orden que sus autos. */
    set(cars) {
      cars.forEach((car, i) => {
        const tag = tags[i] ?? (tags[i] = make());
        const color = tone(car);
        const key = `${car.name}|${color}`;
        if (tag.key === key) return;
        tag.plate = draw(tag.ctx, car.name, color) / HEIGHT; // ancho de la placa, en altos de etiqueta
        tag.texture.needsUpdate = true;
        tag.key = key;
      });
      shown = cars.length;
    },

    /**
     * Ubica cada etiqueta sobre su auto y le da un tamaño legible: de cerca crece con el auto, de
     * lejos se queda en un mínimo en pantalla y pasados los 120 m se desvanece. Si tapa a otra, la
     * del auto más lejano se atenúa. `show` las prende o apaga con un fundido corto; fuera del
     * cockpit (`inside` falso) no se ven nunca.
     */
    update(cars, models, camera, view, { show, inside, dt }) {
      appear = inside ? appear + ((show ? 1 : 0) - appear) * (1 - Math.exp(-dt * 6)) : 0;
      camera.updateMatrixWorld();
      const perMeter = (2 * Math.tan(degToRad(camera.fov) / 2)) / view.height; // metros por píxel, a 1 m de distancia
      const least = clamp(view.height * 0.05, 30, 52);
      const visible = [];
      for (let i = 0; i < tags.length; i += 1) {
        const tag = tags[i];
        const car = cars[i];
        const model = models[i];
        tag.sprite.visible = false;
        if (i >= shown || !car || !model || car.gone || appear < 0.01) continue;
        tag.sprite.position.set(model.group.position.x, TIP, model.group.position.z);
        tag.distance = camera.position.distanceTo(tag.sprite.position);
        tag.fade = 1 - smoothstep(tag.distance, NEAR, FAR);
        point.copy(tag.sprite.position).project(camera);
        if (tag.fade < 0.01 || point.z > 1) continue;
        const perPixel = perMeter * tag.distance;
        const floor = least * (1 - 0.3 * smoothstep(tag.distance, 40, 140)); // las lejanas, un poco más chicas
        const pixels = clamp(REAL / perPixel, floor, least * 1.6);
        tag.sprite.scale.set((pixels * perPixel * WIDTH) / HEIGHT, pixels * perPixel, 1);
        // Lo que ocupa la placa en pantalla, en píxeles (la punta de la flecha está en x, y).
        const x = ((point.x + 1) / 2) * view.width;
        const y = ((1 - point.y) / 2) * view.height;
        tag.box = { left: x - (pixels * tag.plate) / 2, right: x + (pixels * tag.plate) / 2, top: y - pixels * PLATE_TOP, bottom: y - pixels * PLATE_BOTTOM };
        visible.push(tag);
      }
      visible.sort((a, b) => a.distance - b.distance);
      const ease = 1 - Math.exp(-dt * 10);
      visible.forEach((tag, k) => {
        const hidden = visible.some((near, j) => j < k && overlap(near.box, tag.box));
        tag.clear += ((hidden ? DIM : 1) - tag.clear) * ease;
        tag.material.opacity = tag.fade * tag.clear * appear;
        tag.sprite.visible = true;
      });
    },
  };
}
