import { RefObject } from 'react';
import {
  CameraFeedId,
  JointId,
  RobotMotionState,
} from '../robot/armControl';
import { formatBatteryDuration } from '../robot/batteryAndCharging';

export interface HoldAction {
  type: 'joint' | 'security';
  joint?: JointId;
  axis?: 'pan' | 'tilt';
  dir: -1 | 1;
}

interface RemoteControllerProps {
  state: RobotMotionState;
  miniCanvasRef: RefObject<HTMLCanvasElement | null>;
  mapCanvasRef: RefObject<HTMLCanvasElement | null>;
  onWheelDrive: (dir: -1 | 0 | 1) => void;
  onSteer: (dir: -1 | 0 | 1) => void;
  onSelectJoint: (joint: JointId) => void;
  onStartHold: (action: HoldAction) => void;
  onEndHold: () => void;
  onToggleHeadlights: () => void;
  onToggleRoomLights: () => void;
  onToggleLidar: () => void;
  onSelectCamera: (cam: CameraFeedId) => void;
  onToggleHideControls: () => void;
  onAdjustBattery: (delta: number) => void;
  onToggleBatteryMode: () => void;
  onToggleAutoCharge: () => void;
  onResetHome: () => void;
}

const JOINT_KEYS: JointId[] = ['J1', 'J2', 'J3', 'J4', 'J5', 'G'];

const CAM_LABELS: Record<CameraFeedId, string> = {
  front: 'FRONT',
  frontLeft: 'F-LEFT',
  left: 'LEFT',
  rearLeft: 'R-LEFT',
  rear: 'REAR',
  rearRight: 'R-RIGHT',
  right: 'RIGHT',
  frontRight: 'F-RIGHT',
  gripper: 'HAND',
  security: 'SEC',
};

const ORDERED_CAMERA_BUTTONS: {
  id: CameraFeedId;
  short: string;
  label: string;
}[] = [
  { id: 'front', short: 'F', label: 'Select front camera' },
  { id: 'frontLeft', short: 'FL', label: 'Select front-left diagonal camera' },
  { id: 'left', short: 'L', label: 'Select left side camera' },
  { id: 'rearLeft', short: 'RL', label: 'Select rear-left diagonal camera' },
  { id: 'rear', short: 'B', label: 'Select rear camera' },
  { id: 'rearRight', short: 'RR', label: 'Select rear-right diagonal camera' },
  { id: 'right', short: 'R', label: 'Select right side camera' },
  { id: 'frontRight', short: 'FR', label: 'Select front-right diagonal camera' },
  { id: 'gripper', short: 'HAND', label: 'Select robot hand camera' },
  { id: 'security', short: 'SEC', label: 'Select room security camera' },
];

function PadIcon({
  kind,
}: {
  kind: 'up' | 'down' | 'left' | 'right' | 'stop';
}) {
  if (kind === 'stop') {
    return (
      <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true">
        <rect x="1.5" y="1.5" width="7" height="7" rx="1" fill="currentColor" />
      </svg>
    );
  }
  const points =
    kind === 'up'
      ? '5,1.5 9,8.2 1,8.2'
      : kind === 'down'
        ? '5,8.5 9,1.8 1,1.8'
        : kind === 'left'
          ? '1.5,5 8.2,1 8.2,9'
          : '8.5,5 1.8,1 1.8,9';
  return (
    <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true">
      <polygon points={points} fill="currentColor" />
    </svg>
  );
}

