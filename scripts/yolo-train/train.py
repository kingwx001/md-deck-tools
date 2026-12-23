#!/usr/bin/env python3
"""训练 YOLOv8n 卡格检测器（合成数据集）并导出 ONNX（不含 NMS，由服务端 yolo-detect 解码）。

只在开发机离线运行。路径全部走参数并转成绝对路径，不依赖当前目录；预训练权重属于下载件，
必须受限加载（ULTRALYTICS_SAFE_LOAD=1）且全程不联网（YOLO_OFFLINE=1），缺一个就拒绝运行：

  ULTRALYTICS_SAFE_LOAD=1 YOLO_OFFLINE=1 \
    scripts/.cache/yolo-venv/bin/python -I scripts/yolo-train/train.py \
      --data "$PWD/scripts/.cache/yolo-dataset/dataset.yaml" \
      --weights "$PWD/scripts/.cache/yolo-weights/yolov8n.pt" \
      --project "$PWD/scripts/.cache/yolo-runs" \
      --export-onnx "$PWD/models/yolo/card-cells.onnx"

冒烟测速：加 --epochs 1 --fraction 0.1 --name smoke，导出到临时路径，看单轮耗时再定正式轮数。
结束时输出一行 RESULT {json}：best.pt / ONNX 路径与验证集指标（mAP50、mAP50-95、精确率、召回率）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil

TRUTHY = {"1", "true", "yes", "on"}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", required=True, help="dataset.yaml（path 需为绝对路径）")
    parser.add_argument("--weights", required=True, help="预训练权重 .pt")
    parser.add_argument("--project", required=True, help="训练输出根目录")
    parser.add_argument("--name", default="card-cells", help="本次训练的目录名（默认 card-cells）")
    parser.add_argument("--epochs", type=int, default=60)
    parser.add_argument("--patience", type=int, default=12, help="验证集多少轮无提升就早停")
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8, help="CPU 训练按内存余量取小批（梯度累积到名义批 64）")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--fraction", type=float, default=1.0, help="训练集取样比例（冒烟测速用，默认全量）")
    parser.add_argument("--export-onnx", default=None, help="导出 ONNX 的目标路径（缺省只训练不导出）")
    return parser.parse_args()


def require_safe_offline() -> None:
    """下载的权重只能受限加载（weights_only + 类白名单），且全程不联网——两者都是硬前提。"""
    for key in ("ULTRALYTICS_SAFE_LOAD", "YOLO_OFFLINE"):
        if os.environ.get(key, "").lower() not in TRUTHY:
            raise SystemExit(f"缺少环境变量 {key}=1：下载的权重必须受限加载且全程离线，拒绝运行")


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def inspect_onnx(path: Path, num_classes: int) -> dict:
    """读回导出的 ONNX：输入/输出形状与 metadata，确认输出是不含 NMS 的检测头张量 [1, 4+nc, anchors]。"""
    import onnx

    graph = onnx.load(str(path), load_external_data=False)
    meta = {prop.key: prop.value for prop in graph.metadata_props}
    dims = lambda value: [d.dim_value if d.dim_value else d.dim_param for d in value.type.tensor_type.shape.dim]  # noqa: E731
    inputs = [[value.name, *dims(value)] for value in graph.graph.input]
    outputs = [[value.name, *dims(value)] for value in graph.graph.output]
    shape = outputs[0][1:]
    if len(shape) != 3 or shape[0] != 1 or shape[1] != 4 + num_classes:
        raise SystemExit(f"ONNX 输出形状 {shape} 不是 [1, {4 + num_classes}, anchors]：导出带上了 NMS 或类别数不对")
    return {
        "onnx_input": inputs,
        "onnx_output": outputs,
        "onnx_names": meta.get("names"),
        "onnx_opset": graph.opset_import[0].version,
        "onnx_bytes": path.stat().st_size,
    }


def main() -> None:
    args = parse_args()
    require_safe_offline()
    data = Path(args.data).resolve(strict=True)
    weights = Path(args.weights).resolve(strict=True)
    project = Path(args.project).resolve()
    export_onnx = Path(args.export_onnx).resolve() if args.export_onnx else None
    print(
        f"[train] data={data}\n[train] weights={weights}\n[train] weights sha256={file_sha256(weights)}\n"
        f"[train] project={project} name={args.name}\n"
        f"[train] epochs={args.epochs} patience={args.patience} imgsz={args.imgsz} "
        f"batch={args.batch} workers={args.workers} fraction={args.fraction}",
        flush=True,
    )

    import torch
    from ultralytics import YOLO

    torch.manual_seed(42)
    YOLO(str(weights)).train(
        data=str(data),
        epochs=args.epochs,
        patience=args.patience,
        imgsz=args.imgsz,
        batch=args.batch,
        workers=args.workers,
        fraction=args.fraction,
        device="cpu",
        amp=False,
        seed=42,
        deterministic=True,
        project=str(project),
        name=args.name,
        exist_ok=True,
        cache=False,
        plots=True,
        val=True,
        verbose=True,
    )
    best = project / args.name / "weights" / "best.pt"
    if not best.is_file():
        raise SystemExit(f"训练结束但找不到 {best}")

    metrics = YOLO(str(best)).val(
        data=str(data),
        imgsz=args.imgsz,
        batch=args.batch,
        device="cpu",
        plots=True,
        project=str(project),
        name=f"{args.name}-val",
        exist_ok=True,
    )
    summary = {
        "best": str(best),
        "map50": round(float(metrics.box.map50), 4),
        "map5095": round(float(metrics.box.map), 4),
        "precision": round(float(metrics.box.mp), 4),
        "recall": round(float(metrics.box.mr), 4),
    }
    if export_onnx is not None:
        # nms 缺省 None = 不内嵌 NMS；dynamic/half 关掉，服务端按固定 640 的 [1,5,8400] 解码
        exported = Path(
            YOLO(str(best)).export(
                format="onnx", imgsz=args.imgsz, simplify=True, dynamic=False, half=False, batch=1, device="cpu"
            )
        )
        export_onnx.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(exported, export_onnx)
        summary["onnx"] = str(export_onnx)
        summary.update(inspect_onnx(export_onnx, num_classes=len(metrics.names)))
    print("RESULT " + json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
