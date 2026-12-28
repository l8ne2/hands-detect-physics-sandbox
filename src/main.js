import * as THREE from 'three';
import { createFigure } from './figure.js';
import { startTracking } from './hands.js';
import { clamp, smoothstep } from './filters.js';

const CFG = {
  hover: 2.3,       // hauteur de flottaison au-dessus de la paume
  radius: 0.8,      // rayon de la figure (en longueurs de paume)
  followK: 180,     // réactivité du ressort
  followC: 16,      // amortissement
  gravity: 1400,    // gravité quand la 1re main disparaît
  scaleMin: 0.35,
  scaleMax: 3.2,
  idleSpin: 0.9,    // rotation lente au repos (rad/s)
  spinFriction: 0.7,
  spinGain: 0.84,
};

const video = document.getElementById('cam');
const sceneCanvas = document.getElementById('scene');
const skeleton = document.getElementById('skeleton');
const statusEl = document.getElementById('status');
const hud = document.getElementById('hud');
const sk = skeleton.getContext('2d');

const view = { W: innerWidth, H: innerHeight };
const renderer = new THREE.WebGLRenderer({ canvas: sceneCanvas, alpha: true, antialias: true });
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 1, 10000);
const figure = createFigure(scene);

// --- Particules orbitales autour de la figure -------------------------------
const PARTICLE_COUNT = 140;
const pPos = new Float32Array(PARTICLE_COUNT * 3);
const pData = [];
for (let i = 0; i < PARTICLE_COUNT; i++) {
  pData.push({
    angle: Math.random() * Math.PI * 2,
    radius: 1.2 + Math.random() * 0.7,
    speed: (Math.random() > 0.5 ? 1 : -1) * (0.5 + Math.random() * 1.1),
    yOff: (Math.random() - 0.5) * 1.2,
  });
}
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
const pMat = new THREE.PointsMaterial({
  color: 0x7df9ff,
  size: 3,
  transparent: true,
  opacity: 0.75,
  depthTest: false,
});
const particles = new THREE.Points(pGeo, pMat);
particles.frustumCulled = false;
scene.add(particles);

function resize() {
  view.W = innerWidth;
  view.H = innerHeight;
  const dpr = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(view.W, view.H, false);
  skeleton.width = view.W * dpr;
  skeleton.height = view.H * dpr;
  sk.setTransform(dpr, 0, 0, dpr, 0, 0);

  camera.aspect = view.W / view.H;
  camera.position.set(view.W / 2, -view.H / 2, view.H / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  camera.updateProjectionMatrix();
  figure.resize(view.W, view.H);
}
addEventListener('resize', resize);
resize();

// --- État de la simulation --------------------------------------------------
const pos = { x: view.W / 2, y: view.H / 2 };
const vel = { x: 0, y: 0 };
let radius = 90;
let scale = 1;
let scaleV = 0;
let scaleTarget = 1;
let pop = 1;
let popV = 0;
let shockwave = 0; // onde de choc quand on ouvre brusquement la 2e main
let visibility = 0;
let sides = -1;
let spinY = 0;
let modeLabel = 'Flottaison';

const omega = new THREE.Vector3();
const qUser = new THREE.Quaternion();
const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.5);
const qSpin = new THREE.Quaternion();
const qBank = new THREE.Quaternion();
const qMagnet = new THREE.Quaternion(); // inclinaison magnétique vers la 2e main
const dq = new THREE.Quaternion();
const axis = new THREE.Vector3();
const euler = new THREE.Euler();
const Y = new THREE.Vector3(0, 1, 0);
const poses = [];

