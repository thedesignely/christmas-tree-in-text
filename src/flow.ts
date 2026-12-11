import { layoutNextLineRange, materializeLineRange, prepareWithSegments, type LayoutCursor } from '@chenglou/pretext';
import { clamp, type Point } from './physics';
import { blend, css, initialTheme, transitionMs, treeInks, type TreeInk } from './theme';

export type Interval = { left: number; right: number };
export type Circle = Point & { radius: number };
export type Capsule = { a: Point; b: Point; radius: number };
type Row = { y: number; spans: Interval[] };
type Run = { key: string; text: string; x: number; opacity: number; slot: Interval };

export const sceneWidth = 900;
export const sceneHeight = 790;
const pitch = 8.65;
const font = 'bold 9.5px "Courier New", monospace';
const alphabet = 'AAVWYX1470MNHKAFVWT02379QZLNYTVX468';
const minWidth = 7.5;

export function noise(x: number, y = 0) {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export const smooth = (start: number, finish: number, time: number) => {
  const t = clamp((time - start) / (finish - start), 0, 1);
  return t * t * (3 - 2 * t);
};

const boughs = Array.from({ length: 14 }, (_, index) => {
  const reach = 23 + index * 24.4 + 20 * Math.sin(index / 13 * Math.PI);
  return {
    height: 124 + index * 40.8,
    left: reach * (.86 + .27 * noise(index, 12)),
    right: reach * (.88 + .25 * noise(index, 27)),
    fall: 18 + index * 2.1,
    depth: 39 + index * 2,
    tipLift: 7 + 10 * noise(index, 32),
    phase: noise(index, 9) * 7,
  };
});

export function foliage(x: number, y: number) {
  const mid = 451 + 5 * Math.sin(y / 86) + 6 * Math.sin(y / 41);
  const dx = x - mid;
  const taper = Math.max(0, (y - 103) * .268);
  let shade = Math.abs(dx) < taper && y > 104 && y < 727 ? 3.6 + Math.sin(dx * .06 + y * .12) * .8 : -1;

  for (const bough of boughs) {
    const r = Math.abs(dx) / (dx < 0 ? bough.left : bough.right);
    if (r > 1.035) continue;
    const side = Math.sign(dx);
    const wave = Math.sin(r * 8.4 + bough.phase + side * 1.3) * 10 * r;
    const needles = Math.sin(r * 42 + bough.phase + side) * (1.4 + 5 * r ** 1.5);
    const tip = bough.tipLift * smooth(.59, 1, r);
    const spine = bough.height + bough.fall * Math.sin(r * 1.78) + wave + needles - tip;
    const width = bough.depth * Math.max(0, 1 - r ** 2.5);
    const top = spine - width * .21;
    const bottom = spine + width * .79 + Math.sin(x * .14 + bough.phase) * 5 * r;

    if (y >= top && y <= bottom) {
      const edge = (y - top) / Math.max(1, bottom - top);
      const ink = .45 + edge * 3.8 + Math.sin(r * 18 + bough.phase) * .6;
      shade = shade < 0 ? ink : Math.min(shade, ink);
    }

    // A few thinner branches fork away from each main bough. Their narrow
    // wedges make irregular tips and gaps without perforating the trunk.
    const fork = (r - .48) / .49;
    if (fork > 0 && fork < 1) {
      const forkTop = spine + 8 + bough.depth * .49 * (1 - fork) + Math.sin(fork * 6 + bough.phase) * 5;
      const forkWidth = 16 * Math.sin(fork * Math.PI) * (1 - fork * .64);
      if (y >= forkTop && y <= forkTop + forkWidth) {
        const ink = 2.65 + (y - forkTop) / Math.max(1, forkWidth);
        shade = shade < 0 ? ink : Math.min(shade, ink);
      }
    }
  }
  if (shade < 0 && y > 704 && y < 750 && Math.abs(x - 451) < 17 + (y - 704) ** 2 / 97) return 1.9;
  return shade;
}

export function circleInterval({ x, y, radius }: Circle, top: number, bottom: number): Interval | undefined {
  const dy = Math.max(top - y, y - bottom, 0);
  if (dy >= radius) return;
  const half = Math.sqrt(radius * radius - dy * dy);
  return { left: x - half, right: x + half };
}

export function capsuleInterval({ a, b, radius }: Capsule, top: number, bottom: number): Interval | undefined {
  if (Math.max(a.y, b.y) < top - radius || Math.min(a.y, b.y) > bottom + radius) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dy) < .001) {
    const d = Math.max(top - a.y, a.y - bottom, 0);
    const half = Math.sqrt(Math.max(0, radius ** 2 - d ** 2));
    return { left: Math.min(a.x, b.x) - half, right: Math.max(a.x, b.x) + half };
  }

  // Project the true rounded footprint, including the tangent extrema
  // of diagonal segments close to each edge of the text line.
  const tangent = radius * Math.abs(dx) / Math.hypot(dx, dy);
  let left = Infinity;
  let right = -Infinity;
  const include = (t: number) => {
    const x = a.x + dx * t;
    const y = a.y + dy * t;
    const d = Math.max(top - y, y - bottom, 0);
    if (d > radius) return;
    const half = Math.sqrt(Math.max(0, radius ** 2 - d ** 2));
    left = Math.min(left, x - half);
    right = Math.max(right, x + half);
  };
  include(0);
  include(1);
  for (const y of [top - radius, top - tangent, top, bottom, bottom + tangent, bottom + radius]) {
    include(clamp((y - a.y) / dy, 0, 1));
  }
  return Number.isFinite(left) ? { left, right } : undefined;
}

