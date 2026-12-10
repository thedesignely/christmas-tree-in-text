import { foliage, noise, sceneHeight, sceneWidth, smooth, TreeFlow, type Capsule, type Circle } from './flow';
import { clamp, distanceToSegment, Strand, type Point } from './physics';
import { blend, css, initialTheme, rgb, ThemeControls, themes, transitionMs, type Accent, type RGB } from './theme';
import { Bauble, baubleSizes } from './bauble';
import { PowerWave, TreeShake, stepShed, type ShedGlyph } from './effects';
import './style.css';

const canvas = document.querySelector<HTMLCanvasElement>('#tree')!;
const ctx = canvas.getContext('2d')!;
const flow = new TreeFlow(ctx);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const close = (a: Point, b: Point, radius: number) =>
  (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < radius ** 2;

const openingDuration = 2680;
const beadSpacing = 8.4;
const ribbonOffset = 10.4;
const ribbonRadius = 16.7;
const strandClearance = 33;
const maxStrandLength = 190;
const tinselType = ['·✧+·*', '✳✷✧✳+', '*·+✧·'];
type Tinsel = { rope: Strand; accent: Accent };
type Gesture = {
  id: number;
  kind: 'draw';
  path: Point[];
  accent: Accent;
} | {
  id: number;
  kind: 'move';
  strand: Tinsel;
  index: number;
  offset: Point;
  accepted: Point;
} | {
  id: number;
  kind: 'bauble';
  bauble: Bauble;
  offset: Point;
  previous: Point;
  original: Point;
  impulse: number;
} | {
  id: number;
  kind: 'place';
  at: Point;
  moved: boolean;
  accent: Accent;
} | { id: number; kind: 'shake'; start: number };

const strands: Tinsel[] = [];
const baubles: Bauble[] = [];
const detached: ShedGlyph[] = [];
const shake = new TreeShake();
const power = new PowerWave();
const treeShift = (y: number) => shake.offset(y);
const branchSurface = (point: Point) => flow.surfaceNear(point);
let lastShed = -Infinity;
let nextSize = 0;
let gesture: Gesture | undefined;
let openedAt = performance.now() - (reducedMotion.matches ? openingDuration : 0);
let ready = false;
let layoutFrames = 1;
let accumulator = 0;
let lastFrame: number | undefined;
let paintedAt = -Infinity;
let scene = { x: 0, y: 0, scale: 1, pixelRatio: 1, clientWidth: 1, clientHeight: 1 };

let themeChangedAt = -Infinity;
let themeIndex = initialTheme;
let fromAccents = themes[initialTheme].accents.map(rgb);
let fromTree = rgb(themes[initialTheme].tree);

function transitionAmount(now: number) {
  return smooth(0, transitionMs, now - themeChangedAt);
}

function accentInks(now: number) {
  const t = transitionAmount(now);
  return themes[themeIndex].accents.map((ink, i) => blend(fromAccents[i], rgb(ink), t));
}

function treeInk(now: number): RGB {
  return blend(fromTree, rgb(themes[themeIndex].tree), transitionAmount(now));
}

function applyTheme(index: number) {
  if (index === themeIndex || !ready) return;
  const now = performance.now();
  fromAccents = accentInks(now);
  fromTree = treeInk(now);
  themeIndex = index;
  themeChangedAt = reducedMotion.matches ? -Infinity : now;
  flow.switchTheme(index, now, !reducedMotion.matches);
  controls.applyTheme(index);
}

function replay() {
  finishGesture(true);
  openedAt = performance.now();
  ready = false;
  controls.reveal(false);
  flow.reset();
  detached.length = 0;
  layoutFrames = 1;
  paintedAt = -Infinity;
  canvas.style.cursor = '';
}

const controls = new ThemeControls(applyTheme, replay);
document.querySelector<HTMLButtonElement>('#shake-tool')!.addEventListener('click', () => {
  finishGesture(true);
  controls.selectTool('shake');
  shake.kick();
});
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key.toLowerCase() === 'r') replay();
  if (ready && /^[123]$/.test(event.key)) controls.selectAccent((Number(event.key) - 1) as Accent);
  if (ready && event.key.toLowerCase() === 't') controls.toggleTool('tinsel');
  if (ready && event.key.toLowerCase() === 'o') controls.toggleTool('bauble');
  if (ready && event.key.toLowerCase() === 'p') power.toggle(performance.now(), reducedMotion.matches);
  if (event.key === 'Escape') { finishGesture(true); controls.selectTool('shake'); }
});

