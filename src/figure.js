import * as THREE from 'three';

const COLORS = [0xc8d8ff, 0x7df9ff, 0x7dffb2, 0xffe66d, 0xffa05a, 0xff6bd6];

// Crée la géométrie 3D pleine selon le nombre de doigts levés (0 à 5)
function createGeometryForSides(n) {
  switch (n) {
    case 0: return new THREE.CylinderGeometry(0.85, 0.85, 1.4, 32); // Cylindre lisse
    case 1: return new THREE.CapsuleGeometry(0.22, 1.2, 16, 24);    // Capsule 3D
    case 2: return new THREE.TorusGeometry(0.85, 0.22, 20, 48);     // Anneau 3D
    case 3: return new THREE.CylinderGeometry(0.95, 0.95, 1.4, 3);  // Prisme triangulaire
    case 4: return new THREE.BoxGeometry(1.3, 1.3, 1.3);            // Cube
    case 5: return new THREE.CylinderGeometry(0.95, 0.95, 1.4, 5);  // Prisme pentagonal
    default: return new THREE.IcosahedronGeometry(0.95, 0);
  }
}

export function createFigure(scene) {
  // Ajoute les lumières une seule fois à la scène pour le réalisme 3D
  if (!scene.userData.hasRealisticLights) {
    const ambient = new THREE.AmbientLight(0xffffff, 0.65);
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(300, 400, 600);
    const rimLight = new THREE.DirectionalLight(0x7df9ff, 1.4);
    rimLight.position.set(-400, -200, 300);
    scene.add(ambient, keyLight, rimLight);
    scene.userData.hasRealisticLights = true;
  }

  const group = new THREE.Group();
  scene.add(group);

  // Matériau réaliste : effet verre / cristal métallisé qui reflète la lumière
  const solidMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(COLORS[0]),
    metalness: 0.25,
    roughness: 0.15,
    transmission: 0.35, // léger effet de transparence vitreuse
    transparent: true,
    opacity: 0.88,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.5,
  });

  // Arêtes fines par-dessus pour garder un contour super net
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.55,
  });

  let currentSides = -1;
  let mesh = null;
  let edges = null;
  const targetColor = new THREE.Color(COLORS[0]);

  function setSides(n) {
    if (n === currentSides) return;
    currentSides = n;
    targetColor.setHex(COLORS[n] ?? COLORS[0]);

    if (mesh) {
      group.remove(mesh);
      mesh.geometry.dispose();
    }
    if (edges) {
      group.remove(edges);
      edges.geometry.dispose();
    }

    const geo = createGeometryForSides(n);
    mesh = new THREE.Mesh(geo, solidMat);
    const edgeGeo = new THREE.EdgesGeometry(geo, 22);
    edges = new THREE.LineSegments(edgeGeo, edgeMat);

    group.add(mesh, edges);
  }

  setSides(0);

  function update(dt) {
    solidMat.color.lerp(targetColor, 1 - Math.exp(-8 * dt));
    edgeMat.color.lerp(targetColor.clone().lerp(new THREE.Color(0xffffff), 0.6), 1 - Math.exp(-8 * dt));
  }

  function place(poses, visibility) {
    const p = poses[0];
    if (!p) return;
    group.position.set(p.x, p.y, 0);
    group.quaternion.copy(p.q);
    group.scale.setScalar(p.r);
    group.visible = visibility > 0.01;
    solidMat.opacity = visibility * 0.88;
    edgeMat.opacity = visibility * 0.55;
  }

  function resize() {
    // Plus besoin de gérer la résolution des LineMaterial
  }

  return {
    setSides,
    update,
    place,
    resize,
    color: solidMat.color,
    ghosts: 0,
  };
}