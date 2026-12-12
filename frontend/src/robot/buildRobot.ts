import * as THREE from 'three';
import { ArmJointAngles, OnboardCameraFeedId } from './armControl';
import { buildChassis } from './buildChassis';
import { buildPayloadsAndArm } from './buildPayloadsAndArm';
import { buildSuspensionAndWheels } from './buildSuspensionAndWheels';
import { createRobotMaterials, RobotMaterials } from './materials';

export interface BuiltRobot {
  group: THREE.Group;
  materials: RobotMaterials;
  cameras: Record<OnboardCameraFeedId, THREE.PerspectiveCamera>;
  gripperPinchAnchor: THREE.Object3D;
  gripperTipAnchor: THREE.Object3D;
  updateArm: (joints: ArmJointAngles) => void;
  updateWheels: (spinAngle: number, steerAngle: number) => void;
  updateLidar: (angle: number, active: boolean) => void;
  setHeadlightsOn: (on: boolean) => void;
  setStatusBeacon: (status: 'ok' | 'alert') => void;
  dispose: () => void;
}

export function buildRobot(
  maxAnisotropy: number,
  isSoftwareGl: boolean,
): BuiltRobot {
  const materials = createRobotMaterials(maxAnisotropy, isSoftwareGl);
  const group = new THREE.Group();
  group.name = 'UGVManipulatorRobot';

  const chassisRig = buildChassis(materials);
  const wheelsRig = buildSuspensionAndWheels(materials);
  const armRig = buildPayloadsAndArm(materials);

  group.add(chassisRig.group);
  group.add(wheelsRig.group);
  group.add(armRig.group);

  // Enable shadow casting & receiving across robot meshes (excluding additive light/laser effects)
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      const mat = child.material;
      const isAdditive =
        mat === materials.headlightBeam ||
        mat === materials.lidarLaserFan ||
        mat === materials.lidarGlass;
      child.castShadow = !isAdditive;
      child.receiveShadow = !isAdditive;
    }
  });

  const makePerimeterCam = (
    px: number,
    py: number,
    pz: number,
    tx: number,
    ty: number,
    tz: number,
    fov = 74,
  ) => {
    const cam = new THREE.PerspectiveCamera(fov, 192 / 106, 0.03, 28);
    cam.position.set(px, py, pz);
    cam.lookAt(tx, ty, tz);
    chassisRig.group.add(cam);
    return cam;
  };

  // 8 Cardinal & Diagonal Robot Perimeter Cameras
  const frontCam = makePerimeterCam(0, 0.466, 0.466, 0, 0.16, 1.55, 74);
  const frontLeftCam = makePerimeterCam(0.265, 0.448, 0.402, 0.95, 0.12, 1.35, 76);
  const leftCam = makePerimeterCam(0.35, 0.44, 0, 1.6, 0.14, 0, 76);
  const rearLeftCam = makePerimeterCam(0.265, 0.448, -0.402, 0.95, 0.12, -1.35, 76);
  const rearCam = makePerimeterCam(0, 0.39, -0.5, 0, 0.14, -1.65, 72);
  const rearRightCam = makePerimeterCam(-0.265, 0.448, -0.402, -0.95, 0.12, -1.35, 76);
  const rightCam = makePerimeterCam(-0.35, 0.44, 0, -1.6, 0.14, 0, 76);
  const frontRightCam = makePerimeterCam(-0.265, 0.448, 0.402, -0.95, 0.12, 1.35, 76);

  // 9. Gripper Eye-in-Hand Camera (moves with every arm joint and frames the 2 fingers + workspace)
  const gripperCam = new THREE.PerspectiveCamera(76, 192 / 106, 0.015, 25);
  gripperCam.position.set(0, 0.01, -0.004);
  gripperCam.lookAt(0, -0.01, 0.9);
  armRig.gripperCamAnchor.add(gripperCam);

  const dispose = () => {
    const geometries = new Set<THREE.BufferGeometry>();
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry) {
        geometries.add(child.geometry);
      }
    });
    geometries.forEach((g) => g.dispose());
    materials.dispose();
  };

  return {
    group,
    materials,
    cameras: {
      front: frontCam,
      frontLeft: frontLeftCam,
      left: leftCam,
      rearLeft: rearLeftCam,
      rear: rearCam,
      rearRight: rearRightCam,
      right: rightCam,
      frontRight: frontRightCam,
      gripper: gripperCam,
    },
    gripperPinchAnchor: armRig.gripperPinchAnchor,
    gripperTipAnchor: armRig.gripperTipAnchor,
    updateArm: armRig.updateArm,
    updateWheels: wheelsRig.updateWheels,
    updateLidar: armRig.updateLidar,
    setHeadlightsOn: chassisRig.setHeadlightsOn,
    setStatusBeacon: armRig.setStatusBeacon,
    dispose,
  };
}
