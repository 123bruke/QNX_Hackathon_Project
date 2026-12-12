import * as THREE from 'three';
import { createBoltInstances, createHelixSpringGeometry } from './geometryHelpers';
import { getWheelSpecs, ROBOT_DIMS, WheelSpec } from './kinematics';
import { RobotMaterials } from './materials';

function buildSingleWheel(materials: RobotMaterials): THREE.Group {
  const wheel = new THREE.Group();
  const R = ROBOT_DIMS.wheel.radius; // 0.21m outer radius with tread
  const carcassR = R - 0.012; // 0.198m carcass radius
  const W = ROBOT_DIMS.wheel.width; // 0.17m
  const halfW = W / 2;
  const rimR = ROBOT_DIMS.wheel.rimRadius; // 0.114m

  // 1. Pneumatic Rubber Tire Carcass (LatheGeometry revolved around Y, then rotated so axle is along X)
  const tireProfile: THREE.Vector2[] = [
    new THREE.Vector2(rimR - 0.005, -halfW * 0.86),
    new THREE.Vector2(rimR + 0.025, -halfW * 0.98),
    new THREE.Vector2(carcassR - 0.022, -halfW),
    new THREE.Vector2(carcassR - 0.006, -halfW * 0.84),
    new THREE.Vector2(carcassR, -halfW * 0.55),
    new THREE.Vector2(carcassR + 0.002, 0),
    new THREE.Vector2(carcassR, halfW * 0.55),
    new THREE.Vector2(carcassR - 0.006, halfW * 0.84),
    new THREE.Vector2(carcassR - 0.022, halfW),
    new THREE.Vector2(rimR + 0.025, halfW * 0.98),
    new THREE.Vector2(rimR - 0.005, halfW * 0.86),
  ];
  const carcassGeo = new THREE.LatheGeometry(tireProfile, 40);
  carcassGeo.rotateZ(Math.PI / 2); // align axle along X
  carcassGeo.computeVertexNormals();
  const carcass = new THREE.Mesh(carcassGeo, materials.tireRubber);
  wheel.add(carcass);

  // Sidewall concentric molding ribs
  for (const s of [-1, 1]) {
    const rib = new THREE.Mesh(
      new THREE.TorusGeometry(rimR + 0.044, 0.003, 8, 36),
      materials.tireRubber,
    );
    rib.rotation.y = Math.PI / 2;
    rib.position.x = s * (halfW * 0.97);
    wheel.add(rib);
  }

  // 2. 3D Mud-Terrain Tread Blocks (InstancedMesh around circumference)
  const pitchCount = 22;
  // 4 lugs per pitch: outer-left, outer-right, center-left, center-right
  const totalLugs = pitchCount * 4;
  const lugGeo = new THREE.BoxGeometry(0.052, 0.015, 0.036);
  const treadInst = new THREE.InstancedMesh(lugGeo, materials.treadRubber, totalLugs);
  const dummy = new THREE.Object3D();
  let idx = 0;

  for (let i = 0; i < pitchCount; i++) {
    const theta = (i / pitchCount) * Math.PI * 2;
    const halfStep = Math.PI / pitchCount;

    // Outer shoulder lug (+side)
    {
      const r = carcassR + 0.0055;
      const a = theta;
      dummy.position.set(halfW * 0.56, Math.cos(a) * r, Math.sin(a) * r);
      dummy.rotation.set(a, 0.36, -0.14, 'XYZ');
      dummy.scale.set(1.05, 1.0, 0.95);
      dummy.updateMatrix();
      treadInst.setMatrixAt(idx++, dummy.matrix);
    }

    // Outer shoulder lug (-side)
    {
      const r = carcassR + 0.0055;
      const a = theta + halfStep;
      dummy.position.set(-halfW * 0.56, Math.cos(a) * r, Math.sin(a) * r);
      dummy.rotation.set(a, -0.36, 0.14, 'XYZ');
      dummy.scale.set(1.05, 1.0, 0.95);
      dummy.updateMatrix();
      treadInst.setMatrixAt(idx++, dummy.matrix);
    }

    // Staggered inner chevron block (+side)
    {
      const r = carcassR + 0.007;
      const a = theta + halfStep * 0.45;
      dummy.position.set(halfW * 0.18, Math.cos(a) * r, Math.sin(a) * r);
      dummy.rotation.set(a, -0.32, 0, 'XYZ');
      dummy.scale.set(0.85, 1.0, 0.9);
      dummy.updateMatrix();
      treadInst.setMatrixAt(idx++, dummy.matrix);
    }

    // Staggered inner chevron block (-side)
    {
      const r = carcassR + 0.007;
      const a = theta + halfStep * 1.45;
      dummy.position.set(-halfW * 0.18, Math.cos(a) * r, Math.sin(a) * r);
      dummy.rotation.set(a, 0.32, 0, 'XYZ');
      dummy.scale.set(0.85, 1.0, 0.9);
      dummy.updateMatrix();
      treadInst.setMatrixAt(idx++, dummy.matrix);
    }
  }
  treadInst.instanceMatrix.needsUpdate = true;
  treadInst.computeBoundingSphere();
  wheel.add(treadInst);

  // 3. Wheel Rim Dish (Slate Blue-Grey Machined)
  const rimProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.038, -halfW * 0.35),
    new THREE.Vector2(0.075, -halfW * 0.35),
    new THREE.Vector2(0.098, -halfW * 0.72),
    new THREE.Vector2(rimR - 0.012, -halfW * 0.78),
    new THREE.Vector2(rimR, -halfW * 0.85),
    new THREE.Vector2(rimR, halfW * 0.85),
    new THREE.Vector2(rimR - 0.012, halfW * 0.78),
    new THREE.Vector2(0.098, halfW * 0.68),
    new THREE.Vector2(0.075, halfW * 0.32),
    new THREE.Vector2(0.038, halfW * 0.32),
  ];
  const rimGeo = new THREE.LatheGeometry(rimProfile, 36);
  rimGeo.rotateZ(Math.PI / 2);
  rimGeo.computeVertexNormals();
  const rimMesh = new THREE.Mesh(rimGeo, materials.slateSteel);
  wheel.add(rimMesh);

  // 4. Outer & Inner Anodized Orange Beadlock Rings (visible on both sides in Image 1, 4, 5, 6)
  for (const s of [-1, 1]) {
    const beadRingProfile: THREE.Vector2[] = [
      new THREE.Vector2(rimR - 0.016, 0),
      new THREE.Vector2(rimR + 0.004, 0),
      new THREE.Vector2(rimR + 0.004, s * 0.012),
      new THREE.Vector2(rimR - 0.008, s * 0.016),
      new THREE.Vector2(rimR - 0.018, s * 0.012),
      new THREE.Vector2(rimR - 0.016, 0),
    ];
    const beadGeo = new THREE.LatheGeometry(beadRingProfile, 36);
    beadGeo.rotateZ(Math.PI / 2);
    beadGeo.computeVertexNormals();
    const beadMesh = new THREE.Mesh(beadGeo, materials.orangeAnodized);
    beadMesh.position.x = s * (halfW * 0.76);
    wheel.add(beadMesh);
  }

  // 5. Center Hub Cap + Orange Inner Hub Ring + 5 Lug Bolts (outer face)
  // Note: wheel will be mirrored/oriented per side so "+X" is outboard on +X wheels!
  const hubCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.044, 0.048, halfW * 0.9, 24),
    materials.gunmetalDark,
  );
  hubCollar.rotation.z = Math.PI / 2;
  hubCollar.position.x = halfW * 0.25;
  wheel.add(hubCollar);

  const orangeHubRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.035, 0.0055, 10, 28),
    materials.orangeAnodized,
  );
  orangeHubRing.rotation.y = Math.PI / 2;
  orangeHubRing.position.x = halfW * 0.71;
  wheel.add(orangeHubRing);

  const centerCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.03, 0.016, 20),
    materials.gunmetalDark,
  );
  centerCap.rotation.z = Math.PI / 2;
  centerCap.position.x = halfW * 0.7;
  wheel.add(centerCap);

  // 5 radial gussets + 5 hub bolts + 12 beadlock bolts on outer rim face
  const wheelBolts: { pos: THREE.Vector3; normal: THREE.Vector3 }[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const gusset = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.014, 0.036),
      materials.slateSteel,
    );
    gusset.position.set(halfW * 0.56, Math.cos(a) * 0.068, Math.sin(a) * 0.068);
    gusset.rotation.x = -a;
    wheel.add(gusset);

    wheelBolts.push({
      pos: new THREE.Vector3(halfW * 0.62, Math.cos(a) * 0.056, Math.sin(a) * 0.056),
      normal: new THREE.Vector3(1, 0, 0),
    });
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    wheelBolts.push({
      pos: new THREE.Vector3(
        halfW * 0.85,
        Math.cos(a) * (rimR - 0.008),
        Math.sin(a) * (rimR - 0.008),
      ),
      normal: new THREE.Vector3(1, 0, 0),
    });
  }
  wheel.add(createBoltInstances(wheelBolts, materials.chromePolished, 0.0032, 0.003));

  return wheel;
}

