import * as THREE from 'three';
import { ArmJointAngles, HOME_JOINTS } from './armControl';
import {
  createBeveledPolygon,
  createBoltInstances,
  createStadiumCover,
} from './geometryHelpers';
import { ROBOT_DIMS } from './kinematics';
import { RobotMaterials } from './materials';

export interface PayloadsAndArmRig {
  group: THREE.Group;
  gripperCamAnchor: THREE.Object3D;
  gripperPinchAnchor: THREE.Object3D;
  gripperTipAnchor: THREE.Object3D;
  updateArm: (joints: ArmJointAngles) => void;
  updateLidar: (angle: number, active: boolean) => void;
  setStatusBeacon: (status: 'ok' | 'alert') => void;
}

// Pre-allocated scratch math objects (zero GC in render loop)
const _invJ1World = new THREE.Matrix4();
const _matTemp = new THREE.Matrix4();
const _ptTemp = new THREE.Vector3();
const _tanTemp = new THREE.Vector3();
const _quatTemp = new THREE.Quaternion();
const _scaleOne = new THREE.Vector3(1, 1, 1);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _yAxis = new THREE.Vector3(0, 1, 0);

interface LidarRig {
  group: THREE.Group;
  rotor: THREE.Group;
  scanFan: THREE.Mesh;
}

function buildLidarUnit(materials: RobotMaterials): LidarRig {
  const lidar = new THREE.Group();
  lidar.name = 'LiDAR';
  const { center, radius } = ROBOT_DIMS.lidar;
  lidar.position.set(center.x, center.y, center.z);

  // Base flange (machined silver aluminum)
  const baseProfile: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(radius + 0.004, 0),
    new THREE.Vector2(radius + 0.004, 0.009),
    new THREE.Vector2(radius - 0.003, 0.014),
    new THREE.Vector2(radius - 0.005, 0.022),
    new THREE.Vector2(0, 0.022),
  ];
  const baseGeo = new THREE.LatheGeometry(baseProfile, 36);
  baseGeo.computeVertexNormals();
  lidar.add(new THREE.Mesh(baseGeo, materials.silverMachined));

  // Internal Spinning Optical Rotor (visible through smoked optical dome)
  const rotor = new THREE.Group();
  rotor.position.y = 0.05;

  const rotorCore = new THREE.Mesh(
    new THREE.CylinderGeometry(radius - 0.014, radius - 0.014, 0.048, 12),
    materials.gunmetalDark,
  );
  rotor.add(rotorCore);

  // Machined mirror facets + optical laser lens apertures on rotor
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    const mirror = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.034, 0.008),
      materials.chromePolished,
    );
    mirror.position.set(
      Math.cos(angle) * (radius - 0.014),
      0,
      Math.sin(angle) * (radius - 0.014),
    );
    mirror.rotation.y = -angle + Math.PI / 2;
    rotor.add(mirror);
  }

  // Optical laser emitter strip on front of rotor
  const emitterBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.028, 0.006),
    materials.lidarEmitterRing,
  );
  emitterBar.position.set(radius - 0.012, 0, 0);
  emitterBar.rotation.y = Math.PI / 2;
  rotor.add(emitterBar);

  // Subtle spinning horizontal laser scan fan wedge (rotates with rotor)
  const fanGeo = new THREE.CircleGeometry(0.23, 32);
  fanGeo.rotateX(-Math.PI / 2);
  const scanFan = new THREE.Mesh(fanGeo, materials.lidarLaserFan);
  scanFan.position.y = 0.002;
  scanFan.castShadow = false;
  scanFan.receiveShadow = false;
  rotor.add(scanFan);

  lidar.add(rotor);

  // Outer Smoked Glossy Optical Glass Band (rendered after internal rotor)
  const glassGeo = new THREE.CylinderGeometry(
    radius - 0.004,
    radius - 0.004,
    0.056,
    36,
  );
  const glassMesh = new THREE.Mesh(glassGeo, materials.lidarGlass);
  glassMesh.position.y = 0.022 + 0.028;
  glassMesh.renderOrder = 5;
  lidar.add(glassMesh);

  // Top stepped silver cooling cap
  const topProfile: THREE.Vector2[] = [
    new THREE.Vector2(0, 0.078),
    new THREE.Vector2(radius - 0.002, 0.078),
    new THREE.Vector2(radius + 0.002, 0.084),
    new THREE.Vector2(radius + 0.002, 0.098),
    new THREE.Vector2(radius - 0.006, 0.106),
    new THREE.Vector2(radius - 0.01, 0.106),
    new THREE.Vector2(radius - 0.013, 0.103),
    new THREE.Vector2(0, 0.103),
  ];
  const topGeo = new THREE.LatheGeometry(topProfile, 36);
  topGeo.computeVertexNormals();
  lidar.add(new THREE.Mesh(topGeo, materials.silverMachined));

  return { group: lidar, rotor, scanFan };
}

