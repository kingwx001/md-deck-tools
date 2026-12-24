// 已标定的 Master Duel 卡组面板布局：常量、类型与格位计算。纯函数、不依赖 DOM。
//
// 2026-12-21 用工程根 md-screenshot.png（719×802，「卡组编辑」布局裁剪面板，牌组名「牌效永火哒」，
// 面板标注主牌组 60 / 额外牌组 15）逐像素标定。关键结论：
//   - 两种布局都是一格一张复制体，没有同名合并——主区数出 60 个非空格、额外区 15 个，与面板标注的张数相等；
//     同排四张同图卡各占一格是直接反证。
//   - 格左上角的红色圆形角标是持有数提示（未入卡组的拥有份数），不属于卡组内容，识别时遮蔽、不计份数。
//   - 空格是接近纯色的深色槽（亮度标准差 ≤ 6），有卡格的亮度标准差 ≥ 40。
// 比例改动时同步更新这里的注释与 layout.test.ts 的断言。

/** 卡组面板截图里的区；侧卡组暂无样本，未标定 */
export type ZoneId = "main" | "extra";

/** 布局：「查看卡组」10 列；「卡组编辑」主区 12 列、额外区 10 列；「yolo」= 模型检出，布局无关 */
export type LayoutId = "deck-view" | "deck-edit" | "yolo";

/** 整数像素矩形（x、y 为左上角，不含右、下边界） */
export type PixelRect = { x: number; y: number; width: number; height: number };

/** 一个区的网格几何（像素，按标定样本的分辨率） */
export type ZoneGeometry = {
  zone: ZoneId;
  /** 每行列数 */
  columns: number;
  /** 该区容量（Master Duel 上限：主 60、额外 15） */
  capacity: number;
  /** 第一个格的左上角 */
  origin: { x: number; y: number };
  /** 相邻格左上角的间距 */
  pitch: { x: number; y: number };
  /** 格的近似尺寸 */
  cell: { width: number; height: number };
};

/** 一种布局的完整几何 */
export type DeckLayout = {
  id: LayoutId;
  zones: Record<ZoneId, ZoneGeometry>;
};

/**
 * 「卡组编辑」布局，按样本像素标定（719×802）。
 * 主区 12 列 × 5 行恰好 60 格；额外区 10 列，容量 15 → 第一行 10 格 + 第二行 5 格。
 * 「查看卡组」布局没有第二张样本，只有列数与容量是确认过的（探索期 10 列不合并），
 * 格距先缺省——检测器从图像里找边界，这里只用于校验。
 */
export const DECK_EDIT_LAYOUT: DeckLayout = {
  id: "deck-edit",
  zones: {
    main: {
      zone: "main",
      columns: 12,
      capacity: 60,
      origin: { x: 71.7, y: 106 },
      pitch: { x: 51.8, y: 87.5 },
      cell: { width: 50.3, height: 78 },
    },
    extra: {
      zone: "extra",
      columns: 10,
      capacity: 15,
      origin: { x: 70.5, y: 581 },
      pitch: { x: 63.3, y: 90 },
      cell: { width: 53.4, height: 77 },
    },
  },
};

/** 「查看卡组」布局：10 列，一格一张复制体；格距未标定，交给检测器 */
export const DECK_VIEW_LAYOUT: DeckLayout = {
  id: "deck-view",
  zones: {
    main: { zone: "main", columns: 10, capacity: 60, origin: { x: 0, y: 0 }, pitch: { x: 0, y: 0 }, cell: { width: 0, height: 0 } },
    extra: { zone: "extra", columns: 10, capacity: 15, origin: { x: 0, y: 0 }, pitch: { x: 0, y: 0 }, cell: { width: 0, height: 0 } },
  },
};

/** 标定样本的图像尺寸 */
export const SAMPLE_IMAGE = { width: 719, height: 802 } as const;

/** 空格判定：格内亮度标准差低于该值视为空槽（标定：空槽 ≤ 6，有卡格 ≥ 40） */
export const EMPTY_CELL_STD_MAX = 12;

/** 有卡格判定：亮度标准差低于该值不当作卡格（分辨率的保护线，实际有卡格 ≥ 40） */
export const FILLED_CELL_STD_MIN = 18;

/** 已知干扰区，相对格的矩形（left/top/right/bottom 占格宽、高的比例，right/bottom 不含）。
 * 角标：左上角红色圆（持有数提示，识别时遮蔽）；缎带：右上角稀有度标；
 * 名条：额外区格顶部的卡名/等级文字条。 */
export type OverlayRect = { left: number; top: number; right: number; bottom: number };

export const OVERLAYS: Record<ZoneId, Record<"badge" | "ribbon" | "nameLabel", OverlayRect | null>> = {
  main: {
    badge: { left: 0, top: 0, right: 0.36, bottom: 0.24 },
    ribbon: { left: 0.58, top: 0, right: 1, bottom: 0.16 },
    nameLabel: null,
  },
  extra: {
    badge: { left: 0, top: 0, right: 0.36, bottom: 0.24 },
    ribbon: { left: 0.58, top: 0, right: 1, bottom: 0.16 },
    nameLabel: { left: 0, top: 0, right: 0.52, bottom: 0.14 },
  },
};

/** 一个格位：区、区内序号（按行优先）、行列号与整数像素矩形 */
export type CellSlot = {
  zone: ZoneId;
  index: number;
  row: number;
  column: number;
  rect: PixelRect;
};

