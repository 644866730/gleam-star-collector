export const EXTENSION_PROTOCOL_VERSION = 3;
export const EXTENSION_CHANNEL = "gleam-star-commerce-collector";
export const WORKSPACE_MARKER_ATTR = "data-gleam-star-collector";
export const DEFAULT_PRIMARY_WORKSPACE_URL = "https://gleamstar.online";
export const BUILTIN_WORKSPACE_ROOT_DOMAINS = Object.freeze(["gleamstar.online"]);
export const MAX_IMAGE_PIXELS = 24_000_000;
export const MAX_SINGLE_IMAGE_BYTES = 10 * 1024 * 1024;
export const TARGET_IMAGE_BYTES = 8 * 1024 * 1024;

export const COMMERCE_TARGETS = Object.freeze({
  generate: Object.freeze({
    kind: "generate",
    slot: "reference",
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
  replica: Object.freeze({
    kind: "replica",
    slot: "reference",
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
    slot: "reference",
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
    slot: "reference",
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
    slot: "reference",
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
    slot: "reference",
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
});

export const COMMERCE_TARGET_ORDER = Object.freeze([
  "generate",
  "replica",
  "main",
  "detail",
  "non_entity",
  "try_on",
]);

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
  BG_IMPORT_PROGRESS: "BG_IMPORT_PROGRESS",
  BG_SCAN_INCREMENTAL: "BG_SCAN_INCREMENTAL",
  BG_WORKSPACE_UPDATED: "BG_WORKSPACE_UPDATED",

  // Content Extractor commands
  EXT_SCAN_PAGE: "EXT_SCAN_PAGE",
  EXT_START_SCROLL: "EXT_START_SCROLL",
  EXT_STOP_SCROLL: "EXT_STOP_SCROLL",

  // Offscreen image normalization & long-image splitting
  OFFSCREEN_NORMALIZE_IMAGE: "OFFSCREEN_NORMALIZE_IMAGE",
});

export function normalizeTargetKind(kind) {
  const value = String(kind || "").trim();
  return Object.prototype.hasOwnProperty.call(COMMERCE_TARGETS, value) ? value : "replica";
}

export function normalizeTargetSlot(slot) {
  return String(slot || "").trim() === "product" ? "product" : "reference";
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
  return clean ? `${clean}/*` : "";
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
