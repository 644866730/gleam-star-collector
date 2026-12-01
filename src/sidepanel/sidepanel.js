import {
  COMMERCE_TARGETS,
  MSG,
  classifyAspectBucket,
  collectOriginPatternsFromUrls,
  defaultSlotForTarget,
  isHttpUrl,
  isOwnGleamStarHost,
  isWorkspaceOriginAllowed,
  normalizeOrigin,
  normalizeTargetKind,
  normalizeTargetSlot,
  originToMatchPattern,
  planLongImageSlices,
  sanitizeFilename,
  slotMetaForTarget,
} from "../shared/protocol.js";
import { IMAGE_GROUPS, dedupeKeyForUrl, detectSite } from "../shared/site-rules.js";
import { base64ToBytes, buildZipUint8Array } from "../shared/zip-builder.js";

const BASKET_STORAGE_KEY = "gs_collector_basket_v1";
const TIP_DISMISSED_KEY = "gs_collector_tip_dismissed_v1";

const state = {
  settings: null,
  workspaces: [],
  selectedWorkspaceTabId: null,
  pendingTransfers: [],
  activeTab: null,
  session: null,
  scan: null,
  targetKind: "generate",
  targetSlot: "reference",
  tipDismissed: false,
  activeGroup: "all",
  filterOpen: false,
  minDim: 200,
  aspectFilter: "all",
  sortMode: "page",
  selectedOrder: [],
  capturedItems: [],
  basket: [],
  splitTallImages: false,
  previewCache: new Map(),
  previewLoading: new Set(),
  importing: false,
  downloading: false,
  capturing: false,
  currentImportId: "",
  failedItems: [],
  previewModalItem: null,
};

let spaRescanTimer = null;
let workspaceRefreshTimer = null;
let lastScannedUrl = "";
let lastGridSignature = "";

const els = {
  btnWorkspacePill: document.getElementById("btnWorkspacePill"),
  wsPillText: document.getElementById("wsPillText"),
  btnBindCurrent: document.getElementById("btnBindCurrent"),
  btnOpenGuide: document.getElementById("btnOpenGuide"),
  btnOpenSettings: document.getElementById("btnOpenSettings"),
  targetKindSelect: document.getElementById("targetKindSelect"),
  slotSegGroup: document.getElementById("slotSegGroup"),
  slotSingleBadge: document.getElementById("slotSingleBadge"),
  btnSlotReference: document.getElementById("btnSlotReference"),
  btnSlotProduct: document.getElementById("btnSlotProduct"),
  quotaPill: document.getElementById("quotaPill"),
  firstRunTip: document.getElementById("firstRunTip"),
  btnTipOpenGuide: document.getElementById("btnTipOpenGuide"),
  btnDismissTip: document.getElementById("btnDismissTip"),
  pendingBanner: document.getElementById("pendingBanner"),
  loginGateNotice: document.getElementById("loginGateNotice"),
  groupTabs: document.getElementById("groupTabs"),
  siteDotBadge: document.getElementById("siteDotBadge"),
  btnRescan: document.getElementById("btnRescan"),
  btnAutoScroll: document.getElementById("btnAutoScroll"),
  btnAreaCapture: document.getElementById("btnAreaCapture"),
  btnToggleFilter: document.getElementById("btnToggleFilter"),
  filterActiveDot: document.getElementById("filterActiveDot"),
  btnSelectAllGroup: document.getElementById("btnSelectAllGroup"),
  btnClearSelect: document.getElementById("btnClearSelect"),
  filterDrawer: document.getElementById("filterDrawer"),
  minDimSelect: document.getElementById("minDimSelect"),
  aspectSelect: document.getElementById("aspectSelect"),
  sortSelect: document.getElementById("sortSelect"),
  btnCopyProductMeta: document.getElementById("btnCopyProductMeta"),
  emptyState: document.getElementById("emptyState"),
  emptyTitle: document.getElementById("emptyTitle"),
  emptyHint: document.getElementById("emptyHint"),
  imageGrid: document.getElementById("imageGrid"),
  wrapSplitTall: document.getElementById("wrapSplitTall"),
  chkSplitTall: document.getElementById("chkSplitTall"),
  labelSplitTall: document.getElementById("labelSplitTall"),
  statusLine: document.getElementById("statusLine"),
  errorLine: document.getElementById("errorLine"),
  progressWrap: document.getElementById("progressWrap"),
  progressBar: document.getElementById("progressBar"),
  btnDownloadLocal: document.getElementById("btnDownloadLocal"),
  btnAddToBasket: document.getElementById("btnAddToBasket"),
  btnRetryFailed: document.getElementById("btnRetryFailed"),
  btnCancelImport: document.getElementById("btnCancelImport"),
  btnImport: document.getElementById("btnImport"),
  settingsModal: document.getElementById("settingsModal"),
  btnCloseSettings: document.getElementById("btnCloseSettings"),
  workspacePickerField: document.getElementById("workspacePickerField"),
  workspaceSelect: document.getElementById("workspaceSelect"),
  btnFocusWorkspace: document.getElementById("btnFocusWorkspace"),
  inputWorkspaceUrl: document.getElementById("inputWorkspaceUrl"),
  btnAddWorkspaceUrl: document.getElementById("btnAddWorkspaceUrl"),
  boundOriginsList: document.getElementById("boundOriginsList"),
  chkPreferHighRes: document.getElementById("chkPreferHighRes"),
  chkAutoSwitch: document.getElementById("chkAutoSwitch"),
  chkDefaultSplitTall: document.getElementById("chkDefaultSplitTall"),
  guideModal: document.getElementById("guideModal"),
  btnCloseGuide: document.getElementById("btnCloseGuide"),
  btnGuideGotIt: document.getElementById("btnGuideGotIt"),
  previewModal: document.getElementById("previewModal"),
  previewMeta: document.getElementById("previewMeta"),
  previewImg: document.getElementById("previewImg"),
  btnClosePreview: document.getElementById("btnClosePreview"),
  btnPreviewCopyUrl: document.getElementById("btnPreviewCopyUrl"),
  btnPreviewToggle: document.getElementById("btnPreviewToggle"),
};

// ---- Basket Persistence ----

async function loadBasket() {
  try {
    const stored = await chrome.storage.session.get(BASKET_STORAGE_KEY);
    state.basket = Array.isArray(stored?.[BASKET_STORAGE_KEY]) ? stored[BASKET_STORAGE_KEY] : [];
  } catch {
    state.basket = [];
  }
}

async function loadTipState() {
  try {
    const stored = await chrome.storage.local.get(TIP_DISMISSED_KEY);
    state.tipDismissed = Boolean(stored?.[TIP_DISMISSED_KEY]);
  } catch {
    state.tipDismissed = false;
  }
}

async function dismissTip() {
  if (state.tipDismissed) return;
  state.tipDismissed = true;
  els.firstRunTip.hidden = true;
  try {
    await chrome.storage.local.set({ [TIP_DISMISSED_KEY]: true });
  } catch {
    // Ignore storage errors
  }
}

async function saveBasket() {
  try {
    await chrome.storage.session.set({ [BASKET_STORAGE_KEY]: state.basket });
  } catch {
    // Ignore storage errors
  }
}

// ---- Helpers ----

function currentWorkspace() {
  if (!state.workspaces.length) return null;
  if (state.selectedWorkspaceTabId) {
    const matched = state.workspaces.find((w) => w.tabId === state.selectedWorkspaceTabId);
    if (matched) return matched;
  }
  return state.workspaces[0] || null;
}

