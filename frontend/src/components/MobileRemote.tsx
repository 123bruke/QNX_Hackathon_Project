import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { DEFAULT_ROBOT_ID } from '../contracts/robotState';
import type { CameraFeedId, JointId } from '../robot/armControl';
import type { RemoteControlCommand } from '../services/remoteControl';

const API_BASE_URL =
  import.meta.env.VITE_MOBIMIND_API_URL?.trim() ||
  (import.meta.env.DEV ? '' : 'http://127.0.0.1:8000');
const ROBOT_ID = import.meta.env.VITE_MOBIMIND_ROBOT_ID?.trim() || DEFAULT_ROBOT_ID;
const CAMERA_FEEDS: { id: CameraFeedId; label: string }[] = [
  { id: 'front', label: 'Front' },
  { id: 'frontLeft', label: 'Front left' },
  { id: 'left', label: 'Left' },
  { id: 'rearLeft', label: 'Rear left' },
  { id: 'rear', label: 'Rear' },
  { id: 'rearRight', label: 'Rear right' },
  { id: 'right', label: 'Right' },
  { id: 'frontRight', label: 'Front right' },
  { id: 'gripper', label: 'Hand' },
  { id: 'security', label: 'Security' },
];
const JOINTS: JointId[] = ['J1', 'J2', 'J3', 'J4', 'J5', 'G'];

function commandUrl(path: string): string {
  return `${API_BASE_URL}/api/v1/robots/${encodeURIComponent(ROBOT_ID)}${path}`;
}

async function postCommand(pin: string, command: RemoteControlCommand): Promise<void> {
  const response = await fetch(commandUrl('/remote/commands'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Remote-Control-Pin': pin,
    },
    body: JSON.stringify(command),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      response.status === 401
        ? 'That PIN is not correct.'
        : `Remote connection failed (HTTP ${response.status})${body ? `: ${body}` : ''}`,
    );
  }
}

function holdHandlers(
  command: RemoteControlCommand,
  send: (command: RemoteControlCommand) => void,
): {
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
} {
  const release = () => send({ kind: 'hold_end' });
  return {
    onPointerDown: (event) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      send(command);
    },
    onPointerUp: release,
    onPointerCancel: release,
  };
}

