import * as THREE from 'three';
import { createFigure } from './figure.js';
import { startTracking } from './hands.js';
import { clamp, smoothstep } from './filters.js';

const CFG = {
  hover: 2.3,
  radius: 0.8,
  followK: 180,
  followC: 16,
  gravity: 1400,
  scaleMin: 0.35,
  scaleMax: 3.2,
  idleSpin: 0.9,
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

const pos = { x: view.W / 2, y: view.H / 2 };
const vel = { x: 0, y: 0 };
let radius = 90;
let scale = 1;
let scaleV = 0;
let scaleTarget = 1;
let pop = 1;
let popV = 0;
let visibility = 0;
let sides = -1;
let spinY = 0;

const omega = new THREE.Vector3();
const qUser = new THREE.Quaternion();
const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.5);
const qSpin = new THREE.Quaternion();
const qBank = new THREE.Quaternion();
const dq = new THREE.Quaternion();
const axis = new THREE.Vector3();
const euler = new THREE.Euler();
const Y = new THREE.Vector3(0, 1, 0);
const poses = [];

function step(input, dt, t) {
  const { lead, tool, hands } = input;
  const toolPts = hands[1];

  // Attraper l'objet en pinçant près de lui avec la 2e main
  let isGrabbing = false;
  let grabX = pos.x;
  let grabY = pos.y;
  if (toolPts && tool?.fresh) {
    const tip = toolPts[8];
    const thumb = toolPts[4];
    const isPinching = Math.hypot(tip.x - thumb.x, tip.y - thumb.y) < 46;
    if (isPinching && Math.hypot(tip.x - pos.x, tip.y - pos.y) < Math.max(130, radius * scale * 1.4)) {
      isGrabbing = true;
      grabX = tip.x;
      grabY = tip.y;
    }
  }

  if (isGrabbing) {
    vel.x += (260 * (grabX - pos.x) - 20 * vel.x) * dt;
    vel.y += (260 * (grabY - pos.y) - 20 * vel.y) * dt;
    visibility += (1 - visibility) * (1 - Math.exp(-8 * dt));
  } else if (lead) {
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
    vel.y += CFG.gravity * dt;
    visibility *= Math.exp(-4 * dt);
  }
  pos.x += vel.x * dt;
  pos.y += vel.y * dt;

  if (tool?.fresh && !isGrabbing) {
    scaleTarget = CFG.scaleMin + (CFG.scaleMax - CFG.scaleMin) * tool.open;
    const steady = 1 - smoothstep(1, 2.5, Math.abs(tool.openRate));
    const r = Math.max(40, radius * scale);
    const wSwipe = smoothstep(150, 900, Math.hypot(tool.vx, tool.vy)) * steady;
    const kSwipe = 1 - Math.exp(-14 * wSwipe * dt);
    omega.x += ((tool.vy / r) * CFG.spinGain - omega.x) * kSwipe;
    omega.y += ((tool.vx / r) * CFG.spinGain - omega.y) * kSwipe;
    const kTwist = 1 - Math.exp(-14 * smoothstep(1, 5, Math.abs(tool.twist)) * steady * dt);
    omega.z += (-tool.twist * CFG.spinGain - omega.z) * kTwist;
  }

  scaleV += (320 * (scaleTarget - scale) - 20 * scaleV) * dt;
  scale += scaleV * dt;
  popV += (260 * (1 - pop) - 14 * popV) * dt;
  pop += popV * dt;

  omega.clampLength(0, 21).multiplyScalar(Math.exp(-CFG.spinFriction * dt));
  const angle = omega.length() * dt;
  if (angle > 1e-6) qUser.premultiply(dq.setFromAxisAngle(axis.copy(omega).normalize(), angle)).normalize();
  spinY += CFG.idleSpin * dt;
  qSpin.setFromAxisAngle(Y, spinY);
  qBank.setFromEuler(euler.set(clamp(vel.y * 0.00045, -0.5, 0.5), 0, clamp(vel.x * 0.00045, -0.5, 0.5)));

  figure.update(dt);
}

function present() {
  const pose = poses.length > figure.ghosts ? poses.pop() : { q: new THREE.Quaternion() };
  pose.x = pos.x;
  pose.y = -pos.y;
  pose.r = Math.max(1, radius * scale * pop);
  pose.q.copy(qBank).multiply(qUser).multiply(qTilt).multiply(qSpin);
  poses.unshift(pose);
  figure.place(poses, visibility, 0);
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

async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
  });
  video.srcObject = stream;
  await video.play();
}

async function main() {
  const [, tracker] = await Promise.all([openCamera(), startTracking(video, view)]);
  let last = performance.now();
  let fps = 60;
  let frame = 0;

  function loop(now) {
    requestAnimationFrame(loop);
    const rawDt = (now - last) / 1000;
    last = now;
    const input = tracker.read(now);

    const dt = Math.min(rawDt, 0.05);
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    for (let i = 0; i < n; i++) step(input, dt / n, now / 1000 - dt + ((i + 1) * dt) / n);

    present();
    renderer.render(scene, camera);
    drawHands(input.hands);

    fps += (1 / Math.max(rawDt, 1e-3) - fps) * 0.05;
    if (frame++ % 10 === 0) {
      statusEl.style.opacity = input.lead ? 0 : 1;
      statusEl.textContent = 'Montrez une main pour faire apparaître l’objet';
      hud.textContent = input.lead
        ? `1re main: ${input.lead.fingers} doigts · 2e main: ${input.tool ? `taille ×${scale.toFixed(2)}` : 'aucune'} · ${fps.toFixed(0)} fps`
        : `${fps.toFixed(0)} fps`;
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