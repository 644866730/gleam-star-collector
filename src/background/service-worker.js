import {
  COMMERCE_TARGETS,
  COMMERCE_TARGET_GROUPS,
  EXTENSION_PROTOCOL_VERSION,
  MSG,
  defaultSlotForTarget,
  extensionForMime,
  isBuiltinWorkspaceOrigin,
  isHttpUrl,
  isOwnGleamStarHost,
  isWorkspaceOriginAllowed,
  normalizeOrigin,
  normalizeTargetKind,
  normalizeTargetSlot,
  originToMatchPattern,
  sanitizeFilename,
  slotMetaForTarget,
} from "../shared/protocol.js";
import { BASKET_STORAGE_KEY, mutateBasket } from "../shared/basket.js";
import { sliceBudgets, partitionReceipt } from "../shared/transfer-plan.js";
import { detectSite, upgradeImageUrl } from "../shared/site-rules.js";
import {
  deletePendingTransfer,
  getPendingTransfer,
  listPendingTransfers,
  savePendingTransfer,
} from "../shared/pending-store.js";

const SETTINGS_KEY = "gs_collector_settings_v1";
const DYNAMIC_BRIDGE_SCRIPT_ID = "gs-dynamic-workspace-bridge";
const DNR_REFERER_RULE_BASE = 71000;
const OFFSCREEN_URL = "offscreen/offscreen.html";

const DEFAULT_SETTINGS = Object.freeze({
  workspaceOrigins: [],
  defaultWorkspaceUrl: "",
  preferHighRes: true,
  autoSwitchToWorkspace: true,
  splitTallImages: false,
  minDimension: 200,
});

const workspaceTabs = new Map(); // tabId -> { tabId, origin, url, state, updatedAt }
const activeImportCancels = new Map(); // importId -> AbortController
const resumingTransferIds = new Set(); // transferId guard against concurrent resume
let dnrRuleCounter = 0;

function nextDnrRuleId() {
  dnrRuleCounter = (dnrRuleCounter + 1) % 9000;
  return DNR_REFERER_RULE_BASE + dnrRuleCounter + 1;
}

// ---- Helpers ----

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

async function getSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = stored?.[SETTINGS_KEY] || {};
  const origins = Array.isArray(raw.workspaceOrigins)
    ? Array.from(
        new Set(
          raw.workspaceOrigins
            .map(normalizeOrigin)
            .filter((origin) => Boolean(origin) && !isBuiltinWorkspaceOrigin(origin)),
        ),
      )
    : [];
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    workspaceOrigins: origins,
    defaultWorkspaceUrl: String(raw.defaultWorkspaceUrl || ""),
  };
}

let settingsWrite = Promise.resolve();
function saveSettings(update) {
  const operation = settingsWrite.then(() => writeSettings(update));
  settingsWrite = operation.catch(() => {});
  return operation;
}
async function writeSettings(update) {
  const current = await getSettings();
  const patch = typeof update === "function" ? update(current) : update;
  const next = {
    ...current,
    ...patch,
    workspaceOrigins: Array.isArray(patch.workspaceOrigins)
      ? Array.from(
          new Set(
            patch.workspaceOrigins
              .map(normalizeOrigin)
              .filter((origin) => Boolean(origin) && !isBuiltinWorkspaceOrigin(origin)),
          ),
        )
      : current.workspaceOrigins,
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  if (JSON.stringify(next.workspaceOrigins) !== JSON.stringify(current.workspaceOrigins)) await syncDynamicBridgeScripts(next.workspaceOrigins);
  return next;
}

async function syncDynamicBridgeScripts(origins) {
  const matches = Array.from(
    new Set(
      (origins || [])
        .filter((origin) => !isBuiltinWorkspaceOrigin(origin))
        .map(originToMatchPattern)
        .filter(Boolean),
    ),
  );
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_BRIDGE_SCRIPT_ID] });
  } catch {
    // Script not registered yet
  }
  if (!matches.length) return;
  try {
    await chrome.scripting.registerContentScripts([
      {
        id: DYNAMIC_BRIDGE_SCRIPT_ID,
        matches,
        js: ["content/gleam-bridge.js"],
        runAt: "document_idle",
      },
    ]);
  } catch {
    // Some origins may not have granted host permissions yet; ignore silently
  }
}

let offscreenCreatingPromise = null;

async function ensureOffscreenDocument() {
  if (typeof chrome.offscreen === "undefined") {
    throw new Error("当前浏览器版本不支持 OffscreenCanvas 转码");
  }
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (existing && existing.length > 0) return;
  if (!offscreenCreatingPromise) {
    offscreenCreatingPromise = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: ["BLOBS"],
        justification: "Normalize downloaded reference images to static PNG/JPG/WebP within workspace limits.",
      })
      .catch((error) => {
        if (String(error?.message || "").includes("single offscreen document")) return;
        throw error;
      })
      .finally(() => {
        offscreenCreatingPromise = null;
      });
  }
  await offscreenCreatingPromise;
}

const fetchingUrls = new Map();
const MAX_SOURCE_BYTES = 24 * 1024 * 1024;
const MAX_BATCH_BYTES = 128 * 1024 * 1024;

async function fetchWithReferer(url, referer, signal) {
  // Requests for the exact same image share a DNR match. Serialize that URL only.
  const previous = fetchingUrls.get(url) || Promise.resolve();
  const operation = previous.then(async () => {
    signal.throwIfAborted();
    const id = nextDnrRuleId();
    const rule = {
      id, priority: 1,
      action: { type: "modifyHeaders", requestHeaders: [{ header: "Referer", operation: "set", value: referer }] },
      condition: {
        regexFilter: "^" + url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$",
        isUrlFilterCaseSensitive: true, initiatorDomains: [chrome.runtime.id], tabIds: [-1], resourceTypes: ["xmlhttprequest"],
      },
    };
    try {
      if (isHttpUrl(referer)) await chrome.declarativeNetRequest.updateSessionRules({ addRules: [rule], removeRuleIds: [id] }).catch(() => {});
      const response = await fetch(url, { credentials: "include", signal });
      if (!response.ok) throw new Error("图片返回 HTTP " + response.status);
      const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (contentType.startsWith("text/") || contentType.includes("json")) throw new Error("目标地址返回了非图片内容");
      if (Number(response.headers.get("content-length")) > MAX_SOURCE_BYTES) throw new Error("单张原图超过 24 MiB");
      const reader = response.body.getReader();
      let size = 0;
      const chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_SOURCE_BYTES) {
          await reader.cancel();
          throw new Error("单张原图超过 24 MiB");
        }
        chunks.push(value);
      }
      if (!size) throw new Error("下载的图片内容为空");
      return { buffer: await new Blob(chunks).arrayBuffer(), contentType };
    } finally { if (isHttpUrl(referer)) await clearTemporaryRefererRule(id); }
  });
  const tail = operation.catch(() => {});
  fetchingUrls.set(url, tail);
  try { return await operation; }
  finally { if (fetchingUrls.get(url) === tail) fetchingUrls.delete(url); }
}

async function clearTemporaryRefererRule(ruleId) {
  if (!chrome.declarativeNetRequest) return;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
  } catch {
    // Ignore cleanup errors
  }
}

async function fetchImageBinary(candidate, fallback, { signal, preferHighRes = true, referer = "" } = {}) {
  const urls = new Set((preferHighRes ? [candidate, fallback] : [fallback, candidate]).filter(isHttpUrl));
  let lastError = new Error("图片地址无效。");
  for (const url of urls) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error("图片读取超时，请重试。")), 25000);
    try { return await fetchWithReferer(url, referer, controller.signal); }
    catch (error) { signal?.throwIfAborted(); lastError = error; }
    finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
  }
  throw lastError;
}

