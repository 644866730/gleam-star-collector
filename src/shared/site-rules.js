/**
 * Site detection, login-gate detection, high-res image URL upgrading,
 * product copy extraction helpers, and section categorization for
 * major Chinese e-commerce / local-life platforms (Taobao/Tmall, 1688, JD,
 * Xiaohongshu, Pinduoduo, Douyin Mall, Meituan/Dianping, Kuaishou, Dewu,
 * Vipshop, Suning, Xianyu, Weidian, Youzan, Ele.me), Amazon, Pinterest, and generic sites.
 *
 * Pure JS module (no browser API dependency) so it can be unit-tested in Node
 * and bundled cleanly into both the extractor and background scripts.
 */

export const SITE_META = Object.freeze({
  taobao: Object.freeze({ id: "taobao", name: "淘宝 / 天猫", badgeColor: "#ff5000" }),
  "1688": Object.freeze({ id: "1688", name: "1688", badgeColor: "#ff6a00" }),
  jd: Object.freeze({ id: "jd", name: "京东", badgeColor: "#e1251b" }),
  pinduoduo: Object.freeze({ id: "pinduoduo", name: "拼多多", badgeColor: "#e02e24" }),
  douyin: Object.freeze({ id: "douyin", name: "抖音商城", badgeColor: "#161823" }),
  meituan: Object.freeze({ id: "meituan", name: "美团 / 点评", badgeColor: "#d97706" }),
  xiaohongshu: Object.freeze({ id: "xiaohongshu", name: "小红书", badgeColor: "#ff2442" }),
  kuaishou: Object.freeze({ id: "kuaishou", name: "快手商城", badgeColor: "#ff4906" }),
  dewu: Object.freeze({ id: "dewu", name: "得物", badgeColor: "#0d9488" }),
  vip: Object.freeze({ id: "vip", name: "唯品会", badgeColor: "#f10180" }),
  suning: Object.freeze({ id: "suning", name: "苏宁易购", badgeColor: "#d97706" }),
  xianyu: Object.freeze({ id: "xianyu", name: "闲鱼", badgeColor: "#ca8a04" }),
  weidian: Object.freeze({ id: "weidian", name: "微店", badgeColor: "#e11d48" }),
  youzan: Object.freeze({ id: "youzan", name: "有赞", badgeColor: "#2563eb" }),
  eleme: Object.freeze({ id: "eleme", name: "饿了么", badgeColor: "#0089ff" }),
  amazon: Object.freeze({ id: "amazon", name: "Amazon", badgeColor: "#c26900" }),
  pinterest: Object.freeze({ id: "pinterest", name: "Pinterest", badgeColor: "#bd081c" }),
  generic: Object.freeze({ id: "generic", name: "通用网页", badgeColor: "#475569" }),
});

export const IMAGE_GROUPS = Object.freeze({
  main: Object.freeze({ key: "main", label: "主图" }),
  sku: Object.freeze({ key: "sku", label: "SKU / 规格" }),
  detail: Object.freeze({ key: "detail", label: "详情图" }),
  other: Object.freeze({ key: "other", label: "其他大图" }),
});

const NOISE_URL_RE = /(?:^|[/._-])(?:avatar|headimg|portrait|emoji|emoticon|smiley|loading|spinner|placeholder|spacer|blank|pixel|1x1|qrcode|qr_code|erweima|logo|favicon|badge|icon|sprite|wangwang|ww_online|certification|police|license|star_gray|star_red|vip_icon|coupon_tag|watermark_empty)(?:[/._-]|$)/i;
const PLACEHOLDER_URL_RE = /(?:data:image\/svg|data:image\/gif;base64,R0lGOD|s\.gif$|blank\.gif$|grey\.gif$|transparent\.png$|\/tps\/i\d\/T1[a-zA-Z0-9]+-1-1\.gif)/i;

