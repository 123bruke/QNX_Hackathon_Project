<img width="770" height="206" alt="Screenshot 2026-12-15 133228" src="https://github.com/user-attachments/assets/42d2d828-5534-4b93-af13-c7a5abbff6c6" />
<img width="227" height="130" alt="Screenshot 2026-12-15 133314" src="https://github.com/user-attachments/assets/9b95ba86-2b5f-4223-b2ce-dcb86bb94acf" />

<img width="227" height="130" alt="Screenshot 2026-12-15 133314" src="https://github.com/user-attachments/assets/30979655-3e49-4580-a954-510f5ac74398" />
<img width="1902" height="896" alt="Screenshot 2026-12-15 133418" src="https://github.com/user-attachments/assets/a89ea9a5-e6a0-4d0b-86c0-036eedfa0a2f" />
<img width="1892" height="861" alt="Screenshot 2026-12-15 133513" src="https://github.com/user-attachments/assets/786e2074-0a1c-45dc-b33b-af1ffa0e794f" />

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
