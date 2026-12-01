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

async function sendTabMessageWithRetry(tabId, message, retries = 2) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
  }
  throw lastError || new Error("目标标签页未响应");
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

async function saveSettings(patch) {
  const current = await getSettings();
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
  await syncDynamicBridgeScripts(next.workspaceOrigins);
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

async function setTemporaryRefererRule(ruleId, refererUrl, targetUrls) {
  if (!chrome.declarativeNetRequest || !isHttpUrl(refererUrl)) return;
  const domains = Array.from(
    new Set(
      targetUrls
        .map((item) => {
          try {
            return new URL(item).hostname;
          } catch {
            return "";
          }
        })
        .filter(Boolean),
    ),
  );
  if (!domains.length) return;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              { header: "Referer", operation: "set", value: refererUrl },
            ],
          },
          condition: {
            requestDomains: domains,
            tabIds: [-1],
            resourceTypes: ["xmlhttprequest", "other", "image"],
          },
        },
      ],
    });
  } catch {
    // Non-fatal; fetch will proceed without custom referer
  }
}

async function clearTemporaryRefererRule(ruleId) {
  if (!chrome.declarativeNetRequest) return;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
  } catch {
    // Ignore cleanup errors
  }
}

async function fetchImageBinary(candidateUrl, fallbackUrl, { signal, preferHighRes = true } = {}) {
  const attempts = [];
  if (preferHighRes && isHttpUrl(candidateUrl)) attempts.push(candidateUrl);
  if (isHttpUrl(fallbackUrl) && !attempts.includes(fallbackUrl)) attempts.push(fallbackUrl);
  if (!attempts.length && isHttpUrl(candidateUrl)) attempts.push(candidateUrl);

  let lastError = "无法下载图片";
  for (const url of attempts) {
    try {
      const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        signal,
      });
      if (!response.ok) {
        lastError = `图片返回 HTTP ${response.status}`;
        continue;
      }
      const contentType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (contentType.startsWith("text/") || contentType.includes("json")) {
        lastError = "目标地址返回了非图片内容";
        continue;
      }
      const buffer = await response.arrayBuffer();
      if (!buffer || buffer.byteLength < 64) {
        lastError = "下载的图片内容为空";
        continue;
      }
      return { buffer, contentType, resolvedUrl: url };
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      lastError = error?.message || "网络读取失败";
    }
  }
  throw new Error(lastError);
}