function resize() {
  const clientWidth = canvas.clientWidth;
  const clientHeight = canvas.clientHeight;
  const pixelRatio = Math.min(devicePixelRatio, 2);
  canvas.width = Math.round(clientWidth * pixelRatio);
  canvas.height = Math.round(clientHeight * pixelRatio);
  const compact = clientHeight < 500;
  const reserved = compact ? 67 : 91;
  const scale = Math.min((clientWidth - 10) / 770, (clientHeight - reserved) / 756);
  const pad = (clientHeight - reserved - 756 * scale) * .46;
  scene = {
    x: (clientWidth - sceneWidth * scale) / 2,
    y: Math.max(4, pad),
    scale: Math.max(.1, scale),
    pixelRatio,
    clientWidth,
    clientHeight,
  };
  setSceneTransform();
  flow.configure(ctx);
  paintedAt = -Infinity;
}

function setSceneTransform() {
  const { x, y, scale, pixelRatio } = scene;
  ctx.setTransform(scale * pixelRatio, 0, 0, scale * pixelRatio, x * pixelRatio, y * pixelRatio);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
}

function inScene(event: PointerEvent, raw = false) {
  const y = (event.clientY - scene.y) / scene.scale;
  return { x: (event.clientX - scene.x) / scene.scale - (raw ? 0 : treeShift(y)), y };
}

function onTree({ x, y }: Point) {
  return foliage(x, y) >= 0 || foliage(x, y - 7) >= 0 || foliage(x, y + 7) >= 0;
}

function hitTinsel(point: Point) {
  let match: { strand: Tinsel; index: number } | undefined;
  let distance = Math.max(ribbonRadius + 2, 10 / scene.scale);
  for (const strand of strands) {
    for (const [index, bead] of strand.rope.points.entries()) {
      const gap = Math.hypot(point.x - bead.x, point.y - bead.y);
      if (gap >= distance) continue;
      distance = gap;
      match = { strand, index };
    }
  }
  return match;
}

function clearOfTinsel(point: Point, exclude?: Tinsel) {
  return strands.every(strand => {
    if (strand === exclude) return true;
    const points = strand.rope.points;
    return points.every((a, i) => {
      if (i === points.length - 1) return true;
      const b = points[i + 1];
      if (point.x < Math.min(a.x, b.x) - strandClearance ||
        point.x > Math.max(a.x, b.x) + strandClearance ||
        point.y < Math.min(a.y, b.y) - strandClearance ||
        point.y > Math.max(a.y, b.y) + strandClearance) return true;
      return distanceToSegment(point, a, b) >= strandClearance;
    });
  });
}

function clearOfBaubles(point: Point, padding: number) {
  return baubles.every(bauble =>
    !close(point, bauble.center, bauble.radius + padding) &&
    !close(point, bauble.anchor, padding + 5),
  );
}

function baubleFits(bauble: Bauble, center: Point, anchor: Point) {
  if (anchor.y < 113 && star.some(bead =>
    close(center, bead, bauble.radius + 5) || distanceToSegment(bead, anchor, center) < 8,
  )) return false;
  for (const other of baubles) {
    if (other === bauble) continue;
    if (close(center, other.center, bauble.radius + other.radius + 4) ||
      distanceToSegment(other.center, anchor, center) < other.radius + 4 ||
      distanceToSegment(center, other.anchor, other.center) < bauble.radius + 4 ||
      close(anchor, other.anchor, 10)) return false;
  }
  const clearance = bauble.radius + ribbonRadius + 1;
  for (const { rope } of strands) {
    for (let i = 1; i < rope.points.length; i++) {
      const a = rope.points[i - 1];
      const b = rope.points[i];
      if (distanceToSegment(center, a, b) < clearance ||
        distanceToSegment(anchor, a, b) < ribbonRadius + 5) return false;
    }
  }
  return true;
}

function hitBauble(point: Point) {
  for (let i = baubles.length - 1; i >= 0; i--) {
    const bauble = baubles[i];
    if (close(point, bauble.center, bauble.radius + 7) || close(point, bauble.anchor, 9)) return bauble;
  }
}

