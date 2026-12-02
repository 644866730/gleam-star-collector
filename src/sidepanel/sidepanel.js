import {
  COMMERCE_TARGETS,
  EXTENSION_PROTOCOL_VERSION,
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

import { BASKET_STORAGE_KEY } from "../shared/basket.js";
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
let contextSequence = 0;
let scanSequence = 0;
let scanId = "";
let lastDestination = null;
let failedOperation = null;
let downloadParts = new Map();
let permissionPending = false;
let cancelRequested = false;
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
  pendingLabel: document.getElementById("pendingLabel"),
  pendingSelect: document.getElementById("pendingSelect"),
  pendingResume: document.getElementById("pendingResume"),
  pendingDiscard: document.getElementById("pendingDiscard"),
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
  } catch (error) {
    setError("无法读取采图篮：" + error.message);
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

async function updateBasket(action) {
  try {
    const result = await chrome.runtime.sendMessage({ type: MSG.BG_MUTATE_BASKET, payload: action });
    if (!result?.ok) throw new Error(result?.error || "无法保存采图篮。");
    await loadBasket();
    return result;
  } catch (error) {
    setError(error.message);
    return null;
  }
}

// ---- Helpers ----

function currentWorkspace() {
  if (!state.workspaces.length) return null;
  if (state.selectedWorkspaceTabId) {
    const matched = state.workspaces.find((w) => w.tabId === state.selectedWorkspaceTabId);
    return matched || null;
  }
  return state.workspaces[0] || null;
}

function currentTargetLimits() {
  const def = COMMERCE_TARGETS[state.targetKind] || COMMERCE_TARGETS.replica;
  const slotInfo = slotMetaForTarget(state.targetKind, state.targetSlot);
  const ws = currentWorkspace();
  const targetLive = ws?.state?.targets?.[state.targetKind];
  const live = slotInfo.slot === "product" ? targetLive?.product : (targetLive?.reference || targetLive);
  const limit = live ? Number(live.limit) : slotInfo.defaultLimit;
  const current = Number(live?.current) || 0;
  const remaining = live ? Math.max(0, Number(live.remaining) || 0) : limit;
  return {
    ...def,
    slot: slotInfo.slot,
    slotLabel: live?.slotLabel || slotInfo.slotLabel,
    limit,
    current,
    remaining,
    replaces: Boolean(live?.replaces),
    estimated: Boolean(targetLive?.estimated),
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
    .map(item => ({ ...item, sourceUrl: item.sourceUrl || pageUrl, sourceTitle: item.sourceTitle || state.scan?.title || "",
      sourceSite: item.sourceSite || pageSite }));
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
  } else if (ws?.protocolVersion && ws.protocolVersion !== EXTENSION_PROTOCOL_VERSION) {
    els.btnWorkspacePill.className = "sp-ws-pill disconnected";
    els.wsPillText.textContent = "版本不兼容";
    els.btnWorkspacePill.title = "请更新并刷新工作台，再继续导入暂存图片。";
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
  if (info.estimated) {
    els.quotaPill.textContent = "待确认";
    els.quotaPill.classList.remove("full");
    els.quotaPill.title = "打开视频工作台后读取当前模型和草稿余量。";
  } else if (info.connected) {
    els.quotaPill.textContent = info.replaces && info.remaining > 0 ? "可替换" : info.remaining > 0 ? `剩 ${info.remaining}` : "已满";
    els.quotaPill.classList.toggle("full", info.remaining <= 0);
    els.quotaPill.title = `${info.label} · ${info.slotLabel}（已用 ${info.current} / ${info.limit}）`;
  } else {
    els.quotaPill.textContent = `限 ${info.limit}`;
    els.quotaPill.classList.remove("full");
    els.quotaPill.title = `${info.label} · ${info.slotLabel}上限 ${info.limit} 张`;
  }
}

function renderBanners() {
  const batches = state.pendingTransfers;
  const selected = batches.find(batch => batch.transferId === els.pendingSelect.value) || batches[0];
  els.pendingBanner.hidden = !selected;
  if (selected) {
    const multiple = batches.length > 1;
    els.pendingSelect.hidden = !multiple;
    els.pendingLabel.hidden = multiple;
    els.pendingLabel.textContent = selected.count + " 张待导入「" + (COMMERCE_TARGETS[selected.targetKind]?.shortLabel || "未知目标") + "」";
    if (multiple) {
      for (const [index, batch] of batches.entries()) {
        let option = els.pendingSelect.options[index];
        if (!option) {
          option = document.createElement("option");
          els.pendingSelect.appendChild(option);
        }
        const time = new Date(batch.createdAt).toLocaleTimeString();
        const label = [time, batch.sourceTitle || batch.sourceSite, batch.count + " 张", COMMERCE_TARGETS[batch.targetKind]?.shortLabel].filter(Boolean).join(" · ");
        if (option.value !== batch.transferId) option.value = batch.transferId;
        if (option.textContent !== label) option.textContent = label;
      }
    }
    const optionCount = multiple ? batches.length : 0;
    while (els.pendingSelect.options.length > optionCount) els.pendingSelect.lastElementChild.remove();
    if (multiple) els.pendingSelect.value = selected.transferId;
    els.pendingResume.dataset.resume = selected.transferId;
    els.pendingDiscard.dataset.discard = selected.transferId;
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
  els.btnRescan.textContent = state.scan?.needsSitePermission ? "授权此站" : "刷新";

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

function setPreviewSource(img, item) {
  if (!item.captureKey) {
    img.src = state.previewCache.get(previewCacheKey(item)) || item.previewUrl || item.fallbackUrl || item.url;
    return;
  }
  const key = "collector_pixels_" + item.captureKey;
  img.dataset.captureKey = key;
  chrome.storage.session.get(key).then(stored => {
    if (img.dataset.captureKey === key && stored[key]) img.src = stored[key];
  }).catch(error => setError(error.message));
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

async function moveBasketItem(id, delta) {
  if (await updateBasket({ type: "move", id, delta })) renderAll();
}

async function removeBasketItem(id) {
  if (!await updateBasket({ type: "remove", ids: [id] })) return;
  if (!state.basket.length && isBasketView()) state.activeGroup = "all";
  renderAll();
}

async function addSelectedToBasket() {
  const items = activeImportItems();
  if (!items.length) return;
  const tabId = state.activeTab?.id;
  const result = await updateBasket({ type: "add", items });
  if (!result) return;
  const accepted = new Set(result.acceptedIds);
  if (tabId === state.activeTab?.id) state.selectedOrder = state.selectedOrder.filter(id => !accepted.has(id));
  if (!state.selectedOrder.length && state.activeGroup === "selected") state.activeGroup = "all";
  setError("");
  setStatus("采图篮中已有 " + state.basket.length + " 张。" + (accepted.size < items.length ? "篮子已满，其余图片仍保留勾选。" : ""));
  renderAll();
}

function renderCardOverlayBadges(badgesEl, item, showSite) {
  const dimText = item.width > 0 && item.height > 0 ? `${item.width}×${item.height}` : "";
  const isTall = classifyAspectBucket(item.width, item.height) === "tall";
  const dim = document.createElement("span");
  if (dimText) { dim.className = "sp-dim-pill"; dim.textContent = dimText; }
  const tags = document.createElement("span");
  tags.className = "sp-badge-group";
  for (const [style, label] of [["capture", item.isCapture && "截图"], ["site", showSite && item.sourceSite], ["tall", isTall && "长图"]]) {
    if (!label) continue;
    const tag = document.createElement("span");
    tag.className = "sp-mini-tag " + style;
    tag.textContent = label;
    tags.appendChild(tag);
  }
  badgesEl.replaceChildren(dim, tags);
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
    } else if (state.scan?.needsSitePermission || state.scan?.error || state.scan?.loginGate?.unavailable) {
      els.emptyTitle.textContent = state.scan.needsSitePermission ? "需要此站点的读取权限" : "当前页面无法采集";
      els.emptyHint.textContent = state.scan.loginGate?.reason || (state.scan.needsSitePermission ? "点击「授权此站」后重新扫描。" : state.scan.error);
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
    setPreviewSource(img, item);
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
        if (inBasket) void moveBasketItem(item.id, -1);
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
        if (inBasket) void moveBasketItem(item.id, 1);
        else moveSelectedItem(item.id, 1);
      });
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "sp-reorder-btn";
      removeBtn.textContent = "✕";
      removeBtn.title = "移除";
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (inBasket) void removeBasketItem(item.id);
        else toggleSelection(item.id);
      });
      reorderBar.append(prevBtn, nextBtn, removeBtn);
      card.appendChild(reorderBar);
    }

    card.addEventListener("click", () => {
      if (!inOrderView) toggleSelection(item.id);
    });
    card.addEventListener("keydown", (event) => {
      if (event.target === card && !inOrderView && (event.key === "Enter" || event.key === " ")) {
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
  const importItems = items.slice(0, Math.min(20, maxAllowed));
  const tallItems = items.filter((item) => classifyAspectBucket(item.width, item.height) === "tall");
  const showSplitTip = tallItems.length > 0;
  els.wrapSplitTall.hidden = !showSplitTip;
  els.chkSplitTall.checked = state.splitTallImages;
  if (showSplitTip) {
    let estimatedTotal = importItems.length;
    if (state.splitTallImages) {
      let extraBudget = Math.max(0, maxAllowed - importItems.length);
      for (const item of importItems) {
        const slices = planLongImageSlices(item.width, item.height, { maxSlices: Math.min(6, 1 + extraBudget) });
        if (slices && slices.length > 1) {
          const extra = slices.length - 1;
          estimatedTotal += extra;
          extraBudget = Math.max(0, extraBudget - extra);
        }
      }
    }
    els.labelSplitTall.textContent = state.splitTallImages && estimatedTotal > importItems.length
      ? `自动切分超长详情图（本次导入预计 ${estimatedTotal} 张）`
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

  const sendCount = Math.max(0, Math.min(20, count, maxAllowed));
  els.btnImport.disabled = busy || sendCount === 0;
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
      ? `${prefix} ${sendCount} 张到「${targetShort}」${slotText}`
      : `${prefix} ${sendCount} 张到「${targetShort}」`;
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
    if (state.selectedWorkspaceTabId && !ws) {
      const missing = new Option("原工作台已关闭，请选择目标", "", true, true);
      missing.disabled = true;
      els.workspaceSelect.appendChild(missing);
    }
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

let modalTrigger = null;
let activeModal = null;
function openModal(modal) {
  modalTrigger = document.activeElement;
  activeModal = modal;
  modal.hidden = false;
  for (const sibling of modal.parentElement.children) if (sibling !== modal) sibling.inert = true;
  modal.querySelector("button, input, select")?.focus();
}
function closeModal(modal) {
  modal.hidden = true;
  for (const sibling of modal.parentElement.children) sibling.inert = false;
  activeModal = null;
  if (modalTrigger?.isConnected) modalTrigger.focus();
  else els.btnRescan.focus();
  modalTrigger = null;
}
document.addEventListener("keydown", event => {
  if (!activeModal || event.key !== "Tab") return;
  const controls = [...activeModal.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex='0']")]
    .filter(control => control.getClientRects().length);
  const first = controls[0], last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
});

function openPreviewModal(item) {
  state.previewModalItem = item;
  const slices = planLongImageSlices(item.width, item.height);
  const parts = [
    IMAGE_GROUPS[item.group]?.label || "图片",
    item.width > 0 ? `${item.width}×${item.height}` : "",
    slices ? `长图(约${slices.length}屏)` : "",
  ].filter(Boolean);
  els.previewMeta.textContent = parts.join(" · ");
  delete els.previewImg.dataset.captureKey;
  setPreviewSource(els.previewImg, item);
  els.btnPreviewCopyUrl.hidden = Boolean(item.isCapture);
  const inBasket = isBasketView();
  els.btnPreviewToggle.hidden = inBasket;
  if (!inBasket) {
    const selected = state.selectedOrder.includes(item.id);
    els.btnPreviewToggle.textContent = selected ? "取消选择" : "选择此图";
  }
  els.btnPreviewCopyUrl.textContent = "复制链接";
  openModal(els.previewModal);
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
  const sequence = ++contextSequence;
  const windowId = await getCurrentWindowId();
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_GET_CONTEXT,
    payload: windowId ? { windowId } : {},
  });
  if (!resp?.ok || sequence !== contextSequence) return;
  if (!state.settings) state.splitTallImages = Boolean(resp.settings?.splitTallImages);
  state.settings = resp.settings;
  state.workspaces = resp.workspaces || [];
  state.pendingTransfers = resp.pendingTransfers || [];
  const prevTabId = state.activeTab?.id || null;
  if (resp.activeTab?.url !== state.activeTab?.url) {
    state.captureNeedsPermission = false;
  }
  state.activeTab = resp.activeTab;
  state.session = resp.session || null;
  const sessionCaptures = Array.isArray(resp.capturedItems) ? resp.capturedItems : [];
  state.capturedItems = sessionCaptures;
  if (prevTabId !== state.activeTab?.id) {
    state.scan = null;
    scanId = "";
    state.previewCache.clear();
    if (resp.notice) setStatus(resp.notice);
  }
  if (!state.selectedWorkspaceTabId) state.selectedWorkspaceTabId = (state.workspaces.find(w => w.state?.authenticated) || state.workspaces[0])?.tabId || null;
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
  const selected = currentWorkspace();
  if (selected) lastDestination = selected;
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
  const sequence = ++scanSequence;
  const tabId = state.activeTab?.id;
  if (!tabId) return;
  scanId = crypto.randomUUID();
  setError("");
  if (showFeedback) {
    els.btnRescan.disabled = true;
    els.btnRescan.textContent = "扫描中…";
  }
  try {
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_SCAN_ACTIVE_TAB,
      payload: { tabId, scanId },
    });
    if (sequence !== scanSequence || tabId !== state.activeTab?.id || (resp?.url && resp.url !== state.activeTab.url)) return;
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
    if (sequence === scanSequence) {
      els.btnRescan.disabled = Boolean(state.scan?.isOwnWorkspace);
      els.btnRescan.textContent = state.scan?.needsSitePermission ? "授权此站" : "刷新";
    }
  }
}

function makeOperation(type) {
  const items = activeImportItems();
  const fromBasket = isBasketView();
  const ws = currentWorkspace();
  const dest = ws || (lastDestination?.tabId === state.selectedWorkspaceTabId ? lastDestination : null);
  const sourceSession = !fromBasket && state.session?.sourceTabId === state.selectedWorkspaceTabId ? state.session : null;
  const sameSource = items.every(item => item.sourceUrl === items[0]?.sourceUrl);
  const limits = currentTargetLimits();
  return {
    type, items, fromBasket, maxOutputCount: Math.min(20, limits.remaining),
    preferredWorkspaceTabId: state.selectedWorkspaceTabId, workspaceOrigin: sourceSession?.sourceOrigin || dest?.origin || "",
    workspaceDocumentId: sourceSession?.sourceDocumentId || dest?.documentId,
    account: sourceSession?.account || dest?.state?.userId || dest?.state?.username || "",
    activeTabId: state.activeTab?.id, targetKind: state.targetKind, slot: state.targetSlot,
    sourceUrl: sameSource ? items[0]?.sourceUrl || "" : "", sourceTitle: sameSource ? items[0]?.sourceTitle || "" : "",
    sourceSite: sameSource ? items[0]?.sourceSite || "采图" : "采图篮",
    splitTallImages: state.splitTallImages,
  };
}

async function runOperation(operation) {
  if (state.importing || state.downloading) return;
  const downloading = operation.type === "download";
  const items = downloading ? operation.items : operation.items.slice(0, operation.maxOutputCount);
  if (!items.length) return;
  const importId = crypto.randomUUID();
  state.currentImportId = importId;
  state.downloading = downloading;
  state.importing = !downloading;
  state.failedItems = [];
  failedOperation = null;
  downloadParts = new Map();
  permissionPending = true;
  cancelRequested = false;
  setError("");
  setStatus("正在提取 " + items.length + " 张图片…");
  setProgress(8);
  renderFooter();
  try {
    await ensureImageHostPermissions(items);
    permissionPending = false;
    if (cancelRequested) { setStatus("已取消"); return; }
    const result = await chrome.runtime.sendMessage({
      type: downloading ? MSG.BG_PREPARE_DOWNLOAD_FILES : MSG.BG_IMPORT_IMAGES,
      payload: { ...operation, importId, items: operation.fromBasket ? [] : items,
        ...(operation.fromBasket ? { basketIds: items.map(item => item.id) } : {}) },
    });
    const failures = new Map((result?.failedItems || []).map(item => [item.id, item.error]));
    if (result?.aborted || (downloading && cancelRequested)) { setStatus("已取消"); return; }
    failedOperation = operation;
    state.failedItems = items.filter(item => failures.has(item.id));
    if (!result?.ok) {
      if (!state.failedItems.length) state.failedItems = items;
      setStatus("");
      setError(result?.error || "处理失败，可重试。");
      return;
    }
    if (downloading) {
      const files = [...downloadParts.values()].filter(part => !failures.has(part.file.sourceId))
        .sort((a, b) => a.index - b.index || a.part - b.part).map(part => part.file);
      if (!files.length || files.length !== result.fileCount) throw new Error("下载文件不完整，请重试。");
      saveDownload(files, operation.sourceSite);
    } else {
      const confirmed = new Set(result.confirmedIds || []);
      if (operation.fromBasket) {
        await loadBasket();
        if (result.basketError) setError(result.basketError);
      } else if (operation.activeTabId === state.activeTab?.id && state.scan?.url === operation.sourceUrl) {
        state.selectedOrder = state.selectedOrder.filter(id => !confirmed.has(id));
      }
      if (!state.basket.length && isBasketView()) state.activeGroup = "all";
      if (!state.selectedOrder.length && state.activeGroup === "selected") state.activeGroup = "all";
      const pending = result.pendingCount ? "，另有 " + result.pendingCount + " 张待续传" : "";
      setStatus(result.queued ? result.message : "已导入 " + result.importedCount + " 张到「" + COMMERCE_TARGETS[operation.targetKind].shortLabel + "」" + pending);
      await refreshContext();
    }
    if (state.failedItems.length) setError(state.failedItems.length + " 张未完成，可重试。" + (failures.values().next().value || ""));
  } catch (error) {
    // A disconnected response can follow a persisted import. Look up that batch
    // before inviting a fresh submission.
    if (!downloading) {
      await refreshContext().catch(() => {});
      if (state.pendingTransfers.some(batch => batch.transferId === importId)) {
        setError("操作中断，素材已暂存。请通过「继续导入」核对本批次。");
        return;
      }
    }
    failedOperation = operation;
    state.failedItems = items;
    setError(error?.message || "处理失败，请重试。");
    setStatus("");
  } finally {
    permissionPending = false;
    state.importing = false;
    state.downloading = false;
    state.currentImportId = "";
    downloadParts.clear();
    setProgress(-1);
    renderAll();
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
    openModal(els.settingsModal);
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
  setError("");
  renderAll();
});

for (const btn of [els.btnSlotReference, els.btnSlotProduct]) {
  btn.addEventListener("click", () => {
    state.targetSlot = normalizeTargetSlot(btn.dataset.slot);
      setError("");
    renderAll();
  });
}

els.btnRescan.addEventListener("click", async () => {
  if (state.scan?.needsSitePermission) {
    const origin = originToMatchPattern(state.activeTab?.url);
    if (!origin || !await chrome.permissions.request({ origins: [origin] }).catch(() => false)) {
      setError("未取得该站点读取权限。");
      return;
    }
  }
  await scanActivePage({ showFeedback: true });
});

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
  if (!state.selectedOrder.includes(item.id)) state.selectedOrder.push(item.id);
  setError("");
  setStatus(`已截取区域图（${item.width}×${item.height}），可直接导入或存本地`);
  renderAll();
}

