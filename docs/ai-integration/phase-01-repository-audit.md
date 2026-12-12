# Phase 1: Repository Audit and Existing Robot Architecture

Audit date: 2026-12-12

This document records the repository state and behavior found in source code. It is an audit only: no runtime code, robot behavior, dependencies, or project structure were changed for this phase.

## Executive summary

- The working application is a React and TypeScript frontend using Three.js directly. Its entry point is `frontend/src/main.tsx`; the robot simulation is owned by `frontend/src/components/RobotViewport.tsx`.
- The implemented robot, warehouse, controls, sensor visualization, simulated objects, and charging behavior are browser-side simulation code.
- The backend, contract examples, generated OpenAPI, architecture documents, scripts, CI workflow, backend tests, and root end-to-end tests are currently zero-byte placeholders. They do not constitute a working Python/FastAPI backend or API.
- The present application has no task interpretation, voice or language pipeline, object detector/tracker, autonomous task planner, task verifier, browser-to-backend transport, or Python computer-vision integration.
- The robot's low-level simulation must remain authoritative for pose, joint limits, collision checks, and rendered object state when future task planning is introduced.

## A. Repository inspection

### Repository and layout

At audit start, the repository root was `D:\aaa\auto\MobiRDT`, the branch was `main`, and the working tree was clean. The actual frontend layout is:

```text
frontend/
  index.html
  package.json
  package-lock.json
  tsconfig.json
  vite.config.ts
  public/assets/robot-simulation.png
  src/
    main.tsx
    App.tsx
    components/
      RobotViewport.tsx
      RemoteController.tsx
    robot/
      armCollision.ts
      armControl.ts
      batteryAndCharging.ts
      buildChassis.ts
      buildPayloadsAndArm.ts
      buildRobot.ts
      buildSuspensionAndWheels.ts
      geometryHelpers.ts
      kinematics.ts
      materials.ts
      corresponding unit tests
    warehouse/
      ballsAndHoles.ts
      boxesAndBin.ts
      buildWarehouse.ts
      facilityLayout.ts
      navigation.ts
      warehouseMaterials.ts
      corresponding unit tests
```

The other top-level areas (`backend`, `contracts`, `docs`, `scripts`, `storage`, `tests`, and `.github`) exist, but their source/configuration files were zero bytes at inspection time. In particular:

