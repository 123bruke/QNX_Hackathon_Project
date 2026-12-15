from __future__ import annotations

import os
import logging
import re
import secrets

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from mobimind.adapters.speech.stt_provider import (
    SpeechToTextProvider,
    create_stt_provider,
)
from mobimind.adapters.speech.tts_provider import (
    TextToSpeechProvider,
    create_tts_provider,
)
from mobimind.adapters.speech.language_detection_provider import (
    LanguageDetectionProvider,
    create_language_detection_provider,
)
from mobimind.adapters.speech.translation_provider import (
    TranslationProvider,
    create_translation_providers,
)
from mobimind.api.routes.control import router as control_router
from mobimind.api.routes.remote_control import router as remote_control_router
from mobimind.api.routes.navigation import router as navigation_router
from mobimind.api.routes.camera_frames import router as camera_frames_router
from mobimind.api.routes.robot_state import router as robot_state_router
from mobimind.api.routes.speech import router as speech_router
from mobimind.api.routes.tasks import router as tasks_router
from mobimind.core.config import (
    LanguageSettings,
    SpeechToTextSettings,
    TextToSpeechSettings,
    load_language_settings,
    load_speech_settings,
    load_tts_settings,
)
from mobimind.llm.client import (
    StructuredOutputProvider,
    create_provider_from_environment,
)
from mobimind.llm.structured_output import StructuredTaskInterpreter
from mobimind.schemas.robot import DEFAULT_ROBOT_ID
from mobimind.services.execution.command_gateway import CommandGateway
from mobimind.services.instructions.normalization import (
    InstructionNormalizationService,
)
from mobimind.services.instructions.text_input import TextTaskService
from mobimind.services.robot_state.state_manager import RobotStateManager
from mobimind.services.camera_frames import CameraFrameReceiver
from mobimind.services.remote_control import RemoteControlRelay
from mobimind.services.object_detection import (
    DEFAULT_YOLO_CONFIDENCE_THRESHOLD,
    ObjectDetectionProvider,
    ObjectDetectionService,
    YoloObjectDetectionProvider,
)
from mobimind.services.tracking import ByteTrackTrackingService
from mobimind.services.navigation import AckermannNavigationService
from mobimind.services.arm_manipulation import ArmManipulationService
from mobimind.services.energy_management import BatteryEnergyManager
from mobimind.services.orchestration import AgenticTaskOrchestrator
from mobimind.orchestration.graph import MobiMindWorkflowGraph
from mobimind.api.routes.manipulation import router as manipulation_router
from mobimind.api.routes.energy import router as energy_router
from mobimind.api.routes.orchestration import router as orchestration_router
from mobimind.services.speech.language_detection import LanguageDetectionService
from mobimind.services.speech.transcription import SpeechTranscriptionService
from mobimind.services.speech.translation import InstructionTranslationService
from mobimind.services.speech.synthesis import SpeechSynthesisService

logger = logging.getLogger(__name__)
_generated_remote_control_pin: str | None = None


def _remote_control_pin() -> str:
    global _generated_remote_control_pin
    configured_pin = os.getenv("MOBIMIND_REMOTE_CONTROL_PIN", "").strip()
    if configured_pin:
        if re.fullmatch(r"\d{6}", configured_pin) is None:
            raise ValueError("MOBIMIND_REMOTE_CONTROL_PIN must contain exactly six digits")
        return configured_pin
    if _generated_remote_control_pin is None:
        _generated_remote_control_pin = f"{secrets.randbelow(900000) + 100000}"
        logger.warning(
            "Android remote-control PIN: %s (enter this in the phone remote page)",
            _generated_remote_control_pin,
        )
    return _generated_remote_control_pin


def _build_normalizer(
    settings: LanguageSettings,
    detection_provider: LanguageDetectionProvider | None,
    translation_provider: TranslationProvider | None,
    fallback_translation_provider: TranslationProvider | None,
) -> InstructionNormalizationService:
    primary, fallback = create_translation_providers(settings)
    return InstructionNormalizationService(
        LanguageDetectionService(
            detection_provider or create_language_detection_provider(settings)
        ),
        InstructionTranslationService(
            translation_provider or primary,
            fallback_translation_provider
            if fallback_translation_provider is not None
            else fallback,
        ),
        settings,
    )


