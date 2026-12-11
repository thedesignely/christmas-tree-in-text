import { noise, smooth } from './flow';
import type { Point } from './physics';

export const goldLight = '#ffdf8a';
export type MagicGlyph = Point & { glyph: string; colour: string };
type SparkGlyph = MagicGlyph & { angle: number; radius: number; orbit: number; seed: number };

const center = { x: 450, y: 395 };
const gatherMs = 640;
const revealMs = 1580;
const spiralMs = 1940;

export class TreeMagic {
  private glyphs: SparkGlyph[] = [];
  private phase: 'idle' | 'compressed' | 'reveal' = 'idle';
  private changed = 0;
  private leaving = 1;
  private spiral?: { start: number; direction: number };

  get compressed() { return this.phase === 'compressed'; }

  compress(now: number, glyphs: MagicGlyph[]) {
    if (this.phase !== 'idle' || !glyphs.length) return;
    this.glyphs = glyphs.map((item, i) => ({
      ...item, angle: noise(i, 8) * Math.PI * 2, radius: Math.sqrt(noise(i, 19)),
      orbit: .5 + noise(i, 49) * .8, seed: noise(i, 27),
    }));
    this.changed = now;
    this.phase = 'compressed';
  }

  reveal(now: number) {
    if (this.phase !== 'compressed') return;
    this.leaving = smooth(0, gatherMs, now - this.changed);
    this.changed = now;
    this.phase = 'reveal';
  }

  reset() {
    this.phase = 'idle';
    this.glyphs.length = 0;
    this.spiral = undefined;
  }

  step(now: number, finishLights: () => void) {
    if (this.phase === 'reveal' && now - this.changed >= revealMs) {
      this.phase = 'idle';
      this.glyphs.length = 0;
    }
    if (this.spiral && now - this.spiral.start >= spiralMs) {
      this.spiral = undefined;
      finishLights();
    }
  }

  weight(now: number) {
    if (this.phase === 'compressed') return smooth(0, 100, now - this.changed);
    if (this.phase === 'reveal') return 1 - smooth(revealMs - 270, revealMs, now - this.changed);
    return 0;
  }

  cast(now: number, direction: number) { this.spiral = { start: now, direction }; }

  light(y: number, now: number) {
    if (!this.spiral) return { level: 0, pulse: 0 };
    const elapsed = now - this.spiral.start;
    const reach = (752 - y) / 695 * (spiralMs - 400);
    const charge = smooth(reach, reach + 250, elapsed);
    return { level: charge, pulse: 1 - smooth(32, 240, Math.abs(elapsed - reach - 95)) };
  }

  drawGlyphs(ctx: CanvasRenderingContext2D, now: number, shift: (y: number) => number) {
    const alpha = this.weight(now);
    if (alpha <= 0) return;
    const t = Math.max(0, now - this.changed);
    const held = this.phase === 'compressed';
    const gather = held ? smooth(0, gatherMs, t) : this.leaving;
    const fly = held ? 0 : smooth(0, 360, t);
    const rebuild = held ? 0 : smooth(360, revealMs - 120, t);
    const spinTime = now;
    ctx.save();
    ctx.font = `bold ${9.5 - gather * (1 - rebuild) * 2}px "Courier New", monospace`;
    ctx.textAlign = 'left';
    for (const item of this.glyphs) {
      const spin = item.angle + spinTime * .0016 * item.orbit;
      const swirlX = Math.cos(spin);
      const swirlY = Math.sin(spin);
      const ballX = center.x + swirlX * item.radius * 82;
      const ballY = center.y + swirlY * item.radius * 78 + Math.sin(now / 480) * 9;
      const burst = fly * (1 - rebuild) * (85 + item.seed * 183);
      const compressed = gather * (1 - rebuild);
      const x = item.x + shift(item.y) + (ballX - item.x - shift(item.y)) * compressed + Math.cos(item.angle) * burst;
      const y = item.y + (ballY - item.y) * compressed + Math.sin(item.angle) * burst;
      const sparkle = item.seed > .91;
      ctx.fillStyle = sparkle && compressed > .25 ? goldLight : item.colour;
      const dense = item.seed < .66 ? .95 : .53;
      ctx.globalAlpha = alpha * (1 - compressed * dense);
      ctx.fillText(item.glyph, x, y);
    }
    ctx.fillStyle = goldLight;
    ctx.shadowColor = goldLight;
    ctx.shadowBlur = 8;
    for (let i = 0; i < 38; i++) {
      const angle = i * 2.4 + now * .002;
      const radius = 87 + 20 * noise(i, 3) + fly * (1 - rebuild) * (40 + 160 * noise(i, 17));
      ctx.globalAlpha = alpha * gather * (1 - rebuild) * (.3 + noise(i, 8) * .68);
      ctx.fillText(i % 5 ? '·' : '✦', center.x + Math.cos(angle) * radius, center.y + Math.sin(angle) * radius * .85);
    }
    ctx.restore();
  }

  drawSpiral(ctx: CanvasRenderingContext2D, now: number, shift: (y: number) => number, front: boolean, lightBackground: boolean) {
    if (!this.spiral) return;
    const age = now - this.spiral.start;
    const phase = age / (spiralMs - 320);
    ctx.save();
    ctx.fillStyle = lightBackground ? '#ac641b' : goldLight;
    ctx.shadowColor = goldLight;
    ctx.shadowBlur = lightBackground ? 4 : 9;
    for (let i = 0; i < 106; i++) {
      const lift = phase - i / 154;
      if (lift < 0 || lift > 1) continue;
      const angle = lift * Math.PI * 8.6 * this.spiral.direction;
      const near = Math.sin(angle) >= 0;
      if (near !== front) continue;
      const y = 745 - lift * 667;
      const radius = 329 * (1 - lift) ** .86 + 21;
      const x = center.x + Math.cos(angle) * radius + shift(y);
      const spread = 2 + i * .10;
      ctx.globalAlpha = (1 - i / 112) ** .78 * (near ? 1 : .55);
      ctx.font = `bold ${i % 12 === 0 ? 14 : 8 + noise(i, 14) * 5}px "Courier New", monospace`;
      ctx.fillText(i % 12 === 0 ? '✦' : i % 4 ? '·' : '+',
        x + (noise(i, 2) - .5) * spread, y + (noise(i, 3) - .5) * spread * 3);
    }
    ctx.restore();
  }
}
