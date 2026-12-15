// Renders the PWA / Home Screen icons in public/ from the same glyph as
// public/favicon.svg. Icons are full-bleed squares (iOS and Android apply
// their own corner mask); the glyph sits well inside the maskable safe zone.
//
//   CHROMIUM_PATH=/path/to/chrome node scripts/render-icons.mjs
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const svg = (size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">` +
  `<rect width="32" height="32" fill="#10161D"/>` +
  `<path d="M9.5 21.5V10.5l6.5 6.5 6.5-6.5v11" fill="none" stroke="#2CC2B0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const targets = [
  ["apple-touch-icon.png", 180],
  ["icons/icon-192.png", 192],
  ["icons/icon-512.png", 512],
  ["icons/icon-maskable-512.png", 512],
];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage();
for (const [name, size] of targets) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:#10161D">${svg(size)}</body></html>`);
  await page.locator("svg").screenshot({ path: join(pub, name) });
  console.log(`wrote public/${name}`);
}
await browser.close();
