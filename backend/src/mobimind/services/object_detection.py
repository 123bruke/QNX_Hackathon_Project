from __future__ import annotations

import ast
import json
import logging
import os
from collections import deque
from datetime import datetime, timedelta, timezone
from threading import Lock, Thread
from time import perf_counter
from typing import Deque, Protocol


logger = logging.getLogger(__name__)

DEFAULT_YOLO_CONFIDENCE_THRESHOLD = 0.2

COCO_CLASS_NAMES = (
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train",
    "truck", "boat", "traffic light", "fire hydrant", "stop sign",
    "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep",
    "cow", "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella",
    "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard",
    "sports ball", "kite", "baseball bat", "baseball glove", "skateboard",
    "surfboard", "tennis racket", "bottle", "wine glass", "cup", "fork",
    "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair",
    "couch", "potted plant", "bed", "dining table", "toilet", "tv",
    "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave",
    "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase",
    "scissors", "teddy bear", "hair drier", "toothbrush",
)


class ObjectDetectionProvider(Protocol):
    model_name: str
    model_version: str

    def detect(self, payload: bytes, image_format: str) -> tuple[list[dict[str, object]], float]:
        """Return raw detections and inference duration milliseconds."""


class YoloObjectDetectionProvider:
    model_name = "YOLOv8n"
    model_version = "COCO-2023"

    def __init__(
        self,
        weights_path: str | None = None,
        device: str | None = None,
        image_size: int = 640,
        confidence_threshold: float = DEFAULT_YOLO_CONFIDENCE_THRESHOLD,
        cache_dir: str | None = None,
    ) -> None:
        self.weights_path = weights_path or os.getenv(
            "MOBIMIND_YOLO_WEIGHTS",
            "D:\\MobiMindModels\\yolov8n.onnx",
        )
        self.device = device or os.getenv("MOBIMIND_YOLO_DEVICE", "cpu")
        self.image_size = int(os.getenv("MOBIMIND_YOLO_IMAGE_SIZE", str(image_size)))
        self.confidence_threshold = float(
            os.getenv("MOBIMIND_YOLO_CONFIDENCE", str(confidence_threshold))
        )
        self.cache_dir = cache_dir or os.getenv(
            "MOBIMIND_YOLO_CACHE",
            "D:\\MobiMindCache",
        )
        os.makedirs(self.cache_dir, exist_ok=True)
        self._model = None
        self._class_names = COCO_CLASS_NAMES
        self._lock = Lock()

    def load(self) -> None:
        if self._model is not None:
            return
        with self._lock:
            if self._model is not None:
                return
            if not os.path.isfile(self.weights_path):
                raise FileNotFoundError(
                    f"YOLO weights are missing: {self.weights_path}"
                )
            try:
                import onnxruntime as ort
            except ImportError as error:
                raise RuntimeError(
                    "ONNX Runtime YOLO runtime is not installed"
                ) from error
            providers = (
                ["CUDAExecutionProvider", "CPUExecutionProvider"]
                if self.device.lower() != "cpu"
                else ["CPUExecutionProvider"]
            )
            model = ort.InferenceSession(
                self.weights_path,
                providers=providers,
            )
            self._class_names = self._read_class_names(model)
            if self._class_names != COCO_CLASS_NAMES:
                self.model_version = "custom"
            self._model = model

    @staticmethod
    def _read_class_names(model) -> tuple[str, ...]:
        raw_names = model.get_modelmeta().custom_metadata_map.get("names")
        if raw_names is None:
            return COCO_CLASS_NAMES
        try:
            names = json.loads(raw_names)
        except json.JSONDecodeError:
            try:
                names = ast.literal_eval(raw_names)
            except (SyntaxError, ValueError) as error:
                raise ValueError("YOLO model metadata contains invalid class names") from error
        if isinstance(names, dict):
            try:
                ordered_names = [
                    names[str(index)] if str(index) in names else names[index]
                    for index in range(len(names))
                ]
            except KeyError as error:
                raise ValueError(
                    "YOLO model class names must use consecutive indexes"
                ) from error
        elif isinstance(names, list):
            ordered_names = names
        else:
            raise ValueError("YOLO model metadata class names must be a list or index map")
        if not ordered_names or not all(isinstance(name, str) for name in ordered_names):
            raise ValueError("YOLO model metadata contains invalid class names")
        return tuple(ordered_names)

    def detect(self, payload: bytes, image_format: str) -> tuple[list[dict[str, object]], float]:
        self.load()
        import io

        import numpy as np
        from PIL import Image

        image = Image.open(io.BytesIO(payload)).convert("RGB")
        original_width, original_height = image.size
        scale = min(
            self.image_size / original_width,
            self.image_size / original_height,
        )
        resized_width = max(1, round(original_width * scale))
        resized_height = max(1, round(original_height * scale))
        resized = image.resize(
            (resized_width, resized_height),
            Image.Resampling.BILINEAR,
        )
        pad_x = (self.image_size - resized_width) // 2
        pad_y = (self.image_size - resized_height) // 2
        letterboxed = Image.new("RGB", (self.image_size, self.image_size), (114, 114, 114))
        letterboxed.paste(resized, (pad_x, pad_y))
        array = np.asarray(letterboxed, dtype=np.float32) / 255.0
        array = np.transpose(array, (2, 0, 1))[None, :, :, :]
        started = perf_counter()
        inputs = {self._model.get_inputs()[0].name: array}
        outputs = self._model.run(None, inputs)
        duration_ms = (perf_counter() - started) * 1000.0
        detections: list[dict[str, object]] = []
        if not outputs:
            return detections, duration_ms
        predictions = np.asarray(outputs[0])
        if predictions.ndim == 3:
            predictions = predictions[0]
        if predictions.ndim == 1:
            predictions = predictions[None, :]
        feature_count = len(self._class_names) + 4
        if abs(predictions.shape[0] - feature_count) < abs(
            predictions.shape[1] - feature_count
        ):
            predictions = predictions.transpose(1, 0)
        candidates: list[dict[str, object]] = []
        scale_x = resized_width / original_width
        scale_y = resized_height / original_height
        for prediction in predictions:
            if len(prediction) < 5:
                continue
            cx, cy, w, h = (float(value) for value in prediction[:4])
            scores = prediction[4:]
            class_id = int(np.argmax(scores))
            confidence = float(scores[class_id])
            if confidence < self.confidence_threshold:
                continue
            x_min = (cx - w / 2 - pad_x) / scale_x
            y_min = (cy - h / 2 - pad_y) / scale_y
            x_max = (cx + w / 2 - pad_x) / scale_x
            y_max = (cy + h / 2 - pad_y) / scale_y
            x_min = max(0.0, min(x_min, float(original_width)))
            y_min = max(0.0, min(y_min, float(original_height)))
            x_max = max(0.0, min(x_max, float(original_width)))
            y_max = max(0.0, min(y_max, float(original_height)))
            if x_max <= x_min or y_max <= y_min:
                continue
            candidates.append(
                {
                    "classId": class_id,
                    "objectClass": (
                        self._class_names[class_id]
                        if class_id < len(self._class_names)
                        else f"class-{class_id}"
                    ),
                    "confidence": confidence,
                    "bbox": {
                        "xMin": x_min,
                        "yMin": y_min,
                        "xMax": x_max,
                        "yMax": y_max,
                    },
                }
            )
        candidates.sort(key=lambda item: float(item["confidence"]), reverse=True)
        detections = []
        for candidate in candidates:
            bbox = candidate["bbox"]
            assert isinstance(bbox, dict)
            x_min = float(bbox["xMin"])
            y_min = float(bbox["yMin"])
            x_max = float(bbox["xMax"])
            y_max = float(bbox["yMax"])
            overlap = False
            for accepted in detections:
                if candidate["classId"] != accepted["classId"]:
                    continue
                accepted_bbox = accepted["bbox"]
                assert isinstance(accepted_bbox, dict)
                ax1 = float(accepted_bbox["xMin"])
                ay1 = float(accepted_bbox["yMin"])
                ax2 = float(accepted_bbox["xMax"])
                ay2 = float(accepted_bbox["yMax"])
                intersection = max(0.0, min(x_max, ax2) - max(x_min, ax1)) * max(
                    0.0, min(y_max, ay2) - max(y_min, ay1)
                )
                area_a = max(0.0, x_max - x_min) * max(0.0, y_max - y_min)
                area_b = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
                union = area_a + area_b - intersection
                iou = intersection / union if union > 0 else 0.0
                if iou > 0.45:
                    overlap = True
                    break
            if not overlap:
                detections.append(candidate)
        if not detections:
            return detections, duration_ms
        return detections, duration_ms


