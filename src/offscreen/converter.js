import {
  MAX_IMAGE_PIXELS,
  MSG,
  TARGET_IMAGE_BYTES,
  planLongImageSlices,
} from "../shared/protocol.js";

const ACCEPTED_STATIC_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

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

function detectMimeFromBytes(bytes, headerMime) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return "image/gif";
  }
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return "image/avif";
  }
  return String(headerMime || "").split(";")[0].trim().toLowerCase() || "application/octet-stream";
}

function isAnimatedWebp(bytes) {
  if (bytes.length < 30) return false;
  for (let i = 12; i < Math.min(bytes.length - 4, 256); i += 1) {
    if (bytes[i] === 0x41 && bytes[i + 1] === 0x4e && bytes[i + 2] === 0x49 && bytes[i + 3] === 0x4d) {
      return true;
    }
  }
  return false;
}

function canvasHasTransparency(ctx, width, height) {
  try {
    const sampleW = Math.min(width, 64);
    const sampleH = Math.min(height, 64);
    const temp = new OffscreenCanvas(sampleW, sampleH);
    const tctx = temp.getContext("2d");
    tctx.drawImage(ctx.canvas, 0, 0, sampleW, sampleH);
    const data = tctx.getImageData(0, 0, sampleW, sampleH).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function encodeCanvasRegion(bitmap, sx, sy, sw, sh, detectedMime, { forceNonWebp = false } = {}) {
  let targetW = sw;
  let targetH = sh;
  const pixels = sw * sh;
  if (pixels > MAX_IMAGE_PIXELS) {
    const scale = Math.sqrt((MAX_IMAGE_PIXELS * 0.92) / pixels);
    targetW = Math.max(1, Math.floor(sw * scale));
    targetH = Math.max(1, Math.floor(sh * scale));
  }
  if (Math.max(targetW, targetH) > 8192) {
    const scale = 8192 / Math.max(targetW, targetH);
    targetW = Math.max(1, Math.floor(targetW * scale));
    targetH = Math.max(1, Math.floor(targetH * scale));
  }

  const canvas = new OffscreenCanvas(targetW, targetH);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, targetW, targetH);

  const hasAlpha = detectedMime === "image/png" || detectedMime === "image/webp" || detectedMime === "image/avif"
    ? canvasHasTransparency(ctx, targetW, targetH)
    : false;

  let outMime = hasAlpha ? "image/png" : "image/jpeg";
  let outBlob = await canvas.convertToBlob({
    type: outMime,
    quality: outMime === "image/jpeg" ? 0.92 : undefined,
  });

  if (outBlob.size > TARGET_IMAGE_BYTES) {
    outMime = hasAlpha && !forceNonWebp ? "image/webp" : "image/jpeg";
    for (const quality of [0.86, 0.78, 0.7]) {
      outBlob = await canvas.convertToBlob({ type: outMime, quality });
      if (outBlob.size <= TARGET_IMAGE_BYTES) break;
    }
  }

  const outBuffer = await outBlob.arrayBuffer();
  return {
    base64: arrayBufferToBase64(outBuffer),
    mime: outBlob.type || outMime,
    width: targetW,
    height: targetH,
    size: outBuffer.byteLength,
    converted: true,
    originalMime: detectedMime,
  };
}

async function normalizeImage({ base64, contentType, splitTallImages = false, maxSlices = 1, forceNonWebp = false }) {
  const rawBytes = base64ToUint8Array(base64 || "");
  if (!rawBytes.length) throw new Error("图片内容为空");

  const detectedMime = detectMimeFromBytes(rawBytes, contentType);
  const animated = detectedMime === "image/gif" || (detectedMime === "image/webp" && isAnimatedWebp(rawBytes));
  const blob = new Blob([rawBytes], { type: detectedMime });

  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error(`浏览器无法解码图片格式 (${detectedMime})`);
  }

  try {
    const origW = bitmap.width;
    const origH = bitmap.height;
    if (origW < 1 || origH < 1) throw new Error("图片尺寸无效");

    // Smart vertical slicing for ultra-tall e-commerce detail images
    if (splitTallImages && Number(maxSlices) >= 2) {
      const slices = planLongImageSlices(origW, origH, { maxSlices: Number(maxSlices) });
      if (slices && slices.length >= 2) {
        const files = [];
        for (const slice of slices) {
          const encoded = await encodeCanvasRegion(bitmap, 0, slice.y, origW, slice.height, detectedMime, { forceNonWebp });
          files.push({
            ...encoded,
            sliceIndex: slice.index + 1,
            sliceTotal: slices.length,
          });
        }
        return {
          ok: true,
          split: true,
          originalMime: detectedMime,
          files,
        };
      }
    }

    const origPixels = origW * origH;
    const needsResize = origPixels > MAX_IMAGE_PIXELS || origW > 8192 || origH > 8192;
    const needsFormatChange = Boolean(forceNonWebp && detectedMime === "image/webp");
    const needsTranscode = !ACCEPTED_STATIC_MIMES.has(detectedMime) || animated || needsFormatChange || rawBytes.byteLength > TARGET_IMAGE_BYTES;

    if (!needsResize && !needsTranscode) {
      const single = {
        base64,
        mime: detectedMime,
        width: origW,
        height: origH,
        size: rawBytes.byteLength,
        converted: false,
        originalMime: detectedMime,
      };
      return { ok: true, split: false, ...single, files: [single] };
    }

    const encoded = await encodeCanvasRegion(bitmap, 0, 0, origW, origH, detectedMime, { forceNonWebp });
    return { ok: true, split: false, ...encoded, files: [encoded] };
  } finally {
    bitmap.close();
  }
}

async function cropImage({ dataUrl, rect }) {
  const rawDataUrl = String(dataUrl || "");
  const commaIdx = rawDataUrl.indexOf(",");
  if (commaIdx < 0) throw new Error("截屏数据无效");
  const rawBytes = base64ToUint8Array(rawDataUrl.slice(commaIdx + 1));
  const blob = new Blob([rawBytes], { type: "image/png" });
  const bitmap = await createImageBitmap(blob);
  try {
    const viewW = Math.max(1, Number(rect?.viewportWidth) || bitmap.width);
    const viewH = Math.max(1, Number(rect?.viewportHeight) || bitmap.height);
    const scaleX = bitmap.width / viewW;
    const scaleY = bitmap.height / viewH;

    const sx = Math.max(0, Math.min(bitmap.width - 1, Math.round((Number(rect?.x) || 0) * scaleX)));
    const sy = Math.max(0, Math.min(bitmap.height - 1, Math.round((Number(rect?.y) || 0) * scaleY)));
    const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round((Number(rect?.width) || 1) * scaleX)));
    const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round((Number(rect?.height) || 1) * scaleY)));

    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
    const outBlob = await canvas.convertToBlob({ type: "image/png" });
    const outBuffer = await outBlob.arrayBuffer();
    const base64 = arrayBufferToBase64(outBuffer);
    return {
      ok: true,
      base64,
      dataUrl: `data:image/png;base64,${base64}`,
      mime: "image/png",
      width: sw,
      height: sh,
      size: outBuffer.byteLength,
    };
  } finally {
    bitmap.close();
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;
  if (message.type === MSG.OFFSCREEN_NORMALIZE_IMAGE) {
    normalizeImage(message.payload || {})
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "图片标准化失败" }));
    return true;
  }
  if (message.type === MSG.OFFSCREEN_CROP_IMAGE) {
    cropImage(message.payload || {})
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "截图裁剪失败" }));
    return true;
  }
  return false;
});
