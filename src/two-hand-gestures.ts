import type { TrackedHand } from './hand-worker';
import { HandGestures, type HandSample } from './hand-gestures';
import type { Point } from './physics';

export class TwoHandGestures {
  private single = new HandGestures();
  private owner?: TrackedHand;
  private pinched = false;
  private fist = false;
  private triangleAt = -Infinity;
  private triangle = false;
  private cooldownUntil = 0;

  reset(requireOpen = false) {
    this.single.reset(requireOpen);
    this.owner = undefined;
    this.pinched = this.fist = this.triangle = false;
    this.triangleAt = -Infinity;
  }

  rebase() { this.single.rebase(); }

  update(hands: TrackedHand[], aspect: number, now: number, project: (p: Point) => Point) {
    const distance = (a: Point, b: Point) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
    const size = (hand: TrackedHand) => (
      distance(hand.points[0], hand.points[9]) + distance(hand.points[5], hand.points[17])
    ) / 2;
    const pinchRatio = (hand: TrackedHand) => distance(hand.points[4], hand.points[8]) / Math.max(.025, size(hand));
    const closest = this.owner && hands.reduce<TrackedHand | undefined>((best, hand) => {
      const prior = this.owner!;
      if ((this.pinched || this.fist) && prior.side && hand.side && hand.side !== prior.side) return best;
      const gap = distance(hand.points[0], prior.points[0]);
      const bestGap = best ? distance(best.points[0], prior.points[0]) : Infinity;
      return gap < bestGap ? hand : best;
    }, undefined);
    const matched = closest && this.owner &&
      distance(closest.points[0], this.owner.points[0]) < Math.max(.065, size(closest) * 1.25);
    if ((this.pinched || this.fist) && !matched) return;
    let hand = matched ? closest : hands[0];
    if (!this.pinched && !this.fist && !this.triangle && hands.length === 2 &&
        hand && pinchRatio(hand) > .4) {
      const other = hands.find(item => item !== hand)!;
      if (pinchRatio(other) < .30) hand = other;
    }
    if (!hand) return;
    const sample: HandSample = { cursor: project(hand.points[8]), pinch: false, pose: 'neutral', side: hand.side };

    if (!this.pinched && !this.fist) {
      if (hands.length === 2) {
        const [a, b] = hands.map(item => item.points);
        const scale = (size(hands[0]) + size(hands[1])) / 2;
        const width = distance(a[0], b[0]);
        const gap = Math.max(distance(a[8], b[8]), distance(a[4], b[4]));
        const apex = { x: (a[8].x + b[8].x) / 2, y: (a[8].y + b[8].y) / 2 };
        const base = { x: (a[4].x + b[4].x) / 2, y: (a[4].y + b[4].y) / 2 };
        const ready = scale > .032 && gap < scale * .46 && base.y - apex.y > scale * .34 &&
          distance(apex, base) > scale * .55 && width > scale * 1.32;
        if (ready) {
          if (this.triangle) return { hand, sample };
          if (this.triangleAt === -Infinity) this.triangleAt = now;
          if (now >= this.cooldownUntil && now - this.triangleAt >= 270) {
            this.triangle = true;
            this.single.reset();
            sample.event = 'lights';
            this.cooldownUntil = now + 900;
          }
          return { hand, sample };
        }
      }
    }
    this.triangle = false;
    this.triangleAt = -Infinity;
    if (this.owner && (!matched || hand !== closest)) this.single.reset();
    const result = this.single.update(hand.points, aspect, now, project);
    if (!result) return;
    result.side = matched && hand === closest && this.owner?.side ? this.owner.side : hand.side;
    this.owner = { points: hand.points, side: result.side };
    this.pinched = result.pinch;
    this.fist = result.pose === 'fist';
    return { hand, sample: result };
  }
}
