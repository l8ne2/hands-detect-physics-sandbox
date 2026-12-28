import * as THREE from 'three';
import { createFigure } from './figure.js';
import { startTracking } from './hands.js';
import { clamp } from './filters.js';

const CFG = {
  maxObjects: 10,
  gravity: 850,
  bounce: 0.72,
  airDrag: 0.992,
  spinFriction: 0.55,
  baseRadius: 56,
  grabRadius: 115,
};

const video = document.getElementById('cam');
const sceneCanvas = document.getElementById('scene');
const skeleton = document.getElementById('skeleton');
const statusEl = document.getElementById('status');
const hud = document.getElementById('hud');
const sk = skeleton.getContext('2d');

// Canvas caché pour appliquer les filtres du mode Portail
const fxCanvas = document.createElement('canvas');
const fxCtx = fxCanvas.getContext('2d', { willReadFrequently: true });

const view = { W: innerWidth, H: innerHeight };
const renderer = new THREE.WebGLRenderer({ canvas: sceneCanvas, alpha: true, antialias: true });
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 1, 10000);

// --- État global ------------------------------------------------------------
let interactionMode = 'object'; // 'object' ou 'portal'
let portalFilter = 'invert';    // 'invert' | 'thermal' | 'pixelate' | 'sketch' | 'glitch'
const FILTERS = ['invert', 'thermal', 'pixelate', 'sketch', 'glitch'];
const FILTER_LABELS = {
  invert: 'Négatif',
  thermal: 'Thermique',
  pixelate: 'Pixelisé',
  sketch: 'Croquis',
  glitch: 'Glitch',
};
let materialMode = 'glass';

const bodies = [];
let grabbedBody = null;
let prevGrabPos = null;
let grabVel = { x: 0, y: 0 };

// --- Interface en haut à droite --------------------------------------------
const panel = document.createElement('div');
panel.style.cssText = `
  position: fixed; top: 16px; right: 16px; z-index: 20;
  display: flex; flex-direction: column; gap: 6px;
  font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 12px;
`;
panel.innerHTML = `
  <div style="display:flex; gap:6px; background:rgba(10,12,20,0.72); padding:6px; border-radius:10px; backdrop-filter:blur(8px); border:1px solid rgba(255,255,255,0.14);">
    <button id="btn-obj" style="padding:5px 10px; border-radius:6px; border:none; cursor:pointer; background:#7df9ff; color:#05060a; font-weight:600;">Objets</button>
    <button id="btn-portal" style="padding:5px 10px; border-radius:6px; border:none; cursor:pointer; background:transparent; color:#e8ecf5;">Portail</button>
  </div>
  <div id="obj-controls" style="display:flex; gap:6px; flex-wrap:wrap; background:rgba(10,12,20,0.72); padding:6px; border-radius:10px; backdrop-filter:blur(8px); border:1px solid rgba(255,255,255,0.14);">
    <button id="btn-add" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:rgba(125,255,178,0.28); color:#b8ffd5;">+ Ajouter [A]</button>
    <button id="btn-del" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:rgba(255,107,107,0.25); color:#ffb3b3;">Suppr. [X]</button>
    <button id="btn-clear" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:rgba(255,255,255,0.12); color:#eee;">Vider [C]</button>
  </div>
  <div id="mat-controls" style="display:flex; gap:6px; background:rgba(10,12,20,0.72); padding:6px; border-radius:10px; backdrop-filter:blur(8px); border:1px solid rgba(255,255,255,0.14);">
    <button data-mat="glass" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:rgba(255,255,255,0.2); color:#fff;">Verre</button>
    <button data-mat="metal" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:transparent; color:#ccc;">Métal</button>
    <button data-mat="wire" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:transparent; color:#ccc;">Fil</button>
  </div>
  <div id="portal-controls" style="display:none; gap:6px; flex-wrap:wrap; background:rgba(10,12,20,0.72); padding:6px; border-radius:10px; backdrop-filter:blur(8px); border:1px solid rgba(255,255,255,0.14);">
    <button data-fx="invert" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:rgba(125,249,255,0.28); color:#fff;">Négatif</button>
    <button data-fx="thermal" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:transparent; color:#ccc;">Thermique</button>
    <button data-fx="pixelate" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:transparent; color:#ccc;">Pixel</button>
    <button data-fx="sketch" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:transparent; color:#ccc;">Croquis</button>
    <button data-fx="glitch" style="padding:4px 8px; border-radius:6px; border:none; cursor:pointer; background:transparent; color:#ccc;">Glitch</button>
  </div>
`;
document.body.appendChild(panel);

