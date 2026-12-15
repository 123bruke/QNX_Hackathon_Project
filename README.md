<img width="770" height="206" alt="Screenshot 2026-12-15 133228" src="https://github.com/user-attachments/assets/42d2d828-5534-4b93-af13-c7a5abbff6c6" />
<img width="227" height="130" alt="Screenshot 2026-12-15 133314" src="https://github.com/user-attachments/assets/9b95ba86-2b5f-4223-b2ce-dcb86bb94acf" />

<img width="227" height="130" alt="Screenshot 2026-12-15 133314" src="https://github.com/user-attachments/assets/30979655-3e49-4580-a954-510f5ac74398" />
<img width="1902" height="896" alt="Screenshot 2026-12-15 133418" src="https://github.com/user-attachments/assets/a89ea9a5-e6a0-4d0b-86c0-036eedfa0a2f" />
<img width="1892" height="861" alt="Screenshot 2026-12-15 133513" src="https://github.com/user-attachments/assets/786e2074-0a1c-45dc-b33b-af1ffa0e794f" />


![MobiRDT warehouse robot simulation](frontend/public/assets/robot-simulation.png)
# MobiRDT — AI-Powered Autonomous Robotic Digital Twin

### QNX Global Hackathon 2026 | Robotics, Artificial Intelligence & Autonomous Systems

**MobiRDT** is an AI-powered robotic digital twin that integrates 3D robotics simulation, multi-agent artificial intelligence, computer vision, autonomous decision-making, and robotic control into a unified interactive environment.

The system supports two operational modes: **Human Manual Control** and **AI Autonomous Control**. It combines environmental perception, object detection, tracking, agent communication, memory, and robotic task execution to simulate intelligent robotic operations in a realistic 3D world.

**Developed independently as a QNX Global Hackathon project.**

---

## Project Overview

MobiRDT explores how modern AI systems can interact with robotic environments through intelligent perception, communication, and autonomous decision-making.

Rather than building only a static 3D robot visualization, the project integrates multiple AI components into a coordinated robotic simulation.

The robot can receive human commands, process environmental information through its vision system, coordinate decisions through specialized AI agents, and execute tasks through its robotic control system.

## Core Features

### 1. Human Manual & AI Autonomous Control

The system provides two primary control modes:

- **Manual Mode:** A human operator directly controls the robot.
- **Autonomous Mode:** The AI system processes information, makes decisions, and performs robotic tasks.

This architecture provides flexibility between direct human intervention and AI-driven operation.

### 2. Multi-Camera Computer Vision System

The environment integrates a 12-camera vision system designed for environmental observation and visual understanding.

Key capabilities include:

- Multi-camera environmental observation.
- Object detection using YOLO.
- Object tracking using ByteTrack.
- Visual information processing.
- Object movement and activity monitoring.
- Camera-based environmental awareness.

### 3. Multi-Agent AI Architecture

MobiRDT uses a multi-agent architecture to distribute different responsibilities across specialized AI agents.

The agents communicate and exchange information to coordinate operations and support decision-making.

The architecture is designed around:

- Agent-to-agent communication.
- Information exchange.
- Task coordination.
- Decision-making workflows.
- Context sharing.
- Memory-supported operations.

LangGraph and MCP are part of the agentic AI architecture.

### 4. Memory and Previous Experience

The system incorporates memory and information-sharing mechanisms to maintain context from previous activities.

This supports:

- Accessing previously stored information.
- Sharing relevant information between agents.
- Using historical context during decision-making.
- Supporting more consistent task execution.

This should be understood as memory-supported decision-making, not yet a claim of fully autonomous continual learning.

### 5. 8-Axis Robotic Manipulator

MobiRDT includes an integrated 8-axis robotic manipulator.

The robotic arm is designed to support more complex interactions within the simulated environment.

Its integration connects robotic movement and control with the broader AI-driven system.

### 6. Realistic 3D Digital Twin Environment

The project includes an interactive 3D environment built to represent a robotic working environment.

The simulated environment incorporates:

- Robotic components and movement.
- Multiple camera systems.
- Environmental sensors.
- Lighting systems.
- Charging stations.
- Interactive control components.
- Robot status and environmental visualization.

The objective is to bring the robot, its environment, and its AI capabilities together in one interactive digital world.

### 7. Multilingual Interaction

