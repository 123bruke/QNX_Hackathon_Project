from __future__ import annotations

import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from mobimind.api.routes.control import router as control_router
from mobimind.api.routes.robot_state import router as robot_state_router
from mobimind.api.routes.tasks import router as tasks_router
from mobimind.llm.client import (
    StructuredOutputProvider,
    create_provider_from_environment,
)
from mobimind.llm.structured_output import StructuredTaskInterpreter
from mobimind.schemas.robot import DEFAULT_ROBOT_ID
from mobimind.services.execution.command_gateway import CommandGateway
from mobimind.services.instructions.text_input import TextTaskService
from mobimind.services.robot_state.state_manager import RobotStateManager


def create_app(
    state_manager: RobotStateManager | None = None,
    task_provider: StructuredOutputProvider | None = None,
) -> FastAPI:
    robot_id = os.getenv("MOBIMIND_ROBOT_ID", DEFAULT_ROBOT_ID)
    stale_after_seconds = float(os.getenv("MOBIMIND_STATE_STALE_AFTER_SECONDS", "2"))
    manager = state_manager or RobotStateManager(
        robot_id=robot_id,
        stale_after_seconds=stale_after_seconds,
    )
    command_gateway = CommandGateway(manager.robot_id, manager)
    text_task_service = TextTaskService(
        manager.robot_id,
        StructuredTaskInterpreter(
            task_provider or create_provider_from_environment()
        ),
    )

    app = FastAPI(title="MobiMind Robot State API", version="1.0.0")
    origins = [
        origin.strip()
        for origin in os.getenv(
            "MOBIMIND_FRONTEND_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000",
        ).split(",")
        if origin.strip()
    ]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )
    app.state.robot_state_manager = manager
    app.state.command_gateway = command_gateway
    app.state.text_task_service = text_task_service
    app.include_router(robot_state_router)
    app.include_router(control_router)
    app.include_router(tasks_router)

    @app.get("/healthz")
    def health() -> dict[str, str]:
        return {"status": "ok", "robotId": manager.robot_id}

    return app


app = create_app()