const btnObj = panel.querySelector('#btn-obj');
const btnPortal = panel.querySelector('#btn-portal');
const objControls = panel.querySelector('#obj-controls');
const matControls = panel.querySelector('#mat-controls');
const portalControls = panel.querySelector('#portal-controls');

function setMode(m) {
  interactionMode = m;
  grabbedBody = null;
  prevGrabPos = null;
  btnObj.style.background = m === 'object' ? '#7df9ff' : 'transparent';
  btnObj.style.color = m === 'object' ? '#05060a' : '#e8ecf5';
  btnPortal.style.background = m === 'portal' ? '#7df9ff' : 'transparent';
  btnPortal.style.color = m === 'portal' ? '#05060a' : '#e8ecf5';
  objControls.style.display = m === 'object' ? 'flex' : 'none';
  matControls.style.display = m === 'object' ? 'flex' : 'none';
  portalControls.style.display = m === 'portal' ? 'flex' : 'none';
}
btnObj.onclick = () => setMode('object');
btnPortal.onclick = () => setMode('portal');

panel.querySelector('#btn-add').onclick = () => spawnBody(view.W * (0.25 + Math.random() * 0.5), view.H * 0.28);
panel.querySelector('#btn-del').onclick = () => removeLastBody();
panel.querySelector('#btn-clear').onclick = () => clearBodies();

panel.querySelectorAll('[data-mat]').forEach((btn) => {
  btn.onclick = () => {
    materialMode = btn.dataset.mat;
    for (const b of bodies) b.fig.setMaterialMode?.(materialMode);
    panel.querySelectorAll('[data-mat]').forEach((b) => {
      b.style.background = b === btn ? 'rgba(255,255,255,0.2)' : 'transparent';
      b.style.color = b === btn ? '#fff' : '#ccc';
    });
  };
});

panel.querySelectorAll('[data-fx]').forEach((btn) => {
  btn.onclick = () => {
    portalFilter = btn.dataset.fx;
    panel.querySelectorAll('[data-fx]').forEach((b) => {
      b.style.background = b === btn ? 'rgba(125,249,255,0.28)' : 'transparent';
      b.style.color = b === btn ? '#fff' : '#ccc';
    });
  };
});

// --- Gestion des objets 3D (Ajouter / Supprimer) ----------------------------
function spawnBody(x, y, sides = Math.floor(Math.random() * 6)) {
  if (bodies.length >= CFG.maxObjects) removeBody(bodies[0]);
  const fig = createFigure(scene);
  fig.setSides(sides);
  fig.setMaterialMode?.(materialMode);
  fig.resize(view.W, view.H);

  const body = {
    fig,
    x,
    y,
    vx: (Math.random() - 0.5) * 180,
    vy: -140,
    r: CFG.baseRadius,
    sides,
    q: new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.random() * 2, Math.random() * 2, Math.random() * 2)
    ),
    omega: new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 0),
    poses: [],
  };
  bodies.push(body);
  return body;
}

function removeBody(target) {
  const idx = bodies.indexOf(target);
  if (idx === -1) return;
  if (grabbedBody === target) {
    grabbedBody = null;
    prevGrabPos = null;
  }
  target.fig.place([{ x: -9999, y: -9999, r: 0, q: new THREE.Quaternion() }], 0, 0);
  bodies.splice(idx, 1);
}

