import { HandCameraView } from './hand-camera-view';
import type { HandSample } from './hand-gestures';
import { TwoHandGestures } from './two-hand-gestures';
import type { HandReply, HandRequest } from './hand-worker';

export type GestureLabel = '' | 'Point' | 'Grab' | 'Push' | 'Compress' | 'Release' | 'Magic lights' | 'Change theme';
type HandInput = { sample: (sample: HandSample) => GestureLabel; lost: () => void; remapped: () => void; recordingChanged: () => void };

export function bindHandTracking(input: HandInput) {
  const button = document.querySelector<HTMLButtonElement>('#hand-tool')!;
  const panel = document.querySelector<HTMLElement>('#hand-panel')!;
  const status = document.querySelector<HTMLElement>('#hand-status')!;
  const cursor = document.querySelector<HTMLElement>('#hand-cursor')!;
  const debug = document.querySelector<HTMLOutputElement>('#hand-gesture')!;
  const gestures = new TwoHandGestures();
  const cameraView = new HandCameraView(() => { gestures.rebase(); input.remapped(); });
  const showGestures = document.querySelector<HTMLInputElement>('#hand-feedback-toggle')!;
  let recording = false;
  let gesturePulse: Animation | undefined;
  const updateLabelVisibility = () => { debug.hidden = !(recording || showGestures.checked) || !debug.value; };
  showGestures.addEventListener('change', updateLabelVisibility);
  window.addEventListener('keydown', event => {
    if (event.key.toLowerCase() !== 'h' || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
      (event.target instanceof HTMLElement && event.target.matches('input[type=text], input[type=search], textarea, [contenteditable=true]'))) return;
    recording = !recording;
    document.documentElement.classList.toggle('recording', recording);
    cameraView.setRecording(recording);
    updateLabelVisibility();
    input.recordingChanged();
  });
  let current: AbortController | undefined;
  let stopSession: (() => void) | undefined;
  let lastSample: HandSample | undefined;

  function setStatus(text: string, state: string) {
    if (status.textContent !== text) status.textContent = text;
    button.dataset.camera = state;
  }

  function loseHand() {
    if (lastSample) input.lost();
    gestures.reset(!!lastSample?.pinch);
    lastSample = undefined;
    cursor.hidden = true;
    debug.value = '';
    debug.hidden = true;
    cameraView.update();
  }

  function stop(error?: string) {
    current?.abort();
    current = undefined;
    stopSession?.();
    stopSession = undefined;
    loseHand();
    button.setAttribute('aria-pressed', 'false');
    button.title = 'Enable hand tracking';
    cameraView.enable(false);
    panel.hidden = !error;
    setStatus(error ?? '', error ? 'error' : '');
  }

  async function start() {
    const session = new AbortController();
    const { signal } = session;
    current = session;
    gestures.reset();
    panel.hidden = false;
    button.setAttribute('aria-pressed', 'true');
    button.title = 'Disable hand tracking';
    setStatus('Starting camera…', 'starting');

    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.Worker || !window.createImageBitmap) {
        stop('Hand tracking needs a supported browser and a secure connection.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      });
      const stopTracks = () => stream.getTracks().forEach(track => track.stop());
      if (signal.aborted) { stopTracks(); return; }
      stopSession = stopTracks;

      const video = cameraView.video;
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      stopSession = () => { stopTracks(); video.pause(); video.srcObject = null; };
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (!signal.aborted) stop('The camera disconnected. Turn on hand tracking to retry.');
        }, { signal });
      }
      const worker = new Worker(new URL('./hand-worker.ts', import.meta.url), { type: 'module' });
      let animation = 0;
      const timeout = window.setTimeout(() => stop('Hand tracking took too long to load. Try again.'), 30000);
      stopSession = () => {
        window.clearTimeout(timeout);
        cancelAnimationFrame(animation);
        worker.terminate();
        stopTracks();
        video.pause();
        video.srcObject = null;
      };
      let workerReady = false;
      let pending = false;
      let sentAt = -Infinity;
      let lastFrame = -1;
      let seenAt = -Infinity;
      let aspect = 1;

      worker.onerror = error => {
        error.preventDefault();
        if (!signal.aborted) stop('Hand tracking could not start in this browser.');
      };
      worker.onmessage = ({ data }: MessageEvent<HandReply>) => {
        if (signal.aborted) return;
        if (data.type === 'error') { stop(data.message); return; }
        if (data.type === 'ready') {
          window.clearTimeout(timeout);
          workerReady = true;
          cameraView.enable(true);
          setStatus('Show a hand', 'searching');
          return;
        }
        pending = false;
        const hands = data.hands.filter(hand => hand.points.length >= 21);
        if (document.hidden || !hands.length) { cameraView.update(); return; }
        const result = gestures.update(hands, aspect, data.time, cameraView.map);
        if (result) {
          seenAt = performance.now();
          const { hand, sample } = result;
          lastSample = sample;
          cursor.hidden = sample.pose !== 'point' && !sample.pinch;
          cursor.style.setProperty('--hand-x', `${sample.cursor.x * window.innerWidth}px`);
          cursor.style.setProperty('--hand-y', `${sample.cursor.y * window.innerHeight}px`);
          cursor.classList.toggle('pinched', sample.pinch);
          setStatus('Hand tracking on', 'active');
          const label = input.sample(sample);
          if (debug.value !== label) {
            debug.value = label;
            if (recording && label && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
              gesturePulse?.cancel();
              gesturePulse = debug.animate(
                [{ opacity: .65, transform: 'scale(.97)' }, { opacity: 1, transform: 'scale(1.045)', offset: .44 },
                  { opacity: 1, transform: 'scale(1)' }],
                { duration: 390, easing: 'ease-out' },
              );
            }
          }
          updateLabelVisibility();
          cameraView.update(hand.points, sample.pinch, cursor.hidden ? undefined : sample.cursor, hands.find(item => item !== hand)?.points);
        }
      };

      function frame(now: number) {
        if (signal.aborted) return;
        animation = requestAnimationFrame(frame);
        if (lastSample && (document.hidden || now - seenAt > 220)) {
          loseHand();
          setStatus('Show a hand', 'searching');
        }
        if (document.hidden || !workerReady || pending || now - sentAt < 42 ||
          video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.currentTime === lastFrame) return;
        pending = true;
        sentAt = now;
        lastFrame = video.currentTime;
        aspect = video.videoWidth / video.videoHeight;
        void createImageBitmap(video, { resizeWidth: 480, resizeHeight: Math.round(480 / aspect) }).then(image => {
          if (signal.aborted) { image.close(); return; }
          const request: HandRequest = { type: 'frame', image, time: now };
          try {
            worker.postMessage(request, [image]);
          } catch {
            image.close();
            stop('Hand tracking stopped. Try turning it on again.');
          }
        }).catch(() => { pending = false; });
      }

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          loseHand();
          if (workerReady) setStatus('Show a hand', 'searching');
        }
      }, { signal });
      await video.play();
      if (signal.aborted) return;
      worker.postMessage({ type: 'start' } satisfies HandRequest);
      animation = requestAnimationFrame(frame);
    } catch (error) {
      if (signal.aborted) return;
      const name = error instanceof DOMException ? error.name : '';
      stop(name === 'NotAllowedError' ? 'Camera access was denied. You can enable it in browser settings.'
        : name === 'NotFoundError' ? 'No camera was found.'
        : name === 'NotReadableError' ? 'The camera is in use or unavailable.'
        : 'Could not start hand tracking. Try again.');
    }
  }

  button.addEventListener('click', () => { if (current) stop(); else void start(); });
  window.addEventListener('pagehide', () => stop());
}