function currentTargetLimits() {
  const def = COMMERCE_TARGETS[state.targetKind] || COMMERCE_TARGETS.replica;
  const slotInfo = slotMetaForTarget(state.targetKind, state.targetSlot);
  const ws = currentWorkspace();
  const targetLive = ws?.state?.targets?.[state.targetKind];
  const live = slotInfo.slot === "product" ? targetLive?.product : (targetLive?.reference || targetLive);
  const limit = Number(live?.limit) || slotInfo.defaultLimit;
  const current = Number(live?.current) || 0;
  const remaining = live ? Math.max(0, Number(live.remaining) || 0) : limit;
  return {
    ...def,
    slot: slotInfo.slot,
    slotLabel: live?.slotLabel || slotInfo.slotLabel,
    limit,
    current,
    remaining,
    connected: Boolean(ws && ws.state?.authenticated),
  };
}

function isBasketView() {
  return state.activeGroup === "basket";
}

function activeImportItems() {
  if (isBasketView()) return [...state.basket];
  const pageUrl = state.scan?.url || state.activeTab?.url || "";
  const pageSite = state.scan?.site?.name || "采图";
  return state.selectedOrder
    .map(imageById)
    .filter(Boolean)
    .map((item) => ({ ...item, sourceUrl: pageUrl, sourceSite: pageSite }));
}

function matchesFilters(img) {
  if (state.minDim > 0 && img.width > 0 && img.height > 0) {
    if (Math.max(img.width, img.height) < state.minDim) return false;
  }
  if (state.aspectFilter !== "all") {
    const bucket = classifyAspectBucket(img.width, img.height);
    if (bucket !== state.aspectFilter) return false;
  }
  return true;
}

function allPageImages() {
  const scanned = Array.isArray(state.scan?.images) ? state.scan.images : [];
  if (!state.capturedItems.length) return scanned;
  return [...state.capturedItems, ...scanned];
}

function visibleImages() {
  if (isBasketView()) return state.basket;
  const all = allPageImages();
  if (state.activeGroup === "selected") {
    const map = new Map(all.map((item) => [item.id, item]));
    return state.selectedOrder.map((id) => map.get(id)).filter(Boolean);
  }
  const filtered = all.filter((img) => {
    if (state.activeGroup !== "all" && img.group !== state.activeGroup) return false;
    return matchesFilters(img);
  });
  if (state.sortMode === "resolution") {
    return [...filtered].sort((a, b) => {
      const areaA = (a.width || 0) * (a.height || 0);
      const areaB = (b.width || 0) * (b.height || 0);
      if (areaB !== areaA) return areaB - areaA;
      return (a.order ?? 0) - (b.order ?? 0);
    });
  }
  return filtered;
}

function imageById(id) {
  return allPageImages().find((item) => item.id === id) || null;
}

function previewCacheKey(item) {
  return dedupeKeyForUrl(item.fallbackUrl || item.url || item.id);
}

function setStatus(text) {
  els.statusLine.textContent = text || "";
  els.statusLine.hidden = !text;
}

function setError(text) {
  els.errorLine.textContent = text || "";
  els.errorLine.hidden = !text;
}

function setProgress(percent) {
  if (percent == null || percent < 0) {
    els.progressWrap.hidden = true;
    els.progressBar.style.width = "0%";
    return;
  }
  els.progressWrap.hidden = false;
  els.progressBar.style.width = `${Math.max(4, Math.min(100, percent))}%`;
}

function trimSelectionToSlotCapacity() {
  const limits = currentTargetLimits();
  const cap = limits.connected ? limits.remaining : limits.limit;
  if (cap >= 0 && state.selectedOrder.length > cap) {
    state.selectedOrder = state.selectedOrder.slice(0, cap);
  }
}

function shortSlotName(kind, slot) {
  const def = COMMERCE_TARGETS[kind];
  if (def && def.supportsProductSlot === false) {
    return def.slotLabel || "参考图";
  }
  if (kind === "video") {
    return slot === "product" ? "参考图" : "首尾帧";
  }
  if (kind === "batch_same" || kind === "batch_varied") {
    return slot === "product" ? "待处理" : "参考图";
  }
  if (slot === "product") {
    if (kind === "try_on") return "服装图";
    if (kind === "non_entity") return "样张图";
    if (kind.startsWith("workshop_")) return "原图";
    return "商品原图";
  }
  if (kind === "try_on") return "模特图";
  return "参考图";
}

// ---- Render ----

function renderHeader() {
  const ws = currentWorkspace();
  const activeUrl = state.activeTab?.url || "";
  const activeOrigin = normalizeOrigin(activeUrl);
  const alreadyBound = Boolean(
    activeOrigin &&
      (isWorkspaceOriginAllowed(activeOrigin, state.settings?.workspaceOrigins) || isOwnGleamStarHost(activeOrigin)),
  );

  if (ws && ws.state?.authenticated) {
    els.btnWorkspacePill.className = "sp-ws-pill connected";
    els.wsPillText.textContent = ws.state.username || ws.state.siteName || "已连接";
    els.btnWorkspacePill.title = `已连接：${ws.state.siteName || ws.origin}（点击切回工作台）`;
  } else if (ws && ws.bridgeReady === false) {
    els.btnWorkspacePill.className = "sp-ws-pill disconnected";
    els.wsPillText.textContent = "待刷新";
    els.btnWorkspacePill.title = "检测到已打开工作台，但页面暂未就绪（请刷新工作台，或确认该站点已更新支持采图插件）";
  } else if (ws) {
    els.btnWorkspacePill.className = "sp-ws-pill disconnected";
    els.wsPillText.textContent = "未登录";
    els.btnWorkspacePill.title = "工作台尚未登录，点击前往登录";
  } else {
    els.btnWorkspacePill.className = "sp-ws-pill disconnected";
    els.wsPillText.textContent = "未连接";
    els.btnWorkspacePill.title = "未发现打开的工作台，请先打开工作台页面";
  }

  const isKnownEcommerce = Boolean(activeUrl && detectSite(activeUrl).id !== "generic");
  els.btnBindCurrent.hidden = !activeOrigin || alreadyBound || isKnownEcommerce;
}

function renderDestinationBar() {
  const def = COMMERCE_TARGETS[state.targetKind] || COMMERCE_TARGETS.replica;
  const hasDualSlots = def.supportsProductSlot !== false;
  if (!hasDualSlots && state.targetSlot !== "reference") {
    state.targetSlot = "reference";
  }
  els.targetKindSelect.value = state.targetKind;
  els.slotSegGroup.hidden = !hasDualSlots;
  els.slotSingleBadge.hidden = hasDualSlots;
  if (hasDualSlots) {
    els.btnSlotReference.textContent = shortSlotName(state.targetKind, "reference");
    els.btnSlotProduct.textContent = shortSlotName(state.targetKind, "product");
    els.btnSlotReference.classList.toggle("active", state.targetSlot === "reference");
    els.btnSlotProduct.classList.toggle("active", state.targetSlot === "product");
  } else {
    els.slotSingleBadge.textContent = shortSlotName(state.targetKind, "reference");
  }
  els.firstRunTip.hidden = state.tipDismissed;

  const info = currentTargetLimits();
  if (info.connected) {
    els.quotaPill.textContent = info.remaining > 0 ? `剩 ${info.remaining}` : "已满";
    els.quotaPill.classList.toggle("full", info.remaining <= 0);
    els.quotaPill.title = `${info.label} · ${info.slotLabel}（已用 ${info.current} / ${info.limit}）`;
  } else {
    els.quotaPill.textContent = `限 ${info.limit}`;
    els.quotaPill.classList.remove("full");
    els.quotaPill.title = `${info.label} · ${info.slotLabel}上限 ${info.limit} 张`;
  }
}

