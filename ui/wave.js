// The sound wave while dictating: one bar for every tenth of a second, the newest at the right.
const STEP = 100, GAP = 6, WIDTH = 2.5, LOW = 3, QUIETEST = 0.02;

/** How high a bar is, from 0 to 1. Speech is quiet as numbers go, so soft sounds are lifted. */
export const height = (level) => Math.min(1, (Math.max(0, level) * 7) ** 0.7);

/** `push(level)` adds what the microphone hears, seen against the loudest of the last while, because some microphones are much quieter; the wave moves on by itself between `start` and `stop`. */
export function wave(canvas) {
  let bars = [], waiting = [], at = 0, frame = 0, loud = QUIETEST;

  function draw(now) {
    frame = requestAnimationFrame(draw);
    const { clientWidth: w, clientHeight: h } = canvas, scale = devicePixelRatio;
    if (!w || !h) return;
    if (now - at > STEP * 20) at = now - STEP;
    for (; now - at >= STEP; at += STEP) bars.push(waiting.shift() ?? (bars.at(-1) ?? 0) * 0.5);
    // What came late would otherwise lag behind the voice for good.
    if (waiting.length > 4) waiting = waiting.slice(-2);
    bars = bars.slice(-Math.ceil(w / GAP) - 2);
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) { canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); }
    const c = canvas.getContext('2d'), shift = ((now - at) / STEP) * GAP;
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, w, h);
    c.fillStyle = getComputedStyle(canvas).color;
    for (let i = 0, x = w - shift; x > -GAP; i++, x -= GAP) {
      const tall = LOW + (h - LOW) * height(bars[bars.length - 1 - i] ?? 0);
      // Bars come and go softly at both ends.
      c.globalAlpha = Math.max(0, Math.min(1, (w - x) / 12, (x + WIDTH) / 40));
      c.beginPath();
      c.roundRect(x, (h - tall) / 2, WIDTH, tall, WIDTH / 2);
      c.fill();
    }
  }

  return {
    push(level) { loud = Math.max(QUIETEST, level, loud * 0.995); waiting.push((level / loud) * 0.12); },
    start() { if (frame) return; bars = []; waiting = []; loud = QUIETEST; at = performance.now(); frame = requestAnimationFrame(draw); },
    stop() { cancelAnimationFrame(frame); frame = 0; },
  };
}
