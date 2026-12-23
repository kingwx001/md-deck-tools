// YOLO v8 检测头解码与 NMS：服务端推理的纯函数段（不依赖 onnxruntime / sharp，可独立单测）。
//
// ultralytics 默认导出的 ONNX 不含 NMS：输出张量形状 [1, 4+nc, 8400]（nc=1 时 [1, 5, 8400]），
// 通道 0–3 是框中心/尺寸（letterbox 后 640 坐标系），通道 4 起是各类分数（无独立 objectness，
// v8 类别最高分即置信度）。这里做分数过滤 + NMS + 坐标反变换，全部纯函数。
export type YoloBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
};

/** letterbox 几何：等比缩放居中铺进 dst×dst，返回缩放系数与填充（与 ultralytics 预处理方式一致） */
export type Letterbox = {
  scale: number;
  padX: number;
  padY: number;
  /** 缩放后内容区尺寸（不含填充） */
  contentWidth: number;
  contentHeight: number;
};

export function letterbox(srcWidth: number, srcHeight: number, dstSize: number): Letterbox {
  if (srcWidth < 1 || srcHeight < 1 || dstSize < 1) {
    throw new RangeError(`letterbox 输入非法：${srcWidth}×${srcHeight} → ${dstSize}`);
  }
  const scale = Math.min(dstSize / srcWidth, dstSize / srcHeight);
  const contentWidth = srcWidth * scale;
  const contentHeight = srcHeight * scale;
  return {
    scale,
    padX: (dstSize - contentWidth) / 2,
    padY: (dstSize - contentHeight) / 2,
    contentWidth,
    contentHeight,
  };
}

/** 检出框中心坐标（letterbox 坐标系，可能落在填充区） */
export type HeadCandidate = {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  confidence: number;
};

/**
 * 解码 v8 原始输出：[1, 4+nc, 8400] 行主序展平。单类（nc=1）取通道 4 为分数；
 * 多类取各类最大分（本工具训练集只有 card 一个类，多类分支仅防御性支持）。
 * scoreThr 过滤后再进 NMS，减少无意义的 IoU 计算。
 */
export function decodeV8Head(output: Float32Array | number[], dims: number[], scoreThr: number): HeadCandidate[] {
  if (dims.length !== 3 || dims[0] !== 1) {
    throw new RangeError(`v8 head 形状须为 [1, 4+nc, N]，收到 [${dims.join(", ")}]`);
  }
  const channels = dims[1];
  const anchors = dims[2];
  if (channels < 5) {
    throw new RangeError(`v8 head 通道数 ${channels} 不足 4+1`);
  }
  const expected = channels * anchors;
  if (output.length < expected) {
    throw new RangeError(`v8 head 数据长度 ${output.length} 不足 ${expected}`);
  }
  const candidates: HeadCandidate[] = [];
  for (let a = 0; a < anchors; a += 1) {
    let best = Number.NEGATIVE_INFINITY;
    for (let c = 4; c < channels; c += 1) {
      const score = output[c * anchors + a];
      if (score > best) best = score;
    }
    if (best < scoreThr) continue;
    candidates.push({
      centerX: output[a],
      centerY: output[anchors + a],
      width: output[anchors * 2 + a],
      height: output[anchors * 3 + a],
      confidence: best,
    });
  }
  return candidates;
}

/** 两框 IoU（xyxy） */
export function boxIou(a: { x1: number; y1: number; x2: number; y2: number }, b: { x1: number; y1: number; x2: number; y2: number }): number {
  const ix1 = Math.max(a.x1, b.x1);
  const iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2);
  const iy2 = Math.min(a.y2, b.y2);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  const union = areaA + areaB - inter;
  return union <= 0 ? 0 : inter / union;
}

type Xyxy = { x1: number; y1: number; x2: number; y2: number; confidence: number; index: number };

/** 经典 NMS：按分数降序，高分框抑制与其 IoU ≥ thr 的低分框；返回保留下来的候选下标（分数降序） */
export function nonMaxSuppression(candidates: HeadCandidate[], iouThr: number): number[] {
  const boxes: Xyxy[] = candidates.map((c, index) => ({
    x1: c.centerX - c.width / 2,
    y1: c.centerY - c.height / 2,
    x2: c.centerX + c.width / 2,
    y2: c.centerY + c.height / 2,
    confidence: c.confidence,
    index,
  }));
  boxes.sort((a, b) => b.confidence - a.confidence);
  const kept: number[] = [];
  const suppressed = new Array<boolean>(boxes.length).fill(false);
  for (let i = 0; i < boxes.length; i += 1) {
    if (suppressed[i]) continue;
    kept.push(boxes[i].index);
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (suppressed[j]) continue;
      if (boxIou(boxes[i], boxes[j]) >= iouThr) suppressed[j] = true;
    }
  }
  return kept;
}

/** 把 letterbox 坐标系的框反变换回原图坐标（xywh 左上角式；越界钳制在图内） */
export function unletterbox(
  candidate: HeadCandidate,
  letter: Letterbox,
  srcWidth: number,
  srcHeight: number,
): YoloBox {
  const x1Raw = (candidate.centerX - candidate.width / 2 - letter.padX) / letter.scale;
  const y1Raw = (candidate.centerY - candidate.height / 2 - letter.padY) / letter.scale;
  const x2Raw = (candidate.centerX + candidate.width / 2 - letter.padX) / letter.scale;
  const y2Raw = (candidate.centerY + candidate.height / 2 - letter.padY) / letter.scale;
  const x1 = Math.max(0, Math.min(srcWidth, x1Raw));
  const y1 = Math.max(0, Math.min(srcHeight, y1Raw));
  const x2 = Math.max(0, Math.min(srcWidth, x2Raw));
  const y2 = Math.max(0, Math.min(srcHeight, y2Raw));
  return {
    x: x1,
    y: y1,
    width: Math.max(0, x2 - x1),
    height: Math.max(0, y2 - y1),
    confidence: candidate.confidence,
  };
}
