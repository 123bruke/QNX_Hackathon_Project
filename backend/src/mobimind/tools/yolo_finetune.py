from __future__ import annotations

import argparse
import json
import math
import random
import shutil
from datetime import datetime
from pathlib import Path
from typing import Sequence

CLASS_NAMES = (
    "box",
    "ball",
    "robot",
    "bin",
    "shelf",
    "table",
    "floor_hole",
)
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png"}
DATASET_ROOT = Path(__file__).resolve().parents[3] / "datasets" / "warehouse_yolo"
DEFAULT_IMAGES_DIR = DATASET_ROOT / "source_images"
DEFAULT_LABELS_DIR = DATASET_ROOT / "annotations"
DEFAULT_RUNS_DIR = Path(__file__).resolve().parents[3] / "runs"


class DatasetValidationError(ValueError):
    pass


def parse_yolo_label_line(
    line: str,
    *,
    class_count: int = len(CLASS_NAMES),
) -> tuple[int, float, float, float, float]:
    fields = line.split()
    if len(fields) != 5:
        raise ValueError("expected class_id, x_center, y_center, width, height")
    try:
        class_id = int(fields[0])
        x_center, y_center, width, height = (float(value) for value in fields[1:])
    except ValueError as error:
        raise ValueError("label fields must be numeric") from error
    values = (x_center, y_center, width, height)
    if class_id < 0 or class_id >= class_count:
        raise ValueError(f"class_id must be between 0 and {class_count - 1}")
    if not all(math.isfinite(value) for value in values):
        raise ValueError("box coordinates must be finite numbers")
    if not (0 <= x_center <= 1 and 0 <= y_center <= 1):
        raise ValueError("box center coordinates must be between 0 and 1")
    if not (0 < width <= 1 and 0 < height <= 1):
        raise ValueError("box width and height must be greater than 0 and at most 1")
    if (
        x_center - width / 2 < 0
        or y_center - height / 2 < 0
        or x_center + width / 2 > 1
        or y_center + height / 2 > 1
    ):
        raise ValueError("bounding box must fit inside the image")
    return class_id, x_center, y_center, width, height


def format_yolo_box(
    class_id: int,
    box: tuple[float, float, float, float],
    *,
    image_width: int,
    image_height: int,
) -> str:
    if class_id < 0 or class_id >= len(CLASS_NAMES):
        raise ValueError(f"class_id must be between 0 and {len(CLASS_NAMES) - 1}")
    x_min, y_min, x_max, y_max = box
    if image_width < 1 or image_height < 1:
        raise ValueError("image dimensions must be positive")
    if not (
        0 <= x_min < x_max <= image_width
        and 0 <= y_min < y_max <= image_height
    ):
        raise ValueError("bounding box must be a non-empty region inside the image")
    x_center = (x_min + x_max) / (2 * image_width)
    y_center = (y_min + y_max) / (2 * image_height)
    width = (x_max - x_min) / image_width
    height = (y_max - y_min) / image_height
    return f"{class_id} {x_center:.6f} {y_center:.6f} {width:.6f} {height:.6f}"


def read_yolo_boxes(
    label_path: Path,
    *,
    image_width: int,
    image_height: int,
) -> list[tuple[int, float, float, float, float]]:
    if not label_path.exists():
        return []
    boxes = []
    for line_number, line in enumerate(
        label_path.read_text(encoding="utf-8").splitlines(),
        start=1,
    ):
        if not line.strip():
            continue
        try:
            class_id, x_center, y_center, width, height = parse_yolo_label_line(line)
        except ValueError as error:
            raise ValueError(f"{label_path.name}:{line_number}: {error}") from error
        boxes.append(
            (
                class_id,
                (x_center - width / 2) * image_width,
                (y_center - height / 2) * image_height,
                (x_center + width / 2) * image_width,
                (y_center + height / 2) * image_height,
            )
        )
    return boxes


def validate_annotations(
    images_dir: Path,
    labels_dir: Path,
    class_names: Sequence[str] = CLASS_NAMES,
) -> dict[str, int]:
    images = sorted(
        path
        for path in images_dir.iterdir()
        if path.is_file() and path.suffix.lower() in IMAGE_SUFFIXES
    ) if images_dir.is_dir() else []
    if not images:
        raise DatasetValidationError(f"No images found in {images_dir}")
    if len(images) < 3:
        raise DatasetValidationError("At least three labeled images are required to split train and validation data")

    counts = [0] * len(class_names)
    errors: list[str] = []
    missing_labels: list[str] = []
    for image_path in images:
        label_path = labels_dir / f"{image_path.stem}.txt"
        if not label_path.is_file():
            missing_labels.append(image_path.name)
            continue
        for line_number, line in enumerate(
            label_path.read_text(encoding="utf-8").splitlines(),
            start=1,
        ):
            if not line.strip():
                continue
            try:
                parsed = parse_yolo_label_line(line, class_count=len(class_names))
            except ValueError as error:
                errors.append(f"{label_path.name}:{line_number}: {error}")
                continue
            counts[parsed[0]] += 1

    if missing_labels:
        errors.append(
            "Missing label files for: " + ", ".join(missing_labels[:20])
        )
    missing_classes = [
        name for name, count in zip(class_names, counts) if count == 0
    ]
    if missing_classes:
        errors.append(
            "No labeled instances for classes: " + ", ".join(missing_classes)
        )
    if errors:
        raise DatasetValidationError(
            "Dataset is not ready for training:\n- " + "\n- ".join(errors)
        )
    return dict(zip(class_names, counts))