async function extractInlineImageData(item) {
  if (item.captureKey) {
    const key = "collector_pixels_" + item.captureKey;
    const value = (await chrome.storage.session.get(key))[key];
    if (!value) throw new Error("截图已过期，请重新框选。");
    return { base64: value.slice(value.indexOf(",") + 1), contentType: item.mime || "image/png" };
  }
  const inlineBase64 = typeof item?.inlineBase64 === "string" && item.inlineBase64 ? item.inlineBase64 : "";
  if (inlineBase64) {
    return { base64: inlineBase64, contentType: item.mime || "image/png" };
  }
  const url = String(item?.url || "");
  if (url.startsWith("data:image/")) {
    const match = url.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
    if (match) return { base64: match[2], contentType: match[1].toLowerCase() };
  }
  return null;
}

function compactItem(item) {
  const clean = { ...item };
  if (clean.url?.startsWith("data:image/")) {
    delete clean.inlineBase64;
    if (clean.fallbackUrl === clean.url) delete clean.fallbackUrl;
    if (clean.previewUrl === clean.url) delete clean.previewUrl;
  }
  return clean;
}

async function resolveRequestedItems(request) {
  if (!Array.isArray(request.basketIds)) return (request.items || []).map(compactItem);
  const stored = await chrome.storage.session.get(BASKET_STORAGE_KEY);
  const basket = new Map((stored[BASKET_STORAGE_KEY] || []).map(item => [item.id, item]));
  return request.basketIds.flatMap(id => basket.has(id) ? [compactItem(basket.get(id))] : []);
}

async function normalizeImageViaOffscreen(bufferOrBase64, contentType, options = {}) {
  await ensureOffscreenDocument();
  const base64 = typeof bufferOrBase64 === "string" ? bufferOrBase64 : arrayBufferToBase64(bufferOrBase64);
  if (base64.length > Math.ceil(MAX_SOURCE_BYTES / 3) * 4) throw new Error("原图超过 24 MiB。");
  const result = await chrome.runtime.sendMessage({
    type: MSG.OFFSCREEN_NORMALIZE_IMAGE,
    payload: {
      base64,
      contentType,
      splitTallImages: Boolean(options.splitTallImages),
      maxSlices: Number(options.maxSlices) || 1,
      forceNonWebp: Boolean(options.forceNonWebp),
    },
  });
  if (!result || !result.ok) {
    throw new Error(result?.error || "图片格式标准化失败");
  }
  if (result.token) {
    result.files = [];
    for (let index = 0; index < result.count; index++) {
      const part = await chrome.runtime.sendMessage({ type: "OFFSCREEN_READ_PART", payload: { token: result.token, index } });
      if (!part?.ok) throw new Error("切片读取中断，请重试。");
      result.files.push(part.file);
    }
  }
  return result;
}

async function cropImageViaOffscreen(dataUrl, rect) {
  await ensureOffscreenDocument();
  const result = await chrome.runtime.sendMessage({
    type: MSG.OFFSCREEN_CROP_IMAGE,
    payload: { dataUrl, rect },
  });
  if (!result || !result.ok) {
    throw new Error(result?.error || "截图裁剪失败");
  }
  return result;
}

// ---- Workspace Discovery & Bridge Injection ----

let probeSequence = 0;
const latestProbe = new Map();

async function probeWorkspaceTab(tab, knownOrigins = []) {
  if (!tab?.id || !isHttpUrl(tab.url)) return null;
  const origin = normalizeOrigin(tab.url);
  if (!isWorkspaceOriginAllowed(origin, knownOrigins)) return null;
  const sequence = ++probeSequence;
  latestProbe.set(tab.id, sequence);
  let frame;
  try {
    [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => location.origin });
  } catch { return null; }
  if (!frame?.documentId || frame.result !== origin) return null;
  const target = { documentId: frame.documentId };
  const queryTab = () => chrome.tabs.sendMessage(tab.id, { type: MSG.PAGE_GET_WORKSPACE_STATE }, target);

  let response = null;
  try {
    response = await queryTab();
  } catch {
    // After an extension reload, existing workspace tabs lose their old content script.
    // Re-inject gleam-bridge automatically for built-in and bound workspace origins so users don't need to refresh.
    if (origin && isWorkspaceOriginAllowed(origin, knownOrigins)) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content/gleam-bridge.js"],
        });
        await new Promise((r) => setTimeout(r, 150));
        response = await queryTab();
      } catch {
        response = null;
      }
    }
  }

  if (response?.isWorkspace) {
    const bridgeReady = Boolean(response.bridgeReady || response.state);
    const record = {
      tabId: tab.id,
      documentId: frame.documentId,
      protocolVersion: response.protocolVersion,
      origin,
      url: tab.url,
      title: tab.title || "",
      bridgeReady,
      state: response.state || null,
      updatedAt: Date.now(),
    };
    if (latestProbe.get(tab.id) === sequence) workspaceTabs.set(tab.id, record);
    return record;
  }
  if (latestProbe.get(tab.id) === sequence) workspaceTabs.delete(tab.id);
  return null;
}