function removeLastBody() {
  if (bodies.length) removeBody(bodies[bodies.length - 1]);
}

function clearBodies() {
  while (bodies.length) removeBody(bodies[0]);
}

addEventListener('keydown', (e) => {
  if (e.code === 'KeyA') spawnBody(view.W * (0.25 + Math.random() * 0.5), view.H * 0.28);
  if (e.code === 'KeyX') removeLastBody();
  if (e.code === 'KeyC') clearBodies();
  if (e.code === 'KeyP') setMode(interactionMode === 'portal' ? 'object' : 'portal');
  if (e.code === 'KeyF' && interactionMode === 'portal') {
    const next = (FILTERS.indexOf(portalFilter) + 1) % FILTERS.length;
    portalFilter = FILTERS[next];
  }
});

function resize() {
  view.W = innerWidth;
  view.H = innerHeight;
  const dpr = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(view.W, view.H, false);
  skeleton.width = view.W * dpr;
  skeleton.height = view.H * dpr;
  sk.setTransform(dpr, 0, 0, dpr, 0, 0);

  fxCanvas.width = Math.max(1, Math.floor(view.W / 2));
  fxCanvas.height = Math.max(1, Math.floor(view.H / 2));

  camera.aspect = view.W / view.H;
  camera.position.set(view.W / 2, -view.H / 2, view.H / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  camera.updateProjectionMatrix();
  for (const b of bodies) b.fig.resize(view.W, view.H);
}
addEventListener('resize', resize);
resize();

// --- Physique & Manipulation (Attraper / Lancer / Corbeille) ----------------
const dq = new THREE.Quaternion();
const axis = new THREE.Vector3();

function stepObjects(input, dt) {
  const { hands } = input;
  const hand = hands[1] || hands[0]; // utilise la 2e main si visible, sinon la 1re

  if (hand) {
    const tip = hand[8];
    const thumb = hand[4];
    const isPinching = Math.hypot(tip.x - thumb.x, tip.y - thumb.y) < 46;

    if (isPinching) {
      if (!grabbedBody) {
        // Cherche l'objet le plus proche de la pince
        let best = null;
        let bestD = CFG.grabRadius;
        for (const b of bodies) {
          const d = Math.hypot(tip.x - b.x, tip.y - b.y);
          if (d < bestD) {
            bestD = d;
            best = b;
          }
        }
        if (best) {
          grabbedBody = best;
          prevGrabPos = { x: tip.x, y: tip.y };
          grabVel.x = grabVel.y = 0;
        }
      } else if (prevGrabPos && dt > 0) {
        grabVel.x = (tip.x - prevGrabPos.x) / dt;
        grabVel.y = (tip.y - prevGrabPos.y) / dt;
        grabbedBody.x += (tip.x - grabbedBody.x) * 0.45;
        grabbedBody.y += (tip.y - grabbedBody.y) * 0.45;
        grabbedBody.vx = grabVel.x * 0.65;
        grabbedBody.vy = grabVel.y * 0.65;
        grabbedBody.omega.y += grabVel.x * 0.002 * dt;
        grabbedBody.omega.x += grabVel.y * 0.002 * dt;
        prevGrabPos.x = tip.x;
        prevGrabPos.y = tip.y;
      }
    } else if (grabbedBody) {
      // Relâché : si l'objet est dans la zone corbeille (en bas), on le supprime !
      if (grabbedBody.y > view.H - 95) {
        removeBody(grabbedBody);
      } else {
        // Sinon on le lance avec son élan
        grabbedBody.vx = clamp(grabVel.x * 0.9, -1800, 1800);
        grabbedBody.vy = clamp(grabVel.y * 0.9, -1800, 1800);
        grabbedBody = null;
        prevGrabPos = null;
      }
    }
  } else if (grabbedBody) {
    grabbedBody = null;
    prevGrabPos = null;
  }

  for (const b of bodies) {
    if (b !== grabbedBody) {
      b.vy += CFG.gravity * dt;
      b.vx *= Math.pow(CFG.airDrag, dt * 60);
      b.vy *= Math.pow(CFG.airDrag, dt * 60);
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      if (b.x - b.r < 0) {
        b.x = b.r;
        b.vx = Math.abs(b.vx) * CFG.bounce;
      } else if (b.x + b.r > view.W) {
        b.x = view.W - b.r;
        b.vx = -Math.abs(b.vx) * CFG.bounce;
      }
      if (b.y - b.r < 0) {
        b.y = b.r;
        b.vy = Math.abs(b.vy) * CFG.bounce;
      } else if (b.y + b.r > view.H) {
        b.y = view.H - b.r;
        b.vy = -Math.abs(b.vy) * CFG.bounce;
        b.vx *= 0.95;
      }
    }

    b.omega.clampLength(0, 14).multiplyScalar(Math.exp(-CFG.spinFriction * dt));
    const angle = b.omega.length() * dt;
    if (angle > 1e-6) b.q.premultiply(dq.setFromAxisAngle(axis.copy(b.omega).normalize(), angle)).normalize();
    b.fig.update(dt);
  }
}

function presentObjects() {
  for (const b of bodies) {
    const isVisible = interactionMode === 'object';
    b.fig.place([{ x: b.x, y: -b.y, r: b.r, q: b.q }], isVisible ? 1 : 0, 0);
  }
  sceneCanvas.style.filter = 'none';
}

// --- Rendu du MODE PORTAIL (triangle vidéo filtré) -------------------------
function drawPortal(hands) {
  if (hands.length < 2 || !video.videoWidth) return;

  // 3 sommets du triangle : pouce & index de la 1re main + index de la 2e main
  const p1 = hands[0][4];
  const p2 = hands[0][8];
  const p3 = hands[1][8];

  const fw = fxCanvas.width;
  const fh = fxCanvas.height;

  // Dessine la webcam en miroir sur le canvas d'effet
  fxCtx.save();
  fxCtx.scale(-1, 1);
  fxCtx.drawImage(video, -fw, 0, fw, fh);
  fxCtx.restore();

  if (portalFilter === 'pixelate') {
    const smallW = Math.max(16, Math.floor(fw / 14));
    const smallH = Math.max(16, Math.floor(fh / 14));
    fxCtx.imageSmoothingEnabled = false;
    fxCtx.drawImage(fxCanvas, 0, 0, fw, fh, 0, 0, smallW, smallH);
    fxCtx.drawImage(fxCanvas, 0, 0, smallW, smallH, 0, 0, fw, fh);
    fxCtx.imageSmoothingEnabled = true;
  } else {
    const img = fxCtx.getImageData(0, 0, fw, fh);
    const d = img.data;
    if (portalFilter === 'invert') {
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255 - d[i];
        d[i + 1] = 255 - d[i + 1];
        d[i + 2] = 255 - d[i + 2];
      }
    } else if (portalFilter === 'thermal') {
      for (let i = 0; i < d.length; i += 4) {
        const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
        d[i] = clamp(lum * 2.2 * 255, 0, 255);
        d[i + 1] = clamp((lum - 0.25) * 2.0 * 255, 0, 255);
        d[i + 2] = clamp((1 - lum * 1.4) * 255, 0, 255);
      }
    } else if (portalFilter === 'sketch') {
      for (let i = 0; i < d.length; i += 4) {
        const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        const v = lum > 110 ? 245 : 30;
        d[i] = d[i + 1] = d[i + 2] = v;
      }
    } else if (portalFilter === 'glitch') {
      const shift = 16;
      for (let i = 0; i < d.length - shift; i += 4) {
        d[i] = d[i + shift]; // décale le canal rouge
      }
    }
    fxCtx.putImageData(img, 0, 0);
  }

  // Découpe le triangle sur l'écran principal
  sk.save();
  sk.beginPath();
  sk.moveTo(p1.x, p1.y);
  sk.lineTo(p2.x, p2.y);
  sk.lineTo(p3.x, p3.y);
  sk.closePath();
  sk.clip();
  sk.drawImage(fxCanvas, 0, 0, view.W, view.H);
  sk.restore();

  // Bordure lumineuse du portail
  sk.strokeStyle = '#7df9ff';
  sk.lineWidth = 3;
  sk.beginPath();
  sk.moveTo(p1.x, p1.y);
  sk.lineTo(p2.x, p2.y);
  sk.lineTo(p3.x, p3.y);
  sk.closePath();
  sk.stroke();
}

