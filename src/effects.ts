import { clamp, type Point } from './physics';
import { smooth } from './flow';

function spring(position: number, velocity: number, target: number, dt: number, stiffness: number, damping: number) {
  const acceleration = (target - position) * stiffness - velocity * damping;
  velocity += acceleration * dt;
  return { position: position + velocity * dt, velocity, acceleration };
}

export class TreeShake {
  private bend = 0;
  private lower = 0;
  private speed = 0;
  private lowerSpeed = 0;
  private target = 0;
  private held = false;
  private kickDirection = 1;
  private brushHeight = 450;
  private brushOffset = 0;
  private brushSpeed = 0;
  private wakeHeight = 0;
  private wakeStrength = 0;
  private guideY = 0;
  private guideTarget = 0;
  private guideOffset = 0;
  acceleration = 0;
  velocity = 0;

  grab() { this.held = true; }
  pull(distance: number) { this.target = clamp(distance * .77, -112, 112); }
  release() { this.held = false; this.target = 0; }

  kick(direction = this.kickDirection) {
    this.release();
    this.speed = 385 * direction;
    this.kickDirection *= -1;
  }

  brush(y: number, delta: number, palm = false) {
    this.brushHeight += (y - this.brushHeight) * (Math.abs(this.brushOffset) < .2 ? 1 : .3);
    const motion = clamp(delta, -56, 56);
    const limit = palm ? 245 : 125;
    this.brushSpeed = clamp(this.brushSpeed + motion * 4, -limit, limit);
    this.brushOffset = clamp(this.brushOffset + motion * (palm ? .19 : .1), -limit / 9, limit / 9);
    if (palm && Math.abs(motion) > 6 && Math.abs(this.wakeStrength) < 4) {
      this.wakeHeight = y;
      this.wakeStrength = motion * .34;
    }
  }

  guide(y?: number, force = 0) {
    if (y !== undefined) this.guideY += (y - this.guideY) * (Math.abs(this.guideOffset) < .3 ? 1 : .38);
    this.guideTarget = force;
  }

  offset(y: number) {
    const height = clamp((749 - y) / 643, 0, 1.08);
    const top = height ** 2.65;
    const local = this.brushOffset * Math.exp(-(((y - this.brushHeight) / 145) ** 2)) * Math.min(1, height * 4);
    const wake = this.wakeStrength * Math.exp(-(((y - this.wakeHeight) / 73) ** 2)) * Math.min(1, height * 4);
    const guide = this.guideOffset * Math.exp(-(((y - this.guideY) / 83) ** 2)) * Math.min(1, height * 4);
    return this.bend * top + this.lower * (height - top) + local + wake + guide;
  }

  step(dt: number) {
    const crown = spring(this.bend, this.speed, this.target, dt, this.held ? 105 : 42, this.held ? 16 : 6.6);
    const lower = spring(this.lower, this.lowerSpeed, this.bend * .52, dt, 25, 7.4);
    this.bend = crown.position;
    this.speed = crown.velocity;
    this.lower = lower.position;
    this.lowerSpeed = lower.velocity;
    this.guideOffset += (this.guideTarget - this.guideOffset) * (1 - Math.exp(-dt * 13));
    this.wakeHeight += dt * 230;
    this.wakeStrength *= Math.exp(-dt * 3.3);
    const brush = spring(this.brushOffset, this.brushSpeed, 0, dt, 56, 13);
    this.brushOffset = brush.position;
    this.brushSpeed = brush.velocity;
    this.acceleration = crown.acceleration + brush.acceleration * .62;
    this.velocity = crown.velocity;
    if (!this.held && Math.abs(this.bend) + Math.abs(this.lower) + Math.abs(this.speed) + Math.abs(this.lowerSpeed) < .02) {
      this.bend = this.lower = this.speed = this.lowerSpeed = this.velocity = 0;
    }
  }
}

type Light = { level: number; pulse: number };
type Wave = { start: number; on: boolean; previous?: Wave };

const duration = 330;
const delayFor = (y: number) => clamp((y - 75) / 675, 0, 1) * 760;

function levelAt(wave: Wave | undefined, delay: number, now: number): number {
  if (!wave) return 0;
  const elapsed = now - wave.start;
  const distance = wave.on ? delay : Math.max(0, 1130 - delay);
  const t = smooth(distance, distance + duration, elapsed);
  const initial = wave.previous ? levelAt(wave.previous, delay, wave.start) : wave.on ? 0 : 1;
  return initial + (Number(wave.on) - initial) * t;
}

export class PowerWave {
  on = false;
  private wave?: Wave;
  private flashAt = -Infinity;

  toggle(now: number, immediate: boolean) {
    this.on = !this.on;
    const previous = this.wave && now - this.wave.start < 1460 ? this.wave : undefined;
    this.wave = { start: immediate ? now - 1500 : now, on: this.on, previous };
    this.flashAt = immediate ? -Infinity : now;
  }

  lightUp(now: number) { if (!this.on) this.toggle(now, true); }

  sample(y: number, now: number, along = 0): Light {
    const delay = delayFor(y) + along * 370;
    const wave = this.wave;
    const level = levelAt(wave, delay, now);
    if (!wave) return { level, pulse: 0 };
    const local = now - wave.start - (wave.on ? delay : Math.max(0, 1130 - delay));
    const pulse = local > 0 && local < duration
      ? Math.sin(local / duration * Math.PI) ** 2 * (wave.on ? 1 : .72)
      : 0;
    return { level, pulse };
  }

  flash(now: number) {
    return 1 - smooth(0, 480, now - this.flashAt);
  }
}

export type ShedGlyph = Point & { glyph: string; appearance: string; vx: number; vy: number; age: number };

export function stepShed(glyph: ShedGlyph, dt: number) {
  glyph.age += dt;
  glyph.vy += 287 * dt;
  glyph.x += glyph.vx * dt;
  glyph.y += glyph.vy * dt;
  glyph.vx *= .993;
}