function renderBanners() {
  const first = state.pendingTransfers[0];
  if (!first) {
    els.pendingBanner.hidden = true;
    els.pendingBanner.innerHTML = "";
  } else {
    const kind = normalizeTargetKind(first.targetKind);
    const target = COMMERCE_TARGETS[kind];
    els.pendingBanner.hidden = false;
    els.pendingBanner.innerHTML = `
      <span>有 ${first.count} 张待导入「${target.shortLabel}」</span>
      <span class="sp-banner-actions">
        <button type="button" class="sp-btn sp-btn-primary sp-btn-xs" data-resume="${first.transferId}">继续导入</button>
        <button type="button" class="sp-btn sp-btn-soft sp-btn-xs" data-discard="${first.transferId}">丢弃</button>
      </span>
    `;
  }

  if (state.scan?.loginGate?.blocked) {
    els.loginGateNotice.hidden = false;
    els.loginGateNotice.textContent = state.scan.loginGate.reason;
  } else {
    els.loginGateNotice.hidden = true;
    els.loginGateNotice.textContent = "";
  }
}

function renderControls() {
  const isOwnWorkspace = Boolean(state.scan?.isOwnWorkspace);
  const site = isOwnWorkspace
    ? { name: "本站工作台", badgeColor: "#2563eb" }
    : (state.scan?.site || { name: "网页", badgeColor: "#475569" });
  els.siteDotBadge.textContent = site.name.split(" / ")[0];
  els.siteDotBadge.style.background = site.badgeColor || "#475569";
  els.siteDotBadge.title = state.scan?.productMeta?.productName || state.scan?.title || site.name;

  const scrolling = Boolean(state.scan?.scrolling);
  els.btnAutoScroll.textContent = scrolling ? "停止" : "加载详情";
  els.btnAutoScroll.classList.toggle("active", scrolling);
  els.btnAutoScroll.disabled = isOwnWorkspace || Boolean(state.scan?.unsupported);
  els.btnAreaCapture.disabled = state.capturing || isOwnWorkspace || Boolean(state.scan?.unsupported);
  els.btnRescan.disabled = isOwnWorkspace;

  const hasFilter = state.minDim !== 200 || state.aspectFilter !== "all" || state.sortMode !== "page";
  els.filterActiveDot.hidden = !hasFilter;
  els.btnToggleFilter.classList.toggle("active", state.filterOpen || hasFilter);
  els.filterDrawer.hidden = !state.filterOpen || isOwnWorkspace;

  const hasProductCopy = !isOwnWorkspace && Boolean(state.scan?.productMeta?.productName || state.scan?.productMeta?.productNotes);
  els.btnCopyProductMeta.hidden = !hasProductCopy;

  const all = allPageImages();
  const filtered = all.filter(matchesFilters);
  const counts = {
    all: filtered.length,
    main: 0,
    sku: 0,
    detail: 0,
    other: 0,
    selected: state.selectedOrder.length,
    basket: state.basket.length,
  };
  for (const img of filtered) {
    counts[img.group] = (counts[img.group] || 0) + 1;
  }

  const defs = [
    { key: "all", label: "全部" },
    { key: "main", label: "主图" },
    { key: "sku", label: "SKU" },
    { key: "detail", label: "详情" },
    { key: "other", label: "其他" },
    { key: "selected", label: "已选" },
    { key: "basket", label: "采图篮" },
  ];

  els.groupTabs.innerHTML = "";
  for (const g of defs) {
    if (g.key === "basket" && !counts.basket && state.activeGroup !== "basket") continue;
    if (g.key === "selected" && !counts.selected && state.activeGroup !== "selected") continue;
    if (!["all", "basket", "selected"].includes(g.key) && !counts[g.key]) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sp-tab${state.activeGroup === g.key ? " active" : ""}`;
    btn.textContent = `${g.label} ${counts[g.key] || 0}`;
    btn.addEventListener("click", () => {
      state.activeGroup = g.key;
      renderAll();
    });
    els.groupTabs.appendChild(btn);
  }

  const hasSelection = isBasketView() ? state.basket.length > 0 : state.selectedOrder.length > 0;
  els.btnSelectAllGroup.hidden = isOwnWorkspace || state.activeGroup === "selected" || isBasketView();
  els.btnClearSelect.hidden = !hasSelection;
  els.btnClearSelect.textContent = isBasketView() ? "清空篮" : "清空";
}

async function loadFallbackPreview(item, imgEl) {
  const key = previewCacheKey(item);
  if (state.previewCache.has(key)) {
    imgEl.src = state.previewCache.get(key);
    return;
  }
  if (state.previewLoading.has(key)) return;
  state.previewLoading.add(key);
  try {
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_PREVIEW_IMAGE,
      payload: {
        url: item.fallbackUrl || item.url,
        fallbackUrl: item.url,
        sourceUrl: item.sourceUrl || state.scan?.url || state.activeTab?.url || "",
      },
    });
    if (resp?.ok && resp.dataUrl) {
      state.previewCache.set(key, resp.dataUrl);
      if (imgEl.isConnected) imgEl.src = resp.dataUrl;
    }
  } finally {
    state.previewLoading.delete(key);
  }
}

function syncGridSelectionInPlace() {
  const cards = els.imageGrid.querySelectorAll(".sp-card[data-item-id]");
  for (const card of cards) {
    const id = card.dataset.itemId;
    const orderIdx = state.selectedOrder.indexOf(id);
    const isSelected = orderIdx >= 0;
    card.classList.toggle("selected", isSelected);
    card.setAttribute("aria-pressed", String(isSelected));
    const thumb = card.querySelector(".sp-card-thumb");
    if (!thumb) continue;
    let badge = thumb.querySelector(".sp-card-order");
    if (isSelected) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "sp-card-order";
        thumb.appendChild(badge);
      }
      badge.textContent = String(orderIdx + 1);
    } else if (badge) {
      badge.remove();
    }
  }
}

function toggleSelection(itemId) {
  if (state.importing) return;
  const idx = state.selectedOrder.indexOf(itemId);
  if (idx >= 0) {
    state.selectedOrder.splice(idx, 1);
    if (state.activeGroup === "selected") {
      if (!state.selectedOrder.length) state.activeGroup = "all";
      setError("");
      renderControls();
      renderGrid();
      renderFooter();
      return;
    }
    setError("");
    syncGridSelectionInPlace();
    renderControls();
    renderFooter();
    return;
  }
  const limits = currentTargetLimits();
  const maxAllowed = limits.connected ? limits.remaining : limits.limit;
  if (maxAllowed <= 0) {
    setError(`「${limits.shortLabel}·${limits.slotLabel}」已满（上限 ${limits.limit} 张），请先在工作台清理或切换槽位。`);
    return;
  }
  if (state.selectedOrder.length >= maxAllowed) {
    setError(`最多还可添加 ${maxAllowed} 张${limits.slotLabel}。`);
    return;
  }
  state.selectedOrder.push(itemId);
  setError("");
  syncGridSelectionInPlace();
  renderControls();
  renderFooter();
}

function moveOrderInList(list, index, delta) {
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= list.length) return list;
  const copy = [...list];
  const [moved] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, moved);
  return copy;
}

function moveSelectedItem(itemId, delta) {
  const index = state.selectedOrder.indexOf(itemId);
  state.selectedOrder = moveOrderInList(state.selectedOrder, index, delta);
  renderGrid();
  renderFooter();
}

async function moveBasketItem(index, delta) {
  state.basket = moveOrderInList(state.basket, index, delta);
  await saveBasket();
  renderGrid();
  renderFooter();
}

async function removeBasketItem(index) {
  state.basket.splice(index, 1);
  await saveBasket();
  if (!state.basket.length && isBasketView()) state.activeGroup = "all";
  renderAll();
}

async function addSelectedToBasket() {
  const pageUrl = state.scan?.url || state.activeTab?.url || "";
  const pageSite = state.scan?.site?.name?.split(" / ")[0] || "网页";
  const selected = state.selectedOrder.map(imageById).filter(Boolean);
  if (!selected.length) return;

  const existingKeys = new Set(state.basket.map((it) => dedupeKeyForUrl(it.url)));
  let added = 0;
  for (const item of selected) {
    if (state.basket.length >= 20) break;
    const key = dedupeKeyForUrl(item.url);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    state.basket.push({
      id: `bsk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      url: item.url,
      fallbackUrl: item.fallbackUrl,
      previewUrl: item.previewUrl,
      inlineBase64: item.inlineBase64 || "",
      mime: item.mime || "",
      isCapture: Boolean(item.isCapture),
      upgraded: item.upgraded,
      width: item.width,
      height: item.height,
      group: item.group,
      alt: item.alt || "",
      sourceUrl: item.sourceUrl || pageUrl,
      sourceSite: item.sourceSite || pageSite,
    });
    added += 1;
  }
  await saveBasket();
  state.selectedOrder = [];
  if (state.activeGroup === "selected") state.activeGroup = "all";
  setError("");
  setStatus(added > 0 ? `已加入 ${added} 张到采图篮（共 ${state.basket.length} 张），可继续逛其他页面挑选。` : "所选图片已在采图篮中或已满 20 张。");
  renderAll();
}