function extendPath(path: Point[], target: Point) {
  while (path.length < maxStrandLength) {
    const previous = path[path.length - 1];
    const dx = target.x - previous.x;
    const dy = target.y - previous.y;
    const distance = Math.hypot(dx, dy);
    if (distance < beadSpacing) break;
    const next = { x: previous.x + dx / distance * beadSpacing, y: previous.y + dy / distance * beadSpacing };
    const middle = { x: (previous.x + next.x) * .5, y: (previous.y + next.y) * .5 };
    if (!clearOfTinsel(middle) || !clearOfTinsel(next) ||
      !clearOfBaubles(next, ribbonRadius + 2) || !clearOfBaubles(middle, ribbonRadius + 2) ||
      path.slice(0, -4).some(point => close(point, next, 30) || close(point, middle, 30))) break;
    path.push(next);
  }
}

function updateGesture(point: Point) {
  if (!gesture) return;
  if (gesture.kind === 'shake') {
    shake.pull(point.x - gesture.start);
    return;
  }
  if (gesture.kind === 'place') {
    gesture.moved ||= !close(gesture.at, point, Math.max(10, 8 / scene.scale));
    return;
  }
  if (gesture.kind === 'bauble') {
    const { bauble, offset, previous } = gesture;
    const start = bauble.center;
    const target = { x: point.x + offset.x, y: point.y + offset.y };
    const steps = Math.max(1, Math.ceil(Math.hypot(target.x - start.x, target.y - start.y) / 5));
    for (let i = 1; i <= steps; i++) {
      const center = { x: start.x + (target.x - start.x) * i / steps, y: start.y + (target.y - start.y) * i / steps };
      const anchor = { x: center.x, y: center.y - bauble.length };
      if (!baubleFits(bauble, center, anchor)) break;
      bauble.hold(center);
    }
    const dx = bauble.center.x - previous.x;
    if (Math.abs(dx) > .05) gesture.impulse = gesture.impulse * .4 + dx * .6;
    gesture.previous = bauble.center;
    layoutFrames = 10;
    return;
  }
  const bounded = { x: clamp(point.x, 85, 815), y: clamp(point.y, 120, 749) };
  if (gesture.kind === 'draw') {
    extendPath(gesture.path, bounded);
    layoutFrames = 9;
    return;
  }
  const { strand, index, offset, accepted } = gesture;
  const target = {
    x: clamp(bounded.x + offset.x, 85, 815),
    y: clamp(bounded.y + offset.y, 120, 749),
  };
  const steps = Math.max(1, Math.ceil(Math.hypot(target.x - accepted.x, target.y - accepted.y) / 4));
  for (let step = 1; step <= steps; step++) {
    const next = {
      x: accepted.x + (target.x - accepted.x) * step / steps,
      y: accepted.y + (target.y - accepted.y) * step / steps,
    };
    if (!clearOfTinsel(next, strand) || !clearOfBaubles(next, ribbonRadius + 2) ||
      strand.rope.points.some((bead, i) => Math.abs(i - index) > 4 && close(bead, next, 30))) break;
    gesture.accepted = next;
  }
  strand.rope.grab(index, gesture.accepted);
  layoutFrames = 9;
}

function finishGesture(cancelled: boolean) {
  if (!gesture) return;
  const done = gesture;
  gesture = undefined;
  if (canvas.hasPointerCapture(done.id)) canvas.releasePointerCapture(done.id);
  if (done.kind === 'shake') {
    shake.release();
  } else if (done.kind === 'move') {
    if (cancelled) done.strand.rope.cancel();
    else done.strand.rope.release(branchSurface);
  } else if (done.kind === 'draw') {
    if (!cancelled && done.path.length >= 3) {
      const rope = new Strand(done.path);
      rope.release(branchSurface);
      strands.push({ accent: done.accent, rope });
    }
  } else if (done.kind === 'bauble') {
    if (cancelled) {
      done.bauble.hold(done.original);
    } else if (!onTree(done.bauble.center)) {
      baubles.splice(baubles.indexOf(done.bauble), 1);
    } else if (!reducedMotion.matches) {
      done.bauble.release(done.impulse);
    }
  } else if (!cancelled && !done.moved) {
    const bauble = new Bauble(done.at, nextSize, done.accent);
    if (baubleFits(bauble, bauble.center, bauble.anchor)) {
      baubles.push(bauble);
      if (!reducedMotion.matches) bauble.release(0);
      nextSize = (nextSize + 1) % baubleSizes.length;
    }
  }
  layoutFrames = 10;
  canvas.style.cursor = 'crosshair';
}