function buildCornerSuspension(
  spec: WheelSpec,
  materials: RobotMaterials,
  springGeo: THREE.TubeGeometry,
): THREE.Group {
  const corner = new THREE.Group();
  const s = spec.sideSign; // +1 left (+X), -1 right (-X)
  const a = spec.axleSign; // +1 front (+Z), -1 rear (-Z)
  const wx = spec.position.x;
  const wy = spec.position.y;
  const wz = spec.position.z;

  // 1. Stepped Silver Machined CV / Drive Collar between knuckle and wheel inner face (Image 2!)
  const cvCollarProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.032, -0.05),
    new THREE.Vector2(0.044, -0.05),
    new THREE.Vector2(0.044, -0.015),
    new THREE.Vector2(0.052, -0.012),
    new THREE.Vector2(0.052, 0.022),
    new THREE.Vector2(0.036, 0.028),
    new THREE.Vector2(0.036, 0.05),
  ];
  const cvGeo = new THREE.LatheGeometry(cvCollarProfile, 24);
  cvGeo.rotateZ(s * (Math.PI / 2));
  cvGeo.computeVertexNormals();
  const cvHub = new THREE.Mesh(cvGeo, materials.silverMachined);
  cvHub.position.set(s * (Math.abs(wx) - 0.095), wy, wz);
  corner.add(cvHub);

  // Dark Steering Knuckle Upright
  const knuckle = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.135, 0.072),
    materials.gunmetalDark,
  );
  knuckle.position.set(s * 0.258, wy - 0.005, wz);
  corner.add(knuckle);

  // 2. Lower & Upper Wishbone A-Arms (Image 2, 5, 6)
  const addLinkBar = (
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    radius: number,
    mat: THREE.Material,
  ) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    const bar = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, len, 10),
      mat,
    );
    bar.position.copy(mid);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    corner.add(bar);
  };

  // Lower wishbone pair
  const lowerOut = new THREE.Vector3(s * 0.255, 0.145, wz);
  addLinkBar(
    new THREE.Vector3(s * 0.128, 0.17, wz - a * 0.048),
    lowerOut,
    0.012,
    materials.gunmetalDark,
  );
  addLinkBar(
    new THREE.Vector3(s * 0.128, 0.17, wz + a * 0.048),
    lowerOut,
    0.012,
    materials.gunmetalDark,
  );

  // Upper wishbone pair
  const upperOut = new THREE.Vector3(s * 0.252, 0.268, wz);
  addLinkBar(
    new THREE.Vector3(s * 0.15, 0.275, wz - a * 0.04),
    upperOut,
    0.01,
    materials.gunmetalDark,
  );
  addLinkBar(
    new THREE.Vector3(s * 0.15, 0.275, wz + a * 0.04),
    upperOut,
    0.01,
    materials.gunmetalDark,
  );

  // Inner silver pivot collars (Image 2)
  const innerPivot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.018, 0.095, 14),
    materials.silverMachined,
  );
  innerPivot.rotation.x = Math.PI / 2;
  innerPivot.position.set(s * 0.165, 0.172, wz);
  corner.add(innerPivot);

  // 3. Angled Coilover Shock Absorber (Image 1, 2, 5, 6)
  const shockTop = new THREE.Vector3(s * 0.155, 0.345, a * 0.255);
  const shockBot = new THREE.Vector3(s * 0.255, 0.165, a * 0.365);
  const shockVec = new THREE.Vector3().subVectors(shockBot, shockTop);
  const shockLen = shockVec.length();
  const shockDir = shockVec.clone().normalize();

  const shockGroup = new THREE.Group();
  shockGroup.position.copy(shockTop);
  shockGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), shockDir);

  // Upper shock clevis & silver damper body
  const upperBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.018, shockLen * 0.45, 16),
    materials.silverMachined,
  );
  upperBody.position.y = -shockLen * 0.22;
  shockGroup.add(upperBody);

  // Top spring cap
  const topCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.026, 0.026, 0.012, 18),
    materials.silverMachined,
  );
  topCap.position.y = -shockLen * 0.16;
  shockGroup.add(topCap);

  // Polished chrome damper rod
  const chromeRod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0085, 0.0085, shockLen * 0.55, 14),
    materials.chromePolished,
  );
  chromeRod.position.y = -shockLen * 0.68;
  shockGroup.add(chromeRod);

  // Lower silver spring perch collar (Image 2 & 5 & 6)
  const botPerch = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.021, 0.022, 18),
    materials.silverMachined,
  );
  botPerch.position.y = -shockLen * 0.78;
  shockGroup.add(botPerch);

  // Lower dark clevis joint
  const botClevis = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.026, 12),
    materials.gunmetalDark,
  );
  botClevis.rotation.x = Math.PI / 2;
  botClevis.position.y = -shockLen * 0.96;
  shockGroup.add(botClevis);

  // True 3D Helical Coil Spring
  const springMesh = new THREE.Mesh(springGeo, materials.springBlack);
  springMesh.position.y = -shockLen * 0.76;
  shockGroup.add(springMesh);

  corner.add(shockGroup);

  return corner;
}

