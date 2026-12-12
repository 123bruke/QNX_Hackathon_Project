import * as THREE from 'three';

/**
 * Creates a beveled ExtrudeGeometry from a 2D polygon and centers its Z extrusion.
 */
export function createBeveledPolygon(
  points: [number, number][],
  depth: number,
  bevelSize = 0.004,
  bevelThickness = 0.004,
  bevelSegments = 2,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevelSize > 0 && bevelThickness > 0,
    bevelSize,
    bevelThickness,
    bevelSegments,
    curveSegments: 12,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a stadium (rounded pill) profile beveled ExtrudeGeometry, centered on XY and Z.
 */
export function createStadiumCover(
  length: number,
  radius: number,
  depth: number,
  bevel = 0.004,
): THREE.ExtrudeGeometry {
  const halfLen = length / 2;
  const shape = new THREE.Shape();
  shape.absarc(-halfLen, 0, radius, Math.PI * 0.5, Math.PI * 1.5, false);
  shape.absarc(halfLen, 0, radius, -Math.PI * 0.5, Math.PI * 0.5, false);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 3,
    curveSegments: 20,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a true 3D helical spring geometry along Y from 0 to height.
 */
export function createHelixSpringGeometry(
  coilRadius: number,
  wireRadius: number,
  height: number,
  turns: number,
  tubularSegments = 96,
): THREE.TubeGeometry {
  const pts: THREE.Vector3[] = [];
  const sampleCount = Math.max(40, turns * 14);
  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount;
    const angle = t * turns * Math.PI * 2;
    pts.push(
      new THREE.Vector3(
        Math.cos(angle) * coilRadius,
        t * height,
        Math.sin(angle) * coilRadius,
      ),
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, tubularSegments, wireRadius, 8, false);
}

/**
 * Adds an InstancedMesh of hex socket bolts given local positions + outward normals.
 */
export function createBoltInstances(
  transforms: { pos: THREE.Vector3; normal: THREE.Vector3 }[],
  material: THREE.Material,
  radius = 0.0045,
  height = 0.0035,
): THREE.InstancedMesh {
  const boltGeo = new THREE.CylinderGeometry(radius, radius, height, 6);
  const inst = new THREE.InstancedMesh(boltGeo, material, transforms.length);
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  const mat = new THREE.Matrix4();
  const scale = new THREE.Vector3(1, 1, 1);

  for (let i = 0; i < transforms.length; i++) {
    const { pos, normal } = transforms[i];
    const dir = normal.clone().normalize();
    quat.setFromUnitVectors(up, dir);
    mat.compose(pos, quat, scale);
    inst.setMatrixAt(i, mat);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}