function renderCardOverlayBadges(badgesEl, item, showSite) {
  const dimText = item.width > 0 && item.height > 0 ? `${item.width}×${item.height}` : "";
  const isTall = classifyAspectBucket(item.width, item.height) === "tall";
  const rightTags = [
    item.isCapture ? '<span class="sp-mini-tag capture">截图</span>' : "",
    showSite && item.sourceSite ? `<span class="sp-mini-tag site">${item.sourceSite}</span>` : "",
    isTall ? '<span class="sp-mini-tag tall">长图</span>' : "",
  ].filter(Boolean).join("");
  badgesEl.innerHTML = `${dimText ? `<span class="sp-dim-pill">${dimText}</span>` : "<span></span>"}<span class="sp-badge-group">${rightTags}</span>`;
}

function renderGrid() {
  const list = visibleImages();
  els.imageGrid.innerHTML = "";

  if (!list.length) {
    els.emptyState.hidden = false;
    if (isBasketView()) {
      els.emptyTitle.textContent = "采图篮是空的";
      els.emptyHint.textContent = "选图后点「+ 采图篮」，可跨多个商品页汇总一起导入。";
    } else if (state.scan?.isOwnWorkspace) {
      els.emptyTitle.textContent = "当前在工作台页面";
      els.emptyHint.textContent = "已自动跳过当前工作台。切到淘宝、1688、京东、拼多多、抖音商城、美团、小红书等商品页即可继续采图。";
    } else if (state.scan?.unsupported) {
      els.emptyTitle.textContent = "请切到商品或笔记页面";
      els.emptyHint.textContent = "支持淘宝、天猫、1688、京东、拼多多、抖音商城、美团、小红书、快手、得物、唯品会等及各类独立站。";
    } else if (state.scan?.loginGate?.blocked) {
      els.emptyTitle.textContent = "等待左侧网页完成登录";
      els.emptyHint.textContent = "在左侧网页完成账号登录或验证后，点击上方「刷新」。";
    } else if (state.scan?.images?.length) {
      els.emptyTitle.textContent = "当前筛选下无图片";
      els.emptyHint.textContent = "点「筛选」放宽尺寸或比例限制，或切回「全部」。";
    } else {
      els.emptyTitle.textContent = "暂未扫描到可用图片";
      els.emptyHint.textContent = "点击「加载详情」自动滚动加载、点「刷新」重试，或用「截屏」手动框选画面。";
    }
    return;
  }

  els.emptyState.hidden = true;
  const frag = document.createDocumentFragment();
  const inBasket = isBasketView();
  const inOrderView = inBasket || state.activeGroup === "selected";

  for (let listIndex = 0; listIndex < list.length; listIndex += 1) {
    const item = list[listIndex];
    const orderIdx = inBasket ? listIndex : state.selectedOrder.indexOf(item.id);
    const isSelected = inBasket || orderIdx >= 0;

    const card = document.createElement("div");
    card.className = `sp-card${isSelected ? " selected" : ""}`;
    card.dataset.itemId = item.id;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-pressed", String(isSelected));

    const thumb = document.createElement("div");
    thumb.className = "sp-card-thumb";

    const badges = document.createElement("div");
    badges.className = "sp-card-badges";
    renderCardOverlayBadges(badges, item, inBasket);

    const img = document.createElement("img");
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.alt = item.alt || "候选参考图";
    img.src = state.previewCache.get(previewCacheKey(item)) || item.previewUrl || item.fallbackUrl || item.url;
    img.addEventListener("load", () => {
      if ((item.width <= 0 || item.height <= 0) && img.naturalWidth > 0 && img.naturalHeight > 0) {
        item.width = img.naturalWidth;
        item.height = img.naturalHeight;
        renderCardOverlayBadges(badges, item, inBasket);
        renderFooter();
      }
    });
    img.addEventListener("error", () => {
      if (!img.dataset.retried) {
        img.dataset.retried = "1";
        loadFallbackPreview(item, img);
      } else {
        thumb.innerHTML = `<span class="sp-card-placeholder">缩略图受限<br/>仍可直接导入</span>`;
      }
    });
    thumb.appendChild(img);

    if (isSelected) {
      const badge = document.createElement("span");
      badge.className = "sp-card-order";
      badge.textContent = String(orderIdx + 1);
      thumb.appendChild(badge);
    }

    const zoomBtn = document.createElement("button");
    zoomBtn.type = "button";
    zoomBtn.className = "sp-card-zoom";
    zoomBtn.textContent = "⤢";
    zoomBtn.title = "放大查看";
    zoomBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openPreviewModal(item);
    });
    thumb.appendChild(zoomBtn);
    thumb.appendChild(badges);
    card.appendChild(thumb);

    if (inOrderView) {
      const totalLen = inBasket ? state.basket.length : state.selectedOrder.length;
      const reorderBar = document.createElement("div");
      reorderBar.className = "sp-reorder-bar";
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "sp-reorder-btn";
      prevBtn.textContent = "←";
      prevBtn.title = "前移";
      prevBtn.disabled = orderIdx <= 0;
      prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (inBasket) void moveBasketItem(orderIdx, -1);
        else moveSelectedItem(item.id, -1);
      });
      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "sp-reorder-btn";
      nextBtn.textContent = "→";
      nextBtn.title = "后移";
      nextBtn.disabled = orderIdx >= totalLen - 1;
      nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (inBasket) void moveBasketItem(orderIdx, 1);
        else moveSelectedItem(item.id, 1);
      });
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "sp-reorder-btn";
      removeBtn.textContent = "✕";
      removeBtn.title = "移除";
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (inBasket) void removeBasketItem(orderIdx);
        else toggleSelection(item.id);
      });
      reorderBar.append(prevBtn, nextBtn, removeBtn);
      card.appendChild(reorderBar);
    }

    card.addEventListener("click", () => {
      if (!inOrderView) toggleSelection(item.id);
    });
    card.addEventListener("keydown", (event) => {
      if (!inOrderView && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        toggleSelection(item.id);
      }
    });
    frag.appendChild(card);
  }
  els.imageGrid.appendChild(frag);
}

