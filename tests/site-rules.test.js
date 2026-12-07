import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  COMMERCE_TARGETS,
  COMMERCE_TARGET_GROUPS,
  COMMERCE_TARGET_ORDER,
  classifyAspectBucket,
  collectOriginPatternsFromUrls,
  defaultSlotForTarget,
  extensionForMime,
  isAdminConsoleHost,
  isBuiltinWorkspaceOrigin,
  isOwnGleamStarHost,
  isWorkspaceOriginAllowed,
  normalizeOrigin,
  normalizeTargetKind,
  normalizeTargetSlot,
  originToMatchPattern,
  planLongImageSlices,
  sanitizeFilename,
  slotMetaForTarget,
} from "../src/shared/protocol.js";
import {
  categorizeCandidates,
  cleanProductTitle,
  detectLoginGate,
  detectSite,
  isLikelyNoiseImage,
  pickLargestSrcsetUrl,
  upgradeImageUrl,
} from "../src/shared/site-rules.js";
import { buildZipUint8Array, crc32Bytes } from "../src/shared/zip-builder.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("detectSite identifies all major Chinese e-commerce/local-life platforms, Amazon, Pinterest, and generic sites", () => {
  assert.equal(detectSite("https://item.taobao.com/item.htm?id=123").id, "taobao");
  assert.equal(detectSite("https://detail.tmall.com/item.htm?id=456").id, "taobao");
  assert.equal(detectSite("https://detail.1688.com/offer/789.html").id, "1688");
  assert.equal(detectSite("https://item.jd.com/1000123456.html").id, "jd");
  assert.equal(detectSite("https://www.xiaohongshu.com/explore/abc123").id, "xiaohongshu");
  assert.equal(detectSite("https://mobile.yangkeduo.com/goods.html?goods_id=1").id, "pinduoduo");
  assert.equal(detectSite("https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=1").id, "douyin");
  assert.equal(detectSite("https://www.douyin.com/mall").id, "douyin");
  assert.equal(detectSite("https://waimai.meituan.com/").id, "meituan");
  assert.equal(detectSite("https://www.dianping.com/shop/12345").id, "meituan");
  assert.equal(detectSite("https://app.kwaixiaodian.com/merchant/shop/detail?id=1").id, "kuaishou");
  assert.equal(detectSite("https://www.dewu.com/product/detail/123").id, "dewu");
  assert.equal(detectSite("https://detail.vip.com/detail-1-2.html").id, "vip");
  assert.equal(detectSite("https://product.suning.com/0000000000/123456.html").id, "suning");
  assert.equal(detectSite("https://www.goofish.com/item?id=123").id, "xianyu");
  assert.equal(detectSite("https://2.taobao.com/item.htm?id=123").id, "xianyu");
  assert.equal(detectSite("https://weidian.com/item.html?itemID=123").id, "weidian");
  assert.equal(detectSite("https://shop123.youzan.com/wscgoods/detail/abc").id, "youzan");
  assert.equal(detectSite("https://h5.ele.me/shop/#id=123").id, "eleme");
  assert.equal(detectSite("https://www.amazon.com/dp/B000123456").id, "amazon");
  assert.equal(detectSite("https://www.pinterest.com/pin/123456/").id, "pinterest");
  assert.equal(detectSite("https://example-shop.com/products/cup").id, "generic");
});