async function handleAreaCapture() {
  if (state.capturing || state.importing || state.downloading) return;
  const tabId = state.activeTab?.id;
  state.capturing = true;
  renderControls();
  try {
    if (state.captureNeedsPermission && chrome.permissions?.request) {
      const granted = await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
      if (!granted) {
        setError("未授予跨页截屏权限。也可在来源页右键选择「框选网页区域截屏」，或按 Alt+Shift+X。");
        setStatus("");
        return;
      }
      state.captureNeedsPermission = false;
    }
    if (tabId !== state.activeTab?.id) return;
    setError("");
    setStatus("请在来源页拖动鼠标框选区域，按 Esc 可取消。");
    const resp = await chrome.runtime.sendMessage({
      type: MSG.BG_START_AREA_CAPTURE,
      payload: { tabId },
    });
    if (resp?.ok && resp.item) {
      state.captureNeedsPermission = false;
      if (resp.tabId === state.activeTab?.id && !state.capturedItems.some(item => item.id === resp.item.id)) insertCapturedItem(resp.item);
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

function saveDownload(files, site) {
  if (files.length === 1) {
    const [file] = files;
    triggerBlobDownload(new Blob([file.bytes], { type: file.mime }), file.name);
    setStatus("已开始下载 " + file.name);
    return;
  }
  const bytes = buildZipUint8Array(files);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  triggerBlobDownload(new Blob([bytes], { type: "application/zip" }), "采图助手-" + sanitizeFilename(site, "网页") + "-" + stamp + ".zip");
  setStatus("已打包下载 " + files.length + " 张高清原图（ZIP）");
}

els.btnAutoScroll.addEventListener("click", async () => {
  const scrolling = Boolean(state.scan?.scrolling);
  const id = scanId;
  const tabId = state.activeTab?.id;
  const type = scrolling ? MSG.BG_STOP_AUTO_SCROLL : MSG.BG_START_AUTO_SCROLL;
  const resp = await chrome.runtime.sendMessage({
    type,
    payload: { tabId, scanId: id },
  });
  if (resp?.ok && id === scanId && tabId === state.activeTab?.id) {
    state.scan = resp;
    renderControls();
    renderGrid();
  }
});

els.btnAreaCapture.addEventListener("click", () => {
  void handleAreaCapture();
});

els.btnDownloadLocal.addEventListener("click", () => {
  void runOperation(makeOperation("download"));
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
  for (const item of visibleImages()) {
    if (!state.selectedOrder.includes(item.id)) state.selectedOrder.push(item.id);
  }
  setError("");
  syncGridSelectionInPlace();
  renderControls();
  renderFooter();
});

els.btnClearSelect.addEventListener("click", async () => {
  if (isBasketView()) {
    if (!await updateBasket({ type: "remove", ids: state.basket.map(item => item.id) })) return;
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

els.btnImport.addEventListener("click", () => runOperation(makeOperation("import")));
els.btnRetryFailed.addEventListener("click", () => {
  if (!state.failedItems.length) return;
  if (failedOperation) void runOperation({ ...failedOperation, items: [...state.failedItems] });
});
els.btnCancelImport.addEventListener("click", () => {
  cancelRequested = true;
  if (permissionPending) return;
  chrome.runtime.sendMessage({
    type: MSG.BG_CANCEL_IMPORT,
    payload: { importId: state.currentImportId },
  }).then(result => { if (result?.committed) setStatus("工作台正在接收，请等待回执。"); }).catch(() => {});
});

els.btnBindCurrent.addEventListener("click", () => {
  if (state.activeTab?.url) {
    requestAndBindOrigin(state.activeTab.url, state.activeTab.id);
  }
});

els.pendingSelect.addEventListener("change", renderBanners);
els.pendingBanner.addEventListener("click", async (event) => {
  const { resume, discard } = event.target?.dataset || {};
  if ((!resume && !discard) || els.pendingResume.disabled) return;
  els.pendingResume.disabled = els.pendingDiscard.disabled = els.pendingSelect.disabled = true;
  setError("");
  try {
    if (discard) {
      const result = await chrome.runtime.sendMessage({ type: MSG.BG_DISCARD_PENDING_TRANSFER, payload: { transferId: discard } });
      if (!result?.ok) throw new Error(result?.error || "丢弃暂存批次失败。");
      setStatus("已丢弃所选暂存批次。");
    } else {
      setStatus("正在续传暂存图片…");
      const payload = { transferId: resume, tabId: state.selectedWorkspaceTabId };
      const send = () => chrome.runtime.sendMessage({ type: MSG.BG_RESUME_PENDING_TRANSFER, payload });
      let result = await send();
      for (const prompt of ["needsConfirmation", "needsReconciliation"]) {
        if (!result?.[prompt]) continue;
        if (!window.confirm(result.error)) { setStatus("批次已保留。"); return; }
        Object.assign(payload, { tabId: result.tabId, confirmOrigin: result.origin,
          confirmAccount: result.account, confirmDocumentId: result.documentId, retryUncertain: prompt === "needsReconciliation" });
        result = await send();
      }
      if (!result?.ok) throw new Error(result?.error || "续传失败。");
      setStatus("已续传 " + result.importedCount + " 张图片" + (result.pendingCount ? "，另有 " + result.pendingCount + " 张待导入。" : "。"));
    }
  } catch (error) {
    setStatus("");
    setError(error.message);
  } finally {
    els.pendingResume.disabled = els.pendingDiscard.disabled = els.pendingSelect.disabled = false;
    await refreshContext().catch(() => {});
  }
});

// Quick Guide modal & first-run tip
function openGuideModal() {
  openModal(els.guideModal);
}
function closeGuideModal() {
  closeModal(els.guideModal);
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
  if (!els.previewModal.hidden) closeModal(els.previewModal);
  else if (!els.guideModal.hidden) closeGuideModal();
  else if (!els.settingsModal.hidden) closeModal(els.settingsModal);
});

// Settings modal
els.btnOpenSettings.addEventListener("click", () => {
  renderSettingsModal();
  openModal(els.settingsModal);
});
els.btnCloseSettings.addEventListener("click", () => {
  closeModal(els.settingsModal);
});
els.settingsModal.addEventListener("click", (event) => {
  if (event.target === els.settingsModal) closeModal(els.settingsModal);
});
els.workspaceSelect.addEventListener("change", () => {
  state.selectedWorkspaceTabId = Number(els.workspaceSelect.value) || null;
  const ws = currentWorkspace();
  if (ws) lastDestination = ws;
  renderAll();
});
els.btnFocusWorkspace.addEventListener("click", () => {
  chrome.runtime.sendMessage({
    type: MSG.BG_FOCUS_WORKSPACE_TAB,
    payload: { tabId: state.selectedWorkspaceTabId },
  }).catch(() => {});
  closeModal(els.settingsModal);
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
  const resp = await chrome.runtime.sendMessage({
    type: MSG.BG_UPDATE_SETTINGS,
    payload: { splitTallImages: els.chkDefaultSplitTall.checked },
  });
  if (resp?.ok) state.settings = resp.settings;
  renderFooter();
});

// Preview modal
els.btnClosePreview.addEventListener("click", () => {
  closeModal(els.previewModal);
});
els.previewModal.addEventListener("click", (event) => {
  if (event.target === els.previewModal) closeModal(els.previewModal);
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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === MSG.BG_DOWNLOAD_FILE && state.downloading && message.payload?.importId === state.currentImportId) {
    const { file, index, part } = message.payload;
    const { base64, ...meta } = file;
    if (!cancelRequested) downloadParts.set(index + ":" + part, { index, part, file: { ...meta, bytes: base64ToBytes(base64) } });
    sendResponse({ ok: !cancelRequested });
    return false;
  }
  if (message?.type === MSG.BG_ACTION_RESULT && message.payload?.tabId === state.activeTab?.id) setStatus(message.payload.message);
  if (!message || typeof message.type !== "string") return;
  if (message.type === MSG.BG_IMPORT_PROGRESS && message.payload?.importId === state.currentImportId) {
    const { current = 0, total = 1, message: msgText = "" } = message.payload;
    setStatus(msgText);
    setProgress(Math.round((current / Math.max(1, total)) * 95));
    return;
  }
  if (message.type === MSG.BG_SCAN_INCREMENTAL && message.payload) {
    const incoming = message.payload;
    if (sender?.tab?.id !== state.activeTab?.id || sender?.tab?.windowId !== state.activeTab?.windowId ||
        !scanId || incoming.scanId !== scanId || incoming.url !== state.activeTab?.url) return;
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
    if (capturedTabId === state.activeTab?.id) {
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

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes[BASKET_STORAGE_KEY]) {
    state.basket = changes[BASKET_STORAGE_KEY].newValue || [];
    renderAll();
  }
});
chrome.tabs?.onActivated?.addListener(async info => {
  const windowId = state.activeTab?.windowId || await getCurrentWindowId();
  if (info.windowId !== windowId) return;
  ++scanSequence;
  scanId = "";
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
    scanId = "";
    ++scanSequence;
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