export function detectSite(urlString) {
  let host = "";
  try {
    host = new URL(urlString).hostname.toLowerCase();
  } catch {
    return SITE_META.generic;
  }
  if (/(^|\.)(goofish\.com)$|^2\.taobao\.com$/.test(host)) {
    return SITE_META.xianyu;
  }
  if (/(^|\.)(taobao\.com|tmall\.com|tmall\.hk|liangxinyao\.com)$/.test(host)) {
    return SITE_META.taobao;
  }
  if (/(^|\.)1688\.com$/.test(host)) {
    return SITE_META["1688"];
  }
  if (/(^|\.)(jd\.com|jd\.hk|yiyaojd\.com|3\.cn)$/.test(host)) {
    return SITE_META.jd;
  }
  if (/(^|\.)(yangkeduo\.com|pinduoduo\.com)$/.test(host)) {
    return SITE_META.pinduoduo;
  }
  if (/(^|\.)(douyin\.com|iesdouyin\.com|jinritemai\.com)$/.test(host)) {
    return SITE_META.douyin;
  }
  if (/(^|\.)(meituan\.com|meituan\.net|dianping\.com|sankuai\.com)$/.test(host)) {
    return SITE_META.meituan;
  }
  if (/(^|\.)(xiaohongshu\.com|xhslink\.com)$/.test(host)) {
    return SITE_META.xiaohongshu;
  }
  if (/(^|\.)(kuaishou\.com|kwaixiaodian\.com|kwaishop\.com|chenzhongtech\.com)$/.test(host)) {
    return SITE_META.kuaishou;
  }
  if (/(^|\.)(dewu\.com|poizon\.com)$/.test(host)) {
    return SITE_META.dewu;
  }
  if (/(^|\.)(vip\.com|vipshop\.com)$/.test(host)) {
    return SITE_META.vip;
  }
  if (/(^|\.)(suning\.com|suning\.cn)$/.test(host)) {
    return SITE_META.suning;
  }
  if (/(^|\.)weidian\.com$/.test(host)) {
    return SITE_META.weidian;
  }
  if (/(^|\.)youzan\.com$/.test(host)) {
    return SITE_META.youzan;
  }
  if (/(^|\.)ele\.me$/.test(host)) {
    return SITE_META.eleme;
  }
  if (/(^|\.)amazon\.[a-z.]+$/.test(host)) {
    return SITE_META.amazon;
  }
  if (/(^|\.)pinterest\.[a-z.]+$/.test(host)) {
    return SITE_META.pinterest;
  }
  return SITE_META.generic;
}

