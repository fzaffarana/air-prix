// Marcas de la publicidad del circuito: Space y Rocket Lab. Las vallas y el pórtico se pintan en
// canvas una sola vez al armar la escena, así que los logos se cargan antes.
import spaceWhite from './assets/space-white.svg';
import spaceBlack from './assets/space-black.svg';
import rocketLabWhite from './assets/rocketlab-white.png';
import rocketLabBlack from './assets/rocketlab-black.png';

export const BRAND = { ink: '#17191c', paper: '#ffffff' };

const SOURCES = { spaceWhite, spaceBlack, rocketLabWhite, rocketLabBlack };
const NAMES = { spaceWhite: 'Space', spaceBlack: 'Space', rocketLabWhite: 'Rocket Lab', rocketLabBlack: 'Rocket Lab' };
// Degradados de la marca: violeta y azul (fondo oscuro, logo blanco) o tornasolado pastel (fondo claro, logo negro).
const GRADIENTS = {
  gradient: ['#7865e5', '#6592ff', '#7a74f0', '#6592ff'],
  holographic: ['#e2f6f7', '#bcaaf9', '#dccdfd', '#c2e1fc', '#eef1f6'],
};
const logos = {};

/** Carga los logos. Nunca falla: si alguno no llega, ese cartel lleva el nombre escrito. */
export function loadLogos() {
  return Promise.all(Object.entries(SOURCES).map(async ([key, url]) => {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
      logos[key] = image;
    } catch {
      // queda el respaldo en letras
    }
  }));
}

/** Pinta el fondo de un cartel: un color liso o uno de los degradados de la marca. */
export function brandFill(ctx, fill, x, y, width, height) {
  const stops = GRADIENTS[fill];
  if (stops) {
    const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
    stops.forEach((color, i) => gradient.addColorStop(i / (stops.length - 1), color));
    ctx.fillStyle = gradient;
  } else {
    ctx.fillStyle = fill;
  }
  ctx.fillRect(x, y, width, height);
}

/**
 * Dibuja un logo de alto `height` con su centro vertical en `y`; `x` es su centro, o su borde según
 * `align`. `stretch` compensa el estiramiento que tendrá la textura sobre el cartel (cuando la
 * proporción del cartel no es la del canvas): así la marca no queda deformada. Devuelve el ancho.
 */
export function drawLogo(ctx, key, x, y, height, { stretch = 1, align = 'center', font = 'sans-serif' } = {}) {
  const image = logos[key];
  const place = (width) => (align === 'left' ? x : align === 'right' ? x - width : x - width / 2);
  if (image) {
    const width = ((height * image.naturalWidth) / image.naturalHeight) * stretch;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, place(width), y - height / 2, width, height);
    return width;
  }
  ctx.save();
  ctx.fillStyle = key.endsWith('White') ? BRAND.paper : BRAND.ink;
  ctx.font = `800 ${Math.round(height * 0.78)}px ${font}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const width = ctx.measureText(NAMES[key]).width * stretch;
  ctx.translate(place(width), y);
  ctx.scale(stretch, 1);
  ctx.fillText(NAMES[key], 0, 0);
  ctx.restore();
  return width;
}
