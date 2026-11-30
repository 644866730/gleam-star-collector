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
  let workspaceStateResolver = null;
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
    if (!contextAlive || !isGleamWorkspacePage()) return;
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

  function onWindowMessage(event) {
    if (!contextAlive) return;
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== EXTENSION_CHANNEL || data.direction !== "page-to-extension") return;

    if (data.type === MSG.PAGE_PING) {
      announceReady();
      safeSendRuntimeMessage({
        type: MSG.PAGE_PING,
        payload: {
          origin: window.location.origin,
          url: window.location.href,
          ...(data.payload || {}),
        },
      });
      return;
    }

    if (data.type === MSG.PAGE_WORKSPACE_STATE) {
      if (workspaceStateResolver) {
        // Response to an explicit background probe: resolve locally WITHOUT
        // re-broadcasting a duplicate runtime message (prevents infinite refresh loops).
        const resolve = workspaceStateResolver;
        workspaceStateResolver = null;
        resolve(data.payload || null);
        return;
      }
      safeSendRuntimeMessage({
        type: MSG.PAGE_WORKSPACE_STATE,
        payload: {
          origin: window.location.origin,
          url: window.location.href,
          ...(data.payload || {}),
        },
      });
      return;
    }

    if (data.type === MSG.PAGE_OPEN_URL) {
      safeSendRuntimeMessage({
        type: MSG.PAGE_OPEN_URL,
        payload: {
          origin: window.location.origin,
          ...(data.payload || {}),
        },
      });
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
      const timer = setTimeout(() => {
        if (workspaceStateResolver === finish) workspaceStateResolver = null;
        resolve(null);
      }, effectiveTimeout);
      const finish = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
      workspaceStateResolver = finish;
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

    if (message.type === MSG.PAGE_GET_WORKSPACE_STATE) {
      requestWorkspaceStateFromPage().then((state) => {
        const bridgeReady = hasWorkspaceBridgeMarker() || Boolean(state);
        sendResponse({ isWorkspace: isGleamWorkspacePage(), bridgeReady, state });
      });
      return true;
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

    if (message.type === MSG.PAGE_TRANSFER_COMMIT) {
      if (!isGleamWorkspacePage()) {
        sendResponse({ ok: false, error: "当前标签页不是工作台页面。" });
        return false;
      }
      const transferId = message.payload?.transferId;
      const ackPromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingAckResolvers.delete(transferId);
          resolve({ ok: false, error: "等待工作台确认超时，请确认工作台已登录。" });
        }, 12000);
        pendingAckResolvers.set(transferId, (ack) => {
          clearTimeout(timer);
          resolve(ack);
        });
      });
      postToPage(MSG.PAGE_TRANSFER_COMMIT, message.payload || {});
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
    document.addEventListener("DOMContentLoaded", announceReady, { once: true });
  } else {
    announceReady();
  }
  setTimeout(announceReady, 600);
})();
