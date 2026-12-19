// The recording page as a small state machine, so every button knows what it may do.
// Browser (window.RecordState) and Node (require) for the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RecordState = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  //  off --cameraOn--> ready --record--> countdown --countdownDone--> recording <--pause/resume--> paused
  //  recording|paused --stop--> review --send--> sending --sent--> sent
  //  An uploaded file goes straight to review. Restart from recording goes back to countdown.
  const TRANSITIONS = {
    off: { cameraOn: 'ready', upload: 'review' },
    ready: { record: 'countdown', upload: 'review', cameraOff: 'off' },
    countdown: { countdownDone: 'recording', cancel: 'ready' },
    recording: { pause: 'paused', stop: 'review', restart: 'countdown', limit: 'review' },
    paused: { resume: 'recording', stop: 'review', restart: 'countdown' },
    review: { rerecord: 'ready', rerecordNoCamera: 'off', send: 'sending', upload: 'review' },
    sending: { sent: 'sent', failed: 'review' },
    sent: { again: 'ready', againNoCamera: 'off' },
  };

  const STATES = Object.keys(TRANSITIONS);

  /** The next state, or null when the event does not apply in this state. */
  const next = (state, event) => TRANSITIONS[state]?.[event] ?? null;

  /** Which step of "Details → Record → Review & send" is current. */
  const step = (state) => (state === 'review' || state === 'sending' ? 'review' : state === 'sent' ? 'done' : 'record');

  /** States in which the camera, microphone and script may not be changed. */
  const locked = (state) => ['countdown', 'recording', 'paused', 'sending'].includes(state);

  return { TRANSITIONS, STATES, next, step, locked };
});
