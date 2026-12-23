// public/data/ 下各产物的访问路径（相对站点根）。构建脚本的输出文件名必须与此一致。
export const CATALOG_PATHS = {
  manifest: "/data/manifest.json",
  cards: "/data/cards.json",
  banlist: "/data/banlist.json",
  /** 卡号 → 简中卡文（card-texts.json）；体积大，界面在卡详情面板首次打开时才懒加载 */
  cardTexts: "/data/card-texts.json",
  /** 卡号 → 卡面数值（card-stats.json）；与卡文同级的懒加载产物，卡详情面板展示种族 / 属性 / 星级 / 攻守 */
  cardStats: "/data/card-stats.json",
  phashIndex: "/data/phash-index.json",
} as const;