class FakeObjectDetectionProvider:
    model_name = "fake-yolo"
    model_version = "test"

    def __init__(self, detections: list[dict[str, object]] | None = None) -> None:
        self.detections = detections or []

    def detect(self, payload: bytes, image_format: str) -> tuple[list[dict[str, object]], float]:
        return [dict(detection) for detection in self.detections], 1.25


class ObjectDetectionService:
    def __init__(
        self,
        provider: ObjectDetectionProvider,
        robot_id: str,
        tracking_service=None,
        max_frames: int = 4,
        stale_after_seconds: float = 10.0,
        confidence_threshold: float = DEFAULT_YOLO_CONFIDENCE_THRESHOLD,
        class_filter: set[str] | None = None,
        utc_clock=None,
    ) -> None:
        self.provider = provider
        self.robot_id = robot_id
        self.tracking_service = tracking_service
        self.max_frames = max(1, max_frames)
        self.stale_after_seconds = stale_after_seconds
        self.confidence_threshold = float(
            os.getenv("MOBIMIND_YOLO_CONFIDENCE", str(confidence_threshold))
        )
        raw_filter = os.getenv("MOBIMIND_YOLO_CLASS_FILTER", "")
        self.class_filter = class_filter or (
            {item.strip() for item in raw_filter.split(",") if item.strip()}
            if raw_filter
            else None
        )
        self.utc_clock = utc_clock or (lambda: datetime.now(timezone.utc))
        self._queue: Deque[dict[str, object]] = deque(maxlen=self.max_frames)
        self._lock = Lock()
        self._worker: Thread | None = None
        self._raw_detections: dict[str, list[dict[str, object]]] = {}
        self._filtered_detections: dict[str, list[dict[str, object]]] = {}
        self._latest: dict[str, dict[str, object]] = {}
        self._dropped_frames = 0
        self._stale_frames = 0
        self._model_errors = 0
        self._last_model_error: str | None = None

    def submit(self, metadata: dict[str, object], payload: bytes, content_type: str) -> bool:
        try:
            timestamp = datetime.fromisoformat(
                str(metadata["timestamp"]).replace("Z", "+00:00")
            )
            if timestamp.tzinfo is None:
                timestamp = timestamp.replace(tzinfo=timezone.utc)
            timestamp = timestamp.astimezone(timezone.utc)
        except (KeyError, TypeError, ValueError):
            with self._lock:
                self._dropped_frames += 1
            return False
        now = self.utc_clock()
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        else:
            now = now.astimezone(timezone.utc)
        if timestamp < now - timedelta(seconds=self.stale_after_seconds):
            with self._lock:
                self._stale_frames += 1
                self._dropped_frames += 1
            return False
        if timestamp > now + timedelta(seconds=5):
            with self._lock:
                self._dropped_frames += 1
            return False
        with self._lock:
            if len(self._queue) >= self.max_frames:
                self._queue.popleft()
                self._dropped_frames += 1
            self._queue.append(
                {"metadata": dict(metadata), "payload": payload, "contentType": content_type}
            )
        self._start_worker()
        return True

    def _start_worker(self) -> None:
        with self._lock:
            if self._worker is not None and self._worker.is_alive():
                return
            self._worker = Thread(
                target=self._drain,
                name="mobimind-yolo-inference",
                daemon=True,
            )
            self._worker.start()

    def _drain(self) -> None:
        while True:
            with self._lock:
                if not self._queue:
                    self._worker = None
                    return
                item = self._queue.popleft()
            metadata = item["metadata"]
            payload = item["payload"]
            content_type = item["contentType"]
            assert isinstance(metadata, dict)
            assert isinstance(payload, bytes)
            assert isinstance(content_type, str)
            stage = "YOLO inference"
            try:
                raw, duration_ms = self.provider.detect(payload, content_type)
                frame_id = str(metadata["frameId"])
                camera_id = str(metadata["cameraId"])
                width = int(metadata["width"])
                height = int(metadata["height"])
                timestamp = str(metadata["timestamp"])
                filtered: list[dict[str, object]] = []
                stage = "color analysis"
                detected_colors = self._detect_colors(payload, raw)
                stage = "detection filtering"
                for index, detection in enumerate(raw):
                    confidence = float(detection["confidence"])
                    object_class = str(detection["objectClass"])
                    if confidence < self.confidence_threshold:
                        continue
                    if self.class_filter is not None and object_class not in self.class_filter:
                        continue
                    filtered.append(
                        {
                            "frameId": frame_id,
                            "cameraId": camera_id,
                            "objectClass": object_class,
                            "classId": int(detection["classId"]),
                            "confidence": confidence,
                            "bbox": dict(detection["bbox"]),
                            "imageWidth": width,
                            "imageHeight": height,
                            "modelName": self.provider.model_name,
                            "modelVersion": self.provider.model_version,
                            "timestamp": timestamp,
                            "inferenceDurationMs": duration_ms,
                            "prediction": "model",
                            "detectedColor": detected_colors[index],
                        }
                    )
                result = {
                    "frameId": frame_id,
                    "cameraId": camera_id,
                    "timestamp": timestamp,
                    "imageWidth": width,
                    "imageHeight": height,
                    "modelName": self.provider.model_name,
                    "modelVersion": self.provider.model_version,
                    "inferenceDurationMs": duration_ms,
                    "rawDetections": raw,
                    "detections": filtered,
                }
                with self._lock:
                    self._raw_detections[frame_id] = raw
                    self._filtered_detections[frame_id] = filtered
                    self._latest[camera_id] = result
                if self.tracking_service is not None:
                    stage = "tracking"
                    track_result = self.tracking_service.update(
                        camera_id,
                        metadata,
                        filtered,
                    )
                    result["tracks"] = track_result["tracks"]
                with self._lock:
                    self._last_model_error = None
            except Exception as error:
                with self._lock:
                    self._model_errors += 1
                    self._last_model_error = (
                        f"{stage}: {type(error).__name__}: {error}"
                    )
                logger.exception(
                    "Object detection failed for frame %s",
                    metadata.get("frameId", "unknown"),
                )

    def _detect_colors(
        self,
        payload: bytes,
        detections: list[dict[str, object]],
    ) -> list[str | None]:
        try:
            import io

            from PIL import Image
        except ImportError:
            return [None for _ in detections]
        try:
            image = Image.open(io.BytesIO(payload)).convert("RGB")
        except Exception:
            return [None for _ in detections]
        colors: list[str | None] = []
        for detection in detections:
            bbox = detection["bbox"]
            assert isinstance(bbox, dict)
            left = max(0, int(float(bbox["xMin"])))
            top = max(0, int(float(bbox["yMin"])))
            right = min(image.width, int(float(bbox["xMax"])))
            bottom = min(image.height, int(float(bbox["yMax"])))
            if right <= left or bottom <= top:
                colors.append(None)
                continue
            crop = image.crop((left, top, right, bottom)).resize((16, 16))
            red = green = blue = 0
            count = 0
            for pixel in crop.getdata():
                r, g, b = pixel
                red += r
                green += g
                blue += b
                count += 1
            if count == 0:
                colors.append(None)
                continue
            red //= count
            green //= count
            blue //= count
            channels = {"red": red, "green": green, "blue": blue}
            dominant = max(channels, key=channels.get)
            dominance = channels[dominant] - min(red, green, blue)
            colors.append(dominant if dominance >= 20 else "neutral")
        return colors

    def status(self, camera_id: str | None = None) -> dict[str, object]:
        with self._lock:
            if camera_id is not None:
                latest = (
                    {camera_id: dict(self._latest[camera_id])}
                    if camera_id in self._latest
                    else {}
                )
            else:
                latest = {key: dict(value) for key, value in self._latest.items()}
            return {
                "status": "degraded" if self._last_model_error else "ready",
                "robotId": self.robot_id,
                "queueLength": len(self._queue),
                "droppedFrames": self._dropped_frames,
                "staleFrames": self._stale_frames,
                "modelErrors": self._model_errors,
                "lastModelError": self._last_model_error,
                "modelName": self.provider.model_name,
                "modelVersion": self.provider.model_version,
                "confidenceThreshold": self.confidence_threshold,
                "classFilter": sorted(self.class_filter) if self.class_filter else None,
                "latest": latest,
            }

    def query(self, object_class: str | None = None, color: str | None = None) -> dict[str, object]:
        with self._lock:
            matches: list[dict[str, object]] = []
            for camera_id, result in self._latest.items():
                for detection in result["detections"]:
                    assert isinstance(detection, dict)
                    if object_class and str(detection["objectClass"]).lower() != object_class.lower():
                        continue
                    if color:
                        detected_color = detection.get("detectedColor")
                        if detected_color is None or str(detected_color).lower() != color.lower():
                            continue
                        matches.append(
                            {
                                **detection,
                                "requestedColor": color,
                                "detectedColor": detected_color,
                            }
                        )
                    else:
                        matches.append(dict(detection))
            return {
                "objectClass": object_class,
                "color": color,
                "matches": matches,
                "modelPrediction": True,
            }