test("cleanProductTitle strips platform suffixes cleanly", () => {
  assert.equal(cleanProductTitle("春季法式碎花连衣裙 - 淘宝网", "taobao"), "春季法式碎花连衣裙");
  assert.equal(cleanProductTitle("随行保温杯不锈钢便携 - 阿里巴巴", "1688"), "随行保温杯不锈钢便携");
  assert.equal(cleanProductTitle("轻奢保温杯【图片 价格 品牌 报价】-京东", "jd"), "轻奢保温杯");
  assert.equal(cleanProductTitle("网红爆款手持小风扇 - 拼多多", "pinduoduo"), "网红爆款手持小风扇");
  assert.equal(cleanProductTitle("轻薄防晒衣女款 - 抖音商城", "douyin"), "轻薄防晒衣女款");
  assert.equal(cleanProductTitle("招牌麻辣香锅双人餐 - 美团外卖", "meituan"), "招牌麻辣香锅双人餐");
  assert.equal(cleanProductTitle("春夏穿搭灵感分享 - 小红书", "xiaohongshu"), "春夏穿搭灵感分享");
  assert.equal(cleanProductTitle("复古运动跑鞋 - 得物App", "dewu"), "复古运动跑鞋");
  assert.equal(cleanProductTitle("纯棉基础T恤 - 唯品会", "vip"), "纯棉基础T恤");
});

test("planLongImageSlices splits ultra-tall detail images evenly within slot budget", () => {
  assert.equal(planLongImageSlices(800, 800), null);
  assert.equal(planLongImageSlices(750, 1200), null);
  const slices = planLongImageSlices(750, 4200, { maxSlices: 6 });
  assert.ok(Array.isArray(slices));
  assert.equal(slices.length, 4);
  assert.equal(slices[0].y, 0);
  assert.equal(slices[slices.length - 1].y + slices[slices.length - 1].height, 4200);
  const capped = planLongImageSlices(750, 6000, { maxSlices: 2 });
  assert.equal(capped.length, 2);
});

test("detectLoginGate flags login redirects, captchas, and modal prompts", () => {
  assert.equal(detectLoginGate({ url: "https://login.taobao.com/member/login.jhtml" }).blocked, true);
  assert.equal(detectLoginGate({ url: "https://passport.jd.com/new/login.aspx" }).blocked, true);
  assert.equal(detectLoginGate({ url: "https://www.xiaohongshu.com/explore/1", hasLoginModal: true }).blocked, true);
  assert.equal(detectLoginGate({ url: "https://item.taobao.com/item.htm?id=1", title: "春季连衣裙" }).blocked, false);
});

