// Reproducibly generates LessonFlow extension icons and macOS AppIcon.appiconset PNGs.
// Zero external npm dependencies: renders a crisp 1024x1024 RGBA PNG and scales cleanly via sips.
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { deflateSync } from "node:zlib";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdTriangle(px, py, x0, y0, x1, y1, x2, y2) {
  const e0x = x1 - x0, e0y = y1 - y0;
  const e1x = x2 - x1, e1y = y2 - y1;
  const e2x = x0 - x2, e2y = y0 - y2;
  const v0x = px - x0, v0y = py - y0;
  const v1x = px - x1, v1y = py - y1;
  const v2x = px - x2, v2y = py - y2;
  const clamp01 = (t) => Math.max(0, Math.min(1, t));
  const pq0x = v0x - e0x * clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
  const pq0y = v0y - e0y * clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
  const pq1x = v1x - e1x * clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
  const pq1y = v1y - e1y * clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
  const pq2x = v2x - e2x * clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));
  const pq2y = v2y - e2y * clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));
  const s = Math.sign(e0x * e2y - e0y * e2x);
  const d0 = pq0x * pq0x + pq0y * pq0y;
  const d1 = pq1x * pq1x + pq1y * pq1y;
  const d2 = pq2x * pq2x + pq2y * pq2y;
  const s0 = s * (v0x * e0y - v0y * e0x);
  const s1 = s * (v1x * e1y - v1y * e1x);
  const s2 = s * (v2x * e2y - v2y * e2x);
  const dist = Math.sqrt(Math.min(d0, d1, d2));
  return Math.min(s0, s1, s2) >= 0 ? -dist : dist;
}

function blendPixel(buf, idx, r, g, b, a) {
  if (a <= 0) return;
  const sa = Math.min(1, a);
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((g * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((b * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function renderMasterIcon(size = 1024) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.08;
  const cx = size / 2;
  const cy = size / 2;
  const half = size / 2 - pad;
  const radius = size * 0.21;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dBg = sdRoundedRect(x + 0.5, y + 0.5, cx, cy, half, half, radius);
      if (dBg < 1.5) {
        const cov = Math.max(0, Math.min(1, 0.5 - dBg));
        const t = (x + y) / (2 * size);
        // Deep emerald-teal macOS gradient
        const r = Math.round(13 + 12 * t);
        const g = Math.round(92 + 54 * (1 - t * 0.65));
        const b = Math.round(80 + 44 * (1 - t * 0.5));
        blendPixel(buf, idx, r, g, b, cov);

        // Subtle top inner sheen
        const sheen = Math.max(0, 1 - y / (size * 0.55)) * 0.12 * cov;
        blendPixel(buf, idx, 255, 255, 255, sheen);

        // Inner crisp border highlight
        if (Math.abs(dBg + 2.5) < 2.0) {
          blendPixel(buf, idx, 180, 240, 224, 0.28 * cov);
        }
      }

      // Three ordered lesson-flow bars on left + play chevron on right (represents LessonFlow sequence)
      const bars = [
        { cx: size * 0.34, cy: size * 0.34, hw: size * 0.14, hh: size * 0.042, alpha: 0.96 },
        { cx: size * 0.37, cy: size * 0.50, hw: size * 0.17, hh: size * 0.042, alpha: 0.88 },
        { cx: size * 0.32, cy: size * 0.66, hw: size * 0.12, hh: size * 0.042, alpha: 0.72 },
      ];
      for (const bar of bars) {
        const d = sdRoundedRect(x + 0.5, y + 0.5, bar.cx, bar.cy, bar.hw, bar.hh, bar.hh);
        if (d < 1.5) {
          blendPixel(buf, idx, 244, 252, 249, Math.max(0, Math.min(1, 0.5 - d)) * bar.alpha);
        }
      }

      // Play / flow arrow badge on right
      const dTri = sdTriangle(
        x + 0.5,
        y + 0.5,
        size * 0.59,
        size * 0.34,
        size * 0.59,
        size * 0.66,
        size * 0.80,
        size * 0.50,
      ) - size * 0.022;
      if (dTri < 1.5) {
        blendPixel(buf, idx, 165, 243, 220, Math.max(0, Math.min(1, 0.5 - dTri)) * 0.98);
      }
    }
  }
  return encodePng(size, size, buf);
}

const extImgDir = new URL("../resources/images/", import.meta.url);
const appIconDir = new URL(
  "../macos-host/Assets.xcassets/AppIcon.appiconset/",
  import.meta.url,
);
const xcassetsDir = new URL("../macos-host/Assets.xcassets/", import.meta.url);

mkdirSync(extImgDir, { recursive: true });
mkdirSync(appIconDir, { recursive: true });

const masterPath = new URL("icon_512x512@2x.png", appIconDir).pathname;
writeFileSync(masterPath, renderMasterIcon(1024));

function resizeTo(px, outPath) {
  if (px === 1024) return;
  execFileSync("sips", ["-z", String(px), String(px), masterPath, "--out", outPath], {
    stdio: "ignore",
  });
}

// Extension icons referenced in manifest.json
for (const px of [16, 32, 48, 64, 96, 128, 256, 512]) {
  resizeTo(px, new URL(`icon-${px}.png`, extImgDir).pathname);
}

// macOS AppIcon.appiconset
const appIconEntries = [
  { size: "16x16", scale: "1x", px: 16, filename: "icon_16x16.png" },
  { size: "16x16", scale: "2x", px: 32, filename: "icon_16x16@2x.png" },
  { size: "32x32", scale: "1x", px: 32, filename: "icon_32x32.png" },
  { size: "32x32", scale: "2x", px: 64, filename: "icon_32x32@2x.png" },
  { size: "128x128", scale: "1x", px: 128, filename: "icon_128x128.png" },
  { size: "128x128", scale: "2x", px: 256, filename: "icon_128x128@2x.png" },
  { size: "256x256", scale: "1x", px: 256, filename: "icon_256x256.png" },
  { size: "256x256", scale: "2x", px: 512, filename: "icon_256x256@2x.png" },
  { size: "512x512", scale: "1x", px: 512, filename: "icon_512x512.png" },
  { size: "512x512", scale: "2x", px: 1024, filename: "icon_512x512@2x.png" },
];

for (const entry of appIconEntries) {
  resizeTo(entry.px, new URL(entry.filename, appIconDir).pathname);
}

writeFileSync(
  new URL("Contents.json", xcassetsDir),
  JSON.stringify({ info: { author: "xcode", version: 1 } }, null, 2) + "\n",
);
writeFileSync(
  new URL("Contents.json", appIconDir),
  JSON.stringify(
    {
      images: appIconEntries.map(({ size, scale, filename }) => ({
        filename,
        idiom: "mac",
        scale,
        size,
      })),
      info: { author: "xcode", version: 1 },
    },
    null,
    2,
  ) + "\n",
);

console.log("Generated extension icons and macOS AppIcon.appiconset.");