/** 枚举一个区的全部格位（容量 ≤ 列数 × 行数，最后一行可以不满） */
export function zoneSlots(geometry: ZoneGeometry): CellSlot[] {
  if (geometry.columns < 1 || geometry.capacity < 0) {
    throw new RangeError(`列数 ${geometry.columns} 与容量 ${geometry.capacity} 非法`);
  }
  const slots: CellSlot[] = [];
  const total = Math.min(geometry.capacity, Number.MAX_SAFE_INTEGER);
  for (let index = 0; index < total; index += 1) {
    const row = Math.floor(index / geometry.columns);
    const column = index % geometry.columns;
    slots.push({
      zone: geometry.zone,
      index,
      row,
      column,
      rect: {
        x: Math.round(geometry.origin.x + column * geometry.pitch.x),
        y: Math.round(geometry.origin.y + row * geometry.pitch.y),
        width: Math.round(geometry.cell.width),
        height: Math.round(geometry.cell.height),
      },
    });
  }
  return slots;
}

/** 两种布局的格位（按样本分辨率；其他分辨率用 scaleLayout 先缩放） */
export function layoutSlots(layout: DeckLayout): CellSlot[] {
  return [...zoneSlots(layout.zones.main), ...zoneSlots(layout.zones.extra)];
}

/** 把布局几何整体缩放（截图分辨率与标定样本不同时用；factor = 截图面板宽 / 标定面板宽） */
export function scaleLayout(layout: DeckLayout, factor: number): DeckLayout {
  if (!Number.isFinite(factor) || factor <= 0) {
    throw new RangeError(`缩放系数必须是正数，收到 ${factor}`);
  }
  const scaleZone = (zone: ZoneGeometry): ZoneGeometry => ({
    ...zone,
    origin: { x: zone.origin.x * factor, y: zone.origin.y * factor },
    pitch: { x: zone.pitch.x * factor, y: zone.pitch.y * factor },
    cell: { width: zone.cell.width * factor, height: zone.cell.height * factor },
  });
  return { id: layout.id, zones: { main: scaleZone(layout.zones.main), extra: scaleZone(layout.zones.extra) } };
}

/** MD 卡格查询窗 Q 的标定常量（2026-12-24，719×802 样本，格宽主 50 / 额 49）。
 *  MD 格是游戏自绘构图：名条、等级星、属性图标都嵌在格内，原画只占中部矩形；
 *  窗锚定格垂直中心（检测行带顶/底漂 ±3px 由匹配侧平移搜索吸收），不依赖格顶边。 */
export const QUERY_WINDOW = {
  main: { baseWidth: 50, xOffset: 8, width: 38 },
  extra: { baseWidth: 49, xOffset: 6, width: 38 },
  /** 窗高（标定格宽下的像素数） */
  height: 37,
  /** 窗顶锚：窗顶 = round(格高/2) − halfHeightAnchor（标定格宽下） */
  halfHeightAnchor: 21,
} as const;

/** 标准卡格的查询窗矩形（格内局部坐标，相对格左上角，右/下边界不含；越界钳制、宽高至少 1）。
 *  与标定不同的分辨率按 格宽/baseWidth 整体缩放（见 match.ts 的平移步长同一缩放口径）。 */
export function cellQueryRect(zone: ZoneId, cell: PixelRect): PixelRect {
  const q = QUERY_WINDOW[zone];
  const scale = cell.width / q.baseWidth;
  const width = Math.max(1, Math.round(q.width * scale));
  const height = Math.max(1, Math.round(QUERY_WINDOW.height * scale));
  const x = Math.min(Math.max(0, Math.round(q.xOffset * scale)), cell.width - width);
  const y = Math.min(
    Math.max(0, Math.round(cell.height / 2) - Math.round(QUERY_WINDOW.halfHeightAnchor * scale)),
    cell.height - height,
  );
  return { x, y, width, height };
}

/** 格内一个具名干扰区的整数像素矩形（与格求交后钳制在格内；该布局没有则 null） */
export function cellOverlayRect(
  zone: ZoneId,
  cell: PixelRect,
  name: "badge" | "ribbon" | "nameLabel",
): PixelRect | null {
  const overlay = OVERLAYS[zone][name];
  if (!overlay) return null;
  const x0 = cell.x + Math.round(overlay.left * cell.width);
  const y0 = cell.y + Math.round(overlay.top * cell.height);
  const x1 = cell.x + Math.round(overlay.right * cell.width);
  const y1 = cell.y + Math.round(overlay.bottom * cell.height);
  const x = Math.max(cell.x, x0);
  const y = Math.max(cell.y, y0);
  return {
    x,
    y,
    width: Math.min(cell.x + cell.width, x1) - x,
    height: Math.min(cell.y + cell.height, y1) - y,
  };
}

/** 格内全部干扰区的整数像素矩形（与格求交后钳制在格内） */
export function cellOverlayRects(zone: ZoneId, cell: PixelRect): PixelRect[] {
  const names = ["badge", "ribbon", "nameLabel"] as const;
  return names
    .map((name) => cellOverlayRect(zone, cell, name))
    .filter((rect): rect is PixelRect => rect !== null && rect.width > 0 && rect.height > 0);
}

/** 格尺寸是否够 pHash 识别（分辨率过低的保护线） */
export function isIdentifiableCellSize(cell: PixelRect): boolean {
  return cell.width >= 24 && cell.height >= 24;
}