function step(input, dt, t) {
  const { lead, tool, hands } = input;
  const toolPts = hands[1]; // points de la 2e main si visible

  // Détecte si la 2e main est en mode "Aimant / Drag" (pince près de la figure)
  let isGrabbing = false;
  let grabX = pos.x;
  let grabY = pos.y;
  if (toolPts && tool?.fresh) {
    const tip = toolPts[8]; // bout de l'index de la 2e main
    const dist = Math.hypot(tip.x - pos.x, tip.y - pos.y);
    if (tool.open < 0.3 && dist < Math.max(120, radius * scale * 1.4)) {
      isGrabbing = true;
      grabX = tip.x;
      grabY = tip.y;
    }
  }

  // 1. POSITION : attrapée par la 2e main, OU portée par la 1re main
  if (isGrabbing) {
    modeLabel = 'Aimant (Déplacement)';
    vel.x += (260 * (grabX - pos.x) - 20 * vel.x) * dt;
    vel.y += (260 * (grabY - pos.y) - 20 * vel.y) * dt;
    visibility += (1 - visibility) * (1 - Math.exp(-8 * dt));
  } else if (lead) {
    modeLabel = tool?.fresh ? 'Contrôle 2e main' : 'Flottaison';
    radius += (lead.size * CFG.radius - radius) * (1 - Math.exp(-10 * dt));
    const tx = lead.x + Math.cos(t * 1.7) * lead.size * 0.12;
    const ty = lead.y - lead.size * CFG.hover + Math.sin(t * 2.3) * lead.size * 0.08;
    if (visibility < 0.05) {
      pos.x = tx;
      pos.y = ty;
      vel.x = vel.y = 0;
      pop = 0.3;
    }
    vel.x += (CFG.followK * (tx - pos.x) - CFG.followC * vel.x) * dt;
    vel.y += (CFG.followK * (ty - pos.y) - CFG.followC * vel.y) * dt;
    visibility += (1 - visibility) * (1 - Math.exp(-8 * dt));

    if (lead.fingers !== sides) {
      const first = sides < 0;
      sides = lead.fingers;
      figure.setSides(sides);
      if (!first) {
        popV += 5;
        omega.y += 5;
      }
    }
  } else {
    modeLabel = 'Chute libre';
    vel.y += CFG.gravity * dt;
    visibility *= Math.exp(-4 * dt);
  }
  pos.x += vel.x * dt;
  pos.y += vel.y * dt;

  // 2. MANIPULATIONS AVEC LA 2E MAIN
  let magnetX = 0;
  let magnetY = 0;
  if (tool?.fresh) {
    // a) Taille (si on n'est pas en train d'attraper la figure)
    if (!isGrabbing) {
      scaleTarget = CFG.scaleMin + (CFG.scaleMax - CFG.scaleMin) * tool.open;
    }

    // b) Onde de choc si on ouvre brusquement la 2e main
    if (tool.openRate > 2.2) {
      shockwave = Math.min(1, shockwave + 0.45);
      popV += 8;
      omega.y += 6;
      modeLabel = 'Onde de choc !';
    }

    // c) Rotation (flick) + torsion du poignet
    const steady = 1 - smoothstep(1, 2.5, Math.abs(tool.openRate));
    const r = Math.max(40, radius * scale);
    const wSwipe = smoothstep(150, 900, Math.hypot(tool.vx, tool.vy)) * steady;
    const kSwipe = 1 - Math.exp(-14 * wSwipe * dt);
    omega.x += ((tool.vy / r) * CFG.spinGain - omega.x) * kSwipe;
    omega.y += ((tool.vx / r) * CFG.spinGain - omega.y) * kSwipe;
    const kTwist = 1 - Math.exp(-14 * smoothstep(1, 5, Math.abs(tool.twist)) * steady * dt);
    omega.z += (-tool.twist * CFG.spinGain - omega.z) * kTwist;

    // d) Inclinaison magnétique vers la position de la 2e main
    if (toolPts) {
      const tip = toolPts[8];
      magnetX = clamp((tip.y - pos.y) * 0.002, -0.55, 0.55);
      magnetY = clamp((tip.x - pos.x) * 0.002, -0.55, 0.55);
    }
  }

  scaleV += (320 * (scaleTarget - scale) - 20 * scaleV) * dt;
  scale += scaleV * dt;
  popV += (260 * (1 - pop) - 14 * popV) * dt;
  pop += popV * dt;
  shockwave *= Math.exp(-3.5 * dt);

  omega.clampLength(0, 22).multiplyScalar(Math.exp(-CFG.spinFriction * dt));
  const angle = omega.length() * dt;
  if (angle > 1e-6) qUser.premultiply(dq.setFromAxisAngle(axis.copy(omega).normalize(), angle)).normalize();
  spinY += CFG.idleSpin * dt;
  qSpin.setFromAxisAngle(Y, spinY);
  qBank.setFromEuler(euler.set(clamp(vel.y * 0.00045, -0.5, 0.5), 0, clamp(vel.x * 0.00045, -0.5, 0.5)));
  qMagnet.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(magnetX, magnetY, 0)), 1 - Math.exp(-10 * dt));

  figure.update(dt);

  // 3. PARTICULES ORBITALES (s'écartent lors d'une onde de choc)
  const spinBoost = 1 + omega.length() * 0.35;
  const activeR = Math.max(10, radius * scale * pop);
  const waveExpand = 1 + shockwave * 1.1;
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const p = pData[i];
    p.angle += p.speed * spinBoost * dt;
    const pr = activeR * p.radius * waveExpand;
    pPos[i * 3] = pos.x + Math.cos(p.angle) * pr;
    pPos[i * 3 + 1] = -pos.y + p.yOff * activeR * 0.7 + Math.sin(t * 2 + i) * 4;
    pPos[i * 3 + 2] = Math.sin(p.angle) * pr;
  }
  pGeo.attributes.position.needsUpdate = true;
  pMat.color.copy(figure.color);
  pMat.opacity = visibility * (0.7 + shockwave * 0.3);
}

