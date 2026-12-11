import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { clamp, type Point } from './physics';

type Pose = 'neutral' | 'point' | 'palm' | 'fist' | 'peace';
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const dwell: Record<Pose, number> = { neutral: 85, point: 72, palm: 90, fist: 155, peace: 240 };

export type HandSample = {
  cursor: Point;
  side?: 'Left' | 'Right';
  pinch: boolean;
  change?: 'close' | 'open';
  pose: Pose;
  palm?: { center: Point; motion: Point };
  event?: 'compress' | 'reveal' | 'theme' | 'lights';
};

export class HandGestures {
  private position?: Point;
  private palmPosition?: Point;
  private previousTime?: number;
  private pinched = false;
  private waitForOpen = false;
  private thresholdFrames = 0;
  private pose: Pose = 'neutral';
  private candidate: Pose = 'neutral';
  private since = 0;
  private quietUntil = 0;
  private compressed = false;
  private peaceLatched = false;
  private nextTheme = 0;

  reset(requireOpen = false) {
    this.rebase();
    this.pinched = this.compressed = this.peaceLatched = false;
    this.pose = this.candidate = 'neutral';
    this.waitForOpen = requireOpen;
    this.thresholdFrames = this.quietUntil = 0;
  }

  rebase() { this.position = this.palmPosition = this.previousTime = undefined; }

  update(points: NormalizedLandmark[], aspect: number, time: number, project: (point: Point) => Point): HandSample | undefined {
    if (points.length < 21) return;
    const target = project(points[8]);
    const delta = clamp(time - (this.previousTime ?? time - 42), 12, 95);
    this.previousTime = time;
    const speed = this.position ? distance(target, this.position) / delta : 0;
    const blend = 1 - Math.exp(-delta / (speed > .0018 ? 22 : 47));
    this.position = this.position ? {
      x: this.position.x + (target.x - this.position.x) * blend,
      y: this.position.y + (target.y - this.position.y) * blend,
    } : target;
    const length = (a: number, b: number) => Math.hypot(
      (points[a].x - points[b].x) * aspect, points[a].y - points[b].y,
      (points[a].z - points[b].z) * aspect * .72,
    );
    const handSize = (length(0, 9) + length(5, 17)) * .5;
    if (handSize < .028) return;
    const ratio = length(4, 8) / handSize;
    const extended = [5, 9, 13, 17].map(base => {
      const tip = base + 3, joint = base + 1;
      const reach = length(base, tip);
      const chain = length(base, joint) + length(joint, joint + 1) + length(joint + 1, tip);
      return reach > chain * .78 && length(0, tip) > length(0, joint) * 1.10;
    });
    const [index, middle, ring, pinky] = extended;
    const fist = !extended.some(Boolean) && [8, 12, 16, 20].every(i => length(i - 3, i) < handSize * .75);
    const raw: Pose = extended.every(Boolean) && ratio > .56 ? 'palm'
      : fist ? 'fist' : index && middle && !ring && !pinky ? 'peace'
      : index && !middle && !ring && !pinky ? 'point' : 'neutral';

    if (this.waitForOpen) {
      if (ratio > .49) this.waitForOpen = false;
      return { cursor: this.position, pinch: false, pose: 'neutral' };
    }
    const canPinch = !this.compressed && (!fist && (index || this.pose === 'point' || ratio < .23));
    const crosses = this.pinched ? ratio > .49 : ratio < .32 && canPinch;
    this.thresholdFrames = crosses ? this.thresholdFrames + 1 : 0;
    let change: HandSample['change'];
    if (this.thresholdFrames >= 2) {
      this.pinched = !this.pinched;
      this.thresholdFrames = 0;
      this.quietUntil = time + 180;
      change = this.pinched ? 'close' : 'open';
    }
    const sample: HandSample = { cursor: this.position, pinch: this.pinched, change, pose: 'neutral' };
    if (this.pinched || time < this.quietUntil) {
      this.candidate = this.pose = 'neutral';
      this.since = time;
      this.palmPosition = undefined;
      return sample;
    }

    if (raw !== this.candidate) { this.candidate = raw; this.since = time; }
    if (raw !== this.pose && time - this.since >= dwell[raw]) {
      this.pose = raw;
      if (raw !== 'peace') this.peaceLatched = false;
      if (raw === 'fist' && !this.compressed) {
        this.compressed = true;
        sample.event = 'compress';
      } else if (raw === 'palm' && this.compressed) {
        this.compressed = false;
        this.quietUntil = time + 350;
        sample.event = 'reveal';
      } else if (raw === 'peace' && !this.peaceLatched && !this.compressed && time >= this.nextTheme) {
        this.peaceLatched = true;
        this.nextTheme = time + 850;
        sample.event = 'theme';
      }
    }
    sample.pose = this.pose;
    if (this.compressed) { sample.pose = 'fist'; return sample; }
    if (sample.event === 'reveal') return sample;

    if (raw === 'palm' && this.pose === 'palm') {
      const center = project({ x: (points[0].x + points[9].x) * .5, y: (points[0].y + points[9].y) * .5 });
      const prior = this.palmPosition ?? center;
      this.palmPosition = { x: prior.x * .28 + center.x * .72, y: prior.y * .28 + center.y * .72 };
      sample.palm = { center: this.palmPosition, motion: {
        x: (this.palmPosition.x - prior.x) * 42 / delta, y: (this.palmPosition.y - prior.y) * 42 / delta,
      } };
    } else this.palmPosition = undefined;
    return sample;
  }
}