canvas.addEventListener('pointerdown', event => {
  if (!ready || gesture || event.button !== 0) return;
  const position = inScene(event);
  if (onStar(position)) {
    power.toggle(performance.now(), reducedMotion.matches);
    event.preventDefault();
    return;
  }
  const bauble = hitBauble(position);
  const hit = bauble ? undefined : hitTinsel(position);
  if (bauble) {
    const center = bauble.center;
    gesture = {
      id: event.pointerId, kind: 'bauble', bauble, original: center, previous: center, impulse: 0,
      offset: { x: center.x - position.x, y: center.y - position.y },
    };
    canvas.style.cursor = 'grabbing';
  } else if (hit) {
    const bead = hit.strand.rope.points[hit.index];
    gesture = {
      id: event.pointerId, kind: 'move', ...hit, accepted: { x: bead.x, y: bead.y },
      offset: { x: bead.x - position.x, y: bead.y - position.y },
    };
    canvas.style.cursor = 'grabbing';
  } else if (controls.tool === 'bauble' && onTree(position)) {
    gesture = { id: event.pointerId, kind: 'place', at: position, moved: false, accent: controls.accentIndex };
    canvas.style.cursor = 'crosshair';
  } else if (controls.tool === 'tinsel' && onTree(position) && clearOfTinsel(position) && clearOfBaubles(position, ribbonRadius + 2)) {
    gesture = { id: event.pointerId, kind: 'draw', path: [position], accent: controls.accentIndex };
    canvas.style.cursor = 'crosshair';
  } else if (controls.tool === 'shake' && onTree(position)) {
    shake.grab();
    gesture = { id: event.pointerId, kind: 'shake', start: inScene(event, true).x };
    canvas.style.cursor = 'grabbing';
  } else return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  if (!ready || (gesture && event.pointerId !== gesture.id)) return;
  if (gesture) {
    const moves = event.getCoalescedEvents?.() ?? [];
    for (const move of moves) updateGesture(inScene(move, gesture.kind === 'shake'));
    updateGesture(inScene(event, gesture.kind === 'shake'));
  } else {
    const point = inScene(event);
    canvas.style.cursor = onStar(point) ? 'pointer' : hitBauble(point) || hitTinsel(point) ? 'grab'
      : onTree(point) ? (controls.tool === 'shake' ? 'grab' : 'crosshair') : '';
  }
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  updateGesture(inScene(event));
  finishGesture(false);
});
canvas.addEventListener('pointercancel', event => { if (gesture?.id === event.pointerId) finishGesture(true); });
canvas.addEventListener('lostpointercapture', event => { if (gesture?.id === event.pointerId) finishGesture(true); });

type IndexedBead = Point & { strand: Tinsel; index: number };
const bucketSize = 36;
function bucketKey(x: number, y: number) { return y * 1024 + x; }

