export const EXTENSION_PROTOCOL_VERSION = 4;
export const EXTENSION_CHANNEL = "gleam-star-commerce-collector";
export const WORKSPACE_MARKER_ATTR = "data-gleam-star-collector";
export const BUILTIN_WORKSPACE_ROOT_DOMAINS = Object.freeze(["gleamstar.online"]);
export const MAX_IMAGE_PIXELS = 24_000_000;
export const MAX_SINGLE_IMAGE_BYTES = 10 * 1024 * 1024;
export const TARGET_IMAGE_BYTES = 8 * 1024 * 1024;

export const COMMERCE_TARGETS = Object.freeze({
  // 1. 通用与画布
  generate: Object.freeze({
    kind: "generate",
    group: "general",
    slot: "reference",
    defaultSlot: "reference",
    label: "普通图片生成",
    shortLabel: "普通生图",
    slotLabel: "生图参考图",
    defaultLimit: 14,
    supportsProductSlot: false,
    productSlotLabel: "",
    defaultProductLimit: 0,
    supportsProductText: false,
    description: "作为聊天生图 / 图片修改的参考图",
  }),
  canvas: Object.freeze({
    kind: "canvas",
    group: "general",
    slot: "reference",
    defaultSlot: "reference",
    label: "无限画布",
    shortLabel: "无限画布",
    slotLabel: "画布素材",
    defaultLimit: 20,
    supportsProductSlot: false,
    productSlotLabel: "",
    defaultProductLimit: 0,
    supportsProductText: false,
    description: "单张直接入画布，多张自动合并为规范排列的图片图组",
  }),
  video: Object.freeze({
    kind: "video",
    group: "general",
    slot: "reference",
    defaultSlot: "reference",
    label: "视频生成",
    shortLabel: "视频生成",
    slotLabel: "首尾帧",
    defaultLimit: 2,
    supportsProductSlot: true,
    productSlotLabel: "视频参考图",
    defaultProductLimit: 9,
    supportsProductText: false,
    description: "作为图生视频的首帧/尾帧或参考图素材",
  }),

  // 2. 电商套图
  replica: Object.freeze({
    kind: "replica",
    group: "ecommerce",
    slot: "reference",
    defaultSlot: "reference",
    label: "爆款图复刻",
    shortLabel: "爆款复刻",
    slotLabel: "爆款参考图",
    defaultLimit: 20,
    supportsProductSlot: true,
    productSlotLabel: "产品原图",
    defaultProductLimit: 6,
    supportsProductText: false,
    description: "每张参考图对应生成一张复刻图",
  }),
  main: Object.freeze({
    kind: "main",
    group: "ecommerce",
    slot: "reference",
    defaultSlot: "reference",
    label: "商品主图",
    shortLabel: "商品主图",
    slotLabel: "风格参考图",
    defaultLimit: 4,
    supportsProductSlot: true,
    productSlotLabel: "商品实拍图",
    defaultProductLimit: 4,
    supportsProductText: true,
    description: "作为商品主图套图的风格参考或商品实拍图",
  }),
  detail: Object.freeze({
    kind: "detail",
    group: "ecommerce",
    slot: "reference",
    defaultSlot: "reference",
    label: "商品详情页",
    shortLabel: "详情页",
    slotLabel: "设计参考图",
    defaultLimit: 4,
    supportsProductSlot: true,
    productSlotLabel: "商品实拍图",
    defaultProductLimit: 4,
    supportsProductText: true,
    description: "作为商品详情页的版式参考或商品实拍图",
  }),
  non_entity: Object.freeze({
    kind: "non_entity",
    group: "ecommerce",
    slot: "reference",
    defaultSlot: "reference",
    label: "非实体套图",
    shortLabel: "非实体",
    slotLabel: "风格参考图",
    defaultLimit: 4,
    supportsProductSlot: true,
    productSlotLabel: "产品截图/样张",
    defaultProductLimit: 4,
    supportsProductText: true,
    description: "作为课程/服务/虚拟产品的风格参考或样张",
  }),
  try_on: Object.freeze({
    kind: "try_on",
    group: "ecommerce",
    slot: "reference",
    defaultSlot: "reference",
    label: "服饰穿戴",
    shortLabel: "服饰穿戴",
    slotLabel: "模特图片",
    defaultLimit: 1,
    supportsProductSlot: true,
    productSlotLabel: "服装图片",
    defaultProductLimit: 6,
    supportsProductText: false,
    description: "导入模特图（自动切上传模特）或服装搭配图",
  }),

  // 3. 商品图工坊
  workshop_buyer: Object.freeze({
    kind: "workshop_buyer",
    group: "workshop",
    slot: "reference",
    defaultSlot: "reference",
    label: "一键买家秀",
    shortLabel: "买家秀",
    slotLabel: "工坊参考图",
    defaultLimit: 1,
    supportsProductSlot: true,
    productSlotLabel: "商品原图",
    defaultProductLimit: 1,
    supportsProductText: false,
    description: "导入商品图工坊「一键买家秀」的参考图或商品原图",
  }),
  workshop_detail: Object.freeze({
    kind: "workshop_detail",
    group: "workshop",
    slot: "reference",
    defaultSlot: "reference",
    label: "一键细节图",
    shortLabel: "细节图",
    slotLabel: "工坊参考图",
    defaultLimit: 1,
    supportsProductSlot: true,
    productSlotLabel: "商品原图",
    defaultProductLimit: 1,
    supportsProductText: false,
    description: "导入商品图工坊「一键细节图」的参考图或商品原图",
  }),
  workshop_selling: Object.freeze({
    kind: "workshop_selling",
    group: "workshop",
    slot: "reference",
    defaultSlot: "reference",
    label: "一键卖点图",
    shortLabel: "卖点图",
    slotLabel: "工坊参考图",
    defaultLimit: 1,
    supportsProductSlot: true,
    productSlotLabel: "商品原图",
    defaultProductLimit: 1,
    supportsProductText: false,
    description: "导入商品图工坊「一键卖点图」的参考图或商品原图",
  }),
  workshop_endorsement: Object.freeze({
    kind: "workshop_endorsement",
    group: "workshop",
    slot: "reference",
    defaultSlot: "reference",
    label: "一键代言图",
    shortLabel: "代言图",
    slotLabel: "工坊参考图",
    defaultLimit: 1,
    supportsProductSlot: true,
    productSlotLabel: "商品原图",
    defaultProductLimit: 1,
    supportsProductText: false,
    description: "导入商品图工坊「一键代言图」的参考图或商品原图",
  }),
  workshop_marketing: Object.freeze({
    kind: "workshop_marketing",
    group: "workshop",
    slot: "reference",
    defaultSlot: "reference",
    label: "一键营销主图",
    shortLabel: "营销主图",
    slotLabel: "工坊参考图",
    defaultLimit: 1,
    supportsProductSlot: true,
    productSlotLabel: "商品原图",
    defaultProductLimit: 1,
    supportsProductText: false,
    description: "导入商品图工坊「一键营销主图」的参考图或商品原图",
  }),
  workshop_translate: Object.freeze({
    kind: "workshop_translate",
    group: "workshop",
    slot: "reference",
    defaultSlot: "reference",
    label: "图片翻译",
    shortLabel: "图片翻译",
    slotLabel: "待翻译图",
    defaultLimit: 1,
    supportsProductSlot: false,
    productSlotLabel: "",
    defaultProductLimit: 0,
    supportsProductText: false,
    description: "直达商品图工坊「图片翻译」，一键翻译图中多国文字",
  }),

  // 4. 批量处理
  batch_same: Object.freeze({
    kind: "batch_same",
    group: "batch",
    slot: "reference",
    defaultSlot: "product",
    label: "多图同一处理",
    shortLabel: "多图同处理",
    slotLabel: "风格参考图",
    defaultLimit: 4,
    supportsProductSlot: true,
    productSlotLabel: "待处理图片",
    defaultProductLimit: 8,
    supportsProductText: false,
    description: "批量导入多张待处理图片或风格参考图，统一执行处理要求",
  }),
  batch_varied: Object.freeze({
    kind: "batch_varied",
    group: "batch",
    slot: "reference",
    defaultSlot: "product",
    label: "单图不同处理",
    shortLabel: "单图多方案",
    slotLabel: "风格参考图",
    defaultLimit: 4,
    supportsProductSlot: true,
    productSlotLabel: "待处理图片",
    defaultProductLimit: 1,
    supportsProductText: false,
    description: "导入 1 张待处理图或风格参考图，一次规划生成多个不同方案",
  }),

  // 5. 高级工具
  tool_layer_split: Object.freeze({
    kind: "tool_layer_split",
    group: "tools",
    slot: "reference",
    defaultSlot: "reference",
    label: "图片转 PSD",
    shortLabel: "图片转PSD",
    slotLabel: "待拆源图",
    defaultLimit: 1,
    supportsProductSlot: false,
    productSlotLabel: "",
    defaultProductLimit: 0,
    supportsProductText: false,
    description: "将平面主图/海报拆分为可编辑文字与独立图层 PSD",
  }),
  tool_cutout: Object.freeze({
    kind: "tool_cutout",
    group: "tools",
    slot: "reference",
    defaultSlot: "reference",
    label: "透明抠图",
    shortLabel: "透明抠图",
    slotLabel: "待抠源图",
    defaultLimit: 1,
    supportsProductSlot: false,
    productSlotLabel: "",
    defaultProductLimit: 0,
    supportsProductText: false,
    description: "一键去除背景输出透明 PNG",
  }),
  tool_superscale: Object.freeze({
    kind: "tool_superscale",
    group: "tools",
    slot: "reference",
    defaultSlot: "reference",
    label: "高清放大",
    shortLabel: "高清放大",
    slotLabel: "待放大图",
    defaultLimit: 1,
    supportsProductSlot: false,
    productSlotLabel: "",
    defaultProductLimit: 0,
    supportsProductText: false,
    forceNonWebp: true,
    description: "无损超清放大低清商品图/参考图",
  }),
});