test("upgradeImageUrl restores high-res URLs for Taobao, 1688, JD, and Xiaohongshu with safe fallback", () => {
  const tb = upgradeImageUrl(
    "https://img.alicdn.com/imgextra/i1/12345/O1CN01abc_!!12345.jpg_50x50.jpg_.webp",
    "taobao",
  );
  assert.equal(tb.url, "https://img.alicdn.com/imgextra/i1/12345/O1CN01abc_!!12345.jpg");
  assert.equal(tb.upgraded, true);
  assert.match(tb.fallbackUrl, /_50x50\.jpg_\.webp$/);

  const ali1688 = upgradeImageUrl(
    "https://cbu01.alicdn.com/img/ibank/O1CN01xyz.400x400.jpg",
    "1688",
  );
  assert.equal(ali1688.url, "https://cbu01.alicdn.com/img/ibank/O1CN01xyz.jpg");
  assert.equal(ali1688.upgraded, true);

  const jd = upgradeImageUrl(
    "https://img14.360buyimg.com/n5/s54x54_jfs/t1/12345/1/2/3/abc.jpg.avif",
    "jd",
  );
  assert.equal(jd.url, "https://img14.360buyimg.com/n1/jfs/t1/12345/1/2/3/abc.jpg");
  assert.equal(jd.upgraded, true);

  const xhs = upgradeImageUrl(
    "https://sns-webpic-qc.xhscdn.com/20261129/abc!nd_dft_wlteh_webp_3?imageView2/2/w/540/format/webp",
    "xiaohongshu",
  );
  assert.match(xhs.url, /imageView2\/2\/w\/1600/);
  assert.equal(xhs.upgraded, true);

  const pin = upgradeImageUrl("https://i.pinimg.com/474x/aa/bb/cc/sample.jpg", "pinterest");
  assert.equal(pin.url, "https://i.pinimg.com/originals/aa/bb/cc/sample.jpg");
  assert.equal(pin.upgraded, true);

  const pdd = upgradeImageUrl("https://img.pddpic.com/mms-material-img/2026-11/abc.jpeg?imageView2/2/w/400/q/80", "pinduoduo");
  assert.equal(pdd.url, "https://img.pddpic.com/mms-material-img/2026-11/abc.jpeg");
  assert.equal(pdd.upgraded, true);

  const douyin = upgradeImageUrl("https://p3-aio.ecombdimg.com/obj/ecom-shop-material/abc~tplv-5mmsx3fupr-resize-webp:400:400.webp", "douyin");
  assert.equal(douyin.url, "https://p3-aio.ecombdimg.com/obj/ecom-shop-material/abc~tplv-5mmsx3fupr-resize-webp:1600:1600.webp");
  assert.equal(douyin.upgraded, true);

  const meituan = upgradeImageUrl("https://p0.meituan.net/200.200/deal/sample.jpg@220w_220h_1e_1c.webp", "meituan");
  assert.equal(meituan.url, "https://p0.meituan.net/deal/sample.jpg");
  assert.equal(meituan.upgraded, true);

  const dewu = upgradeImageUrl("https://cdn.poizon.com/pro-img/origin-img/shoe.png?x-oss-process=image/resize,w_400", "dewu");
  assert.equal(dewu.url, "https://cdn.poizon.com/pro-img/origin-img/shoe.png");
  assert.equal(dewu.upgraded, true);

  // Signed query URLs must not strip query parameters
  const signedDewu = upgradeImageUrl(
    "https://cdn.poizon.com/pro-img/shoe.png?x-oss-process=image/resize,w_400&OSSAccessKeyId=abc&Signature=xyz",
    "dewu",
  );
  assert.equal(signedDewu.upgraded, false);

  const vip = upgradeImageUrl("https://h2.appsimg.com/a.vpimg2.com/upload/merchandise/abc_235x297_90.jpg", "vip");
  assert.equal(vip.url, "https://h2.appsimg.com/a.vpimg2.com/upload/merchandise/abc.jpg");
  assert.equal(vip.upgraded, true);

  const suning = upgradeImageUrl("https://imgservice.suning.cn/uimg1/b2c/image/abc.jpg_200w_200h_4e", "suning");
  assert.equal(suning.url, "https://imgservice.suning.cn/uimg1/b2c/image/abc.jpg");
  assert.equal(suning.upgraded, true);

  const youzan = upgradeImageUrl("https://img.yzcdn.cn/upload_files/2026/sample.jpg!730x0.jpg", "youzan");
  assert.equal(youzan.url, "https://img.yzcdn.cn/upload_files/2026/sample.jpg");
  assert.equal(youzan.upgraded, true);

  const weidian = upgradeImageUrl("https://si.geilicdn.com/pcitem123.jpg?w=400&h=400&cp=1", "weidian");
  assert.equal(weidian.url, "https://si.geilicdn.com/pcitem123.jpg");
  assert.equal(weidian.upgraded, true);
});

test("pickLargestSrcsetUrl selects the highest width/density variant", () => {
  const best = pickLargestSrcsetUrl(
    "/img-400.jpg 400w, /img-1200.jpg 1200w, /img-800.jpg 800w",
    "https://shop.example.com/item",
  );
  assert.equal(best, "https://shop.example.com/img-1200.jpg");
});

test("isLikelyNoiseImage filters avatars, icons, placeholders, and thin decorative strips", () => {
  assert.equal(isLikelyNoiseImage({ url: "https://sns-avatar-qc.xhscdn.com/avatar/123.jpg", width: 200, height: 200 }), true);
  assert.equal(isLikelyNoiseImage({ url: "https://img.alicdn.com/tps/i1/blank.gif", width: 1, height: 1 }), true);
  assert.equal(isLikelyNoiseImage({ url: "https://cdn.example.com/banner-line.png", width: 1200, height: 20 }), true);
  assert.equal(isLikelyNoiseImage({ url: "https://img.alicdn.com/imgextra/O1CN01main.jpg", width: 800, height: 800 }), false);
});

