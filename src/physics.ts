export type Point = { x: number; y: number };

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function distanceToSegment(point: Point, a: Point, b: Point) {
  const x = b.x - a.x, y = b.y - a.y;
  const t = clamp(((point.x - a.x) * x + (point.y - a.y) * y) / (x * x + y * y || 1), 0, 1);
  return Math.hypot(point.x - a.x - x * t, point.y - a.y - y * t);
}

type Particle = Point & { old: Point; rest: Point };
type Pin = { index: number; target: Point };

export class Strand {
  readonly points: Particle[];
  private readonly lengths: number[];
  private readonly drapedLengths: number[];
  private hold?: Pin;
  private settle = 180;
  private surface?: (point: Point) => Point;
  private acceleration = 0;

  constructor(path: Point[]) {
    this.points = path.map(point => ({ ...point, old: { ...point }, rest: { ...point } }));
    this.lengths = path.slice(1).map((point, i) => Math.hypot(point.x - path[i].x, point.y - path[i].y));
    this.drapedLengths = [...this.lengths];
  }

  grab(index: number, target: Point) {
    this.hold = { index, target };
    this.settle = 180;
  }

  release(surface: (point: Point) => Point) {
    this.hold = undefined;
    this.surface = surface;
    // Place rest anchors on actual branches. Only the springs move the beads.
    for (const point of this.points) {
      const target = surface(point);
      point.rest.x = target.x;
      point.rest.y = target.y;
    }
    for (let i = 0; i < this.lengths.length; i++) {
      const a = this.points[i].rest;
      const b = this.points[i + 1].rest;
      this.drapedLengths[i] = clamp(Math.hypot(b.x - a.x, b.y - a.y), this.lengths[i] * .61, this.lengths[i] * 1.15);
    }
    this.settle = 180;
  }

  shake(acceleration: number) {
    if (Math.abs(acceleration) < 8) return;
    this.acceleration = clamp(acceleration / 3600, -.75, .75);
    this.settle = Math.max(this.settle, 35);
  }

  cancel() {
    this.hold = undefined;
    this.settle = 180;
  }

  step(collide: (point: Point, index: number) => void) {
    if (!this.hold && this.settle-- <= 0) return false;
    const hold = this.hold;
    const points = this.points;
    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      const vx = (point.x - point.old.x) * .87;
      const vy = (point.y - point.old.y) * .87;
      point.old.x = point.x;
      point.old.y = point.y;
      if (hold?.index === i) {
        point.x = hold.target.x;
        point.y = hold.target.y;
        continue;
      }
      const attached = i === points.length - 1 || i % 11 === 0;
      const pull = hold ? .026 : attached ? .133 : .064;
      const surface = this.surface && !hold ? this.surface(point) : point;
      const inertia = this.acceleration * Math.max(0, 1 - point.y / 760) * (attached ? .24 : 1);
      point.x += vx + (point.rest.x - point.x) * pull + (surface.x - point.x) * .14 - inertia;
      point.y += vy + (point.rest.y - point.y) * pull + (surface.y - point.y) * .14 + (attached ? .035 : .24);
    }
    this.acceleration *= .62;
    const loose = !hold && this.surface ? points.map(point => this.surface!(point) !== point) : [];
    for (let pass = 0; pass < 9; pass++) {
      for (let edge = 0; edge < this.lengths.length; edge++) {
        const i = pass % 2 === 0 ? edge : this.lengths.length - 1 - edge;
        const a = points[i], b = points[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const distance = Math.hypot(dx, dy);
        if (distance < .001) continue;
        const wa = hold?.index === i ? 0 : 1, wb = hold?.index === i + 1 ? 0 : 1;
        const length = hold ? this.lengths[i] : this.drapedLengths[i];
        const stiffness = loose[i] || loose[i + 1] ? .32 : .85;
        const correction = (1 - length / distance) * stiffness / (wa + wb);
        a.x += dx * correction * wa;
        a.y += dy * correction * wa;
        b.x -= dx * correction * wb;
        b.y -= dy * correction * wb;
      }
      for (let i = 0; i < points.length; i++) {
        if (hold?.index !== i) collide(points[i], i);
      }
    }
    return true;
  }
}