function stepTinsel() {
  const grid = new Map<number, IndexedBead[]>();
  for (const strand of strands) {
    strand.rope.points.forEach((point, index) => {
      const key = bucketKey(Math.floor(point.x / bucketSize), Math.floor(point.y / bucketSize));
      const bead = { x: point.x, y: point.y, strand, index };
      const bucket = grid.get(key);
      if (bucket) bucket.push(bead);
      else grid.set(key, [bead]);
    });
  }
  const obstacles = baubles.flatMap(bauble => [
    { ...bauble.center, radius: bauble.radius + ribbonRadius + 1 },
    { ...bauble.anchor, radius: ribbonRadius + 5 },
  ]);
  for (const strand of strands) {
    strand.rope.shake(shake.acceleration);
    const changed = strand.rope.step((point, index) => {
      const column = Math.floor(point.x / bucketSize);
      const row = Math.floor(point.y / bucketSize);
      for (let y = row - 1; y <= row + 1; y++) {
        for (let x = column - 1; x <= column + 1; x++) {
          const bucket = grid.get(bucketKey(x, y));
          if (!bucket) continue;
          for (const bead of bucket) {
            if (bead.strand === strand && Math.abs(bead.index - index) <= 4) continue;
            if (!close(point, bead, strandClearance)) continue;
            const dx = point.x - bead.x, dy = point.y - bead.y;
            const distance = Math.hypot(dx, dy);
            point.x = bead.x + (distance ? dx / distance : 1) * strandClearance;
            point.y = bead.y + (distance ? dy / distance : 0) * strandClearance;
          }
        }
      }
      for (const obstacle of obstacles) {
        if (!close(point, obstacle, obstacle.radius)) continue;
        const dx = point.x - obstacle.x, dy = point.y - obstacle.y;
        const distance = Math.hypot(dx, dy);
        point.x = obstacle.x + (distance ? dx / distance : 1) * obstacle.radius;
        point.y = obstacle.y + (distance ? dy / distance : 0) * obstacle.radius;
      }
      point.x = clamp(point.x, 85, 815);
      point.y = clamp(point.y, 120, 751);
    });
    if (changed) layoutFrames = 10;
  }
}

function tinselBounds(): Capsule[] {
  const paths: Point[][] = strands.map(({ rope }) => rope.points);
  if (gesture?.kind === 'draw') paths.push(gesture.path);
  const bounds: Capsule[] = baubles.map(bauble => ({ a: bauble.anchor, b: bauble.center, radius: 5 }));
  for (const path of paths) {
    for (let i = 0; i < path.length; i++) {
      bounds.push({ a: path[Math.max(0, i - 1)], b: path[i], radius: ribbonRadius });
    }
  }
  return bounds;
}

const starCenter = { x: 450, y: 71 };
const onStar = (point: Point) => close(point, starCenter, Math.max(46, 24 / scene.scale));
const starOutline = Array.from({ length: 10 }, (_, index) => {
  const angle = index * Math.PI / 5 - Math.PI / 2;
  const length = index % 2 ? 17 : 46;
  return { x: starCenter.x + Math.cos(angle) * length, y: starCenter.y + Math.sin(angle) * length };
});