function buildRearModuleAndAntennas(materials: RobotMaterials): {
  group: THREE.Group;
  setStatusBeacon: (status: 'ok' | 'alert') => void;
} {
  const rear = new THREE.Group();
  rear.name = 'RearElectronicsAndAntennas';

  const { boxCenter, antennaTall, antennaShort } = ROBOT_DIMS.rearModule;

  const boxGroup = new THREE.Group();
  boxGroup.position.set(boxCenter.x, boxCenter.y, boxCenter.z);

  const lowerBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.122, 0.05, 0.132),
    materials.slateSteel,
  );
  lowerBox.position.y = 0.025;
  boxGroup.add(lowerBox);

  const midFlange = new THREE.Mesh(
    new THREE.BoxGeometry(0.13, 0.008, 0.14),
    materials.silverMachined,
  );
  midFlange.position.y = 0.052;
  boxGroup.add(midFlange);

  const topLid = new THREE.Mesh(
    new THREE.BoxGeometry(0.124, 0.022, 0.134),
    materials.charcoalMatte,
  );
  topLid.position.y = 0.067;
  boxGroup.add(topLid);

  for (const s of [-1, 1]) {
    const latch = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.026, 0.022),
      materials.gunmetalDark,
    );
    latch.position.set(s * 0.065, 0.048, 0);
    boxGroup.add(latch);
  }
  rear.add(boxGroup);

  const buildAntenna = (x: number, y: number, z: number, height: number) => {
    const ant = new THREE.Group();
    ant.position.set(x, y, z);

    const smaBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.014, 0.022, 16),
      materials.gunmetalDark,
    );
    smaBase.position.y = 0.011;
    ant.add(smaBase);

    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0095, 0.011, 0.028, 16),
      materials.charcoalMatte,
    );
    collar.position.y = 0.036;
    ant.add(collar);

    const whipLen = height - 0.05;
    const whipProfile: THREE.Vector2[] = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(0.008, 0),
      new THREE.Vector2(0.007, whipLen * 0.35),
      new THREE.Vector2(0.0052, whipLen * 0.85),
      new THREE.Vector2(0.0038, whipLen * 0.97),
      new THREE.Vector2(0, whipLen),
    ];
    const whipGeo = new THREE.LatheGeometry(whipProfile, 16);
    whipGeo.computeVertexNormals();
    const whip = new THREE.Mesh(whipGeo, materials.rubberPad);
    whip.position.y = 0.05;
    ant.add(whip);

    return ant;
  };

  rear.add(
    buildAntenna(antennaTall.x, antennaTall.y, antennaTall.z, antennaTall.height),
  );
  rear.add(
    buildAntenna(antennaShort.x, antennaShort.y, antennaShort.z, antennaShort.height),
  );

  // Rear Green/Red Status Beacon Mounted Right on the Antenna Section
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(boxCenter.x + 0.012, boxCenter.y + 0.078, boxCenter.z - 0.048);

  const beaconStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.015, 0.05, 16),
    materials.silverMachined,
  );
  beaconStem.position.y = 0.025;
  beaconGroup.add(beaconStem);

  const beaconCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.019, 0.012, 20),
    materials.gunmetalDark,
  );
  beaconCollar.position.y = 0.054;
  beaconGroup.add(beaconCollar);

  const beaconLensCyl = new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.017, 0.032, 20),
    materials.statusBeacon,
  );
  beaconLensCyl.position.y = 0.076;
  beaconGroup.add(beaconLensCyl);

  const beaconLensCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.017, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    materials.statusBeacon,
  );
  beaconLensCap.position.y = 0.092;
  beaconGroup.add(beaconLensCap);

  const beaconLight = new THREE.PointLight(0x22c55e, 0.25, 0.45, 2);
  beaconLight.position.set(0, 0.088, 0);
  beaconGroup.add(beaconLight);

  rear.add(beaconGroup);

  const setStatusBeacon = (status: 'ok' | 'alert') => {
    const hex = status === 'ok' ? 0x22c55e : 0xef4444;
    materials.statusBeacon.color.setHex(hex);
    materials.statusBeacon.emissive.setHex(hex);
    materials.statusBeacon.emissiveIntensity = status === 'ok' ? 2.4 : 3.6;
    beaconLight.color.setHex(hex);
    beaconLight.intensity = status === 'ok' ? 0.25 : 0.85;
  };

  return { group: rear, setStatusBeacon };
}

