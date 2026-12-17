# Air Prix

Carrera de Fórmula 1 en Three.js vista desde adentro del auto. El volante es tu cabeza: los AirPods miden la inclinación y el auto dobla. Se acelera y se frena con el teclado.

## Jugar con amigos

1. Clonar y arrancar el juego en tu Mac (los AirPods solo se pueden leer en la Mac donde están conectados):

   ```sh
   git clone https://github.com/fzaffarana/air-prix.git
   cd air-prix
   npm install
   npm start
   ```

2. Abrir http://127.0.0.1:5178/, tocar **Conectar AirPods** y aceptar el permiso de movimiento.
3. Tocar **Carrera online**: todos caen en la sala `general` (o en la que diga el link de invitación). Cuando todos tocan **Estoy listo**, la carrera arranca a los 10 segundos y los lugares libres los ocupan bots.

Quien no tenga Mac o AirPods puede entrar con teclado desde https://air-prix.vercel.app.

## Ejecutar en tu Mac

Abrir http://127.0.0.1:5178/. Requiere macOS 14+, Node.js y las Command Line Tools de Xcode (`xcode-select --install`). `npm start` compila la página y la app Swift, e inicia el servidor. Si el puerto está ocupado: `PORT=5188 npm start`. No abrir el HTML con `file://`.

## Cómo se juega

1. Ponerse los AirPods y conectarlos a esta Mac. La detección de oído puede quedar activada.
2. Tocar **Conectar AirPods** y aceptar el permiso de movimiento de **Air Prix Motion**, la app que lee los AirPods. macOS lo pide una sola vez.
3. Apenas llega la señal, las ruedas y el casco del auto siguen a la cabeza: sirve para probar antes de largar.
4. Tocar **A la grilla** y mirar al frente. El volante se centra solo antes de que se prendan las luces; cuando se apagan las cinco, acelerar.

El botón principal siempre es el próximo paso. **Calibrar centro** es opcional: fija a mano la postura de referencia, que vale hasta que se corte la señal.

| Control | Acción |
| --- | --- |
| Inclinar la cabeza | Volante |
| ↑ o W | Acelerar |
| ↓ o S | Frenar |
| Espacio, P o Esc | Pausa / continuar |
| C | Centra el volante en el acto, sin frenar |
| M | Silenciar |

Se larga último contra siete rivales; sobre cada auto flota el nombre de su piloto. Las flechas del piso marcan la trazada: verde, a fondo; amarillo, soltar; rojo, frenar. Ir pegado atrás de un rival en la recta da rebufo. El modo **Teclado** dobla con ← → o A D, para jugar sin auriculares.

### Carrera online

**Carrera online** abre una sala de hasta cinco personas. Cada una entra desde su compu (con el link de invitación o el mismo nombre de sala), elige AirPods o teclado y toca **Estoy listo**. Cuando todas confirman, la carrera arranca a los 10 segundos; los lugares libres los ocupan bots. No hay pausa: los demás siguen corriendo. Si se cortan los AirPods, las flechas ← → sirven de auxilio.

- Con AirPods se juega desde la Mac (`npm start`): el navegador solo no puede leerlos. El juego local entra a las mismas salas que la página publicada.
- Con teclado alcanza con el link público.

En **Ajustes de manejo** se cambia la sensibilidad, se invierte el giro, se elige doblar con la mirada en vez de la inclinación, se apagan las ayudas y se define el nivel de los rivales y la cantidad de vueltas. Las preferencias y la mejor vuelta quedan guardadas en el navegador; el centro de la cabeza no.

Perder la señal, salir de la ventana o cambiar de pestaña pausan la carrera. Al continuar hay una cuenta regresiva de tres segundos, en la que el volante se vuelve a centrar. Los AirPods transmiten de a uno y a veces cambian de lado solos: en ese caso el centro se ajusta y la carrera sigue.

### Cómo se centra el volante

Con grabaciones reales, pedir más de un segundo sin ningún movimiento fallaba en la mitad de los intentos. Por eso alcanza con medio segundo quieto, se mira solo el eje que dobla y, si la cabeza no para de moverse, a los 2,5 segundos se usa la mediana de la postura. Nunca falla: a lo sumo queda aproximado, y se corrige con C.

## Arquitectura

`CMHeadphoneMotionManager` → app Swift → HTTP local autenticado → Node → SSE → Three.js.

