import * as THREE from 'three';
import { createBeveledPolygon, createBoltInstances } from './geometryHelpers';
import { ROBOT_DIMS } from './kinematics';
import { RobotMaterials } from './materials';

export interface ChassisRig {
  group: THREE.Group;
  setHeadlightsOn: (on: boolean) => void;
}

export function buildChassis(materials: RobotMaterials): ChassisRig {
  const chassis = new THREE.Group();
  chassis.name = 'Chassis';

  const bolts: { pos: THREE.Vector3; normal: THREE.Vector3 }[] = [];

  // 1. Lower Aluminum Belly Skid Plate (Image 2 bottom view)
  const bellyPts: [number, number][] = [
    [-0.13, -0.375],
    [0.13, -0.375],
    [0.182, -0.30],
    [0.182, -0.20],
    [0.205, -0.155],
    [0.205, 0.155],
    [0.182, 0.20],
    [0.182, 0.30],
    [0.13, 0.375],
    [-0.13, 0.375],
    [-0.182, 0.30],
    [-0.182, 0.20],
    [-0.205, 0.155],
    [-0.205, -0.155],
    [-0.182, -0.20],
    [-0.182, -0.30],
  ];
  const bellyGeo = createBeveledPolygon(bellyPts, 0.012, 0.004, 0.003, 2);
  bellyGeo.rotateX(Math.PI / 2);
  const bellyPlate = new THREE.Mesh(bellyGeo, materials.silverMachined);
  bellyPlate.position.y = ROBOT_DIMS.chassis.bellyBottomY + 0.006;
  chassis.add(bellyPlate);

  // Belly inspection rings & countersunk fasteners (Image 2)
  const drainRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.019, 0.0035, 10, 24),
    materials.gunmetalDark,
  );
  drainRing.rotation.x = Math.PI / 2;
  drainRing.position.set(0, ROBOT_DIMS.chassis.bellyBottomY - 0.001, 0);
  chassis.add(drainRing);

  const auxRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.011, 0.0025, 8, 18),
    materials.gunmetalDark,
  );
  auxRing.rotation.x = Math.PI / 2;
  auxRing.position.set(0, ROBOT_DIMS.chassis.bellyBottomY - 0.001, 0.13);
  chassis.add(auxRing);

  const bellyBoltCoords: [number, number][] = [
    [-0.115, -0.34],
    [0.115, -0.34],
    [-0.16, -0.27],
    [0.16, -0.27],
    [-0.18, -0.14],
    [0.18, -0.14],
    [-0.18, 0.0],
    [0.18, 0.0],
    [-0.18, 0.14],
    [0.18, 0.14],
    [-0.16, 0.27],
    [0.16, 0.27],
    [-0.115, 0.34],
    [0.115, 0.34],
    [-0.095, -0.11],
    [0.095, -0.11],
    [-0.095, 0.11],
    [0.095, 0.11],
  ];
  for (const [bx, bz] of bellyBoltCoords) {
    bolts.push({
      pos: new THREE.Vector3(bx, ROBOT_DIMS.chassis.bellyBottomY - 0.002, bz),
      normal: new THREE.Vector3(0, -1, 0),
    });
  }

  // 2. Central Dark Charcoal Structural Tub (between wheels & supporting deck)
  const tubGeo = new THREE.BoxGeometry(0.36, 0.21, 0.77);
  const tub = new THREE.Mesh(tubGeo, materials.charcoalMatte);
  tub.position.set(0, 0.272, 0);
  chassis.add(tub);

  // Left & Right Lower Rocker / Drive Pods (Image 2 & 4)
  for (const side of [1, -1] as const) {
    const pod = new THREE.Mesh(
      new THREE.BoxGeometry(0.088, 0.145, 0.42),
      materials.charcoalMatte,
    );
    pod.position.set(side * 0.218, 0.245, 0);
    chassis.add(pod);

    // Longitudinal machined trim rail flanking belly pan (Image 2)
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.014, 0.4),
      materials.silverMachined,
    );
    rail.position.set(side * 0.222, 0.168, 0);
    chassis.add(rail);

    // Side recessed battery/service access panel (Image 4)
    const hatch = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.072, 0.23),
      materials.slateSteel,
    );
    hatch.position.set(side * 0.264, 0.23, 0);
    chassis.add(hatch);

    // Upper side recessed intake cavity dark backing
    const recessBack = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.078, 0.35),
      materials.gunmetalDark,
    );
    recessBack.position.set(side * 0.215, 0.355, 0);
    chassis.add(recessBack);
  }

  // 3. Front & Rear Lower Bumper Crossmembers (Image 1, 5, 6)
  for (const axle of [1, -1] as const) {
    const bumper = new THREE.Mesh(
      new THREE.BoxGeometry(0.255, 0.064, 0.095),
      materials.charcoalMatte,
    );
    bumper.position.set(0, 0.195, axle * 0.405);
    chassis.add(bumper);

    const bumperTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.23, 0.016, 0.015),
      materials.gunmetalDark,
    );
    bumperTrim.position.set(0, 0.215, axle * 0.452);
    chassis.add(bumperTrim);

    // Bumper corner bolts
    for (const bx of [-0.105, 0.105]) {
      bolts.push({
        pos: new THREE.Vector3(bx, 0.195, axle * 0.454),
        normal: new THREE.Vector3(0, 0, axle),
      });
    }
  }

  // 4. Upper Top Silver Deck Plate (Image 3 Top View)
  const deckPts: [number, number][] = [
    [-0.175, -0.465],
    [0.175, -0.465],
    [0.245, -0.415],
    [0.245, -0.265],
    [0.33, -0.18],
    [0.33, 0.18],
    [0.245, 0.265],
    [0.245, 0.415],
    [0.175, 0.465],
    [-0.175, 0.465],
    [-0.245, 0.415],
    [-0.245, 0.265],
    [-0.33, 0.18],
    [-0.33, -0.18],
    [-0.245, -0.265],
    [-0.245, -0.415],
  ];
  const deckGeo = createBeveledPolygon(deckPts, 0.022, 0.005, 0.005, 2);
  deckGeo.rotateX(Math.PI / 2);
  const topDeck = new THREE.Mesh(deckGeo, materials.silverArmor);
  topDeck.position.y = ROBOT_DIMS.chassis.deckTopY - 0.011;
  chassis.add(topDeck);

  // Dark structural sub-deck rim beneath top silver deck
  const subDeckPts: [number, number][] = deckPts.map(([x, z]) => [x * 0.965, z * 0.965]);
  const subDeckGeo = createBeveledPolygon(subDeckPts, 0.036, 0.003, 0.003, 1);
  subDeckGeo.rotateX(Math.PI / 2);
  const subDeck = new THREE.Mesh(subDeckGeo, materials.charcoalMatte);
  subDeck.position.y = ROBOT_DIMS.chassis.deckTopY - 0.036;
  chassis.add(subDeck);

  // 5. Four Flush Corner Anodized Orange Chamfer Plates on Top Deck (Image 3)
  const cornerCoords: [number, number][] = [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ];
  for (const [sx, sz] of cornerCoords) {
    const cornerPts: [number, number][] = [
      [sx * 0.195, sz * 0.245],
      [sx * 0.295, sz * 0.188],
      [sx * 0.238, sz * 0.305],
      [sx * 0.172, sz * 0.355],
    ];
    if (sx * sz < 0) cornerPts.reverse();
    const cornerGeo = createBeveledPolygon(cornerPts, 0.006, 0.002, 0.002, 2);
    cornerGeo.rotateX(Math.PI / 2);
    const cornerPlate = new THREE.Mesh(cornerGeo, materials.orangeAnodized);
    cornerPlate.position.y = ROBOT_DIMS.chassis.deckTopY + 0.002;
    chassis.add(cornerPlate);

    // Dark recessed triangular gusset pocket next to corner plate
    const pocketPts: [number, number][] = [
      [sx * 0.145, sz * 0.275],
      [sx * 0.195, sz * 0.245],
      [sx * 0.172, sz * 0.345],
    ];
    if (sx * sz < 0) pocketPts.reverse();
    const pocketGeo = createBeveledPolygon(pocketPts, 0.005, 0.0015, 0.0015, 1);
    pocketGeo.rotateX(Math.PI / 2);
    const pocket = new THREE.Mesh(pocketGeo, materials.charcoalMatte);
    pocket.position.y = ROBOT_DIMS.chassis.deckTopY + 0.001;
    chassis.add(pocket);

    bolts.push({
      pos: new THREE.Vector3(sx * 0.225, ROBOT_DIMS.chassis.deckTopY + 0.007, sz * 0.265),
      normal: new THREE.Vector3(0, 1, 0),
    });
  }

  // 6. Side Armor Cheek Plates & Sculpted Orange Fender Trim (Image 1 & 4)
  for (const side of [1, -1] as const) {
    // Brushed silver trapezoidal side armor panel
    const sidePlatePts: [number, number][] = [
      [-0.195, 0.305],
      [0.195, 0.305],
      [0.245, 0.395],
      [-0.245, 0.395],
    ];
    const sidePlateGeo = createBeveledPolygon(sidePlatePts, 0.016, 0.004, 0.004, 2);
    sidePlateGeo.rotateY(side * (Math.PI / 2));
    const sidePlate = new THREE.Mesh(sidePlateGeo, materials.silverArmor);
    sidePlate.position.set(side * 0.266, 0, 0);
    chassis.add(sidePlate);

    // Side panel fasteners
    for (const [sz, sy] of [
      [-0.20, 0.38],
      [0.20, 0.38],
      [-0.16, 0.32],
      [0.16, 0.32],
      [0, 0.38],
    ]) {
      bolts.push({
        pos: new THREE.Vector3(side * 0.277, sy, sz),
        normal: new THREE.Vector3(side, 0, 0),
      });
    }

    // Front & Rear Orange Boomerang Fender Arches tucked neatly under silver deck flare (Image 1 & 4)
    for (const axle of [1, -1] as const) {
      const fenderPts: [number, number][] = [
        [axle * 0.175, 0.295],
        [axle * 0.222, 0.295],
        [axle * 0.295, 0.365],
        [axle * 0.415, 0.385],
        [axle * 0.425, 0.404],
        [axle * 0.275, 0.402],
      ];
      if (axle < 0) fenderPts.reverse();
      const fenderGeo = createBeveledPolygon(fenderPts, 0.03, 0.0025, 0.0025, 2);
      fenderGeo.rotateY(Math.PI / 2);
      const fender = new THREE.Mesh(fenderGeo, materials.orangeAnodized);
      fender.position.set(side * 0.262, 0, 0);
      chassis.add(fender);

      // Flared silver fender winglet brow above wheel arch (Image 1, 5, 6)
      const wingletGeo = new THREE.BoxGeometry(0.088, 0.016, 0.165);
      const winglet = new THREE.Mesh(wingletGeo, materials.silverArmor);
      winglet.position.set(side * 0.28, 0.412, axle * 0.34);
      winglet.rotation.z = side * -0.12;
      winglet.rotation.y = side * axle * -0.18;
      chassis.add(winglet);
    }

    // Lower orange horizontal sill rib connecting front/rear fenders (Image 1 & 4)
    const sillRib = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.018, 0.35),
      materials.orangeAnodized,
    );
    sillRib.position.set(side * 0.264, 0.294, 0);
    chassis.add(sillRib);
  }

  // 7. Sloped Front & Rear Nose Fascias (Image 1, 5, 6)
  for (const axle of [1, -1] as const) {
    // Upper sloped brushed silver fascia
    const upperFascia = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.068, 0.022),
      materials.silverArmor,
    );
    upperFascia.position.set(0, 0.385, axle * 0.462);
    upperFascia.rotation.x = axle * 0.36;
    chassis.add(upperFascia);

    // Lower trapezoidal brushed silver surround + dark inner grille (Image 5 & 6)
    const trapPts: [number, number][] = [
      [-0.125, -0.055],
      [0.125, -0.055],
      [0.175, 0.048],
      [-0.175, 0.048],
    ];
    const trapGeo = createBeveledPolygon(trapPts, 0.018, 0.004, 0.004, 2);
    const lowerSilverMask = new THREE.Mesh(trapGeo, materials.silverArmor);
    lowerSilverMask.position.set(0, 0.302, axle * 0.435);
    lowerSilverMask.rotation.x = axle * -0.22;
    chassis.add(lowerSilverMask);

    const innerGrillePts: [number, number][] = [
      [-0.088, -0.042],
      [0.088, -0.042],
      [0.125, 0.032],
      [-0.125, 0.032],
    ];
    const innerGrilleGeo = createBeveledPolygon(innerGrillePts, 0.014, 0.002, 0.002, 1);
    const innerGrille = new THREE.Mesh(innerGrilleGeo, materials.charcoalMatte);
    innerGrille.position.set(0, 0.302, axle * 0.443);
    innerGrille.rotation.x = axle * -0.22;
    chassis.add(innerGrille);

    // Fascia corner bolts
    for (const bx of [-0.145, 0.145]) {
      bolts.push({
        pos: new THREE.Vector3(bx, 0.392, axle * 0.474),
        normal: new THREE.Vector3(0, 0.25, axle),
      });
      bolts.push({
        pos: new THREE.Vector3(bx * 0.9, 0.335, axle * 0.446),
        normal: new THREE.Vector3(0, -0.15, axle),
      });
    }
  }

  // Rear Center Optical Camera / Sensor Port (distinctly seen in Image 5!)
  const rearCamGroup = new THREE.Group();
  rearCamGroup.position.set(0, 0.386, -0.474);
  rearCamGroup.rotation.x = -0.36;

  const camHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.115, 0.056, 0.02),
    materials.silverMachined,
  );
  rearCamGroup.add(camHousing);

  const camBezel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.023, 0.026, 0.016, 24),
    materials.slateSteel,
  );
  camBezel.rotation.x = Math.PI / 2;
  camBezel.position.z = -0.01;
  rearCamGroup.add(camBezel);

  const camInnerRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.018, 24),
    materials.gunmetalDark,
  );
  camInnerRing.rotation.x = Math.PI / 2;
  camInnerRing.position.z = -0.011;
  rearCamGroup.add(camInnerRing);

  const camGlass = new THREE.Mesh(
    new THREE.SphereGeometry(0.013, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
    materials.cameraLens,
  );
  camGlass.rotation.x = -Math.PI / 2;
  camGlass.position.z = -0.016;
  rearCamGroup.add(camGlass);
  chassis.add(rearCamGroup);

  // 8. Upper Deck Equipment Mounting Risers & Rear Edge Latch Cap (Image 1, 3, 4, 6)
  // Front Deck Dark Electronics Riser (supports LiDAR on -X side)
  const frontRiser = new THREE.Mesh(
    new THREE.BoxGeometry(0.31, 0.026, 0.22),
    materials.charcoalMatte,
  );
  frontRiser.position.set(-0.075, ROBOT_DIMS.chassis.deckTopY + 0.013, 0.235);
  chassis.add(frontRiser);

  const frontRiserTrim = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.008, 0.23),
    materials.gunmetalDark,
  );
  frontRiserTrim.position.set(-0.075, ROBOT_DIMS.chassis.deckTopY + 0.004, 0.235);
  chassis.add(frontRiserTrim);

  // Rear Deck Dark Battery / Compute Base Tray (Image 3)
  const rearTray = new THREE.Mesh(
    new THREE.BoxGeometry(0.41, 0.024, 0.18),
    materials.charcoalMatte,
  );
  rearTray.position.set(0.01, ROBOT_DIMS.chassis.deckTopY + 0.012, -0.285);
  chassis.add(rearTray);

  // Center-Rear Circular Latch/Charge Cap (Image 3 left edge)
  const rearLatch = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.026, 0.012, 20),
    materials.slateSteel,
  );
  rearLatch.position.set(0, ROBOT_DIMS.chassis.deckTopY + 0.006, -0.432);
  chassis.add(rearLatch);

  // Top Deck Fasteners
  const topBolts: [number, number][] = [
    [-0.14, 0.41],
    [0.14, 0.41],
    [-0.14, -0.41],
    [0.14, -0.41],
    [-0.29, 0.09],
    [0.29, 0.09],
    [-0.29, -0.09],
    [0.29, -0.09],
    [-0.21, 0.32],
    [0.06, 0.32],
  ];
  for (const [bx, bz] of topBolts) {
    bolts.push({
      pos: new THREE.Vector3(bx, ROBOT_DIMS.chassis.deckTopY + 0.005, bz),
      normal: new THREE.Vector3(0, 1, 0),
    });
  }

  // 9. Front White LED Headlight Assemblies & Spotlights (+Z Nose Corners)
  const headlightSpots: THREE.SpotLight[] = [];
  const headlightBeams: THREE.Mesh[] = [];

  for (const s of [-1, 1] as const) {
    const hlGroup = new THREE.Group();
    hlGroup.position.set(s * 0.118, 0.386, 0.47);
    hlGroup.rotation.x = 0.2;

    const bezel = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.028, 0.022),
      materials.gunmetalDark,
    );
    hlGroup.add(bezel);

    const reflector = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.02, 0.014),
      materials.chromePolished,
    );
    reflector.position.z = 0.005;
    hlGroup.add(reflector);

    const lens = new THREE.Mesh(
      new THREE.BoxGeometry(0.044, 0.016, 0.008),
      materials.headlightLens,
    );
    lens.position.z = 0.011;
    hlGroup.add(lens);

    // Subtle soft white volumetric light cone projecting onto warehouse floor
    const beamConeGeo = new THREE.ConeGeometry(0.42, 2.3, 24, 1, true);
    beamConeGeo.translate(0, -1.15, 0);
    beamConeGeo.rotateX(-Math.PI / 2);
    const beamCone = new THREE.Mesh(beamConeGeo, materials.headlightBeam);
    beamCone.position.z = 0.015;
    beamCone.castShadow = false;
    beamCone.receiveShadow = false;
    hlGroup.add(beamCone);
    headlightBeams.push(beamCone);

    // Real white SpotLight illuminating the floor & warehouse racks ahead
    const spot = new THREE.SpotLight(0xffffff, 0, 11.5, 0.52, 0.78, 1.25);
    spot.position.set(0, 0, 0.02);
    spot.target.position.set(s * 0.06, -0.55, 3.2);
    hlGroup.add(spot);
    hlGroup.add(spot.target);
    headlightSpots.push(spot);

    chassis.add(hlGroup);
  }

  // Front Center Optical Camera Module (for live remote mini-screen CAM 1)
  const frontCamPod = new THREE.Group();
  frontCamPod.position.set(0, 0.452, 0.435);
  const frontCamBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.054, 0.032, 0.042),
    materials.gunmetalDark,
  );
  frontCamPod.add(frontCamBody);
  const frontCamRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.013, 0.014, 0.016, 20),
    materials.silverMachined,
  );
  frontCamRing.rotation.x = Math.PI / 2;
  frontCamRing.position.z = 0.021;
  frontCamPod.add(frontCamRing);
  const frontCamGlass = new THREE.Mesh(
    new THREE.SphereGeometry(0.01, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    materials.cameraLens,
  );
  frontCamGlass.rotation.x = Math.PI / 2;
  frontCamGlass.position.z = 0.024;
  frontCamPod.add(frontCamGlass);
  chassis.add(frontCamPod);

  // Side & 4 Diagonal Corner Perimeter Micro-Cameras (360-degree obstacle awareness)
  const perimeterPods: { x: number; y: number; z: number; yaw: number }[] = [
    { x: 0.252, y: 0.442, z: 0.388, yaw: Math.PI * 0.25 },   // Front-Left
    { x: 0.334, y: 0.436, z: 0.0, yaw: Math.PI * 0.5 },      // Left
    { x: 0.252, y: 0.442, z: -0.388, yaw: Math.PI * 0.75 },  // Rear-Left
    { x: -0.252, y: 0.442, z: -0.388, yaw: -Math.PI * 0.75 },// Rear-Right
    { x: -0.334, y: 0.436, z: 0.0, yaw: -Math.PI * 0.5 },    // Right
    { x: -0.252, y: 0.442, z: 0.388, yaw: -Math.PI * 0.25 }, // Front-Right
  ];
  for (const spec of perimeterPods) {
    const pod = new THREE.Group();
    pod.position.set(spec.x, spec.y, spec.z);
    pod.rotation.y = spec.yaw;

    const podBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.036, 0.022, 0.03),
      materials.gunmetalDark,
    );
    pod.add(podBox);

    const podBezel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.01, 0.012, 16),
      materials.silverMachined,
    );
    podBezel.rotation.x = Math.PI / 2;
    podBezel.position.z = 0.016;
    pod.add(podBezel);

    const podLens = new THREE.Mesh(
      new THREE.SphereGeometry(0.007, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      materials.cameraLens,
    );
    podLens.rotation.x = Math.PI / 2;
    podLens.position.z = 0.019;
    pod.add(podLens);

    chassis.add(pod);
  }

  chassis.add(createBoltInstances(bolts, materials.gunmetalDark, 0.0045, 0.004));

  const setHeadlightsOn = (on: boolean) => {
    materials.headlightLens.emissiveIntensity = on ? 3.2 : 0;
    materials.headlightLens.color.setHex(on ? 0xf8fbff : 0x3a404a);
    for (const spot of headlightSpots) {
      spot.intensity = on ? 22 : 0;
    }
    for (const beam of headlightBeams) {
      beam.visible = on;
    }
  };

  return { group: chassis, setHeadlightsOn };
}