interface GripperRig {
  group: THREE.Group;
  j5RollGroup: THREE.Group;
  gripperCamAnchor: THREE.Object3D;
  gripperPinchAnchor: THREE.Object3D;
  gripperTipAnchor: THREE.Object3D;
  setOpenRatio: (openRatio: number) => void;
}

function buildGripper(materials: RobotMaterials): GripperRig {
  const gripper = new THREE.Group();
  gripper.name = 'TwoFingerGripper';

  // Fixed Wrist Pitch Housing Clevis
  const wristDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.04, 0.036, 24),
    materials.gunmetalDark,
  );
  wristDrum.rotation.x = Math.PI / 2;
  wristDrum.position.z = 0.018;
  gripper.add(wristDrum);

  // J5 Roll Group (rotates around local Z!)
  const j5RollGroup = new THREE.Group();
  j5RollGroup.position.z = 0.038;
  gripper.add(j5RollGroup);

  const wristRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.031, 0.031, 0.014, 24),
    materials.silverMachined,
  );
  wristRing.rotation.x = Math.PI / 2;
  wristRing.position.z = 0.003;
  j5RollGroup.add(wristRing);

  // Palm Clevis Housing
  const palm = new THREE.Mesh(
    new THREE.BoxGeometry(0.068, 0.05, 0.052),
    materials.gunmetalDark,
  );
  palm.position.z = 0.034;
  j5RollGroup.add(palm);

  const palmTopCap = new THREE.Mesh(
    new THREE.BoxGeometry(0.048, 0.012, 0.044),
    materials.charcoalMatte,
  );
  palmTopCap.position.set(0, 0.028, 0.034);
  j5RollGroup.add(palmTopCap);

  // Tiny eye-in-hand optical camera lens on palm front face
  const palmCamBezel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.009, 0.008, 16),
    materials.silverMachined,
  );
  palmCamBezel.rotation.x = Math.PI / 2;
  palmCamBezel.position.set(0, 0.01, 0.06);
  j5RollGroup.add(palmCamBezel);

  const palmCamGlass = new THREE.Mesh(
    new THREE.SphereGeometry(0.006, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
    materials.cameraLens,
  );
  palmCamGlass.rotation.x = Math.PI / 2;
  palmCamGlass.position.set(0, 0.01, 0.063);
  j5RollGroup.add(palmCamGlass);

  const gripperCamAnchor = new THREE.Object3D();
  gripperCamAnchor.position.set(0, 0.015, 0.072);
  j5RollGroup.add(gripperCamAnchor);

  const gripperPinchAnchor = new THREE.Object3D();
  gripperPinchAnchor.position.set(0, 0, 0.106);
  j5RollGroup.add(gripperPinchAnchor);

  const gripperTipAnchor = new THREE.Object3D();
  gripperTipAnchor.position.set(0, 0, 0.136);
  j5RollGroup.add(gripperTipAnchor);

  const fingerPivots: { side: 1 | -1; pivot: THREE.Group }[] = [];

  for (const s of [1, -1] as const) {
    const fingerGroup = new THREE.Group();
    fingerGroup.position.set(s * 0.03, 0, 0.05);

    for (const dy of [-0.014, 0.014]) {
      const linkBar = new THREE.Mesh(
        new THREE.BoxGeometry(0.014, 0.01, 0.062),
        materials.charcoalMatte,
      );
      linkBar.position.set(s * 0.022, dy, 0.024);
      linkBar.rotation.y = s * 0.56;
      fingerGroup.add(linkBar);

      const pin1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.004, 0.018, 10),
        materials.silverMachined,
      );
      pin1.position.set(0, dy, 0);
      fingerGroup.add(pin1);

      const pin2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.004, 0.018, 10),
        materials.silverMachined,
      );
      pin2.position.set(s * 0.042, dy, 0.046);
      fingerGroup.add(pin2);
    }

    const prox = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.03, 0.056),
      materials.gunmetalDark,
    );
    prox.position.set(s * 0.048, 0, 0.046);
    prox.rotation.y = s * 0.36;
    fingerGroup.add(prox);

    const distalPts: [number, number][] = [
      [0, -0.008],
      [0.016, -0.008],
      [0.011, 0.06],
      [0.001, 0.064],
    ];
    const distalGeo = createBeveledPolygon(distalPts, 0.024, 0.002, 0.002, 1);
    distalGeo.rotateX(Math.PI / 2);
    const distal = new THREE.Mesh(distalGeo, materials.gunmetalDark);
    distal.position.set(s * 0.052, 0, 0.076);
    if (s < 0) distal.scale.x = -1;
    distal.rotation.y = s * -0.44;
    fingerGroup.add(distal);

    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(0.006, 0.022, 0.048),
      materials.rubberPad,
    );
    pad.position.set(s * 0.036, 0, 0.106);
    pad.rotation.y = s * -0.44;
    fingerGroup.add(pad);

    j5RollGroup.add(fingerGroup);
    fingerPivots.push({ side: s, pivot: fingerGroup });
  }

  const setOpenRatio = (openRatio: number) => {
    // 0.65 is home pose (0 rad offset); 0 closes inward, 1 opens wide
    const delta = (openRatio - HOME_JOINTS.G) * 0.44;
    for (const f of fingerPivots) {
      f.pivot.rotation.y = f.side * delta;
    }
  };

  return {
    group: gripper,
    j5RollGroup,
    gripperCamAnchor,
    gripperPinchAnchor,
    gripperTipAnchor,
    setOpenRatio,
  };
}

