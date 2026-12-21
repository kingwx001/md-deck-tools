// public/data/ 下各产物的访问路径（相对站点根）。构建脚本的输出文件名必须与此一致。
export const CATALOG_PATHS = {
  manifest: "/data/manifest.json",
  cards: "/data/cards.json",
  banlist: "/data/banlist.json",
  phashIndex: "/data/phash-index.json",
} as const;