function withinStar(point: Point) {
  let inside = false;
  for (let i = 0, j = starOutline.length - 1; i < starOutline.length; j = i++) {
    const a = starOutline[i], b = starOutline[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const star: Array<Point & { glyph: string }> = [];
for (let y = 25; y <= 111; y += 6.2) {
  for (let x = 409; x <= 491; x += 6.8) {
    if (withinStar({ x, y })) star.push({ x, y, glyph: noise(x, y) > .28 ? '*' : '+' });
  }
}
for (let ray = 0; ray < 8; ray++) {
  const angle = ray * Math.PI / 4 + .18;
  for (let i = 0; i < 4; i++) {
    const distance = 52 + i * 9;
    const y = starCenter.y + Math.sin(angle) * distance * .62;
    star.push({ x: starCenter.x + Math.cos(angle) * distance, y, glyph: i === 1 ? '·' : '.' });
  }
}

function drawStar(age: number, time: number, now: number, colour: string, spark: string) {
  if (age < 1.94) return;
  const flash = power.flash(now);
  const level = power.sample(starCenter.y, now).level;
  ctx.fillStyle = flash > .16 ? spark : colour;
  ctx.shadowColor = colour;
  ctx.shadowBlur = (flash * 18 + level * 4) * scene.scale * scene.pixelRatio;
  ctx.font = 'bold 11px "Courier New", monospace';
  star.forEach(({ x, y, glyph }, index) => {
    const seed = noise(index, 14);
    const enterAt = 1.94 + seed * .39;
    const progress = smooth(enterAt, enterAt + .29, age);
    if (progress <= 0) return;
    const angle = noise(index, 54) * Math.PI * 2;
    const distance = (24 + seed * 94) * (1 - progress);
    const radius = 1 + flash * .14;
    const py = starCenter.y + (y - starCenter.y) * radius + Math.sin(angle) * distance;
    const px = starCenter.x + (x - starCenter.x) * radius + Math.cos(angle) * distance + treeShift(y);
    ctx.globalAlpha = progress * Math.min(1, .87 + .13 * Math.cos(time * 1.4 + seed * 2) + flash);
    ctx.fillText(glyph, px, py);
  });
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
}

const flakes = Array.from({ length: 105 }, (_, i) => ({
  x: noise(i, 15), y: noise(i, 66), speed: 12 + noise(i, 43) * 29,
  phase: noise(i, 7) * 6, size: 6 + noise(i, 92) * 7,
  glyph: i % 11 === 0 ? '✧' : i % 4 === 0 ? '+' : '·',
}));

function drawSnow(age: number, time: number, ink: string) {
  const reveal = smooth(2.28, 2.68, age);
  if (reveal <= 0) return;
  const w = scene.clientWidth / scene.scale;
  const h = scene.clientHeight / scene.scale;
  ctx.fillStyle = ink;
  flakes.forEach(flake => {
    const x = (sceneWidth - w) / 2 + flake.x * w + 14 * Math.sin(time * .42 + flake.phase);
    const y = (flake.y * h + time * flake.speed) % h;
    const local = { x: x - treeShift(y), y };
    if (close(local, starCenter, 94) || foliage(local.x, y) >= 0 ||
      foliage(local.x, y - 7) >= 0 || foliage(local.x, y + 7) >= 0 ||
      !clearOfTinsel(local) || !clearOfBaubles(local, 8)) return;
    ctx.font = `${flake.size}px "Courier New", monospace`;
    ctx.globalAlpha = reveal * (.26 + .39 * (.5 + .5 * Math.sin(flake.phase + time)));
    ctx.fillText(flake.glyph, x, y);
  });
  ctx.globalAlpha = 1;
}

function ribbonPoint(previous: Point, current: Point, next: Point, lane: number): Point {
  const dx = next.x - previous.x;
  const dy = next.y - previous.y;
  const length = Math.hypot(dx, dy) || 1;
  const stagger = lane ? .37 : 0;
  return {
    x: current.x + (next.x - current.x) * stagger - dy / length * lane * ribbonOffset,
    y: current.y + (next.y - current.y) * stagger + dx / length * lane * ribbonOffset,
  };
}

function drawTinsel(age: number, time: number, now: number, inks: string[]) {
  const reveal = smooth(2.15, 2.53, age);
  if (reveal <= 0) return;
  const painted = new Map<number, Point[]>();
  const drawPath = (points: Point[], accent: Accent) => {
    const ink = inks[accent];
    const glow = inks[(accent + 1) % 3];
    ctx.fillStyle = ink;
    ctx.shadowColor = ink;
    const leadDepth = points[0].y;
    for (const lane of [0, -1, 1]) {
      ctx.font = lane ? 'bold 10px "Courier New", monospace' : 'bold 11.8px "Courier New", monospace';
      ctx.shadowBlur = lane ? 0 : 3.5 * scene.scale * scene.pixelRatio;
      points.forEach((current, index) => {
        const previous = points[Math.max(0, index - 1)];
        const next = points[Math.min(points.length - 1, index + 1)];
        const ribbon = ribbonPoint(previous, current, next, lane);
        const point = { x: ribbon.x + treeShift(ribbon.y), y: ribbon.y };
        const column = Math.floor(point.x / bucketSize);
        const row = Math.floor(point.y / bucketSize);
        for (let y = row - 1; y <= row + 1; y++) {
          for (let x = column - 1; x <= column + 1; x++) {
            if (painted.get(bucketKey(x, y))?.some(other => close(point, other, 7.25))) return;
          }
        }
        const shimmer = .5 + .5 * Math.cos(index * .34 - time * 1.5 + lane * 1.1);
        const texture = noise(index, lane + 5);
        const { level, pulse } = power.sample(leadDepth, now, index / Math.max(1, points.length - 1));
        const charge = pulse * (lane ? .64 : 1);
        ctx.fillStyle = charge > .25 ? glow : ink;
        ctx.shadowColor = charge > .25 ? glow : ink;
        ctx.shadowBlur = (lane ? charge * 4 : 3.2 + level * 2 + charge * 7) * scene.scale * scene.pixelRatio;
        ctx.globalAlpha = reveal * Math.min(1, (lane ? .61 + shimmer * .23 + texture * .13 : .86 + shimmer * .14) + charge + level * .1);
        const stitch = tinselType[lane + 1];
        ctx.fillText(stitch[index % stitch.length], point.x, point.y);
        const key = bucketKey(column, row);
        const bucket = painted.get(key);
        if (bucket) bucket.push(point);
        else painted.set(key, [point]);
      });
    }
  };
  strands.forEach(({ rope, accent }) => drawPath(rope.points, accent));
  if (gesture?.kind === 'draw') drawPath(gesture.path, gesture.accent);
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}

function installGrain() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 256;
  const grain = tile.getContext('2d');
  if (!grain) return;
  const pixels = grain.createImageData(tile.width, tile.height);
  let seed = 30217;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = seed >>> 24;
    const tone = value < 128 ? 0 : 255;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = tone;
    pixels.data[i + 3] = Math.round(Math.abs(value - 128) / 128 * 12);
  }
  grain.putImageData(pixels, 0, 0);
  document.documentElement.style.setProperty('--grain', 'url("' + tile.toDataURL() + '")');
}

function render(now: number, age: number) {
  ctx.resetTransform();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  setSceneTransform();
  if (layoutFrames > 0) {
    const circles: Circle[] = baubles.map(bauble => ({ ...bauble.center, radius: bauble.radius + 4.5 }));
    flow.layout(tinselBounds(), circles, ready && !reducedMotion.matches);
    layoutFrames--;
  }
  const time = reducedMotion.matches ? 0 : Math.max(0, age - openingDuration / 1000);
  const accents = accentInks(now).map(css);
  drawSnow(age, time, css(treeInk(now)));
  flow.draw(ctx, time, now, accents[1], age, { shift: treeShift, power: y => power.sample(y, now) });
  drawTinsel(age, time, now, accents);
  const reveal = smooth(2.15, 2.53, age);
  if (reveal > 0) baubles.forEach(bauble => {
    const light = power.sample(bauble.center.y, now);
    bauble.draw(ctx, accents[bauble.accent], accents[(bauble.accent + 1) % 3], reveal,
      Math.min(1, light.level * .46 + light.pulse), treeShift);
  });
  ctx.font = 'bold 9.5px "Courier New", monospace';
  detached.forEach(bead => {
    ctx.globalAlpha = 1 - smooth(.4, 2.05, bead.age);
    ctx.fillStyle = bead.appearance;
    ctx.fillText(bead.glyph, bead.x, bead.y);
  });
  ctx.globalAlpha = 1;
  drawStar(age, time, now, accents[1], accents[2]);
}

function frame(now: number) {
  const dt = Math.min((now - (lastFrame ?? now)) / 1000, .05);
  lastFrame = now;
  const age = Math.max(0, (now - openedAt) / 1000);
  if (!ready && now - openedAt >= openingDuration) {
    ready = true;
    controls.reveal(true);
  }
  accumulator += dt;
  while (accumulator >= 1 / 60) {
    shake.step(1 / 60);
    if (ready) {
      if (strands.length) stepTinsel();
      if (!reducedMotion.matches && Math.abs(shake.velocity) > 142 && now - lastShed > 57 && detached.length < 180) {
        lastShed = now;
        const ink = css(treeInk(now));
        const count = Math.min(12, 3 + Math.floor(Math.abs(shake.velocity) / 57));
        flow.shed(count, now).forEach(bead => detached.push({
          x: bead.x + treeShift(bead.y), y: bead.y, appearance: ink, glyph: bead.glyph, age: 0,
          vx: shake.velocity * (.32 + bead.strength * .24) + (bead.strength - .5) * 31,
          vy: -28 - bead.strength * 31,
        }));
      }
      for (let i = detached.length - 1; i >= 0; i--) {
        const bead = detached[i];
        stepShed(bead, 1 / 60);
        if (bead.age > 2.05 || bead.y > sceneHeight + 160) detached.splice(i, 1);
      }
      for (const bauble of baubles) {
        if (gesture?.kind === 'bauble' && gesture.bauble === bauble) continue;
        if (bauble.step(center => baubleFits(bauble, center, bauble.anchor), shake.acceleration * clamp((744 - bauble.center.y) / 610, 0, 1))) layoutFrames = 10;
      }
    }
    accumulator -= 1 / 60;
  }
  if (now - paintedAt >= (gesture ? 12 : 25)) {
    paintedAt = now;
    render(now, age);
  }
  requestAnimationFrame(frame);
}

installGrain();
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);
