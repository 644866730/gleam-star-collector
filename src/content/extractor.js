import { MSG, WORKSPACE_MARKER_ATTR } from "../shared/protocol.js";
import {
  SITE_GROUP_SELECTORS,
  categorizeCandidates,
  cleanProductTitle,
  dedupeKeyForUrl,
  detectLoginGate,
  detectSite,
  isLikelyNoiseImage,
  pickLargestSrcsetUrl,
  resolveAbsoluteUrl,
  upgradeImageUrl,
} from "../shared/site-rules.js";

function stableImageId(url) {
  const key = dedupeKeyForUrl(url);
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `img_${(hash >>> 0).toString(36)}`;
}

(function bootstrapExtractor() {
  if (window.__GS_COLLECTOR_EXTRACTOR_INITIALIZED__) return;
  window.__GS_COLLECTOR_EXTRACTOR_INITIALIZED__ = true;

  let scrollTimer = null;
  let scrollObserver = null;
  let scrollActive = false;
  let lastPushedCount = 0;

  function matchesAnySelector(element, selectors) {
    if (!element || !Array.isArray(selectors) || !selectors.length) return false;
    for (const selector of selectors) {
      try {
        if (element.closest(selector)) return true;
      } catch {
        // Ignore invalid selector in host page
      }
    }
    return false;
  }

  function isSwiperDuplicate(element) {
    try {
      return Boolean(element?.closest?.(".swiper-slide-duplicate, [data-swiper-slide-index].swiper-slide-duplicate"));
    } catch {
      return false;
    }
  }

  function inferGroup(element, siteId, rules, { hasActiveXhsNoteModal = false, defaultGroup = "other" } = {}) {
    if (!element) return defaultGroup;
    if (isSwiperDuplicate(element)) return null;
    if (siteId === "xiaohongshu" && hasActiveXhsNoteModal) {
      if (matchesAnySelector(element, [".note-detail-mask .media-container", ".note-container .media-container", ".note-slider"])) {
        return "main";
      }
      if (matchesAnySelector(element, [".feeds-container", ".explore-feed"])) {
        return null; // Skip background feed while viewing a specific note
      }
    }
    if (matchesAnySelector(element, rules.main)) return "main";
    if (matchesAnySelector(element, rules.sku)) return "sku";
    if (matchesAnySelector(element, rules.detail)) return "detail";
    if (matchesAnySelector(element, rules.exclude)) return null;
    return defaultGroup;
  }

  function extractRawUrlFromImg(img, baseUrl) {
    const attrOrder = [
      "data-old-hires",
      "data-zoom-image",
      "data-large-image",
      "data-origin",
      "data-original",
      "data-lazyload-src",
      "data-ks-lazyload",
      "data-lazyload",
      "data-lazy-src",
      "data-src",
      "data-img",
      "data-url",
    ];
    for (const attr of attrOrder) {
      const val = img.getAttribute(attr);
      const resolved = resolveAbsoluteUrl(val, baseUrl);
      if (resolved) return resolved;
    }

    // Amazon dynamic image map
    const dynamicMap = img.getAttribute("data-a-dynamic-image");
    if (dynamicMap) {
      try {
        const parsed = JSON.parse(dynamicMap);
        let best = "";
        let bestPixels = -1;
        for (const [candidate, dims] of Object.entries(parsed)) {
          const pixels = Array.isArray(dims) ? Number(dims[0] || 0) * Number(dims[1] || 0) : 0;
          if (pixels >= bestPixels) {
            bestPixels = pixels;
            best = resolveAbsoluteUrl(candidate, baseUrl);
          }
        }
        if (best) return best;
      } catch {
        // Ignore malformed JSON
      }
    }

    const srcset = img.getAttribute("data-srcset") || img.getAttribute("srcset");
    const fromSrcset = pickLargestSrcsetUrl(srcset, baseUrl);
    if (fromSrcset) return fromSrcset;

    return resolveAbsoluteUrl(img.currentSrc || img.getAttribute("src"), baseUrl);
  }

  function extractBackgroundUrl(element, baseUrl, view = window) {
    let styleValue = "";
    try {
      styleValue = view.getComputedStyle(element).backgroundImage || "";
    } catch {
      return "";
    }
    if (!styleValue || styleValue === "none" || !styleValue.includes("url(")) return "";
    const match = styleValue.match(/url\((['"]?)(.*?)\1\)/i);
    if (!match || !match[2]) return "";
    return resolveAbsoluteUrl(match[2], baseUrl);
  }

  function hasVisibleLoginModal() {
    const selectors = [
      ".login-modal",
      "[class*='login-dialog']",
      "[class*='loginModal']",
      "[class*='LoginModal']",
      ".baxia-dialog",
      "#baxia-dialog-content",
      ".J_MIDDLEWARE_FRAME_WIDGET",
      "iframe[src*='login.taobao']",
      "iframe[src*='passport.jd']",
      "iframe[src*='passport.meituan']",
      "iframe[src*='verifycenter']",
      "iframe[src*='captcha']",
      "iframe[src*='punish']",
      "[class*='captcha-verify']",
      "[class*='verify-bar']",
    ];
    for (const selector of selectors) {
      try {
        const el = document.querySelector(selector);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 120 && rect.height > 120) return true;
        }
      } catch {
        // Ignore selector error
      }
    }
    return false;
  }

  function collectFromDocument(doc, baseUrl, siteId, rules, options) {
    const { hasActiveXhsNoteModal, defaultGroup, candidates, orderRef } = options;
    const view = doc.defaultView || window;

    // 1. <img> elements
    const imgs = doc.querySelectorAll("img");
    for (const img of imgs) {
      const group = inferGroup(img, siteId, rules, { hasActiveXhsNoteModal, defaultGroup });
      if (!group) continue;

      const rawUrl = extractRawUrlFromImg(img, baseUrl);
      if (!rawUrl) continue;

      const rect = img.getBoundingClientRect();
      const width = Number(img.naturalWidth || Math.round(rect.width) || 0);
      const height = Number(img.naturalHeight || Math.round(rect.height) || 0);
      const alt = String(img.getAttribute("alt") || "").trim().slice(0, 120);
      const className = String(img.className || "").slice(0, 120);

      if (isLikelyNoiseImage({ url: rawUrl, alt, className, width, height })) continue;

      const upgraded = upgradeImageUrl(rawUrl, siteId);
      if (!upgraded.url) continue;

      candidates.push({
        id: stableImageId(upgraded.url),
        url: upgraded.url,
        fallbackUrl: upgraded.fallbackUrl,
        previewUrl: upgraded.fallbackUrl,
        upgraded: upgraded.upgraded,
        group,
        width,
        height,
        alt,
        order: orderRef.value++,
      });
    }

    // 2. <video poster="..."> cover images (common on Taobao/Tmall/1688/Xiaohongshu video posts)
    const videos = doc.querySelectorAll("video[poster]");
    for (const video of videos) {
      const group = inferGroup(video, siteId, rules, { hasActiveXhsNoteModal, defaultGroup: "main" });
      if (!group) continue;
      const posterUrl = resolveAbsoluteUrl(video.getAttribute("poster"), baseUrl);
      if (!posterUrl || isLikelyNoiseImage({ url: posterUrl })) continue;
      const rect = video.getBoundingClientRect();
      const upgraded = upgradeImageUrl(posterUrl, siteId);
      if (!upgraded.url) continue;
      candidates.push({
        id: stableImageId(upgraded.url),
        url: upgraded.url,
        fallbackUrl: upgraded.fallbackUrl,
        previewUrl: upgraded.fallbackUrl,
        upgraded: upgraded.upgraded,
        group,
        width: Math.round(video.videoWidth || rect.width || 0),
        height: Math.round(video.videoHeight || rect.height || 0),
        alt: "视频封面",
        order: orderRef.value++,
      });
    }

    // 3. Background-image blocks (essential for JD .ssd-module detail pages & modern hero cards)
    const bgSelector =
      siteId === "jd"
        ? ".ssd-module, [class*='ssd-module'], #J-detail-content [style*='background']"
        : siteId === "xiaohongshu"
          ? ".swiper-slide [style*='background'], .media-container [style*='background'], .note-slider [style*='background']"
          : "[style*='background-image'], [class*='gallery'] div, [class*='detail'] div";

    const bgElements = doc.querySelectorAll(bgSelector);
    let bgChecked = 0;
    for (const el of bgElements) {
      if (bgChecked >= 320) break;
      bgChecked += 1;
      const bgUrl = extractBackgroundUrl(el, baseUrl, view);
      if (!bgUrl) continue;

      const group = inferGroup(el, siteId, rules, { hasActiveXhsNoteModal, defaultGroup });
      if (!group) continue;

      const rect = el.getBoundingClientRect();
      const width = Math.round(rect.width || 0);
      const height = Math.round(rect.height || 0);
      const className = String(el.className || "").slice(0, 120);
      if (isLikelyNoiseImage({ url: bgUrl, className, width, height })) continue;

      const upgraded = upgradeImageUrl(bgUrl, siteId);
      if (!upgraded.url) continue;

      candidates.push({
        id: stableImageId(upgraded.url),
        url: upgraded.url,
        fallbackUrl: upgraded.fallbackUrl,
        previewUrl: upgraded.fallbackUrl,
        upgraded: upgraded.upgraded,
        group,
        width,
        height,
        alt: "",
        order: orderRef.value++,
      });
    }
  }

  function extractProductMeta(siteId) {
    const titleSelectors = {
      taobao: ["h1[class*='mainTitle']", "[class*='ItemTitle--mainTitle']", ".tb-main-title", "h1"],
      "1688": [".title-text", ".title-first-column", ".d-title", "h1"],
      jd: [".sku-name", ".itemInfo-wrap h1", "h1"],
      pinduoduo: ["[class*='goods-name']", "[class*='GoodsName']", "h1"],
      douyin: ["[class*='product-title']", "[class*='goods-title']", "[class*='title-text']", "h1"],
      meituan: [".deal-title", "[class*='dish-name']", "[class*='shop-name']", "[class*='title']", "h1"],
      xiaohongshu: ["#detail-title", ".note-content .title", "h1"],
      kuaishou: ["[class*='goods-title']", "[class*='item-title']", "h1"],
      dewu: ["[class*='product-title']", "[class*='goods-title']", "h1"],
      vip: [".pib-title-detail", ".pib-title", "h1"],
      suning: ["#itemDisplayName", ".proinfo-title h1", "h1"],
      xianyu: ["[class*='item-title']", "[class*='desc']", "h1"],
      weidian: ["[class*='item-title']", "[class*='goods-title']", "h1"],
      youzan: [".goods-title", ".title-wrap", "h1"],
      eleme: ["[class*='food-name']", "[class*='shop-name']", "h1"],
      amazon: ["#productTitle", "h1"],
      generic: ["h1"],
    };
    let title = "";
    for (const selector of titleSelectors[siteId] || titleSelectors.generic) {
      const el = document.querySelector(selector);
      const txt = String(el?.textContent || "").replace(/\s+/g, " ").trim();
      if (txt.length >= 2) {
        title = cleanProductTitle(txt, siteId);
        break;
      }
    }
    if (!title) title = cleanProductTitle(document.title || "", siteId);

    const highlights = [];
    const noteSelectors = {
      taobao: ["[class*='subTitle']", "[class*='Attrs--attr']", ".attributes-list li"],
      "1688": [".offer-attr-item", ".obj-content .de-feature"],
      jd: ["#p-ad", ".parameter2 li"],
      pinduoduo: ["[class*='goods-desc']", "[class*='selling-point']", "meta[name='description']"],
      douyin: ["[class*='sell-point']", "[class*='product-desc']", "[class*='sub-title']", "meta[name='description']"],
      meituan: ["[class*='dish-desc']", "[class*='deal-desc']", ".sub-title", "meta[name='description']"],
      xiaohongshu: ["#detail-desc", ".note-content .desc"],
      kuaishou: ["[class*='sell-point']", "[class*='desc']", "meta[name='description']"],
      dewu: ["[class*='desc']", "[class*='param']", "meta[name='description']"],
      vip: [".pib-title-class", ".dc-table td", "meta[name='description']"],
      suning: ["#promotionDesc", ".proinfo-title h2", "meta[name='description']"],
      xianyu: ["[class*='item-desc']", "meta[name='description']"],
      weidian: ["[class*='item-desc']", "meta[name='description']"],
      youzan: [".goods-subtitle", ".goods-desc", "meta[name='description']"],
      eleme: ["[class*='food-desc']", "meta[name='description']"],
      amazon: ["#feature-bullets li span.a-list-item"],
      generic: ["meta[name='description']"],
    };
    for (const selector of noteSelectors[siteId] || noteSelectors.generic) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        const raw = node.tagName === "META" ? node.getAttribute("content") : node.textContent;
        const clean = String(raw || "").replace(/\s+/g, " ").trim();
        if (clean.length >= 4 && !highlights.includes(clean)) {
          highlights.push(clean.slice(0, 140));
          if (highlights.length >= 6) break;
        }
      }
      if (highlights.length >= 6) break;
    }

    return {
      productName: title.slice(0, 110),
      productNotes: highlights.join("\n").slice(0, 800),
    };
  }

  function scanPageImages() {
    const pageUrl = window.location.href;
    if (document.documentElement?.getAttribute(WORKSPACE_MARKER_ATTR) === "1") {
      return {
        isOwnWorkspace: true,
        url: pageUrl,
        title: String(document.title || "").trim().slice(0, 160),
        site: { id: "workspace", name: "工作台", badgeColor: "#2563eb" },
        loginGate: { blocked: false, reason: "" },
        scrolling: false,
        images: [],
        scannedAt: Date.now(),
      };
    }
    const site = detectSite(pageUrl);
    const rules = SITE_GROUP_SELECTORS[site.id] || SITE_GROUP_SELECTORS.generic;
    const productMeta = extractProductMeta(site.id);
    const loginGate = detectLoginGate({
      url: pageUrl,
      title: document.title,
      bodyText: document.body?.innerText || "",
      hasLoginModal: hasVisibleLoginModal(),
    });

    if (loginGate.blocked) {
      return { url: pageUrl, title: document.title, site, loginGate, images: [], scrolling: false, scannedAt: Date.now() };
    }
    const hasActiveXhsNoteModal =
      site.id === "xiaohongshu" &&
      Boolean(document.querySelector(".note-detail-mask .media-container, .note-container .media-container"));

    const candidates = [];
    const orderRef = { value: 0 };

    collectFromDocument(document, pageUrl, site.id, rules, {
      hasActiveXhsNoteModal,
      defaultGroup: "other",
      candidates,
      orderRef,
    });

    // Same-origin detail iframes (used by some legacy Taobao/1688 detail descriptions)
    const iframes = document.querySelectorAll("iframe");
    for (const iframe of iframes) {
      try {
        const frameDoc = iframe.contentDocument;
        if (!frameDoc || !frameDoc.body) continue;
        const frameUrl = frameDoc.location?.href || pageUrl;
        const frameGroup = matchesAnySelector(iframe, rules.detail) ? "detail" : "other";
        collectFromDocument(frameDoc, frameUrl, site.id, rules, {
          hasActiveXhsNoteModal: false,
          defaultGroup: frameGroup,
          candidates,
          orderRef,
        });
      } catch {
        // Cross-origin iframe; ignore safely
      }
    }

    // OpenGraph / meta fallback if page has very few images
    if (candidates.length < 3) {
      const metas = document.querySelectorAll(
        "meta[property='og:image'], meta[property='og:image:secure_url'], meta[name='twitter:image']",
      );
      for (const meta of metas) {
        const rawUrl = resolveAbsoluteUrl(meta.getAttribute("content"), pageUrl);
        if (!rawUrl || isLikelyNoiseImage({ url: rawUrl })) continue;
        const upgraded = upgradeImageUrl(rawUrl, site.id);
        candidates.push({
          id: stableImageId(upgraded.url),
          url: upgraded.url,
          fallbackUrl: upgraded.fallbackUrl,
          previewUrl: upgraded.fallbackUrl,
          upgraded: upgraded.upgraded,
          group: "main",
          width: 0,
          height: 0,
          alt: document.title || "",
          order: orderRef.value++,
        });
      }
    }

    const images = categorizeCandidates(candidates).slice(0, 220);
    return {
      url: pageUrl,
      title: String(document.title || "").trim().slice(0, 160),
      productMeta,
      site,
      loginGate,
      scrolling: scrollActive,
      images,
      scannedAt: Date.now(),
    };
  }

  let pushThrottleTimer = null;
  let scanId = "";

  function pushIncrementalScan(force = false) {
    if (!force && pushThrottleTimer) return;
    const emitNow = () => {
      pushThrottleTimer = null;
      const result = { ...scanPageImages(), scanId };
      if (result.images.length !== lastPushedCount || !scrollActive || force) {
        lastPushedCount = result.images.length;
        try {
          if (!chrome?.runtime?.id) {
            stopAutoScroll(false);
            return;
          }
          chrome.runtime.sendMessage({
            type: MSG.BG_SCAN_INCREMENTAL,
            payload: result,
          }).catch(() => stopAutoScroll(false));
        } catch {
          stopAutoScroll(false);
        }
      }
    };
    if (force) {
      if (pushThrottleTimer) {
        clearTimeout(pushThrottleTimer);
        pushThrottleTimer = null;
      }
      emitNow();
    } else {
      pushThrottleTimer = setTimeout(emitNow, 450);
    }
  }

  function stopAutoScroll(broadcast = true) {
    clearTimeout(pushThrottleTimer);
    pushThrottleTimer = null;
    if (!scrollActive) return;
    scrollActive = false;
    if (scrollTimer) {
      clearInterval(scrollTimer);
      scrollTimer = null;
    }
    if (scrollObserver) {
      scrollObserver.disconnect();
      scrollObserver = null;
    }
    if (broadcast) pushIncrementalScan(true);
  }

  function startAutoScroll() {
    if (scrollActive) return scanPageImages();
    scrollActive = true;
    lastPushedCount = 0;

    let idleRounds = 0;
    let lastScrollY = window.scrollY;
    let steps = 0;
    const maxSteps = 32;

    if (typeof MutationObserver !== "undefined" && document.body) {
      scrollObserver = new MutationObserver(() => {
        if (!scrollActive) return;
        pushIncrementalScan();
      });
      scrollObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src", "data-src", "style"],
      });
    }

    scrollTimer = setInterval(() => {
      if (!scrollActive) return;
      steps += 1;
      const stepPx = Math.max(480, Math.round(window.innerHeight * 0.85));
      window.scrollBy({ top: stepPx, behavior: "smooth" });
      pushIncrementalScan();

      const currentY = window.scrollY;
      const reachedBottom =
        currentY + window.innerHeight >= Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0) - 40;
      if (Math.abs(currentY - lastScrollY) < 10) idleRounds += 1;
      else idleRounds = 0;
      lastScrollY = currentY;

      if (reachedBottom || idleRounds >= 3 || steps >= maxSteps) {
        stopAutoScroll();
      }
    }, 520);

    return scanPageImages();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;
    if (message.type === MSG.EXT_SCAN_PAGE || message.type === MSG.EXT_START_SCROLL) scanId = message.payload?.scanId || "";
    if (message.type === MSG.EXT_SCAN_PAGE) {
      sendResponse(scanPageImages());
      return false;
    }
    if (message.type === MSG.EXT_START_SCROLL) {
      sendResponse(startAutoScroll());
      return false;
    }
    if (message.type === MSG.EXT_STOP_SCROLL) {
      stopAutoScroll();
      sendResponse(scanPageImages());
      return false;
    }
    return false;
  });
})();