export function buildPayloadsAndArm(
  materials: RobotMaterials,
): PayloadsAndArmRig {
  const root = new THREE.Group();
  root.name = 'PayloadsAndArm';

  // 1. LiDAR & Rear Compute Box / Antennas / Status Beacon
  const lidarRig = buildLidarUnit(materials);
  const rearRig = buildRearModuleAndAntennas(materials);
  root.add(lidarRig.group);
  root.add(rearRig.group);

  // 2. Hierarchical 6-DOF Robotic Arm Assembly
  const arm = new THREE.Group();
  arm.name = 'ManipulatorArm';

  const { turretCenter, shoulderPivot, elbowPivot, wristPivot, gripperAngleRad } =
    ROBOT_DIMS.arm;

  // --- J1 Turret Group (Yaw around Y at turretCenter) ---
  const j1Group = new THREE.Group();
  j1Group.name = 'J1_Turret';
  j1Group.position.set(turretCenter.x, turretCenter.y, turretCenter.z);

  // Heavy dark mounting flange (fixed base ring on deck)
  const flange = new THREE.Mesh(
    new THREE.CylinderGeometry(0.128, 0.132, 0.024, 32),
    materials.gunmetalDark,
  );
  flange.position.set(turretCenter.x, turretCenter.y + 0.012, turretCenter.z);
  arm.add(flange);

  const turretBolts: { pos: THREE.Vector3; normal: THREE.Vector3 }[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    turretBolts.push({
      pos: new THREE.Vector3(
        turretCenter.x + Math.cos(a) * 0.118,
        turretCenter.y + 0.025,
        turretCenter.z + Math.sin(a) * 0.118,
      ),
      normal: new THREE.Vector3(0, 1, 0),
    });
  }
  arm.add(createBoltInstances(turretBolts, materials.chromePolished, 0.0038, 0.0035));

  // Rotating turret drum + orange band + slate ring + shoulder yoke inside j1Group
  const drumProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.095, 0.024),
    new THREE.Vector2(0.116, 0.024),
    new THREE.Vector2(0.112, 0.05),
    new THREE.Vector2(0.104, 0.094),
    new THREE.Vector2(0.095, 0.094),
  ];
  const drumGeo = new THREE.LatheGeometry(drumProfile, 36);
  drumGeo.computeVertexNormals();
  j1Group.add(new THREE.Mesh(drumGeo, materials.silverArmor));

  for (const s of [-1, 1]) {
    const clip = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.024, 0.016),
      materials.silverMachined,
    );
    clip.position.set(s * 0.112, 0.068, 0);
    j1Group.add(clip);
  }

  const orangeBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.103, 0.106, 0.028, 36),
    materials.orangeAnodized,
  );
  orangeBand.position.y = 0.108;
  j1Group.add(orangeBand);

  const slateRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.092, 0.102, 0.032, 36),
    materials.slateSteel,
  );
  slateRing.position.y = 0.138;
  j1Group.add(slateRing);

  // Contoured Shoulder Yoke Cheeks (in j1Group local coords)
  const shoulderLocalY = shoulderPivot.y - turretCenter.y; // 0.26
  const shoulderLocalZ = shoulderPivot.z - turretCenter.z; // -0.08
  const yokeShape = new THREE.Shape();
  yokeShape.moveTo(-0.088, 0.145);
  yokeShape.lineTo(0.082, 0.145);
  yokeShape.quadraticCurveTo(0.062, 0.225, -0.035, shoulderLocalY + 0.037);
  yokeShape.absarc(shoulderLocalZ, shoulderLocalY, 0.052, Math.PI * 0.35, Math.PI * 1.15, false);
  yokeShape.closePath();

  const yokeGeo = new THREE.ExtrudeGeometry(yokeShape, {
    depth: 0.124,
    bevelEnabled: true,
    bevelSize: 0.005,
    bevelThickness: 0.005,
    bevelSegments: 2,
    curveSegments: 18,
  });
  yokeGeo.translate(0, 0, -0.062);
  yokeGeo.rotateY(Math.PI / 2);
  yokeGeo.computeVertexNormals();
  j1Group.add(new THREE.Mesh(yokeGeo, materials.slateSteel));

  // Turret cable strain-relief boot (in j1Group local space)
  const bootLocal = new THREE.Vector3(-0.088, 0.075, -0.027);
  const bootMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.019, 0.028, 16),
    materials.gunmetalDark,
  );
  bootMesh.position.copy(bootLocal);
  bootMesh.rotation.z = 0.28;
  j1Group.add(bootMesh);

  // --- J2 Shoulder Pitch Group ---
  const j2Group = new THREE.Group();
  j2Group.name = 'J2_Shoulder';
  j2Group.position.set(0, shoulderLocalY, shoulderLocalZ);
  j1Group.add(j2Group);

  const j2Drum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.058, 0.058, 0.142, 28),
    materials.silverMachined,
  );
  j2Drum.rotation.z = Math.PI / 2;
  j2Group.add(j2Drum);

  const stadiumGeo = createStadiumCover(0.08, 0.044, 0.022, 0.004);
  stadiumGeo.rotateY(Math.PI / 2);
  for (const s of [-1, 1]) {
    const cover = new THREE.Mesh(stadiumGeo, materials.orangeAnodized);
    cover.position.x = s * 0.072;
    cover.rotation.x = 0.72;
    j2Group.add(cover);

    const endCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.028, 0.01, 24),
      materials.gunmetalDark,
    );
    endCap.rotation.z = Math.PI / 2;
    endCap.position.set(s * 0.083, 0, 0);
    j2Group.add(endCap);
  }

  // --- Upper Arm Fixed Orientation Container (inside J2) ---
  const shoulderVec = new THREE.Vector3(
    shoulderPivot.x,
    shoulderPivot.y,
    shoulderPivot.z,
  );
  const elbowVec = new THREE.Vector3(elbowPivot.x, elbowPivot.y, elbowPivot.z);
  const upperVec = new THREE.Vector3().subVectors(elbowVec, shoulderVec);
  const upperLen = upperVec.length();
  const upperHomePitch = Math.atan2(upperVec.z, upperVec.y); // +0.430 rad

  const upperArmFixed = new THREE.Group();
  upperArmFixed.rotation.x = upperHomePitch;
  j2Group.add(upperArmFixed);

  const upperHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.104, upperLen, 0.096),
    materials.silverArmor,
  );
  upperHousing.position.y = upperLen * 0.5;
  upperArmFixed.add(upperHousing);

  const windowGeo = createStadiumCover(0.095, 0.024, 0.012, 0.002);
  windowGeo.rotateY(Math.PI / 2);
  windowGeo.rotateX(Math.PI / 2);
  for (const s of [-1, 1]) {
    const win = new THREE.Mesh(windowGeo, materials.slateSteel);
    win.position.set(s * 0.052, upperLen * 0.52, 0);
    upperArmFixed.add(win);
  }

  const elbowCollar = new THREE.Mesh(
    new THREE.BoxGeometry(0.112, 0.048, 0.104),
    materials.slateSteel,
  );
  elbowCollar.position.y = upperLen * 0.88;
  upperArmFixed.add(elbowCollar);

  // Cable anchor markers along upper arm
  const anchorShoulder = new THREE.Object3D();
  anchorShoulder.position.set(-0.108, 0.045, -0.055);
  j2Group.add(anchorShoulder);

  const anchorUpperMid = new THREE.Object3D();
  anchorUpperMid.position.set(-0.092, upperLen * 0.65, -0.088);
  upperArmFixed.add(anchorUpperMid);

  // --- J3 Elbow Pitch Group (at tip of upperArmFixed) ---
  const j3Group = new THREE.Group();
  j3Group.name = 'J3_Elbow';
  j3Group.position.set(0, upperLen, 0);
  upperArmFixed.add(j3Group);

  const j3Hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.056, 0.056, 0.122, 28),
    materials.charcoalMatte,
  );
  j3Hub.rotation.z = Math.PI / 2;
  j3Group.add(j3Hub);

  for (const s of [-1, 1]) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 0.014, 28),
      materials.silverMachined,
    );
    ring.rotation.z = Math.PI / 2;
    ring.position.x = s * 0.064;
    j3Group.add(ring);

    const orangeCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.042, 0.014, 28),
      materials.orangeAnodized,
    );
    orangeCap.rotation.z = Math.PI / 2;
    orangeCap.position.x = s * 0.072;
    j3Group.add(orangeCap);
  }

  // --- Forearm Fixed Orientation Container (inside J3) ---
  const wristVec = new THREE.Vector3(wristPivot.x, wristPivot.y, wristPivot.z);
  const forearmVec = new THREE.Vector3().subVectors(wristVec, elbowVec);
  const forearmLen = forearmVec.length();
  // In world coords, rotation.x = +atan2(-dy, dz) pitches +Z downward
  const forearmWorldPitchX = Math.atan2(-forearmVec.y, forearmVec.z);
  const forearmRelPitchX = forearmWorldPitchX - upperHomePitch;

  const forearmFixed = new THREE.Group();
  forearmFixed.rotation.x = forearmRelPitchX;
  j3Group.add(forearmFixed);

  const forearmRoot = new THREE.Mesh(
    new THREE.BoxGeometry(0.098, 0.094, 0.095),
    materials.charcoalMatte,
  );
  forearmRoot.position.z = 0.055;
  forearmFixed.add(forearmRoot);

  const forearmProfile: [number, number][] = [
    [0.065, -0.044],
    [forearmLen - 0.055, -0.036],
    [forearmLen - 0.055, 0.036],
    [0.065, 0.044],
  ];
  const forearmGeo = createBeveledPolygon(forearmProfile, 0.084, 0.005, 0.005, 2);
  forearmGeo.rotateY(-Math.PI / 2);
  forearmFixed.add(new THREE.Mesh(forearmGeo, materials.silverArmor));

  const topRail = new THREE.Mesh(
    new THREE.BoxGeometry(0.034, 0.008, forearmLen * 0.65),
    materials.charcoalMatte,
  );
  topRail.position.set(0, 0.044, forearmLen * 0.5);
  forearmFixed.add(topRail);

  const glandBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.032, 0.016, 0.034),
    materials.orangeAnodized,
  );
  glandBase.position.set(0, 0.048, forearmLen - 0.095);
  forearmFixed.add(glandBase);

  const glandNut = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.013, 0.022, 6),
    materials.brassFitting,
  );
  glandNut.rotation.x = Math.PI / 3;
  glandNut.position.set(0, 0.056, forearmLen - 0.11);
  forearmFixed.add(glandNut);

  const wristCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.046, 0.052, 0.05, 8),
    materials.silverMachined,
  );
  wristCollar.rotation.x = Math.PI / 2;
  wristCollar.rotation.y = Math.PI / 8;
  wristCollar.position.z = forearmLen - 0.028;
  forearmFixed.add(wristCollar);

  for (const s of [-1, 1]) {
    const tab = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.008, 0.022),
      materials.orangeAnodized,
    );
    tab.position.set(s * 0.024, 0.042, forearmLen - 0.035);
    tab.rotation.z = s * -0.4;
    forearmFixed.add(tab);
  }

  // Cable anchor markers over elbow & forearm
  const anchorElbowApex = new THREE.Object3D();
  anchorElbowApex.position.set(-0.045, 0.088, 0.012);
  forearmFixed.add(anchorElbowApex);

  const anchorForearmMid = new THREE.Object3D();
  anchorForearmMid.position.set(-0.012, 0.082, forearmLen * 0.42);
  forearmFixed.add(anchorForearmMid);

  const anchorGland = new THREE.Object3D();
  anchorGland.position.set(0, 0.058, forearmLen - 0.112);
  forearmFixed.add(anchorGland);

  // --- J4 Wrist Pitch + J5 Wrist Roll + 2-Finger Gripper ---
  const wristHomeRelX = -gripperAngleRad - forearmWorldPitchX;
  const j4Group = new THREE.Group();
  j4Group.name = 'J4_WristPitch';
  j4Group.position.set(0, 0, forearmLen);
  j4Group.rotation.x = wristHomeRelX;
  forearmFixed.add(j4Group);

  const gripperRig = buildGripper(materials);
  j4Group.add(gripperRig.group);

  // --- Dynamic Corrugated Dress-Pack Cable Conduit (in j1Group local frame) ---
  const cablePts: THREE.Vector3[] = Array.from({ length: 7 }, () => new THREE.Vector3());
  cablePts[0].copy(bootLocal);
  cablePts[1].set(-0.106, 0.17, -0.09);
  const cableCurve = new THREE.CatmullRomCurve3(cablePts);

  const segCount = 82;
  const ringGeo = new THREE.TorusGeometry(0.0125, 0.0052, 8, 16);
  const ringInst = new THREE.InstancedMesh(ringGeo, materials.cableConduit, segCount);
  ringInst.frustumCulled = false;
  j1Group.add(ringInst);

  const clampPositions = [0.22, 0.48, 0.75];
  const clampMeshes = clampPositions.map(() => {
    const clamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0185, 0.0185, 0.016, 16),
      materials.gunmetalDark,
    );
    j1Group.add(clamp);
    return clamp;
  });

  const syncCable = () => {
    j1Group.updateMatrixWorld(true);
    _invJ1World.copy(j1Group.matrixWorld).invert();

    const readAnchorLocal = (anchor: THREE.Object3D, out: THREE.Vector3) => {
      _matTemp.multiplyMatrices(_invJ1World, anchor.matrixWorld);
      out.setFromMatrixPosition(_matTemp);
    };

    cablePts[0].copy(bootLocal);
    readAnchorLocal(anchorShoulder, cablePts[1]);
    readAnchorLocal(anchorUpperMid, cablePts[2]);
    readAnchorLocal(anchorElbowApex, cablePts[3]);
    readAnchorLocal(anchorForearmMid, cablePts[4]);
    cablePts[5].lerpVectors(cablePts[4], cablePts[6], 0.55);
    readAnchorLocal(anchorGland, cablePts[6]);
    cablePts[5].lerpVectors(cablePts[4], cablePts[6], 0.55);
    cablePts[5].y += 0.014;

    for (let i = 0; i < segCount; i++) {
      const t = (i + 0.5) / segCount;
      cableCurve.getPointAt(t, _ptTemp);
      cableCurve.getTangentAt(t, _tanTemp).normalize();
      _quatTemp.setFromUnitVectors(_zAxis, _tanTemp);
      _matTemp.compose(_ptTemp, _quatTemp, _scaleOne);
      ringInst.setMatrixAt(i, _matTemp);
    }
    ringInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < clampMeshes.length; i++) {
      const t = clampPositions[i];
      cableCurve.getPointAt(t, _ptTemp);
      cableCurve.getTangentAt(t, _tanTemp).normalize();
      clampMeshes[i].position.copy(_ptTemp);
      clampMeshes[i].quaternion.setFromUnitVectors(_yAxis, _tanTemp);
    }
  };

  arm.add(j1Group);
  root.add(arm);

  const updateArm = (joints: ArmJointAngles) => {
    j1Group.rotation.y = joints.J1;
    j2Group.rotation.x = joints.J2;
    j3Group.rotation.x = joints.J3;
    j4Group.rotation.x = wristHomeRelX + joints.J4;
    gripperRig.j5RollGroup.rotation.z = joints.J5;
    gripperRig.setOpenRatio(joints.G);
    syncCable();
  };

  const updateLidar = (angle: number, active: boolean) => {
    lidarRig.rotor.rotation.y = angle;
    lidarRig.scanFan.visible = active;
  };

  // Initialize at home pose
  updateArm(HOME_JOINTS);

  return {
    group: root,
    gripperCamAnchor: gripperRig.gripperCamAnchor,
    gripperPinchAnchor: gripperRig.gripperPinchAnchor,
    gripperTipAnchor: gripperRig.gripperTipAnchor,
    updateArm,
    updateLidar,
    setStatusBeacon: rearRig.setStatusBeacon,
  };
}
