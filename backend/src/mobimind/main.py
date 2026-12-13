from __future__ import annotations

import os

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
from mobimind.services.speech.language_detection import LanguageDetectionService
from mobimind.services.speech.transcription import SpeechTranscriptionService
from mobimind.services.speech.translation import InstructionTranslationService
from mobimind.services.speech.synthesis import SpeechSynthesisService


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
) -> FastAPI:
    robot_id = os.getenv("MOBIMIND_ROBOT_ID", DEFAULT_ROBOT_ID)
    stale_after_seconds = float(os.getenv("MOBIMIND_STATE_STALE_AFTER_SECONDS", "2"))
    manager = state_manager or RobotStateManager(
        robot_id=robot_id,
        stale_after_seconds=stale_after_seconds,
    )
    command_gateway = CommandGateway(manager.robot_id, manager)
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
    app.state.text_task_service = text_task_service
    app.state.instruction_normalizer = normalizer
    app.state.speech_transcription_service = speech_transcription_service
    app.state.speech_synthesis_service = speech_synthesis_service
    app.include_router(robot_state_router)
    app.include_router(control_router)
    app.include_router(tasks_router)
    app.include_router(speech_router)

    @app.get("/healthz")
    def health() -> dict[str, str]:
        return {"status": "ok", "robotId": manager.robot_id}

    return app


app = create_app()