export function availableSpans(base: Interval[], blocked: Interval[]): Interval[] {
  const sorted = blocked.sort((a, b) => a.left - b.left);
  const result: Interval[] = [];
  for (const { left, right } of base) {
    let x = left;
    for (const obstacle of sorted) {
      if (obstacle.right <= x) continue;
      if (obstacle.left >= right) break;
      if (obstacle.left - x >= minWidth) result.push({ left: x, right: obstacle.left });
      x = Math.max(x, obstacle.right);
      if (x >= right) break;
    }
    if (right - x >= minWidth) result.push({ left: x, right });
  }
  return result;
}

// Every slot consumes the same stream, including when a moving rope divides a row.
const stream = Array.from({ length: 7400 }, (_, index) => alphabet[Math.floor(noise(index, 3) * alphabet.length)]).join('');
const text = prepareWithSegments(stream, font);

type DisplayEffects = {
  shift: (y: number) => number;
  power: (y: number) => { level: number; pulse: number };
};

export class TreeFlow {
  private readonly rows: Row[] = [];
  private lines: Run[][] = [];
  private inks: CanvasGradient[][] = [];
  private shades: number[][] = [];
  private theme = initialTheme;
  private from: TreeInk[] = [];
  private switchedAt = -Infinity;
  private advance: number;
  private holes = new Map<number, Map<number, { start: number; finish: number }>>();
  private shedSeed = 0;

  constructor(context: CanvasRenderingContext2D) {
    context.font = font;
    this.advance = context.measureText('M').width;
    for (let y = 106; y < 750; y += pitch) {
      const spans: Interval[] = [];
      let left: number | undefined;
      for (let x = 84; x <= 826; x += 2) {
        const inside = x < 826 && foliage(x, y) >= 0;
        if (inside && left === undefined) left = x;
        if (!inside && left !== undefined) {
          if (x - left >= minWidth) spans.push({ left, right: x - 1 });
          left = undefined;
        }
      }
      this.rows.push({ y, spans });
    }
  }

  configure(context: CanvasRenderingContext2D) {
    this.shades = this.rows.map(({ y }) => Array.from({ length: 76 }, (_, i) => {
      const x = 80 + i * 10;
      const shade = foliage(x, y);
      const grain = Math.sin(x * .17 + y * .26) * .72 + Math.sin(x * .035 - y * .145) * .96;
      return clamp(Math.floor(shade + grain + .72), 0, 5);
    }));
    this.inks = treeInks.map(ink => this.rows.map((_, row) => this.gradient(context, row, ink)));
    this.from = this.rows.map(() => treeInks[this.theme]);
    this.switchedAt = -Infinity;
  }

  private gradient(context: CanvasRenderingContext2D, row: number, colours: TreeInk) {
    const ink = context.createLinearGradient(80, 0, 830, 0);
    this.shades[row].forEach((shade, i) => ink.addColorStop(i / 75, css(colours[shade])));
    return ink;
  }

  private wave(row: number, now: number) {
    const delay = row / (this.rows.length - 1) * 490;
    return smooth(delay, delay + (transitionMs - 490), now - this.switchedAt);
  }

  private rowColours(row: number, now: number): TreeInk {
    const progress = this.wave(row, now);
    return treeInks[this.theme].map((ink, i) => blend(this.from[row][i], ink, progress)) as TreeInk;
  }