const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11],
  [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

function drawOverlay(hands) {
  sk.clearRect(0, 0, view.W, view.H);

  if (interactionMode === 'portal') {
    drawPortal(hands);
  } else if (grabbedBody) {
    // Zone corbeille en bas quand on tient un objet
    const inTrash = grabbedBody.y > view.H - 95;
    sk.fillStyle = inTrash ? 'rgba(255,80,80,0.45)' : 'rgba(255,80,80,0.18)';
    sk.fillRect(0, view.H - 90, view.W, 90);
    sk.fillStyle = '#fff';
    sk.font = '14px -apple-system, sans-serif';
    sk.textAlign = 'center';
    sk.fillText('Relâchez ici pour supprimer l’objet', view.W / 2, view.H - 40);
  }

  hands.forEach((pts, i) => {
    sk.strokeStyle = sk.fillStyle = i === 0 ? 'rgba(125,249,255,0.65)' : 'rgba(255,107,214,0.8)';
    sk.lineWidth = 1.2;
    sk.beginPath();
    for (const [a, b] of BONES) {
      sk.moveTo(pts[a].x, pts[a].y);
      sk.lineTo(pts[b].x, pts[b].y);
    }
    sk.stroke();
    for (const p of pts) {
      sk.beginPath();
      sk.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      sk.fill();
    }
  });
}

function demoInput() {
  return { lead: null, tool: null, hands: [] };
}

async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
  });
  video.srcObject = stream;
  await video.play();
}

