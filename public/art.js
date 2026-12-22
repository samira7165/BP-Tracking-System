// Fun on the brand promoter pages: a band of moving art at the top of the page, and confetti for good moments.
// The art: ribbons that move like a voice speaking a pitch, and dots drifting by. Where a finger or the mouse is,
// the ribbons swell as if the voice got louder; a tap sends a ripple. Each day and page draws its own pattern.
// It stops when the band is off screen or the tab is hidden, and draws one still picture for reduced motion.
(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
  /** GP colours: blue, sky, dark blue, ice blue, and the yellow highlighter. */
  const palette = () => [css('--blue'), css('--sky'), css('--blue-dark'), css('--c-ice'), css('--hl')].filter(Boolean);

  /** Same numbers for the same seed: the picture of a day stays the same that day. */
  function seeded(seed) {
    let s = seed >>> 0 || 1;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  }
  const hash = (text) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

  function band(host) {
    const canvas = document.createElement('canvas');
    canvas.className = 'art';
    canvas.setAttribute('aria-hidden', 'true');
    host.classList.add('art-band');
    host.prepend(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rand = seeded(hash(new Date().toDateString() + location.pathname));
    let colours = palette();
    let w = 0, h = 0, dpr = 1;

    // Ribbons: each one a wave with its own speed, length and place
    const ribbons = Array.from({ length: 7 }, (_, i) => ({
      y: 0.18 + (i / 6) * 0.64 + (rand() - 0.5) * 0.08,
      amp: 6 + rand() * 12,
      freq: 0.006 + rand() * 0.012,
      speed: 0.4 + rand() * 0.9,
      phase: rand() * Math.PI * 2,
      wobble: 0.5 + rand() * 1.5,
      width: 1.5 + rand() * 5,
      colour: i,
    }));
    // Dots drifting from right to left
    const dots = Array.from({ length: 22 }, (_, i) => ({ x: rand(), y: rand(), r: 2 + rand() * 6, vx: -(0.01 + rand() * 0.03), vy: (rand() - 0.5) * 0.01, colour: i, ring: rand() < 0.35 }));
    const ripples = [];
    const pointer = { x: -1, y: -1, power: 0, aim: 0 };

    function size() {
      dpr = Math.min(devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw(t) {
      const sec = t / 1000;
      ctx.clearRect(0, 0, w, h);
      pointer.power += (pointer.aim - pointer.power) * 0.08;
      // Dots first, ribbons over them
      for (const d of dots) {
        if (!still) {
          d.x += d.vx / 60;
          d.y += d.vy / 60 + Math.sin(sec + d.colour) * 0.0004;
          if (d.x < -0.05) d.x = 1.05;
          if (d.y < 0 || d.y > 1) d.vy *= -1;
        }
        let x = d.x * w, y = d.y * h;
        // Dots step aside for the finger
        const dx = x - pointer.x, dy = y - pointer.y, dist = Math.hypot(dx, dy);
        if (pointer.power > 0.01 && dist < 70) {
          const push = (1 - dist / 70) * 22 * pointer.power;
          x += (dx / (dist || 1)) * push;
          y += (dy / (dist || 1)) * push;
        }
        ctx.beginPath();
        ctx.arc(x, y, d.r, 0, Math.PI * 2);
        ctx.globalAlpha = 0.55;
        if (d.ring) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = colours[d.colour % colours.length];
          ctx.stroke();
        } else {
          ctx.fillStyle = colours[d.colour % colours.length];
          ctx.fill();
        }
      }
      ctx.lineCap = 'round';
      for (const r of ribbons) {
        ctx.beginPath();
        for (let x = -12; x <= w + 12; x += 12) {
          const near = pointer.power > 0.01 ? Math.exp(-((x - pointer.x) ** 2) / 5000) * pointer.power : 0;
          // A voice: a fast wave inside a slow one, louder near the finger
          const loud = 1 + near * 2.4 + 0.35 * Math.sin(x * 0.004 + sec * r.wobble);
          const y = r.y * h + Math.sin(x * r.freq + sec * r.speed + r.phase) * r.amp * loud + Math.sin(x * r.freq * 2.7 + sec * r.speed * 1.6) * r.amp * 0.3;
          x < 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.globalAlpha = 0.8;
        ctx.lineWidth = r.width;
        ctx.strokeStyle = colours[r.colour % colours.length];
        ctx.stroke();
      }
      // Ripples from taps
      for (let i = ripples.length - 1; i >= 0; i--) {
        const p = ripples[i], age = (t - p.t) / 900;
        if (age > 1) {
          ripples.splice(i, 1);
          continue;
        }
        if (age < 0) continue; // starts a moment later
        ctx.globalAlpha = 1 - age;
        ctx.lineWidth = 3;
        ctx.strokeStyle = colours[p.c % colours.length];
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6 + age * 80, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Run only while it can be seen, 30 pictures a second, and only for a while:
    // 15 seconds after the page opens, then a few seconds each time it is touched. Saves the phone's battery.
    let running = false, frame = 0, visible = true, drawn = 0;
    let awakeUntil = performance.now() + 15000;
    const wake = (ms) => {
      awakeUntil = Math.max(awakeUntil, performance.now() + ms);
      update();
    };
    const loop = (t) => {
      if (t - drawn >= 32) {
        draw(t);
        drawn = t;
      }
      if (t > awakeUntil && ripples.length === 0 && pointer.power < 0.02) running = false;
      frame = running ? requestAnimationFrame(loop) : 0;
    };
    const update = () => {
      const go = !still && visible && !document.hidden && performance.now() < awakeUntil;
      if (go && !running) {
        running = true;
        frame = requestAnimationFrame(loop);
      } else if (!go && running) {
        running = false;
        cancelAnimationFrame(frame);
      }
    };
    const at = (e) => {
      const b = canvas.getBoundingClientRect();
      pointer.x = e.clientX - b.left;
      pointer.y = e.clientY - b.top;
    };
    host.addEventListener('pointermove', (e) => {
      at(e);
      pointer.aim = 1;
      wake(4000);
    });
    host.addEventListener('pointerleave', () => {
      pointer.aim = 0;
      wake(1500);
    });
    canvas.addEventListener('pointerdown', (e) => {
      at(e);
      pointer.aim = 1;
      wake(6000);
      for (let i = 0; i < 3; i++) ripples.push({ x: pointer.x, y: pointer.y, t: performance.now() + i * 140, c: Math.floor(Math.random() * 8) });
      if (still) draw(performance.now());
    });
    new ResizeObserver(() => {
      size();
      draw(performance.now());
    }).observe(canvas);
    if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => ((visible = e.isIntersecting), update())).observe(canvas);
    document.addEventListener('visibilitychange', update);
    // Light and dark change the colours
    new MutationObserver(() => {
      colours = palette();
      draw(performance.now());
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    size();
    draw(2000);
    update();
  }

  /** Confetti for a pass or a sent recording. Calm people (reduced motion) get none. */
  window.celebrate = (target) => {
    target?.classList.remove('pop');
    if (target) requestAnimationFrame(() => target.classList.add('pop'));
    if (still) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'confetti';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.append(canvas);
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = innerWidth, H = innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
    const colours = palette();
    const bits = Array.from({ length: 140 }, (_, i) => {
      const fromLeft = i % 2 === 0;
      const angle = (fromLeft ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.9;
      const speed = 9 + Math.random() * 9;
      return { x: fromLeft ? -10 : W + 10, y: H * 0.75, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, spin: Math.random() * 6, turn: (Math.random() - 0.5) * 0.4, size: 6 + Math.random() * 7, c: colours[i % colours.length], round: Math.random() < 0.3 };
    });
    const start = performance.now();
    const step = (t) => {
      const age = t - start;
      ctx.clearRect(0, 0, W, H);
      for (const b of bits) {
        b.vy += 0.32;
        b.vx *= 0.985;
        b.x += b.vx;
        b.y += b.vy;
        b.spin += b.turn;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age / 2600);
        ctx.translate(b.x, b.y);
        ctx.rotate(b.spin);
        ctx.fillStyle = b.c;
        if (b.round) {
          ctx.beginPath();
          ctx.arc(0, 0, b.size / 2.4, 0, Math.PI * 2);
          ctx.fill();
        } else ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2);
        ctx.restore();
      }
      if (age < 2600) requestAnimationFrame(step);
      else canvas.remove();
    };
    requestAnimationFrame(step);
  };

  const start = () => {
    const host = document.querySelector('.page-head, .rx-title');
    if (host) band(host);
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