  switchTheme(theme: number, now: number, animate: boolean) {
    this.from = this.rows.map((_, row) => this.rowColours(row, now));
    this.theme = theme;
    this.switchedAt = animate ? now : -Infinity;
  }

  reset() {
    this.lines = [];
    this.holes.clear();
  }

  surfaceNear(point: Point) {
    if (foliage(point.x, point.y) >= 0) return point;
    let distance = Infinity;
    let closest = point;
    for (const { y, spans } of this.rows) {
      const dy = (point.y - y) * 1.75;
      if (dy * dy >= distance) continue;
      for (const span of spans) {
        const inset = Math.min(9, (span.right - span.left) / 3);
        const x = clamp(point.x, span.left + inset, span.right - inset);
        const taper = Math.max(0, 20 - (span.right - span.left));
        const d = (x - point.x) ** 2 + dy * dy + taper * taper * .65;
        if (d < distance) {
          distance = d;
          closest = { x, y };
        }
      }
    }
    return closest;
  }

  shed(count: number, now: number) {
    const released: Array<Point & { glyph: string; strength: number }> = [];
    for (let i = 0; i < count; i++) {
      const seed = ++this.shedSeed;
      const row = Math.floor(noise(seed, 7) ** 1.7 * (this.rows.length - 10));
      const runs = this.lines[row];
      if (!runs?.length) continue;
      const run = runs[Math.floor(noise(seed, 13) * runs.length)];
      const index = Math.floor(noise(seed, 4) * run.text.length);
      const x = run.x + index * this.advance;
      const cell = Math.round(x / this.advance);
      const holes = this.holes.get(row) ?? new Map();
      if ((holes.get(cell)?.finish ?? 0) > now) continue;
      const start = now + 255 + noise(seed, 3) * 700;
      holes.set(cell, { start, finish: start + 420 + noise(seed, 2) * 350 });
      this.holes.set(row, holes);
      released.push({ x, y: this.rows[row].y, glyph: run.text[index], strength: noise(seed, 15) });
    }
    return released;
  }

  layout(capsules: Capsule[], circles: Circle[], animate: boolean) {
    let cursor: LayoutCursor = { segmentIndex: 0, graphemeIndex: 0 };
    const priorLines = this.lines;
    this.lines = this.rows.map(({ y, spans }, row) => {
      const blocked: Interval[] = [];
      const top = y - pitch / 2;
      const bottom = y + pitch / 2;
      for (const circle of circles) {
        const interval = circleInterval(circle, top, bottom);
        if (interval) blocked.push(interval);
      }
      for (const capsule of capsules) {
        const interval = capsuleInterval(capsule, top, bottom);
        if (interval) blocked.push(interval);
      }
      const runs: Run[] = [];
      for (const slot of availableSpans(spans, blocked)) {
        const left = slot.left + .9;
        const right = slot.right - .9;
        const capacity = right - left;
        const range = layoutNextLineRange(text, capacity, cursor);
        if (!range || range.width > capacity) continue;
        const line = materializeLineRange(text, range);
        const key = cursor.segmentIndex + ':' + cursor.graphemeIndex;
        cursor = range.end;
        if (!line.text) continue;
        const inkWidth = Math.max(line.width, line.text.length * this.advance);
        if (inkWidth > capacity + .01) continue;
        const target = left + Math.max(0, capacity - inkWidth) * .5;
        const previous = animate ? priorLines[row]?.find(run =>
          run.key === key || Math.min(run.slot.right, slot.right) - Math.max(run.slot.left, slot.left) > 5,
        ) : undefined;
        // Ease within the new slot so ink always stays clear of the moving rope.
        const x = previous ? clamp(previous.x + (target - previous.x) * .36, left, Math.max(left, right - inkWidth)) : target;
        const opacity = previous ? Math.min(1, previous.opacity + .24) : animate && priorLines.length ? .54 : 1;
        runs.push({ key, text: line.text, x, opacity, slot });
      }
      return runs;
    });
  }

  snapshot(now: number) {
    const glyphs: Array<Point & { glyph: string; colour: string }> = [];
    this.lines.forEach((runs, row) => {
      const y = this.rows[row].y;
      const colours = this.rowColours(row, now).map(css);
      for (const run of runs) {
        for (let i = 0; i < run.text.length; i++) {
          const x = run.x + i * this.advance;
          const shade = this.shades[row][clamp(Math.round((x - 80) / 10), 0, 75)];
          glyphs.push({ x, y, glyph: run.text[i], colour: colours[shade] });
        }
      }
    });
    return glyphs;
  }