export function MobileRemote() {
  const [pin, setPin] = useState('');
  const [pinReady, setPinReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCamera, setSelectedCamera] = useState<CameraFeedId>('front');
  const [selectedJoint, setSelectedJoint] = useState<JointId>('J2');
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [frameStatus, setFrameStatus] = useState('Waiting for the desktop camera…');
  const frameUrlRef = useRef<string | null>(null);

  const send = useCallback(
    (command: RemoteControlCommand) => {
      if (!pinReady) return;
      void postCommand(pin, command).then(
        () => {
          setConnected(true);
          setError(null);
        },
        (requestError: unknown) => {
          setConnected(false);
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'Remote command could not be sent.',
          );
        },
      );
    },
    [pin, pinReady],
  );

  const connect = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const candidate = pin.trim();
    if (!/^\d{6}$/.test(candidate)) {
      setError('Enter the six-digit PIN shown in the backend terminal.');
      return;
    }
    try {
      await postCommand(candidate, { kind: 'heartbeat' });
      await postCommand(candidate, { kind: 'select_camera', camera: 'front' });
      await postCommand(candidate, { kind: 'select_joint', joint: 'J2' });
      sessionStorage.setItem('mobirdt-remote-pin', candidate);
      setPin(candidate);
      setPinReady(true);
      setConnected(true);
      setError(null);
    } catch (requestError) {
      setPinReady(false);
      setConnected(false);
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not connect to the robot.',
      );
    }
  };

  useEffect(() => {
    const savedPin = sessionStorage.getItem('mobirdt-remote-pin');
    if (!savedPin) return;
    let active = true;
    void postCommand(savedPin, { kind: 'heartbeat' })
      .then(() => postCommand(savedPin, { kind: 'select_camera', camera: 'front' }))
      .then(() => postCommand(savedPin, { kind: 'select_joint', joint: 'J2' }))
      .then(
        () => {
          if (!active) return;
          setPin(savedPin);
          setPinReady(true);
          setConnected(true);
        },
        () => {
          if (!active) return;
          sessionStorage.removeItem('mobirdt-remote-pin');
        },
      );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!pinReady) return;
    const timer = window.setInterval(() => send({ kind: 'heartbeat' }), 500);
    return () => window.clearInterval(timer);
  }, [pinReady, send]);

  useEffect(() => {
    if (!pinReady) return;
    let active = true;
    let fetching = false;
    setFrameUrl(null);
    setFrameStatus('Waiting for the desktop camera…');

    const refreshFrame = async () => {
      if (fetching || !active) return;
      fetching = true;
      try {
        const response = await fetch(
          commandUrl(`/camera-frames/latest/${selectedCamera}`),
          { headers: { 'X-Remote-Control-Pin': pin }, cache: 'no-store' },
        );
        if (response.status === 404) {
          if (active) setFrameStatus('Waiting for this camera to stream…');
          return;
        }
        if (!response.ok) {
          throw new Error(`Camera stream failed (HTTP ${response.status})`);
        }
        const url = URL.createObjectURL(await response.blob());
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        if (frameUrlRef.current) URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = url;
        setFrameUrl(url);
        setFrameStatus('');
      } catch (frameError) {
        if (active) {
          setFrameStatus(
            frameError instanceof Error
              ? frameError.message
              : 'Camera stream is unavailable.',
          );
        }
      } finally {
        fetching = false;
      }
    };

    void refreshFrame();
    const timer = window.setInterval(() => void refreshFrame(), 500);
    return () => {
      active = false;
      window.clearInterval(timer);
      if (frameUrlRef.current) {
        URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = null;
      }
    };
  }, [pin, pinReady, selectedCamera]);

  const activeCameraLabel =
    CAMERA_FEEDS.find((camera) => camera.id === selectedCamera)?.label ?? 'Camera';
  const pitchJoint: JointId = selectedJoint === 'J1' ? 'J2' : selectedJoint;

  if (!pinReady) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-slate-100 p-5 text-slate-900">
        <form
          onSubmit={(event) => void connect(event)}
          className="w-full max-w-sm space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-xl"
        >
          <div>
            <p className="text-sm font-semibold">MobiRDT remote</p>
            <h1 className="mt-1 text-2xl font-semibold">Connect to your robot</h1>
            <p className="mt-2 text-sm text-slate-600">
              Keep the desktop simulation running. Enter the six-digit PIN printed in
              its backend terminal.
            </p>
          </div>
          <label className="block space-y-1 text-sm font-medium">
            Remote PIN
            <input
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              pattern="[0-9]{6}"
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
              className="w-full rounded-xl border border-slate-300 px-4 py-3 text-lg tracking-[0.3em] outline-none focus:border-slate-500"
              placeholder="000000"
            />
          </label>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <button
            type="submit"
            className="w-full rounded-xl bg-black px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Connect
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-[100dvh] bg-slate-100 pb-8 text-slate-900">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div>
          <h1 className="text-sm font-semibold">MobiRDT remote</h1>
          <p className="text-xs text-slate-500">Robot {ROBOT_ID}</p>
        </div>
        <span
          className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs ${
            connected ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
          }`}
          role="status"
        >
          <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-rose-500'}`} />
          {connected ? 'Connected' : 'Reconnecting'}
        </span>
        <button
          type="button"
          onClick={() => {
            sessionStorage.removeItem('mobirdt-remote-pin');
            setPin('');
            setPinReady(false);
            setConnected(false);
            setError(null);
          }}
          className="ml-2 rounded-lg px-2 py-1 text-xs text-slate-500"
        >
          Change PIN
        </button>
      </header>

      <div className="mx-auto max-w-xl space-y-4 p-3">
        <section className="overflow-hidden rounded-2xl bg-black shadow-md">
          <div className="relative aspect-video">
            {frameUrl ? (
              <img src={frameUrl} alt={`${activeCameraLabel} camera feed`} className="h-full w-full object-contain" />
            ) : (
              <div className="flex h-full items-center justify-center px-6 text-center text-sm text-white/70">
                {frameStatus}
              </div>
            )}
            <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-2 py-1 text-xs text-white">
              {activeCameraLabel}
            </span>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Cameras</h2>
            <span className="text-xs text-slate-500">Select a view</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {CAMERA_FEEDS.map((camera) => (
              <button
                key={camera.id}
                type="button"
                aria-pressed={selectedCamera === camera.id}
                onClick={() => {
                  setSelectedCamera(camera.id);
                  send({ kind: 'select_camera', camera: camera.id });
                }}
                className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium ${
                  selectedCamera === camera.id
                    ? 'bg-black text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {camera.label}
              </button>
            ))}
          </div>
          {selectedCamera === 'security' && (
            <div className="mt-3 flex justify-center gap-2">
              {([
                ['Tilt up', 'tilt', 1],
                ['Pan left', 'pan', 1],
                ['Tilt down', 'tilt', -1],
                ['Pan right', 'pan', -1],
              ] as const).map(([label, axis, direction]) => (
                <button
                  key={label}
                  type="button"
                  aria-label={label}
                  {...holdHandlers(
                    { kind: 'security_hold_start', axis, direction },
                    send,
                  )}
                  className="h-11 min-w-11 rounded-xl bg-slate-100 px-3 text-sm font-medium active:bg-slate-200"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold">Drive</h2>
          <div className="mx-auto grid w-fit grid-cols-3 gap-2">
            <span />
            <button
              type="button"
              aria-label="Drive forward"
              {...holdHandlers({ kind: 'drive', direction: 1 }, send)}
              className="h-14 w-16 rounded-2xl bg-black text-2xl text-white active:bg-slate-700"
            >
              ↑
            </button>
            <span />
            <button
              type="button"
              aria-label="Steer left"
              onClick={() => send({ kind: 'steer', direction: 1 })}
              className="h-14 w-16 rounded-2xl bg-slate-100 text-2xl active:bg-slate-200"
            >
              ←
            </button>
            <button
              type="button"
              aria-label="Emergency stop"
              onClick={() => send({ kind: 'stop' })}
              className="h-14 w-16 rounded-2xl bg-rose-600 text-xs font-bold tracking-wide text-white active:bg-rose-700"
            >
              STOP
            </button>
            <button
              type="button"
              aria-label="Steer right"
              onClick={() => send({ kind: 'steer', direction: -1 })}
              className="h-14 w-16 rounded-2xl bg-slate-100 text-2xl active:bg-slate-200"
            >
              →
            </button>
            <span />
            <button
              type="button"
              aria-label="Drive backward"
              {...holdHandlers({ kind: 'drive', direction: -1 }, send)}
              className="h-14 w-16 rounded-2xl bg-black text-2xl text-white active:bg-slate-700"
            >
              ↓
            </button>
            <span />
          </div>
          <div className="mt-3 flex justify-center gap-2">
            {([
              ['Headlights', 'toggle_headlights'],
              ['Room lights', 'toggle_room_lights'],
              ['LiDAR', 'toggle_lidar'],
            ] as const).map(([label, kind]) => (
              <button
                key={kind}
                type="button"
                onClick={() => send({ kind })}
                className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-medium active:bg-slate-200"
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Arm & gripper</h2>
            <button
              type="button"
              onClick={() => send({ kind: 'reset_home' })}
              className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium"
            >
              Home
            </button>
          </div>
          <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
            {JOINTS.map((joint) => (
              <button
                key={joint}
                type="button"
                aria-pressed={selectedJoint === joint}
                onClick={() => {
                  setSelectedJoint(joint);
                  send({ kind: 'select_joint', joint });
                }}
                className={`h-11 min-w-12 rounded-xl text-sm font-semibold ${
                  selectedJoint === joint ? 'bg-black text-white' : 'bg-slate-100'
                }`}
              >
                {joint}
              </button>
            ))}
          </div>
          <p className="mb-2 text-center text-xs text-slate-500">
            Hold an arrow to move {selectedJoint}
          </p>
          <div className="mx-auto grid w-fit grid-cols-3 gap-2">
            <span />
            <button
              type="button"
              aria-label={`Move ${pitchJoint} up`}
              {...holdHandlers(
                {
                  kind: 'joint_hold_start',
                  joint: pitchJoint,
                  direction: pitchJoint === 'G' || pitchJoint === 'J5' ? 1 : -1,
                },
                send,
              )}
              className="h-12 w-14 rounded-xl bg-slate-100 text-xl active:bg-slate-200"
            >
              ↑
            </button>
            <span />
            <button
              type="button"
              aria-label="Rotate arm left"
              {...holdHandlers({ kind: 'joint_hold_start', joint: 'J1', direction: 1 }, send)}
              className="h-12 w-14 rounded-xl bg-slate-100 text-xl active:bg-slate-200"
            >
              ←
            </button>
            <button
              type="button"
              aria-label={`Move ${selectedJoint} positive`}
              {...holdHandlers({ kind: 'joint_hold_start', joint: selectedJoint, direction: 1 }, send)}
              className="h-12 w-14 rounded-xl bg-black text-lg font-semibold text-white active:bg-slate-700"
            >
              +
            </button>
            <button
              type="button"
              aria-label="Rotate arm right"
              {...holdHandlers({ kind: 'joint_hold_start', joint: 'J1', direction: -1 }, send)}
              className="h-12 w-14 rounded-xl bg-slate-100 text-xl active:bg-slate-200"
            >
              →
            </button>
            <span />
            <button
              type="button"
              aria-label={`Move ${pitchJoint} down`}
              {...holdHandlers(
                {
                  kind: 'joint_hold_start',
                  joint: pitchJoint,
                  direction: pitchJoint === 'G' || pitchJoint === 'J5' ? -1 : 1,
                },
                send,
              )}
              className="h-12 w-14 rounded-xl bg-slate-100 text-xl active:bg-slate-200"
            >
              ↓
            </button>
            <span />
          </div>
          <div className="mt-2 flex justify-center gap-2">
            <button
              type="button"
              aria-label={`Decrease ${selectedJoint}`}
              {...holdHandlers({ kind: 'joint_hold_start', joint: selectedJoint, direction: -1 }, send)}
              className="h-11 w-20 rounded-xl bg-slate-100 text-lg active:bg-slate-200"
            >
              −
            </button>
            <button
              type="button"
              aria-label={`Increase ${selectedJoint}`}
              {...holdHandlers({ kind: 'joint_hold_start', joint: selectedJoint, direction: 1 }, send)}
              className="h-11 w-20 rounded-xl bg-slate-100 text-lg active:bg-slate-200"
            >
              +
            </button>
          </div>
        </section>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      </div>
    </main>
  );
}