export interface SuspensionWheelsRig {
  group: THREE.Group;
  updateWheels: (spinAngle: number, steerAngle: number) => void;
}

export function buildSuspensionAndWheels(
  materials: RobotMaterials,
): SuspensionWheelsRig {
  const group = new THREE.Group();
  group.name = 'SuspensionAndWheels';

  const specs = getWheelSpecs();
  const baseWheel = buildSingleWheel(materials);

  // Precompute shared helical spring geometry
  const springHeight = 0.12;
  const springGeo = createHelixSpringGeometry(0.022, 0.0042, springHeight, 6.5, 84);

  const wheelHandles: {
    steerPivot: THREE.Group;
    spinMesh: THREE.Group;
    sideSign: 1 | -1;
    isFront: boolean;
  }[] = [];

  for (const spec of specs) {
    const steerPivot = new THREE.Group();
    steerPivot.name = `SteerPivot_${spec.id}`;
    steerPivot.position.set(spec.position.x, spec.position.y, spec.position.z);

    const spinMesh = baseWheel.clone();
    spinMesh.name = `Wheel_${spec.id}`;
    if (spec.sideSign < 0) {
      spinMesh.rotation.y = Math.PI;
    }
    steerPivot.add(spinMesh);
    group.add(steerPivot);

    wheelHandles.push({
      steerPivot,
      spinMesh,
      sideSign: spec.sideSign,
      isFront: spec.axleSign > 0,
    });

    const susp = buildCornerSuspension(spec, materials, springGeo);
    susp.name = `Suspension_${spec.id}`;
    group.add(susp);
  }

  const updateWheels = (spinAngle: number, steerAngle: number) => {
    for (const h of wheelHandles) {
      h.spinMesh.rotation.x = spinAngle * h.sideSign;
      if (h.isFront) {
        h.steerPivot.rotation.y = steerAngle;
      }
    }
  };

  return { group, updateWheels };
}
