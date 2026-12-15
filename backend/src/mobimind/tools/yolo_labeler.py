from __future__ import annotations

import argparse
from pathlib import Path
from tkinter import BOTH, LEFT, RIGHT, X, Button, Canvas, StringVar, Tk, messagebox, ttk

from PIL import Image, ImageOps, ImageTk

from mobimind.tools.yolo_finetune import (
    CLASS_NAMES,
    DEFAULT_IMAGES_DIR,
    DEFAULT_LABELS_DIR,
    format_yolo_box,
    read_yolo_boxes,
)

BOX_COLORS = ("#ff5252", "#ffd740", "#40c4ff", "#69f0ae", "#e040fb", "#ffab40", "#ffffff")
CANVAS_WIDTH = 1160
CANVAS_HEIGHT = 690


class YoloLabeler:
    def __init__(self, images_dir: Path, labels_dir: Path) -> None:
        self.images = sorted(
            path
            for path in images_dir.iterdir()
            if path.is_file() and path.suffix.lower() in {".jpg", ".jpeg", ".png"}
        ) if images_dir.is_dir() else []
        if not self.images:
            raise FileNotFoundError(f"No images found in {images_dir}")
        self.labels_dir = labels_dir
        self.labels_dir.mkdir(parents=True, exist_ok=True)
        self.index = 0
        self.boxes: list[tuple[int, float, float, float, float]] = []
        self.image: Image.Image | None = None
        self.photo: ImageTk.PhotoImage | None = None
        self.scale = 1.0
        self.offset_x = 0.0
        self.offset_y = 0.0
        self.drag_start: tuple[float, float] | None = None
        self.drag_item: int | None = None

        self.root = Tk()
        self.root.title("MobiRDT YOLO dataset annotator")
        self.root.geometry("1240x820")
        self.class_var = StringVar(value=CLASS_NAMES[0])
        self.status_var = StringVar()
        toolbar = ttk.Frame(self.root, padding=8)
        toolbar.pack(fill=X)
        ttk.Label(toolbar, text="Class:").pack(side=LEFT, padx=(0, 6))
        self.class_menu = ttk.Combobox(
            toolbar,
            textvariable=self.class_var,
            values=CLASS_NAMES,
            state="readonly",
            width=18,
        )
        self.class_menu.pack(side=LEFT)
        ttk.Label(toolbar, text="Select a class, then drag around one visible object. Keys 1-7 choose classes.").pack(
            side=LEFT,
            padx=12,
        )
        Button(toolbar, text="Undo last box", command=self.undo_last).pack(side=RIGHT)

        self.canvas = Canvas(
            self.root,
            width=CANVAS_WIDTH,
            height=CANVAS_HEIGHT,
            background="#202124",
            highlightthickness=0,
        )
        self.canvas.pack(fill=BOTH, expand=True, padx=8)
        self.canvas.bind("<ButtonPress-1>", self.on_press)
        self.canvas.bind("<B1-Motion>", self.on_drag)
        self.canvas.bind("<ButtonRelease-1>", self.on_release)

        footer = ttk.Frame(self.root, padding=8)
        footer.pack(fill=X)
        Button(footer, text="Previous", command=self.previous).pack(side=LEFT)
        Button(footer, text="Save labels", command=self.save_current).pack(side=LEFT, padx=8)
        Button(footer, text="Save and next", command=self.next_image).pack(side=LEFT)
        ttk.Label(footer, textvariable=self.status_var).pack(side=RIGHT)
        self.root.bind("<KeyPress>", self.on_keypress)
        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.load_image()

    def run(self) -> None:
        self.root.mainloop()

    def _label_path(self) -> Path:
        return self.labels_dir / f"{self.images[self.index].stem}.txt"

    def load_image(self) -> None:
        image_path = self.images[self.index]
        try:
            with Image.open(image_path) as source:
                self.image = ImageOps.exif_transpose(source).convert("RGB")
            self.boxes = read_yolo_boxes(
                self._label_path(),
                image_width=self.image.width,
                image_height=self.image.height,
            )
        except (OSError, ValueError) as error:
            messagebox.showerror("Could not load annotations", str(error))
            return
        self._render()
        self._update_status()

    def _render(self) -> None:
        if self.image is None:
            return
        self.canvas.delete("all")
        canvas_width = max(CANVAS_WIDTH, self.canvas.winfo_width())
        canvas_height = max(CANVAS_HEIGHT, self.canvas.winfo_height())
        self.scale = min(
            (canvas_width - 24) / self.image.width,
            (canvas_height - 24) / self.image.height,
            1.0,
        )
        display_width = max(1, round(self.image.width * self.scale))
        display_height = max(1, round(self.image.height * self.scale))
        self.offset_x = (canvas_width - display_width) / 2
        self.offset_y = (canvas_height - display_height) / 2
        resized = self.image.resize(
            (display_width, display_height),
            Image.Resampling.LANCZOS,
        )
        self.photo = ImageTk.PhotoImage(resized)
        self.canvas.create_image(
            self.offset_x,
            self.offset_y,
            image=self.photo,
            anchor="nw",
        )
        for class_id, x_min, y_min, x_max, y_max in self.boxes:
            self._draw_box(class_id, x_min, y_min, x_max, y_max)

    def _draw_box(
        self,
        class_id: int,
        x_min: float,
        y_min: float,
        x_max: float,
        y_max: float,
    ) -> None:
        color = BOX_COLORS[class_id % len(BOX_COLORS)]
        left = self.offset_x + x_min * self.scale
        top = self.offset_y + y_min * self.scale
        right = self.offset_x + x_max * self.scale
        bottom = self.offset_y + y_max * self.scale
        self.canvas.create_rectangle(left, top, right, bottom, outline=color, width=2)
        self.canvas.create_text(
            left + 4,
            top + 3,
            text=CLASS_NAMES[class_id],
            fill=color,
            anchor="nw",
            font=("Segoe UI", 10, "bold"),
        )

    def _image_coordinates(self, canvas_x: float, canvas_y: float) -> tuple[float, float] | None:
        if self.image is None:
            return None
        x = (canvas_x - self.offset_x) / self.scale
        y = (canvas_y - self.offset_y) / self.scale
        if x < 0 or y < 0 or x > self.image.width or y > self.image.height:
            return None
        return x, y

    def on_press(self, event) -> None:
        point = self._image_coordinates(event.x, event.y)
        if point is None:
            return
        self.drag_start = (event.x, event.y)
        self.drag_item = self.canvas.create_rectangle(
            event.x,
            event.y,
            event.x,
            event.y,
            outline="#ffffff",
            dash=(4, 2),
            width=2,
        )

    def on_drag(self, event) -> None:
        if self.drag_item is not None and self.drag_start is not None:
            self.canvas.coords(
                self.drag_item,
                self.drag_start[0],
                self.drag_start[1],
                event.x,
                event.y,
            )

    def on_release(self, event) -> None:
        if self.drag_item is not None:
            self.canvas.delete(self.drag_item)
        self.drag_item = None
        if self.drag_start is None:
            return
        start = self._image_coordinates(*self.drag_start)
        end = self._image_coordinates(event.x, event.y)
        self.drag_start = None
        if start is None or end is None:
            return
        x_min, x_max = sorted((start[0], end[0]))
        y_min, y_max = sorted((start[1], end[1]))
        if x_max - x_min < 2 or y_max - y_min < 2:
            return
        class_id = CLASS_NAMES.index(self.class_var.get())
        self.boxes.append((class_id, x_min, y_min, x_max, y_max))
        self._render()
        self._update_status()

    def undo_last(self) -> None:
        if self.boxes:
            self.boxes.pop()
            self._render()
            self._update_status()

    def save_current(self) -> None:
        if self.image is None:
            return
        lines = [
            format_yolo_box(
                class_id,
                (x_min, y_min, x_max, y_max),
                image_width=self.image.width,
                image_height=self.image.height,
            )
            for class_id, x_min, y_min, x_max, y_max in self.boxes
        ]
        self._label_path().write_text(
            "\n".join(lines) + ("\n" if lines else ""),
            encoding="utf-8",
        )
        self._update_status()

    def previous(self) -> None:
        if self.index == 0:
            return
        self.save_current()
        self.index -= 1
        self.load_image()

    def next_image(self) -> None:
        if self.index >= len(self.images) - 1:
            self.save_current()
            messagebox.showinfo("Dataset annotation", "This is the last image. Labels are saved.")
            return
        self.save_current()
        self.index += 1
        self.load_image()

    def _update_status(self) -> None:
        counts = ", ".join(
            f"{name}: {sum(1 for box in self.boxes if box[0] == class_id)}"
            for class_id, name in enumerate(CLASS_NAMES)
            if any(box[0] == class_id for box in self.boxes)
        )
        self.status_var.set(
            f"{self.index + 1}/{len(self.images)}  {self.images[self.index].name}  "
            f"{len(self.boxes)} boxes"
            + (f" ({counts})" if counts else "")
        )

    def on_keypress(self, event) -> None:
        if event.char and event.char in "1234567":
            self.class_var.set(CLASS_NAMES[int(event.char) - 1])
        elif event.keysym == "Delete":
            self.undo_last()

    def close(self) -> None:
        self.save_current()
        self.root.destroy()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Draw bounding boxes and save YOLO-format labels locally."
    )
    parser.add_argument("--images", type=Path, default=DEFAULT_IMAGES_DIR)
    parser.add_argument("--labels", type=Path, default=DEFAULT_LABELS_DIR)
    args = parser.parse_args()
    try:
        YoloLabeler(args.images, args.labels).run()
    except (FileNotFoundError, OSError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
