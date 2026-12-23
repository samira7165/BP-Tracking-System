// Live checks that run only in the browser: face, lighting and eye contact (MediaPipe, loaded on demand),
// the live transcript (Web Speech API, where the browser has it) and the filler counter on top of it.

const MEDIAPIPE = '/vendor/mediapipe';
let landmarkerPromise = null;

/** Loads the face model once, the first time the camera is on. GPU first, then CPU. */
function loadLandmarker() {
  landmarkerPromise ??= (async () => {
    const { FilesetResolver, FaceLandmarker } = await import(`${MEDIAPIPE}/vision_bundle.mjs`);
    const files = await FilesetResolver.forVisionTasks(`${MEDIAPIPE}/wasm`);
    const make = (delegate) =>
      FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${MEDIAPIPE}/face_landmarker.task`, delegate },
        runningMode: 'VIDEO',
        numFaces: 2, // the second one only tells the exam page that someone else is in view
        outputFaceBlendshapes: true,
      });
    try {
      return await make('GPU');
    } catch {
      return make('CPU');
    }
  })();
  landmarkerPromise.catch(() => (landmarkerPromise = null));
  return landmarkerPromise;
}

/**
 * Face in frame, lighting and eye contact from the preview, a few times a second.
 * onResult({ face, lighting, eye, faceAvailable, faces }) with 'pass' | 'warn' | 'unknown' and eye 'steady' | 'away' | null.
 */
function useFaceChecks(video, onResult) {
  let stopped = false;
  let timer = null;
  let landmarker = null;
  let faceAvailable = null; // null = loading, false = could not load
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 18;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const looks = []; // last ~3 seconds: true = looking at the camera
  let lastVideoTime = -1;

  loadLandmarker()
    .then((l) => {
      landmarker = l;
      faceAvailable = true;
    })
    .catch(() => (faceAvailable = false));

  function brightness() {
    g.drawImage(video, 0, 0, canvas.width, canvas.height);
    const px = g.getImageData(0, 0, canvas.width, canvas.height).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    return sum / (px.length / 4);
  }

  function face() {
    if (!landmarker || video.currentTime === lastVideoTime) return null;
    lastVideoTime = video.currentTime;
    const r = landmarker.detectForVideo(video, performance.now());
    const pts = r.faceLandmarks?.[0];
    const faces = r.faceLandmarks?.length || 0;
    if (!pts) return { inFrame: false, looking: false, faces };
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const w = maxX - minX;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // Inside the dashed outline: centred, not too small or too big
    const inFrame = Math.abs(cx - 0.5) < 0.17 && cy > 0.28 && cy < 0.66 && w > 0.14 && w < 0.62;
    // Looking at the camera: head not turned (nose near the middle of the face) and eyes not far to a side
    const turned = Math.abs((pts[1].x - cx) / w) > 0.16;
    const shapes = Object.fromEntries((r.faceBlendshapes?.[0]?.categories || []).map((c) => [c.categoryName, c.score]));
    const side = Math.max(shapes.eyeLookOutLeft || 0, shapes.eyeLookOutRight || 0, shapes.eyeLookInLeft || 0, shapes.eyeLookInRight || 0);
    return { faces, inFrame, looking: !turned && side < 0.6 && (shapes.eyeLookDownLeft || 0) < 0.75 };
  }

  function tick() {
    if (stopped) return;
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        const light = brightness();
        const f = face();
        if (f) {
          looks.push(f.looking);
          if (looks.length > 12) looks.shift();
        }
        const steady = looks.length >= 6 ? looks.filter(Boolean).length / looks.length >= 0.6 : null;
        onResult({
          lighting: light > 80 ? 'pass' : 'warn',
          face: f ? (f.inFrame ? 'pass' : 'warn') : faceAvailable === false ? 'unavailable' : 'unknown',
          eye: faceAvailable && f ? (steady === null ? null : steady ? 'steady' : 'away') : null,
          faceAvailable,
          faces: f ? f.faces : null,
        });
      }
    } catch {
      // a frame that could not be read: try the next one
    }
    // About 4 checks a second; on slow phones the next one simply starts later
    timer = setTimeout(tick, 250);
  }
  timer = setTimeout(tick, 300);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/**
 * Live transcript with the browser's speech recognition (Chrome and Edge send the audio to their own
 * speech service; nothing goes to our server). onText(fullText) after every result.
 */
function useLiveTranscript(language, onText) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return { supported: false, start() {}, stop() {}, pause() {}, text: () => '' };
  let rec = null;
  let finalText = '';
  let interim = '';
  let running = false;
  let failed = false;

  function make() {
    const r = new Recognition();
    r.lang = language === 'bn' ? 'bn-BD' : 'en-US';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += ' ' + e.results[i][0].transcript;
        else interim += ' ' + e.results[i][0].transcript;
      }
      onText((finalText + interim).trim());
    };
    r.onerror = (e) => {
      if (['not-allowed', 'service-not-allowed', 'network', 'language-not-supported'].includes(e.error)) failed = true;
    };
    // Browsers end recognition after a silence: start again while recording
    r.onend = () => {
      finalText += interim;
      interim = '';
      if (running && !failed) {
        try {
          r.start();
        } catch {}
      }
    };
    return r;
  }

  return {
    supported: true,
    get failed() {
      return failed;
    },
    start() {
      running = true;
      rec ??= make();
      try {
        rec.start();
      } catch {}
    },
    pause() {
      running = false;
      try {
        rec?.stop();
      } catch {}
    },
    stop() {
      running = false;
      try {
        rec?.abort();
      } catch {}
      rec = null;
    },
    reset() {
      finalText = '';
      interim = '';
    },
    text: () => (finalText + interim).trim(),
  };
}

/** Filler words in the live transcript, with the list the page uses. */
function useFillerCounter(list) {
  return (text) => window.FillerCounter.countFillers(text, list);
}
