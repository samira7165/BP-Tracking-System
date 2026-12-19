// Camera, microphone, mic level and the recorder. Plain functions in the style of hooks: each one
// starts something and returns a handle with stop(), so the page can clean up on every state change.

/** Camera and microphone: open, list the devices, switch, close. */
function useMediaDevices() {
  let stream = null;

  /** audioOnly: microphone only, for audio-only scripts. */
  async function open({ cameraId, micId, audioOnly = false } = {}) {
    if (!navigator.mediaDevices?.getUserMedia) {
      const e = new Error('insecure');
      e.name = 'InsecureContext';
      throw e;
    }
    const next = await navigator.mediaDevices.getUserMedia({
      // 720p at most keeps uploads small on mobile data
      video: audioOnly ? false : { deviceId: cameraId ? { exact: cameraId } : undefined, width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: { deviceId: micId ? { exact: micId } : undefined, echoCancellation: true, noiseSuppression: true },
    });
    stop();
    stream = next;
    return stream;
  }

  /** Cameras and microphones, with names once permission was given. */
  async function list() {
    const all = await navigator.mediaDevices.enumerateDevices();
    const named = (kind, word) =>
      all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `${word} ${i + 1}` }));
    return { cameras: named('videoinput', 'Camera'), mics: named('audioinput', 'Microphone') };
  }

  function stop() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  const current = () => stream;
  const ids = () => ({
    cameraId: stream?.getVideoTracks()[0]?.getSettings().deviceId,
    micId: stream?.getAudioTracks()[0]?.getSettings().deviceId,
  });

  return { open, list, stop, current, ids };
}

/** A plain message for a getUserMedia error. */
function cameraProblem(e) {
  const known = {
    InsecureContext: 'The camera only works on https:// addresses (or http://localhost).',
    NotAllowedError: 'Camera or microphone access is blocked for this site.',
    SecurityError: 'Camera or microphone access is blocked for this site.',
    NotFoundError: 'No camera or microphone was found. Connect one and try again.',
    OverconstrainedError: 'That camera or microphone is not available any more. Choose another one.',
    NotReadableError: 'Another app is using your camera or microphone. Close it and try again.',
  };
  return { message: known[e.name] || `The camera could not be opened: ${e.message}`, blocked: e.name === 'NotAllowedError' || e.name === 'SecurityError' };
}

/**
 * Microphone level 0..1 several times a second, plus the background level: the quietest part
 * of the last 2 seconds, so talking does not count as a noisy room.
 */
function useMicLevel(stream, onLevel) {
  let ctx;
  let timer;
  const recent = [];
  let peak = 0;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const x of data) sum += x * x;
      const rms = Math.sqrt(sum / data.length);
      peak = Math.max(peak, rms);
      recent.push(rms);
      if (recent.length > 20) recent.shift(); // 2 seconds at 10 a second
      const sorted = [...recent].sort((a, b) => a - b);
      const background = recent.length >= 20 ? sorted[Math.floor(sorted.length * 0.2)] : null;
      // Square root so normal speech fills a good part of the meter
      onLevel({ level: Math.min(1, Math.sqrt(rms) * 2.2), background });
    }, 100);
  } catch {
    return { supported: false, stop() {}, peak: () => 1, resetPeak() {} };
  }
  return {
    supported: true,
    stop() {
      clearInterval(timer);
      ctx?.close().catch(() => undefined);
    },
    /** Loudest moment since the last reset, to warn about silent recordings. */
    peak: () => peak,
    resetPeak() {
      peak = 0;
    },
  };
}

/** Records the stream; pause and resume keep one file. The time excludes pauses. */
function useRecorder(stream, { onStop }) {
  // No camera track: an audio-only script
  const audioOnly = !stream.getVideoTracks().length;
  const types = audioOnly
    ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
    : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'];
  const mimeType = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  const options = audioOnly ? { audioBitsPerSecond: 96_000 } : { videoBitsPerSecond: 1_500_000, audioBitsPerSecond: 96_000 };
  if (mimeType) options.mimeType = mimeType;
  const recorder = new MediaRecorder(stream, options);
  const chunks = [];
  let discard = false;
  let startedAt = 0;
  let pausedAt = 0;
  let pausedTotal = 0;

  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    if (discard) return;
    const type = (recorder.mimeType || mimeType || (audioOnly ? 'audio/webm' : 'video/webm')).split(';')[0];
    const ext = type.includes('mp4') ? (audioOnly ? '.m4a' : '.mp4') : type.includes('ogg') ? '.ogg' : '.webm';
    const file = new File(chunks, `pitch${ext}`, { type });
    onStop(file, elapsed());
  };

  function elapsed() {
    if (!startedAt) return 0;
    const now = pausedAt || Date.now();
    return (now - startedAt - pausedTotal) / 1000;
  }

  return {
    start() {
      startedAt = Date.now();
      recorder.start(1000);
    },
    pause() {
      if (recorder.state !== 'recording') return;
      recorder.pause();
      pausedAt = Date.now();
    },
    resume() {
      if (recorder.state !== 'paused') return;
      recorder.resume();
      pausedTotal += Date.now() - pausedAt;
      pausedAt = 0;
    },
    stop() {
      if (recorder.state !== 'inactive') recorder.stop();
    },
    /** Stops without making a file (restart). */
    cancel() {
      discard = true;
      if (recorder.state !== 'inactive') recorder.stop();
    },
    elapsed,
    get paused() {
      return recorder.state === 'paused';
    },
  };
}
