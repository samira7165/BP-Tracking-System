// Sign in: a phone reading a script and colourful shapes, in 3D, inside the blue panel.
// The shapes lean towards the mouse or finger. Tap a shape: it spins. Tap the phone: the next line lights up.
// Loaded after the page is ready, so the form is never slower. No WebGL: the panel just stays blue.
const panel = document.querySelector('.read');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

function webgl() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

async function start() {
  if (!panel || !webgl()) return;
  const THREE = await import('/vendor/three/three.module.min.js');
  const canvas = document.createElement('canvas');
  canvas.className = 'scene';
  canvas.setAttribute('aria-hidden', 'true');
  panel.prepend(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.set(0, 0, 8);
  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 4, 6);
  scene.add(sun);

  const world = new THREE.Group(); // follows the pointer
  scene.add(world);

  // The phone, with a script on its screen
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 256;
  screenCanvas.height = 512;
  const screen = new THREE.CanvasTexture(screenCanvas);
  screen.colorSpace = THREE.SRGBColorSpace;
  let line = 1;
  const lines = [0.82, 0.62, 0.9, 0.7, 0.55, 0.85, 0.66];
  function drawScreen() {
    const g = screenCanvas.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 512);
    g.fillStyle = '#0078cf';
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(32, 32, 12, 0, Math.PI * 2);
    g.fill();
    g.fillRect(56, 26, 110, 12);
    lines.forEach((w, i) => {
      const y = 100 + i * 46;
      if (i === line) {
        g.fillStyle = '#ffe566';
        g.fillRect(16, y - 12, 224, 36);
      }
      g.fillStyle = i === line ? '#1a202c' : '#c6d3e0';
      g.fillRect(28, y, 200 * w, 12);
    });
    g.fillStyle = '#d92d20';
    g.beginPath();
    g.arc(128, 460, 22, 0, Math.PI * 2);
    g.fill();
    screen.needsUpdate = true;
  }
  drawScreen();
  const phone = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.2, 0.14), new THREE.MeshStandardMaterial({ color: 0x0b2239, roughness: 0.4, metalness: 0.3 }));
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.03, 2.06), new THREE.MeshBasicMaterial({ map: screen, toneMapped: false }));
  glass.position.z = 0.075;
  phone.add(body, glass);
  phone.rotation.set(-0.12, -0.35, 0.08);
  phone.userData = { jump: 0 };
  world.add(phone);

  // Shapes in GP colours
  const shape = (geometry, color, x, y, z, bob) => {
    const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.45, flatShading: true }));
    m.position.set(x, y, z);
    m.userData = { home: m.position.clone(), bob, spin: 0, jump: 0, turn: new THREE.Vector3(0.3 + bob * 0.1, 0.5, 0.2) };
    world.add(m);
    return m;
  };
  const shapes = [
    shape(new THREE.TorusGeometry(0.36, 0.14, 12, 32), 0xffffff, -1.25, 1.05, 0.3, 0),
    shape(new THREE.IcosahedronGeometry(0.38, 0), 0x19aaf8, 1.2, 0.95, -0.2, 1.3),
    shape(new THREE.OctahedronGeometry(0.3, 0), 0xffe566, 1.35, -0.75, 0.4, 2.1),
    shape(new THREE.TorusKnotGeometry(0.24, 0.09, 64, 10), 0x0b2239, -1.2, -0.95, 0, 3.4),
    shape(new THREE.SphereGeometry(0.2, 18, 12), 0x8fd0fb, 0.15, 1.55, 0.6, 4.2),
    shape(new THREE.ConeGeometry(0.22, 0.42, 5), 0xffffff, 0.05, -1.6, 0.5, 5.1),
  ];
  const tappable = [body, glass, ...shapes];

  // In the free part of the panel, never over the words: above the heading on a computer,
  // beside it on a phone (below the light/dark button)
  const heading = panel.querySelector('h2');
  function fit() {
    const w = panel.clientWidth, h = panel.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const viewH = 2 * camera.position.z * Math.tan((camera.fov * Math.PI) / 360);
    const viewW = viewH * camera.aspect;
    const p = panel.getBoundingClientRect(), t = heading.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(heading);
    const textRight = Math.max(...[...range.getClientRects()].map((r) => r.right)) - p.left;
    const wide = w >= 600 && t.top - p.top > 220;
    const box = wide ? { left: w * 0.08, right: w * 0.92, top: 24, bottom: t.top - p.top - 20 } : { left: textRight + 6, right: w - 4, top: 60, bottom: h - 6 };
    const unit = viewH / h; // world size of one pixel
    const scale = Math.max(0.15, Math.min(1.15, ((box.right - box.left) * unit * 0.9) / 3.4, ((box.bottom - box.top) * unit * 0.95) / 3.8));
    world.scale.setScalar(scale);
    world.position.set(((box.left + box.right) / 2 / w - 0.5) * viewW, (0.5 - (box.top + box.bottom) / 2 / h) * viewH, 0);
  }

  // Pointer: lean towards it
  const aim = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => {
    aim.x = (e.clientX / innerWidth) * 2 - 1;
    aim.y = (e.clientY / innerHeight) * 2 - 1;
    if (!running) render(performance.now());
  });

  // Tap: spin a shape, or move the reading line on the phone
  const ray = new THREE.Raycaster();
  panel.addEventListener('pointerdown', (e) => {
    const b = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), camera);
    const hit = ray.intersectObjects(tappable)[0]?.object;
    if (!hit) return;
    if (hit === body || hit === glass) {
      line = (line + 1) % lines.length;
      drawScreen();
      phone.userData.jump = 1;
    } else {
      hit.userData.spin = 1;
      hit.userData.jump = 1;
    }
    if (!running) render(performance.now());
  });
  canvas.style.cursor = 'pointer';

  let last = performance.now();
  function render(t) {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    const sec = t / 1000;
    world.rotation.y += (aim.x * 0.45 - world.rotation.y) * 0.06;
    world.rotation.x += (aim.y * 0.3 - world.rotation.x) * 0.06;
    phone.position.y = Math.sin(sec * 0.9) * 0.08 + Math.sin(phone.userData.jump * Math.PI) * 0.25;
    phone.rotation.y = -0.35 + Math.sin(sec * 0.5) * 0.12;
    phone.userData.jump = Math.max(0, phone.userData.jump - dt * 2.2);
    for (const m of shapes) {
      const u = m.userData;
      m.position.y = u.home.y + Math.sin(sec * 1.1 + u.bob) * 0.12 + Math.sin(u.jump * Math.PI) * 0.45;
      m.rotation.x += dt * u.turn.x * (1 + u.spin * 14);
      m.rotation.y += dt * u.turn.y * (1 + u.spin * 14);
      m.scale.setScalar(1 + Math.sin(u.jump * Math.PI) * 0.35);
      u.spin = Math.max(0, u.spin - dt * 1.2);
      u.jump = Math.max(0, u.jump - dt * 2.2);
    }
    renderer.render(scene, camera);
  }

  // Move only while the panel is seen; reduced motion: one picture, redrawn when tapped
  let running = false, frame = 0, seen = true;
  const loop = (t) => {
    render(t);
    frame = running ? requestAnimationFrame(loop) : 0;
  };
  const update = () => {
    const go = !still && seen && !document.hidden;
    if (go && !running) {
      running = true;
      last = performance.now();
      frame = requestAnimationFrame(loop);
    } else if (!go && running) {
      running = false;
      cancelAnimationFrame(frame);
    }
  };
  new ResizeObserver(() => {
    fit();
    render(performance.now());
  }).observe(panel);
  new IntersectionObserver(([e]) => ((seen = e.isIntersecting), update())).observe(panel);
  document.addEventListener('visibilitychange', update);
  fit();
  render(performance.now());
  update();
}

// After the page has loaded, when the browser has a moment
const later = () => ('requestIdleCallback' in window ? requestIdleCallback(() => start().catch(() => undefined), { timeout: 1500 }) : setTimeout(() => start().catch(() => undefined), 200));
document.readyState === 'complete' ? later() : addEventListener('load', later, { once: true });
