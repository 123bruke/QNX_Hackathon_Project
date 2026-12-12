# MobiRDT

MobiRDT is a browser-based 3D simulation of a mobile manipulator operating in a warehouse.

![MobiRDT warehouse robot simulation](frontend/public/assets/robot-simulation.png)

## Features

- Interactive four-wheel robot and articulated manipulator
- Warehouse environment with movable boxes, collection zones, and floor targets
- Collision-aware robot and arm movement
- Simulated cameras, LiDAR, battery status, and automatic charging
- Keyboard and on-screen remote controls

## Run the frontend

Prerequisites: Node.js and npm.

```powershell
cd frontend
npm install
npm run dev
```

The development server prints the local URL when it starts.

## Validate

```powershell
npm run lint
npm run build
```

## Frontend layout

- `frontend/src/components` - main 3D viewport and remote controls
- `frontend/src/robot` - robot geometry, kinematics, controls, and collision handling
- `frontend/src/warehouse` - warehouse scene, navigation, and object interactions
- `frontend/public` - static frontend assets