  draw(context: CanvasRenderingContext2D, time: number, now: number, twinkle: string, opening: number, effects: DisplayEffects, opacity = 1) {
    context.save();
    context.font = font;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    this.lines.forEach((runs, row) => {
      const y = this.rows[row].y;
      const shift = effects.shift(y);
      const power = effects.power(y);
      const holes = this.holes.get(row);
      const ink = now - this.switchedAt < transitionMs
        ? this.gradient(context, row, this.rowColours(row, now))
        : this.inks[this.theme][row];
      context.fillStyle = ink;
      if (holes) {
        for (const [cell, hole] of holes) if (hole.finish <= now) holes.delete(cell);
        if (!holes.size) this.holes.delete(row);
      }
      for (const run of runs) {
        if (opening < 1.94) {
          this.assembleRun(context, run, row, y, opening);
          continue;
        }
        let start = 0;
        while (start < run.text.length) {
          const x = run.x + start * this.advance;
          const lane = Math.floor(x / 14);
          const count = Math.min(run.text.length - start, Math.max(1, Math.ceil(((lane + 1) * 14 - x) / this.advance)));
          const speed = 14 + noise(lane, 47) * 54;
          const phase = Math.floor((y - time * speed) / pitch);
          const band = noise(lane, phase);
          const head = (y - time * speed + noise(lane, 99) * 220) % 220;
          const distance = (head + 220) % 220;
          const highlight = Math.max(0, 1 - distance / 40) ** 2 * smooth(0, .55, time);
          const glint = time > 0 && highlight > .67 && band > .77;
          let chars = run.text.slice(start, start + count);
          if (time > 0 && band > .53) {
            const index = Math.floor(noise(lane, phase + 52) * count);
            const glyph = glint ? '+' : alphabet[Math.floor(noise(phase, lane) * alphabet.length)];
            chars = chars.slice(0, index) + glyph + chars.slice(index + 1);
          }
          const light = .61 + noise(lane, row + 29) * .33;
          const litLane = noise(lane, row) < power.pulse * .85 + power.level * .19;
          const glow = litLane ? power.level * .12 + power.pulse * .43 : 0;
          const inkOpacity = opacity * run.opacity * Math.min(1, light + highlight * .39 + power.level * .13 + glow);
          const accent = glint || litLane;
          if (accent) context.fillStyle = twinkle;
          if (glow > .23) {
            context.shadowColor = twinkle;
            context.shadowBlur = 3.8;
          }
          context.globalAlpha = inkOpacity;
          if (holes?.size) {
            for (let i = 0; i < count; i++) {
              const at = x + i * this.advance;
              const cell = Math.round(at / this.advance);
              const missing = holes.get(cell);
              const fade = missing ? smooth(missing.start, missing.finish, now) : 1;
              if (missing && fade >= 1) holes.delete(cell);
              if (fade > .01) {
                context.globalAlpha = inkOpacity * fade;
                context.fillText(chars[i], at + shift, y);
              }
            }
          } else {
            context.fillText(chars, x + shift, y);
          }
          if (accent) context.fillStyle = ink;
          if (glow > .23) context.shadowBlur = 0;
          start += count;
        }
      }
    });
    context.restore();
  }

  private assembleRun(context: CanvasRenderingContext2D, run: Run, row: number, y: number, time: number) {
    for (let i = 0; i < run.text.length; i++) {
      const x = run.x + i * this.advance;
      const lane = Math.floor(x / 10);
      const leader = noise(lane, 13);
      const seed = noise(x, y);
      const start = .045 + leader * .39 + (1 - y / sceneHeight) * .10 + seed * .10;
      const progress = clamp((time - start) / (.97 + leader * .19 + seed * .12), 0, 1);
      if (progress === 0) continue;
      const land = 1 - (1 - progress) ** 2.4;
      const drift = (noise(lane, 30) - .5) * (225 + 106 * seed);
      const originY = -42 - leader * 310 + y * .49;
      const fromRain = smooth(0, .83, progress);
      const opacity = .61 + noise(Math.floor(x / 14), row + 29) * .33;
      context.globalAlpha = run.opacity * opacity * smooth(0, .13, progress) * (.38 + .62 * land);
      const glyph = progress > .84 ? run.text[i] : alphabet[(Math.floor(x + y + time * 9) + i) % alphabet.length];
      context.fillText(glyph, x + drift * (1 - fromRain), originY + (y - originY) * land);
    }
  }
}
