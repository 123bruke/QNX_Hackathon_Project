<img width="1222" height="437" alt="Screenshot 2026-12-14 165706" src="https://github.com/user-attachments/assets/db5743f7-f28d-4fe1-b3c9-8f3aa53feba1" />
# MobiRDT

MobiRDT is a browser-based 3D simulation of a mobile manipulator operating in a warehouse.

![MobiRDT warehouse robot simulation](frontend/public/assets/robot-simulation.png)

## Features

- Interactive four-wheel robot and articulated manipulator
- Warehouse envir
onment with movable boxes, collection zones, and floor targets
- Collision-aware robot and arm movement
- Simulated cameras, LiDAR, battery status, and automatic charging
- Keyboard and on-screen remote controls

## Run the frontend<img width="1897" height="897" alt="Screenshot 2026-12-15 124157" src="https://github.com/user-attachments/assets/faa5eff5-88a7-4215-8a2f-3ddfce2d35cb" />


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