def _classes_in_label(label_path: Path) -> set[int]:
    result: set[int] = set()
    for line in label_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            result.add(parse_yolo_label_line(line)[0])
    return result


def create_train_validation_split(
    images_dir: Path,
    labels_dir: Path,
    split_dir: Path,
    *,
    validation_fraction: float = 0.2,
    seed: int = 42,
) -> Path:
    validate_annotations(images_dir, labels_dir)
    if not 0 < validation_fraction < 1:
        raise ValueError("validation_fraction must be between 0 and 1")
    if split_dir.exists():
        raise FileExistsError(f"Dataset split already exists: {split_dir}")

    images = sorted(
        path
        for path in images_dir.iterdir()
        if path.is_file() and path.suffix.lower() in IMAGE_SUFFIXES
    )
    classes_by_image = {
        image: _classes_in_label(labels_dir / f"{image.stem}.txt")
        for image in images
    }
    required_train_images: set[Path] = set()
    for class_id in range(len(CLASS_NAMES)):
        class_images = [
            image for image in images if class_id in classes_by_image[image]
        ]
        if class_images:
            required_train_images.add(class_images[0])

    validation_candidates = [
        image for image in images if image not in required_train_images
    ]
    validation_count = max(1, round(len(images) * validation_fraction))
    validation_count = min(validation_count, len(validation_candidates))
    if validation_count < 1:
        raise DatasetValidationError(
            "Not enough distinct images to create a validation split while keeping "
            "every class represented in training data"
        )
    random.Random(seed).shuffle(validation_candidates)
    validation_images = set(validation_candidates[:validation_count])
    training_images = [image for image in images if image not in validation_images]

    for split_name, split_images in (
        ("train", training_images),
        ("val", sorted(validation_images)),
    ):
        image_target = split_dir / "images" / split_name
        label_target = split_dir / "labels" / split_name
        image_target.mkdir(parents=True)
        label_target.mkdir(parents=True)
        for image in split_images:
            shutil.copy2(image, image_target / image.name)
            shutil.copy2(
                labels_dir / f"{image.stem}.txt",
                label_target / f"{image.stem}.txt",
            )

    yaml_lines = [
        f"path: {json.dumps(str(split_dir.resolve()), ensure_ascii=False)}",
        "train: images/train",
        "val: images/val",
        "names:",
    ]
    yaml_lines.extend(
        f"  {class_id}: {json.dumps(name)}"
        for class_id, name in enumerate(CLASS_NAMES)
    )
    dataset_yaml = split_dir / "dataset.yaml"
    dataset_yaml.write_text("\n".join(yaml_lines) + "\n", encoding="utf-8")
    return dataset_yaml


def run_training(args: argparse.Namespace) -> Path:
    validate_annotations(args.images, args.labels)
    output_dir = args.output
    if output_dir.exists():
        raise FileExistsError(
            f"Training output already exists: {output_dir}. Choose a new --output path."
        )
    output_dir.mkdir(parents=True)
    dataset_yaml = create_train_validation_split(
        args.images,
        args.labels,
        output_dir / "dataset",
        validation_fraction=args.validation_fraction,
        seed=args.seed,
    )

    try:
        from ultralytics import YOLO
    except ImportError as error:
        raise RuntimeError(
            'Install the training extra with: python -m pip install -e ".[yolo-training]"'
        ) from error

    model = YOLO(args.model)
    model.train(
        data=str(dataset_yaml),
        epochs=args.epochs,
        imgsz=args.image_size,
        batch=args.batch_size,
        device=args.device,
        workers=0,
        project=str(output_dir),
        name="training",
        exist_ok=False,
        seed=args.seed,
    )
    best_weights = output_dir / "training" / "weights" / "best.pt"
    if not best_weights.is_file():
        raise RuntimeError(f"Training completed without producing {best_weights}")
    exported = YOLO(str(best_weights)).export(format="onnx", imgsz=args.image_size)
    exported_path = Path(str(exported))
    if not exported_path.is_file():
        raise RuntimeError(f"YOLO export did not create an ONNX file: {exported_path}")
    onnx_output = output_dir / "warehouse_yolo_custom.onnx"
    shutil.copy2(exported_path, onnx_output)
    return onnx_output


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate labeled images, fine-tune YOLO, and export an ONNX model."
    )
    parser.add_argument("--images", type=Path, default=DEFAULT_IMAGES_DIR)
    parser.add_argument("--labels", type=Path, default=DEFAULT_LABELS_DIR)
    parser.add_argument("--model", default="yolov8n.pt")
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--image-size", type=int, default=640)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--validation-fraction", type=float, default=0.2)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_RUNS_DIR
        / f"warehouse_yolo_{datetime.now().strftime('%Y%m%d_%H%M%S')}",
    )
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="Validate all labels without splitting data or starting training.",
    )
    return parser


def main() -> None:
    parser = _parser()
    args = parser.parse_args()
    try:
        if args.validate_only:
            class_counts = validate_annotations(args.images, args.labels)
            print(f"Dataset is ready: {sum(class_counts.values())} labeled instances")
            for class_name, count in class_counts.items():
                print(f"  {class_name}: {count}")
            return
        model_path = run_training(args)
    except (DatasetValidationError, FileExistsError) as error:
        parser.error(str(error))
    print(f"Exported custom YOLO model: {model_path}")
    print("Set MOBIMIND_YOLO_WEIGHTS to this ONNX path and restart the backend.")


if __name__ == "__main__":
    main()