async function discoverWorkspaceTabs() {
  const [tabs, settings] = await Promise.all([chrome.tabs.query({}), getSettings()]);
  const knownOrigins = settings.workspaceOrigins || [];
  const probedList = await Promise.all(tabs.map((tab) => probeWorkspaceTab(tab, knownOrigins)));
  const found = probedList.filter(Boolean);
  // Remove closed tabs
  const openIds = new Set(tabs.map((t) => t.id));
  for (const id of Array.from(workspaceTabs.keys())) {
    if (!openIds.has(id)) workspaceTabs.delete(id);
  }
  return found.sort((a, b) => {
    const aAuth = a.state?.authenticated ? 1 : 0;
    const bAuth = b.state?.authenticated ? 1 : 0;
    if (aAuth !== bAuth) return bAuth - aAuth;
    const aBridge = a.bridgeReady ? 1 : 0;
    const bBridge = b.bridgeReady ? 1 : 0;
    if (aBridge !== bBridge) return bBridge - aBridge;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

async function getCaptureSession(tabId) {
  if (!tabId) return null;
  const key = `capture_session_${tabId}`;
  const result = await chrome.storage.session.get(key);
  return result?.[key] || null;
}

async function setCaptureSession(tabId, session) {
  if (!tabId) return;
  const key = `capture_session_${tabId}`;
  await chrome.storage.session.set({ [key]: session });
}

// ---- Streaming Transfer to Workspace Tab ----

function accountOf(tab) {
  return String(tab?.state?.userId || tab?.state?.username || "");
}

async function sendToWorkspace(tab, type, payload) {
  const settings = await getSettings();
  if (!isWorkspaceOriginAllowed(tab.origin, settings.workspaceOrigins)) throw new Error("工作台已解绑，批次已保留。");
  return chrome.tabs.sendMessage(tab.tabId, { type, payload, protocolVersion: EXTENSION_PROTOCOL_VERSION, workspaceOrigin: tab.origin }, { documentId: tab.documentId });
}

async function deliverFilesToTab(tab, record, controller, onProgress, retryUncertain = false) {
  const { files, targetKind, slot, sourceUrl, sourceTitle, sourceSite, productMeta, account } = record;
  const transferId = record.attemptId || record.transferId;
  const check = () => controller.signal.throwIfAborted();
  const status = () => sendToWorkspace(tab, MSG.PAGE_TRANSFER_STATUS, { transferId, account });
  let ack;
  if (record.phase === "committing") {
    ack = await status();
    if (["unknown", "uncertain"].includes(ack?.status)) {
      if (!retryUncertain) return { ok: false, needsReconciliation: true, error: "上次提交的结果无法确认。请查看原工作台草稿，确认本批素材全部未接收后才重新发送。" };
      record.phase = "ready";
      record.attemptId = crypto.randomUUID();
      await savePendingTransfer(record, { payloadChanged: false });
      return deliverFilesToTab(tab, record, controller, onProgress);
    }
  } else {
    check();
    const meta = { transferId, account, targetKind, slot, sourceUrl, sourceTitle, sourceSite, productMeta, totalCount: files.length };
    const start = await sendToWorkspace(tab, MSG.PAGE_TRANSFER_START, meta);
    if (!start?.ok) throw new Error(start?.error || "工作台暂未就绪。");
    try {
      for (const [index, file] of files.entries()) {
        check();
        onProgress?.({ stage: "sending", current: index + 1, total: files.length, message: "正在投递图片 " + (index + 1) + " / " + files.length });
        const response = await sendToWorkspace(tab, MSG.PAGE_TRANSFER_FILE, {
          transferId, account, index, totalCount: files.length, name: file.name, type: file.mime, base64: file.base64,
          sourceUrl: file.sourceUrl, sourceSite: file.sourceSite, sourceTitle: file.sourceTitle,
        });
        if (!response?.ok) throw new Error(response?.error || "文件投递中断。");
      }
      check();
      record.phase = "committing";
      await savePendingTransfer(record, { payloadChanged: false });
      check();
    } catch (error) {
      await sendToWorkspace(tab, MSG.PAGE_TRANSFER_ABORT, { transferId }).catch(() => {});
      throw error;
    }
    controller.committed = true;
    ack = await sendToWorkspace(tab, MSG.PAGE_TRANSFER_COMMIT, meta);
  }
  for (let poll = 0; ack?.status === "processing" && poll < 12; poll++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    ack = await status();
  }
  if (!ack || ["processing", "unknown", "uncertain", "destination_changed"].includes(ack.status)) {
    throw new Error(ack?.error || "工作台仍在处理或结果待确认，请稍后点击继续导入。");
  }
  if (!ack.ok && !ack.acceptedIndices) return { ...ack, acceptedIndices: [], importedCount: 0 };
  return ack;
}

// ---- Core Import Orchestration ----

async function extractAndNormalizeItems({
  importId,
  items = [],
  sourceUrl = "",
  sourceSite = "",
  splitTallImages = false,
  maxOutputCount = 20,
  forceNonWebp = false,
  preferHighRes = true,
  controller,
  emitProgress,
  onFile,
}) {
  const perItemOutputs = [];
  const failedItems = [];
  const stats = {
    splitSourceCount: 0,
    splitCreatedCount: 0,
    convertedCount: 0,
  };
  const outputCap = Math.max(items.length, Math.min(30, Number(maxOutputCount) || 20));
  const budgets = sliceBudgets(items, outputCap, splitTallImages);
  let normalizedBytes = 0;

  const queue = items.map((item, idx) => ({ item, idx }));
  let completed = 0;

  const worker = async () => {
    while (queue.length && !controller.signal.aborted) {
      const entry = queue.shift();
      if (!entry) break;
      const { item, idx } = entry;
      emitProgress?.({
        stage: "downloading",
        current: completed + 1,
        total: items.length,
        message: `正在提取并标准化第 ${completed + 1} / ${items.length} 张…`,
      });
      try {
        const inlineData = await extractInlineImageData(item);
        let payloadSource;
        let contentType;
        if (inlineData) {
          payloadSource = inlineData.base64;
          contentType = inlineData.contentType;
        } else {
          const downloaded = await fetchImageBinary(item.url, item.fallbackUrl, {
            signal: controller.signal,
            preferHighRes, referer: item.sourceUrl || sourceUrl,
          });
          payloadSource = downloaded.buffer;
          contentType = downloaded.contentType;
        }
        if (controller.signal.aborted) break;

        const maxSlicesForItem = budgets[idx];
        const normalized = await normalizeImageViaOffscreen(payloadSource, contentType, {
          splitTallImages: maxSlicesForItem > 1,
          maxSlices: maxSlicesForItem,
          forceNonWebp,
        });

        const outList = Array.isArray(normalized.files) && normalized.files.length ? normalized.files : [normalized];
        const bytes = outList.reduce((n, file) => n + file.size, 0);
        if (normalizedBytes + bytes > MAX_BATCH_BYTES) throw new Error("本批图片超过 128 MiB，请分批操作。");
        normalizedBytes += bytes;
        if (normalized.split && outList.length > 1) {
          stats.splitSourceCount += 1;
          stats.splitCreatedCount += outList.length;
        }

        const itemSite = item.sourceSite || sourceSite || (item.isCapture ? "网页截图" : "采集参考图");
        const prefix = sanitizeFilename(itemSite, "采集参考图");
        perItemOutputs[idx] = outList.map((fileItem, subIdx) => {
          if (fileItem.converted) stats.convertedCount += 1;
          const ext = extensionForMime(fileItem.mime);
          const suffix = outList.length > 1 ? `-${idx + 1}-第${subIdx + 1}屏` : `-${idx + 1}`;
          return {
            sourceId: item.id,
            sourceUrl: item.sourceUrl || sourceUrl,
            sourceSite: itemSite,
            sourceTitle: item.sourceTitle || "",
            name: `${prefix}${suffix}.${ext}`,
            mime: fileItem.mime,
            base64: fileItem.base64,
            width: fileItem.width,
            height: fileItem.height,
            size: fileItem.size,
            converted: Boolean(fileItem.converted),
          };
        });
        if (onFile) {
          for (const [part, file] of perItemOutputs[idx].entries()) {
            controller.signal.throwIfAborted();
            await onFile(file, idx, part);
            delete file.base64;
          }
        }
      } catch (error) {
        delete perItemOutputs[idx];
        if (error?.name === "AbortError") break;
        failedItems.push({
          id: item.id,
          error: error?.message || "提取失败",
        });
      } finally {
        completed += 1;
      }
    }
  };

  const concurrency = Math.min(3, items.length);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (controller.signal.aborted) {
    return { aborted: true, readyFiles: [], failedItems, stats };
  }
  const readyFiles = perItemOutputs.flat().filter(Boolean);
  return { aborted: false, readyFiles, failedItems, stats };
}

async function prepareDownloadFiles(request) {
  const {
    importId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    sourceUrl = "",
    sourceSite = "",
    splitTallImages = false,
  } = request || {};



  if (activeImportCancels.has(importId)) return { ok: false, error: "该批次正在处理中。" };
  const controller = new AbortController();
  activeImportCancels.set(importId, controller);

  const emitProgress = (payload) => {
    chrome.runtime.sendMessage({
      type: MSG.BG_IMPORT_PROGRESS,
      payload: { importId, ...payload },
    }).catch(() => {});
  };

  try {
    const items = await resolveRequestedItems(request);
    if (!items.length) return { ok: false, error: "所选素材已移除，请重新选择。" };
    const settings = await getSettings();
    const { aborted, readyFiles, failedItems, stats } = await extractAndNormalizeItems({
      importId,
      items,
      sourceUrl,
      sourceSite,
      splitTallImages,
      maxOutputCount: 30,
      onFile: async (file, index, part) => {
        const ack = await chrome.runtime.sendMessage({ type: MSG.BG_DOWNLOAD_FILE, payload: { importId, file, index, part } });
        if (!ack?.ok) throw new Error("下载侧栏已关闭或无法接收图片。");
      },
      forceNonWebp: false,
      preferHighRes: settings.preferHighRes !== false,
      controller,
      emitProgress,
    });
    if (aborted) return { ok: false, aborted: true, error: "已取消下载。" };
    if (!readyFiles.length) {
      return {
        ok: false,
        failedItems,
        error: failedItems[0]?.error || "所选图片均无法下载，请确认页面加载完成后重试。",
      };
    }
    return {
      ok: true,
      fileCount: readyFiles.length,
      failedItems,
      stats: { ...stats, totalFiles: readyFiles.length },
    };
  } finally {
    activeImportCancels.delete(importId);
  }
}

const basketImports = new Set();

function notifyWorkspaceUpdated() {
  chrome.runtime.sendMessage({ type: MSG.BG_WORKSPACE_UPDATED }).catch(() => {});
}

async function runImportBatch(request) {
  const ids = request.fromBasket ? request.basketIds || request.items?.map(item => item.id) || [] : [];
  if (ids.some(id => basketImports.has(id))) return { ok: false, error: "另一侧栏正在导入这些素材。" };
  ids.forEach(id => basketImports.add(id));
  try {
    const result = await processImportBatch(request);
    if (ids.length && result.queued && result.confirmedIds?.length) {
      try { await changeBasket({ type: "remove", ids: result.confirmedIds }); }
      catch (error) { result.basketError = "素材已暂存，采图篮清理失败：" + error.message; }
    }
    if (result.queued || result.delivered || result.pendingCount) notifyWorkspaceUpdated();
    return result;
  } finally { ids.forEach(id => basketImports.delete(id)); }
}

async function processImportBatch(request) {
  const {
    importId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    targetKind: rawKind = "replica",
    slot = "reference",
    sourceUrl = "",
    sourceTitle = "",
    sourceSite = "",
    productMeta = null,
    splitTallImages = false,
    maxOutputCount = 20,
    preferredWorkspaceTabId = null,
    activeTabId = null,
  } = request || {};

  if (!Object.hasOwn(COMMERCE_TARGETS, rawKind) || !["reference", "product"].includes(slot) ||
      (slot === "product" && !COMMERCE_TARGETS[rawKind].supportsProductSlot)) return { ok: false, error: "未知的工作台目标或槽位。" };
  const targetKind = rawKind;
  const targetDef = COMMERCE_TARGETS[targetKind];
  const cleanSlot = slotMetaForTarget(targetKind, normalizeTargetSlot(slot)).slot;


  if (activeImportCancels.has(importId)) return { ok: false, error: "该批次正在处理中。" };
  const controller = new AbortController();
  activeImportCancels.set(importId, controller);

  const emitProgress = (payload) => {
    chrome.runtime.sendMessage({
      type: MSG.BG_IMPORT_PROGRESS,
      payload: { importId, ...payload },
    }).catch(() => {});
  };

  try {
    const items = await resolveRequestedItems(request);
    if (!items.length) return { ok: false, error: "所选素材已移除，请重新选择。" };
    const settings = await getSettings();
    const { aborted, readyFiles, failedItems, stats } = await extractAndNormalizeItems({
      importId,
      items: items.slice(0, Math.max(0, Math.min(20, maxOutputCount))),
      sourceUrl,
      sourceSite,
      splitTallImages,
      maxOutputCount: Math.min(20, Number(maxOutputCount) || 20),
      forceNonWebp: Boolean(targetDef?.forceNonWebp),
      preferHighRes: settings.preferHighRes !== false,
      controller,
      emitProgress,
    });

    if (aborted) {
      return { ok: false, aborted: true, error: "已取消导入。" };
    }
    if (!readyFiles.length) {
      return {
        ok: false,
        failedItems,
        error: failedItems[0]?.error || "所选图片均无法下载，请确认页面已登录并加载完成后重试。",
      };
    }

    const session = activeTabId && !request.fromBasket ? await getCaptureSession(activeTabId) : null;
    const preferredId = preferredWorkspaceTabId || session?.sourceTabId || null;
    const workspaces = await discoverWorkspaceTabs();
    const defaultOrigin = normalizeOrigin(settings.defaultWorkspaceUrl);
    const candidates = defaultOrigin ? workspaces.filter(tab => tab.origin === defaultOrigin) : workspaces;
    const targetTab = preferredId ? workspaces.find(tab => tab.tabId === preferredId)
      : candidates.length === 1 ? candidates[0] : null;
    const sourceSession = preferredId && preferredId === session?.sourceTabId ? session : null;
    const workspaceOrigin = request.workspaceOrigin || sourceSession?.sourceOrigin ||
      targetTab?.origin || normalizeOrigin(settings.defaultWorkspaceUrl);
    const account = String(request.account || sourceSession?.account || accountOf(targetTab));
    const documentId = request.workspaceDocumentId || sourceSession?.sourceDocumentId || targetTab?.documentId;
    const record = {
      fromBasket: Boolean(request.fromBasket),
      transferId: importId, targetKind, slot: cleanSlot, sourceUrl, sourceTitle, sourceSite, productMeta,
      workspaceOrigin, account, targetTabId: preferredId || targetTab?.tabId || null,
      documentId, files: readyFiles, createdAt: Date.now(),
    };
    controller.signal.throwIfAborted();
    await savePendingTransfer(record);
    if (controller.signal.aborted) {
      await deletePendingTransfer(importId);
      return { ok: false, aborted: true };
    }
    const ownedIds = [...new Set(readyFiles.map(file => file.sourceId))];
    const queued = { ok: true, queued: true, transferId: importId, savedCount: readyFiles.length, confirmedIds: ownedIds,
      failedItems, stats: { ...stats, totalFiles: readyFiles.length } };
    if (!targetTab?.state?.authenticated || !account || targetTab.origin !== workspaceOrigin || accountOf(targetTab) !== account ||
        targetTab.documentId !== documentId || targetTab.protocolVersion !== EXTENSION_PROTOCOL_VERSION) {
      if (!preferredId && !targetTab && isHttpUrl(settings.defaultWorkspaceUrl)) {
        await chrome.tabs.create({ url: settings.defaultWorkspaceUrl, active: true }).catch(() => {});
      }
      return { ...queued, message: "素材已暂存。请在指定工作台登录、确认账号及版本后继续导入。" };
    }
    if (settings.autoSwitchToWorkspace !== false && targetKind === "canvas") await focusWorkspace(targetTab.tabId);
    let ack;
    try {
      ack = await deliverFilesToTab(targetTab, record, controller, emitProgress);
    } catch (error) {
      if (controller.signal.aborted && !controller.committed) {
        await deletePendingTransfer(importId);
        return { ok: false, aborted: true };
      }
      return { ...queued, message: "素材已暂存。" + error.message };
    }
    let receipt;
    try { receipt = partitionReceipt(readyFiles, ack); }
    catch (error) { return { ...queued, message: error.message }; }
    const { acceptedIds, remaining } = receipt;
    // Keep unaccepted slices of partially accepted originals in the outbox. Entirely
    // rejected originals still belong to the panel, including their original order.
    const acceptedSet = new Set(acceptedIds);
    const leftover = remaining.filter(file => acceptedSet.has(file.sourceId));
    if (request.keepRejected) leftover.push(...remaining.filter(file => !acceptedSet.has(file.sourceId)));
    if (record.fromBasket && acceptedIds.length) {
      try { await changeBasket({ type: "remove", ids: acceptedIds }); }
      catch (error) {
        return { ...queued, confirmedIds: [], basketError: "工作台已回执，采图篮清理失败。请在本批次点击继续导入以核对结果：" + error.message };
      }
    }
    if (leftover.length) await savePendingTransfer({ ...record, files: leftover, phase: "ready", attemptId: crypto.randomUUID() });
    else await deletePendingTransfer(importId);
    const rejected = new Set(remaining.filter(file => !acceptedSet.has(file.sourceId)).map(file => file.sourceId));
    if (settings.autoSwitchToWorkspace !== false && acceptedIds.length && targetKind !== "canvas") await focusWorkspace(targetTab.tabId);
    return {
      ok: Boolean(ack.ok), delivered: Boolean(ack.ok), importedCount: ack.importedCount, confirmedIds: acceptedIds,
      error: ack.error, failedItems: [...failedItems, ...items.filter(item => rejected.has(item.id)).map(item => ({ id: item.id, error: ack.error || "工作台未接收" }))],
      stats, targetKind, slot: cleanSlot, pendingCount: leftover.length,
    };
  } finally { activeImportCancels.delete(importId); }
}

async function focusWorkspace(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
  if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

async function tryResumePendingTransfer(transferId, targetTabId, options = {}) {
  if (!transferId || resumingTransferIds.has(transferId) || activeImportCancels.has(transferId)) {
    return { ok: false, error: "该批次正在处理中。" };
  }
  resumingTransferIds.add(transferId);
  try {
    const record = await getPendingTransfer(transferId);
    if (!record?.files?.length) return { ok: false, error: "暂存批次已过期或不存在。" };
    if (!targetTabId && !record.targetTabId) return { ok: false, error: "请在设置中选择接收这批素材的工作台。" };
    const workspaces = await discoverWorkspaceTabs();
    const tab = workspaces.find(item => item.tabId === (targetTabId || record.targetTabId));
    const account = accountOf(tab);
    if (!tab?.state?.authenticated || !account) return { ok: false, error: "请在设置中选择已登录的工作台。" };
    if (tab.protocolVersion !== EXTENSION_PROTOCOL_VERSION) return { ok: false, error: "请更新并刷新工作台，再继续导入。" };
    const changed = (record.workspaceOrigin && record.workspaceOrigin !== tab.origin) || (record.account && record.account !== account) ||
      (record.targetTabId && record.targetTabId !== tab.tabId);
    const destination = { origin: tab.origin, account, tabId: tab.tabId, documentId: tab.documentId };
    const confirmed = targetTabId === tab.tabId && options.confirmOrigin === tab.origin &&
      options.confirmAccount === account && options.confirmDocumentId === tab.documentId;
    const reloaded = record.documentId && record.documentId !== tab.documentId;
    if ((changed || (reloaded && record.phase !== "committing")) && !confirmed) {
      return { ok: false, needsConfirmation: true, ...destination,
        error: "目标工作台已变更。确认导入 " + tab.origin + "（" + (tab.state.username || account) + "）的当前页面？" };
    }
    if (changed && record.phase === "committing") {
      const original = workspaces.find(item => item.tabId === record.targetTabId && item.origin === record.workspaceOrigin &&
        item.state?.authenticated && accountOf(item) === record.account && item.protocolVersion === EXTENSION_PROTOCOL_VERSION);
      if (original) {
        const ack = await sendToWorkspace(original, MSG.PAGE_TRANSFER_STATUS, {
          transferId: record.attemptId || record.transferId, account: record.account,
        });
        if (!["unknown", "uncertain"].includes(ack?.status)) {
          return { ok: false, error: "原工作台仍可核对回执。请先在设置中选择原标签并点击「继续导入」。" };
        }
      }
      if (!options.retryUncertain) {
        return { ok: false, needsReconciliation: true, ...destination,
          error: "原工作台无法返回上次回执。请核对原账号草稿，仅在确认整批均未接收后继续重新发送。" };
      }
      record.phase = "ready";
      record.attemptId = crypto.randomUUID();
    }
    Object.assign(record, { targetTabId: tab.tabId, workspaceOrigin: tab.origin, account, documentId: tab.documentId });
    await savePendingTransfer(record, { payloadChanged: false });
    const ack = await deliverFilesToTab(tab, record, new AbortController(), undefined, confirmed && options.retryUncertain === true);
    if (ack.needsReconciliation) return { ...ack, ...destination };
    const { remaining, acceptedIds } = partitionReceipt(record.files, ack);
    if (record.fromBasket && acceptedIds.length) {
      await changeBasket({ type: "remove", ids: acceptedIds });
    }
    if (remaining.length) await savePendingTransfer({ ...record, files: remaining, attemptId: crypto.randomUUID(), phase: "ready" });
    else await deletePendingTransfer(transferId);
    if (ack.ok) await focusWorkspace(tab.tabId);
    notifyWorkspaceUpdated();
    return { ok: ack.ok, importedCount: ack.importedCount, pendingCount: remaining.length, error: ack.error };
  } finally { resumingTransferIds.delete(transferId); }
}

// ---- Active Tab Extraction Helper ----

async function ensureExtractorInjected(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/extractor.js"],
  });
}

async function isOwnWorkspaceTab(tab) {
  if (!tab?.id || !isHttpUrl(tab.url)) return false;
  const origin = normalizeOrigin(tab.url);
  if (!origin) return false;
  if (isOwnGleamStarHost(origin)) return true;
  const settings = await getSettings();
  if (settings.workspaceOrigins.includes(origin)) return true;
  if (isBuiltinWorkspaceOrigin(origin)) return Boolean(await probeWorkspaceTab(tab, settings.workspaceOrigins));
  return false;
}

async function scanActiveTab(explicitTabId = null, scanId = "") {
  let tab = null;
  if (explicitTabId) {
    tab = await chrome.tabs.get(explicitTabId).catch(() => null);
  } else {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = active || null;
  }
  if (!tab?.id || !isHttpUrl(tab.url)) {
    return {
      ok: false,
      unsupported: true,
      url: tab?.url || "",
      title: tab?.title || "",
      images: [],
      error: "当前标签页不是普通网页（请在淘宝、1688、京东、拼多多、抖音商城、美团、小红书等商品页面使用）。",
    };
  }
  if (await isOwnWorkspaceTab(tab)) {
    return {
      ok: false,
      isOwnWorkspace: true,
      tabId: tab.id,
      url: tab.url,
      title: tab.title || "",
      images: [],
    };
  }
  try {
    await ensureExtractorInjected(tab.id);
    const result = await chrome.tabs.sendMessage(tab.id, { type: MSG.EXT_SCAN_PAGE, payload: { scanId } });
    if (result?.isOwnWorkspace) {
      return {
        ok: false,
        isOwnWorkspace: true,
        tabId: tab.id,
        url: tab.url,
        title: tab.title || "",
        images: [],
      };
    }
    const session = await getCaptureSession(tab.id);
    return { ok: true, tabId: tab.id, session, ...result };
  } catch (error) {
    return {
      ok: false,
      tabId: tab.id,
      url: tab.url,
      title: tab.title || "",
      images: [],
      needsSitePermission: !await chrome.permissions.contains({ origins: [originToMatchPattern(tab.url)] }).catch(() => true),
      error: error?.message || "无法读取当前网页，请刷新网页后重试。",
    };
  }
}

async function startAreaCapture(explicitTabId = null) {
  let tab = null;
  if (explicitTabId) {
    tab = await chrome.tabs.get(explicitTabId).catch(() => null);
  } else {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = active || null;
  }
  if (!tab?.id || !isHttpUrl(tab.url)) {
    return { ok: false, error: "当前标签页不支持区域截屏（请切到普通网页）。" };
  }
  if (await isOwnWorkspaceTab(tab)) {
    return { ok: false, error: "当前在工作台页面，请切到需要采图的外部网页后再使用区域截屏。" };
  }

  let switched = false;
  let documentId;
  let settleSwitch;
  const switchedTab = new Promise(resolve => { settleSwitch = resolve; });
  const onActivated = info => {
    if (info.windowId !== tab.windowId || info.tabId === tab.id) return;
    switched = true;
    settleSwitch({ ok: false, cancelled: true });
    if (documentId) chrome.tabs.sendMessage(tab.id, { type: "EXT_CANCEL_AREA_CAPTURE" }, { documentId }).catch(() => {});
  };
  chrome.tabs.onActivated.addListener(onActivated);
  try {
    if (!tab.active) return { ok: false, error: "请切回要截取的标签页。" };
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] }, files: ["content/area-capture.js"],
    });
    documentId = frame.documentId;
    if (switched) return { ok: false, cancelled: true };
    const target = { tabId: tab.id, documentIds: [documentId] };
    const selection = await Promise.race([
      chrome.tabs.sendMessage(tab.id, { type: MSG.EXT_START_AREA_CAPTURE }, { documentId }), switchedTab,
    ]);
    if (!selection?.ok || !selection.rect) return selection || { ok: false, cancelled: true };
    const checkView = async () => {
      const current = await chrome.tabs.get(tab.id);
      if (switched || !current.active || current.url !== tab.url) throw new Error("截图标签页已改变，请重新框选。");
      const [view] = await chrome.scripting.executeScript({ target, func: () => document.hidden ? [] :
        [innerWidth, innerHeight, devicePixelRatio, scrollX, scrollY, visualViewport.width, visualViewport.height,
          visualViewport.offsetLeft, visualViewport.offsetTop, visualViewport.scale] });
      if (JSON.stringify(view.result) !== JSON.stringify(selection.rect.view)) throw new Error("页面或缩放已改变，请重新框选。");
    };
    // Allow the selection overlay to leave the compositor before capturing the page.
    await chrome.scripting.executeScript({ target, func: () => new Promise(resolve => {
      setTimeout(resolve, 120);
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
    }) });
    await checkView();
    const screenshotDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    await checkView();
    const cropped = await cropImageViaOffscreen(screenshotDataUrl, selection.rect);
    const site = detectSite(tab.url);
    return {
      ok: true,
      tabId: tab.id,
      item: {
        id: `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        url: cropped.dataUrl,
        sourceTitle: tab.title || "",
        mime: cropped.mime,
        width: cropped.width,
        height: cropped.height,
        size: cropped.size,
        group: "main",
        isCapture: true,
        alt: "区域截图",
        sourceUrl: tab.url,
        sourceSite: `${site.name.split(" / ")[0]}截图`,
        order: -Date.now(),
      },
    };
  } catch (error) {
    const msg = String(error?.message || "");
    if (/permission|activeTab|<all_urls>|Cannot access/i.test(msg)) {
      return {
        ok: false,
        needsCapturePermission: true,
        error: "切页后截屏需授权：再点一次「截屏」开启跨页截屏，或在网页右键「框选区域截屏」/ 按 Alt+Shift+X 免授权直截。",
      };
    }
    return { ok: false, error: msg || "区域截屏失败，请刷新当前网页后重试。" };
  } finally { chrome.tabs.onActivated.removeListener(onActivated); }
}

let sessionWrite = Promise.resolve();
function writeSession(action) {
  const operation = sessionWrite.then(action);
  sessionWrite = operation.catch(() => {});
  return operation;
}

async function releaseUnusedCaptures(items) {
  const captures = items.filter(item => item.captureKey);
  if (!captures.length) return;
  const keys = [BASKET_STORAGE_KEY, ...captures.map(item => "captured_items_" + item.captureTabId)];
  const stored = await chrome.storage.session.get([...new Set(keys)]);
  const used = new Set(Object.values(stored).flat().map(item => item.captureKey));
  const unused = captures.filter(item => !used.has(item.captureKey)).map(item => "collector_pixels_" + item.captureKey);
  if (unused.length) await chrome.storage.session.remove(unused);
}

function changeBasket(action) {
  return writeSession(async () => {
    const before = action.type === "remove" ? (await chrome.storage.session.get(BASKET_STORAGE_KEY))[BASKET_STORAGE_KEY] || [] : [];
    const result = await mutateBasket(chrome.storage.session, action);
    if (before.length) await releaseUnusedCaptures(before);
    return result;
  });
}

function appendSessionCapturedItem(tabId, item) {
  return writeSession(async () => {
    const key = "captured_items_" + tabId;
    const prev = (await chrome.storage.session.get(key))[key] || [];
    const captureKey = item.id;
    const storedItem = { ...item, url: "capture:" + captureKey, captureKey, captureTabId: tabId };
    const next = [storedItem, ...prev.filter(it => it.id !== item.id)].slice(0, 6);
    await chrome.storage.session.set({ [key]: next, ["collector_pixels_" + captureKey]: item.url });
    await releaseUnusedCaptures(prev.slice(5));
    return storedItem;
  });
}

async function getSessionCapturedItems(tabId) {
  if (!tabId) return [];
  const key = `captured_items_${tabId}`;
  try {
    const data = await chrome.storage.session.get(key);
    return Array.isArray(data?.[key]) ? data[key] : [];
  } catch {
    return [];
  }
}

async function runAreaCaptureAndNotify(tabId = null) {
  const res = await startAreaCapture(tabId);
  if (res?.ok && res.item) {
    const targetTabId = res.tabId;
    if (targetTabId) {
      res.item = await appendSessionCapturedItem(targetTabId, res.item);
    }
    chrome.runtime.sendMessage({
      type: MSG.BG_AREA_CAPTURED,
      payload: { tabId: targetTabId, item: res.item },
    }).catch(() => {});
  }
  return res;
}

// ---- Context Menus ----

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "gs-area-capture",
      title: "框选网页区域截屏（Gleam Star）",
      contexts: ["page", "image", "video", "frame"],
    });
    chrome.contextMenus.create({
      id: "gs-send-image-root",
      title: "发送图片到 Gleam Star",
      contexts: ["image"],
    });
    for (const group of COMMERCE_TARGET_GROUPS) {
      const groupId = `gs-group-${group.id}`;
      chrome.contextMenus.create({
        id: groupId,
        parentId: "gs-send-image-root",
        title: group.label,
        contexts: ["image"],
      });
      for (const kind of group.targets) {
        const target = COMMERCE_TARGETS[kind];
        const defSlot = defaultSlotForTarget(kind);
        const slotMeta = slotMetaForTarget(kind, defSlot);
        chrome.contextMenus.create({
          id: `gs-send-image-${kind}`,
          parentId: groupId,
          title: `${target.label}（${slotMeta.slotLabel}）`,
          contexts: ["image"],
        });
      }
    }
  });
}

async function showActionResult(tab, result) {
  if (!tab?.id) return;
  const message = result.error || result.message || (result.delivered ? "图片已导入工作台。" : "");
  if (!message) return;
  await chrome.action.setBadgeText({ tabId: tab.id, text: result.ok ? "✓" : "!" }).catch(() => {});
  await chrome.action.setTitle({ tabId: tab.id, title: message }).catch(() => {});
  await chrome.storage.session.set({ ["collector_notice_" + tab.id]: message });
  chrome.runtime.sendMessage({ type: MSG.BG_ACTION_RESULT, payload: { tabId: tab.id, message } }).catch(() => {});
}

chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  const menuId = String(info.menuItemId || "");
  if (menuId === "gs-area-capture") {
    const result = await runAreaCaptureAndNotify(tab?.id || null).catch(error => ({ ok: false, error: error.message }));
    if (!result.ok && !result.cancelled) await showActionResult(tab, result);
    return;
  }
  if (!menuId.startsWith("gs-send-image-")) return;
  if (await isOwnWorkspaceTab(tab)) return;
  const kind = normalizeTargetKind(menuId.replace("gs-send-image-", ""));
  const srcUrl = info.srcUrl;
  if (!isHttpUrl(srcUrl)) return;

  const site = detectSite(tab?.url || info.pageUrl || "");
  const upgraded = upgradeImageUrl(srcUrl, site.id);
  const result = await runImportBatch({
    keepRejected: true,
    items: [
      {
        id: "ctx-0",
        url: upgraded.url || srcUrl,
        fallbackUrl: srcUrl,
      },
    ],
    targetKind: kind,
    slot: defaultSlotForTarget(kind),
    sourceUrl: tab?.url || info.pageUrl || "",
    sourceTitle: tab?.title || "",
    sourceSite: site.name,
    activeTabId: tab?.id || null,
  }).catch(error => ({ ok: false, error: error.message }));
  await showActionResult(tab, result);

});

chrome.commands?.onCommand?.addListener(async (command, tab) => {
  if (command === "area-capture") {
    const result = await runAreaCaptureAndNotify(tab?.id || null).catch(error => ({ ok: false, error: error.message }));
    if (!result.ok && !result.cancelled) await showActionResult(tab, result);
  }
});

// ---- Lifecycle ----

chrome.runtime.onInstalled.addListener(async () => {
  if (chrome.sidePanel?.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
  setupContextMenus();
  const settings = await getSettings();
  await syncDynamicBridgeScripts(settings.workspaceOrigins);
});

chrome.runtime.onStartup?.addListener(async () => {
  if (chrome.sidePanel?.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
  const settings = await getSettings();
  await syncDynamicBridgeScripts(settings.workspaceOrigins);
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url || change.status === "loading") {
    workspaceTabs.delete(tabId);
    latestProbe.delete(tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  workspaceTabs.delete(tabId);
  latestProbe.delete(tabId);
  writeSession(async () => {
    const captures = await getSessionCapturedItems(tabId);
    await chrome.storage.session.remove(["collector_notice_" + tabId, "capture_session_" + tabId, "captured_items_" + tabId]);
    await releaseUnusedCaptures(captures);
  }).catch(() => {});
});

// ---- Message Router ----

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if ([MSG.PAGE_PING, MSG.PAGE_WORKSPACE_STATE, MSG.PAGE_OPEN_URL].includes(message.type)) {
    // Chrome associates sidePanel.open with the original user gesture. Open the
    // window panel before crossing an async boundary for an already verified document.
    const current = workspaceTabs.get(sender.tab?.id);
    const canOpen = message.type === MSG.PAGE_OPEN_URL && current?.documentId === sender.documentId &&
      current?.origin === sender.origin && sender.frameId === 0 && isHttpUrl(message.payload?.url) &&
      message.protocolVersion === EXTENSION_PROTOCOL_VERSION && sender.tab?.windowId != null;
    const opening = canOpen ? chrome.sidePanel.open({ windowId: sender.tab.windowId }).then(() => true, () => false) : null;
    (async () => {
      const tabId = sender.tab?.id;
      const origin = normalizeOrigin(sender.url);
      const settings = await getSettings();
      if (message.protocolVersion !== EXTENSION_PROTOCOL_VERSION || !tabId || sender.frameId !== 0 || !sender.documentId ||
          (sender.documentLifecycle && sender.documentLifecycle !== "active") ||
          sender.origin !== origin || !isWorkspaceOriginAllowed(origin, settings.workspaceOrigins)) {
        return { ok: false, error: "工作台已解绑或采图协议不兼容。" };
      }
      const tab = await chrome.tabs.get(tabId);
      if (normalizeOrigin(tab.url) !== origin) return { ok: false, error: "原工作台已离开。" };
      const [frame] = await chrome.scripting.executeScript({ target: { tabId, documentIds: [sender.documentId] }, func: () => location.href });
      if (frame.frameId !== 0 || frame.result !== tab.url) return { ok: false, error: "工作台文档已改变。" };
      if (message.type === MSG.PAGE_WORKSPACE_STATE) {
        const previous = workspaceTabs.get(tabId);
        const state = message.payload || {};
        workspaceTabs.set(tabId, { tabId, origin, url: tab.url, documentId: sender.documentId, state, bridgeReady: true,
          protocolVersion: message.protocolVersion, updatedAt: Date.now() });
        if (previous?.documentId !== sender.documentId || JSON.stringify(previous?.state) !== JSON.stringify(state)) {
          notifyWorkspaceUpdated();
        }
      }
      if (message.type !== MSG.PAGE_OPEN_URL) {
        if (message.payload?.authenticated && !settings.defaultWorkspaceUrl) {
          await saveSettings(current => current.defaultWorkspaceUrl || !isWorkspaceOriginAllowed(origin, current.workspaceOrigins)
            ? {} : { defaultWorkspaceUrl: origin });
        }
        return { ok: true, protocolVersion: EXTENSION_PROTOCOL_VERSION };
      }
      const { url, targetKind, slot } = message.payload || {};
      if (!isHttpUrl(url) || !Object.hasOwn(COMMERCE_TARGETS, targetKind) || !["reference", "product"].includes(slot)) {
        return { ok: false, error: "网页地址或导入目标无效。" };
      }
      const created = await chrome.tabs.create({ url, active: true, windowId: tab.windowId });
      await setCaptureSession(created.id, {
        sourceTabId: tabId, sourceDocumentId: sender.documentId, sourceOrigin: origin, account: accountOf(workspaceTabs.get(tabId)),
        targetKind, slot, openedAt: Date.now(),
      });
      const opened = await (opening || chrome.sidePanel.open({ windowId: created.windowId }).then(() => true, () => false));
      if (!opened) return { ok: false, error: "商品页已打开。请点击浏览器工具栏的采图助手打开侧栏。" };
      return { ok: true, tabId: created.id };
    })().then(sendResponse).catch(error => sendResponse({ ok: false, error: error?.message || "工作台已离开。" }));
    return true;
  }

  if (sender.url !== chrome.runtime.getURL("sidepanel/index.html")) return false;
  if (message.type === MSG.BG_MUTATE_BASKET) {
    changeBasket(message.payload)
      .then(sendResponse).catch(error => sendResponse({ ok: false, error: "采图篮保存失败：" + error.message }));
    return true;
  }

  // 2. Messages from Side Panel
  if (message.type === MSG.BG_GET_CONTEXT) {
    (async () => {
      const requestedWindowId = Number(message.payload?.windowId || 0) || null;
      const tabQuery = requestedWindowId
        ? { active: true, windowId: requestedWindowId }
        : { active: true, currentWindow: true };
      const [settings, workspaces, pendingTransfers, activeTabs] = await Promise.all([
        getSettings(),
        discoverWorkspaceTabs(),
        listPendingTransfers(),
        chrome.tabs.query(tabQuery),
      ]);
      const activeTab = activeTabs[0] || null;
      const [session, capturedItems] = activeTab?.id
        ? await Promise.all([getCaptureSession(activeTab.id), getSessionCapturedItems(activeTab.id)])
        : [null, []];
      sendResponse({
        ok: true,
        settings,
        workspaces,
        pendingTransfers,
        activeTab: activeTab
          ? { id: activeTab.id, windowId: activeTab.windowId, url: activeTab.url || "", title: activeTab.title || "" }
          : null,
        session,
        capturedItems,
        notice: activeTab?.id ? (await chrome.storage.session.get("collector_notice_" + activeTab.id))["collector_notice_" + activeTab.id] : "",
      });
    })().catch((error) => sendResponse({ ok: false, error: error?.message || "读取状态失败" }));
    return true;
  }

  if (message.type === MSG.BG_SCAN_ACTIVE_TAB) {
    scanActiveTab(message.payload?.tabId || null, message.payload?.scanId)
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "扫描失败" }));
    return true;
  }

  if (message.type === MSG.BG_START_AUTO_SCROLL || message.type === MSG.BG_STOP_AUTO_SCROLL) {
    (async () => {
      const tab = message.payload?.tabId
        ? await chrome.tabs.get(message.payload.tabId).catch(() => null)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0] || null;
      if (!tab?.id) return { ok: false, error: "未找到当前标签页" };
      if (await isOwnWorkspaceTab(tab)) {
        return { ok: false, isOwnWorkspace: true, tabId: tab.id, url: tab.url, title: tab.title || "", images: [] };
      }
      await ensureExtractorInjected(tab.id);
      const extMsg = message.type === MSG.BG_START_AUTO_SCROLL ? MSG.EXT_START_SCROLL : MSG.EXT_STOP_SCROLL;
      const result = await chrome.tabs.sendMessage(tab.id, { type: extMsg, payload: { scanId: message.payload?.scanId } });
      return { ok: true, tabId: tab.id, ...result };
    })()
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "滚动操作失败" }));
    return true;
  }

  if (message.type === MSG.BG_PREVIEW_IMAGE) {
    (async () => {
      const { url, fallbackUrl, sourceUrl } = message.payload || {};
      const downloaded = await fetchImageBinary(url, fallbackUrl, { preferHighRes: false, referer: sourceUrl });
      const mime = downloaded.contentType.startsWith("image/") ? downloaded.contentType : "image/jpeg";
      return { ok: true, dataUrl: "data:" + mime + ";base64," + arrayBufferToBase64(downloaded.buffer) };
    })()
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "预览读取失败" }));
    return true;
  }

  if (message.type === MSG.BG_IMPORT_IMAGES) {
    runImportBatch(message.payload || {})
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "导入失败" }));
    return true;
  }

  if (message.type === MSG.BG_PREPARE_DOWNLOAD_FILES) {
    prepareDownloadFiles(message.payload || {})
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "准备下载失败" }));
    return true;
  }

  if (message.type === MSG.BG_START_AREA_CAPTURE) {
    runAreaCaptureAndNotify(message.payload?.tabId || null)
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "区域截屏失败" }));
    return true;
  }

  if (message.type === MSG.BG_CANCEL_IMPORT) {
    const id = message.payload?.importId;
    const controller = activeImportCancels.get(id);
    if (controller && !controller.committed) controller.abort();
    sendResponse({ ok: true, cancelled: Boolean(controller && !controller.committed), committed: Boolean(controller?.committed) });
    return false;
  }

  if (message.type === MSG.BG_BIND_WORKSPACE_ORIGIN) {
    (async () => {
      const origin = normalizeOrigin(message.payload?.url || message.payload?.origin || "");
      if (!origin) return { ok: false, error: "请输入有效的 http(s) 工作台地址。" };

      const nextSettings = await saveSettings(current => ({
        workspaceOrigins: [...current.workspaceOrigins, origin],
        defaultWorkspaceUrl: origin,
      }));

      // Immediately inject gleam-bridge into matching open tabs
      const matchingTabs = await chrome.tabs.query({});
      const targets = matchingTabs.filter(t => normalizeOrigin(t.url) === origin);
      for (const t of targets) {
        if (!t?.id) continue;
        await chrome.scripting.executeScript({
          target: { tabId: t.id },
          files: ["content/gleam-bridge.js"],
        }).catch(() => {});
        await chrome.tabs.sendMessage(t.id, { type: "GS_CHECK_BINDING" }).catch(() => {});
      }

      const workspaces = await discoverWorkspaceTabs();
      return { ok: true, origin, settings: nextSettings, workspaces };
    })()
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "绑定工作台失败" }));
    return true;
  }

  if (message.type === MSG.BG_REMOVE_WORKSPACE_ORIGIN) {
    (async () => {
      const origin = normalizeOrigin(message.payload?.origin || "");
      const nextSettings = await saveSettings(current => {
        const workspaceOrigins = current.workspaceOrigins.filter(value => value !== origin);
        return { workspaceOrigins, defaultWorkspaceUrl: normalizeOrigin(current.defaultWorkspaceUrl) === origin
          ? workspaceOrigins[0] || "" : current.defaultWorkspaceUrl };
      });
      for (const [tabId, tab] of workspaceTabs) {
        if (tab.origin !== origin) continue;
        workspaceTabs.delete(tabId);
        await chrome.tabs.sendMessage(tabId, { type: "GS_DISABLE_BRIDGE" }).catch(() => {});
      }
      notifyWorkspaceUpdated();
      return { ok: true, settings: nextSettings };
    })()
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === MSG.BG_SET_DEFAULT_WORKSPACE_URL) {
    (async () => {
      const url = String(message.payload?.url || "").trim();
      const origin = normalizeOrigin(url);
      if (url && !origin) return { ok: false, error: "请输入有效的 http(s) 地址。" };
      const nextSettings = await saveSettings(current => ({
        defaultWorkspaceUrl: url,
        workspaceOrigins: origin ? [...current.workspaceOrigins, origin] : current.workspaceOrigins,
      }));
      return { ok: true, settings: nextSettings };
    })()
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "保存失败" }));
    return true;
  }

  if (message.type === MSG.BG_UPDATE_SETTINGS) {
    saveSettings(message.payload || {})
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "更新设置失败" }));
    return true;
  }

  if (message.type === MSG.BG_FOCUS_WORKSPACE_TAB) {
    (async () => {
      const tabId = message.payload?.tabId;
      if (tabId) {
        const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
        if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        return { ok: true };
      }
      const settings = await getSettings();
      if (isHttpUrl(settings.defaultWorkspaceUrl)) {
        await chrome.tabs.create({ url: settings.defaultWorkspaceUrl, active: true });
        return { ok: true };
      }
      return { ok: false, error: "尚未绑定工作台地址。" };
    })()
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "跳转失败" }));
    return true;
  }

  if (message.type === MSG.BG_RESUME_PENDING_TRANSFER) {
    tryResumePendingTransfer(message.payload?.transferId, message.payload?.tabId || null, message.payload)
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "续传失败" }));
    return true;
  }

  if (message.type === MSG.BG_DISCARD_PENDING_TRANSFER) {
    if (resumingTransferIds.has(message.payload?.transferId) || activeImportCancels.has(message.payload?.transferId)) {
      sendResponse({ ok: false, error: "该批次正在导入，请稍后操作。" });
      return false;
    }
    deletePendingTransfer(message.payload?.transferId)
      .then(() => {
        notifyWorkspaceUpdated();
        sendResponse({ ok: true });
      })
      .catch((error) => sendResponse({ ok: false, error: error?.message || "删除失败" }));
    return true;
  }

  return false;
});
