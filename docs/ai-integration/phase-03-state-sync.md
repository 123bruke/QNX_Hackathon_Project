# Phase 3: Typed Contracts and Robot-State Synchronization

## Scope and architecture decision

Phase 2's architecture document and implementation notes were empty, and no architecture decision records were present when this phase began. This phase therefore records a narrow protocol choice rather than treating an undocumented decision as established: the browser sends bounded HTTP `POST` state snapshots, and clients query the latest accepted snapshot with HTTP `GET`. This is sufficient for state monitoring, is simpler to validate and test than a WebSocket for this first connection, and leaves room for a later event stream.

The backend is a local FastAPI process using Pydantic v2. State is held in process memory only. The frontend remains the authoritative owner of simulation state; the backend receives observations and cannot command the robot in this phase.

## Contract

The TypeScript definitions and serializer are in `frontend/src/contracts/robotState.ts`; matching Pydantic v2 models are in `backend/src/mobimind/schemas/robot.py`. JSON uses camelCase names and `schemaVersion: "1.0"`. Both sides reject unsupported schema versions and non-finite numeric state. The receiver also rejects extra fields and enforces the limits present in the simulation.

| Contract type | Data |
|---|---|
| `StateUpdateMessage` | `schemaVersion`, configured `robotId`, per-page `sourceSessionId`, UTC ISO timestamp, monotonically increasing `sequenceNumber`, and `RobotState` |
| `RobotPose` | Warehouse `x` and `z` in metres, heading in radians (zero faces +Z), and cumulative wheel spin in radians |
| `VehicleState` | Applied drive input `-1/0/1`, measured simulated translation speed in m/s, and actual steering angle in radians |
| `ArmState` | Current simulated J1-J5 joint positions in radians and whether joints are still moving toward the selected target |
| `GripperState` | Current G opening ratio and held object ID/kind; the ID and kind are explicitly `null` when not holding an object |
| `BatteryState` | Simulated percentage, standard/eco mode, charging/depleted flags, and the simulation's runtime/charge estimates |
| `SensorState` | LiDAR enabled state, configured 11 m/72-ray sweep, selected virtual camera feed, and explicit `cameraFrameCaptureAvailable: false` |
| `RobotMode` | `manual` or `auto_charge`, derived from the existing `autoChargeActive` state |
| `WorldState` | Plain JSON for live box/ball positions and attributes, plus collision obstacle bounds; no Three.js objects or meshes |

Unavailable physical telemetry is not fabricated: values describe the local simulation only. The UI does not currently export camera pixels, so frame capture is explicitly false. World objects and obstacles use the simulation's current IDs, dimensions, and coordinates. Ball radius comes from `BALL_RADIUS`; wheel movement and arm values are read from the active simulation variables.

Example request (shortened world arrays):

```json
{
  "schemaVersion": "1.0",
  "robotId": "mobirdt-sim-01",
  "sourceSessionId": "browser-session-id",
  "timestamp": "2026-12-12T16:00:00.000Z",
  "sequenceNumber": 1,
  "state": {
    "pose": {
      "x": -2.2,
      "z": 3.8,
      "headingRad": 2.953,
      "wheelSpinRad": 0
    },
    "vehicle": {
      "driveInput": 0,
      "speedMps": 0,
      "steeringAngleRad": 0
    },
    "arm": {
      "jointPositionsRad": {
        "J1": 0,
        "J2": 0,
        "J3": 0,
        "J4": 0,
        "J5": 0
      },
      "moving": false
    },
    "gripper": {
      "openingRatio": 0.65,
      "heldObjectId": null,
      "heldObjectKind": null
    },
    "battery": {
      "percent": 100,
      "powerMode": "std",
      "charging": false,
      "depleted": false,
      "remainingRuntimeSec": 11520,
      "chargeRemainingSec": 0
    },
    "sensors": {
      "lidarEnabled": true,
      "lidarMaxRangeM": 11,
      "lidarRayCount": 72,
      "activeCameraFeed": "front",
      "cameraFrameCaptureAvailable": false
    },
    "mode": "manual",
    "world": {
      "objects": [],
      "obstacles": []
    }
  }
}
```

The pose, joint, and battery values above represent the simulation's configured home state. A live message includes the current object and obstacle arrays.

## Communication flow and state ownership