- `backend/src/mobimind/` contains 121 empty files, including `main.py`, API routes, service modules, and schemas. `backend/pyproject.toml` and `backend/.python-version` are empty.
- `contracts/` contains six empty files, including the robot-state example and generated OpenAPI file. There is no populated command, task, camera-frame, or robot-state contract.
- `docs/` contained 20 empty files before this audit, including the proposed phase and architecture documents.
- `scripts/` contains five empty files; `.github/workflows/ci.yml` is empty.
- `tests/` contains five empty end-to-end specifications. Backend unit/integration test files are also empty.
- `storage/` contains directories only; there are no files or model assets there.
- Root `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `.gitignore`, `.editorconfig`, and `.env.example` are empty. Run frontend commands from `frontend/`, not the repository root.

### Frontend toolchain

The frontend package is the operative package manifest and npm lockfile. Installed versions observed with `npm ls --depth=0`:

| Component | Installed version |
|---|---:|
| React / React DOM | 19.3.1 |
| TypeScript | 7.0.2 |
| Three.js | 0.187.0 |
| Vite | 8.4.2 |
| `@vitejs/plugin-react` | 6.3.1 |
| Tailwind CSS / Vite plugin | 4.3.5 |
| `tsx` | 4.23.15 |
| npm lockfile format | version 3 |

The application uses Three.js directly (`WebGLRenderer`, `PerspectiveCamera`, `OrthographicCamera`, `OrbitControls`); React Three Fiber and Drei are not present. There is no imported global state library or frontend API client in the source. `npm run lint` is a TypeScript check (`tsc --noEmit`), not an ESLint run. There is no `test` script; the seven frontend `node:test` files are run through the installed `tsx` executable.

The manifest also declares Express, dotenv, and some UI packages, but no backend server or API integration is implemented in the inspected frontend. Their presence in `package.json` is not evidence that a backend exists.

### Startup and build

`frontend/index.html` loads `/src/main.tsx`. `main.tsx` creates the React root, imports `App`, and imports the global CSS. `App` renders `RobotViewport`. The Vite configuration applies the React and Tailwind plugins. It has a custom asset-copy hook for `src/assets`, but that directory is not present in the current frontend tree.

The frontend scripts are `dev`, `build`, `preview`, `clean`, and `lint`. The `clean` script uses `rm -rf`, which is not portable to the default Windows command shell. No root build command is available because the root package manifest is empty.

## B. Existing robot architecture

### B1. Robot structure

`buildRobot()` creates the named `UGVManipulatorRobot` Three.js group and composes the chassis, four-wheel/suspension rig, and payload/arm rig as child groups. It returns explicit update methods for the arm, wheels, LiDAR visuals, headlights, and status beacon, plus camera references and disposal.

`ROBOT_DIMS` is the authoritative source for the defined dimensions. Examples include a wheel radius of 0.21 m, width 0.17 m, half-track and half-wheelbase of 0.375 m, a 0.75 m wheelbase, and the chassis/arm pivot coordinates. These are simulation dimensions, not measured hardware specifications. The suspension and spring components are modeled geometry; no suspension dynamics are simulated.

The chassis includes body panels, lighting, a battery/service-panel visual, and camera-pod visuals. The separately constructed camera objects are described in B6. The LiDAR unit, rear module/antennas/status beacon, arm, and gripper are built under `buildPayloadsAndArm()`.

### B2. Vehicle movement

`RobotPose` is `{x, z, heading, wheelSpin, steerAngle}`. The robot starts at the configured warehouse spawn. Forward/reverse input is `-1 | 0 | 1`; `stepVehicleMotionWithCollision()` uses a fixed maximum speed of 2.4 m/s and integrates the pose in the X-Z plane.

The turning calculation is a bicycle-model approximation:

```text
angular velocity = (signed speed / wheelbase) * tan(steer angle)
```

The code comments call this Ackermann-like, but both front wheel steer pivots receive the same angle; it is not per-wheel Ackermann steering geometry. Steering targets are bounded near +/-0.44 rad and damped toward the current angle. There is no acceleration, motor torque, wheel slip, or suspension response model. Wheel spin is derived from traveled distance and wheel radius.

The vehicle footprint is approximated by a 0.48 m-radius circle. The simulation resolves that circle against axis-aligned obstacle boxes and clamps it to warehouse wall bounds. Static warehouse obstacles, the collection bin, and charging station are supplied to the vehicle integrator. Movable boxes have a separate push/blocking interaction; they are not added to that vehicle-integrator obstacle list. Collision response is a simplified planar simulation, not mesh-accurate rigid-body physics.

### B3. Manipulator and gripper

The arm hierarchy in `buildPayloadsAndArm()` has five independently controlled rotary joints plus a separate scalar gripper opening:

| Control | Motion | Limits |
|---|---|---|
| J1 | Turret yaw about Y | `[-pi, pi]` rad |
| J2 | Shoulder pitch about X | `[-0.95, 1.42]` rad |
| J3 | Elbow pitch about X | `[-1.35, 1.35]` rad |
| J4 | Wrist pitch about X | `[-1.65, 1.65]` rad |
| J5 | Wrist roll about the local Z axis | `[-pi, pi]` rad |
| G | Two-finger opening ratio | `[0, 1]`; not a rotary arm joint |

`updateArm()` assigns the joint angles to the nested Three.js groups and moves the two gripper fingers from G. The renderer's transform hierarchy supplies the visible articulated pose. `computeGripperTipPlanarPos()` computes a planar Y-Z endpoint estimate for J2-J4; there is no general-purpose inverse-kinematics solver or task-space arm command interface. A “6-DOF” comment in the build file counts the gripper control with the arm; the independently rotating arm axes are J1-J5.

The configured home-frame pivot coordinates in `ROBOT_DIMS.arm` are turret `(0, 0.44, -0.065)`, shoulder `(0, 0.7, -0.12)`, elbow `(0, 1.15, 0.08)`, and wrist `(0, 1.0, 0.8)`. Fixed CAD/home offsets are composed into the upper arm, forearm, and wrist groups. The gripper has a fixed downward home tilt of `-0.44` rad in the dimensions object.

### B4. Collision handling

- Vehicle: circle-versus-AABB overlap resolution plus facility-boundary clamping in `navigation.ts`.
- Arm: `computeArmCheckpointsLocal()` samples spheres along the links, wrist, palm, pinch/tip, and fingers. `checkArmSelfAndFloorCollision()` tests those against the floor and fixed AABBs representing the chassis, LiDAR, rear electronics, and wheels. `resolveArmJointsWithCollision()` bisects between the previous and desired joint values for up to eight iterations.
- Boxes and balls: separate proximity-based grasp/release, gravity, pushing, table support, hole/bin capture, and warning logic in `boxesAndBin.ts` and `ballsAndHoles.ts`.

The arm collision check does not test the arm against warehouse racks/tables or run mesh-to-mesh collision tests. Object grasp is determined by distance thresholds and gripper opening, not contact forces or a physical grasp model. These are useful simulation constraints but not a general collision/safety service.

### B5. Warehouse, objects, and world representation

`buildWarehouse()` procedurally creates the environment. `WAREHOUSE_DIMS` defines an 18 m by 14 m facility and the robot spawn. Static layout data defines columns, racks, tables, pallets, and the storage enclosure. `buildWarehouseObstacles()` converts them to axis-aligned 2D boxes with IDs, bounds, height, and kind.

The simulation initializes six movable boxes (`mbox-1` through `mbox-6`) and ten colored balls. Four balls start in the open-top blue collection bin; the remaining six are randomly placed using the supplied random-number function (default `Math.random`). Four floor holes are defined for white, green, red, and yellow balls. A blue industrial collection bin is present, but there is no task object model or “blue container” semantic contract. Ball state can report `inHoleId` and `inCollectionBox`; no task-level success state is maintained.

Box state includes dimensions, pose, velocity, held flag, and tone. Ball state includes color, pose/velocity, held flag, hole ID, and collection-bin flag. These are serializable-shaped TypeScript records internally, but the project exposes no unified world snapshot API, versioned DTO, or network state feed. `contracts/examples/robot-state.json` is empty.

### B6. Cameras and frame access

`buildRobot()` constructs nine onboard `PerspectiveCamera` objects: `front`, `frontLeft`, `left`, `rearLeft`, `rear`, `rearRight`, `right`, `frontRight`, and `gripper`. The eight perimeter views are attached to the chassis group. The gripper camera is parented to the moving gripper camera anchor. The feed identifiers and order are defined in `armControl.ts`.

The perimeter cameras use chassis-local position and look-at target coordinates:

| Feed | Position | Look-at target | FOV |
|---|---|---|---:|
| front | `(0, 0.466, 0.466)` | `(0, 0.16, 1.55)` | 74 |
| frontLeft | `(0.265, 0.448, 0.402)` | `(0.95, 0.12, 1.35)` | 76 |
| left | `(0.35, 0.44, 0)` | `(1.6, 0.14, 0)` | 76 |
| rearLeft | `(0.265, 0.448, -0.402)` | `(0.95, 0.12, -1.35)` | 76 |
| rear | `(0, 0.39, -0.5)` | `(0, 0.14, -1.65)` | 72 |
| rearRight | `(-0.265, 0.448, -0.402)` | `(-0.95, 0.12, -1.35)` | 76 |
| right | `(-0.35, 0.44, 0)` | `(-1.6, 0.14, 0)` | 76 |
| frontRight | `(-0.265, 0.448, 0.402)` | `(-0.95, 0.12, 1.35)` | 76 |

These cameras use a `192/106` aspect, 0.03 near plane, and 28 far plane. The gripper camera has FOV 76, position `(0, 0.01, -0.004)` at the gripper camera anchor, and a 25 far plane. Separately, the security camera is mounted at warehouse `(8.55, 5.2, 6.45)` with base yaw 0.88 rad and pitch -0.34 rad; its camera is at `(0, 0, -0.14)` in its tilt group, uses FOV 64, near 0.15, and far 36. Pan/tilt are clamped to `[-1.15, 1.15]` and `[-0.55, 0.35]` rad. The main viewport camera is a 48-degree perspective OrbitControls camera; the overhead map camera is orthographic at Y=12 m and follows the robot X-Z position.

`buildWarehouse()` constructs a tenth selectable feed, `security`, as a warehouse-mounted PTZ camera. Its mount location/base orientation comes from `WAREHOUSE_DIMS.securityCam`; pan and tilt update the parent groups. The UI also uses a main perspective OrbitControls camera and a separate overhead orthographic camera for the map, neither of which is part of the ten-feed selector.

`RobotViewport` renders the selected camera into the WebGL renderer and copies the rendered region with `CanvasRenderingContext2D.drawImage()` into the local monitor canvas. The overhead view is similarly rendered and overlaid with map/LiDAR graphics. This is a real simulated Three.js camera render, not a physical camera feed. There is no `toBlob`, `toDataURL`, image encoding, `fetch`, WebSocket, or frame-upload path in the frontend. A future vision service would need an explicit frame capture/encoding and transport interface; one is not present now.

### B7. Virtual sensors

The only simulated range sensor is the robot LiDAR. `castLidarRay()` computes 2D ray/AABB intersections against warehouse boundaries and supplied obstacles and returns an X-Z hit point or null. It does not model vertical beam geometry, material returns, noise, or a sensor device.

`RobotViewport` uses a maximum range of 11 m, draws a 72-ray live sweep, and adds six rotating rays on scan updates at approximately 0.04 s intervals. Hit points are accumulated in a bounded `slamPoints` array and drawn in the overhead overlay. The overlay is based on the simulation's known obstacles and robot pose; there is no SLAM pose estimation, map construction from unknown data, or localization service. The spinning rotor/fan is also a visual effect. No other virtual sensor data publisher or sensor API exists.

### B8. Battery and charging

Battery/control state is in `RobotMotionState` and is advanced in the simulation tick by `stepBatteryAndCharging()`. Initial charge is 100%. The code models standard and eco modes with nominal full-charge durations of 11,520 s (3 h 12 min) and 14,400 s (4 h); discharge rate is a weighted formula based on drive, arm movement, headlights, and LiDAR use. These are simulation settings, not physical battery telemetry.

The charging station is modeled at pedestal `(-0.05, 6.58)`, dock `(-0.05, 5.72)`, and approach `(-0.05, 4.55)` in warehouse X-Z coordinates. Charging begins when the robot is within a 0.72 m radius of the dock point and fills at 100 percentage points per 60 seconds. The check is distance-only; there is no docking alignment/contact verifier.

The UI's “Auto return to charging station” button triggers a grid-based, eight-neighbor A* route with 0.4 m cells, then a waypoint controller drives the robot. Low battery does not automatically start that route or pause/resume a task. At depletion, the tick zeros vehicle drive and the held-joint handler rejects new joint input; the auto-drive branch also requires a non-depleted battery, so there is no recovery route from zero charge. The arm interpolation step itself has no depleted-battery guard, so an already-set joint target may still be smoothed toward completion; this is not a complete emergency-stop policy. The UI has manual +/-25% battery test controls, an eco/standard toggle, and a reset that restores the pose, joints, and battery to their home values. There is no task queue to resume after charging.

### B9. Manual controls

The `RemoteController` supplies forward/reverse, left/right steering, stop/center, joint selection and held joint controls, headlights, room lights, LiDAR, camera selection, security-camera pan/tilt, battery controls, auto-charge, and reset.

`RobotViewport` wires these callbacks into `RobotMotionState`, `holdRef`, and the simulation tick. Keyboard drive is W/A/S/D and arrow keys; Space stops and cancels auto-charge; H toggles the remote panel. `OrbitControls` controls the main viewing camera. Manual drive/steer input cancels auto-charge. These direct controls are the existing command path and must remain functional when a future external planner is added.

## C. Runtime and state ownership

1. `index.html` loads `main.tsx`; React renders `App`, which renders `RobotViewport`.
2. `RobotViewport`'s effect creates the `WebGLRenderer`, scene, main perspective camera, lighting, `OrbitControls`, warehouse, static collision map, robot, and overhead orthographic camera.
3. The effect initializes mutable simulation variables: `robotPose`, `currentJoints`, boxes, balls, wheel/steering state, LiDAR state, trail, and charge route.
4. React `useState` owns UI-facing `RobotMotionState`; `stateRef` mirrors it for synchronous callbacks/tick access. There is no global store.
5. Browser input and remote-controller callbacks update that state or held-action refs and wake the simulation.
6. `tick()` computes bounded time steps, updates joints and their collision guard, steps vehicle motion/collision, updates wheel transforms, resolves box/ball interaction, updates battery/charging, generates LiDAR data, updates lights/security camera, synchronizes UI state, and renders the selected monitors and main view.
7. The loop schedules another animation frame while there is active motion, input, a held action, or LiDAR activity; otherwise it stops and can be woken by controls.
8. Cleanup removes listeners, disposes controls/geometry/materials/renderer, and detaches the canvas.

The browser simulation owns both the rendered Three.js scene and its simulated mechanism state. `RobotPose` and the object arrays are local simulation data; `RobotMotionState` is UI/control state; Three.js objects receive the computed transforms. There is no external authority or backend synchronization.

For future integration, keep these boundaries: the browser remains authoritative for rendered pose, mechanism limits, simulation collisions, and object state. A backend must exchange explicit serializable state and validated commands; it must not receive or assume access to Three.js objects or browser memory. A future task system also needs explicit task progress, pause/resume, verification, and failure/recovery state, none of which currently exists.

## D. Feature implementation matrix

| Subsystem | Actual source and symbols | Status | Code evidence | Future AI integration |
|---|---|---|---|---|
| Chassis | [`buildChassis.ts`](../../frontend/src/robot/buildChassis.ts), `buildChassis`; [`buildRobot.ts`](../../frontend/src/robot/buildRobot.ts), `buildRobot` | Implemented as geometry | Composed into `UGVManipulatorRobot`; no hardware driver | Preserve browser-owned chassis transform and publish pose DTO |
| Wheels/suspension | [`kinematics.ts`](../../frontend/src/robot/kinematics.ts), `getWheelSpecs`; [`buildSuspensionAndWheels.ts`](../../frontend/src/robot/buildSuspensionAndWheels.ts), `updateWheels` | Visual/simulation | Four wheel groups; front steer pivots and animated wheel spin; suspension geometry is static | Planner sends bounded drive/steer targets, not mesh access |
| Steering | [`armControl.ts`](../../frontend/src/robot/armControl.ts), `stepSteerTarget`; [`navigation.ts`](../../frontend/src/warehouse/navigation.ts), `stepVehicleMotionWithCollision` | Implemented approximation | Same steer angle for both front wheels; bicycle yaw integration | Keep model and limits in frontend; backend plans in the same coordinate convention |
| Vehicle movement | [`navigation.ts`](../../frontend/src/warehouse/navigation.ts), `RobotPose`, `ROBOT_MAX_SPEED`, `stepVehicleMotionWithCollision` | Implemented simulation | Fixed signed speed, planar pose integration, wheel spin, obstacle resolution; no acceleration model | Validate command duration/rate and leave final motion/collision authority local |
| Collision | [`navigation.ts`](../../frontend/src/warehouse/navigation.ts), `resolveCircleObstacles`; [`armCollision.ts`](../../frontend/src/robot/armCollision.ts), `resolveArmJointsWithCollision` | Partial simulation constraint | Circle/AABB vehicle checks and sampled arm spheres; not full mesh/environment physics | Reuse/enforce local checks for every future command |
| Arm joints | [`armControl.ts`](../../frontend/src/robot/armControl.ts), `JointId`, `JOINT_LIMITS`; [`buildPayloadsAndArm.ts`](../../frontend/src/robot/buildPayloadsAndArm.ts), `updateArm` | Implemented articulation | Five rotary axes J1-J5; hierarchical transforms and configured limits | Expose joint-state DTOs; retain local clamping and collision checks |
| Kinematics | [`kinematics.ts`](../../frontend/src/robot/kinematics.ts), `computeGripperTipPlanarPos`; [`armCollision.ts`](../../frontend/src/robot/armCollision.ts), `computeArmCheckpointsLocal` | Partial | Rendered group transforms plus planar endpoint/checkpoint calculations; no IK solver | A separate planning service would need calibrated frames and limits |
| Gripper | [`buildPayloadsAndArm.ts`](../../frontend/src/robot/buildPayloadsAndArm.ts), `buildGripper`, `setOpenRatio` | Implemented simulation | Two fingers driven by G opening ratio; no force/contact model | Command open/close target; frontend determines actual simulated grasp |
| Object interaction | [`ballsAndHoles.ts`](../../frontend/src/warehouse/ballsAndHoles.ts), `stepBallsInteraction`; [`boxesAndBin.ts`](../../frontend/src/warehouse/boxesAndBin.ts), `stepBoxesInteraction` | Implemented heuristic simulation | Distance-based pickup/release, gravity, push, hole/bin capture; mismatch warning | Need stable object IDs, timestamps, grasp and placement verification results |
| Factory/world | [`facilityLayout.ts`](../../frontend/src/warehouse/facilityLayout.ts), `WAREHOUSE_DIMS`, `buildWarehouseObstacles`; [`buildWarehouse.ts`](../../frontend/src/warehouse/buildWarehouse.ts), `buildWarehouse` | Implemented procedural scene | Static layout plus dynamic boxes/balls; no unified serialized world snapshot | Add versioned world-state contract before external planning |
| Cameras | [`buildRobot.ts`](../../frontend/src/robot/buildRobot.ts), `cameras`; [`buildWarehouse.ts`](../../frontend/src/warehouse/buildWarehouse.ts), `securityCam`; [`RobotViewport.tsx`](../../frontend/src/components/RobotViewport.tsx), `renderAllViewports` | Implemented virtual views | Nine onboard plus security feed; local canvas rendering only | Add explicit frame encoding/transport and camera metadata |
| LiDAR | [`navigation.ts`](../../frontend/src/warehouse/navigation.ts), `castLidarRay`; [`RobotViewport.tsx`](../../frontend/src/components/RobotViewport.tsx), `computeLiveLidarSweep` | Partial virtual sensor | Planar ray/AABB hits and overlay; no actual SLAM/localization | Publish timestamped ranges/points with frame and units |
| Battery/charging | [`batteryAndCharging.ts`](../../frontend/src/robot/batteryAndCharging.ts), `stepBatteryAndCharging`, `planPathToChargingDock`; [`RobotViewport.tsx`](../../frontend/src/components/RobotViewport.tsx), `handleToggleAutoCharge` | Partial simulation | Battery drain, proximity charge, user-triggered route; no low-battery task pause/resume or docking verifier | Add explicit energy/task state and verified docking/resume transitions |
| Manual controls | [`RemoteController.tsx`](../../frontend/src/components/RemoteController.tsx); [`RobotViewport.tsx`](../../frontend/src/components/RobotViewport.tsx), `handleWheelDrive`, `handleStartHold`, `onKeyDown` | Implemented | Buttons, keyboard, camera/PTZ, arm, and safety stop update local simulation | Preserve manual override and stop priority over remote autonomy |
| API/backend/task/AI | `backend/src/mobimind/`, `contracts/`, and root `tests/` | Not implemented | Files are empty; no populated FastAPI app, route, schema, transport, task state, STT, LLM, detector, tracker, or verifier | Implement only in later phases against evidence-based frontend DTOs |

## Validation and audit limits

Commands run from `frontend/`:

- `npm ls --depth=0` - recorded installed package versions.
- `npm run build` - passed. Vite emitted a `__dirname` config-loader warning and a large JavaScript chunk warning (934.58 kB minified).
- `npm run lint` - passed; this runs `tsc --noEmit`.
- `.\node_modules\.bin\tsx.cmd --test` with the seven files under `src/robot/` and `src/warehouse/` - 23 tests passed, zero failed.

No Python/backend tests were run because the backend files and Python project configuration are empty. The audit makes no claim that any of the future AI, voice, perception, task-orchestration, or hardware features are implemented.