function extractInlineImageData(item) {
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

async function normalizeImageViaOffscreen(bufferOrBase64, contentType, options = {}) {
  await ensureOffscreenDocument();
  const base64 = typeof bufferOrBase64 === "string" ? bufferOrBase64 : arrayBufferToBase64(bufferOrBase64);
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

async function probeWorkspaceTab(tab, knownOrigins = []) {
  if (!tab?.id || !isHttpUrl(tab.url)) return null;
  const origin = normalizeOrigin(tab.url);
  const queryTab = async () => chrome.tabs.sendMessage(tab.id, { type: MSG.PAGE_GET_WORKSPACE_STATE });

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
      origin,
      url: tab.url,
      title: tab.title || "",
      bridgeReady,
      state: response.state || null,
      updatedAt: Date.now(),
    };
    workspaceTabs.set(tab.id, record);
    return record;
  }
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

async function findTargetWorkspaceTab(preferredTabId = null) {
  const all = await discoverWorkspaceTabs();
  if (preferredTabId) {
    const match = all.find((item) => item.tabId === preferredTabId);
    if (match) return match;
  }
  const authenticated = all.find((item) => item.state?.authenticated);
  if (authenticated) return authenticated;
  return all[0] || null;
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

async function deliverFilesToTab(tabId, transferMeta, normalizedFiles, onProgress) {
  const { transferId, targetKind, slot, sourceUrl, sourceTitle, sourceSite, productMeta = null } = transferMeta;
  const cleanSlot = normalizeTargetSlot(slot);
  const startResp = await sendTabMessageWithRetry(tabId, {
    type: MSG.PAGE_TRANSFER_START,
    payload: {
      transferId,
      targetKind,
      slot: cleanSlot,
      totalCount: normalizedFiles.length,
      sourceUrl,
      sourceTitle,
      sourceSite,
      productMeta,
    },
  });
  if (!startResp?.ok) {
    throw new Error(startResp?.error || "工作台页面未响应传输初始化");
  }

  for (let index = 0; index < normalizedFiles.length; index += 1) {
    const file = normalizedFiles[index];
    onProgress?.({
      stage: "sending",
      current: index + 1,
      total: normalizedFiles.length,
      message: `正在投递到工作台 ${index + 1} / ${normalizedFiles.length}…`,
    });
    const fileResp = await sendTabMessageWithRetry(tabId, {
      type: MSG.PAGE_TRANSFER_FILE,
      payload: {
        transferId,
        index,
        totalCount: normalizedFiles.length,
        name: file.name,
        type: file.mime,
        base64: file.base64,
      },
    });
    if (!fileResp?.ok) {
      await chrome.tabs.sendMessage(tabId, {
        type: MSG.PAGE_TRANSFER_ABORT,
        payload: { transferId, reason: fileResp?.error || "文件传输失败" },
      }).catch(() => {});
      throw new Error(fileResp?.error || "投递文件到工作台失败");
    }
  }

  const commitResp = await sendTabMessageWithRetry(tabId, {
    type: MSG.PAGE_TRANSFER_COMMIT,
    payload: {
      transferId,
      targetKind,
      slot: cleanSlot,
      sourceUrl,
      sourceTitle,
      sourceSite,
      productMeta,
    },
  });
  if (!commitResp?.ok) {
    throw new Error(commitResp?.error || "工作台未能完成导入");
  }
  return commitResp;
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
}) {
  // Group Referer DNR rules per unique sourceUrl so mixed cross-site basket imports work seamlessly
  const urlsByReferer = new Map();
  for (const item of items) {
    if (extractInlineImageData(item)) continue;
    const referer = isHttpUrl(item.sourceUrl) ? item.sourceUrl : sourceUrl;
    if (!isHttpUrl(referer)) continue;
    if (!urlsByReferer.has(referer)) urlsByReferer.set(referer, []);
    if (item.url) urlsByReferer.get(referer).push(item.url);
    if (item.fallbackUrl) urlsByReferer.get(referer).push(item.fallbackUrl);
  }
  const activeRuleIds = [];
  for (const [referer, urls] of urlsByReferer.entries()) {
    const ruleId = nextDnrRuleId();
    activeRuleIds.push(ruleId);
    await setTemporaryRefererRule(ruleId, referer, urls);
  }

  const perItemOutputs = [];
  const failedItems = [];
  const stats = {
    splitSourceCount: 0,
    splitCreatedCount: 0,
    convertedCount: 0,
  };
  const outputCap = Math.max(items.length, Math.min(30, Number(maxOutputCount) || 20));
  let extraSliceBudget = Math.max(0, outputCap - items.length);

  try {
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
          const inlineData = extractInlineImageData(item);
          let payloadSource;
          let contentType;
          if (inlineData) {
            payloadSource = inlineData.base64;
            contentType = inlineData.contentType;
          } else {
            const downloaded = await fetchImageBinary(item.url, item.fallbackUrl, {
              signal: controller.signal,
              preferHighRes,
            });
            payloadSource = downloaded.buffer;
            contentType = downloaded.contentType;
          }
          if (controller.signal.aborted) break;

          const allowSplit = Boolean(splitTallImages) && extraSliceBudget > 0;
          const maxSlicesForItem = allowSplit ? Math.min(6, 1 + extraSliceBudget) : 1;
          const normalized = await normalizeImageViaOffscreen(payloadSource, contentType, {
            splitTallImages: allowSplit,
            maxSlices: maxSlicesForItem,
            forceNonWebp,
          });

          const outList = Array.isArray(normalized.files) && normalized.files.length ? normalized.files : [normalized];
          if (normalized.split && outList.length > 1) {
            const consumedExtra = Math.max(0, outList.length - 1);
            extraSliceBudget = Math.max(0, extraSliceBudget - consumedExtra);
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
              name: `${prefix}${suffix}.${ext}`,
              mime: fileItem.mime,
              base64: fileItem.base64,
              width: fileItem.width,
              height: fileItem.height,
              size: fileItem.size,
              converted: Boolean(fileItem.converted),
            };
          });
        } catch (error) {
          if (error?.name === "AbortError") break;
          failedItems.push({
            id: item.id,
            url: item.url,
            fallbackUrl: item.fallbackUrl,
            sourceUrl: item.sourceUrl || sourceUrl,
            sourceSite: item.sourceSite || sourceSite,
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
    const readyFiles = perItemOutputs.flat().filter(Boolean).slice(0, outputCap);
    return { aborted: false, readyFiles, failedItems, stats };
  } finally {
    for (const ruleId of activeRuleIds) {
      await clearTemporaryRefererRule(ruleId);
    }
  }
}

async function prepareDownloadFiles(request) {
  const {
    importId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    items = [],
    sourceUrl = "",
    sourceSite = "",
    splitTallImages = false,
  } = request || {};

  if (!Array.isArray(items) || !items.length) {
    return { ok: false, error: "请先选择至少一张图片。" };
  }

  const settings = await getSettings();
  const controller = new AbortController();
  activeImportCancels.set(importId, controller);

  const emitProgress = (payload) => {
    chrome.runtime.sendMessage({
      type: MSG.BG_IMPORT_PROGRESS,
      payload: { importId, ...payload },
    }).catch(() => {});
  };

  try {
    const { aborted, readyFiles, failedItems, stats } = await extractAndNormalizeItems({
      importId,
      items,
      sourceUrl,
      sourceSite,
      splitTallImages,
      maxOutputCount: Math.max(items.length, 30),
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
      files: readyFiles,
      failedItems,
      stats: { ...stats, totalFiles: readyFiles.length },
    };
  } finally {
    activeImportCancels.delete(importId);
  }
}

async function runImportBatch(request) {
  const {
    importId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    items = [],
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

  const targetKind = normalizeTargetKind(rawKind);
  const targetDef = COMMERCE_TARGETS[targetKind];
  const cleanSlot = slotMetaForTarget(targetKind, normalizeTargetSlot(slot)).slot;
  if (!Array.isArray(items) || !items.length) {
    return { ok: false, error: "请先选择至少一张图片。" };
  }

  const settings = await getSettings();
  const controller = new AbortController();
  activeImportCancels.set(importId, controller);

  const emitProgress = (payload) => {
    chrome.runtime.sendMessage({
      type: MSG.BG_IMPORT_PROGRESS,
      payload: { importId, ...payload },
    }).catch(() => {});
  };

  try {
    const { aborted, readyFiles, failedItems, stats } = await extractAndNormalizeItems({
      importId,
      items,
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

    const session = activeTabId ? await getCaptureSession(activeTabId) : null;
    const preferredId = preferredWorkspaceTabId || session?.sourceTabId || null;
    const targetTab = await findTargetWorkspaceTab(preferredId);
    const transferMeta = {
      transferId: importId,
      targetKind,
      slot: cleanSlot,
      sourceUrl,
      sourceTitle,
      sourceSite,
      productMeta,
    };

    if (targetTab && targetTab.state?.authenticated) {
      if (settings.autoSwitchToWorkspace !== false && targetKind === "canvas") {
        await chrome.tabs.update(targetTab.tabId, { active: true }).catch(() => {});
        const tabInfo = await chrome.tabs.get(targetTab.tabId).catch(() => null);
        if (tabInfo?.windowId) {
          await chrome.windows.update(tabInfo.windowId, { focused: true }).catch(() => {});
        }
      }
      const ack = await deliverFilesToTab(targetTab.tabId, transferMeta, readyFiles, emitProgress);
      if (settings.autoSwitchToWorkspace !== false && targetKind !== "canvas") {
        await chrome.tabs.update(targetTab.tabId, { active: true }).catch(() => {});
        const tabInfo = await chrome.tabs.get(targetTab.tabId).catch(() => null);
        if (tabInfo?.windowId) {
          await chrome.windows.update(tabInfo.windowId, { focused: true }).catch(() => {});
        }
      }
      return {
        ok: true,
        delivered: true,
        importedCount: ack.importedCount ?? readyFiles.length,
        filledProductName: Boolean(ack.filledProductName),
        filledProductNotes: Boolean(ack.filledProductNotes),
        failedItems,
        stats: { ...stats, totalFiles: readyFiles.length },
        targetKind,
        slot: cleanSlot,
        workspaceTitle: targetTab.state?.siteName || targetTab.origin,
      };
    }

    const workspaceUrl = targetTab?.url || settings.defaultWorkspaceUrl || "";
    await savePendingTransfer({
      ...transferMeta,
      workspaceOrigin: normalizeOrigin(workspaceUrl),
      files: readyFiles,
    });

    if (targetTab && !targetTab.state?.authenticated) {
      await chrome.tabs.update(targetTab.tabId, { active: true }).catch(() => {});
      const waitMsg = targetTab.bridgeReady === false
        ? `已提取并暂存 ${readyFiles.length} 张图片。工作台页面尚未就绪，请刷新工作台（或确认站点已更新支持采图助手）后再点击「继续导入」。`
        : `已提取并暂存 ${readyFiles.length} 张图片。请先在工作台登录，登录后点击「继续导入」。`;
      return {
        ok: true,
        queued: true,
        transferId: importId,
        savedCount: readyFiles.length,
        failedItems,
        stats: { ...stats, totalFiles: readyFiles.length },
        message: waitMsg,
      };
    }

    if (isHttpUrl(workspaceUrl)) {
      await chrome.tabs.create({ url: workspaceUrl, active: true });
      return {
        ok: true,
        queued: true,
        transferId: importId,
        savedCount: readyFiles.length,
        failedItems,
        stats: { ...stats, totalFiles: readyFiles.length },
        message: `已打开工作台并暂存 ${readyFiles.length} 张图片，页面就绪后将自动导入。`,
      };
    }

    return {
      ok: true,
      queued: true,
      transferId: importId,
      savedCount: readyFiles.length,
      failedItems,
      stats: { ...stats, totalFiles: readyFiles.length },
      needsWorkspaceBinding: true,
      message: `已提取并暂存 ${readyFiles.length} 张图片。请打开你的工作台页面后点击「继续导入」。`,
    };
  } finally {
    activeImportCancels.delete(importId);
  }
}

async function tryResumePendingTransfer(transferId, targetTabId = null) {
  if (!transferId || resumingTransferIds.has(transferId)) {
    return { ok: false, inProgress: true, error: "该暂存批次正在续传中，请稍候。" };
  }
  resumingTransferIds.add(transferId);
  try {
    const record = await getPendingTransfer(transferId);
    if (!record || !Array.isArray(record.files) || !record.files.length) {
      return { ok: false, error: "暂存批次已过期或不存在。" };
    }
    const targetTab = await findTargetWorkspaceTab(targetTabId);
    if (!targetTab) {
      return { ok: false, error: "未检测到已打开的工作台页面，请先打开工作台。" };
    }
    if (!targetTab.state?.authenticated) {
      await chrome.tabs.update(targetTab.tabId, { active: true }).catch(() => {});
      return {
        ok: false,
        error: targetTab.bridgeReady === false
          ? "工作台页面尚未就绪，请刷新工作台（或确认站点已更新支持采图助手）后再点击继续导入。"
          : "请先在工作台完成登录，再点击继续导入。",
      };
    }
    const ack = await deliverFilesToTab(
      targetTab.tabId,
      {
        transferId: record.transferId,
        targetKind: record.targetKind,
        slot: record.slot || "reference",
        sourceUrl: record.sourceUrl || "",
        sourceTitle: record.sourceTitle || "",
        sourceSite: record.sourceSite || "",
        productMeta: record.productMeta || null,
      },
      record.files,
    );
    await deletePendingTransfer(transferId);
    await chrome.tabs.update(targetTab.tabId, { active: true }).catch(() => {});
    chrome.runtime.sendMessage({ type: MSG.BG_WORKSPACE_UPDATED }).catch(() => {});
    return { ok: true, importedCount: ack.importedCount ?? record.files.length, targetKind: record.targetKind };
  } finally {
    resumingTransferIds.delete(transferId);
  }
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
  if (workspaceTabs.has(tab.id)) return true;
  const origin = normalizeOrigin(tab.url);
  if (!origin) return false;
  if (isOwnGleamStarHost(origin)) return true;
  const settings = await getSettings();
  if (isWorkspaceOriginAllowed(origin, settings.workspaceOrigins)) return true;
  return false;
}

async function scanActiveTab(explicitTabId = null) {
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
    const result = await chrome.tabs.sendMessage(tab.id, { type: MSG.EXT_SCAN_PAGE });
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

  let screenshotDataUrl = "";
  try {
    if (!tab.active) {
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    screenshotDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (error) {
    const msg = String(error?.message || "");
    if (/permission|activeTab|<all_urls>|Cannot access/i.test(msg)) {
      return {
        ok: false,
        needsCapturePermission: true,
        error: "切页后截屏需授权：再点一次「截屏」开启跨页截屏，或在网页右键「框选区域截屏」/ 按 Alt+Shift+X 免授权直截。",
      };
    }
    return { ok: false, error: msg || "无法捕获当前页面画面，请先点击左侧网页后重试。" };
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content/area-capture.js"],
    });
    const selection = await chrome.tabs.sendMessage(tab.id, {
      type: MSG.EXT_START_AREA_CAPTURE,
      payload: { screenshotDataUrl },
    });
    if (!selection?.ok || !selection.rect) {
      return { ok: false, cancelled: Boolean(selection?.cancelled), error: selection?.error || "" };
    }
    const cropped = await cropImageViaOffscreen(screenshotDataUrl, selection.rect);
    const site = detectSite(tab.url);
    return {
      ok: true,
      item: {
        id: `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        url: cropped.dataUrl,
        fallbackUrl: cropped.dataUrl,
        previewUrl: cropped.dataUrl,
        inlineBase64: cropped.base64,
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
  }
}

async function appendSessionCapturedItem(tabId, item) {
  if (!tabId || !item) return;
  const key = `captured_items_${tabId}`;
  try {
    const data = await chrome.storage.session.get(key);
    const prev = Array.isArray(data?.[key]) ? data[key] : [];
    const next = [item, ...prev.filter((it) => it?.id !== item.id)].slice(0, 6);
    await chrome.storage.session.set({ [key]: next });
  } catch {
    // Session storage quota exceeded for very large captures; sidepanel message still delivers live item
  }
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
    const targetTabId = tabId || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id || null;
    if (targetTabId) {
      await appendSessionCapturedItem(targetTabId, res.item);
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

chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  const menuId = String(info.menuItemId || "");
  if (menuId === "gs-area-capture") {
    await runAreaCaptureAndNotify(tab?.id || null);
    return;
  }
  if (!menuId.startsWith("gs-send-image-")) return;
  if (await isOwnWorkspaceTab(tab)) return;
  const kind = normalizeTargetKind(menuId.replace("gs-send-image-", ""));
  const srcUrl = info.srcUrl;
  if (!isHttpUrl(srcUrl)) return;

  const site = detectSite(tab?.url || info.pageUrl || "");
  const upgraded = upgradeImageUrl(srcUrl, site.id);
  await runImportBatch({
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
  });
});

chrome.commands?.onCommand?.addListener(async (command, tab) => {
  if (command === "area-capture") {
    await runAreaCaptureAndNotify(tab?.id || null);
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

chrome.tabs.onRemoved.addListener((tabId) => {
  workspaceTabs.delete(tabId);
  chrome.storage.session.remove([`capture_session_${tabId}`, `captured_items_${tabId}`]).catch(() => {});
});

// ---- Message Router ----

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  // 1. Messages from gleam-bridge (workspace page)
  if (message.type === MSG.PAGE_PING || message.type === MSG.PAGE_WORKSPACE_STATE) {
    const tabId = sender.tab?.id;
    const origin = normalizeOrigin(message.payload?.origin || sender.tab?.url || "");
    if (tabId && origin) {
      const prev = workspaceTabs.get(tabId);
      const nextState = message.payload?.authenticated !== undefined ? message.payload : prev?.state || null;
      const prevDigest = JSON.stringify(prev?.state || null);
      const nextDigest = JSON.stringify(nextState);
      const stateChanged = !prev || prevDigest !== nextDigest;

      workspaceTabs.set(tabId, {
        tabId,
        origin,
        url: message.payload?.url || sender.tab?.url || origin,
        title: sender.tab?.title || "",
        bridgeReady: true,
        state: nextState,
        updatedAt: Date.now(),
      });
      getSettings().then(async (settings) => {
        const patch = {};
        if (!settings.defaultWorkspaceUrl) patch.defaultWorkspaceUrl = origin;
        if (!isBuiltinWorkspaceOrigin(origin) && !settings.workspaceOrigins.includes(origin)) {
          patch.workspaceOrigins = [...settings.workspaceOrigins, origin];
        }
        if (Object.keys(patch).length) await saveSettings(patch);

        // Auto-resume pending transfer matching this origin if authenticated
        if (message.payload?.authenticated) {
          const pending = await listPendingTransfers();
          const matched = pending.find(
            (item) => (!item.workspaceOrigin || item.workspaceOrigin === origin) && !resumingTransferIds.has(item.transferId),
          );
          if (matched) {
            tryResumePendingTransfer(matched.transferId, tabId).catch(() => {});
          }
        }
        if (stateChanged) {
          chrome.runtime.sendMessage({ type: MSG.BG_WORKSPACE_UPDATED }).catch(() => {});
        }
      }).catch(() => {});
    }
    sendResponse({ ok: true, protocolVersion: EXTENSION_PROTOCOL_VERSION });
    return false;
  }

  // Flow B: Workspace asks extension to open a product URL in a browser tab with Side Panel
  if (message.type === MSG.PAGE_OPEN_URL) {
    const url = String(message.payload?.url || "").trim();
    const targetKind = normalizeTargetKind(message.payload?.targetKind);
    const slot = normalizeTargetSlot(message.payload?.slot);
    const sourceTabId = sender.tab?.id || null;
    if (!isHttpUrl(url)) {
      sendResponse({ ok: false, error: "链接地址无效" });
      return false;
    }
    (async () => {
      const created = await chrome.tabs.create({ url, active: true });
      if (created?.id) {
        await setCaptureSession(created.id, {
          sourceTabId,
          sourceOrigin: normalizeOrigin(sender.tab?.url || message.payload?.origin || ""),
          targetKind,
          slot,
          openedAt: Date.now(),
        });
        if (chrome.sidePanel?.open && created.windowId) {
          await chrome.sidePanel.open({ windowId: created.windowId }).catch(() => {});
        }
      }
      sendResponse({ ok: true, tabId: created?.id || null });
    })().catch((error) => sendResponse({ ok: false, error: error?.message || "无法打开网页" }));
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
          ? { id: activeTab.id, url: activeTab.url || "", title: activeTab.title || "" }
          : null,
        session,
        capturedItems,
      });
    })().catch((error) => sendResponse({ ok: false, error: error?.message || "读取状态失败" }));
    return true;
  }

  if (message.type === MSG.BG_SCAN_ACTIVE_TAB) {
    scanActiveTab(message.payload?.tabId || null)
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
      const result = await chrome.tabs.sendMessage(tab.id, { type: extMsg });
      return { ok: true, tabId: tab.id, ...result };
    })()
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "滚动操作失败" }));
    return true;
  }

  if (message.type === MSG.BG_PREVIEW_IMAGE) {
    (async () => {
      const { url, fallbackUrl, sourceUrl } = message.payload || {};
      const ruleId = nextDnrRuleId();
      await setTemporaryRefererRule(ruleId, sourceUrl || "", [url, fallbackUrl].filter(Boolean));
      try {
        const downloaded = await fetchImageBinary(url, fallbackUrl, { preferHighRes: false });
        const mime = downloaded.contentType && downloaded.contentType.startsWith("image/")
          ? downloaded.contentType
          : "image/jpeg";
        const dataUrl = `data:${mime};base64,${arrayBufferToBase64(downloaded.buffer)}`;
        return { ok: true, dataUrl };
      } finally {
        await clearTemporaryRefererRule(ruleId);
      }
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
    startAreaCapture(message.payload?.tabId || null)
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "区域截屏失败" }));
    return true;
  }

  if (message.type === MSG.BG_CANCEL_IMPORT) {
    const id = message.payload?.importId;
    if (id && activeImportCancels.has(id)) {
      activeImportCancels.get(id).abort();
    } else {
      for (const controller of activeImportCancels.values()) controller.abort();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === MSG.BG_BIND_WORKSPACE_ORIGIN) {
    (async () => {
      const origin = normalizeOrigin(message.payload?.url || message.payload?.origin || "");
      const tabId = message.payload?.tabId || null;
      if (!origin) return { ok: false, error: "请输入有效的 http(s) 工作台地址。" };

      const settings = await getSettings();
      const nextOrigins = isBuiltinWorkspaceOrigin(origin)
        ? settings.workspaceOrigins
        : Array.from(new Set([...settings.workspaceOrigins, origin]));
      const nextSettings = await saveSettings({
        workspaceOrigins: nextOrigins,
        defaultWorkspaceUrl: origin,
      });

      // Immediately inject gleam-bridge into matching open tabs
      const matchingTabs = await chrome.tabs.query({ url: `${origin}/*` }).catch(() => []);
      const targets = tabId ? [{ id: tabId }, ...matchingTabs.filter((t) => t.id !== tabId)] : matchingTabs;
      for (const t of targets) {
        if (!t?.id) continue;
        await chrome.scripting.executeScript({
          target: { tabId: t.id },
          files: ["content/gleam-bridge.js"],
        }).catch(() => {});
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
      const settings = await getSettings();
      const nextOrigins = settings.workspaceOrigins.filter((item) => item !== origin);
      const nextDefault = settings.defaultWorkspaceUrl === origin
        ? (nextOrigins[0] || "")
        : settings.defaultWorkspaceUrl;
      const nextSettings = await saveSettings({
        workspaceOrigins: nextOrigins,
        defaultWorkspaceUrl: nextDefault,
      });
      return { ok: true, settings: nextSettings };
    })()
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "移除失败" }));
    return true;
  }

  if (message.type === MSG.BG_SET_DEFAULT_WORKSPACE_URL) {
    (async () => {
      const url = String(message.payload?.url || "").trim();
      const origin = normalizeOrigin(url);
      if (url && !origin) return { ok: false, error: "请输入有效的 http(s) 地址。" };
      const settings = await getSettings();
      const nextOrigins = origin
        ? Array.from(new Set([...settings.workspaceOrigins, origin]))
        : settings.workspaceOrigins;
      const nextSettings = await saveSettings({
        defaultWorkspaceUrl: url,
        workspaceOrigins: nextOrigins,
      });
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
    tryResumePendingTransfer(message.payload?.transferId, message.payload?.tabId || null)
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "续传失败" }));
    return true;
  }

  if (message.type === MSG.BG_DISCARD_PENDING_TRANSFER) {
    deletePendingTransfer(message.payload?.transferId)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "删除失败" }));
    return true;
  }

  return false;
});