| Archivo | Qué hace |
| --- | --- |
| `native/` | App puente que lee los AirPods |
| `server.mjs` | Servidor local, solo en loopback |
| `src/motion.js` | Señal, calibración y conversión de ángulo en volante |
| `src/track.js` | Circuito, trazada ideal, velocidad de paso por curva |
| `src/car.js` | Física del auto y manejo automático |
| `src/race.js` | Semáforo, rivales, choques, vueltas y posiciones |
| `src/cockpit.js` | Interior del auto: volante, guantes, espejos, halo |
| `src/world.js`, `src/scenery.js`, `src/car-model.js` | Circuito, entorno y autos |
| `src/scene.js` | Cámara, sombras y dibujo |
| `src/audio.js` | Motor y efectos sintetizados |
| `src/ai.js` | Piloto de los bots y choques: lo comparten el juego y el servidor |
| `src/room.js` | Reglas de una sala online: confirmación, cuenta regresiva, bots, resultados |
| `src/online.js` | Conexión con la sala, reloj sincronizado e interpolación de los autos ajenos |
| `online/` | Servidor de salas (Cloudflare Worker + Durable Objects) |
| `src/main.js` | Interfaz, teclado y ciclo principal |

Los primeros cuatro módulos de `src/` no tocan el DOM ni Three.js, y son los que cubren las pruebas. Para cambiar el circuito alcanza con editar la lista `CORNERS` de `track.js`: cada esquina es una posición y un radio; la trazada, los muros, los pianos y los rivales se recalculan solos.

Los datos de movimiento no se guardan ni salen de esta Mac. En una carrera online solo viaja la posición del auto, nunca la de la cabeza. Las tipografías están incluidas: el juego funciona sin internet.

## Salas online

Cada sala es un [Durable Object](https://developers.cloudflare.com/durable-objects/) de Cloudflare: un proceso único por nombre de sala, que existe mientras haya gente conectada. Cada jugador simula su propio auto y manda su posición 15 veces por segundo; la sala maneja a los bots con el mismo código que el juego y reparte el estado de todos 20 veces por segundo. La largada sale de un horario del servidor, así el semáforo se apaga a la vez en todas las pantallas.

Costo, con el plan Workers Paid de Cloudflare: según la [lista de precios](https://developers.cloudflare.com/durable-objects/platform/pricing/) (diciembre de 2026), el plan incluye 1 millón de pedidos y 400.000 GB-s por mes; los mensajes entrantes se cuentan de a 20 y los salientes no se cobran. Una carrera de 5 personas usa unos 1.350 pedidos y 46 GB-s: 50 carreras por mes son el 7% de lo incluido, y lo primero que se agotaría son los pedidos, cerca de las 740 carreras. Entre carreras la sala hiberna y no consume duración. Los registros del worker están apagados porque se cobran por GB.

```sh
cd online
npm install
npx wrangler dev --var LAPS:1   # sala local en ws://127.0.0.1:8787, a una vuelta para probar rápido
npx wrangler deploy             # publica en air-prix-salas.fzaffarana.workers.dev
```

Para jugar contra la sala local: `VITE_SALAS_URL=ws://127.0.0.1:8787 npm run dev`, o agregar `?servidor=ws://127.0.0.1:8787` a la dirección. Las páginas que pueden abrir salas se listan en `ORIGINS` (`online/wrangler.jsonc`); las de 127.0.0.1 y localhost siempre pueden.

## Publicado

- Página: **https://air-prix.vercel.app** (proyecto `air-prix` en Vercel, plan gratis). Sin la app de la Mac, arranca en modo teclado.
- Salas: **https://air-prix-salas.fzaffarana.workers.dev** (Cloudflare).
- Invitación a una sala: `https://air-prix.vercel.app/?sala=nombre`. El juego abierto en la Mac con `npm start` entra a las mismas salas.

Para volver a publicar después de un cambio:

```sh
npx vercel deploy --prod          # la página: Vercel la compila con vite build y .env.production
cd online && npx wrangler deploy  # las salas, si cambió src/room.js, src/ai.js o el worker
```

Publicar las salas corta las carreras en curso: Cloudflare reinicia los Durable Objects con el código nuevo.

## Desarrollo

```sh
npm test              # pruebas de lógica, física, carrera y servidor
npm run dev           # recarga en vivo en http://127.0.0.1:5173/
node server.mjs       # en otra terminal, para tener AirPods durante el desarrollo
```