test("categorizeCandidates deduplicates by normalized URL and preserves group priority", () => {
  const sorted = categorizeCandidates([
    { id: "a", url: "https://img.alicdn.com/p1.jpg?spm=123", group: "other", width: 400, height: 400, order: 0 },
    { id: "b", url: "https://img.alicdn.com/p1.jpg?spm=999", group: "main", width: 800, height: 800, order: 1 },
    { id: "c", url: "https://img.alicdn.com/p2.jpg", group: "detail", width: 750, height: 1200, order: 2 },
    { id: "d", url: "https://img.alicdn.com/p3.jpg", group: "sku", width: 500, height: 500, order: 3 },
  ]);
  assert.equal(sorted.length, 3);
  assert.deepEqual(sorted.map((item) => item.group), ["main", "sku", "detail"]);
  assert.equal(sorted[0].width, 800);
});

test("protocol helpers cover all 5 groups and 19 targets (general/canvas, commerce, workshop, batch, tools), dual slots, and CDN origin collection", () => {
  assert.equal(COMMERCE_TARGET_GROUPS.length, 5);
  assert.deepEqual(
    COMMERCE_TARGET_GROUPS.map((g) => g.label),
    ["通用与画布", "电商套图", "商品图工坊", "批量处理", "高级工具"],
  );
  assert.deepEqual(COMMERCE_TARGET_ORDER, [
    "generate",
    "canvas",
    "video",
    "replica",
    "main",
    "detail",
    "non_entity",
    "try_on",
    "workshop_buyer",
    "workshop_detail",
    "workshop_selling",
    "workshop_endorsement",
    "workshop_marketing",
    "workshop_translate",
    "batch_same",
    "batch_varied",
    "tool_layer_split",
    "tool_cutout",
    "tool_superscale",
  ]);
  for (const kind of COMMERCE_TARGET_ORDER) {
    assert.equal(normalizeTargetKind(kind), kind);
    assert.equal(COMMERCE_TARGETS[kind].slot, "reference");
    assert.equal(slotMetaForTarget(kind, "reference").slot, "reference");
    if (COMMERCE_TARGETS[kind].supportsProductSlot === false) {
      assert.equal(slotMetaForTarget(kind, "product").slot, "reference");
      assert.equal(slotMetaForTarget(kind, "product").slotLabel, COMMERCE_TARGETS[kind].slotLabel);
    } else {
      assert.equal(slotMetaForTarget(kind, "product").slot, "product");
      assert.ok(slotMetaForTarget(kind, "product").slotLabel.length > 0);
    }
  }
  // Product Workshop reference-capable tools default to reference slot and allow product slot
  for (const wk of ["workshop_buyer", "workshop_detail", "workshop_selling", "workshop_endorsement", "workshop_marketing"]) {
    assert.equal(defaultSlotForTarget(wk), "reference");
    assert.equal(slotMetaForTarget(wk, "reference").defaultLimit, 1);
    assert.equal(slotMetaForTarget(wk, "product").defaultLimit, 1);
  }
  // Batch process tools default to product (待处理图片) and also allow reference (风格参考图)
  assert.equal(defaultSlotForTarget("batch_same"), "product");
  assert.equal(defaultSlotForTarget("batch_varied"), "product");
  assert.equal(slotMetaForTarget("batch_same", "product").defaultLimit, 8);
  assert.equal(slotMetaForTarget("batch_varied", "product").defaultLimit, 1);
  assert.equal(slotMetaForTarget("batch_same", "reference").defaultLimit, 4);

  assert.equal(COMMERCE_TARGETS.tool_superscale.forceNonWebp, true);
  assert.equal(slotMetaForTarget("video", "reference").defaultLimit, 2);
  assert.equal(slotMetaForTarget("video", "product").defaultLimit, 9);
  assert.equal(slotMetaForTarget("canvas", "reference").defaultLimit, 20);
  assert.equal(normalizeTargetKind("unknown"), "replica");
  assert.equal(normalizeTargetSlot("product"), "product");
  assert.equal(normalizeTargetSlot("other"), "reference");
  assert.equal(slotMetaForTarget("generate", "reference").defaultLimit, 14);
  assert.equal(slotMetaForTarget("try_on", "product").slotLabel, "服装图片");
  assert.equal(slotMetaForTarget("try_on", "product").defaultLimit, 6);
  assert.equal(classifyAspectBucket(800, 800), "square");
  assert.equal(classifyAspectBucket(750, 1000), "portrait");
  assert.equal(classifyAspectBucket(1200, 600), "landscape");
  assert.equal(classifyAspectBucket(750, 2400), "tall");
  assert.deepEqual(
    collectOriginPatternsFromUrls([
      "https://cdn1.example.com/a.jpg",
      "https://cdn1.example.com/b.jpg",
      "https://cdn2.example.org/c.png",
      "javascript:alert(1)",
    ]),
    ["https://cdn1.example.com/*", "https://cdn2.example.org/*"],
  );
  assert.equal(normalizeOrigin("https://shop.example.com/projects/1?a=1"), "https://shop.example.com");
  assert.equal(originToMatchPattern("https://shop.example.com/x"), "https://shop.example.com/*");
  assert.equal(extensionForMime("image/png"), "png");
  assert.equal(extensionForMime("image/webp; charset=utf-8"), "webp");
  assert.equal(sanitizeFilename("淘宝 / 天猫:商品*1"), "淘宝 - 天猫-商品-1");

  // Sidepanel HTML optgroups and option values must stay in lockstep with protocol
  const sidepanelHtml = fs.readFileSync(path.join(ROOT, "src", "sidepanel", "index.html"), "utf8");
  const optgroups = [...sidepanelHtml.matchAll(/<optgroup label="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(optgroups, COMMERCE_TARGET_GROUPS.map((g) => g.label));
  const selectMatch = sidepanelHtml.match(/<select id="targetKindSelect"[\s\S]*?<\/select>/);
  assert.ok(selectMatch);
  const options = [...selectMatch[0].matchAll(/<option value="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(options, COMMERCE_TARGET_ORDER);
});

test("manifest enforces privacy boundary (no cookies permission) and side_panel MV3 config", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.side_panel?.default_path, "sidepanel/index.html");
  assert.ok(!manifest.permissions.includes("cookies"), "Extension must never request cookies permission");
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.ok(manifest.permissions.includes("offscreen"));
  assert.ok(manifest.permissions.includes("contextMenus"));
  for (const iconPath of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(ROOT, iconPath)), `Missing icon: ${iconPath}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, "PRIVACY.md")), "Missing PRIVACY.md for Chrome Web Store");
  assert.ok(fs.existsSync(path.join(ROOT, "README.md")), "Missing README.md");
  assert.ok(fs.existsSync(path.join(ROOT, "LICENSE")), "Missing LICENSE");
  assert.match(manifest.homepage_url || "", /^https:\/\/github\.com\//);
  assert.ok(manifest.host_permissions.includes("https://gleamstar.online/*"));
  assert.ok(manifest.host_permissions.includes("https://*.gleamstar.online/*"));
  assert.ok(manifest.content_scripts[0].matches.includes("https://gleamstar.online/*"));
  assert.ok(manifest.content_scripts[0].matches.includes("https://*.gleamstar.online/*"));
});

test("store listings resolve the manifest name and description in Simplified Chinese and US English", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.default_locale, "zh_CN");
  assert.equal(manifest.name, "__MSG_extensionName__");
  assert.equal(manifest.description, "__MSG_extensionDescription__");

  for (const locale of ["zh_CN", "en_US"]) {
    const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "_locales", locale, "messages.json"), "utf8"));
    assert.ok(catalog.extensionName.message.trim(), `Missing extension name for ${locale}`);
    const summary = catalog.extensionDescription.message.trim();
    assert.ok(summary.length > 0 && summary.length <= 132, `Invalid store summary length for ${locale}`);
  }
});

test("builtin workspace origin auto-binding covers root/subdomains and excludes admin/spoofed hosts", () => {
  // Auto-bound root, single-level, multi-level subdomains, and local dev
  assert.equal(isBuiltinWorkspaceOrigin("https://gleamstar.online"), true);
  assert.equal(isBuiltinWorkspaceOrigin("https://sub.gleamstar.online"), true);
  assert.equal(isBuiltinWorkspaceOrigin("https://s1.group.gleamstar.online"), true);
  assert.equal(isBuiltinWorkspaceOrigin("https://a1b2c3d4e5f6a.sub.gleamstar.online/projects/1"), true);
  assert.equal(isBuiltinWorkspaceOrigin("http://localhost:8000"), true);
  assert.equal(isBuiltinWorkspaceOrigin("http://127.0.0.1"), true);

  // Admin consoles are own hosts (never scanned) but NOT creative workspace import targets
  assert.equal(isAdminConsoleHost("https://admin.gleamstar.online"), true);
  assert.equal(isAdminConsoleHost("https://admin-beta.gleamstar.online"), true);
  assert.equal(isBuiltinWorkspaceOrigin("https://admin.gleamstar.online"), false);
  assert.equal(isBuiltinWorkspaceOrigin("https://admin-beta.gleamstar.online"), false);
  assert.equal(isOwnGleamStarHost("https://admin.gleamstar.online"), true);
  assert.equal(isOwnGleamStarHost("https://s1.group.gleamstar.online"), true);

  // Spoofed/unrelated domains must never match
  assert.equal(isBuiltinWorkspaceOrigin("https://evil-gleamstar.online"), false);
  assert.equal(isBuiltinWorkspaceOrigin("https://gleamstar.online.evil.com"), false);
  assert.equal(isBuiltinWorkspaceOrigin("http://gleamstar.online"), false);
  assert.equal(isOwnGleamStarHost("https://evil-gleamstar.online"), false);

  // Custom manually-bound domains continue to work alongside builtin sites
  assert.equal(isWorkspaceOriginAllowed("https://s1.group.gleamstar.online", []), true);
  assert.equal(isWorkspaceOriginAllowed("https://custom.example.com", ["https://custom.example.com"]), true);
  assert.equal(isWorkspaceOriginAllowed("https://custom.example.com", []), false);

  // User-facing Side Panel UI must never expose root domain or partner/agent wording
  const sidepanelHtml = fs.readFileSync(path.join(ROOT, "src/sidepanel/index.html"), "utf8");
  const sidepanelJs = fs.readFileSync(path.join(ROOT, "src/sidepanel/sidepanel.js"), "utf8");
  assert.doesNotMatch(sidepanelHtml + sidepanelJs, /代理|gleamstar\.online/i);
});

test("zip-builder creates valid standard PKZIP archives with UTF-8 names and deduplication", () => {
  const bytesA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const bytesB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
  assert.equal(crc32Bytes(new TextEncoder().encode("123456789")), 0xcbf43926);

  const zip = buildZipUint8Array([
    { name: "淘宝-1.png", bytes: bytesA },
    { name: "淘宝-1.png", bytes: bytesB },
  ]);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Local file header PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // End of central directory PK\x05\x06 at tail
  assert.equal(view.getUint32(zip.byteLength - 22, true), 0x06054b50);
  // Entry count === 2
  assert.equal(view.getUint16(zip.byteLength - 12, true), 2);
  // Deduplicated second filename present
  const text = new TextDecoder().decode(zip);
  assert.ok(text.includes("淘宝-1.png"));
  assert.ok(text.includes("淘宝-1-2.png"));
});
