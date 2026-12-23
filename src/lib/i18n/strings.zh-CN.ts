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
    recognize: "截图识别",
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
    entryRecognizeTitle: "卡组截图识别",
    entryRecognizeLead: "把游戏内卡组面板截图转成可编辑的卡组，识别全程在浏览器里完成。",
    entryDeckCodeTitle: "卡组码查询",
    entryDeckCodeLead: "输入游戏内的官方卡组码，直接查看对应的卡组；结果可复制到编辑器继续编辑，或导出 YDK 带回游戏。",
    openEditor: "打开编辑器",
    openImport: "去导入",
    openRecognize: "去识别",
    openDeckCode: "去查询",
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
    viewImportGuide: "如何导入到游戏？",
    copyToEditor: "复制到编辑器",
    readOnly: "只读查看",
  },

  deckCode: {
    lead: "输入官方卡组码，查看对应的卡组内容。支持直接粘贴码、本站查看链接或官方库搜索链接。",
    inputLabel: "官方卡组码",
    inputPlaceholder: "例如 7mk9ygn，或直接粘贴链接",
    submit: "查询",
    invalidInput: "不是有效的卡组码",
    loading: "正在查询官方库…",
    notFound: "官方库查无此码",
    upstream: "官方卡牌库暂时无法访问，请稍后再试",
    rateLimited: "查询过于频繁，请稍后再试",
    openOfficialSearch: "到官方卡牌库查看此码",
    toLookupPage: "去卡组码查询页",
    sourceNote: "数据来源：Konami 官方卡牌库（查询结果缓存在本站服务器，非实时）",
    noGeneration:
      "官方卡组码由 Konami 服务器托管，自动生成需要调用 Konami 的私有接口；为遵守官方条款，本站不提供生成。编辑好的卡组可以走官方渠道导入游戏，详见导入指南。",
  },

  guide: {
    title: "导入到游戏",
    lead: "把本站导出的卡组带回 Master Duel：官方直通路线与常用社区工具。",
    officialTitle: "官方直通路线（推荐）",
    officialStep1Lead: "在本站编辑器导出 YDK：",
    officialStep1Tail: "→「导入 / 导出」→「下载 YDK」（也可以「复制 YDK」拿到文本）。",
    officialStep2Lead:
      "打开 Konami 官方「Yu-Gi-Oh! Cards DB」并登录 Konami ID，进入 My Deck → Add a Deck 新建一个空卡组（",
    officialStep2Tail: "）。",
    officialStep3Lead: "在浏览器安装开源扩展 ",
    officialStep3Tail: "，回到官方卡组页面把第一步的 YDK（或 ydke:// 链接）导入这份卡组。",
    officialStep4: "在官方卡牌库保存卡组，等待 Konami ID 的数据同步。",
    officialStep5:
      "打开 Master Duel：My Deck →「+」→「复制自链接卡组表」即可导入。需要官方卡组码分享时，可在手机 App「Yu-Gi-Oh! Neuron」里对这份卡组生成分享码。",
    communityTitle: "社区工具路线",
    communityMdm: "Master Duel Meta（MDM）：卡组统计与构筑资料站，可导入 YDK 后继续分析配比。",
    communityUntapped: "Untapped.gg：桌面伴侣 / 插件，支持把 YDK 单向导入游戏内卡组。",
    communityApps: "决斗吧App 等国内社区应用：普遍支持 YDK 导入，以各应用的官方渠道说明为准（此处不附链接）。",
    whyTitle: "为什么本站不代生成官方卡组码？",
    whyPointer:
      "官方卡组码本身不含卡表，只是一份保存在 Konami 服务器上的卡组记录；「自动生成」意味着向 Konami 的私有接口登记卡组。",
    whyFragile:
      "模拟私有接口有违反官方条款的风险，而且接口随版本更新随时会失效——同类服务已有先例：GetDeck 曾在 2026-12-10 因 Konami 更新接口版本导致卡组码生成故障，社区桥接插件 Yadaze（官网卡组 → YDK）也已停止维护。",
    whyOutsource:
      "因此本站只提供 YDK / YDKE 导出，把官方码的生成交还给官方渠道（游戏内同步与 Neuron App 分享码）。",
    updatedLine: (date: string) => `最后更新：${date} · 具体操作以各工具官方文档为准。`,
  },

  recognize: {
    title: "卡组截图识别",
    lead: "把游戏内卡组面板截图转成可编辑的卡组。默认投影引擎全程在你的浏览器内识别；也可切换 YOLO 引擎，把截图上传到本站服务器检测格框。",
    inputLabel: "选择截图",
    dropHint: "把截图拖到这里，点击选择文件，或直接粘贴（Ctrl / ⌘ + V）",
    dropActive: "松开鼠标开始识别",
    previewAlt: "识别用的截图预览",
    previewHint: "点击图中的卡格查看对应卡片；点右侧卡名行可在图上定位这张卡的所有格",
    cellHint: "查看卡详情",
    cellLabel: (zone: "main" | "extra", row: number, column: number) =>
      `${zone === "main" ? "主区" : "额外区"}第 ${row} 行第 ${column} 列卡格`,
    reset: "换一张截图",
    restart: "重新识别",
    importToEditor: "导入编辑器",
    deckName: "识别的卡组",
    engineLabel: "识别引擎",
    engineProjection: "投影匹配",
    engineProjectionHint: "浏览器本地计算，截图不出网",
    engineYolo: "YOLO 检测",
    engineYoloHint: "上传截图到服务器检测格框，对布局偏差更鲁棒",
    privacyNote: "投影引擎在本页内完成识别，截图只在本页使用，不会发出任何网络请求。",
    privacyNoteYolo: "YOLO 引擎需要把截图上传到本站服务器做推理，仅用于本次识别，识别完即丢弃，不会保存。",
    fallbackNote: "YOLO 引擎这次不可用，已自动回退到投影引擎完成识别。",
    detecting: "正在检测面板网格…",
    progress: (done: number, total: number) => `正在识别卡面 ${done} / ${total} 格`,
    doneTitle: "识别完成",
    summaryLine: (confirmed: number, candidates: number, unrecognized: number) =>
      `确认 ${confirmed} 张 · 候选 ${candidates} 张 · 未识别 ${unrecognized} 张`,
    slotsLine: (filled: number, total: number) => `检出 ${filled} / ${total} 格`,
    confirmTitle: "结果确认",
    badgeConfirmed: "确认",
    badgePicked: "手选",
    badgeCandidates: "候选",
    badgeUnrecognized: "未识别",
    candidatesPrompt: "不是这张？点选正确的卡面",
    detailShow: "查看卡详情",
    detailClose: "关闭卡详情",
    detailCandidatesTitle: "候选匹配",
    detailAltArt: "异画卡图",
    detailBanForbidden: "Master Duel 当前禁止此卡，请核对识别是否正确",
    detailBanLimited: "限用：一副卡组最多放 1 张",
    detailBanSemiLimited: "准限制：一副卡组最多放 2 张",
    detailTextLoading: "正在加载卡牌文本…",
    detailTextFailed: "卡牌文本加载失败",
    detailTextMissing: "暂无卡牌文本",
    replacePrompt: "未识别：搜索替换成正确的卡",
    replacePick: "换成这张",
    zoneEmpty: "这个区没有检出卡格",
    errorTitle: "识别失败",
    errorNonImage: "这不是图片文件：请提供 PNG / JPEG 等格式的截图",
    errorDecode: "图片解码失败：文件可能损坏或格式不受支持",
    errorUnknownLayout:
      "认不出这个面板布局：请用游戏内「查看卡组」或「卡组编辑」界面的完整截图再试",
    errorTooSmall: "截图分辨率过低：识别不出足够大的格子，请用原始尺寸截图",
    errorPanel: "这张截图不像卡组面板：格数超出了面板容量，请确认截取的是卡组画面",
    errorYoloUnavailable: "YOLO 引擎暂不可用（服务未就绪或请求受限），请稍后再试或改用投影引擎",
    errorGeneric: "识别失败：这张截图可能不是卡组面板",
  },
} as const;

export type Strings = typeof strings;

/** 禁限表来源标识 → 界面标签；未知来源原样显示，不猜测 */
export function banlistSourceLabel(source: string): string {
  const known: Record<string, string> = { "master-duel": strings.banlistSource.masterDuel };
  return known[source] ?? source;
}