async function main() {
  let read;
  if (new URLSearchParams(location.search).has('demo')) {
    read = () => demoInput();
  } else {
    const [, tracker] = await Promise.all([openCamera(), startTracking(video, view)]);
    read = tracker.read;
  }

  let last = performance.now();
  let fps = 60;
  let frame = 0;

  function loop(now) {
    requestAnimationFrame(loop);
    const rawDt = (now - last) / 1000;
    last = now;
    const input = read(now);

    const dt = Math.min(rawDt, 0.05);
    if (interactionMode === 'object') {
      const n = Math.max(1, Math.ceil(dt / (1 / 120)));
      for (let i = 0; i < n; i++) stepObjects(input, dt / n);
    }

    presentObjects();
    renderer.render(scene, camera);
    drawOverlay(input.hands);

    fps += (1 / Math.max(rawDt, 1e-3) - fps) * 0.05;
    if (frame++ % 10 === 0) {
      statusEl.style.opacity = interactionMode === 'portal' && input.hands.length < 2 ? 0.85 : 0;
      statusEl.textContent = 'Mode Portail : montrez vos 2 mains pour ouvrir le triangle';
      hud.textContent =
        interactionMode === 'portal'
          ? `Portail · filtre: ${FILTER_LABELS[portalFilter]} [F] · ${fps.toFixed(0)} fps`
          : `Objets: ${bodies.length}/${CFG.maxObjects} · [A] Ajouter · [X] Suppr. · Pincer pour attraper/lancer · ${fps.toFixed(0)} fps`;
    }
  }
  requestAnimationFrame(loop);
}

main().catch((err) => {
  console.error(err);
  statusEl.style.opacity = 1;
  statusEl.textContent =
    err.name === 'NotAllowedError'
      ? 'Accès caméra refusé. Autorisez la caméra pour cette page et rechargez.'
      : `Impossible de lancer : ${err.message}`;
});