export const COMMERCE_TARGET_GROUPS = Object.freeze([
  Object.freeze({ id: "general", label: "通用与画布", targets: Object.freeze(["generate", "canvas", "video"]) }),
  Object.freeze({ id: "ecommerce", label: "电商套图", targets: Object.freeze(["replica", "main", "detail", "non_entity", "try_on"]) }),
  Object.freeze({
    id: "workshop",
    label: "商品图工坊",
    targets: Object.freeze(["workshop_buyer", "workshop_detail", "workshop_selling", "workshop_endorsement", "workshop_marketing", "workshop_translate"]),
  }),
  Object.freeze({ id: "batch", label: "批量处理", targets: Object.freeze(["batch_same", "batch_varied"]) }),
  Object.freeze({ id: "tools", label: "高级工具", targets: Object.freeze(["tool_layer_split", "tool_cutout", "tool_superscale"]) }),
]);

export const COMMERCE_TARGET_ORDER = Object.freeze(
  COMMERCE_TARGET_GROUPS.flatMap((group) => group.targets),
);

export const MSG = Object.freeze({
  // Page <-> Bridge
  PAGE_PING: "GS_COLLECTOR_PING",
  PAGE_READY: "GS_COLLECTOR_READY",
  PAGE_OPEN_URL: "GS_COLLECTOR_OPEN_URL",
  PAGE_WORKSPACE_STATE: "GS_COLLECTOR_WORKSPACE_STATE",
  PAGE_GET_WORKSPACE_STATE: "GS_COLLECTOR_GET_WORKSPACE_STATE",
  PAGE_TRANSFER_START: "GS_COLLECTOR_TRANSFER_START",
  PAGE_TRANSFER_FILE: "GS_COLLECTOR_TRANSFER_FILE",
  PAGE_TRANSFER_COMMIT: "GS_COLLECTOR_TRANSFER_COMMIT",
  PAGE_TRANSFER_ABORT: "GS_COLLECTOR_TRANSFER_ABORT",
  PAGE_IMPORT_ACK: "GS_COLLECTOR_IMPORT_ACK",

  // SidePanel / Content <-> Background
  BG_MUTATE_BASKET: "BG_MUTATE_BASKET",
  BG_DOWNLOAD_FILE: "BG_DOWNLOAD_FILE",
  BG_ACTION_RESULT: "BG_ACTION_RESULT",
  PAGE_OPEN_RESULT: "GS_COLLECTOR_OPEN_RESULT",
  PAGE_TRANSFER_STATUS: "GS_COLLECTOR_TRANSFER_STATUS",
  BG_GET_CONTEXT: "BG_GET_CONTEXT",
  BG_SCAN_ACTIVE_TAB: "BG_SCAN_ACTIVE_TAB",
  BG_START_AUTO_SCROLL: "BG_START_AUTO_SCROLL",
  BG_STOP_AUTO_SCROLL: "BG_STOP_AUTO_SCROLL",
  BG_IMPORT_IMAGES: "BG_IMPORT_IMAGES",
  BG_CANCEL_IMPORT: "BG_CANCEL_IMPORT",
  BG_BIND_WORKSPACE_ORIGIN: "BG_BIND_WORKSPACE_ORIGIN",
  BG_REMOVE_WORKSPACE_ORIGIN: "BG_REMOVE_WORKSPACE_ORIGIN",
  BG_SET_DEFAULT_WORKSPACE_URL: "BG_SET_DEFAULT_WORKSPACE_URL",
  BG_UPDATE_SETTINGS: "BG_UPDATE_SETTINGS",
  BG_FOCUS_WORKSPACE_TAB: "BG_FOCUS_WORKSPACE_TAB",
  BG_RESUME_PENDING_TRANSFER: "BG_RESUME_PENDING_TRANSFER",
  BG_DISCARD_PENDING_TRANSFER: "BG_DISCARD_PENDING_TRANSFER",
  BG_PREVIEW_IMAGE: "BG_PREVIEW_IMAGE",
  BG_PREPARE_DOWNLOAD_FILES: "BG_PREPARE_DOWNLOAD_FILES",
  BG_START_AREA_CAPTURE: "BG_START_AREA_CAPTURE",
  BG_AREA_CAPTURED: "BG_AREA_CAPTURED",
  BG_IMPORT_PROGRESS: "BG_IMPORT_PROGRESS",
  BG_SCAN_INCREMENTAL: "BG_SCAN_INCREMENTAL",
  BG_WORKSPACE_UPDATED: "BG_WORKSPACE_UPDATED",

  // Content Extractor & Area Capture commands
  EXT_SCAN_PAGE: "EXT_SCAN_PAGE",
  EXT_START_SCROLL: "EXT_START_SCROLL",
  EXT_STOP_SCROLL: "EXT_STOP_SCROLL",
  EXT_START_AREA_CAPTURE: "EXT_START_AREA_CAPTURE",

  // Offscreen image normalization, cropping & long-image splitting
  OFFSCREEN_NORMALIZE_IMAGE: "OFFSCREEN_NORMALIZE_IMAGE",
  OFFSCREEN_CROP_IMAGE: "OFFSCREEN_CROP_IMAGE",
});

