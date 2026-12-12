export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface WheelSpec {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  sideSign: 1 | -1; // +1 = left (+X), -1 = right (-X)
  axleSign: 1 | -1; // +1 = front (+Z), -1 = rear (-Z)
  position: Vec3Tuple;
}

export const ROBOT_DIMS = {
  wheel: {
    radius: 0.21,
    width: 0.17,
    rimRadius: 0.114,
    trackHalfWidth: 0.375,
    wheelbaseHalf: 0.375,
    centerY: 0.21,
  },
  chassis: {
    bellyBottomY: 0.155,
    tubTopY: 0.355,
    deckTopY: 0.44,
    halfWidthInner: 0.17,
    halfWidthBody: 0.275,
    halfWidthFender: 0.345,
    halfLengthBody: 0.46,
  },
  lidar: {
    center: { x: -0.158, y: 0.465, z: 0.235 } as Vec3Tuple,
    radius: 0.072,
    height: 0.112,
  },
  rearModule: {
    boxCenter: { x: 0.165, y: 0.462, z: -0.275 } as Vec3Tuple,
    antennaTall: { x: 0.132, y: 0.462, z: -0.322, height: 0.255 } ,
    antennaShort: { x: 0.212, y: 0.462, z: -0.262, height: 0.185 },
  },
  arm: {
    turretCenter: { x: 0, y: 0.44, z: -0.065 } as Vec3Tuple,
    shoulderPivot: { x: 0, y: 0.7, z: -0.12 } as Vec3Tuple,
    elbowPivot: { x: 0, y: 1.15, z: 0.08 } as Vec3Tuple,
    wristPivot: { x: 0, y: 1.0, z: 0.8 } as Vec3Tuple,
    gripperAngleRad: -0.44, // tilted downward ~25 deg relative to horizontal
    gripperTipOffset: 0.175,
  },
} as const;

export function getWheelSpecs(): WheelSpec[] {
  const { trackHalfWidth, wheelbaseHalf, centerY } = ROBOT_DIMS.wheel;
  return [
    {
      id: 'FL',
      sideSign: 1,
      axleSign: 1,
      position: { x: trackHalfWidth, y: centerY, z: wheelbaseHalf },
    },
    {
      id: 'FR',
      sideSign: -1,
      axleSign: 1,
      position: { x: -trackHalfWidth, y: centerY, z: wheelbaseHalf },
    },
    {
      id: 'RL',
      sideSign: 1,
      axleSign: -1,
      position: { x: trackHalfWidth, y: centerY, z: -wheelbaseHalf },
    },
    {
      id: 'RR',
      sideSign: -1,
      axleSign: -1,
      position: { x: -trackHalfWidth, y: centerY, z: -wheelbaseHalf },
    },
  ];
}

export function distance3D(a: Vec3Tuple, b: Vec3Tuple): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function computePitchAngle(from: Vec3Tuple, to: Vec3Tuple): number {
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  return Math.atan2(dy, dz);
}

export function computeGripperTipPlanarPos(
  j2: number,
  j3: number,
  j4: number,
): { y: number; z: number } {
  const { shoulderPivot, elbowPivot, wristPivot, gripperAngleRad, gripperTipOffset } =
    ROBOT_DIMS.arm;
  const upperDz = elbowPivot.z - shoulderPivot.z;
  const upperDy = elbowPivot.y - shoulderPivot.y;
  const upperLen = Math.hypot(upperDz, upperDy);
  const upperPitchFromUp = Math.atan2(upperDz, upperDy) + j2;

  const elbowY = shoulderPivot.y + upperLen * Math.cos(upperPitchFromUp);
  const elbowZ = shoulderPivot.z + upperLen * Math.sin(upperPitchFromUp);

  const foreDz = wristPivot.z - elbowPivot.z;
  const foreDy = wristPivot.y - elbowPivot.y;
  const foreLen = Math.hypot(foreDz, foreDy);
  const forearmBelowHoriz = Math.atan2(-foreDy, foreDz) + j2 + j3;

  const wristY = elbowY - foreLen * Math.sin(forearmBelowHoriz);
  const wristZ = elbowZ + foreLen * Math.cos(forearmBelowHoriz);

  const gripperBelowHoriz = -gripperAngleRad + j2 + j3 + j4;
  return {
    y: wristY - gripperTipOffset * Math.sin(gripperBelowHoriz),
    z: wristZ + gripperTipOffset * Math.cos(gripperBelowHoriz),
  };
}
