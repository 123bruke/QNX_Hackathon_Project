from __future__ import annotations

from pathlib import Path

import pytest

from mobimind.tools.yolo_finetune import (
    CLASS_NAMES,
    DatasetValidationError,
    create_train_validation_split,
    format_yolo_box,
    parse_yolo_label_line,
    validate_annotations,
)


def test_yolo_box_format_round_trips_normalized_coordinates() -> None:
    label = format_yolo_box(
        0,
        (100, 50, 300, 150),
        image_width=400,
        image_height=200,
    )

    assert label == "0 0.500000 0.500000 0.500000 0.500000"
    assert parse_yolo_label_line(label) == (0, 0.5, 0.5, 0.5, 0.5)


def test_label_validation_requires_each_image_and_selected_class_to_be_labeled(
    tmp_path: Path,
) -> None:
    images_dir = tmp_path / "images"
    labels_dir = tmp_path / "labels"
    images_dir.mkdir()
    labels_dir.mkdir()
    for index in range(len(CLASS_NAMES)):
        (images_dir / f"image_{index}.jpg").write_bytes(b"image")
        (labels_dir / f"image_{index}.txt").write_text(
            f"{index} 0.5 0.5 0.25 0.25\n",
            encoding="utf-8",
        )

    assert validate_annotations(images_dir, labels_dir) == {
        class_name: 1 for class_name in CLASS_NAMES
    }

    (labels_dir / "image_6.txt").unlink()
    with pytest.raises(DatasetValidationError, match="Missing label files"):
        validate_annotations(images_dir, labels_dir)


def test_dataset_split_keeps_all_custom_classes_in_training_data(
    tmp_path: Path,
) -> None:
    images_dir = tmp_path / "images"
    labels_dir = tmp_path / "labels"
    images_dir.mkdir()
    labels_dir.mkdir()
    (images_dir / "all_classes.jpg").write_bytes(b"image")
    all_class_labels = [
        f"{class_id} 0.5 0.5 0.2 0.2"
        for class_id in range(len(CLASS_NAMES))
    ]
    (labels_dir / "all_classes.txt").write_text(
        "\n".join(all_class_labels) + "\n",
        encoding="utf-8",
    )
    for index in range(4):
        image_name = f"extra_{index}"
        (images_dir / f"{image_name}.jpg").write_bytes(b"image")
        (labels_dir / f"{image_name}.txt").write_text(
            "0 0.5 0.5 0.2 0.2\n",
            encoding="utf-8",
        )

    dataset_yaml = create_train_validation_split(
        images_dir,
        labels_dir,
        tmp_path / "split",
        seed=7,
    )

    training_labels = dataset_yaml.parent / "labels" / "train"
    train_class_ids = {
        int(line.split()[0])
        for label_path in training_labels.glob("*.txt")
        for line in label_path.read_text(encoding="utf-8").splitlines()
    }
    assert train_class_ids == set(range(len(CLASS_NAMES)))
    assert len(list((dataset_yaml.parent / "images" / "val").glob("*.jpg"))) == 1


@pytest.mark.parametrize(
    "label",
    [
        "7 0.5 0.5 0.2 0.2",
        "0 0.5 0.5 0 0.2",
        "0 0.95 0.5 0.2 0.2",
        "0 nan 0.5 0.2 0.2",
        "0 0.5 0.5 0.2",
    ],
)
def test_yolo_label_parser_rejects_invalid_boxes(label: str) -> None:
    with pytest.raises(ValueError):
        parse_yolo_label_line(label)
