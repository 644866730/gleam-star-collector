import { MSG } from "../shared/protocol.js";

(function bootstrapAreaCapture() {
  if (window.__GS_COLLECTOR_AREA_CAPTURE_INITIALIZED__) return;
  window.__GS_COLLECTOR_AREA_CAPTURE_INITIALIZED__ = true;

  let activeCleanup = null;

  function launchOverlay(screenshotDataUrl) {
    if (activeCleanup) activeCleanup();

    return new Promise((resolve) => {
      const host = document.createElement("div");
      host.id = "gs-area-capture-host";
      host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:auto;";
      const shadow = host.attachShadow({ mode: "open" });

      const style = document.createElement("style");
      style.textContent = `
        * { box-sizing: border-box; user-select: none; -webkit-user-select: none; }
        .gs-cap-root {
          position: fixed;
          inset: 0;
          cursor: crosshair;
          overflow: hidden;
          background: #0f172a;
        }
        .gs-cap-bg {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          object-fit: cover;
          pointer-events: none;
          display: block;
        }
        .gs-cap-dim {
          position: absolute;
          inset: 0;
          background: rgba(15, 23, 42, 0.42);
          pointer-events: none;
        }
        .gs-cap-box {
          position: absolute;
          border: 2px solid #2563eb;
          box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.48), 0 0 0 1px rgba(255, 255, 255, 0.8) inset;
          display: none;
          pointer-events: none;
        }
        .gs-cap-size {
          position: absolute;
          left: 0;
          top: -26px;
          padding: 2px 7px;
          border-radius: 5px;
          background: #1d4ed8;
          color: #ffffff;
          font: 600 11px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
          white-space: nowrap;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.3);
        }
        .gs-cap-hud {
          position: fixed;
          top: 16px;
          left: 50%;
          transform: translateX(-50%);
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 7px 14px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.88);
          color: #f8fafc;
          font: 500 12.5px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
          box-shadow: 0 8px 24px rgba(15, 23, 42, 0.35);
          backdrop-filter: blur(8px);
          z-index: 2;
        }
        .gs-cap-cancel {
          border: 1px solid rgba(255, 255, 255, 0.25);
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.12);
          color: #ffffff;
          font: 500 11.5px/1.2 inherit;
          padding: 3px 9px;
          cursor: pointer;
        }
        .gs-cap-cancel:hover { background: rgba(255, 255, 255, 0.22); }
      `;

      const root = document.createElement("div");
      root.className = "gs-cap-root";

      const bg = document.createElement("img");
      bg.className = "gs-cap-bg";
      bg.src = screenshotDataUrl;
      bg.alt = "";

      const dim = document.createElement("div");
      dim.className = "gs-cap-dim";

      const box = document.createElement("div");
      box.className = "gs-cap-box";
      const sizeBadge = document.createElement("span");
      sizeBadge.className = "gs-cap-size";
      box.appendChild(sizeBadge);

      const hud = document.createElement("div");
      hud.className = "gs-cap-hud";
      const hudText = document.createElement("span");
      hudText.textContent = "拖动鼠标框选要采集的区域（松手即截取 · Esc 或右键取消）";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "gs-cap-cancel";
      cancelBtn.textContent = "取消";
      hud.append(hudText, cancelBtn);

      root.append(bg, dim, box, hud);
      shadow.append(style, root);
      (document.body || document.documentElement).appendChild(host);

      let dragging = false;
      let startX = 0;
      let startY = 0;
      let curX = 0;
      let curY = 0;
      let settled = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const onKeyDown = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish({ ok: false, cancelled: true });
        }
      };

      const onContextMenu = (event) => {
        event.preventDefault();
        finish({ ok: false, cancelled: true });
      };

      const updateBox = () => {
        const left = Math.min(startX, curX);
        const top = Math.min(startY, curY);
        const width = Math.abs(curX - startX);
        const height = Math.abs(curY - startY);
        box.style.display = "block";
        box.style.left = `${left}px`;
        box.style.top = `${top}px`;
        box.style.width = `${width}px`;
        box.style.height = `${height}px`;
        dim.style.display = "none";
        const dpr = window.devicePixelRatio || 1;
        sizeBadge.textContent = `${Math.round(width * dpr)} × ${Math.round(height * dpr)} px`;
        sizeBadge.style.top = top < 30 ? "6px" : "-26px";
        sizeBadge.style.left = top < 30 ? "6px" : "0";
      };

      const onMouseDown = (event) => {
        if (event.button !== 0) return;
        if (hud.contains(event.target)) return;
        event.preventDefault();
        dragging = true;
        startX = event.clientX;
        startY = event.clientY;
        curX = startX;
        curY = startY;
        updateBox();
      };

      const onMouseMove = (event) => {
        if (!dragging) return;
        curX = Math.max(0, Math.min(window.innerWidth, event.clientX));
        curY = Math.max(0, Math.min(window.innerHeight, event.clientY));
        updateBox();
      };

      const onMouseUp = (event) => {
        if (!dragging) return;
        dragging = false;
        curX = Math.max(0, Math.min(window.innerWidth, event.clientX));
        curY = Math.max(0, Math.min(window.innerHeight, event.clientY));
        const x = Math.min(startX, curX);
        const y = Math.min(startY, curY);
        const width = Math.abs(curX - startX);
        const height = Math.abs(curY - startY);
        if (width < 20 || height < 20) {
          box.style.display = "none";
          dim.style.display = "block";
          hudText.textContent = "选区太小（需 ≥ 20px），请重新拖动框选，或按 Esc 取消";
          return;
        }
        finish({
          ok: true,
          rect: {
            x,
            y,
            width,
            height,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            dpr: window.devicePixelRatio || 1,
          },
        });
      };

      cancelBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        finish({ ok: false, cancelled: true });
      });
      root.addEventListener("mousedown", onMouseDown);
      window.addEventListener("mousemove", onMouseMove, true);
      window.addEventListener("mouseup", onMouseUp, true);
      window.addEventListener("keydown", onKeyDown, true);
      root.addEventListener("contextmenu", onContextMenu);

      function cleanup() {
        window.removeEventListener("mousemove", onMouseMove, true);
        window.removeEventListener("mouseup", onMouseUp, true);
        window.removeEventListener("keydown", onKeyDown, true);
        host.remove();
        if (activeCleanup === cleanup) activeCleanup = null;
      }

      activeCleanup = () => finish({ ok: false, cancelled: true });
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== MSG.EXT_START_AREA_CAPTURE) return false;
    const dataUrl = String(message.payload?.screenshotDataUrl || "");
    if (!dataUrl.startsWith("data:image/")) {
      sendResponse({ ok: false, error: "未能捕获当前页面画面。" });
      return false;
    }
    launchOverlay(dataUrl)
      .then((res) => sendResponse(res))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "截屏框选失败" }));
    return true;
  });
})();
