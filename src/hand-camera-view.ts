import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { clamp, type Point } from './physics';

type Mode = 'hidden' | 'pip';
const edges = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

function cover(width: number, height: number, aspect: number, point: Point): Point {
  const fittedWidth = Math.max(width, height * aspect);
  const fittedHeight = Math.max(height, width / aspect);
  return {
    x: (width - fittedWidth) / 2 + point.x * fittedWidth,
    y: (height - fittedHeight) / 2 + point.y * fittedHeight,
  };
}

export class HandCameraView {
  readonly video = document.querySelector<HTMLVideoElement>('#hand-video')!;
  private readonly overlay = document.querySelector<HTMLCanvasElement>('#hand-landmarks')!;
  private readonly context = this.overlay.getContext('2d');
  private readonly controls = document.querySelector<HTMLElement>('#hand-view-controls')!;
  private readonly select = document.querySelector<HTMLSelectElement>('#hand-view')!;
  private readonly skeleton = document.querySelector<HTMLInputElement>('#hand-skeleton-toggle')!;
  private points?: NormalizedLandmark[];
  private second?: NormalizedLandmark[];
  private pinch = false;
  private fingertip?: Point;
  private active = false;
  private recording = false;

  constructor(private readonly onChange: () => void) {
    this.select.addEventListener('change', () => { this.apply(); this.onChange(); });
    this.skeleton.addEventListener('change', () => this.apply());
    window.addEventListener('resize', () => this.draw());
  }

  private get mode(): Mode { return !this.active ? 'hidden' : this.recording ? 'pip' : this.select.value as Mode; }
  private get aspect() { return this.video.videoWidth / this.video.videoHeight || 4 / 3; }

  enable(active: boolean) {
    this.active = active;
    if (!active) this.update();
    this.apply();
  }

  setRecording(recording: boolean) {
    this.recording = recording;
    this.apply();
  }

  private apply() {
    this.video.dataset.view = this.mode;
    this.overlay.dataset.view = this.mode;
    this.controls.hidden = !this.active;
    this.overlay.hidden = !this.active || !(this.recording || this.skeleton.checked);
    this.draw();
  }

  map = (point: Point): Point => ({
    x: clamp((1 - point.x - .10) / .8, 0, 1),
    y: clamp((point.y - .10) / .8, 0, 1),
  });

  update(points?: NormalizedLandmark[], pinch = false, fingertip?: Point, second?: NormalizedLandmark[]) {
    this.points = points;
    this.second = second;
    this.pinch = pinch;
    this.fingertip = fingertip;
    this.draw();
  }

  private draw() {
    const { context, overlay } = this;
    if (!context || overlay.hidden) return;
    const width = overlay.clientWidth;
    const height = overlay.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (overlay.width !== pixelWidth || overlay.height !== pixelHeight) {
      overlay.width = pixelWidth;
      overlay.height = pixelHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    if (this.second) this.drawHand(context, this.second, width, height);
    if (this.points) this.drawHand(context, this.points, width, height, this.fingertip, this.pinch);
  }

  private drawHand(context: CanvasRenderingContext2D, points: NormalizedLandmark[], width: number, height: number, fingertip?: Point, pinch = false) {
    const pip = this.mode === 'pip';
    const positions = points.map((point, index) => {
      if (!pip && index === 8 && fingertip) {
        return { x: fingertip.x * width, y: fingertip.y * height };
      }
      if (pip) return cover(width, height, this.aspect, { x: 1 - point.x, y: point.y });
      const position = this.map(point);
      return { x: position.x * width, y: position.y * height };
    });
    const ink = getComputedStyle(document.documentElement).color;
    context.strokeStyle = context.fillStyle = context.shadowColor = ink;
    context.globalAlpha = this.recording ? .86 : .66;
    context.lineWidth = this.recording ? 1.55 : pip ? 1 : 1.3;
    context.beginPath();
    for (const [a, b] of edges) {
      context.moveTo(positions[a].x, positions[a].y);
      context.lineTo(positions[b].x, positions[b].y);
    }
    context.stroke();
    context.shadowBlur = pip ? 4 : 7;
    context.globalAlpha = .86;
    positions.forEach((point, i) => {
      if (i === 8 && !pip && fingertip) return; // The animated scene cursor marks this joint.
      const tip = i > 0 && i % 4 === 0;
      context.shadowBlur = this.recording ? (tip ? 10 : 3) : pip ? 4 : 7;
      context.beginPath();
      context.arc(point.x, point.y, i === 8 ? (pinch ? 2.4 : 4) : this.recording && tip ? 2.3 : pip ? 1.35 : 2, 0, Math.PI * 2);
      if (i === 8 && !pinch) context.stroke();
      else context.fill();
    });
    context.shadowBlur = 0;
    context.globalAlpha = 1;
  }
}
