import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  DEFAULT_ROBOT_ID,
  clampRobotStateUpdateInterval,
  serializeRobotState,
} from '../contracts/robotState';
import type {
  CommandAcknowledgement,
  CommandExecutionResult,
  ControlMode,
  ControlStatus,
  RobotCommand,
} from '../contracts/robotCommand';
import type { RobotStateSyncStatus } from '../services/robotStateSync';
import { RobotStatePublisher } from '../services/robotStateSync';
import { RobotCommandGatewayClient } from '../services/robotCommandGateway';
import { resolveArmJointsWithCollision } from '../robot/armCollision';
import {
  CameraFeedId,
  HOME_JOINTS,
  JOINT_LIMITS,
  JointId,
  RobotMotionState,
  adjustJointValue,
  clampSecurityPan,
  clampSecurityTilt,
  createInitialMotionState,
  stepSteerTarget,
} from '../robot/armControl';
import {
  AutoDockWaypoint,
  BATTERY_FULL_RUNTIME_STD_SEC,
  CHARGING_STATION,
  adjustBatteryPercent,
  getChargingStationObstacle,
  getChargeRemainingSec,
  getDischargeRemainingSec,
  planPathToChargingDock,
  stepAutoChargeDrive,
  stepBatteryAndCharging,
} from '../robot/batteryAndCharging';
import { BuiltRobot, buildRobot } from '../robot/buildRobot';
import { ROBOT_DIMS } from '../robot/kinematics';
import {
  BALL_RADIUS,
  FLOOR_HOLES,
  HOLE_OUTER_RADIUS,
  HOLE_PIT_RADIUS,
  generateRandomFloorBalls,
  stepBallsInteraction,
} from '../warehouse/ballsAndHoles';
import {
  BALL_COLLECTION_BIN,
  BOX_DROP_ZONES,
  createInitialWarehouseBoxes,
  getCollectionBinObstacle,
  getDynamicBoxObstacles,
  stepBoxesInteraction,
} from '../warehouse/boxesAndBin';
import { buildWarehouse } from '../warehouse/buildWarehouse';
import { buildWarehouseObstacles } from '../warehouse/facilityLayout';
import {
  LidarHitPoint,
  TrailPoint,
  appendTrailPoint,
  castLidarRay,
  createInitialRobotPose,
  stepVehicleMotionWithCollision,
} from '../warehouse/navigation';
import { HoldAction, RemoteController } from './RemoteController';
import { TaskInput } from './TaskInput';
import { VoiceFeedback } from './VoiceFeedback';
import type { VoiceFeedbackMessage } from '../services/voiceFeedback';
import { RemoteControlPoller } from '../services/remoteControl';
import type { RemoteControlEvent } from '../services/remoteControl';
import {
  CameraFrameProvider,
  CameraFrameQueue,
  type CameraDebugStatus,
} from '../services/cameraFrameProvider';

const MAP_ORTHO_HALF_H = 1.85; // Tighter high-top framing for high-accuracy LiDAR & object visibility
const LIVE_LIDAR_RAYS = 72;
const LIDAR_MAX_RANGE = 11.0;
const MOBIMIND_API_BASE_URL =
  import.meta.env.VITE_MOBIMIND_API_URL?.trim() ||
  (import.meta.env.DEV ? '' : 'http://127.0.0.1:8000');
const MOBIMIND_ROBOT_ID =
  import.meta.env.VITE_MOBIMIND_ROBOT_ID?.trim() || DEFAULT_ROBOT_ID;
const CAMERA_CAPTURE_HZ = Math.max(
  1,
  Math.min(30, Number(import.meta.env.VITE_MOBIMIND_CAMERA_CAPTURE_HZ || 10)),
);

const _pinchWorld = new THREE.Vector3();

interface LiveSweepSample {
  x: number;
  z: number;
  dist: number;
  angle: number;
}

interface ModelPrediction {
  frameId: string;
  cameraId: string;
  objectClass: string;
  confidence: number;
  bbox: {
    xMin: number;
    yMin: number;
    xMax: number;
    yMax: number;
  };
  imageWidth: number;
  imageHeight: number;
}

interface TrackedObject {
  trackId: string;
  objectClass: string;
  confidence: number;
  bbox: { xMin: number; yMin: number; xMax: number; yMax: number };
  cameraId: string;
  imageWidth: number;
  imageHeight: number;
  lifecycle: 'OBSERVED' | 'TRACKED' | 'STALE' | 'LOST' | 'PICKED' | 'PLACED';
}

interface NavigationStatus {
  active: boolean;
  status: 'active' | 'inactive';
  target: { x: number; z: number } | null;
  route: { x: number; z: number }[];
  selectedTrajectory: { x: number; z: number; heading?: number }[];
  detectedObstacles: { x: number; z: number; radius: number }[];
  planningMs: number;
  replans: number;
  reason: string | null;
}

interface ManipulationStatus {
  active: boolean;
  stage: string;
  reason: string | null;
  heldObjectId: string | null;
  placementVerified: boolean;
  trajectory: { J1: number; J2: number; J3: number; J4: number; J5: number; G: number }[];
}

interface EnergyStatus {
  state: 'NORMAL' | 'CHARGE_REQUIRED' | 'PAUSING_TASK' | 'NAVIGATING_TO_STATION' |
    'APPROACHING_DOCK' | 'VERIFYING_DOCK' | 'CHARGING' | 'CHARGE_COMPLETE' |
    'UNDOCKING' | 'RESUMING_TASK' | 'CHARGE_FAULT';
  reason: string | null;
  lowBatteryPercent: number;
  criticalBatteryPercent: number;
  resumeChargePercent: number;
  telemetryStale: boolean;
  dockingVerified: boolean;
  lastValidBattery: {
    percent: number;
    charging: boolean;
  } | null;
}