The system supports communication through multiple major languages, allowing users to interact with the AI system using different languages.

---

## System Architecture

The system connects the robotic simulation, perception pipeline, AI agents, memory, and control mechanisms.

```mermaid
flowchart TD
    A[Human Operator] --> B[Control Interface]
    B --> C[Manual Control]
    B --> D[AI Autonomous System]

    E[3D Digital Twin Environment] --> F[12-Camera Vision System]
    F --> G[YOLO Object Detection]
    G --> H[ByteTrack Object Tracking]

    H --> I[AI Agent Architecture]
    D --> I

    I --> J[LangGraph Agent Coordination]
    J <--> K[MCP Communication]
    J <--> L[Memory and Information Sharing]

    J --> M[Decision Making]
    M --> N[Robot Control System]
    N --> O[8-Axis Robotic Manipulator]

    O --> E
    N --> P[Task Execution]
    P --> E
```

## Technology Stack

| Component | Technologies |
|---|---|
| Frontend | React |
| 3D Simulation | Three.js |
| AI Backend | Python |
| Agent Orchestration | LangGraph |
| Agent Communication | MCP |
| Object Detection | YOLO |
| Object Tracking | ByteTrack |
| Computer Vision | OpenCV |
| Robotics | Robotic Manipulation and Control |
| Learning Research | Reinforcement Learning |

## Project Structure

The repository contains the implementation of the robotic environment, AI components, and supporting system integrations.

For the exact directory structure, refer to the project folders in this repository.

## Installation and Execution

### Prerequisites

- Python 3.11 or compatible version.
- Node.js and npm.
- Git.
- Required Python and JavaScript dependencies.
- QNX SDP 8.0 development environment for any QNX-targeted components.

### Clone the Repository

```bash
git clone https://github.com/123bruke/QNX_Hackathon_Project.git

cd QNX_Hackathon_Project
```

### Install Dependencies

Install the frontend and backend dependencies according to their respective project directories and dependency files.

For example, where applicable:

```bash
npm install
```

```bash
pip install -r requirements.txt
```

### Run the Application

Start the frontend and backend using the commands provided by their respective project configurations.

**Note:** Exact execution commands depend on the repository's actual folder structure and configuration.

## QNX Global Hackathon 2026

MobiRDT was developed in the context of the QNX Global Hackathon 2026, which encourages developers to explore real-time systems, robotics, embedded software, and intelligent applications using QNX Software Development Platform 8.0.

Official hackathon information:

https://qnx.devpost.com/

QNX developer resources:

https://qnx.software/en/developers

**QNX integration evidence:** Refer to the QNX-specific source files, build configurations, target environment, and demonstration included in the repository. The exact QNX 8.0 target and toolchain should be documented here once verified. The 3D simulation and AI integration should not be confused with native QNX execution unless they have been tested on that platform.

## Development Challenges

One of the main challenges was integrating computer vision, robotic simulation, agent communication, and autonomous decision-making into one coordinated system.

Another challenge was model training and fine-tuning. Due to the limited development time available during the hackathon, the training process used a relatively small dataset.

The core system integrations have been implemented, but improving model accuracy, detection reliability, and autonomous decision-making remains an important area for further development.

## Future Improvements

- Expand the training datasets.
- Improve YOLO model accuracy through additional fine-tuning.
- Improve multi-camera detection and tracking reliability.
- Enhance autonomous robotic decision-making.
- Improve agent coordination and communication.
- Develop more advanced robotic manipulation capabilities.
- Strengthen memory and experience-based decision-making.
- Further integrate and validate QNX 8.0 components.
- Improve real-time performance and system reliability.

## Project Demonstration

**Demo Video:** 

[Insert your public YouTube demonstration link here]

**Source Code:**

https://github.com/123bruke/QNX_Hackathon_Project

## Developer

**Biruk Ahmye**

AI/ML Engineer & Full-Stack Developer

This project was independently designed and developed, covering the robotic simulation environment, AI integration, computer vision pipeline, multi-agent architecture, and robotic control systems.

## Acknowledgements

Thanks to the QNX team for organizing the QNX Global Hackathon 2026 and providing an opportunity for developers to explore robotics, embedded systems, and real-time software engineering.

---

**MobiRDT — Connecting Robotics, Computer Vision, and Agentic AI in One Intelligent Digital Twin.**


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
