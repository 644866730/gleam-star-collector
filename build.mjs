import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, "dist");
const PACKAGE_DIR = path.join(ROOT, "dist-package");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(src, dest) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

function parseExtraSitePatterns() {
  const raw = String(process.env.EXTENSION_SITE_ORIGINS || "").trim();
  if (!raw) return [];
  const results = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/^https?:\/\/[^/]+\/\*$/.test(trimmed)) {
      results.push(trimmed);
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        results.push(`${parsed.origin}/*`);
      }
    } catch {
      console.warn(`[extension-build] Ignored invalid EXTENSION_SITE_ORIGINS entry: ${trimmed}`);
    }
  }
  return Array.from(new Set(results));
}

function buildManifest() {
  const manifestPath = path.join(ROOT, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const extraPatterns = parseExtraSitePatterns();
  if (extraPatterns.length) {
    manifest.host_permissions = Array.from(
      new Set([...(manifest.host_permissions || []), ...extraPatterns]),
    );
    if (Array.isArray(manifest.content_scripts) && manifest.content_scripts[0]) {
      manifest.content_scripts[0].matches = Array.from(
        new Set([...(manifest.content_scripts[0].matches || []), ...extraPatterns]),
      );
    }
  }
  ensureDir(DIST);
  fs.writeFileSync(path.join(DIST, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return manifest;
}

async function bundleScripts() {
  const entries = [
    { in: "src/background/service-worker.js", out: "background/service-worker.js", format: "esm" },
    { in: "src/content/extractor.js", out: "content/extractor.js", format: "iife" },
    { in: "src/content/area-capture.js", out: "content/area-capture.js", format: "iife" },
    { in: "src/content/gleam-bridge.js", out: "content/gleam-bridge.js", format: "iife" },
    { in: "src/offscreen/converter.js", out: "offscreen/converter.js", format: "iife" },
    { in: "src/sidepanel/sidepanel.js", out: "sidepanel/sidepanel.js", format: "iife" },
  ];

  for (const entry of entries) {
    await build({
      entryPoints: [path.join(ROOT, entry.in)],
      outfile: path.join(DIST, entry.out),
      bundle: true,
      format: entry.format,
      platform: "browser",
      target: ["chrome116", "edge116"],
      minify: process.argv.includes("--minify") || process.argv.includes("--zip"),
      sourcemap: process.argv.includes("--sourcemap"),
      logLevel: "silent",
    });
  }
}

function copyStaticAssets() {
  const files = [
    ["src/sidepanel/index.html", "sidepanel/index.html"],
    ["src/sidepanel/sidepanel.css", "sidepanel/sidepanel.css"],
    ["src/offscreen/offscreen.html", "offscreen/offscreen.html"],
  ];
  for (const [src, dest] of files) {
    copyFile(path.join(ROOT, src), path.join(DIST, dest));
  }
  fs.cpSync(path.join(ROOT, "_locales"), path.join(DIST, "_locales"), { recursive: true });
  const iconsDir = path.join(ROOT, "icons");
  if (fs.existsSync(iconsDir)) {
    for (const file of fs.readdirSync(iconsDir)) {
      if (file.endsWith(".png")) {
        copyFile(path.join(iconsDir, file), path.join(DIST, "icons", file));
      }
    }
  }
}

function verifyDist(manifest) {
  const required = [
    "manifest.json",
    `_locales/${manifest.default_locale}/messages.json`,
    "_locales/en_US/messages.json",
    manifest.background.service_worker,
    manifest.side_panel.default_path,
    "sidepanel/sidepanel.css",
    "sidepanel/sidepanel.js",
    "content/extractor.js",
    "content/area-capture.js",
    "content/gleam-bridge.js",
    "offscreen/offscreen.html",
    "offscreen/converter.js",
    ...Object.values(manifest.icons || {}),
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(DIST, rel)));
  if (missing.length) {
    throw new Error(`Extension dist missing required files: ${missing.join(", ")}`);
  }
}

// ---- Zero-dependency standard ZIP creator ----

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC32_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function walkFiles(dir, baseDir = dir) {
  const list = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      list.push(...walkFiles(full, baseDir));
    } else {
      list.push({
        fullPath: full,
        zipPath: path.relative(baseDir, full).split(path.sep).join("/"),
      });
    }
  }
  return list.sort((a, b) => a.zipPath.localeCompare(b.zipPath));
}

function writeZipFromDir(sourceDir, outZipPath) {
  const files = walkFiles(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file.fullPath);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const nameBuf = Buffer.from(file.zipPath, "utf8");
    const checksum = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central dir signature
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  ensureDir(path.dirname(outZipPath));
  fs.writeFileSync(outZipPath, Buffer.concat([...localParts, centralDir, eocd]));
}

async function main() {
  fs.rmSync(DIST, { recursive: true, force: true });
  ensureDir(DIST);
  const manifest = buildManifest();
  await bundleScripts();
  copyStaticAssets();
  verifyDist(manifest);
  console.log(`[extension-build] Built v${manifest.version} -> ${path.relative(process.cwd(), DIST)}`);

  if (process.argv.includes("--zip")) {
    const zipPath = path.join(PACKAGE_DIR, `gleam-star-collector-v${manifest.version}.zip`);
    writeZipFromDir(DIST, zipPath);
    console.log(`[extension-build] Packaged ZIP -> ${path.relative(process.cwd(), zipPath)}`);
  }
}

main().catch((error) => {
  console.error("[extension-build] Failed:", error);
  process.exitCode = 1;
});
