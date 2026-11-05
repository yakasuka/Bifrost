/**
 * BIFROST icon set — derived from the Yggdrasil rainbow-sheep artwork.
 *
 * Source: resources/icons/bifrost-source.png (512×512 RGBA, from
 *         Documents/Github/yggdrasil/assets/favicon.png)
 *
 * Pure Node built-ins only (PNG decode → box-filter resize → PNG/ICO encode),
 * so the whole set can be rebuilt on any machine: npm run icon
 *
 *   bifrost.png                       512×512, mac/linux + preview
 *   bifrost.ico                      16…256 multi-size, Windows app/exe icon
 *   tray.png      / tray@2x.png      16 / 32, connected (full colour)
 *   tray-idle.png / tray-idle@2x.png 16 / 32, disconnected (muted)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'resources', 'icons');
const sourceFile = path.join(outDir, 'bifrost-source.png');
fs.mkdirSync(outDir, { recursive: true });
if (!fs.existsSync(sourceFile)) {
  throw new Error('缺少源图 resources/icons/bifrost-source.png（Yggdrasil favicon.png）');
}
const sourceBuf = fs.readFileSync(sourceFile);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- PNG decode (8-bit, non-interlaced, all common colour types) ----------
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
function decodePng(buf) {
  const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('源文件不是 PNG');
  let off = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  let palette = null, transparency = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const name = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (name === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      depth = data[8]; type = data[9]; interlace = data[12];
    } else if (name === 'IDAT') idat.push(data);
    else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') transparency = data;
    else if (name === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || interlace !== 0) throw new Error('源图需为 8-bit 非隔行 PNG');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels) throw new Error('不支持的 PNG 颜色类型 ' + type);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const rows = Buffer.alloc(stride * h);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[p++];
    const line = raw.subarray(p, p + stride);
    p += stride;
    const cur = rows.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? rows.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += Math.floor((a + b) / 2);
      else if (filter === 4) v += paeth(a, b, c);
      else if (filter !== 0) throw new Error('未知 PNG filter ' + filter);
      cur[x] = v & 255;
    }
  }

  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = y * stride + x * channels;
      const d = (y * w + x) * 4;
      if (type === 6) {
        rgba[d] = rows[s]; rgba[d + 1] = rows[s + 1];
        rgba[d + 2] = rows[s + 2]; rgba[d + 3] = rows[s + 3];
      } else if (type === 2) {
        rgba[d] = rows[s]; rgba[d + 1] = rows[s + 1];
        rgba[d + 2] = rows[s + 2]; rgba[d + 3] = 255;
      } else if (type === 0) {
        rgba[d] = rgba[d + 1] = rgba[d + 2] = rows[s]; rgba[d + 3] = 255;
      } else if (type === 4) {
        rgba[d] = rgba[d + 1] = rgba[d + 2] = rows[s]; rgba[d + 3] = rows[s + 1];
      } else { // palette
        const idx = rows[s];
        rgba[d] = palette[idx * 3] || 0;
        rgba[d + 1] = palette[idx * 3 + 1] || 0;
        rgba[d + 2] = palette[idx * 3 + 2] || 0;
        rgba[d + 3] = transparency && idx < transparency.length ? transparency[idx] : 255;
      }
    }
  }
  return { w, h, rgba };
}

/** Area averaging in premultiplied alpha — no dark fringes on transparent corners. */
function resize(src, tw, th) {
  const out = Buffer.alloc(tw * th * 4);
  const sx = src.w / tw, sy = src.h / th;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * sx));
      const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sy));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < src.h; yy++) {
        for (let xx = x0; xx < x1 && xx < src.w; xx++) {
          const i = (yy * src.w + xx) * 4;
          const alpha = src.rgba[i + 3] / 255;
          r += src.rgba[i] * alpha;
          g += src.rgba[i + 1] * alpha;
          b += src.rgba[i + 2] * alpha;
          a += alpha;
          n++;
        }
      }
      const d = (y * tw + x) * 4;
      if (a > 0) {
        out[d] = Math.round(clamp(r / a, 0, 255));
        out[d + 1] = Math.round(clamp(g / a, 0, 255));
        out[d + 2] = Math.round(clamp(b / a, 0, 255));
      }
      out[d + 3] = Math.round(clamp(a / Math.max(1, n), 0, 1) * 255);
    }
  }
  return { w: tw, h: th, rgba: out };
}

/** Muted tray state while no session is active. */
function desaturate(img, keep = 0.12, alphaScale = 0.78) {
  const rgba = Buffer.from(img.rgba);
  for (let i = 0; i < rgba.length; i += 4) {
    const l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    rgba[i] = Math.round(l + (rgba[i] - l) * keep);
    rgba[i + 1] = Math.round(l + (rgba[i + 1] - l) * keep);
    rgba[i + 2] = Math.round(l + (rgba[i + 2] - l) * keep);
    rgba[i + 3] = Math.round(rgba[i + 3] * alphaScale);
  }
  return { w: img.w, h: img.h, rgba };
}