export function normalizeTargetKind(kind) {
  const value = String(kind || "").trim();
  return Object.prototype.hasOwnProperty.call(COMMERCE_TARGETS, value) ? value : "replica";
}

export function normalizeTargetSlot(slot) {
  return String(slot || "").trim() === "product" ? "product" : "reference";
}

export function defaultSlotForTarget(kind) {
  const def = COMMERCE_TARGETS[normalizeTargetKind(kind)];
  if (def?.defaultSlot === "product" && def.supportsProductSlot !== false) return "product";
  return "reference";
}

export function slotMetaForTarget(kind, slot = "reference") {
  const def = COMMERCE_TARGETS[normalizeTargetKind(kind)];
  const cleanSlot = normalizeTargetSlot(slot);
  if (cleanSlot === "product" && def.supportsProductSlot !== false) {
    return {
      slot: "product",
      slotLabel: def.productSlotLabel,
      defaultLimit: def.defaultProductLimit,
    };
  }
  return {
    slot: "reference",
    slotLabel: def.slotLabel,
    defaultLimit: def.defaultLimit,
  };
}

export function isHttpUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function normalizeOrigin(urlOrOrigin) {
  if (typeof urlOrOrigin !== "string") return "";
  try {
    const parsed = new URL(urlOrOrigin.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

export function originToMatchPattern(origin) {
  const clean = normalizeOrigin(origin);
  if (!clean) return "";
  const parsed = new URL(clean);
  // Chrome host permission patterns cover every port. Delivery compares exact origins.
  return parsed.protocol + "//" + parsed.hostname + "/*";
}

export function isOwnGleamStarHost(urlOrOrigin) {
  if (typeof urlOrOrigin !== "string") return false;
  try {
    const parsed = new URL(urlOrOrigin.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    return BUILTIN_WORKSPACE_ROOT_DOMAINS.some((root) => host === root || host.endsWith(`.${root}`));
  } catch {
    return false;
  }
}

export function isAdminConsoleHost(urlOrOrigin) {
  if (typeof urlOrOrigin !== "string") return false;
  try {
    const parsed = new URL(urlOrOrigin.trim());
    const host = parsed.hostname.toLowerCase();
    return BUILTIN_WORKSPACE_ROOT_DOMAINS.some((root) => {
      if (!host.endsWith(`.${root}`)) return false;
      const prefix = host.slice(0, -(root.length + 1));
      return prefix === "admin" || prefix.startsWith("admin-");
    });
  } catch {
    return false;
  }
}

export function isBuiltinWorkspaceOrigin(urlOrOrigin) {
  if (typeof urlOrOrigin !== "string") return false;
  try {
    const parsed = new URL(urlOrOrigin.trim());
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === "http:" && (host === "localhost" || host === "127.0.0.1")) {
      return true;
    }
    if (parsed.protocol === "https:" && isOwnGleamStarHost(parsed.origin) && !isAdminConsoleHost(parsed.origin)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isWorkspaceOriginAllowed(urlOrOrigin, customOrigins = []) {
  const origin = normalizeOrigin(urlOrOrigin);
  if (!origin) return false;
  if (isBuiltinWorkspaceOrigin(origin)) return true;
  return Array.isArray(customOrigins) && customOrigins.includes(origin);
}

export function collectOriginPatternsFromUrls(urls) {
  const patterns = new Set();
  for (const url of urls || []) {
    const pattern = originToMatchPattern(url);
    if (pattern) patterns.add(pattern);
  }
  return Array.from(patterns);
}

export function classifyAspectBucket(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w <= 0 || h <= 0) return "unknown";
  const ratio = w / h;
  if (h / w >= 2.2) return "tall";
  if (ratio >= 0.85 && ratio <= 1.18) return "square";
  if (ratio < 0.85) return "portrait";
  return "landscape";
}

/**
 * Compute balanced vertical slice rectangles for tall e-commerce detail images.
 * Returns null if the image does not need splitting.
 */
export function planLongImageSlices(width, height, { maxSlices = 6, minHeight = 1600, minAspectRatio = 2.2, targetSliceRatio = 1.35 } = {}) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  const cap = Math.max(1, Math.min(8, Number(maxSlices) || 6));
  if (cap <= 1 || w < 200 || h < minHeight) return null;
  if (h / w < minAspectRatio) return null;

  const idealSliceHeight = Math.max(400, Math.round(w * targetSliceRatio));
  const sliceCount = Math.max(2, Math.min(cap, Math.round(h / idealSliceHeight)));
  if (sliceCount < 2) return null;

  const slices = [];
  for (let i = 0; i < sliceCount; i += 1) {
    const y = Math.round((i * h) / sliceCount);
    const nextY = i === sliceCount - 1 ? h : Math.round(((i + 1) * h) / sliceCount);
    const sliceHeight = nextY - y;
    if (sliceHeight > 0) {
      slices.push({ index: i, y, height: sliceHeight, width: w });
    }
  }
  return slices.length >= 2 ? slices : null;
}

export function extensionForMime(mime) {
  const normalized = String(mime || "").split(";")[0].trim().toLowerCase();
  if (normalized === "image/png") return "png";
  if (normalized === "image/jpeg" || normalized === "image/jpg") return "jpg";
  if (normalized === "image/webp") return "webp";
  return "jpg";
}

export function sanitizeFilename(name, fallback = "reference") {
  const clean = String(name || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return clean || fallback;
}
