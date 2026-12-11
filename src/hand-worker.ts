import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { dependencies } from '../package.json';

export type HandRequest =
  | { type: 'start' }
  | { type: 'frame'; image: ImageBitmap; time: number };

export type TrackedHand = { points: NormalizedLandmark[]; side?: "Left" | "Right" };

export type HandReply =
  | { type: 'ready' }
  | { type: 'landmarks'; hands: TrackedHand[]; time: number }
  | { type: 'error'; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HandRequest>) => void) | null;
  postMessage(message: HandReply): void;
};
let detector: HandLandmarker | undefined;

async function start() {
  const version = dependencies['@mediapipe/tasks-vision'];
  const wasm = await FilesetResolver.forVisionTasks(
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${version}/wasm`,
    true,
  );
  detector = await HandLandmarker.createFromOptions(wasm, {
    baseOptions: {
      modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
      delegate: 'CPU',
    },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: .55,
    minHandPresenceConfidence: .55,
    minTrackingConfidence: .5,
  });
  scope.postMessage({ type: 'ready' });
}

const fail = (message: string) => scope.postMessage({ type: 'error', message });

scope.onmessage = ({ data }) => {
  if (data.type === 'start') {
    void start().catch(() => fail('Could not load hand tracking. Check your connection and try again.'));
    return;
  }
  try {
    const result = detector?.detectForVideo(data.image, data.time);
    const hands = (result?.landmarks ?? []).map((points, i): TrackedHand => {
      const category = result?.handedness[i]?.[0];
      const side = category && category.score >= .55 && (category.categoryName === 'Left' || category.categoryName === 'Right')
        ? category.categoryName : undefined;
      return { points, side };
    });
    scope.postMessage({ type: 'landmarks', hands, time: data.time });
  } catch {
    fail('Hand tracking stopped. Try turning it on again.');
  } finally {
    data.image.close();
  }
};
