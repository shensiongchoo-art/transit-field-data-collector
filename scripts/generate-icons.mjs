import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const assets = fileURLToPath(new URL("../assets/", import.meta.url));

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function color(hex, alpha = 255) {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
    alpha,
  ];
}

function makeIcon(size, { maskable = false } = {}) {
  const pixels = new Uint8Array(size * size * 4);
  const setPixel = (x, y, rgba) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    pixels.set(rgba, (Math.trunc(y) * size + Math.trunc(x)) * 4);
  };
  const fillCircle = (cx, cy, radius, rgba) => {
    for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y += 1) {
      for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x += 1) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) setPixel(x, y, rgba);
      }
    }
  };
  const fillLine = (x1, y1, x2, y2, width, rgba) => {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
    for (let step = 0; step <= steps; step += 1) {
      const ratio = steps ? step / steps : 0;
      fillCircle(x1 + (x2 - x1) * ratio, y1 + (y2 - y1) * ratio, width / 2, rgba);
    }
  };

  const navy = color("#12343b");
  const teal = color("#1d5962");
  const mint = color("#76d7c4");
  const white = color("#f4f7f8");
  const radius = maskable ? size : size * .203;
  const center = (size - 1) / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let inside = true;
      if (!maskable) {
        const clampedX = Math.max(radius, Math.min(size - radius, x));
        const clampedY = Math.max(radius, Math.min(size - radius, y));
        inside = (x - clampedX) ** 2 + (y - clampedY) ** 2 <= radius ** 2;
      }
      if (!inside) continue;
      const mix = (x + y) / (size * 2);
      setPixel(x, y, [
        Math.round(teal[0] * (1 - mix) + navy[0] * mix),
        Math.round(teal[1] * (1 - mix) + navy[1] * mix),
        Math.round(teal[2] * (1 - mix) + navy[2] * mix),
        255,
      ]);
    }
  }
  if (maskable) fillCircle(center, center, size * .375, teal);

  const scale = size / 512;
  const ys = (maskable ? [188, 256, 324] : [162, 256, 350]).map((value) => value * scale);
  const xStart = (maskable ? 152 : 132) * scale;
  const xEnd = (maskable ? 360 : 380) * scale;
  for (const y of ys) fillLine(xStart, y, xEnd, y, (maskable ? 22 : 24) * scale, mint);
  const stops = maskable
    ? [[180, 188], [332, 256], [218, 324]]
    : [[160, 162], [352, 256], [208, 350]];
  for (const [x, y] of stops) {
    fillCircle(x * scale, y * scale, (maskable ? 36 : 42) * scale, navy);
    fillCircle(x * scale, y * scale, (maskable ? 31 : 36) * scale, white);
  }

  const scanlines = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    scanlines[rowStart] = 0;
    scanlines.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), rowStart + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(scanlines, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

writeFileSync(`${assets}icon-192.png`, makeIcon(192));
writeFileSync(`${assets}icon-512.png`, makeIcon(512));
writeFileSync(`${assets}maskable-512.png`, makeIcon(512, { maskable: true }));
console.log("Generated 192px and 512px PWA icons.");
