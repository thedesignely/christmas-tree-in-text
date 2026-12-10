import { clamp, type Point } from './physics';
import { noise } from './flow';
import type { Accent } from './theme';

export const baubleSizes = [16, 24, 32];
type Bead = Point & { glyph: string; opacity: number; size: number };

const stamps = baubleSizes.map(radius => {
  const beads: Bead[] = [];
  for (let row = -radius; row <= radius; row += 5.2) {
    for (let column = -radius; column <= radius; column += 4.6) {
      const x = column + (Math.round(row / 5.2) % 2) * .9;
      const y = row;
      if (Math.hypot(x, y) > radius - 2) continue;
      const light = Math.max(0, 1 - Math.hypot(x + radius * .33, y + radius * .39) / (radius * 1.4));
      const ink = noise(x, y);
      const glyph = light > .72 ? '✦' : ink > .73 ? 'o' : ink > .29 ? '0' : '·';
      beads.push({ x, y, glyph, size: glyph === '✦' ? 6.3 : 7.2, opacity: .52 + light * .46 + ink * .09 });
    }
  }
  return beads;
});

export class Bauble {
  private pivot: Point;
  private angle = 0;
  private velocity = 0;
  readonly radius: number;
  readonly length: number;

  constructor(center: Point, readonly size: number, readonly accent: Accent) {
    this.radius = baubleSizes[size];
    this.length = this.radius + 11;
    this.pivot = { x: center.x, y: center.y - this.length };
  }

  get anchor() { return this.pivot; }

  get center() {
    return {
      x: this.pivot.x - Math.sin(this.angle) * this.length,
      y: this.pivot.y + Math.cos(this.angle) * this.length,
    };
  }

  hold(center: Point) {
    this.pivot = { x: center.x, y: center.y - this.length };
    this.angle = this.velocity = 0;
  }

  release(impulse: number) {
    this.velocity = Math.abs(impulse) < .4 ? .026 : clamp(-impulse * .007, -.105, .105);
  }

  step(fits: (center: Point) => boolean, acceleration: number) {
    this.velocity += clamp(acceleration / 200000, -.034, .034) * (33 / this.length);
    if (Math.abs(this.angle) + Math.abs(this.velocity) < .0015) {
      if (this.angle === 0) return false;
      if (fits({ x: this.pivot.x, y: this.pivot.y + this.length })) this.angle = 0;
      this.velocity = 0;
      return this.angle === 0;
    }
    const prior = this.angle;
    this.velocity = (this.velocity - .054 * Math.sin(this.angle)) * .946;
    this.angle = clamp(this.angle + this.velocity, -.4, .4);
    if (!fits(this.center)) {
      this.angle = prior;
      this.velocity *= -.33;
    }
    return Math.abs(prior - this.angle) > .0001;
  }

  draw(context: CanvasRenderingContext2D, ink: string, glow: string, reveal: number, light: number, shift: (y: number) => number) {
    context.save();
    const sin = Math.sin(this.angle);
    const cos = Math.cos(this.angle);
    const stamp = (glyph: string, x: number, y: number) => {
      const worldY = this.pivot.y + x * sin + y * cos;
      context.fillText(glyph, this.pivot.x + x * cos - y * sin + shift(worldY), worldY);
    };
    context.fillStyle = ink;
    context.font = 'bold 8px "Courier New", monospace';
    context.globalAlpha = reveal * .74;
    stamp('│', 0, 2);
    stamp('⌂', 0, 9);
    if (light > .16) {
      context.shadowColor = glow;
      context.shadowBlur = light * 8;
    }
    for (const bead of stamps[this.size]) {
      context.fillStyle = light > .13 && bead.opacity > .86 ? glow : ink;
      context.globalAlpha = reveal * Math.min(1, bead.opacity + light * .37);
      context.font = `bold ${bead.size}px "Courier New", monospace`;
      stamp(bead.glyph, bead.x, this.length + bead.y);
    }
    context.restore();
  }
}