// ---------- PNG encode ----------
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return (~c) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function makePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- ICO (32bpp BGRA DIB, bottom-up, with AND mask) ----------
function dib(size, rgba) {
  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      const dst = ((size - 1 - y) * size + x) * 4;
      xor[dst] = rgba[src + 2];
      xor[dst + 1] = rgba[src + 1];
      xor[dst + 2] = rgba[src];
      xor[dst + 3] = rgba[src + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const and = Buffer.alloc(maskRow * size, 0); // alpha lives in the XOR data
  const info = Buffer.alloc(40);
  info.writeUInt32LE(40, 0);
  info.writeInt32LE(size, 4);
  info.writeInt32LE(size * 2, 8);
  info.writeUInt16LE(1, 12);
  info.writeUInt16LE(32, 14);
  info.writeUInt32LE(0, 16);
  info.writeUInt32LE(xor.length + and.length, 20);
  return Buffer.concat([info, xor, and]);
}
function makeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [], payloads = [];
  let offset = 6 + 16 * images.length;
  for (const { size, rgba } of images) {
    const image = dib(size, rgba);
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(image.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += image.length;
    entries.push(e);
    payloads.push(image);
  }
  return Buffer.concat([header, ...entries, ...payloads]);
}

// ---------- output ----------
const source = decodePng(sourceBuf);
if (source.w !== source.h) throw new Error('源图应为正方形');
const write = (name, buf) => {
  fs.writeFileSync(path.join(outDir, name), buf);
  console.log('  ' + name.padEnd(22) + buf.length + ' bytes');
};
console.log(`BIFROST 图标（源图 ${source.w}×${source.h}，Yggdrasil 彩虹小羊）：`);
write('bifrost.png', sourceBuf); // keep the full-resolution artwork for mac/linux/preview

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
write('bifrost.ico', makeIco(icoSizes.map((size) => ({ size, rgba: resize(source, size, size).rgba }))));

for (const [prefix, transform] of [['tray', null], ['tray-idle', desaturate]]) {
  for (const [suffix, size] of [['', 16], ['@2x', 32]]) {
    let img = resize(source, size, size);
    if (transform) img = transform(img);
    write(prefix + suffix + '.png', makePng(size, size, img.rgba));
  }
}

// ---------- contact sheet: app icon + tray icons on light / dark bars ----------
function nearest(img, target) {
  const rgba = Buffer.alloc(target * target * 4);
  for (let y = 0; y < target; y++) {
    for (let x = 0; x < target; x++) {
      const sx = Math.floor(x * img.w / target), sy = Math.floor(y * img.h / target);
      img.rgba.copy(rgba, (y * target + x) * 4, (sy * img.w + sx) * 4, (sy * img.w + sx) * 4 + 4);
    }
  }
  return { w: target, h: target, rgba };
}
const PW = 920, PH = 420;
const sheet = Buffer.alloc(PW * PH * 4);
const fill = (y0, h, color) => {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = 0; x < PW; x++) {
      const d = (y * PW + x) * 4;
      sheet[d] = color[0]; sheet[d + 1] = color[1]; sheet[d + 2] = color[2]; sheet[d + 3] = 255;
    }
  }
};
fill(0, 210, [245, 245, 247]);       // light desktop / light taskbar
fill(210, 210, [28, 28, 30]);        // dark taskbar
const blit = (img, dx, dy) => {
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const s = (y * img.w + x) * 4;
      const d = ((dy + y) * PW + dx + x) * 4;
      const a = img.rgba[s + 3] / 255;
      for (let c = 0; c < 3; c++) sheet[d + c] = Math.round(sheet[d + c] * (1 - a) + img.rgba[s + c] * a);
      sheet[d + 3] = 255;
    }
  }
};
blit(resize(source, 180, 180), 24, 15);
['tray.png', 'tray@2x.png', 'tray-idle.png', 'tray-idle@2x.png'].forEach((name, i) => {
  const img = nearest(decodePng(fs.readFileSync(path.join(outDir, name))), 112);
  const x = 250 + i * 160;
  blit(img, x, 30);   // light
  blit(img, x, 236);  // dark
});
const previewPath = path.join(root, 'dist-out', 'icon-preview.png');
fs.mkdirSync(path.dirname(previewPath), { recursive: true });
fs.writeFileSync(previewPath, makePng(PW, PH, sheet));
console.log('  预览图               dist-out/icon-preview.png');

console.log('输出目录：resources/icons/');