function renderFooter() {
  const limits = currentTargetLimits();
  const items = activeImportItems();
  const count = items.length;
  const maxAllowed = limits.connected ? limits.remaining : limits.limit;

  // Show tall-image split tip ONLY when user actually selected at least one tall image
  const tallItems = items.filter((item) => classifyAspectBucket(item.width, item.height) === "tall");
  const showSplitTip = tallItems.length > 0 && maxAllowed >= 2;
  els.wrapSplitTall.hidden = !showSplitTip;
  els.chkSplitTall.checked = state.splitTallImages;
  if (showSplitTip) {
    let estimatedTotal = count;
    if (state.splitTallImages) {
      let extraBudget = Math.max(0, maxAllowed - count);
      for (const item of tallItems) {
        const slices = planLongImageSlices(item.width, item.height, { maxSlices: Math.min(6, 1 + extraBudget) });
        if (slices && slices.length > 1) {
          const extra = slices.length - 1;
          estimatedTotal += extra;
          extraBudget = Math.max(0, extraBudget - extra);
        }
      }
    }
    els.labelSplitTall.textContent = state.splitTallImages && estimatedTotal > count
      ? `自动切分超长详情图（将拆为 ${estimatedTotal} 张）`
      : `检测到 ${tallItems.length} 张长图 · 勾选按屏自动切分`;
  }

  const busy = state.importing || state.downloading;
  els.btnDownloadLocal.hidden = busy || count === 0;
  els.btnAddToBasket.hidden = isBasketView() || busy || count === 0;
  els.btnCancelImport.hidden = !busy;
  els.btnRetryFailed.hidden = busy || state.failedItems.length === 0;
  if (state.failedItems.length > 0) {
    els.btnRetryFailed.textContent = `重试(${state.failedItems.length})`;
  }

  els.btnImport.disabled = busy || count === 0;
  const targetShort = limits.shortLabel || "工作台";
  const hasDualSlots = limits.supportsProductSlot !== false;
  const slotText = hasDualSlots ? shortSlotName(state.targetKind, state.targetSlot) : "";
  if (state.importing) {
    els.btnImport.textContent = "导入中…";
  } else if (state.downloading) {
    els.btnImport.textContent = "打包中…";
  } else if (count > 0) {
    const prefix = isBasketView() ? "导入采图篮" : "导入";
    els.btnImport.textContent = slotText
      ? `${prefix} ${count} 张到「${targetShort}」${slotText}`
      : `${prefix} ${count} 张到「${targetShort}」`;
  } else {
    els.btnImport.textContent = `勾选图片，导入到「${targetShort}」`;
  }
}

function renderSettingsModal() {
  const settings = state.settings || {};
  els.inputWorkspaceUrl.value = settings.defaultWorkspaceUrl || "";
  els.chkPreferHighRes.checked = settings.preferHighRes !== false;
  els.chkAutoSwitch.checked = settings.autoSwitchToWorkspace !== false;
  els.chkDefaultSplitTall.checked = Boolean(settings.splitTallImages);

  const ws = currentWorkspace();
  if (state.workspaces.length > 0) {
    els.workspacePickerField.hidden = false;
    els.workspaceSelect.innerHTML = "";
    for (const item of state.workspaces) {
      const opt = document.createElement("option");
      opt.value = String(item.tabId);
      const name = item.state?.siteName || item.title || item.origin;
      const suffix = item.state?.authenticated
        ? (item.state.username ? ` · ${item.state.username}` : " · 已登录")
        : item.bridgeReady === false
          ? " · 待刷新/未就绪"
          : " · 未登录";
      opt.textContent = `${name}${suffix}`;
      if (ws && item.tabId === ws.tabId) opt.selected = true;
      els.workspaceSelect.appendChild(opt);
    }
  } else {
    els.workspacePickerField.hidden = true;
  }

  els.boundOriginsList.innerHTML = "";
  const builtinLi = document.createElement("li");
  builtinLi.innerHTML = `
    <span class="sp-origin-text" title="打开受支持的工作台页面后自动识别连接，无需手动配置">受支持的工作台站点</span>
    <span class="sp-origin-badge">自动</span>
  `;
  els.boundOriginsList.appendChild(builtinLi);

  const origins = settings.workspaceOrigins || [];
  for (const origin of origins) {
    const li = document.createElement("li");
    const isDefault = normalizeOrigin(settings.defaultWorkspaceUrl || "") === origin;
    li.innerHTML = `
      <span class="sp-origin-text" title="${origin}">${origin}${isDefault ? " (默认)" : ""}</span>
      <button type="button" class="sp-tool-link" data-remove-origin="${origin}">移除</button>
    `;
    els.boundOriginsList.appendChild(li);
  }
}

function openPreviewModal(item) {
  state.previewModalItem = item;
  const slices = planLongImageSlices(item.width, item.height);
  const parts = [
    IMAGE_GROUPS[item.group]?.label || "图片",
    item.width > 0 ? `${item.width}×${item.height}` : "",
    slices ? `长图(约${slices.length}屏)` : "",
  ].filter(Boolean);
  els.previewMeta.textContent = parts.join(" · ");
  els.previewImg.src = state.previewCache.get(previewCacheKey(item)) || item.fallbackUrl || item.url;
  const inBasket = isBasketView();
  els.btnPreviewToggle.hidden = inBasket;
  if (!inBasket) {
    const selected = state.selectedOrder.includes(item.id);
    els.btnPreviewToggle.textContent = selected ? "取消选择" : "选择此图";
  }
  els.btnPreviewCopyUrl.textContent = "复制链接";
  els.previewModal.hidden = false;
}

function renderAll() {
  renderHeader();
  renderDestinationBar();
  renderBanners();
  renderControls();
  renderGrid();
  renderFooter();
}

// ---- Actions ----

async function ensureImageHostPermissions(items) {
  const urls = items.flatMap((it) => [it.url, it.fallbackUrl]).filter(isHttpUrl);
  const patterns = collectOriginPatternsFromUrls(urls);
  if (!patterns.length || !chrome.permissions?.contains || !chrome.permissions?.request) return;
  const missing = [];
  for (const pattern of patterns) {
    try {
      const has = await chrome.permissions.contains({ origins: [pattern] });
      if (!has) missing.push(pattern);
    } catch {
      // Ignore invalid pattern
    }
  }
  if (!missing.length) return;
  try {
    await chrome.permissions.request({ origins: missing });
  } catch {
    // Non-fatal
  }
}

async function getCurrentWindowId() {
  try {
    const win = await chrome.windows?.getCurrent?.();
    return win?.id || null;
  } catch {
    return null;
  }
}

async function refreshContext({ autoDetectTarget = false, skipGrid = false } = {}) {
  const windowId = await getCurrentWindowId();
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_GET_CONTEXT,
    payload: windowId ? { windowId } : {},
  });
  if (!resp?.ok) return;
  state.settings = resp.settings;
  if (state.settings?.splitTallImages && !state.splitTallImages) {
    state.splitTallImages = true;
  }
  state.workspaces = resp.workspaces || [];
  state.pendingTransfers = resp.pendingTransfers || [];
  const prevTabId = state.activeTab?.id || null;
  if (resp.activeTab?.url !== state.activeTab?.url) {
    state.captureNeedsPermission = false;
  }
  state.activeTab = resp.activeTab;
  state.session = resp.session || null;
  const sessionCaptures = Array.isArray(resp.capturedItems) ? resp.capturedItems : [];
  if (prevTabId !== (resp.activeTab?.id || null)) {
    state.capturedItems = [...sessionCaptures];
  } else if (sessionCaptures.length) {
    const existingIds = new Set(state.capturedItems.map((it) => it.id));
    for (const item of sessionCaptures) {
      if (item?.id && !existingIds.has(item.id)) {
        state.capturedItems.unshift(item);
        existingIds.add(item.id);
      }
    }
  }

  const currentSelected = state.workspaces.find((w) => w.tabId === state.selectedWorkspaceTabId);
  const firstAuthed = state.workspaces.find((w) => w.state?.authenticated);
  if (!currentSelected) {
    state.selectedWorkspaceTabId = (firstAuthed || state.workspaces[0])?.tabId || null;
  } else if (!currentSelected.state?.authenticated && firstAuthed) {
    // Auto-upgrade to an authenticated workspace tab instead of staying stuck on an unauthenticated one
    state.selectedWorkspaceTabId = firstAuthed.tabId;
  }
  if (autoDetectTarget) {
    if (state.session?.targetKind) {
      state.targetKind = normalizeTargetKind(state.session.targetKind);
      state.targetSlot = slotMetaForTarget(state.targetKind, normalizeTargetSlot(state.session.slot)).slot;
      if (state.session.sourceTabId) state.selectedWorkspaceTabId = state.session.sourceTabId;
    } else if (currentWorkspace()?.state?.activeKind) {
      const nextKind = normalizeTargetKind(currentWorkspace().state.activeKind);
      const kindChanged = nextKind !== state.targetKind;
      state.targetKind = nextKind;
      state.targetSlot = kindChanged
        ? defaultSlotForTarget(nextKind)
        : slotMetaForTarget(nextKind, state.targetSlot).slot;
    }
  }
  if (skipGrid) {
    renderHeader();
    renderDestinationBar();
    renderBanners();
    renderFooter();
  } else {
    renderAll();
  }
}

