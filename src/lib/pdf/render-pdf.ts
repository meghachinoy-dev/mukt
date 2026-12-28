import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

let cachedFontCss: string | null = null;

/**
 * Loads bundled Anek Latin and Anek Devanagari WOFF2 fonts as data URIs so
 * Headless Chromium shapes Hindi conjuncts identically completely offline.
 */
export function getEmbeddedAnekFontCss(): string {
  if (cachedFontCss !== null) return cachedFontCss;
  const fontsDir = path.resolve(process.cwd(), "public/fonts");
  const loadB64 = (fname: string) => {
    const p = path.join(fontsDir, fname);
    if (!fs.existsSync(p)) return null;
    return fs.readFileSync(p).toString("base64");
  };

  const parts: string[] = [];
  const latin = loadB64("anek-latin-latin.woff2");
  const deva = loadB64("anek-devanagari-devanagari.woff2");
  if (latin) {
    parts.push(`
      @font-face {
        font-family: 'Anek Latin';
        font-style: normal;
        font-weight: 100 800;
        src: url(data:font/woff2;base64,${latin}) format('woff2');
      }
    `);
  }
  if (deva) {
    parts.push(`
      @font-face {
        font-family: 'Anek Devanagari';
        font-style: normal;
        font-weight: 100 800;
        src: url(data:font/woff2;base64,${deva}) format('woff2');
      }
    `);
  }
  cachedFontCss = parts.join("\n");
  return cachedFontCss;
}

export function resolveChromeExecutable(): string {
  const candidates = [
    process.env.CHROME_EXECUTABLE,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return "/usr/bin/google-chrome";
}

/**
 * Renders self-contained HTML into an A4 PDF buffer using Headless Chromium.
 * Guarantees crisp Devanagari conjunct shaping for Hindi & bilingual documents.
 */
export async function renderHtmlToPdf(html: string): Promise<Buffer> {
  const browser = await chromium.launch({
    executablePath: resolveChromeExecutable(),
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(async () => {
      if (document.fonts) await document.fonts.ready;
    });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "14mm", right: "14mm", bottom: "14mm", left: "14mm" },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}

export function escapeHtml(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
