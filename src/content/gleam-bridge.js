import { version as packagedVersion } from "../../manifest.json";
import {
  EXTENSION_CHANNEL,
  EXTENSION_PROTOCOL_VERSION,
  MSG,
  WORKSPACE_MARKER_ATTR,
  isAdminConsoleHost,
} from "../shared/protocol.js";

(function bootstrapGleamBridge() {
  if (window.__GS_COLLECTOR_BRIDGE_INITIALIZED__) return;
  window.__GS_COLLECTOR_BRIDGE_INITIALIZED__ = true;

  let extensionVersion;
  try {
    extensionVersion = chrome.runtime.getManifest()?.version || packagedVersion;
  } catch {
    return;
  }

  const pendingAckResolvers = new Map();
  const stateWaiters = new Set();
  let enabled = false;
  let currentAccount = "";
  let pageProtocol = 0;
  let contextAlive = true;

  function safeSendRuntimeMessage(message) {
    if (!contextAlive) return;
    try {
      if (!chrome?.runtime?.id) {
        contextAlive = false;
        return;
      }
      const promise = chrome.runtime.sendMessage(message);
      if (promise && typeof promise.catch === "function") {
        promise.catch(() => {});
      }
    } catch {
      // Extension was reloaded/updated; silence invalidated context errors cleanly
      contextAlive = false;
    }
  }

  function hasWorkspaceBridgeMarker() {
    return document.documentElement?.getAttribute(WORKSPACE_MARKER_ATTR) === "1";
  }

  function isGleamWorkspacePage() {
    if (isAdminConsoleHost(window.location.origin)) return false;
    if (hasWorkspaceBridgeMarker()) return true;
    if (document.querySelector("meta[name='csrf-token']") && document.getElementById("app")) return true;
    return false;
  }

  function postToPage(type, payload = {}, transferables = []) {
    window.postMessage(
      {
        channel: EXTENSION_CHANNEL,
        direction: "extension-to-page",
        protocolVersion: EXTENSION_PROTOCOL_VERSION,
        type,
        payload,
      },
      window.location.origin,
      transferables,
    );
  }

  function announceReady() {
    if (!contextAlive || !enabled || !isGleamWorkspacePage()) return;
    postToPage(MSG.PAGE_READY, {
      version: extensionVersion,
      protocolVersion: EXTENSION_PROTOCOL_VERSION,
      capabilities: {
        sidePanel: true,
        openUrl: true,
        multiCommerceTargets: true,
      },
    });
  }

  async function checkBinding() {
    try {
      const result = await chrome.runtime.sendMessage({ type: MSG.PAGE_PING, protocolVersion: EXTENSION_PROTOCOL_VERSION });
      enabled = Boolean(result?.ok);
      if (enabled) announceReady();
    } catch { enabled = false; }
  }

  function onWindowMessage(event) {
    if (!contextAlive) return;
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== EXTENSION_CHANNEL || data.direction !== "page-to-extension") return;

    pageProtocol = data.protocolVersion;
    if (pageProtocol !== EXTENSION_PROTOCOL_VERSION) return;
    if (data.type === MSG.PAGE_PING) {
      void checkBinding();
      return;
    }

    if (data.type === MSG.PAGE_WORKSPACE_STATE) {
      currentAccount = data.payload?.authenticated ? String(data.payload.userId || data.payload.username || "") : "";
      if (stateWaiters.size) {
        for (const resolve of [...stateWaiters]) resolve(data.payload || null);
      } else if (enabled) {
        safeSendRuntimeMessage({ type: MSG.PAGE_WORKSPACE_STATE, protocolVersion: pageProtocol, payload: data.payload });
      }
      return;
    }

    if (data.type === MSG.PAGE_OPEN_URL) {
      const requestId = data.payload?.requestId;
      chrome.runtime.sendMessage({ type: MSG.PAGE_OPEN_URL, protocolVersion: pageProtocol, payload: data.payload })
        .then(result => postToPage(MSG.PAGE_OPEN_RESULT, { ...result, requestId }))
        .catch(() => postToPage(MSG.PAGE_OPEN_RESULT, { ok: false, error: "无法连接采图助手。", requestId }));
      return;
    }

    if (data.type === MSG.PAGE_IMPORT_ACK) {
      const transferId = data.payload?.transferId;
      if (transferId && pendingAckResolvers.has(transferId)) {
        const resolve = pendingAckResolvers.get(transferId);
        pendingAckResolvers.delete(transferId);
        resolve(data.payload);
      }
    }
  }

  window.addEventListener("message", onWindowMessage);

  function requestWorkspaceStateFromPage(timeoutMs) {
    if (!isGleamWorkspacePage()) return Promise.resolve(null);
    const effectiveTimeout = timeoutMs ?? (hasWorkspaceBridgeMarker() ? 1500 : 300);
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(null), effectiveTimeout);
      const finish = value => {
        clearTimeout(timer);
        stateWaiters.delete(finish);
        resolve(value);
      };
      stateWaiters.add(finish);
      postToPage(MSG.PAGE_GET_WORKSPACE_STATE, {});
    });
  }

  function base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;

    if (message.type === "GS_CHECK_BINDING") {
      void checkBinding();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "GS_DISABLE_BRIDGE") {
      enabled = false;
      currentAccount = "";
      postToPage(MSG.PAGE_READY, { disabled: true });
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === MSG.PAGE_GET_WORKSPACE_STATE) {
      requestWorkspaceStateFromPage().then((state) => {
        const bridgeReady = hasWorkspaceBridgeMarker() || Boolean(state);
        sendResponse({ isWorkspace: isGleamWorkspacePage(), bridgeReady, state, protocolVersion: pageProtocol });
      });
      return true;
    }

    if (message.type.startsWith("GS_COLLECTOR_TRANSFER_") &&
        (message.protocolVersion !== EXTENSION_PROTOCOL_VERSION || pageProtocol !== EXTENSION_PROTOCOL_VERSION ||
         message.workspaceOrigin !== location.origin || !enabled ||
         (message.type !== MSG.PAGE_TRANSFER_ABORT && (!currentAccount || message.payload?.account !== currentAccount)))) {
      sendResponse({ ok: false, status: "destination_changed", error: "工作台、账号或协议已变更，请核对后继续导入。" });
      return false;
    }
    if (message.type === MSG.PAGE_TRANSFER_START) {
      if (!isGleamWorkspacePage()) {
        sendResponse({ ok: false, error: "当前标签页不是工作台页面。" });
        return false;
      }
      postToPage(MSG.PAGE_TRANSFER_START, message.payload || {});
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === MSG.PAGE_TRANSFER_FILE) {
      if (!isGleamWorkspacePage()) {
        sendResponse({ ok: false, error: "当前标签页不是工作台页面。" });
        return false;
      }
      try {
        const { base64, ...meta } = message.payload || {};
        const buffer = base64ToArrayBuffer(base64 || "");
        postToPage(MSG.PAGE_TRANSFER_FILE, { ...meta, buffer }, [buffer]);
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || "文件解码失败" });
      }
      return false;
    }

    if (message.type === MSG.PAGE_TRANSFER_COMMIT || message.type === MSG.PAGE_TRANSFER_STATUS) {
      if (!isGleamWorkspacePage()) {
        sendResponse({ ok: false, error: "当前标签页不是工作台页面。" });
        return false;
      }
      const transferId = message.payload?.transferId;
      const ackPromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingAckResolvers.delete(transferId);
          resolve({ ok: false, status: "processing" });
        }, 12000);
        pendingAckResolvers.set(transferId, (ack) => {
          clearTimeout(timer);
          resolve(ack);
        });
      });
      postToPage(message.type, message.payload || {});
      ackPromise.then((ack) => sendResponse(ack));
      return true;
    }

    if (message.type === MSG.PAGE_TRANSFER_ABORT) {
      postToPage(MSG.PAGE_TRANSFER_ABORT, message.payload || {});
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkBinding, { once: true });
  } else if (isGleamWorkspacePage()) {
    void checkBinding();
  }
})();