async function scanActivePage({ resetSelection = false, showFeedback = false } = {}) {
  setError("");
  if (showFeedback) {
    els.btnRescan.disabled = true;
    els.btnRescan.textContent = "扫描中…";
  }
  try {
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_SCAN_ACTIVE_TAB,
      payload: state.activeTab?.id ? { tabId: state.activeTab.id } : {},
    });
    state.scan = resp || null;
    lastScannedUrl = resp?.url || state.activeTab?.url || "";
    lastGridSignature = `${resp?.url || ""}|${resp?.scrolling ? 1 : 0}|${(resp?.images || []).map((i) => i.id).join(",")}`;
    if (resp?.session?.targetKind) {
      state.targetKind = normalizeTargetKind(resp.session.targetKind);
      state.targetSlot = slotMetaForTarget(state.targetKind, normalizeTargetSlot(resp.session.slot)).slot;
      if (resp.session.sourceTabId) state.selectedWorkspaceTabId = resp.session.sourceTabId;
    }
    if (resetSelection) {
      state.selectedOrder = [];
      state.failedItems = [];
      if (!isBasketView()) state.activeGroup = "all";
    } else {
      const validIds = new Set(allPageImages().map((i) => i.id));
      state.selectedOrder = state.selectedOrder.filter((id) => validIds.has(id));
    }
    if (showFeedback) {
      setStatus(resp?.ok ? `已刷新，共发现 ${resp.images?.length || 0} 张图片` : (resp?.error || "未能扫描当前页面"));
    }
    renderAll();
  } finally {
    if (showFeedback) {
      els.btnRescan.disabled = false;
      els.btnRescan.textContent = "刷新";
    }
  }
}

async function startImport(explicitItems = null) {
  if (state.importing || state.downloading) return;
  const fromBasket = !explicitItems && isBasketView();
  const items = explicitItems || activeImportItems();
  if (!items.length) return;

  const limits = currentTargetLimits();
  const maxOutputCount = limits.connected ? limits.remaining : limits.limit;
  if (maxOutputCount <= 0) {
    setError(`「${limits.shortLabel}·${limits.slotLabel}」已满，请先在工作台清理后再导入。`);
    return;
  }

  const trimmedItems = items.slice(0, maxOutputCount);
  await ensureImageHostPermissions(trimmedItems);

  state.importing = true;
  state.failedItems = [];
  state.currentImportId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  setError("");
  setStatus(`正在提取 ${trimmedItems.length} 张图片…`);
  setProgress(8);
  renderFooter();

  try {
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_IMPORT_IMAGES,
      payload: {
        importId: state.currentImportId,
        items: trimmedItems,
        targetKind: state.targetKind,
        slot: state.targetSlot,
        sourceUrl: state.scan?.url || state.activeTab?.url || "",
        sourceTitle: state.scan?.title || state.activeTab?.title || "",
        sourceSite: fromBasket ? "采图篮" : (state.scan?.site?.name || "采图"),
        productMeta: null,
        splitTallImages: Boolean(state.splitTallImages),
        maxOutputCount,
        preferredWorkspaceTabId: state.selectedWorkspaceTabId,
        activeTabId: state.activeTab?.id || null,
      },
    });
    state.failedItems = Array.isArray(resp?.failedItems) ? resp.failedItems : [];
    if (resp?.ok && resp.delivered) {
      const kind = normalizeTargetKind(resp.targetKind || state.targetKind);
      const target = COMMERCE_TARGETS[kind];
      const details = [];
      if (resp.stats?.splitSourceCount > 0) details.push(`长图拆分为 ${resp.stats.splitCreatedCount} 屏`);
      if (state.failedItems.length) details.push(`${state.failedItems.length} 张失败可重试`);
      const suffix = details.length ? `（${details.join(" · ")}）` : "";
      setStatus(`已导入 ${resp.importedCount} 张到「${target.shortLabel}」${suffix}`);

      if (fromBasket) {
        const failedIds = new Set(state.failedItems.map((f) => f.id));
        state.basket = state.basket.filter((it) => failedIds.has(it.id));
        await saveBasket();
        if (!state.basket.length) state.activeGroup = "all";
      } else {
        state.selectedOrder = [];
        if (state.activeGroup === "selected") state.activeGroup = "all";
      }
      await refreshContext();
    } else if (resp?.ok && resp.queued) {
      setStatus(resp.message || "图片已暂存，请登录工作台后继续导入。");
      if (fromBasket) {
        state.basket = [];
        await saveBasket();
        state.activeGroup = "all";
      } else {
        state.selectedOrder = [];
      }
      await refreshContext();
    } else if (resp?.aborted) {
      setStatus("已取消导入");
    } else {
      setError(resp?.error || "导入失败，请重试。");
      setStatus("");
    }
  } catch (error) {
    setError(error?.message || "导入异常，请重试。");
    setStatus("");
  } finally {
    state.importing = false;
    state.currentImportId = "";
    setProgress(-1);
    renderFooter();
  }
}

async function requestAndBindOrigin(rawUrl, tabId = null) {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) {
    setError("请输入完整的 http:// 或 https:// 工作台地址。");
    return false;
  }
  const pattern = originToMatchPattern(origin);
  try {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      setError("需要授予该站点权限才能自动投递到工作台。");
      return false;
    }
  } catch {
    // Already statically granted
  }
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_BIND_WORKSPACE_ORIGIN,
    payload: { origin, url: origin, tabId },
  });
  if (!resp?.ok) {
    setError(resp?.error || "绑定工作台失败。");
    return false;
  }
  state.settings = resp.settings;
  state.workspaces = resp.workspaces || [];
  setError("");
  setStatus(`已绑定：${origin}`);
  renderSettingsModal();
  renderAll();
  return true;
}

// ---- Events ----

els.btnWorkspacePill.addEventListener("click", () => {
  const ws = currentWorkspace();
  if (ws) {
    chrome.runtime.sendMessage({ type: MSG.BG_FOCUS_WORKSPACE_TAB, payload: { tabId: ws.tabId } }).catch(() => {});
  } else {
    renderSettingsModal();
    els.settingsModal.hidden = false;
    els.inputWorkspaceUrl.focus();
  }
});

els.targetKindSelect.addEventListener("change", () => {
  const nextKind = normalizeTargetKind(els.targetKindSelect.value);
  const kindChanged = nextKind !== state.targetKind;
  state.targetKind = nextKind;
  state.targetSlot = kindChanged
    ? defaultSlotForTarget(nextKind)
    : slotMetaForTarget(nextKind, state.targetSlot).slot;
  trimSelectionToSlotCapacity();
  setError("");
  renderAll();
});

for (const btn of [els.btnSlotReference, els.btnSlotProduct]) {
  btn.addEventListener("click", () => {
    state.targetSlot = normalizeTargetSlot(btn.dataset.slot);
    trimSelectionToSlotCapacity();
    setError("");
    renderAll();
  });
}