function present() {
  const pose = poses.length > figure.ghosts ? poses.pop() : { q: new THREE.Quaternion() };
  pose.x = pos.x;
  pose.y = -pos.y;
  pose.r = Math.max(1, radius * scale * pop);
  pose.q.copy(qBank).multiply(qMagnet).multiply(qUser).multiply(qTilt).multiply(qSpin);
  poses.unshift(pose);
  figure.place(poses, visibility, 0); // contour 100% net
  sceneCanvas.style.filter = 'none';
}

const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11],
  [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

function drawHands(hands) {
  sk.clearRect(0, 0, view.W, view.H);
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

function demoInput(t) {
  const fast = Math.sin(t * 0.5) > 0.3 ? 2 : 0.6;
  return {
    lead: {
      x: view.W / 2 + Math.sin(t * 1.1 * fast) * view.W * 0.25,
      y: view.H * 0.7 + Math.cos(t * 0.8) * view.H * 0.08,
      size: 110,
      fingers: Math.floor(t / 2) % 6,
    },
    tool: t % 12 > 6 && {
      open: 0.5 + 0.5 * Math.sin(t * 1.5),
      openRate: 0.75 * Math.cos(t * 1.5),
      vx: 700 * Math.sin(t * 2),
      vy: 0,
      twist: 0,
      fresh: true,
    },
    hands: [],
  };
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
    read = (now) => demoInput(now / 1000);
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
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    for (let i = 0; i < n; i++) step(input, dt / n, now / 1000 - dt + ((i + 1) * dt) / n);

    present();
    renderer.render(scene, camera);
    drawHands(input.hands);

    fps += (1 / Math.max(rawDt, 1e-3) - fps) * 0.05;
    if (frame++ % 10 === 0) {
      statusEl.style.opacity = input.lead ? 0 : 1;
      statusEl.textContent = 'Montrez une main pour faire apparaître la figure';
      hud.textContent = `${modeLabel} · forme: ${input.lead ? input.lead.fingers : '-'} · taille: ×${scale.toFixed(2)} · ${fps.toFixed(0)} fps`;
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