def create_app(
    state_manager: RobotStateManager | None = None,
    task_provider: StructuredOutputProvider | None = None,
    stt_provider: SpeechToTextProvider | None = None,
    speech_settings: SpeechToTextSettings | None = None,
    language_settings: LanguageSettings | None = None,
    language_detection_provider: LanguageDetectionProvider | None = None,
    translation_provider: TranslationProvider | None = None,
    fallback_translation_provider: TranslationProvider | None = None,
    normalizer: InstructionNormalizationService | None = None,
    tts_provider: TextToSpeechProvider | None = None,
    tts_settings: TextToSpeechSettings | None = None,
    detection_provider: ObjectDetectionProvider | None = None,
) -> FastAPI:
    robot_id = os.getenv("MOBIMIND_ROBOT_ID", DEFAULT_ROBOT_ID)
    stale_after_seconds = float(os.getenv("MOBIMIND_STATE_STALE_AFTER_SECONDS", "2"))
    manager = state_manager or RobotStateManager(
        robot_id=robot_id,
        stale_after_seconds=stale_after_seconds,
    )
    command_gateway = CommandGateway(manager.robot_id, manager)
    detector = detection_provider or YoloObjectDetectionProvider(
        weights_path=os.getenv("MOBIMIND_YOLO_WEIGHTS"),
        device=os.getenv("MOBIMIND_YOLO_DEVICE", "cpu"),
        image_size=int(os.getenv("MOBIMIND_YOLO_IMAGE_SIZE", "640")),
        confidence_threshold=float(
            os.getenv(
                "MOBIMIND_YOLO_CONFIDENCE",
                str(DEFAULT_YOLO_CONFIDENCE_THRESHOLD),
            )
        ),
        cache_dir=os.getenv("MOBIMIND_YOLO_CACHE"),
    )
    tracking_service = ByteTrackTrackingService(
        lost_frames=int(os.getenv("MOBIMIND_TRACK_LOST_FRAMES", "5")),
        stale_seconds=float(os.getenv("MOBIMIND_TRACK_STALE_SECONDS", "1")),
    )
    detection_service = ObjectDetectionService(
        detector,
        robot_id=manager.robot_id,
        tracking_service=tracking_service,
        max_frames=int(os.getenv("MOBIMIND_DETECTION_QUEUE_MAX", "4")),
        stale_after_seconds=float(
            os.getenv("MOBIMIND_DETECTION_STALE_SECONDS", "10")
        ),
        confidence_threshold=float(
            os.getenv(
                "MOBIMIND_YOLO_CONFIDENCE",
                str(DEFAULT_YOLO_CONFIDENCE_THRESHOLD),
            )
        ),
    )
    camera_frame_receiver = CameraFrameReceiver(
        robot_id=manager.robot_id,
        detection_service=detection_service,
    )
    manager.tracking_provider = tracking_service
    navigation_service = AckermannNavigationService(
        robot_id=manager.robot_id,
        gateway=command_gateway,
        state_manager=manager,
        tracking_service=tracking_service,
    )
    manipulation_service = ArmManipulationService(
        robot_id=manager.robot_id,
        gateway=command_gateway,
        state_manager=manager,
        navigation_service=navigation_service,
    )
    energy_manager = BatteryEnergyManager(
        robot_id=manager.robot_id,
        gateway=command_gateway,
        state_manager=manager,
        navigation_service=navigation_service,
        manipulation_service=manipulation_service,
        task_service=None,
    )
    language_settings = language_settings or load_language_settings()
    normalizer = normalizer or _build_normalizer(
        language_settings,
        language_detection_provider,
        translation_provider,
        fallback_translation_provider,
    )
    text_task_service = TextTaskService(
        manager.robot_id,
        StructuredTaskInterpreter(
            task_provider or create_provider_from_environment()
        ),
        normalizer=normalizer,
    )
    orchestrator = AgenticTaskOrchestrator(
        robot_id=manager.robot_id,
        task_service=text_task_service,
        state_manager=manager,
        gateway=command_gateway,
        navigation_service=navigation_service,
        manipulation_service=manipulation_service,
        energy_manager=energy_manager,
        detection_service=detection_service,
        tracking_service=tracking_service,
    )
    workflow_graph = MobiMindWorkflowGraph(orchestrator)
    stt_settings = speech_settings or load_speech_settings()
    speech_transcription_service = SpeechTranscriptionService(
        stt_provider or create_stt_provider(stt_settings),
        stt_settings,
        normalizer,
    )
    tts_settings = tts_settings or load_tts_settings()
    speech_synthesis_service = SpeechSynthesisService(
        tts_provider or create_tts_provider(tts_settings),
        tts_settings,
        normalizer.translation_service,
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
    app.state.remote_control_pin = _remote_control_pin()
    app.state.remote_control_relay = RemoteControlRelay()
    app.state.camera_frame_receiver = camera_frame_receiver
    app.state.object_detection_service = detection_service
    app.state.tracking_service = tracking_service
    app.state.navigation_service = navigation_service
    app.state.manipulation_service = manipulation_service
    app.state.energy_manager = energy_manager
    app.state.text_task_service = text_task_service
    app.state.orchestrator = orchestrator
    app.state.workflow_graph = workflow_graph
    app.state.instruction_normalizer = normalizer
    app.state.speech_transcription_service = speech_transcription_service
    app.state.speech_synthesis_service = speech_synthesis_service
    app.include_router(robot_state_router)
    app.include_router(control_router)
    app.include_router(remote_control_router)
    app.include_router(camera_frames_router)
    app.include_router(navigation_router)
    app.include_router(manipulation_router)
    app.include_router(energy_router)
    app.include_router(orchestration_router)
    app.include_router(tasks_router)
    app.include_router(speech_router)

    @app.get("/healthz")
    def health() -> dict[str, str]:
        return {"status": "ok", "robotId": manager.robot_id}

    return app


app = create_app()