els.btnRescan.addEventListener("click", () => scanActivePage({ resetSelection: false, showFeedback: true }));

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

function insertCapturedItem(item) {
  if (!item?.id) return;
  if (!state.capturedItems.some((existing) => existing.id === item.id)) {
    state.capturedItems.unshift(item);
  }
  if (isBasketView() || state.activeGroup === "detail" || state.activeGroup === "sku" || state.activeGroup === "other") {
    state.activeGroup = "all";
  }
  const limits = currentTargetLimits();
  const cap = limits.connected ? limits.remaining : limits.limit;
  if (cap === 1) {
    state.selectedOrder = [item.id];
  } else if (cap > 1 && state.selectedOrder.length < cap && !state.selectedOrder.includes(item.id)) {
    state.selectedOrder.push(item.id);
  }
  setError("");
  setStatus(`已截取区域图（${item.width}×${item.height}），可直接导入或存本地`);
  renderAll();
}

async function handleAreaCapture() {
  if (state.capturing || state.importing || state.downloading) return;
  if (state.captureNeedsPermission && chrome.permissions?.request) {
    const granted = await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
    if (!granted) {
      setError("未授予跨页截屏权限。你也可以在左侧网页右键「框选网页区域截屏」或按 Alt+Shift+X 直接截屏。");
      setStatus("");
      return;
    }
    state.captureNeedsPermission = false;
  }
  state.capturing = true;
  setError("");
  setStatus("请在左侧网页拖动鼠标框选要采集的区域（按 Esc 取消）…");
  renderControls();
  try {
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_START_AREA_CAPTURE,
      payload: { tabId: state.activeTab?.id || null },
    });
    if (resp?.ok && resp.item) {
      state.captureNeedsPermission = false;
      insertCapturedItem(resp.item);
    } else if (resp?.cancelled) {
      setStatus("已取消区域截屏");
    } else {
      if (resp?.needsCapturePermission) {
        state.captureNeedsPermission = true;
      }
      setError(resp?.error || "区域截屏失败，请重试。");
      setStatus("");
    }
  } catch (error) {
    setError(error?.message || "区域截屏异常，请重试。");
    setStatus("");
  } finally {
    state.capturing = false;
    renderControls();
  }
}

