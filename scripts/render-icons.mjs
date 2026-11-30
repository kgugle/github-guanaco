import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const svg = await readFile(
  new URL("../assets/guanaco.svg", import.meta.url),
  "utf8",
);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  for (const size of [16, 32, 48, 128, 256]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    const file =
      size === 256 ? "../assets/guanaco.png" : `../extension/icons/${size}.png`;
    await page.screenshot({
      path: new URL(file, import.meta.url).pathname,
      omitBackground: true,
    });
  }
} finally {
  await browser.close();
}