export function RobotViewport() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const miniCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [motionState, setMotionState] = useState<RobotMotionState>(
    createInitialMotionState,
  );
  const [backendSyncStatus, setBackendSyncStatus] =
    useState<RobotStateSyncStatus>({ status: 'connecting' });
  const [controlMode, setControlMode] = useState<ControlMode>('MANUAL');
  const [phoneRemoteConnected, setPhoneRemoteConnected] = useState(false);
  const [phoneRemoteError, setPhoneRemoteError] = useState<string | null>(null);
  const [robotFeedbackMessage, setRobotFeedbackMessage] =
    useState<VoiceFeedbackMessage | null>(null);
  const lowBatteryFeedbackRef = useRef(false);
  const chargingFeedbackRef = useRef(false);
  const [lastCommandStatus, setLastCommandStatus] = useState<string | null>(null);
  const [cameraDebugStatus, setCameraDebugStatus] =
    useState<CameraDebugStatus>({
      availableCameraIds: [],
      selectedCameraId: 'front',
      captureStatus: 'idle',
      frameFreshnessMs: null,
      width: null,
      height: null,
      queuedFrames: 0,
      transportError: null,
      frameSource: 'three-webgl-existing-camera',
      transportStatus: 'disconnected',
    });
  const stateRef = useRef<RobotMotionState>(motionState);
  const modelPredictionsRef = useRef<ModelPrediction[]>([]);
  const trackedObjectsRef = useRef<TrackedObject[]>([]);
  const detectionDisplayStatusRef = useRef<'waiting' | 'live' | 'error'>('waiting');
  const navigationStatusRef = useRef<NavigationStatus>({
    active: false,
    status: 'inactive',
    target: null,
    route: [],
    selectedTrajectory: [],
    detectedObstacles: [],
    planningMs: 0,
    replans: 0,
    reason: null,
  });
  const [manipulationStatus, setManipulationStatus] =
    useState<ManipulationStatus>({
      active: false,
      stage: 'IDLE',
      reason: null,
      heldObjectId: null,
      placementVerified: false,
      trajectory: [],
    });
  const [energyStatus, setEnergyStatus] =
    useState<EnergyStatus>({
      state: 'NORMAL',
      reason: null,
      lowBatteryPercent: 20,
      criticalBatteryPercent: 10,
      resumeChargePercent: 80,
      telemetryStale: false,
      dockingVerified: false,
      lastValidBattery: null,
    });
  const controlModeRef = useRef<ControlMode>('MANUAL');
  const pendingControlModeRef = useRef<ControlMode | null>(null);
  const backendStateFreshRef = useRef(false);
  const currentJointsRef = useRef({ ...HOME_JOINTS });
  const commandGatewayRef = useRef<RobotCommandGatewayClient | null>(null);
  const activeCommandRef = useRef<{
    commandId: string;
    timer: number | null;
    complete: (result: CommandExecutionResult) => void;
  } | null>(null);

  const updateMotionState = useCallback(
    (updater: (prev: RobotMotionState) => RobotMotionState) => {
      const next = updater(stateRef.current);
      stateRef.current = next;
      setMotionState(next);
    },
    [],
  );

  const holdRef = useRef<HoldAction | null>(null);
  const robotRef = useRef<BuiltRobot | null>(null);
  const wakeupRef = useRef<(() => void) | null>(null);
  const resetSignalRef = useRef(false);
  const externalAlertRef = useRef(0);
  const autoPlanTriggerRef = useRef(false);

  // Track WASD / Arrow keyboard drive inputs cleanly without stealing OrbitControls
  const keysRef = useRef<Set<string>>(new Set());

  const stopLocalMotion = useCallback(
    (mode: ControlMode, detail: string, cancelActiveCommand = true) => {
      const activeCommand = activeCommandRef.current;
      const currentMotion = stateRef.current;
      const armSettled = (['J1', 'J2', 'J3', 'J4', 'J5', 'G'] as const).every(
        (joint) =>
          Math.abs(currentMotion.joints[joint] - currentJointsRef.current[joint]) <=
          0.0008,
      );
      if (
        controlModeRef.current === mode &&
        activeCommand === null &&
        currentMotion.wheelDrive === 0 &&
        Math.abs(currentMotion.steerTarget) <= 0.0008 &&
        !currentMotion.autoChargeActive &&
        armSettled
      ) {
        return;
      }
      controlModeRef.current = mode;
      setControlMode((current) => (current === mode ? current : mode));
      keysRef.current.clear();
      holdRef.current = null;
      if (activeCommand) {
        if (activeCommand.timer !== null) {
          window.clearTimeout(activeCommand.timer);
        }
        activeCommandRef.current = null;
        if (cancelActiveCommand) {
          activeCommand.complete({ status: 'CANCELLED', detail });
        }
      }
      updateMotionState((prev) => ({
        ...prev,
        wheelDrive: 0,
        steerTarget: 0,
        autoChargeActive: false,
        joints: { ...currentJointsRef.current },
      }));
      wakeupRef.current?.();
    },
    [updateMotionState],
  );

  const requestManualTakeover = useCallback(() => {
    pendingControlModeRef.current = 'MANUAL';
    if (controlModeRef.current !== 'MANUAL') {
      stopLocalMotion('MANUAL', 'Manual controls took ownership');
    }
    const client = commandGatewayRef.current;
    if (client) {
      void client.requestManualTakeover().catch((error: unknown) => {
        setBackendSyncStatus({
          status: 'disconnected',
          detail: error instanceof Error ? error.message : 'Manual takeover failed',
        });
      });
    }
  }, [stopLocalMotion]);

  const handleEmergencyStop = useCallback(() => {
    pendingControlModeRef.current = 'STOPPED';
    stopLocalMotion('STOPPED', 'Emergency stop activated');
    const client = commandGatewayRef.current;
    if (client) {
      void client.submitStop().catch((error: unknown) => {
        setBackendSyncStatus({
          status: 'disconnected',
          detail: error instanceof Error ? error.message : 'Stop command was not delivered',
        });
      });
    }
  }, [stopLocalMotion]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1.5 : 2),
    );
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const daySkyColor = new THREE.Color(0xd5dce3);
    const nightSkyColor = new THREE.Color(0x04060b);
    scene.background = daySkyColor.clone();
    scene.fog = new THREE.FogExp2(0xd5dce3, 0.013);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.5;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.04, 65);
    let robotPose = createInitialRobotPose();
    camera.position.set(
      robotPose.x + 3.45,
      2.65,
      robotPose.z + 3.15,
    );

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(robotPose.x - 0.1, 0.85, robotPose.z - 0.75);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.zoomSpeed = 1.0;
    controls.rotateSpeed = 0.85;
    controls.panSpeed = 0.85;
    controls.minDistance = 0.35;
    controls.maxDistance = 12.5;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.update();

    // Balanced Architectural Lighting Rig (High-bay white interior + open bay sunlight)
    const hemiLight = new THREE.HemisphereLight(0xf6f9ff, 0x7b7a75, 0.76);
    scene.add(hemiLight);

    // Night-vision IR illumination active ONLY during camera monitor rendering when room lights are off
    const nightVisionLight = new THREE.HemisphereLight(0xa7f3d0, 0x334155, 0);
    scene.add(nightVisionLight);

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.04);
    keyLight.position.set(4.5, 9.5, 8.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = isSoftwareGl ? 1024 : 2048;
    keyLight.shadow.mapSize.height = isSoftwareGl ? 1024 : 2048;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 26;
    keyLight.shadow.camera.left = -10;
    keyLight.shadow.camera.right = 10;
    keyLight.shadow.camera.top = 10;
    keyLight.shadow.camera.bottom = -10;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xd9e8fa, 0.36);
    fillLight.position.set(-7.0, 5.5, -5.0);
    scene.add(fillLight);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    // Build Architectural Warehouse Facility & Collision Map
    const warehouse = buildWarehouse(maxAnisotropy, isSoftwareGl);
    scene.add(warehouse.group);
    const staticObstacles = buildWarehouseObstacles();
    const binObstacle = getCollectionBinObstacle();
    const stationObstacle = getChargingStationObstacle();
    const vehicleObstacles = [...staticObstacles, binObstacle, stationObstacle];

    // Build Articulated UGV Manipulator Robot
    const robot = buildRobot(maxAnisotropy, isSoftwareGl);
    robotRef.current = robot;
    robot.group.position.set(robotPose.x, 0, robotPose.z);
    robot.group.rotation.y = robotPose.heading;
    robot.setStatusBeacon('ok');
    scene.add(robot.group);

    const cameraFrameProvider = new CameraFrameProvider({
      robotId: MOBIMIND_ROBOT_ID,
      renderer,
      scene,
      getSelectedCamera: () => stateRef.current.activeCam,
      getCamera: (cameraId) =>
        cameraId === 'security'
          ? warehouse.securityCam
          : robot.cameras[cameraId],
      availableCameraIds: [
        'front',
        'frontLeft',
        'left',
        'rearLeft',
        'rear',
        'rearRight',
        'right',
        'frontRight',
        'gripper',
        'security',
      ],
      width: 640,
      height: 360,
      jpegQuality: 0.8,
      onStatus: (status) => setCameraDebugStatus(status),
    });
    let queuedFrames = 0;
    let transportStatus: CameraDebugStatus['transportStatus'] = 'disconnected';
    let transportError: string | null = null;
    const cameraFrameQueue = new CameraFrameQueue({
      apiBaseUrl: MOBIMIND_API_BASE_URL,
      robotId: MOBIMIND_ROBOT_ID,
      maxFrames: 3,
      onStatus: (status) => {
        queuedFrames = status.queuedFrames;
        transportStatus = status.transportStatus;
        transportError = status.transportError;
        setCameraDebugStatus((previous) => ({
          ...previous,
          queuedFrames,
          transportStatus,
          transportError,
        }));
      },
    });
    const cameraStatusInterval = window.setInterval(() => {
      cameraFrameProvider.reportStatus({
        queuedFrames,
        transportStatus,
        transportError,
      });
    }, 500);
    const detectionStatusInterval = window.setInterval(() => {
      const cameraId = stateRef.current.activeCam;
      void fetch(
        `${MOBIMIND_API_BASE_URL}/api/v1/robots/${encodeURIComponent(MOBIMIND_ROBOT_ID)}/detections?camera_id=${encodeURIComponent(cameraId)}`,
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((body: {
          latest?: Record<string, {
            detections?: ModelPrediction[];
          }>;
        } | null) => {
          if (stateRef.current.activeCam !== cameraId) return;
          if (!body?.latest) {
            modelPredictionsRef.current = [];
            detectionDisplayStatusRef.current = 'waiting';
            return;
          }
          const cameraResult = body.latest[cameraId];
          modelPredictionsRef.current = cameraResult?.detections ?? [];
          detectionDisplayStatusRef.current = cameraResult ? 'live' : 'waiting';
        })
        .catch(() => {
          if (stateRef.current.activeCam !== cameraId) return;
          modelPredictionsRef.current = [];
          detectionDisplayStatusRef.current = 'error';
        });
    }, 500);
    const trackingStatusInterval = window.setInterval(() => {
      const cameraId = stateRef.current.activeCam;
      void fetch(
        `${MOBIMIND_API_BASE_URL}/api/v1/robots/${encodeURIComponent(MOBIMIND_ROBOT_ID)}/tracks?camera_id=${encodeURIComponent(cameraId)}`,
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { tracks?: TrackedObject[] } | null) => {
          if (stateRef.current.activeCam !== cameraId) return;
          trackedObjectsRef.current =
            body?.tracks?.filter((track) => track.cameraId === cameraId) ?? [];
        })
        .catch(() => {
          if (stateRef.current.activeCam !== cameraId) return;
          trackedObjectsRef.current = [];
        });
    }, 500);
    const navigationStatusInterval = window.setInterval(() => {
      void fetch(
        `${MOBIMIND_API_BASE_URL}/api/v1/robots/${encodeURIComponent(MOBIMIND_ROBOT_ID)}/navigation/status`,
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((body: NavigationStatus | null) => {
          if (body) navigationStatusRef.current = body;
        })
        .catch(() => undefined);
    }, 500);
    const manipulationStatusInterval = window.setInterval(() => {
      void fetch(
        `${MOBIMIND_API_BASE_URL}/api/v1/robots/${encodeURIComponent(MOBIMIND_ROBOT_ID)}/manipulation/status`,
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((body: ManipulationStatus | null) => {
          if (body) setManipulationStatus(body);
        })
        .catch(() => undefined);
    }, 500);
    const energyStatusInterval = window.setInterval(() => {
      void fetch(
        `${MOBIMIND_API_BASE_URL}/api/v1/robots/${encodeURIComponent(MOBIMIND_ROBOT_ID)}/energy/status`,
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((body: EnergyStatus | null) => {
          if (!body) return;
          setEnergyStatus(body);
          if (body.state === 'CHARGE_REQUIRED' && !lowBatteryFeedbackRef.current) {
            lowBatteryFeedbackRef.current = true;
            setRobotFeedbackMessage({
              text: 'Low battery. Pausing autonomous work and navigating to the charging station.',
              language: 'en',
            });
          }
          if (body.state === 'CHARGING' && !chargingFeedbackRef.current) {
            chargingFeedbackRef.current = true;
            setRobotFeedbackMessage({
              text: 'Dock verified. Charging has started.',
              language: 'en',
            });
          }
          if (body.state === 'CHARGE_COMPLETE') {
            chargingFeedbackRef.current = false;
            setRobotFeedbackMessage({
              text: 'Charging complete. Undocking and checking task resumption.',
              language: 'en',
            });
          }
          if (body.state === 'CHARGE_FAULT') {
            setRobotFeedbackMessage({
              text: `Charging fault: ${body.reason ?? 'dock or battery verification failed'}.`,
              language: 'en',
            });
          }
        })
        .catch(() => undefined);
      void fetch(
        `${MOBIMIND_API_BASE_URL}/api/v1/robots/${encodeURIComponent(MOBIMIND_ROBOT_ID)}/energy/update`,
        { method: 'POST' },
      ).catch(() => undefined);
    }, 500);

    // High-Top Overhead Camera fixed above the car moving 1:1 with car location
    const mapAspect = 332 / 188;
    const topMapCam = new THREE.OrthographicCamera(
      -MAP_ORTHO_HALF_H * mapAspect,
      MAP_ORTHO_HALF_H * mapAspect,
      MAP_ORTHO_HALF_H,
      -MAP_ORTHO_HALF_H,
      0.5,
      25,
    );
    topMapCam.up.set(0, 0, -1);
    topMapCam.position.set(robotPose.x, 12.0, robotPose.z);
    topMapCam.lookAt(robotPose.x, 0, robotPose.z);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // SLAM Virtual Map, Dashed Floor Trail, 10 Balls, 6 Movable Boxes & Autonomous Charge State
    let lidarAngle = 0;
    let currentSteer = 0;
    let currentDriveInput: -1 | 0 | 1 = 0;
    let currentSpeedMps = 0;
    const currentJoints = { ...HOME_JOINTS };
    currentJointsRef.current = currentJoints;
    const trail: TrailPoint[] = [{ x: robotPose.x, z: robotPose.z }];
    const slamPoints: LidarHitPoint[] = [];
    const maxSlamPoints = 960;
    const liveScan: LiveSweepSample[] = [];
    let scanAccum = 0;
    let alertTimer = 0;
    let autoWaypoints: AutoDockWaypoint[] = [];
    let autoWpIndex = 0;
    let uiBatterySyncAccum = 0;

    let boxes = createInitialWarehouseBoxes();
    warehouse.syncBoxes(boxes);
    let balls = generateRandomFloorBalls(staticObstacles, FLOOR_HOLES);
    warehouse.syncBalls(balls);

    const statePublisher = new RobotStatePublisher({
      apiBaseUrl: MOBIMIND_API_BASE_URL,
      robotId: MOBIMIND_ROBOT_ID,
      updateIntervalMs: clampRobotStateUpdateInterval(
        import.meta.env.VITE_MOBIMIND_STATE_SYNC_INTERVAL_MS,
      ),
      onStatus: (status) => {
        backendStateFreshRef.current = status.status === 'connected';
        setBackendSyncStatus((current) =>
          current.status === status.status && current.detail === status.detail
            ? current
            : status,
        );
        if (
          status.status !== 'connected' &&
          controlModeRef.current === 'AUTONOMOUS'
        ) {
          stopLocalMotion(
            'FAULT',
            status.detail ?? 'Robot state synchronization was lost',
          );
        }
      },
    });
    const commandGateway = new RobotCommandGatewayClient({
      apiBaseUrl: MOBIMIND_API_BASE_URL,
      robotId: MOBIMIND_ROBOT_ID,
      isRobotStateFresh: () => backendStateFreshRef.current,
      onControlStatus: (status: ControlStatus) => {
        const pendingMode = pendingControlModeRef.current;
        if (pendingMode !== null) {
          if (status.mode !== pendingMode) return;
          pendingControlModeRef.current = null;
        }
        if (!status.stateFresh) backendStateFreshRef.current = false;
        if (
          status.mode === 'AUTONOMOUS' &&
          (!status.stateFresh || !backendStateFreshRef.current)
        ) {
          stopLocalMotion(
            'FAULT',
            status.reason ?? 'Autonomous control requires fresh robot state',
          );
          return;
        }
        if (status.mode !== controlModeRef.current) {
          if (status.mode === 'AUTONOMOUS') {
            stopLocalMotion(
              'AUTONOMOUS',
              'Autonomous control acquired robot ownership',
              false,
            );
          } else {
            stopLocalMotion(
              status.mode,
              status.reason ?? 'Backend control mode changed',
            );
          }
        }
      },
      onCommand: (command: RobotCommand, complete) => {
        if (command.kind === 'stop') {
          stopLocalMotion('STOPPED', command.reason, false);
          complete({ status: 'COMPLETED', detail: command.reason });
          return;
        }
        if (
          controlModeRef.current !== 'AUTONOMOUS' ||
          !backendStateFreshRef.current
        ) {
          complete({
            status: 'REJECTED',
            detail: 'Autonomous execution requires fresh state and control ownership',
          });
          return;
        }
        if (
          stateRef.current.batteryPercent <= 0.01 &&
          !stateRef.current.isCharging &&
          command.kind !== 'steer'
        ) {
          complete({
            status: 'REJECTED',
            detail: 'Movement and manipulation are disabled while the battery is depleted',
          });
          return;
        }

        const expireCommand = () => {
          const active = activeCommandRef.current;
          if (!active || active.commandId !== command.commandId) return;
          activeCommandRef.current = null;
          updateMotionState((prev) => ({
            ...prev,
            wheelDrive: command.kind === 'drive' ? 0 : prev.wheelDrive,
            steerTarget: command.kind === 'steer' ? 0 : prev.steerTarget,
            autoChargeActive: false,
            joints:
              command.kind === 'arm_joints' || command.kind === 'gripper'
                ? { ...currentJointsRef.current }
                : prev.joints,
          }));
          wakeupRef.current?.();
          complete({ status: 'COMPLETED', detail: 'Command duration elapsed' });
        };
        const timer = window.setTimeout(expireCommand, command.durationMs);
        activeCommandRef.current = {
          commandId: command.commandId,
          timer,
          complete,
        };
        updateMotionState((prev) => {
          switch (command.kind) {
            case 'drive':
              return {
                ...prev,
                wheelDrive: command.driveInput,
                autoChargeActive: false,
              };
            case 'steer':
              return {
                ...prev,
                steerTarget: command.steeringAngleRad,
                autoChargeActive: false,
              };
            case 'arm_joints':
              return {
                ...prev,
                joints: { ...prev.joints, ...command.jointTargets },
                autoChargeActive: false,
              };
            case 'gripper':
              return {
                ...prev,
                joints: { ...prev.joints, G: command.openingRatio },
                autoChargeActive: false,
              };
          }
        });
        wakeupRef.current?.();
      },
      onAcknowledgement: (acknowledgement: CommandAcknowledgement) => {
        setLastCommandStatus(acknowledgement.status);
      },
      onUnavailable: (error) => {
        setBackendSyncStatus({ status: 'disconnected', detail: error.message });
        if (controlModeRef.current === 'AUTONOMOUS') {
          stopLocalMotion('FAULT', error.message);
        }
      },
    });
    commandGatewayRef.current = commandGateway;
    const publishCurrentState = () => {
      try {
        void statePublisher.publish(
          serializeRobotState({
            robotPose,
            currentSpeedMps,
            driveInput: currentDriveInput,
            currentSteeringAngleRad: currentSteer,
            currentJoints,
            targetJoints: stateRef.current.joints,
            motionState: stateRef.current,
            lidarMaxRangeM: LIDAR_MAX_RANGE,
            lidarRayCount: LIVE_LIDAR_RAYS,
            boxes,
            balls,
            obstacles: vehicleObstacles,
          }),
        );
      } catch (error) {
        setBackendSyncStatus({
          status: 'error',
          detail:
            error instanceof Error
              ? error.message
              : 'Unable to serialize robot state',
        });
      }
    };
    publishCurrentState();
    const stateSyncTimer = window.setInterval(
      publishCurrentState,
      statePublisher.updateIntervalMs,
    );
    commandGateway.start();

    const computeLiveLidarSweep = () => {
      liveScan.length = 0;
      const scanObstacles = [
        ...staticObstacles,
        stationObstacle,
        ...getDynamicBoxObstacles(boxes),
      ];
      for (let i = 0; i < LIVE_LIDAR_RAYS; i++) {
        const a = (i / LIVE_LIDAR_RAYS) * Math.PI * 2;
        const hit = castLidarRay(
          robotPose.x,
          robotPose.z,
          a,
          LIDAR_MAX_RANGE,
          scanObstacles,
        );
        if (hit) {
          const dist = Math.hypot(hit.x - robotPose.x, hit.z - robotPose.z);
          liveScan.push({ x: hit.x, z: hit.z, dist, angle: a });
        } else {
          liveScan.push({
            x: robotPose.x + Math.sin(a) * LIDAR_MAX_RANGE,
            z: robotPose.z + Math.cos(a) * LIDAR_MAX_RANGE,
            dist: LIDAR_MAX_RANGE,
            angle: a,
          });
        }
      }
    };

    const seedInitialSlam = () => {
      slamPoints.length = 0;
      const scanObstacles = [
        ...staticObstacles,
        stationObstacle,
        ...getDynamicBoxObstacles(boxes),
      ];
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const hit = castLidarRay(
          robotPose.x,
          robotPose.z,
          a,
          LIDAR_MAX_RANGE,
          scanObstacles,
        );
        if (hit) slamPoints.push(hit);
      }
      computeLiveLidarSweep();
    };
    seedInitialSlam();

    let lastTime = performance.now();
    let frameId = 0;
    let disposed = false;
    let running = false;

    const blitRegionToCanvas = (
      targetCanvas: HTMLCanvasElement,
      cam: THREE.Camera,
      vw: number,
      vh: number,
    ) => {
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, vw, vh);
      renderer.setViewport(0, 0, vw, vh);
      renderer.render(scene, cam);

      const ctx = targetCanvas.getContext('2d');
      if (ctx) {
        const pr = renderer.getPixelRatio();
        const sw = Math.max(1, Math.round(vw * pr));
        const sh = Math.max(1, Math.round(vh * pr));
        const sy = Math.max(0, renderer.domElement.height - sh);
        ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
        ctx.drawImage(
          renderer.domElement,
          0,
          sy,
          sw,
          sh,
          0,
          0,
          targetCanvas.width,
          targetCanvas.height,
        );
      }
      return ctx;
    };

    const applyNightVisionFilter = (
      ctx: CanvasRenderingContext2D,
      cw: number,
      ch: number,
    ) => {
      // Convert RGB feed to crisp Gen-3 emerald night-vision IR imaging + subtle scanlines
      ctx.save();
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(0, 0, cw, ch);
      ctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = '#86efac';
      ctx.fillRect(0, 0, cw, ch);
      ctx.restore();

      ctx.save();
      ctx.fillStyle = 'rgba(2, 20, 8, 0.16)';
      for (let y = 0; y < ch; y += 4) {
        ctx.fillRect(0, y, cw, 1);
      }
      ctx.restore();
    };

    const drawVirtualSlamOverlay = (
      ctx: CanvasRenderingContext2D,
      cw: number,
      ch: number,
    ) => {
      const halfH = MAP_ORTHO_HALF_H;
      const halfW = halfH * (cw / ch);
      const pxPerMeter = cw / (halfW * 2);
      const toScreenX = (wx: number) => cw * 0.5 + (wx - robotPose.x) * pxPerMeter;
      const toScreenY = (wz: number) => ch * 0.5 + (wz - robotPose.z) * pxPerMeter;

      const isNight = !stateRef.current.roomLightsOn;
      ctx.fillStyle = isNight
        ? 'rgba(4, 16, 12, 0.52)'
        : 'rgba(7, 13, 21, 0.44)';
      ctx.fillRect(0, 0, cw, ch);

      // 1. Concentric 1m & 2m Polar Range Rings & Crosshair centered on Robot
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      for (const ringM of [1.0, 2.0]) {
        ctx.beginPath();
        ctx.arc(cw * 0.5, ch * 0.5, ringM * pxPerMeter, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(0, ch * 0.5);
      ctx.lineTo(cw, ch * 0.5);
      ctx.moveTo(cw * 0.5, 0);
      ctx.lineTo(cw * 0.5, ch);
      ctx.stroke();
      ctx.restore();

      // 2. Marked Box Transfer Drop Zones
      ctx.save();
      ctx.strokeStyle = 'rgba(234, 179, 8, 0.8)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      for (const zone of BOX_DROP_ZONES) {
        const zx = toScreenX(zone.x - zone.width * 0.5);
        const zy = toScreenY(zone.z - zone.depth * 0.5);
        ctx.strokeRect(zx, zy, zone.width * pxPerMeter, zone.depth * pxPerMeter);
      }
      ctx.restore();

      // 3. Open-Top Ball Collection Box + Electric Charging Station Bay on Map
      {
        const bx = toScreenX(BALL_COLLECTION_BIN.x - BALL_COLLECTION_BIN.width * 0.5);
        const by = toScreenY(BALL_COLLECTION_BIN.z - BALL_COLLECTION_BIN.depth * 0.5);
        const bw = BALL_COLLECTION_BIN.width * pxPerMeter;
        const bh = BALL_COLLECTION_BIN.depth * pxPerMeter;
        ctx.fillStyle = 'rgba(37, 99, 235, 0.28)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx, by, bw, bh);
      }
      {
        const padX = toScreenX(CHARGING_STATION.dockX - 0.48);
        const padY = toScreenY(CHARGING_STATION.dockZ - 0.56);
        const padW = 0.96 * pxPerMeter;
        const padH = 1.12 * pxPerMeter;
        ctx.fillStyle = stateRef.current.isCharging
          ? 'rgba(34, 197, 94, 0.3)'
          : 'rgba(234, 179, 8, 0.16)';
        ctx.fillRect(padX, padY, padW, padH);
        ctx.strokeStyle = stateRef.current.isCharging ? '#4ade80' : '#facc15';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(padX, padY, padW, padH);

        const pedX = toScreenX(CHARGING_STATION.pedestalX - CHARGING_STATION.width * 0.5);
        const pedY = toScreenY(CHARGING_STATION.pedestalZ - CHARGING_STATION.depth * 0.5);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(pedX, pedY, CHARGING_STATION.width * pxPerMeter, CHARGING_STATION.depth * pxPerMeter);
      }

      if (stateRef.current.autoChargeActive && autoWaypoints.length > 0) {
        ctx.save();
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(cw * 0.5, ch * 0.5);
        for (let i = autoWpIndex; i < autoWaypoints.length; i++) {
          ctx.lineTo(toScreenX(autoWaypoints[i].x), toScreenY(autoWaypoints[i].z));
        }
        ctx.stroke();
        ctx.restore();
      }

      // 4. Movable Shipping Boxes (exact real positions & yaw)
      for (const box of boxes) {
        const sx = toScreenX(box.x);
        const sy = toScreenY(box.z);
        if (sx < -30 || sx > cw + 30 || sy < -30 || sy > ch + 30) continue;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(-box.yaw);
        const bw = Math.max(8, box.w * pxPerMeter);
        const bd = Math.max(8, box.d * pxPerMeter);
        ctx.fillStyle = box.held
          ? 'rgba(251, 146, 60, 0.9)'
          : box.tone === 'light'
            ? '#d9a46c'
            : '#b57c45';
        ctx.fillRect(-bw * 0.5, -bd * 0.5, bw, bd);
        ctx.strokeStyle = box.held ? '#ffffff' : '#fef3c7';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-bw * 0.5, -bd * 0.5, bw, bd);
        // Box packing tape diagonal/center stripe
        ctx.fillStyle = 'rgba(254, 243, 199, 0.75)';
        ctx.fillRect(-bw * 0.12, -bd * 0.5, bw * 0.24, bd);
        ctx.restore();
      }

      // 5. Four Colored Floor Holes (exact scaled radius)
      for (const hole of FLOOR_HOLES) {
        const hx = toScreenX(hole.x);
        const hy = toScreenY(hole.z);
        if (hx < -25 || hx > cw + 25 || hy < -25 || hy > ch + 25) continue;
        const outerR = Math.max(9, HOLE_OUTER_RADIUS * pxPerMeter);
        const pitR = Math.max(5, HOLE_PIT_RADIUS * pxPerMeter);

        ctx.beginPath();
        ctx.arc(hx, hy, outerR, 0, Math.PI * 2);
        ctx.fillStyle = `#${hole.hex.toString(16).padStart(6, '0')}`;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(hx, hy, pitR, 0, Math.PI * 2);
        ctx.fillStyle = '#07090d';
        ctx.fill();
      }

      // 6. Live 72-Ray LiDAR Visibility Polygon & Accumulated SLAM Obstacle Points
      if (stateRef.current.lidarActive && liveScan.length >= 3) {
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < liveScan.length; i++) {
          const sx = toScreenX(liveScan[i].x);
          const sy = toScreenY(liveScan[i].z);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
        ctx.fill();
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = 'rgba(125, 211, 252, 0.92)';
      for (let i = 0; i < slamPoints.length; i++) {
        const pt = slamPoints[i];
        const sx = toScreenX(pt.x);
        const sy = toScreenY(pt.z);
        if (sx >= 0 && sx <= cw && sy >= 0 && sy <= ch) {
          ctx.fillRect(sx - 1.4, sy - 1.4, 2.8, 2.8);
        }
      }

      // Active sweeping LiDAR laser vector
      if (stateRef.current.lidarActive) {
        const rayAngle = robotPose.heading + lidarAngle;
        const hit = castLidarRay(
          robotPose.x,
          robotPose.z,
          rayAngle,
          LIDAR_MAX_RANGE,
          [...staticObstacles, ...getDynamicBoxObstacles(boxes)],
        );
        const endX = hit
          ? toScreenX(hit.x)
          : cw * 0.5 + Math.sin(rayAngle) * 140;
        const endY = hit
          ? toScreenY(hit.z)
          : ch * 0.5 + Math.cos(rayAngle) * 140;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cw * 0.5, ch * 0.5);
        ctx.lineTo(endX, endY);
        ctx.stroke();
      }

      // 7. Dashed Driven Trail Path
      if (trail.length >= 2) {
        ctx.save();
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.95)';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        ctx.moveTo(toScreenX(trail[0].x), toScreenY(trail[0].z));
        for (let i = 1; i < trail.length; i++) {
          ctx.lineTo(toScreenX(trail[i].x), toScreenY(trail[i].z));
        }
        ctx.lineTo(cw * 0.5, ch * 0.5);
        ctx.stroke();
        ctx.restore();
      }

      // 8. Ten Small Colored Balls (clearly legible circles with crisp outlines)
      for (const ball of balls) {
        const bx = toScreenX(ball.x);
        const by = toScreenY(ball.z);
        if (bx < -12 || bx > cw + 12 || by < -12 || by > ch + 12) continue;
        const br = Math.max(4.6, BALL_RADIUS * pxPerMeter * 1.45);
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fillStyle = `#${ball.hex.toString(16).padStart(6, '0')}`;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = ball.colorName === 'black' ? '#e2e8f0' : '#0f172a';
        ctx.stroke();
      }

      // 9. Exact Scaled UGV Chassis + 4 Wheels + Gripper Arm Vector
      const chassisW = ROBOT_DIMS.chassis.halfWidthFender * 2 * pxPerMeter;
      const chassisL = ROBOT_DIMS.chassis.halfLengthBody * 2 * pxPerMeter;
      const wheelW = ROBOT_DIMS.wheel.width * pxPerMeter;
      const wheelD = ROBOT_DIMS.wheel.radius * 2 * pxPerMeter;
      const trackHalf = ROBOT_DIMS.wheel.trackHalfWidth * pxPerMeter;
      const wbHalf = ROBOT_DIMS.wheel.wheelbaseHalf * pxPerMeter;

      ctx.save();
      ctx.translate(cw * 0.5, ch * 0.5);
      ctx.rotate(Math.PI - robotPose.heading);

      // 4 Tires
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.2;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          ctx.save();
          ctx.translate(sx * trackHalf, -sz * wbHalf);
          if (sz > 0) ctx.rotate(-currentSteer);
          ctx.fillRect(-wheelW * 0.5, -wheelD * 0.5, wheelW, wheelD);
          ctx.strokeRect(-wheelW * 0.5, -wheelD * 0.5, wheelW, wheelD);
          ctx.restore();
        }
      }

      // Main UGV Armor Deck
      ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
      ctx.strokeStyle = alertTimer > 0 ? '#ef4444' : '#f97316';
      ctx.lineWidth = 2;
      ctx.fillRect(-chassisW * 0.5, -chassisL * 0.5, chassisW, chassisL);
      ctx.strokeRect(-chassisW * 0.5, -chassisL * 0.5, chassisW, chassisL);

      // Forward direction chevron
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.moveTo(0, -chassisL * 0.42);
      ctx.lineTo(chassisW * 0.24, -chassisL * 0.14);
      ctx.lineTo(-chassisW * 0.24, -chassisL * 0.14);
      ctx.closePath();
      ctx.fill();

      // Rear status beacon dot on robot footprint
      ctx.beginPath();
      ctx.arc(-chassisW * 0.2, chassisL * 0.34, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = alertTimer > 0 ? '#ef4444' : '#22c55e';
      ctx.fill();
      ctx.restore();

      // Gripper pinch world vector from robot center
      robot.gripperPinchAnchor.getWorldPosition(_pinchWorld);
      const gx = toScreenX(_pinchWorld.x);
      const gy = toScreenY(_pinchWorld.z);
      ctx.save();
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cw * 0.5, ch * 0.5);
      ctx.lineTo(gx, gy);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(gx, gy, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#f97316';
      ctx.stroke();
      ctx.restore();

      // 10. Real Minimum Obstacle Clearance Telemetry inside LCD bezel
      let minDist = LIDAR_MAX_RANGE;
      for (let i = 0; i < liveScan.length; i++) {
        if (liveScan[i].dist < minDist) minDist = liveScan[i].dist;
      }
      ctx.save();
      const badgeText = `CLR ${minDist.toFixed(2)}m`;
      ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(badgeText).width;
      ctx.fillStyle = 'rgba(5, 8, 14, 0.8)';
      ctx.fillRect(cw - tw - 16, 6, tw + 10, 17);
      ctx.fillStyle = alertTimer > 0 || minDist < 0.56 ? '#f87171' : '#4ade80';
      ctx.fillText(badgeText, cw - tw - 11, 18);
      ctx.restore();
    };

    let lastCameraCaptureMs = 0;
    let cameraCaptureInFlight = false;

    const renderAllViewports = () => {
      const viewW = container.clientWidth || window.innerWidth;
      const viewH = container.clientHeight || window.innerHeight;
      if (viewW < 20 || viewH < 20) return;

      const isNight = !stateRef.current.roomLightsOn;
      const prevHemi = hemiLight.intensity;
      const prevKey = keyLight.intensity;
      const prevFill = fillLight.intensity;
      const prevEnv = scene.environmentIntensity;
      const prevExp = renderer.toneMappingExposure;

      // Boost IR scene lighting ONLY for sub-camera monitors when room lights are closed
      if (isNight) {
        nightVisionLight.intensity = 0.65;
        hemiLight.intensity = 0.34;
        keyLight.intensity = 0.14;
        fillLight.intensity = 0.12;
        scene.environmentIntensity = 0.18;
        renderer.toneMappingExposure = 1.02;
      }

      // 1. Live Camera Feed Monitor (8 Robot Side/Diag Cameras + Hand + Room Security Cam)
      const miniCanvas = miniCanvasRef.current;
      if (miniCanvas && !stateRef.current.controlsHidden) {
        const scale = Math.min(1, viewW / miniCanvas.width, viewH / miniCanvas.height);
        const mw = Math.max(2, Math.floor(miniCanvas.width * scale));
        const mh = Math.max(2, Math.floor(miniCanvas.height * scale));
        const camKey: CameraFeedId = stateRef.current.activeCam;
        const activeCam =
          camKey === 'security'
            ? warehouse.securityCam
            : robot.cameras[camKey];

        const aspect = mw / mh;
        if (Math.abs(activeCam.aspect - aspect) > 0.01) {
          activeCam.aspect = aspect;
          activeCam.updateProjectionMatrix();
        }
        const miniCtx = blitRegionToCanvas(miniCanvas, activeCam, mw, mh);
        if (miniCtx && isNight) {
          applyNightVisionFilter(miniCtx, miniCanvas.width, miniCanvas.height);
        }
        if (miniCtx) {
          const predictions = modelPredictionsRef.current;
          miniCtx.save();
          miniCtx.strokeStyle = '#22d3ee';
          miniCtx.fillStyle = '#22d3ee';
          miniCtx.lineWidth = 1.5;
          miniCtx.font = 'bold 9px ui-monospace, monospace';
          for (const prediction of predictions) {
            if (prediction.cameraId !== camKey) continue;
            const sx = miniCanvas.width / prediction.imageWidth;
            const sy = miniCanvas.height / prediction.imageHeight;
            const x = Math.max(0, prediction.bbox.xMin * sx);
            const y = Math.max(0, prediction.bbox.yMin * sy);
            const right = Math.min(miniCanvas.width, prediction.bbox.xMax * sx);
            const bottom = Math.min(miniCanvas.height, prediction.bbox.yMax * sy);
            miniCtx.strokeRect(x, y, Math.max(1, right - x), Math.max(1, bottom - y));
            const label = `${prediction.objectClass} ${(prediction.confidence * 100).toFixed(0)}%`;
            const labelWidth = miniCtx.measureText(label).width + 6;
            miniCtx.fillStyle = 'rgba(8, 145, 178, 0.88)';
            miniCtx.fillRect(x, Math.max(0, y - 12), labelWidth, 12);
            miniCtx.fillStyle = '#ecfeff';
            miniCtx.fillText(label, x + 3, Math.max(9, y - 3));
            miniCtx.fillStyle = '#22d3ee';
          }
          for (const track of trackedObjectsRef.current) {
            if (track.cameraId !== camKey) continue;
            const sx = miniCanvas.width / track.imageWidth;
            const sy = miniCanvas.height / track.imageHeight;
            const x = track.bbox.xMin * sx;
            const y = track.bbox.yMin * sy;
            const right = track.bbox.xMax * sx;
            const bottom = track.bbox.yMax * sy;
            miniCtx.strokeStyle =
              track.lifecycle === 'LOST'
                ? '#f87171'
                : track.lifecycle === 'STALE'
                  ? '#fbbf24'
                  : '#4ade80';
            miniCtx.setLineDash([4, 3]);
            miniCtx.strokeRect(x, y, right - x, bottom - y);
            miniCtx.setLineDash([]);
            const label = `${track.objectClass} T-${track.trackId.split('-track-').pop()} ${track.lifecycle}`;
            miniCtx.fillStyle = 'rgba(20, 83, 45, 0.88)';
            miniCtx.fillRect(x, bottom + 1, miniCtx.measureText(label).width + 6, 11);
            miniCtx.fillStyle = '#dcfce7';
            miniCtx.fillText(label, x + 3, bottom + 9);
          }
          const statusLabel = detectionDisplayStatusRef.current === 'error'
            ? 'YOLO OFFLINE'
            : detectionDisplayStatusRef.current === 'waiting'
              ? 'YOLO WAITING'
              : `YOLO ${predictions.length} DETECTED`;
          const statusWidth = miniCtx.measureText(statusLabel).width + 8;
          miniCtx.fillStyle = detectionDisplayStatusRef.current === 'live'
            ? 'rgba(20, 83, 45, 0.9)'
            : 'rgba(15, 23, 42, 0.9)';
          miniCtx.fillRect(miniCanvas.width - statusWidth - 4, 4, statusWidth, 14);
          miniCtx.fillStyle = '#ecfeff';
          miniCtx.fillText(statusLabel, miniCanvas.width - statusWidth, 14);
          miniCtx.restore();
        }
      }

      // 2. High-Resolution Overhead Camera + Real-Time LiDAR Scan Monitor
      const mapCanvas = mapCanvasRef.current;
      if (mapCanvas && !stateRef.current.controlsHidden) {
        const scale = Math.min(1, viewW / mapCanvas.width, viewH / mapCanvas.height);
        const mw = Math.max(2, Math.floor(mapCanvas.width * scale));
        const mh = Math.max(2, Math.floor(mapCanvas.height * scale));
        const aspect = mw / mh;
        topMapCam.left = -MAP_ORTHO_HALF_H * aspect;
        topMapCam.right = MAP_ORTHO_HALF_H * aspect;
        topMapCam.top = MAP_ORTHO_HALF_H;
        topMapCam.bottom = -MAP_ORTHO_HALF_H;
        topMapCam.updateProjectionMatrix();

        const mapCtx = blitRegionToCanvas(mapCanvas, topMapCam, mw, mh);
        if (mapCtx) {
          drawVirtualSlamOverlay(mapCtx, mapCanvas.width, mapCanvas.height);
          const nav = navigationStatusRef.current;
          const toScreenX = (x: number) =>
            ((x + 9) / 18) * mapCanvas.width;
          const toScreenZ = (z: number) =>
            ((z + 7) / 14) * mapCanvas.height;
          mapCtx.save();
          mapCtx.strokeStyle = '#22d3ee';
          mapCtx.lineWidth = 2;
          mapCtx.beginPath();
          nav.route.forEach((point, index) => {
            const x = toScreenX(point.x);
            const y = toScreenZ(point.z);
            if (index === 0) mapCtx.moveTo(x, y);
            else mapCtx.lineTo(x, y);
          });
          mapCtx.stroke();
          mapCtx.strokeStyle = '#facc15';
          mapCtx.setLineDash([5, 3]);
          mapCtx.beginPath();
          nav.selectedTrajectory.forEach((point, index) => {
            const x = toScreenX(point.x);
            const y = toScreenZ(point.z);
            if (index === 0) mapCtx.moveTo(x, y);
            else mapCtx.lineTo(x, y);
          });
          mapCtx.stroke();
          mapCtx.setLineDash([]);
          mapCtx.fillStyle = '#f87171';
          for (const obstacle of nav.detectedObstacles) {
            mapCtx.beginPath();
            mapCtx.arc(
              toScreenX(obstacle.x),
              toScreenZ(obstacle.z),
              Math.max(3, obstacle.radius / 18 * mapCanvas.width),
              0,
              Math.PI * 2,
            );
            mapCtx.fill();
          }
          if (nav.target) {
            mapCtx.strokeStyle = '#4ade80';
            mapCtx.lineWidth = 2;
            mapCtx.beginPath();
            mapCtx.arc(
              toScreenX(nav.target.x),
              toScreenZ(nav.target.z),
              7,
              0,
              Math.PI * 2,
            );
            mapCtx.stroke();
          }
          mapCtx.restore();
        }
      }

      const nowMs = performance.now();
      if (
        !cameraCaptureInFlight &&
        nowMs - lastCameraCaptureMs >= 1000 / CAMERA_CAPTURE_HZ
      ) {
        lastCameraCaptureMs = nowMs;
        cameraCaptureInFlight = true;
        void cameraFrameProvider.capture().then((frame) => {
          cameraCaptureInFlight = false;
          if (frame) cameraFrameQueue.enqueue(frame);
        });
      }

      // Restore authentic room lighting before rendering main 3D warehouse viewport
      if (isNight) {
        nightVisionLight.intensity = 0;
        hemiLight.intensity = prevHemi;
        keyLight.intensity = prevKey;
        fillLight.intensity = prevFill;
        scene.environmentIntensity = prevEnv;
        renderer.toneMappingExposure = prevExp;
      }

      // 3. Main Warehouse 3D Viewport
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, viewW, viewH);
      renderer.render(scene, camera);
    };

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const rawDt = Math.max(0.001, (now - lastTime) / 1000);
      const dt = Math.min(0.05, rawDt);
      const holdDt = Math.min(0.22, rawDt);
      lastTime = now;

      let activeMotion = false;

      if (externalAlertRef.current > 0) {
        alertTimer = Math.max(alertTimer, externalAlertRef.current);
        externalAlertRef.current = 0;
        activeMotion = true;
      }

      if (resetSignalRef.current) {
        resetSignalRef.current = false;
        robotPose = createInitialRobotPose();
        currentSteer = 0;
        currentDriveInput = 0;
        currentSpeedMps = 0;
        alertTimer = 0;
        autoWaypoints = [];
        autoWpIndex = 0;
        trail.length = 0;
        trail.push({ x: robotPose.x, z: robotPose.z });
        warehouse.updateDashedTrail(trail);
        boxes = createInitialWarehouseBoxes();
        warehouse.syncBoxes(boxes);
        balls = generateRandomFloorBalls(staticObstacles, FLOOR_HOLES);
        warehouse.syncBalls(balls);
        seedInitialSlam();
        controls.target.set(robotPose.x - 0.1, 0.85, robotPose.z - 0.75);
        camera.position.set(robotPose.x + 3.45, 2.65, robotPose.z + 3.15);
        controls.update();
        activeMotion = true;
      }

      if (autoPlanTriggerRef.current) {
        autoPlanTriggerRef.current = false;
        autoWaypoints = planPathToChargingDock(
          robotPose.x,
          robotPose.z,
          [...vehicleObstacles, ...getDynamicBoxObstacles(boxes)],
        );
        autoWpIndex = 0;
        activeMotion = true;
      }

      const st = stateRef.current;
      const batteryDepleted = st.batteryPercent <= 0.01 && !st.isCharging;
      let armCollidedThisFrame = false;

      // Held remote actions (joint articulation with self-collision guard, or security PTZ)
      if (holdRef.current) {
        const h = holdRef.current;
        if (h.type === 'joint' && h.joint && !batteryDepleted) {
          const speed = JOINT_LIMITS[h.joint].speed;
          const desiredJoints = adjustJointValue(
            stateRef.current.joints,
            h.joint,
            h.dir * speed * holdDt,
          );
          const resolved = resolveArmJointsWithCollision(
            stateRef.current.joints,
            desiredJoints,
          );
          if (resolved.collision.collided) {
            armCollidedThisFrame = true;
          }
          stateRef.current = { ...stateRef.current, joints: resolved.joints };
        } else if (h.type === 'security' && h.axis) {
          if (h.axis === 'pan') {
            stateRef.current = {
              ...stateRef.current,
              securityPan: clampSecurityPan(
                stateRef.current.securityPan + h.dir * 1.15 * holdDt,
              ),
            };
          } else {
            stateRef.current = {
              ...stateRef.current,
              securityTilt: clampSecurityTilt(
                stateRef.current.securityTilt + h.dir * 0.75 * holdDt,
              ),
            };
          }
        }
      }

      // Combine remote drive/steer state with keyboard WASD / Arrow keys & Autonomous Charging
      const keys = keysRef.current;
      let manualDriveCmd: -1 | 0 | 1 = st.wheelDrive;
      if (keys.has('KeyW') || keys.has('ArrowUp')) manualDriveCmd = 1;
      else if (keys.has('KeyS') || keys.has('ArrowDown')) manualDriveCmd = -1;

      let manualSteerGoal = st.steerTarget;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) manualSteerGoal = 0.44;
      else if (keys.has('KeyD') || keys.has('ArrowRight')) manualSteerGoal = -0.44;

      const simTotal = Math.min(0.25, rawDt);
      const subSteps = Math.max(1, Math.ceil(simTotal / 0.05));
      const subDt = simTotal / subSteps;

      // 4. Robotic Arm Joint Kinematics + Strict Self & Floor Collision Enforcement
      const jointIds: JointId[] = ['J1', 'J2', 'J3', 'J4', 'J5', 'G'];
      const candidateJoints = { ...currentJoints };
      let armDirty = false;
      for (const jid of jointIds) {
        const target = stateRef.current.joints[jid];
        if (Math.abs(target - currentJoints[jid]) > 0.0008) {
          candidateJoints[jid] = THREE.MathUtils.damp(
            currentJoints[jid],
            target,
            14,
            dt,
          );
          armDirty = true;
          activeMotion = true;
        } else {
          candidateJoints[jid] = target;
        }
      }
      if (armDirty) {
        const safeStep = resolveArmJointsWithCollision(
          currentJoints,
          candidateJoints,
        );
        if (safeStep.collision.collided) {
          armCollidedThisFrame = true;
          stateRef.current = { ...stateRef.current, joints: safeStep.joints };
        }
        Object.assign(currentJoints, safeStep.joints);
        robot.updateArm(currentJoints);
      }

      let driveCmd: -1 | 0 | 1 = manualDriveCmd;
      let vehicleCollided = false;
      let boxesBlocked = false;
      let ballMismatch = false;
      let batRes = stepBatteryAndCharging(
        stateRef.current.batteryPercent,
        stateRef.current.batteryMode,
        robotPose,
        {
          driving: false,
          armMoving: armDirty,
          headlightsOn: st.headlightsOn,
          lidarActive: st.lidarActive,
        },
        0,
      );

      for (let sub = 0; sub < subSteps; sub++) {
        const curState = stateRef.current;
        const curDepleted = curState.batteryPercent <= 0.01 && !curState.isCharging;
        driveCmd = manualDriveCmd;
        let steerGoal = manualSteerGoal;

        if (curState.autoChargeActive && driveCmd === 0 && !curDepleted) {
          const autoCmd = stepAutoChargeDrive(robotPose, autoWaypoints, autoWpIndex);
          autoWpIndex = autoCmd.waypointIndex;
          if (autoCmd.arrived) {
            autoWaypoints = [];
            updateMotionState((prev) => ({
              ...prev,
              autoChargeActive: false,
              wheelDrive: 0,
              steerTarget: 0,
            }));
          } else {
            driveCmd = autoCmd.drive;
            steerGoal = autoCmd.steer;
            activeMotion = true;
          }
        }

        if (curDepleted) {
          driveCmd = 0;
        }
        currentDriveInput = driveCmd;

        const steerDiff = steerGoal - currentSteer;
        if (Math.abs(steerDiff) > 0.001) {
          currentSteer = THREE.MathUtils.damp(currentSteer, steerGoal, 12, subDt);
          activeMotion = true;
        } else {
          currentSteer = steerGoal;
        }

        // 1. UGV Navigation & Wheel Animation inside Warehouse
        const prevX = robotPose.x;
        const prevZ = robotPose.z;
        if (driveCmd !== 0) {
          const motionRes = stepVehicleMotionWithCollision(
            robotPose,
            driveCmd,
            currentSteer,
            vehicleObstacles,
            subDt,
          );
          robotPose = motionRes.pose;
          if (motionRes.collided) vehicleCollided = true;
          activeMotion = true;

          const dx = robotPose.x - prevX;
          const dz = robotPose.z - prevZ;
          if (Math.abs(dx) > 1e-5 || Math.abs(dz) > 1e-5) {
            camera.position.x = Math.max(-8.4, Math.min(8.4, camera.position.x + dx));
            camera.position.z = Math.min(6.72, camera.position.z + dz);
            controls.target.x += dx;
            controls.target.z += dz;
          }

          if (appendTrailPoint(trail, robotPose.x, robotPose.z, 0.18, 320)) {
            warehouse.updateDashedTrail(trail);
          }
        }
        const traveledDistance = Math.hypot(
          robotPose.x - prevX,
          robotPose.z - prevZ,
        );
        currentSpeedMps =
          driveCmd === 0 ? 0 : (Math.sign(driveCmd) * traveledDistance) / subDt;

        robot.group.position.set(robotPose.x, 0, robotPose.z);
        robot.group.rotation.y = robotPose.heading;
        robot.updateWheels(robotPose.wheelSpin, currentSteer);

        // 5. Gripper Pick/Carry/Drop + Car-Push Physics for Movable Boxes & 10 Colored Balls
        robot.group.updateMatrixWorld(true);
        robot.gripperPinchAnchor.getWorldPosition(_pinchWorld);

        const holdingBallNow = balls.some((b) => b.held);
        const boxesResult = stepBoxesInteraction(
          boxes,
          _pinchWorld,
          currentJoints.G,
          holdingBallNow,
          robotPose,
          staticObstacles,
          subDt,
        );
        if (boxesResult.vehicleBlockedByBox) boxesBlocked = true;
        if (boxesResult.changed) {
          warehouse.syncBoxes(boxes);
          computeLiveLidarSweep();
          activeMotion = true;
        }

        const holdingBoxNow = boxes.some((b) => b.held);
        const ballsResult = stepBallsInteraction(
          balls,
          _pinchWorld,
          currentJoints.G,
          holdingBoxNow,
          robotPose,
          staticObstacles,
          FLOOR_HOLES,
          subDt,
        );
        if (ballsResult.mismatchWarning) ballMismatch = true;
        if (ballsResult.changed) {
          warehouse.syncBalls(balls);
          activeMotion = true;
        }

        // 6. Electric Battery Discharge (>3h lifetime) & Proximity Charging Station (60s full / 30s at 50%)
        batRes = stepBatteryAndCharging(
          stateRef.current.batteryPercent,
          stateRef.current.batteryMode,
          robotPose,
          {
            driving: driveCmd !== 0,
            armMoving: armDirty,
            headlightsOn: curState.headlightsOn,
            lidarActive: curState.lidarActive,
          },
          subDt,
        );
        stateRef.current = {
          ...stateRef.current,
          batteryPercent: batRes.percent,
          isCharging: batRes.isCharging,
          remainingRuntimeSec: batRes.remainingRuntimeSec,
          chargeRemainingSec: batRes.chargeRemainingSec,
        };
      }

      // Keep high-top overhead camera centered directly above car
      topMapCam.position.set(robotPose.x, 12.0, robotPose.z);
      topMapCam.lookAt(robotPose.x, 0, robotPose.z);

      // 2. LiDAR Optical Rotor + Real-time Virtual SLAM Map Point Scanning (includes station + movable boxes!)
      if (st.lidarActive) {
        lidarAngle += dt * 7.5;
        scanAccum += dt;
        if (scanAccum >= 0.04) {
          scanAccum = 0;
          const scanObstacles = [
            ...staticObstacles,
            stationObstacle,
            ...getDynamicBoxObstacles(boxes),
          ];
          for (let r = 0; r < 6; r++) {
            const rayAngle =
              robotPose.heading + lidarAngle + (r / 6) * Math.PI * 2;
            const hit = castLidarRay(
              robotPose.x,
              robotPose.z,
              rayAngle,
              LIDAR_MAX_RANGE,
              scanObstacles,
            );
            if (hit) {
              slamPoints.push(hit);
              if (slamPoints.length > maxSlamPoints) {
                slamPoints.shift();
              }
            }
          }
          computeLiveLidarSweep();
        }
        activeMotion = true;
      }
      robot.updateLidar(lidarAngle, st.lidarActive);

      // 3. Headlights + Facility High-Bay Room Lights + Room Security Camera PTZ
      robot.setHeadlightsOn(st.headlightsOn);
      warehouse.setRoomLightsOn(st.roomLightsOn);
      warehouse.setSecurityPanTilt(st.securityPan, st.securityTilt);

      const targetHemi = st.roomLightsOn ? 0.76 : 0.02;
      const targetKey = st.roomLightsOn ? 1.04 : 0.015;
      const targetFill = st.roomLightsOn ? 0.36 : 0.01;
      const targetEnv = st.roomLightsOn ? 0.5 : 0.02;
      if (Math.abs(hemiLight.intensity - targetHemi) > 0.004) {
        const lightBlend = isSoftwareGl ? 1 : Math.min(1, dt * 18);
        hemiLight.intensity = THREE.MathUtils.lerp(hemiLight.intensity, targetHemi, lightBlend);
        keyLight.intensity = THREE.MathUtils.lerp(keyLight.intensity, targetKey, lightBlend);
        fillLight.intensity = THREE.MathUtils.lerp(fillLight.intensity, targetFill, lightBlend);
        scene.environmentIntensity = THREE.MathUtils.lerp(
          scene.environmentIntensity,
          targetEnv,
          lightBlend,
        );
        const currBg = scene.background as THREE.Color;
        currBg.lerp(st.roomLightsOn ? daySkyColor : nightSkyColor, lightBlend);
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.copy(currBg);
        }
        activeMotion = true;
      }

      warehouse.setChargingStationState(batRes.isCharging, batRes.percent >= 99.9);
      if (batRes.isCharging) {
        activeMotion = true;
      }

      uiBatterySyncAccum += simTotal;
      if (
        uiBatterySyncAccum >= 0.45 ||
        batRes.isCharging !== st.isCharging ||
        Math.round(batRes.percent) !== Math.round(st.batteryPercent)
      ) {
        uiBatterySyncAccum = 0;
        setMotionState(stateRef.current);
      }

      if (
        batRes.percent <= 20 &&
        !batRes.isCharging &&
        !lowBatteryFeedbackRef.current
      ) {
        lowBatteryFeedbackRef.current = true;
        setRobotFeedbackMessage({
          text: 'Low battery.',
          language: 'en',
        });
      } else if (batRes.percent > 20) {
        lowBatteryFeedbackRef.current = false;
      }
      if (batRes.isCharging && !chargingFeedbackRef.current) {
        chargingFeedbackRef.current = true;
        setRobotFeedbackMessage({
          text: 'Charging confirmed.',
          language: 'en',
        });
      } else if (!batRes.isCharging) {
        chargingFeedbackRef.current = false;
      }
      if (vehicleCollided && batRes.percent > 20 && !batRes.isCharging) {
        setRobotFeedbackMessage({
          text: 'Obstacle detected. Replanning the route.',
          language: 'en',
        });
      }

      // 7. Rear Antenna Status Beacon (Green = All OK, Red = Collision, Depleted Battery, or Bad Event)
      if (
        vehicleCollided ||
        boxesBlocked ||
        armCollidedThisFrame ||
        ballMismatch ||
        batRes.isDepleted
      ) {
        alertTimer = 0.9;
      } else if (alertTimer > 0) {
        alertTimer = Math.max(0, alertTimer - dt);
        activeMotion = true;
      }
      const beaconStatus = alertTimer > 0 ? 'alert' : 'ok';
      robot.setStatusBeacon(beaconStatus);
      container.dataset.beacon = beaconStatus;

      const orbitChanged = controls.update();
      if (orbitChanged) activeMotion = true;

      renderAllViewports();

      if (activeMotion || holdRef.current !== null || keys.size > 0) {
        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      } else {
        running = false;
      }
    };

    const wakeUp = () => {
      if (disposed || running) return;
      running = true;
      lastTime = performance.now();
      if (isSoftwareGl) {
        frameId = window.setTimeout(tick, 16);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };
    wakeupRef.current = wakeUp;

    const onControlsChange = () => {
      wakeUp();
    };
    controls.addEventListener('change', onControlsChange);

    const onKeyDown = (e: KeyboardEvent) => {
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        if (!keysRef.current.has(e.code)) requestManualTakeover();
        keysRef.current.add(e.code);
        if (stateRef.current.autoChargeActive) {
          updateMotionState((prev) => ({ ...prev, autoChargeActive: false }));
        }
        wakeUp();
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleEmergencyStop();
      } else if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        updateMotionState((prev) => ({
          ...prev,
          controlsHidden: !prev.controlsHidden,
        }));
        wakeUp();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const onResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      wakeUp();
    };
    window.addEventListener('resize', onResize);

    wakeUp();

    return () => {
      disposed = true;
      running = false;
      window.clearInterval(stateSyncTimer);
      commandGateway.stop();
      commandGatewayRef.current = null;
      const activeCommand = activeCommandRef.current;
      if (activeCommand?.timer !== null && activeCommand?.timer !== undefined) {
        window.clearTimeout(activeCommand.timer);
      }
      if (activeCommand) {
        activeCommandRef.current = null;
        activeCommand.complete({
          status: 'CANCELLED',
          detail: 'Simulation viewport was unmounted',
        });
      }
      statePublisher.stop();
      window.clearInterval(cameraStatusInterval);
      window.clearInterval(detectionStatusInterval);
      window.clearInterval(trackingStatusInterval);
      window.clearInterval(navigationStatusInterval);
      window.clearInterval(manipulationStatusInterval);
      window.clearInterval(energyStatusInterval);
      cameraFrameQueue.stop();
      cameraFrameProvider.dispose();
      wakeupRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      robot.dispose();
      warehouse.dispose();
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [handleEmergencyStop, requestManualTakeover, stopLocalMotion, updateMotionState]);

  const handleWheelDrive = useCallback(
    (dir: -1 | 0 | 1) => {
      requestManualTakeover();
      updateMotionState((prev) => ({
        ...prev,
        wheelDrive: dir,
        autoChargeActive: false,
      }));
      wakeupRef.current?.();
    },
    [requestManualTakeover, updateMotionState],
  );

  const handleSteer = useCallback(
    (dir: -1 | 0 | 1) => {
      requestManualTakeover();
      updateMotionState((prev) => ({
        ...prev,
        steerTarget: stepSteerTarget(prev.steerTarget, dir),
        autoChargeActive: false,
      }));
      wakeupRef.current?.();
    },
    [requestManualTakeover, updateMotionState],
  );

  const handleSelectJoint = useCallback(
    (joint: JointId) => {
      updateMotionState((prev) => ({ ...prev, selectedJoint: joint }));
    },
    [updateMotionState],
  );

  const handleStartHold = useCallback(
    (action: HoldAction) => {
      if (action.type === 'joint' && action.joint) {
        requestManualTakeover();
        const step = JOINT_LIMITS[action.joint].step * action.dir;
        updateMotionState((prev) => {
          if (prev.batteryPercent <= 0.01 && !prev.isCharging) {
            externalAlertRef.current = 0.9;
            return prev;
          }
          const desired = adjustJointValue(prev.joints, action.joint!, step);
          const resolved = resolveArmJointsWithCollision(prev.joints, desired);
          if (resolved.collision.collided) {
            externalAlertRef.current = 0.9;
          }
          return {
            ...prev,
            joints: resolved.joints,
          };
        });
      } else if (action.type === 'security' && action.axis) {
        updateMotionState((prev) => ({
          ...prev,
          activeCam: 'security',
          securityPan:
            action.axis === 'pan'
              ? clampSecurityPan(prev.securityPan + action.dir * 0.18)
              : prev.securityPan,
          securityTilt:
            action.axis === 'tilt'
              ? clampSecurityTilt(prev.securityTilt + action.dir * 0.12)
              : prev.securityTilt,
        }));
      }
      holdRef.current = action;
      wakeupRef.current?.();
    },
    [requestManualTakeover, updateMotionState],
  );

  const handleEndHold = useCallback(() => {
    if (holdRef.current) {
      holdRef.current = null;
      updateMotionState((prev) => ({
        ...prev,
        joints: { ...prev.joints },
      }));
    }
  }, [updateMotionState]);

  const handleToggleHeadlights = useCallback(() => {
    updateMotionState((prev) => ({ ...prev, headlightsOn: !prev.headlightsOn }));
    wakeupRef.current?.();
  }, [updateMotionState]);

  const handleToggleRoomLights = useCallback(() => {
    updateMotionState((prev) => ({ ...prev, roomLightsOn: !prev.roomLightsOn }));
    wakeupRef.current?.();
  }, [updateMotionState]);

  const handleToggleLidar = useCallback(() => {
    updateMotionState((prev) => ({ ...prev, lidarActive: !prev.lidarActive }));
    wakeupRef.current?.();
  }, [updateMotionState]);

  const handleSelectCamera = useCallback(
    (cam: CameraFeedId) => {
      updateMotionState((prev) => ({
        ...prev,
        activeCam: cam,
      }));
      wakeupRef.current?.();
    },
    [updateMotionState],
  );

  const handleToggleHideControls = useCallback(() => {
    updateMotionState((prev) => ({
      ...prev,
      controlsHidden: !prev.controlsHidden,
    }));
    window.setTimeout(() => wakeupRef.current?.(), 0);
  }, [updateMotionState]);

  const handleAdjustBattery = useCallback(
    (delta: number) => {
      updateMotionState((prev) => {
        const nextPct = adjustBatteryPercent(prev.batteryPercent, delta);
        return {
          ...prev,
          batteryPercent: nextPct,
          remainingRuntimeSec: getDischargeRemainingSec(nextPct, prev.batteryMode),
          chargeRemainingSec: getChargeRemainingSec(nextPct),
        };
      });
      wakeupRef.current?.();
    },
    [updateMotionState],
  );

  const handleToggleBatteryMode = useCallback(() => {
    updateMotionState((prev) => {
      const nextMode = prev.batteryMode === 'std' ? 'eco' : 'std';
      return {
        ...prev,
        batteryMode: nextMode,
        remainingRuntimeSec: getDischargeRemainingSec(prev.batteryPercent, nextMode),
      };
    });
    wakeupRef.current?.();
  }, [updateMotionState]);

  const handleToggleAutoCharge = useCallback(() => {
    requestManualTakeover();
    updateMotionState((prev) => {
      const nextAuto = !prev.autoChargeActive;
      if (nextAuto) {
        autoPlanTriggerRef.current = true;
      }
      return {
        ...prev,
        autoChargeActive: nextAuto,
        wheelDrive: 0,
        steerTarget: 0,
      };
    });
    wakeupRef.current?.();
  }, [requestManualTakeover, updateMotionState]);

  const handleResetHome = useCallback(() => {
    requestManualTakeover();
    holdRef.current = null;
    resetSignalRef.current = true;
    updateMotionState((prev) => ({
      ...prev,
      wheelDrive: 0,
      steerTarget: 0,
      securityPan: 0,
      securityTilt: 0,
      autoChargeActive: false,
      isCharging: false,
      batteryPercent: 100,
      batteryMode: 'std',
      remainingRuntimeSec: BATTERY_FULL_RUNTIME_STD_SEC,
      chargeRemainingSec: 0,
      joints: { ...HOME_JOINTS },
    }));
    wakeupRef.current?.();
  }, [requestManualTakeover, updateMotionState]);

  useEffect(() => {
    let phoneWasConnected = false;
    const releaseRemoteControls = () => {
      handleWheelDrive(0);
      handleEndHold();
    };
    const applyRemoteCommand = (command: RemoteControlEvent) => {
      switch (command.kind) {
        case 'drive':
          handleWheelDrive(command.direction);
          break;
        case 'steer':
          handleSteer(command.direction);
          break;
        case 'stop':
          handleEmergencyStop();
          break;
        case 'joint_hold_start':
          handleStartHold({
            type: 'joint',
            joint: command.joint,
            dir: command.direction,
          });
          break;
        case 'security_hold_start':
          handleStartHold({
            type: 'security',
            axis: command.axis,
            dir: command.direction,
          });
          break;
        case 'hold_end':
          handleEndHold();
          break;
        case 'select_joint':
          handleSelectJoint(command.joint);
          break;
        case 'select_camera':
          handleSelectCamera(command.camera);
          break;
        case 'toggle_headlights':
          handleToggleHeadlights();
          break;
        case 'toggle_room_lights':
          handleToggleRoomLights();
          break;
        case 'toggle_lidar':
          handleToggleLidar();
          break;
        case 'reset_home':
          handleResetHome();
          break;
        case 'heartbeat':
          break;
      }
    };
    const poller = new RemoteControlPoller({
      apiBaseUrl: MOBIMIND_API_BASE_URL,
      robotId: MOBIMIND_ROBOT_ID,
      onCommand: applyRemoteCommand,
      onConnection: (connected) => {
        setPhoneRemoteConnected(connected);
        if (connected) {
          setPhoneRemoteError(null);
        } else if (phoneWasConnected) {
          releaseRemoteControls();
        }
        phoneWasConnected = connected;
      },
      onError: (error) => {
        setPhoneRemoteError(error.message);
        setPhoneRemoteConnected(false);
        if (phoneWasConnected) releaseRemoteControls();
        phoneWasConnected = false;
      },
    });
    poller.start();
    return () => poller.stop();
  }, [
    handleEmergencyStop,
    handleEndHold,
    handleResetHome,
    handleSelectCamera,
    handleSelectJoint,
    handleStartHold,
    handleSteer,
    handleToggleHeadlights,
    handleToggleLidar,
    handleToggleRoomLights,
    handleWheelDrive,
  ]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#dce2e8]">
      <div
        ref={mountRef}
        data-testid="robot-viewport"
        className="w-full h-full overflow-hidden select-none"
      />
      <TaskInput
        apiBaseUrl={MOBIMIND_API_BASE_URL}
        robotId={MOBIMIND_ROBOT_ID}
        visible={!motionState.controlsHidden}
      />
      <button
        type="button"
        aria-label={
          motionState.controlsHidden
            ? 'Show task sender and robot controller'
            : 'Hide task sender and robot controller'
        }
        aria-expanded={!motionState.controlsHidden}
        title={
          phoneRemoteError ??
          (phoneRemoteConnected
            ? 'Android remote is connected'
            : 'Android remote is ready at /remote')
        }
        onClick={handleToggleHideControls}
        className="fixed right-3 top-14 z-30 flex h-8 items-center gap-2 rounded-xl border border-slate-800 bg-black px-3 text-[10px] font-semibold tracking-wide text-white shadow-lg hover:bg-slate-800"
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            phoneRemoteConnected ? 'bg-emerald-400' : 'bg-white'
          }`}
          aria-hidden="true"
        />
        {motionState.controlsHidden ? 'SHOW ALL CONTROLS' : 'HIDE ALL CONTROLS'}
      </button>
      {robotFeedbackMessage && (
        <div className="fixed left-3 top-[10.5rem] z-30 max-w-[26rem] rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-slate-900 shadow-xl backdrop-blur">
          <VoiceFeedback
            apiBaseUrl={MOBIMIND_API_BASE_URL}
            robotId={MOBIMIND_ROBOT_ID}
            message={robotFeedbackMessage}
            interruptKey={robotFeedbackMessage.text}
          />
        </div>
      )}
      <div className="sr-only">
        <div
          role="status"
          aria-live="polite"
          data-testid="backend-sync-status"
          data-status={backendSyncStatus.status}
          data-control-mode={controlMode}
          title={backendSyncStatus.detail}
        >
          STATE SYNC: {backendSyncStatus.status.toUpperCase()} | CONTROL:{' '}
          {controlMode}
          {lastCommandStatus ? ` | CMD: ${lastCommandStatus}` : ''}
        </div>
        <div data-testid="camera-debug-panel">
          CAMERA: {cameraDebugStatus.selectedCameraId.toUpperCase()} |{' '}
          {cameraDebugStatus.captureStatus.toUpperCase()} |{' '}
          {cameraDebugStatus.transportStatus.toUpperCase()} | IDS:{' '}
          {cameraDebugStatus.availableCameraIds.join(',') || 'loading'} | FRESH:{' '}
          {cameraDebugStatus.frameFreshnessMs === null
            ? '--'
            : `${cameraDebugStatus.frameFreshnessMs}ms`}{' '}
          | SIZE:{' '}
          {cameraDebugStatus.width && cameraDebugStatus.height
            ? `${cameraDebugStatus.width}x${cameraDebugStatus.height}`
            : '--'}{' '}
          | QUEUE: {cameraDebugStatus.queuedFrames}
          {cameraDebugStatus.transportError
            ? ` | UPLOAD ERROR: ${cameraDebugStatus.transportError}`
            : ''}
        </div>
        <div data-testid="manipulation-debug-panel">
          ARM: {manipulationStatus.stage} | HOLD:{' '}
          {manipulationStatus.heldObjectId ?? '--'} | PLACED:{' '}
          {manipulationStatus.placementVerified ? 'YES' : 'NO'}
          {manipulationStatus.reason ? ` | ${manipulationStatus.reason}` : ''}
        </div>
        <div data-testid="energy-debug-panel">
          ENERGY: {energyStatus.state} |{' '}
          {energyStatus.lastValidBattery
            ? `${energyStatus.lastValidBattery.percent.toFixed(1)}%`
            : '--'}{' '}
          | DOCK: {energyStatus.dockingVerified ? 'VERIFIED' : 'NO'}
          {energyStatus.telemetryStale ? ' | TELEMETRY STALE' : ''}
          {energyStatus.reason ? ` | ${energyStatus.reason}` : ''}
        </div>
      </div>
      <RemoteController
        state={motionState}
        miniCanvasRef={miniCanvasRef}
        mapCanvasRef={mapCanvasRef}
        onWheelDrive={handleWheelDrive}
        onSteer={handleSteer}
        onStop={handleEmergencyStop}
        onSelectJoint={handleSelectJoint}
        onStartHold={handleStartHold}
        onEndHold={handleEndHold}
        onToggleHeadlights={handleToggleHeadlights}
        onToggleRoomLights={handleToggleRoomLights}
        onToggleLidar={handleToggleLidar}
        onSelectCamera={handleSelectCamera}
        onAdjustBattery={handleAdjustBattery}
        onToggleBatteryMode={handleToggleBatteryMode}
        onToggleAutoCharge={handleToggleAutoCharge}
        onResetHome={handleResetHome}
      />
    </div>
  );
}
