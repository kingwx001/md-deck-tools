// 界面文案集中在这里（简体中文）。页面与组件不直接书写文案，统一经本模块引用。
// 带参数的文案写成函数。本模块只含字面量与纯函数，服务端与浏览器都可以引用。

export const strings = {
  app: {
    title: "MD 卡组工具",
    description: "Master Duel 卡组编辑、导入导出与分享",
  },

  nav: {
    label: "主导航",
    home: "首页",
    editor: "编辑卡组",
    deckCode: "卡组码查询",
    comingSoon: "即将上线",
  },

  common: {
    confirm: "确认",
    cancel: "取消",
    close: "关闭",
    retry: "重试",
    copied: "已复制",
    loading: "加载中…",
    unavailable: "暂不可用",
    cardsCount: (count: number) => `${count} 张`,
    zoneCountWithLimit: (count: number, limit: number) => `${count} / ${limit} 张`,
    problemsCount: (count: number) => `${count} 项`,
  },

  home: {
    lead: "在浏览器里编辑卡组、检查合法性，并与朋友分享。你的卡组只保存在本地浏览器里，分享时才会经过服务器。",
    entriesTitle: "从这里开始",
    entryEditorTitle: "编辑卡组",
    entryEditorLead: "搜索卡片，编辑主 / 额外 / 侧卡组，实时检查张数与禁限表。",
    entryImportTitle: "导入 YDK / YDKE",
    entryImportLead: "把 YDK 文件或 YDKE 链接带进编辑器，也可以从这里开始。",
    entryDeckCodeTitle: "卡组码查询",
    entryDeckCodeLead: "输入游戏内的卡组码，直接查看对应的卡组。",
    openEditor: "打开编辑器",
    openImport: "去导入",
    catalogReady: (total: number, md: number) => `卡片库就绪：共 ${total} 张卡，其中 MD 卡池 ${md} 张。`,
  },

  footer: {
    catalogVersion: "卡片库版本",
    generatedAt: "生成时间",
    banlistVersion: "禁限表版本",
    banlistLabel: (source: string, date: string) => `${source} · ${date}`,
    sources:
      "数据来源：YGOPRODeck、yaml-yugi（Yugipedia）；卡图来自百鸽 CDN 与 YGOPRODeck。" +
      "卡牌文本与图片版权归 Studio Dice / SHUEISHA / TV TOKYO / KONAMI 所有，本站是非官方的工具站点，与 Konami 无关。",
  },

  catalog: {
    loading: "正在加载卡片库…",
    loadFailed: "卡片库加载失败",
    searchLabel: "搜索卡片",
    searchPlaceholder: "输入卡名或卡号",
    onlyMd: "仅 MD 卡池",
    showAll: "显示全部",
    notInMd: "不在 MD",
    unknownCard: "未知卡号",
    unknownCardWithId: (id: number | string) => `未知卡号 ${id}`,
    unknownNotInMd: (id: number | string) => `未知卡号 ${id} 不在 MD 卡池`,
    limited: (limit: number) => `仅显示前 ${limit} 条`,
    noResults: "没有匹配的卡片",
  },

  card: {
    cardId: "卡号",
    konamiId: "CID",
    imageAlt: (name: string) => `卡图：${name}`,
    imageUnavailable: "卡图暂不可用",
  },

  deck: {
    main: "主卡组",
    extra: "额外卡组",
    side: "侧卡组",
    deckNameLabel: "卡组名称",
    defaultName: "新卡组",
    copySuffix: "副本",
    deckList: "卡组列表",
    currentDeckLabel: "当前卡组",
    currentTag: "当前",
    newDeck: "新建卡组",
    rename: "重命名",
    deleteDeck: "删除卡组",
    switchTo: "切换到此卡组",
    addToMain: "加入主卡组",
    addToExtra: "加入额外卡组",
    increment: "加 1",
    decrement: "减 1",
    deleteAll: "删除",
    replace: "替换",
    clear: "清空",
    duplicate: "复制卡组",
    emptyZone: "这里还没有卡片",
    confirmClear: "确定清空当前卡组的全部卡片吗？",
    confirmDeleteDeck: (name: string) => `确定删除卡组「${name}」吗？此操作无法撤销。`,
    replaceTitle: "选择用来替换的卡片",
    replaceTarget: (name: string) => `把「${name}」的全部份数替换为：`,
  },

  validation: {
    title: "校验结果",
    valid: "卡组合法",
    mainCount: (count: number) => `主卡组 ${count} 张，要求 40–45 张`,
    zoneOverLimit: (zone: string, count: number, limit: number) =>
      `${zone} ${count} 张，超过上限 ${limit} 张`,
    sameCardOverLimit: (name: string, count: number, limit: number) =>
      `${name}合计 ${count} 张，超过上限 ${limit} 张`,
    banned: (name: string) => `${name}被禁用`,
    limitedOver: (name: string, count: number, limit: number) =>
      `${name} ${count} 张，超过限用上限 ${limit} 张`,
    notInMd: (name: string) => `${name}不在 MD 卡池`,
    banlistSource: "禁限表来源",
  },

  banlistSource: {
    masterDuel: "Master Duel 禁限表",
  },

  storage: {
    resetNotice: "本地数据已重置",
    persistenceUnavailable: "浏览器本地存储不可用，本次编辑不会被保存",
  },

  codec: {
    importExportTitle: "导入 / 导出",
    expandPanel: "展开",
    collapsePanel: "收起",
    importTitle: "导入",
    exportTitle: "导出",
    importPlaceholder: "粘贴 YDK 文本或 ydke:// 链接，也可以选择或拖入 .ydk 文件",
    chooseFile: "选择 .ydk 文件",
    dropHere: "把 .ydk 文件拖到这里",
    importButton: "导入",
    confirmImport: "导入会替换当前卡组的内容，是否继续？",
    notYdke: "不是 YDKE 链接",
    ydkeCorrupt: "YDKE 数据损坏",
    unrecognized: "无法识别：既不是 YDK 文本，也不是 YDKE 链接",
    ydkParseFailed: (detail: string) => `YDK 解析失败：${detail}`,
    ydkNoSectionHeader: (lineNumber?: number) =>
      lineNumber === undefined
        ? "找不到区段头（#main / #extra / !side）"
        : `第 ${lineNumber} 行出现在区段头（#main / #extra / !side）之前`,
    ydkInvalidLine: (lineNumber: number, content: string) => `第 ${lineNumber} 行不是合法卡号：${content}`,
    dropActive: "松开以读取 .ydk 文件",
    importApplied: "已导入并替换当前卡组",
    downloadYdk: "下载 YDK",
    copyYdke: "复制 YDKE",
    copyYdk: "复制 YDK",
    copyFailed: "复制失败，请手动复制下面的文本",
    importFailed: "导入失败",
  },

  share: {
    copyShareLink: "复制分享链接",
    copyEmbeddedLink: "复制内嵌链接",
    useEmbeddedLink: "改用内嵌链接",
    saving: "正在保存…",
    saveFailed: "保存失败",
    saveRejected: "卡组内容不符合要求，未能保存",
    loading: "正在读取分享…",
    notFound: "分享不存在或已过期",
    loadFailed: "分享读取失败",
    invalidLink: "链接无效",
    backHome: "返回首页",
    deckCodeComingSoon: "卡组码查询即将上线",
    copyToEditor: "复制到编辑器",
    readOnly: "只读查看",
  },
} as const;

export type Strings = typeof strings;

/** 禁限表来源标识 → 界面标签；未知来源原样显示，不猜测 */
export function banlistSourceLabel(source: string): string {
  const known: Record<string, string> = { "master-duel": strings.banlistSource.masterDuel };
  return known[source] ?? source;
}