1. `RobotViewport` continues to own the mutable Three.js scene, `robotPose`, `currentJoints`, boxes, balls, and collision obstacle list. React `stateRef` remains the current source for UI-controlled motion, battery, LiDAR, camera, and auto-charge state.
2. A 500 ms interval (configurable and clamped to 250-5000 ms) serializes those existing values into a plain JSON snapshot. It also runs while the renderer's animation loop is idle. If a request is still in flight, that interval is skipped rather than queued, so the next attempt sends a fresh snapshot.
3. The frontend POSTs to `http://127.0.0.1:8000/api/v1/robots/{robotId}/state`. The accepted response must echo the robot ID and sequence number.
4. FastAPI validates the body, checks the configured robot ID, schema version, timestamp, and monotonic sequence, then stores the newest snapshot in process memory.
5. `GET /api/v1/robots/{robotId}/state` returns the current message only while fresh. Initial state is `disconnected`; a state older than two seconds is `stale` and the response's `message` is `null`, while age and last accepted sequence remain available.

The backend does not send movement commands and does not mutate frontend state. Manual controls, rendering, collision handling, battery calculations, and simulation behavior continue to run locally without a backend. The compact status badge in the viewport reflects the most recent POST acknowledgement or error.

## Endpoints and freshness behavior

| Method and path | Behavior |
|---|---|
| `POST /api/v1/robots/{robotId}/state` | Accept a state update; returns HTTP 202 and an acknowledgement |
| `GET /api/v1/robots/{robotId}/state` | Returns `connected`, `stale`, or `disconnected`, age, last receipt, sequence, and the message only when current |
| `GET /healthz` | Reports that the API process is responding and its configured robot ID |

- Duplicate and lower sequence numbers for the same source session are rejected with HTTP 409.
- A new browser session cannot take over while the previous publisher has fresh state. It may reconnect after the prior state exceeds the two-second stale timeout.
- Timestamps must include a timezone, cannot be more than 10 seconds old, and cannot be more than five seconds in the future.
- Schema/type/range errors are rejected with HTTP 422; unknown path robot IDs return 404; a mismatched robot ID in the body returns 409.
- The frontend retries on the next bounded interval after network errors and reports `disconnected`. Successful acknowledgements restore `connected`; rejected payloads or acknowledgements report `error`.
- The request timeout is 1.5 seconds. Updates themselves serve as the heartbeat; there is no separate heartbeat message.
- The server uses a lock around state acceptance and returns no stale cached message as if it were current.

## Local configuration and run commands

Frontend Vite variables:

- `VITE_MOBIMIND_API_URL` — API origin; defaults to `http://127.0.0.1:8000`.
- `VITE_MOBIMIND_ROBOT_ID` — robot ID; defaults to `mobirdt-sim-01`.
- `VITE_MOBIMIND_STATE_SYNC_INTERVAL_MS` — requested publication interval; defaults to 500 ms and is clamped to 250-5000 ms.

Backend variables:

- `MOBIMIND_ROBOT_ID` — expected robot ID; defaults to `mobirdt-sim-01`.
- `MOBIMIND_STATE_STALE_AFTER_SECONDS` — freshness threshold; defaults to 2 seconds.
- `MOBIMIND_FRONTEND_ORIGINS` — comma-separated CORS origins; defaults to localhost and 127.0.0.1 on port 3000.

From `backend/`, run `python -m uvicorn mobimind.main:app --app-dir src --host 127.0.0.1 --port 8000`. From `frontend/`, run `npm run dev`. The backend dependencies and pytest configuration are declared in `backend/pyproject.toml`.

## Verification and limitations

Validation:

- From `frontend/`, `npm run lint` — passed; the repository's lint script runs `tsc --noEmit`.
- From `frontend/`, `npm run build` — passed. Vite still reports the `__dirname` config-loader warning and a large minified chunk warning (942.09 kB).
- From `frontend/`, `.\node_modules\.bin\tsx.cmd --test` with all `src/**/*.test.ts` files — 28 passed, zero failed, including the existing robot simulation tests.
- From `backend/`, `python -m pytest` — six passed. Tests cover valid state reception/query, optional held-object values, invalid fields and schema, ID/version checks, duplicate/out-of-order messages, stale/disconnected state, reconnect, timestamp age, and health.

The cross-language smoke check serialized the initialized TypeScript simulation and posted its live 16-object state through FastAPI; POST returned 202 and GET returned `connected`.

The Pylance syntax-check service timed out during validation; the backend files were nevertheless imported and executed by the passing pytest run. Dependencies were already available in the environment, so no install was run.

This is a local in-memory monitoring receiver, not durable storage or a production service. State is lost on backend restart; no authentication or TLS is configured; no camera image is transported; and there is no inbound command API, task control, or hardware telemetry. Those are outside Phase 3.