export function cleanProductTitle(rawTitle, siteId = "generic") {
  let text = String(rawTitle || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (siteId === "taobao") {
    text = text.replace(/[-–—_]\s*(?:淘宝网|tmall\.com天猫|天猫Tmall\.com|天猫).*$/i, "");
  } else if (siteId === "1688") {
    text = text.replace(/[-–—_]\s*(?:阿里巴巴|1688).*$/i, "");
  } else if (siteId === "jd") {
    text = text.replace(/【[^】]{1,16}】\s*[-–—]?\s*(?:京东|JD\.COM).*$/i, "");
    text = text.replace(/[-–—_]\s*(?:京东|JD\.COM).*$/i, "");
  } else if (siteId === "pinduoduo") {
    text = text.replace(/[-–—_]\s*拼多多.*$/i, "");
  } else if (siteId === "douyin") {
    text = text.replace(/[-–—_]\s*(?:抖音商城|抖音电商|抖音).*$/i, "");
  } else if (siteId === "meituan") {
    text = text.replace(/[-–—_]\s*(?:美团外卖|美团优选|美团网|美团|大众点评).*$/i, "");
  } else if (siteId === "xiaohongshu") {
    text = text.replace(/[-–—_]\s*小红书.*$/i, "");
  } else if (siteId === "kuaishou") {
    text = text.replace(/[-–—_]\s*(?:快手商城|快手小店|快手).*$/i, "");
  } else if (siteId === "dewu") {
    text = text.replace(/[-–—_]\s*(?:得物App|得物|POIZON).*$/i, "");
  } else if (siteId === "vip") {
    text = text.replace(/[-–—_]\s*(?:唯品会|VIP\.COM).*$/i, "");
  } else if (siteId === "suning") {
    text = text.replace(/【[^】]{1,16}】\s*[-–—]?\s*(?:苏宁易购|苏宁).*$/i, "");
    text = text.replace(/[-–—_]\s*(?:苏宁易购|苏宁).*$/i, "");
  } else if (siteId === "xianyu") {
    text = text.replace(/[-–—_]\s*(?:闲鱼|Goofish).*$/i, "");
  } else if (siteId === "weidian") {
    text = text.replace(/[-–—_]\s*微店.*$/i, "");
  } else if (siteId === "youzan") {
    text = text.replace(/[-–—_]\s*有赞.*$/i, "");
  } else if (siteId === "eleme") {
    text = text.replace(/[-–—_]\s*饿了么.*$/i, "");
  } else if (siteId === "amazon") {
    text = text.replace(/^Amazon\.[^:]+:\s*/i, "").replace(/\s*:\s*Amazon\.[^:]+$/i, "");
  }
  return text.trim().slice(0, 110);
}

export function detectLoginGate({ url = "", title = "", bodyText = "", hasLoginModal = false } = {}) {
  const lowerUrl = String(url || "").toLowerCase();
  const lowerTitle = String(title || "").toLowerCase();
  const textSample = String(bodyText || "").slice(0, 1200);
  if (detectSite(url).id === "xiaohongshu" && /你访问的页面不见了|笔记已删除|笔记不存在|笔记暂时无法浏览/.test(lowerTitle + " " + textSample.slice(0, 160))) {
    return { blocked: true, unavailable: true, reason: "这篇笔记已失效或无法访问，请切换到可查看的笔记。" };
  }

  if (
    /(login|passport|signin|sign-in|auth|sec\.taobao|punish|baxia|verify|captcha|validate)\./i.test(lowerUrl) ||
    /\/(login|passport|verify|captcha|punish|_____tmd_____)/i.test(lowerUrl)
  ) {
    return {
      blocked: true,
      reason: "当前页面停留在登录或安全验证页，请先在左侧网页完成登录/滑块验证，再点击「重新扫描」。",
    };
  }
  if (
    hasLoginModal ||
    /(登录注册|扫码登录|安全验证|滑块验证|访问受限|请先登录|验证后继续)/i.test(lowerTitle) ||
    /(拖动滑块|请完成安全验证|登录后查看完整内容|扫码登录更安全)/i.test(textSample)
  ) {
    return {
      blocked: true,
      reason: "检测到登录弹窗或安全验证，请先在左侧网页完成登录/验证，然后点击「重新扫描」。",
    };
  }
  return { blocked: false, reason: "" };
}

export function resolveAbsoluteUrl(rawUrl, baseUrl) {
  const clean = String(rawUrl || "").trim();
  if (!clean || clean.startsWith("data:") || clean.startsWith("blob:") || clean.startsWith("javascript:")) {
    return "";
  }
  try {
    const fixed = clean.startsWith("//") ? `https:${clean}` : clean;
    const parsed = new URL(fixed, baseUrl || undefined);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

export function pickLargestSrcsetUrl(srcset, baseUrl) {
  if (!srcset || typeof srcset !== "string") return "";
  let bestUrl = "";
  let bestScore = -1;
  for (const part of srcset.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const pieces = trimmed.split(/\s+/);
    const candidate = resolveAbsoluteUrl(pieces[0], baseUrl);
    if (!candidate) continue;
    const descriptor = pieces[1] || "";
    let score = 1;
    if (descriptor.endsWith("w")) score = Number.parseFloat(descriptor) || 1;
    else if (descriptor.endsWith("x")) score = (Number.parseFloat(descriptor) || 1) * 1000;
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = candidate;
    }
  }
  return bestUrl;
}

export function upgradeImageUrl(urlString, siteId = "generic") {
  const clean = resolveAbsoluteUrl(urlString);
  if (!clean) return { url: "", fallbackUrl: "", upgraded: false };

  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return { url: clean, fallbackUrl: clean, upgraded: false };
  }
  const host = parsed.hostname.toLowerCase();
  let upgraded = clean;

  const hasSignedQuery = /[?&](?:signature|ossaccesskeyid|x-oss-signature|x-amz-signature|auth_key|sign|sig|token|x-expires|e=)=?/i.test(
    parsed.search || "",
  );

  // 1. Taobao / Tmall / 1688 / Xianyu Alibaba CDN
  if (siteId === "taobao" || siteId === "1688" || siteId === "xianyu" || /alicdn\.com$|tbcdn\.cn$/i.test(host)) {
    let path = parsed.pathname;
    path = path.replace(/_\.(?:webp|avif)$/i, "");
    path = path.replace(
      /(\.(?:jpe?g|png|webp|avif))(?:_\d+x\d+(?:xz|q\d+)?(?:s\d+)?\.(?:jpe?g|png|webp|avif)|_q\d+\.(?:jpe?g|png|webp)|_(?:sum|b|m)\.(?:jpe?g|png))$/i,
      "$1",
    );
    path = path.replace(
      /\.(?:search|summ|\d+x\d+)\.(jpe?g|png|webp)$/i,
      ".$1",
    );
    if (path !== parsed.pathname) {
      const next = new URL(parsed.href);
      next.pathname = path;
      upgraded = next.href;
    }
  }

  // 2. JD
  if (siteId === "jd" || /360buyimg\.com$/i.test(host)) {
    let path = parsed.pathname;
    path = path.replace(/(\.(?:jpe?g|png|webp))\.avif$/i, "$1");
    path = path.replace(/!(?:q\d+|cc_[^/]+|cr_[^/]+)(?:\.(?:dpg|webp|avif))?$/i, "");
    if (/\/n[2-9]\//.test(path) || /\/n11\//.test(path)) {
      path = path.replace(/\/n(?:[2-9]|11)\//, "/n1/");
    }
    path = path.replace(/\/s\d+x\d+_jfs\//i, "/jfs/");
    if (path !== parsed.pathname) {
      const next = new URL(parsed.href);
      next.pathname = path;
      upgraded = next.href;
    }
  }

  // 3. Pinduoduo (pddpic.com / yangkeduo.com)
  if (siteId === "pinduoduo" || /pddpic\.com$|yangkeduo\.com$|pinduoduo\.com$/i.test(host)) {
    const query = parsed.search || "";
    if (!hasSignedQuery && /(?:imageView2|imageMogr2)/i.test(query)) {
      const next = new URL(parsed.href);
      next.search = "";
      upgraded = next.href;
    }
  }

  // 4. Douyin Mall / ByteDance CDN (ecombdimg / douyinpic / byteimg / pstatp)
  if (siteId === "douyin" || /(?:ecombdimg|douyinpic|byteimg|pstatp|snssdk)\.com$/i.test(host)) {
    let path = parsed.pathname;
    const resizeMatch = path.match(/(~tplv-[^/:]+-resize[^:]*:)(\d+):(\d+)(\.[a-z0-9]+)$/i);
    if (resizeMatch && Math.max(Number(resizeMatch[2]), Number(resizeMatch[3])) < 1080) {
      path = path.replace(resizeMatch[0], `${resizeMatch[1]}1600:1600${resizeMatch[4]}`);
    } else if (/~tplv-[^/]+-crop[^/]*$/i.test(path) && !hasSignedQuery) {
      path = path.replace(/~tplv-[^/]+$/i, "~noop.image");
    }
    if (path !== parsed.pathname) {
      const next = new URL(parsed.href);
      next.pathname = path;
      upgraded = next.href;
    }
  }

  // 5. Meituan / Dianping (meituan.net / dpfile.com)
  if (siteId === "meituan" || /(?:meituan\.net|dpfile\.com|sankuai\.com)$/i.test(host)) {
    let path = parsed.pathname;
    path = path.replace(/@\d+w[^/]*$/i, "");
    path = path.replace(/%40\d+w[^/]*$/i, "");
    path = path.replace(/^\/\d+\.\d+\//, "/");
    if (path !== parsed.pathname) {
      const next = new URL(parsed.href);
      next.pathname = path;
      upgraded = next.href;
    }
  }

  // 6. Xiaohongshu
  if (siteId === "xiaohongshu" || /xhscdn\.com$|xiaohongshu\.com$/i.test(host)) {
    const query = parsed.search || "";
    if (/imageView2\/2\/w\/(\d+)/i.test(query)) {
      const match = query.match(/imageView2\/2\/w\/(\d+)/i);
      const requestedW = match ? Number.parseInt(match[1], 10) : 0;
      if (requestedW > 0 && requestedW < 1080) {
        const next = new URL(parsed.href);
        next.search = query.replace(/imageView2\/2\/w\/\d+/i, "imageView2/2/w/1600");
        upgraded = next.href;
      }
    }
  }

  // 7. Kuaishou / Dewu / Weidian / Youzan / Ele.me CDN resize cleanup
  if (siteId === "kuaishou" || /(?:kwimgs|kwaicdn|yximgs)\.com$/i.test(host)) {
    if (!hasSignedQuery && /(?:imageView2|imageMogr2)/i.test(parsed.search || "")) {
      const next = new URL(parsed.href);
      next.search = "";
      upgraded = next.href;
    }
  }
  if (siteId === "dewu" || /poizon\.com$|dewu\.com$/i.test(host)) {
    if (!hasSignedQuery && parsed.searchParams.has("x-oss-process")) {
      const next = new URL(parsed.href);
      next.searchParams.delete("x-oss-process");
      upgraded = next.href;
    }
  }
  if (siteId === "vip" || /vpimg\d\.com$|vipstatic\.com$/i.test(host)) {
    let path = parsed.pathname;
    path = path.replace(/_\d+x\d+(?:_\d+)?(\.(?:jpe?g|png|webp))$/i, "$1");
    if (path !== parsed.pathname) {
      const next = new URL(parsed.href);
      next.pathname = path;
      upgraded = next.href;
    }
  }
  if (siteId === "suning" || /suning\.cn$/i.test(host)) {
    let path = parsed.pathname;
    path = path.replace(/_\d+w_\d+h_\d+e(\.(?:jpe?g|png|webp))?$/i, "$1");
    if (path !== parsed.pathname) {
      const next = new URL(parsed.href);
      next.pathname = path;
      upgraded = next.href;
    }
  }
  if (siteId === "youzan" || /yzcdn\.cn$/i.test(host)) {
    let path = parsed.pathname;
    path = path.replace(/!(?:small|middle|large|\d+x\d+)(?:\.[a-z0-9]+)?$/i, "");
    if (path !== parsed.pathname) {
      const next = new URL(parsed.href);
      next.pathname = path;
      upgraded = next.href;
    }
  }
  if (siteId === "weidian" || /geilicdn\.com$/i.test(host)) {
    if (!hasSignedQuery && (parsed.searchParams.has("w") || parsed.searchParams.has("h") || parsed.searchParams.has("cp"))) {
      const next = new URL(parsed.href);
      next.searchParams.delete("w");
      next.searchParams.delete("h");
      next.searchParams.delete("cp");
      upgraded = next.href;
    }
  }
  if (siteId === "eleme" || /elemecdn\.com$/i.test(host)) {
    if (!hasSignedQuery && /imageMogr/i.test(parsed.search || "")) {
      const next = new URL(parsed.href);
      next.search = "";
      upgraded = next.href;
    }
  }

  // 8. Pinterest (236x / 474x / 564x / 736x -> originals)
  if (siteId === "pinterest" || /pinimg\.com$/i.test(host)) {
    if (/\/(?:236x|474x|564x|736x)\//.test(parsed.pathname)) {
      const next = new URL(parsed.href);
      next.pathname = next.pathname.replace(/\/(?:236x|474x|564x|736x)\//, "/originals/");
      upgraded = next.href;
    }
  }

  // 9. Amazon / Shopify high-res cleanup
  if (siteId === "amazon" || /media-amazon\.com$|ssl-images-amazon\.com$/i.test(host)) {
    const next = new URL(parsed.href);
    next.pathname = next.pathname.replace(/\._[A-Z0-9,_]+_\.(jpe?g|png|webp)$/i, ".$1");
    upgraded = next.href;
  } else if (siteId === "generic" && /_(?:small|compact|medium|large|grande|\d+x\d*)\.(jpe?g|png|webp)$/i.test(parsed.pathname)) {
    const next = new URL(parsed.href);
    next.pathname = next.pathname.replace(/_(?:small|compact|medium|large|grande|\d+x\d*)\.(jpe?g|png|webp)$/i, ".$1");
    upgraded = next.href;
  }

  return {
    url: upgraded,
    fallbackUrl: clean,
    upgraded: upgraded !== clean,
  };
}

export function dedupeKeyForUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    parsed.hash = "";
    const dropParams = ["spm", "scm", "from", "t", "_", "timestamp", "rand"];
    for (const key of dropParams) parsed.searchParams.delete(key);
    return parsed.href;
  } catch {
    return String(urlString || "");
  }
}

export function isLikelyNoiseImage({ url = "", alt = "", className = "", width = 0, height = 0 } = {}) {
  if (!url || PLACEHOLDER_URL_RE.test(url)) return true;
  if (NOISE_URL_RE.test(url)) return true;
  if (/sns-avatar-qc\.xhscdn\.com/i.test(url)) return true;
  if (/(?:avatar|头像|icon|logo|二维码|qrcode)/i.test(`${alt} ${className}`)) return true;
  if (width > 0 && height > 0) {
    const minSide = Math.min(width, height);
    const maxSide = Math.max(width, height);
    if (minSide < 48) return true;
    if (maxSide / minSide > 14 && minSide < 120) return true;
  }
  return false;
}

export const SITE_GROUP_SELECTORS = Object.freeze({
  taobao: Object.freeze({
    main: [
      "[class*='PicGallery']",
      "[class*='picGallery']",
      "[class*='MainPic']",
      "[class*='mainPic']",
      "[class*='thumbnail--']",
      "[class*='thumbnails']",
      "#J_ImgBooth",
      "#J_UlThumb",
      ".tb-gallery",
      ".tb-booth",
    ],
    sku: [
      "[class*='skuItem']",
      "[class*='SkuContent']",
      "[class*='valueItem']",
      "[class*='valueItemImg']",
      "[class*='propItem']",
      "#J_isku",
      ".J_TSaleProp",
    ],
    detail: [
      "[class*='descV8']",
      "[class*='desc-root']",
      "[class*='detailDesc']",
      "[class*='DetailDesc']",
      "[class*='richText']",
      "#description",
      "#J_DivItemDesc",
      ".detail-content",
      ".ke-post",
    ],
    exclude: [
      "[class*='Recommend']",
      "[class*='recommend']",
      "[class*='Footer']",
      "[class*='Header']",
      "[class*='ShopHeader']",
      "#J_SiteNav",
    ],
  }),
  "1688": Object.freeze({
    main: [
      ".detail-gallery-turn-wrapper",
      ".img-list-wrapper",
      ".od-gallery-turn-wrapper",
      "[class*='gallery']",
      "#dt-tab",
    ],
    sku: [
      ".sku-item-image",
      ".prop-img",
      ".obj-sku",
      "[class*='sku-wrapper']",
      "[class*='sku-item']",
    ],
    detail: [
      "#detailContentContainer",
      ".detail-description",
      ".content-detail",
      ".desc-lazyload-container",
      "#desc-lazyload-container",
      "[class*='detail-desc']",
    ],
    exclude: [
      "[class*='recommend']",
      "[class*='alibar']",
      "[class*='footer']",
    ],
  }),
  jd: Object.freeze({
    main: [
      "#spec-n1",
      "#spec-list",
      ".preview-wrap",
      ".product-intro .preview",
      ".main-img",
    ],
    sku: [
      "#choose-attr-1",
      "#choose-attrs",
      ".p-choose-wrap",
      ".sku-list",
    ],
    detail: [
      "#J-detail-content",
      ".detail-content-wrap",
      ".ssd-module-wrap",
      ".ssd-module",
      "#detail",
    ],
    exclude: [
      "#reco-wrap",
      ".m-aside",
      "#shortcut-2014",
      "#footer-2017",
      ".aside",
    ],
  }),
  xiaohongshu: Object.freeze({
    main: [
      ".note-detail-mask .media-container",
      ".note-container .media-container",
      ".swiper-wrapper",
      ".note-slider",
      ".note-slider-img",
      "[class*='note-image']",
      "[class*='carousel']",
    ],
    sku: [],
    detail: [
      ".note-content",
      ".desc",
    ],
    exclude: [
      ".author-wrapper",
      ".avatar-wrapper",
      ".comments-container .avatar",
      ".feeds-container",
      "header",
    ],
  }),
  pinduoduo: Object.freeze({
    main: [
      "[class*='gallery']",
      "[class*='banner']",
      "[class*='swiper']",
      "[class*='goods-img']",
      "[class*='TopGallery']",
    ],
    sku: ["[class*='sku']", "[class*='spec']", "[class*='Sku']"],
    detail: ["[class*='detail']", "[class*='desc']", "[class*='Graphic']"],
    exclude: ["header", "footer", "[class*='recommend']", "[class*='Recommend']"],
  }),
  douyin: Object.freeze({
    main: [
      "[class*='product-gallery']",
      "[class*='goods-gallery']",
      "[class*='main-img']",
      "[class*='carousel']",
      "[class*='swiper']",
      "[class*='head-image']",
    ],
    sku: ["[class*='sku']", "[class*='spec']", "[class*='Sku']"],
    detail: [
      "[class*='detail-img']",
      "[class*='product-detail']",
      "[class*='goods-detail']",
      "[class*='desc']",
      "[class*='rich-text']",
    ],
    exclude: ["header", "footer", "[class*='recommend']", "[class*='avatar']", "[class*='comment']"],
  }),
  meituan: Object.freeze({
    main: [
      "[class*='dish-img']",
      "[class*='food-img']",
      "[class*='deal-img']",
      "[class*='head-img']",
      "[class*='banner']",
      "[class*='gallery']",
      "[class*='swiper']",
      ".pic-box",
      ".photo-list",
    ],
    sku: ["[class*='sku']", "[class*='spec']", "[class*='package']"],
    detail: [
      "[class*='detail']",
      "[class*='menu']",
      "[class*='spu']",
      "[class*='desc']",
      ".deal-detail",
    ],
    exclude: ["header", "footer", "[class*='avatar']", "[class*='recommend']", "[class*='comment-user']"],
  }),
  kuaishou: Object.freeze({
    main: ["[class*='gallery']", "[class*='banner']", "[class*='swiper']", "[class*='carousel']"],
    sku: ["[class*='sku']", "[class*='spec']"],
    detail: ["[class*='detail']", "[class*='desc']"],
    exclude: ["header", "footer", "[class*='recommend']", "[class*='avatar']"],
  }),
  dewu: Object.freeze({
    main: ["[class*='gallery']", "[class*='carousel']", "[class*='swiper']", "[class*='product-img']"],
    sku: ["[class*='sku']", "[class*='color']", "[class*='spec']"],
    detail: ["[class*='detail']", "[class*='desc']"],
    exclude: ["header", "footer", "[class*='recommend']", "[class*='avatar']"],
  }),
  vip: Object.freeze({
    main: [".pic-sliderwrap", ".J-mer-bigImgZoom", "[class*='gallery']", ".show-midpic"],
    sku: [".color-list", ".size-list", "[class*='sku']"],
    detail: [".dc-img-detail", ".dc-img", "#J-FW-detail", "[class*='detail']"],
    exclude: ["header", "footer", ".g-footer", "[class*='recommend']"],
  }),
  suning: Object.freeze({
    main: ["#imgZoom", ".imgzoom-main", ".imgzoom-thumb", "[class*='gallery']"],
    sku: ["#colorItemList", "#versionItemList", "[class*='sku']"],
    detail: ["#productDetail", "#itemDesc", ".procon-desc", "[class*='detail']"],
    exclude: ["header", "footer", "#sn-recommend", "[class*='recommend']"],
  }),
  xianyu: Object.freeze({
    main: ["[class*='carousel']", "[class*='gallery']", "[class*='item-main-img']", "[class*='swiper']"],
    sku: [],
    detail: ["[class*='desc']", "[class*='detail']"],
    exclude: ["header", "footer", "[class*='recommend']", "[class*='avatar']"],
  }),
  weidian: Object.freeze({
    main: ["[class*='gallery']", "[class*='swiper']", "[class*='banner']", "[class*='slider']"],
    sku: ["[class*='sku']", "[class*='spec']"],
    detail: ["[class*='detail']", "[class*='desc']", "[class*='rich-text']"],
    exclude: ["header", "footer", "[class*='recommend']"],
  }),
  youzan: Object.freeze({
    main: [".goods-image", ".van-swipe", "[class*='gallery']", "[class*='swiper']"],
    sku: [".van-sku", "[class*='sku']"],
    detail: [".goods-detail", ".rich-text", "[class*='detail']"],
    exclude: ["header", "footer", "[class*='recommend']"],
  }),
  eleme: Object.freeze({
    main: ["[class*='food-img']", "[class*='dish']", "[class*='banner']", "[class*='gallery']"],
    sku: ["[class*='spec']", "[class*='sku']"],
    detail: ["[class*='menu']", "[class*='detail']"],
    exclude: ["header", "footer", "[class*='avatar']", "[class*='recommend']"],
  }),
  amazon: Object.freeze({
    main: ["#imgTagWrapperId", "#altImages", "#imageBlock", ".imgTagWrapper"],
    sku: ["#variation_color_name", "#twister", ".swatches"],
    detail: ["#aplus", "#aplus3p_feature_div", "#productDescription"],
    exclude: ["#nav-belt", "#rhf", "#sims-consolidated-2_feature_div", "footer"],
  }),
  pinterest: Object.freeze({
    main: ["[data-test-id='closeup-image']", "[data-test-id='pin-closeup-image']", "[data-test-id='visual-content-container']"],
    sku: [],
    detail: [],
    exclude: ["header", "[data-test-id='more-ideas-grid']"],
  }),
  generic: Object.freeze({
    main: [
      "[class*='gallery']",
      "[class*='carousel']",
      "[class*='slider']",
      "[class*='product-media']",
      "[class*='product-image']",
    ],
    sku: [
      "[class*='swatch']",
      "[class*='variant']",
      "[class*='sku']",
    ],
    detail: [
      "[class*='description']",
      "[class*='detail']",
      "article",
      "main",
    ],
    exclude: [
      "header",
      "footer",
      "nav",
      "[class*='recommend']",
      "[class*='related']",
    ],
  }),
});

export function categorizeCandidates(candidates) {
  const groupPriority = { main: 0, sku: 1, detail: 2, other: 3 };
  const byKey = new Map();

  for (const item of candidates) {
    if (!item || !item.url) continue;
    const key = dedupeKeyForUrl(item.url);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }
    const existingPrio = groupPriority[existing.group] ?? 3;
    const nextPrio = groupPriority[item.group] ?? 3;
    const existingArea = (existing.width || 0) * (existing.height || 0);
    const nextArea = (item.width || 0) * (item.height || 0);
    if (nextPrio < existingPrio || (nextPrio === existingPrio && nextArea > existingArea)) {
      byKey.set(key, {
        ...existing,
        ...item,
        width: Math.max(existing.width || 0, item.width || 0),
        height: Math.max(existing.height || 0, item.height || 0),
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const prioDiff = (groupPriority[a.group] ?? 3) - (groupPriority[b.group] ?? 3);
    if (prioDiff !== 0) return prioDiff;
    return (a.order ?? 0) - (b.order ?? 0);
  });
}