export function RemoteController({
  state,
  miniCanvasRef,
  mapCanvasRef,
  onWheelDrive,
  onSteer,
  onSelectJoint,
  onStartHold,
  onEndHold,
  onToggleHeadlights,
  onToggleRoomLights,
  onToggleLidar,
  onSelectCamera,
  onToggleHideControls,
  onAdjustBattery,
  onToggleBatteryMode,
  onToggleAutoCharge,
  onResetHome,
}: RemoteControllerProps) {
  const pitchJoint: JointId =
    state.selectedJoint === 'J1' ? 'J2' : state.selectedJoint;
  const nightVisionActive = !state.roomLightsOn;
  const batPct = Math.round(state.batteryPercent);
  const batLow = batPct <= 20;
  const batColorClass = state.isCharging
    ? 'text-[#4ade80]'
    : batLow
      ? 'text-[#f87171]'
      : batPct <= 50
        ? 'text-[#fbbf24]'
        : 'text-[#86efac]';
  const durationText = state.isCharging
    ? `${formatBatteryDuration(state.chargeRemainingSec)}`
    : `${formatBatteryDuration(state.remainingRuntimeSec)}`;

  return (
    <div
      data-testid="remote-controller"
      data-active-cam={state.activeCam}
      data-headlights={state.headlightsOn ? 'on' : 'off'}
      data-room-lights={state.roomLightsOn ? 'on' : 'off'}
      data-night-vision={nightVisionActive ? 'on' : 'off'}
      data-lidar={state.lidarActive ? 'on' : 'off'}
      data-selected-joint={state.selectedJoint}
      data-controls-hidden={state.controlsHidden ? 'true' : 'false'}
      data-battery-pct={batPct}
      data-battery-mode={state.batteryMode}
      data-charging={state.isCharging ? 'true' : 'false'}
      data-auto-charge={state.autoChargeActive ? 'true' : 'false'}
      className="fixed inset-x-0 bottom-2 z-20 select-none pointer-events-none flex flex-col items-center px-2"
    >
      {/* Hardware Hide / Show Remote Drawer Latch Tab */}
      <button
        type="button"
        aria-label={state.controlsHidden ? 'Show remote controller' : 'Hide remote controller'}
        aria-expanded={!state.controlsHidden}
        onClick={onToggleHideControls}
        className="pointer-events-auto mb-1 h-4.5 px-2.5 rounded-t-[7px] rounded-b-[4px] bg-[#1a1d24] border border-[#303540] text-[#b4bcc8] hover:text-white hover:bg-[#242832] flex items-center gap-1 font-mono text-[8.5px] tracking-wider shadow-[0_4px_10px_rgba(0,0,0,0.45)]"
      >
        <svg width="9" height="6" viewBox="0 0 10 7" fill="none" aria-hidden="true">
          <path
            d={state.controlsHidden ? 'M1.5 5.5L5 2l3.5 3.5' : 'M1.5 1.5L5 5l3.5-3.5'}
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span>{state.controlsHidden ? 'SHOW REMOTE' : 'HIDE'}</span>
      </button>

      {/* Compact Molded Industrial Polymer Remote Housing */}
      {!state.controlsHidden && (
        <div
          className="pointer-events-auto relative max-w-[97vw] overflow-hidden flex items-center gap-2 sm:gap-2.5 px-3 py-2 rounded-[18px] border border-[#2d3139] shadow-[0_20px_44px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.08)]"
          style={{
            background:
              'linear-gradient(180deg, #23262d 0%, #17191e 48%, #101216 100%)',
          }}
        >
          {/* Corner Recessed Hardware Screws */}
          <span className="pointer-events-none absolute top-1.5 left-2 w-1.5 h-1.5 rounded-full bg-[#090a0d] border border-[#32363f]" />
          <span className="pointer-events-none absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full bg-[#090a0d] border border-[#32363f]" />
          <span className="pointer-events-none absolute bottom-1.5 left-2 w-1.5 h-1.5 rounded-full bg-[#090a0d] border border-[#32363f]" />
          <span className="pointer-events-none absolute bottom-1.5 right-2 w-1.5 h-1.5 rounded-full bg-[#090a0d] border border-[#32363f]" />

          {/* LEFT ZONE: Compact UGV Drive & Steering Cross */}
          <div className="flex flex-col items-center justify-center shrink-0">
            <div className="relative w-[82px] h-[82px] rounded-full bg-[#0f1115] border border-[#2a2e36] shadow-[inset_0_3px_7px_rgba(0,0,0,0.9)] flex items-center justify-center">
              <button
                type="button"
                aria-label="Drive robot forward"
                data-active={state.wheelDrive === 1}
                onClick={() => onWheelDrive(state.wheelDrive === 1 ? 0 : 1)}
                className={`absolute top-1 left-1/2 -translate-x-1/2 w-6.5 h-5.5 rounded-t-md flex items-center justify-center transition-transform active:translate-y-px border ${
                  state.wheelDrive === 1
                    ? 'bg-[#2e3440] border-[#cfd6e2] text-white'
                    : 'bg-[#1d2027] border-[#30353f] text-[#a7aeb8] hover:bg-[#252932]'
                }`}
              >
                <PadIcon kind="up" />
              </button>

              <button
                type="button"
                aria-label="Drive robot reverse"
                data-active={state.wheelDrive === -1}
                onClick={() => onWheelDrive(state.wheelDrive === -1 ? 0 : -1)}
                className={`absolute bottom-1 left-1/2 -translate-x-1/2 w-6.5 h-5.5 rounded-b-md flex items-center justify-center transition-transform active:translate-y-px border ${
                  state.wheelDrive === -1
                    ? 'bg-[#2e3440] border-[#cfd6e2] text-white'
                    : 'bg-[#1d2027] border-[#30353f] text-[#a7aeb8] hover:bg-[#252932]'
                }`}
              >
                <PadIcon kind="down" />
              </button>

              <button
                type="button"
                aria-label="Steer front wheels left"
                data-active={state.steerTarget > 0.05}
                onClick={() => onSteer(1)}
                className={`absolute left-1 top-1/2 -translate-y-1/2 w-5.5 h-6.5 rounded-l-md flex items-center justify-center transition-transform active:translate-y-[calc(-50%+1px)] border ${
                  state.steerTarget > 0.05
                    ? 'bg-[#2e3440] border-[#cfd6e2] text-white'
                    : 'bg-[#1d2027] border-[#30353f] text-[#a7aeb8] hover:bg-[#252932]'
                }`}
              >
                <PadIcon kind="left" />
              </button>

              <button
                type="button"
                aria-label="Steer front wheels right"
                data-active={state.steerTarget < -0.05}
                onClick={() => onSteer(-1)}
                className={`absolute right-1 top-1/2 -translate-y-1/2 w-5.5 h-6.5 rounded-r-md flex items-center justify-center transition-transform active:translate-y-[calc(-50%+1px)] border ${
                  state.steerTarget < -0.05
                    ? 'bg-[#2e3440] border-[#cfd6e2] text-white'
                    : 'bg-[#1d2027] border-[#30353f] text-[#a7aeb8] hover:bg-[#252932]'
                }`}
              >
                <PadIcon kind="right" />
              </button>

              <button
                type="button"
                aria-label="Stop robot and center steering"
                onClick={() => {
                  onWheelDrive(0);
                  onSteer(0);
                }}
                className="w-6.5 h-6.5 rounded-full bg-[#17191e] border border-[#353a44] text-[#c7cdd6] hover:bg-[#22262e] active:scale-95 flex items-center justify-center shadow-[0_2px_4px_rgba(0,0,0,0.65)]"
              >
                <PadIcon kind="stop" />
              </button>
            </div>
          </div>

          {/* CENTER ZONE: Compact Switches + Battery & Auto-Charge + Ordered Cameras + Dual Monitors */}
          <div className="flex flex-col items-center gap-1 min-w-0">
            {/* Row 1: Facility Switches, Battery Control & Lifetime Display, One-Click Auto Charge, PTZ, Reset */}
            <div className="flex flex-wrap items-center justify-center gap-1">
              <button
                type="button"
                aria-label="Toggle headlights"
                aria-pressed={state.headlightsOn}
                onClick={onToggleHeadlights}
                className={`h-5.5 px-1.5 rounded-[4px] border flex items-center justify-center transition-colors ${
                  state.headlightsOn
                    ? 'bg-[#2b303a] border-[#cfd6e2] text-white'
                    : 'bg-[#16181d] border-[#2c3039] text-[#7a828f] hover:text-[#c7cdd6]'
                }`}
                title="Robot Headlights"
              >
                <svg width="12" height="10" viewBox="0 0 16 12" fill="none" aria-hidden="true">
                  <path
                    d="M5.5 2.2C3.3 2.2 2 3.8 2 6s1.3 3.8 3.5 3.8h2V2.2h-2Z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M9.5 3.2h4.2M9.5 6h4.8M9.5 8.8h4.2"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                </svg>
              </button>

              <button
                type="button"
                aria-label="Toggle room lights"
                aria-pressed={state.roomLightsOn}
                onClick={onToggleRoomLights}
                className={`h-5.5 px-1.5 rounded-[4px] border flex items-center justify-center transition-colors ${
                  state.roomLightsOn
                    ? 'bg-[#2b303a] border-[#cfd6e2] text-white'
                    : 'bg-[#16181d] border-[#2c3039] text-[#7a828f] hover:text-[#c7cdd6]'
                }`}
                title="Room Lights"
              >
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M5.6 10.2C4.6 9.4 4 8.2 4 6.8a4 4 0 1 1 8 0c0 1.4-.6 2.6-1.6 3.4-.3.3-.4.7-.4 1.1H6c0-.4-.1-.8-.4-1.1Z"
                    stroke="currentColor"
                    strokeWidth="1.35"
                  />
                  <path
                    d="M6.4 13.5h3.2"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                </svg>
              </button>

              <button
                type="button"
                aria-label="Toggle LiDAR scan"
                aria-pressed={state.lidarActive}
                onClick={onToggleLidar}
                className={`h-5.5 px-1.5 rounded-[4px] border flex items-center justify-center transition-colors ${
                  state.lidarActive
                    ? 'bg-[#2b303a] border-[#cfd6e2] text-white'
                    : 'bg-[#16181d] border-[#2c3039] text-[#7a828f] hover:text-[#c7cdd6]'
                }`}
                title="LiDAR"
              >
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="8" cy="8" r="2" fill="currentColor" />
                  <circle
                    cx="8"
                    cy="8"
                    r="5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeDasharray="3 2"
                  />
                  <path
                    d="M8 8L13.5 4.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                </svg>
              </button>

              {/* Battery Lifetime Display & Level / Mode Control */}
              <div
                role="group"
                aria-label="Battery lifetime controller"
                className="flex items-center rounded-[4px] bg-[#0e1015] border border-[#2a2e38] overflow-hidden"
              >
                <button
                  type="button"
                  aria-label="Decrease battery level"
                  onClick={() => onAdjustBattery(-25)}
                  className="h-5.5 w-4 bg-[#16181e] hover:bg-[#232730] text-[#9aa3b0] hover:text-white font-mono text-[10px] leading-none flex items-center justify-center border-r border-[#272b33]"
                  title="Test -25% battery"
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label="Toggle battery power mode"
                  aria-pressed={state.batteryMode === 'eco'}
                  onClick={onToggleBatteryMode}
                  className="h-5.5 px-1.5 flex items-center gap-1 font-mono text-[8.5px] tracking-tight bg-[#12151b] hover:bg-[#1d212a] text-[#dce2ec]"
                  title={`Mode: ${state.batteryMode.toUpperCase()} (click to switch STD 3h12m / ECO 4h)`}
                >
                  <span className={`font-bold ${batColorClass}`}>
                    {state.isCharging ? '⚡' : ''}
                    {batPct}%
                  </span>
                  <span className="text-[#94a3b8]">{durationText}</span>
                </button>
                <button
                  type="button"
                  aria-label="Increase battery level"
                  onClick={() => onAdjustBattery(25)}
                  className="h-5.5 w-4 bg-[#16181e] hover:bg-[#232730] text-[#9aa3b0] hover:text-white font-mono text-[10px] leading-none flex items-center justify-center border-l border-[#272b33]"
                  title="Add +25% battery"
                >
                  +
                </button>
              </div>

              {/* One-Click Autonomous Return to Charging Station */}
              <button
                type="button"
                aria-label="Auto return to charging station"
                aria-pressed={state.autoChargeActive}
                onClick={onToggleAutoCharge}
                className={`h-5.5 px-1.5 rounded-[4px] border flex items-center gap-1 font-mono text-[8.5px] font-semibold tracking-tight transition-colors ${
                  state.autoChargeActive
                    ? 'bg-[#14532d] border-[#4ade80] text-white'
                    : state.isCharging
                      ? 'bg-[#0c4a6e] border-[#38bdf8] text-[#bae6fd]'
                      : 'bg-[#16181d] border-[#2c3039] text-[#a7aeb8] hover:text-white hover:bg-[#22262f]'
                }`}
                title="One-Click Autonomous Drive to Charging Station"
              >
                <svg width="9" height="10" viewBox="0 0 12 14" fill="none" aria-hidden="true">
                  <path
                    d="M7 1L2 8h4l-1 5 5-7H6l1-5Z"
                    fill="currentColor"
                  />
                </svg>
                <span>AUTO</span>
              </button>

              {/* Room Security Camera PTZ Micro-Buttons */}
              <div className="flex items-center gap-0.5 pl-1 border-l border-[#2a2e36]">
                <button
                  type="button"
                  aria-label="Pan security camera left"
                  onPointerDown={() =>
                    onStartHold({ type: 'security', axis: 'pan', dir: 1 })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="w-4.5 h-5.5 rounded-[3px] bg-[#171a20] border border-[#2f343e] text-[#a7aeb8] hover:text-white hover:bg-[#242932] flex items-center justify-center"
                  title="Pan Left"
                >
                  <PadIcon kind="left" />
                </button>
                <button
                  type="button"
                  aria-label="Tilt security camera up"
                  onPointerDown={() =>
                    onStartHold({ type: 'security', axis: 'tilt', dir: 1 })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="w-4.5 h-5.5 rounded-[3px] bg-[#171a20] border border-[#2f343e] text-[#a7aeb8] hover:text-white hover:bg-[#242932] flex items-center justify-center"
                  title="Tilt Up"
                >
                  <PadIcon kind="up" />
                </button>
                <button
                  type="button"
                  aria-label="Tilt security camera down"
                  onPointerDown={() =>
                    onStartHold({ type: 'security', axis: 'tilt', dir: -1 })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="w-4.5 h-5.5 rounded-[3px] bg-[#171a20] border border-[#2f343e] text-[#a7aeb8] hover:text-white hover:bg-[#242932] flex items-center justify-center"
                  title="Tilt Down"
                >
                  <PadIcon kind="down" />
                </button>
                <button
                  type="button"
                  aria-label="Pan security camera right"
                  onPointerDown={() =>
                    onStartHold({ type: 'security', axis: 'pan', dir: -1 })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="w-4.5 h-5.5 rounded-[3px] bg-[#171a20] border border-[#2f343e] text-[#a7aeb8] hover:text-white hover:bg-[#242932] flex items-center justify-center"
                  title="Pan Right"
                >
                  <PadIcon kind="right" />
                </button>
              </div>

              {/* Reset */}
              <button
                type="button"
                aria-label="Reset robot pose"
                onClick={onResetHome}
                className="h-5.5 px-1.5 rounded-[4px] bg-[#1a1d23] border border-[#343944] text-[#cfd5de] hover:bg-[#252932] flex items-center justify-center"
                title="Reset"
              >
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M3 8a5 5 0 1 1 1.4 3.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M3 4.5V8h3.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>

            {/* Row 2: Ordered 360-Degree Robot + Hand + Room Security Camera Bank */}
            <div
              role="group"
              aria-label="Camera selector bank"
              className="flex flex-wrap items-center justify-center gap-0.5 px-1 py-0.5 rounded-[5px] bg-[#0e1015] border border-[#272b33]"
            >
              {ORDERED_CAMERA_BUTTONS.map((camBtn) => {
                const active = state.activeCam === camBtn.id;
                return (
                  <button
                    key={camBtn.id}
                    type="button"
                    aria-label={camBtn.label}
                    aria-pressed={active}
                    onClick={() => onSelectCamera(camBtn.id)}
                    className={`h-4.5 px-1.5 rounded-[3px] font-mono text-[8.5px] font-semibold tracking-tight whitespace-nowrap transition-colors border ${
                      active
                        ? 'bg-[#2e3440] border-[#cfd6e2] text-white'
                        : 'bg-[#16181e] border-[#262a33] text-[#8d96a3] hover:text-white hover:bg-[#22262f]'
                    }`}
                  >
                    {camBtn.short}
                  </button>
                );
              })}
            </div>

            {/* Row 3: Dual Compact Hardware LCD Monitors */}
            <div className="flex items-center gap-1.5">
              {/* Monitor 1: Live Camera Viewfinder (with Auto IR Night Vision when Room Lights Off) */}
              <div className="relative p-0.5 rounded-[6px] bg-[#08090c] border border-[#2d323b] shadow-[inset_0_2px_6px_rgba(0,0,0,0.95)]">
                <div
                  data-testid="remote-mini-screen"
                  className="relative w-[148px] sm:w-[166px] h-[84px] sm:h-[94px] rounded-[3px] bg-[#050608] overflow-hidden pointer-events-none"
                >
                  <canvas
                    ref={miniCanvasRef}
                    width={332}
                    height={188}
                    className="block w-full h-full"
                  />
                  <span className="absolute top-1 left-1 w-1.5 h-1.5 border-t border-l border-white/55" />
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 border-t border-r border-white/55" />
                  <span className="absolute bottom-1 left-1 w-1.5 h-1.5 border-b border-l border-white/55" />
                  <span className="absolute bottom-1 right-1 w-1.5 h-1.5 border-b border-r border-white/55" />
                  <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-[1px] bg-white/35" />
                  <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1px] h-2 bg-white/35" />
                  <span className="absolute top-1 left-1.5 px-1 py-[1px] rounded-[2px] bg-black/70 font-mono text-[8px] text-white/95 tracking-tight">
                    {CAM_LABELS[state.activeCam]}
                  </span>
                  {nightVisionActive && (
                    <span className="absolute top-1 right-1.5 px-1 py-[1px] rounded-[2px] bg-[#052e16]/85 border border-[#4ade80]/55 font-mono text-[7.5px] text-[#86efac] tracking-wider">
                      NV IR
                    </span>
                  )}
                </div>
              </div>

              {/* Monitor 2: High-Resolution Overhead Camera + Real-Time LiDAR Scan & Telemetry */}
              <div className="relative p-0.5 rounded-[6px] bg-[#08090c] border border-[#2d323b] shadow-[inset_0_2px_6px_rgba(0,0,0,0.95)]">
                <div
                  data-testid="remote-map-screen"
                  className="relative w-[148px] sm:w-[166px] h-[84px] sm:h-[94px] rounded-[3px] bg-[#050608] overflow-hidden pointer-events-none"
                >
                  <canvas
                    ref={mapCanvasRef}
                    width={332}
                    height={188}
                    className="block w-full h-full"
                  />
                  <span className="absolute top-1 left-1.5 px-1 py-[1px] rounded-[2px] bg-black/70 font-mono text-[8px] text-white/95 tracking-tight">
                    LIDAR MAP
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT ZONE: Compact 2x3 Joint Bank + Arm & Gripper Controls (100% Inside Housing) */}
          <div className="flex flex-col items-center gap-1 shrink-0">
            <div className="grid grid-cols-3 gap-1">
              {JOINT_KEYS.map((j) => {
                const selected = state.selectedJoint === j;
                return (
                  <button
                    key={j}
                    type="button"
                    aria-label={`Select joint ${j}`}
                    aria-pressed={selected}
                    onClick={() => onSelectJoint(j)}
                    className={`w-6.5 h-4.5 rounded-[3px] font-mono text-[9px] font-semibold border transition-colors ${
                      selected
                        ? 'bg-[#2e3440] border-[#cfd6e2] text-white'
                        : 'bg-[#16181d] border-[#2c3039] text-[#8d96a3] hover:text-white'
                    }`}
                  >
                    {j}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              <div className="relative w-[64px] h-[64px] rounded-full bg-[#0f1115] border border-[#2a2e36] shadow-[inset_0_3px_6px_rgba(0,0,0,0.9)] flex items-center justify-center">
                <button
                  type="button"
                  aria-label={`Move ${pitchJoint} positive`}
                  onPointerDown={() =>
                    onStartHold({
                      type: 'joint',
                      joint: pitchJoint,
                      dir: pitchJoint === 'G' || pitchJoint === 'J5' ? 1 : -1,
                    })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="absolute top-0.5 left-1/2 -translate-x-1/2 w-5 h-4.5 rounded-t-md bg-[#1d2027] border border-[#30353f] text-[#a7aeb8] hover:bg-[#2a2f38] hover:text-white active:translate-y-px flex items-center justify-center"
                >
                  <PadIcon kind="up" />
                </button>

                <button
                  type="button"
                  aria-label={`Move ${pitchJoint} negative`}
                  onPointerDown={() =>
                    onStartHold({
                      type: 'joint',
                      joint: pitchJoint,
                      dir: pitchJoint === 'G' || pitchJoint === 'J5' ? -1 : 1,
                    })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-5 h-4.5 rounded-b-md bg-[#1d2027] border border-[#30353f] text-[#a7aeb8] hover:bg-[#2a2f38] hover:text-white active:translate-y-px flex items-center justify-center"
                >
                  <PadIcon kind="down" />
                </button>

                <button
                  type="button"
                  aria-label="Rotate arm base left"
                  onPointerDown={() =>
                    onStartHold({ type: 'joint', joint: 'J1', dir: 1 })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="absolute left-0.5 top-1/2 -translate-y-1/2 w-4.5 h-5 rounded-l-md bg-[#1d2027] border border-[#30353f] text-[#a7aeb8] hover:bg-[#2a2f38] hover:text-white active:translate-y-[calc(-50%+1px)] flex items-center justify-center"
                >
                  <PadIcon kind="left" />
                </button>

                <button
                  type="button"
                  aria-label="Rotate arm base right"
                  onPointerDown={() =>
                    onStartHold({ type: 'joint', joint: 'J1', dir: -1 })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 w-4.5 h-5 rounded-r-md bg-[#1d2027] border border-[#30353f] text-[#a7aeb8] hover:bg-[#2a2f38] hover:text-white active:translate-y-[calc(-50%+1px)] flex items-center justify-center"
                >
                  <PadIcon kind="right" />
                </button>

                <span className="w-2.5 h-2.5 rounded-full bg-[#17191e] border border-[#2d323b]" />
              </div>

              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  aria-label={`Increase ${state.selectedJoint}`}
                  onPointerDown={() =>
                    onStartHold({
                      type: 'joint',
                      joint: state.selectedJoint,
                      dir: 1,
                    })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="w-5.5 h-7 rounded-[5px] bg-[#1d2027] border border-[#343944] text-[#dce1e8] hover:bg-[#2b303a] active:translate-y-px font-mono text-xs font-semibold flex items-center justify-center"
                >
                  +
                </button>
                <button
                  type="button"
                  aria-label={`Decrease ${state.selectedJoint}`}
                  onPointerDown={() =>
                    onStartHold({
                      type: 'joint',
                      joint: state.selectedJoint,
                      dir: -1,
                    })
                  }
                  onPointerUp={onEndHold}
                  onPointerLeave={onEndHold}
                  onPointerCancel={onEndHold}
                  className="w-5.5 h-7 rounded-[5px] bg-[#1d2027] border border-[#343944] text-[#dce1e8] hover:bg-[#2b303a] active:translate-y-px font-mono text-xs font-semibold flex items-center justify-center"
                >
                  −
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