async function handleDownloadLocal() {
  if (state.importing || state.downloading) return;
  const fromBasket = isBasketView();
  const items = activeImportItems();
  if (!items.length) return;

  await ensureImageHostPermissions(items);

  state.downloading = true;
  state.failedItems = [];
  state.currentImportId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  setError("");
  setStatus(`正在提取 ${items.length} 张高清原图…`);
  setProgress(8);
  renderFooter();

  try {
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_PREPARE_DOWNLOAD_FILES,
      payload: {
        importId: state.currentImportId,
        items,
        sourceUrl: state.scan?.url || state.activeTab?.url || "",
        sourceSite: fromBasket ? "采图篮" : (state.scan?.site?.name?.split(" / ")[0] || "采图"),
        splitTallImages: Boolean(state.splitTallImages),
      },
    });
    state.failedItems = Array.isArray(resp?.failedItems) ? resp.failedItems : [];
    if (resp?.ok && Array.isArray(resp.files) && resp.files.length) {
      const files = resp.files;
      if (files.length === 1) {
        const single = files[0];
        const bytes = base64ToBytes(single.base64);
        triggerBlobDownload(new Blob([bytes], { type: single.mime || "image/png" }), single.name || "image.png");
        setStatus(`已保存高清原图：${single.name}`);
      } else {
        setStatus(`正在打包 ${files.length} 张原图为 ZIP…`);
        setProgress(96);
        const entries = files.map((file) => ({
          name: file.name,
          bytes: base64ToBytes(file.base64),
        }));
        const zipBytes = buildZipUint8Array(entries);
        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const stamp = `${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
        const sitePrefix = sanitizeFilename(
          fromBasket ? "采图篮" : (state.scan?.site?.name?.split(" / ")[0] || "网页"),
          "采图",
        );
        const zipName = `采图助手-${sitePrefix}-${files.length}张-${stamp}.zip`;
        triggerBlobDownload(new Blob([zipBytes], { type: "application/zip" }), zipName);
        const extra = state.failedItems.length ? `（${state.failedItems.length} 张失败）` : "";
        setStatus(`已打包下载 ${files.length} 张高清原图（ZIP）${extra}`);
      }
    } else if (resp?.aborted) {
      setStatus("已取消下载");
    } else {
      setError(resp?.error || "下载失败，请重试。");
      setStatus("");
    }
  } catch (error) {
    setError(error?.message || "下载异常，请重试。");
    setStatus("");
  } finally {
    state.downloading = false;
    state.currentImportId = "";
    setProgress(-1);
    renderFooter();
  }
}

els.btnAutoScroll.addEventListener("click", async () => {
  const scrolling = Boolean(state.scan?.scrolling);
  const type = scrolling ? MSG.BG_STOP_AUTO_SCROLL : MSG.BG_START_AUTO_SCROLL;
  const resp = await chrome.runtime.sendMessage({
    type,
    payload: { tabId: state.activeTab?.id || null },
  });
  if (resp?.ok) {
    state.scan = resp;
    renderControls();
    renderGrid();
  }
});

els.btnAreaCapture.addEventListener("click", () => {
  void handleAreaCapture();
});

els.btnDownloadLocal.addEventListener("click", () => {
  void handleDownloadLocal();
});

els.btnToggleFilter.addEventListener("click", () => {
  state.filterOpen = !state.filterOpen;
  renderControls();
});

els.btnCopyProductMeta.addEventListener("click", async () => {
  const meta = state.scan?.productMeta;
  const text = [meta?.productName, meta?.productNotes].filter(Boolean).join("\n\n");
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    setStatus("已复制商品标题与卖点");
  } catch {
    setError("复制失败，请重试。");
  }
});

els.minDimSelect.addEventListener("change", () => {
  state.minDim = Number(els.minDimSelect.value) || 0;
  renderControls();
  renderGrid();
});

els.aspectSelect.addEventListener("change", () => {
  state.aspectFilter = els.aspectSelect.value || "all";
  renderControls();
  renderGrid();
});

els.sortSelect.addEventListener("change", () => {
  state.sortMode = els.sortSelect.value || "page";
  renderControls();
  renderGrid();
});

els.btnSelectAllGroup.addEventListener("click", () => {
  const limits = currentTargetLimits();
  const maxAllowed = limits.connected ? limits.remaining : limits.limit;
  if (maxAllowed <= 0) {
    setError(`「${limits.shortLabel}·${limits.slotLabel}」已满。`);
    return;
  }
  for (const item of visibleImages()) {
    if (state.selectedOrder.length >= maxAllowed) break;
    if (!state.selectedOrder.includes(item.id)) state.selectedOrder.push(item.id);
  }
  setError("");
  syncGridSelectionInPlace();
  renderControls();
  renderFooter();
});

els.btnClearSelect.addEventListener("click", async () => {
  if (isBasketView()) {
    state.basket = [];
    await saveBasket();
    state.activeGroup = "all";
  } else {
    state.selectedOrder = [];
    if (state.activeGroup === "selected") state.activeGroup = "all";
  }
  setError("");
  renderAll();
});

els.btnAddToBasket.addEventListener("click", () => {
  void addSelectedToBasket();
});

els.chkSplitTall.addEventListener("change", () => {
  state.splitTallImages = els.chkSplitTall.checked;
  renderFooter();
});

els.btnImport.addEventListener("click", () => startImport());
els.btnRetryFailed.addEventListener("click", () => {
  if (!state.failedItems.length) return;
  startImport([...state.failedItems]);
});
els.btnCancelImport.addEventListener("click", () => {
  chrome.runtime.sendMessage({
    type: MSG.BG_CANCEL_IMPORT,
    payload: { importId: state.currentImportId },
  }).catch(() => {});
});

els.btnBindCurrent.addEventListener("click", () => {
  if (state.activeTab?.url) {
    requestAndBindOrigin(state.activeTab.url, state.activeTab.id);
  }
});

els.pendingBanner.addEventListener("click", async (event) => {
  const resumeId = event.target?.dataset?.resume;
  const discardId = event.target?.dataset?.discard;
  if (resumeId) {
    setError("");
    setStatus("正在续传暂存图片…");
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_RESUME_PENDING_TRANSFER,
      payload: { transferId: resumeId, tabId: state.selectedWorkspaceTabId },
    });
    if (resp?.ok) {
      setStatus(`已成功续传 ${resp.importedCount} 张图片`);
      await refreshContext();
    } else {
      setError(resp?.error || "续传失败。");
      setStatus("");
    }
  } else if (discardId) {
    await chrome.runtime.sendMessage({
      type: MSG.BG_DISCARD_PENDING_TRANSFER,
      payload: { transferId: discardId },
    });
    await refreshContext();
  }
});

// Quick Guide modal & first-run tip
function openGuideModal() {
  els.guideModal.hidden = false;
}
function closeGuideModal() {
  els.guideModal.hidden = true;
}
els.btnOpenGuide.addEventListener("click", openGuideModal);
els.btnTipOpenGuide.addEventListener("click", openGuideModal);
els.btnDismissTip.addEventListener("click", () => {
  void dismissTip();
});
els.btnCloseGuide.addEventListener("click", closeGuideModal);
els.btnGuideGotIt.addEventListener("click", () => {
  closeGuideModal();
  void dismissTip();
});
els.guideModal.addEventListener("click", (event) => {
  if (event.target === els.guideModal) closeGuideModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!els.previewModal.hidden) els.previewModal.hidden = true;
  else if (!els.guideModal.hidden) closeGuideModal();
  else if (!els.settingsModal.hidden) els.settingsModal.hidden = true;
});

// Settings modal
els.btnOpenSettings.addEventListener("click", () => {
  renderSettingsModal();
  els.settingsModal.hidden = false;
});
els.btnCloseSettings.addEventListener("click", () => {
  els.settingsModal.hidden = true;
});
els.settingsModal.addEventListener("click", (event) => {
  if (event.target === els.settingsModal) els.settingsModal.hidden = true;
});
els.workspaceSelect.addEventListener("change", () => {
  state.selectedWorkspaceTabId = Number(els.workspaceSelect.value) || null;
  renderAll();
});
els.btnFocusWorkspace.addEventListener("click", () => {
  chrome.runtime.sendMessage({
    type: MSG.BG_FOCUS_WORKSPACE_TAB,
    payload: { tabId: state.selectedWorkspaceTabId },
  }).catch(() => {});
  els.settingsModal.hidden = true;
});
els.btnAddWorkspaceUrl.addEventListener("click", async () => {
  const value = els.inputWorkspaceUrl.value.trim();
  if (!isHttpUrl(value)) {
    setError("请输入完整的 http:// 或 https:// 工作台地址。");
    return;
  }
  await requestAndBindOrigin(value);
});
els.boundOriginsList.addEventListener("click", async (event) => {
  const origin = event.target?.dataset?.removeOrigin;
  if (!origin) return;
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_REMOVE_WORKSPACE_ORIGIN,
    payload: { origin },
  });
  if (resp?.ok) {
    state.settings = resp.settings;
    renderSettingsModal();
    renderHeader();
  }
});
els.chkPreferHighRes.addEventListener("change", async () => {
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_UPDATE_SETTINGS,
    payload: { preferHighRes: els.chkPreferHighRes.checked },
  });
  if (resp?.ok) state.settings = resp.settings;
});
els.chkAutoSwitch.addEventListener("change", async () => {
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_UPDATE_SETTINGS,
    payload: { autoSwitchToWorkspace: els.chkAutoSwitch.checked },
  });
  if (resp?.ok) state.settings = resp.settings;
});
els.chkDefaultSplitTall.addEventListener("change", async () => {
  state.splitTallImages = els.chkDefaultSplitTall.checked;
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_UPDATE_SETTINGS,
    payload: { splitTallImages: els.chkDefaultSplitTall.checked },
  });
  if (resp?.ok) state.settings = resp.settings;
  renderFooter();
});

// Preview modal
els.btnClosePreview.addEventListener("click", () => {
  els.previewModal.hidden = true;
});
els.previewModal.addEventListener("click", (event) => {
  if (event.target === els.previewModal) els.previewModal.hidden = true;
});
els.btnPreviewCopyUrl.addEventListener("click", async () => {
  const item = state.previewModalItem;
  if (!item?.url) return;
  try {
    await navigator.clipboard.writeText(item.url);
    els.btnPreviewCopyUrl.textContent = "已复制";
  } catch {
    els.btnPreviewCopyUrl.textContent = "复制失败";
  }
});
els.btnPreviewToggle.addEventListener("click", () => {
  const item = state.previewModalItem;
  if (!item || isBasketView()) return;
  toggleSelection(item.id);
  const selected = state.selectedOrder.includes(item.id);
  els.btnPreviewToggle.textContent = selected ? "取消选择" : "选择此图";
});

// ---- Live Updates ----

chrome.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== "string") return;
  if (message.type === MSG.BG_IMPORT_PROGRESS && message.payload?.importId === state.currentImportId) {
    const { current = 0, total = 1, message: msgText = "" } = message.payload;
    setStatus(msgText);
    setProgress(Math.round((current / Math.max(1, total)) * 95));
    return;
  }
  if (message.type === MSG.BG_SCAN_INCREMENTAL && message.payload) {
    const incoming = message.payload;
    const nextSig = `${incoming.url || ""}|${incoming.scrolling ? 1 : 0}|${(incoming.images || []).map((i) => i.id).join(",")}`;
    state.scan = { ...state.scan, ...incoming, ok: true };
    renderControls();
    if (nextSig !== lastGridSignature) {
      lastGridSignature = nextSig;
      renderGrid();
    }
    return;
  }
  if (message.type === MSG.BG_AREA_CAPTURED && message.payload?.item) {
    const capturedTabId = message.payload.tabId || null;
    if (!capturedTabId || !state.activeTab?.id || capturedTabId === state.activeTab.id) {
      insertCapturedItem(message.payload.item);
    }
    return;
  }
  if (message.type === MSG.BG_WORKSPACE_UPDATED) {
    clearTimeout(workspaceRefreshTimer);
    workspaceRefreshTimer = setTimeout(() => {
      refreshContext({ autoDetectTarget: false, skipGrid: true }).catch(() => {});
    }, 250);
  }
});

chrome.tabs?.onActivated?.addListener(async () => {
  await refreshContext({ autoDetectTarget: true });
  await scanActivePage({ resetSelection: true });
});

chrome.tabs?.onUpdated?.addListener((tabId, changeInfo) => {
  if (!state.activeTab?.id || tabId !== state.activeTab.id) return;
  if (changeInfo.status === "complete") {
    clearTimeout(spaRescanTimer);
    refreshContext({ autoDetectTarget: false })
      .then(() => scanActivePage({ resetSelection: false }))
      .catch(() => {});
    return;
  }
  if (changeInfo.url && changeInfo.url !== lastScannedUrl) {
    clearTimeout(spaRescanTimer);
    spaRescanTimer = setTimeout(() => {
      refreshContext({ autoDetectTarget: false })
        .then(() => scanActivePage({ resetSelection: true }))
        .catch(() => {});
    }, 650);
  }
});

// ---- Init ----

(async function init() {
  await Promise.all([loadBasket(), loadTipState()]);
  await refreshContext({ autoDetectTarget: true });
  await scanActivePage({ resetSelection: true });
})();
