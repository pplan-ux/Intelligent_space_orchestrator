const fs = require("fs");
const path = require("path");
const { chromium } = require("@playwright/test");

const baseUrl = (process.env.HUB_URL || "http://127.0.0.1:8798").replace(/\/$/, "");
const outputDir = path.resolve("artifacts/ui");

async function waitForShowcase(page) {
  await page.goto(`${baseUrl}/agent-console`, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForSelector(".dx-showcase-page.active", { timeout: 15000 });
  await page.waitForFunction(() => {
    const image = document.querySelector(".dx-showcase-bg-image");
    return image && image.complete && image.naturalWidth > 0;
  }, { timeout: 15000 });
  await page.waitForFunction(() => {
    const metrics = document.querySelectorAll("#homeLearningMetrics .dx-overlay-metric");
    const dining = document.querySelector("#homeDiningPrediction");
    return metrics.length === 4 && dining && dining.textContent.trim().length > 0;
  }, { timeout: 15000 });
  await page.waitForTimeout(800);
}

async function assertNoOverflow(page, label, { vertical = true } = {}) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  if (overflow.scrollWidth > overflow.width) {
    throw new Error(`${label} horizontal overflow: ${overflow.scrollWidth} > ${overflow.width}`);
  }
  if (vertical && overflow.scrollHeight > overflow.height + 2) {
    throw new Error(`${label} vertical overflow: ${overflow.scrollHeight} > ${overflow.height}`);
  }
}

async function assertShowcaseLayout(page, viewport) {
  const layout = await page.evaluate(() => {
    const box = (selector) => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
      };
    };
    const hero = box(".dx-showcase-hero");
    const metrics = box("#homeLearningMetrics");
    const dining = box("#homeDiningPrediction");
    const title = box(".dx-showcase-hero h1");
    return { hero, metrics, dining, title };
  });

  const heroCenterRatio = layout.title.centerX / viewport.width;
  if (heroCenterRatio < 0.45 || heroCenterRatio > 0.55) {
    throw new Error(`Hero title is not centered: ratio ${heroCenterRatio.toFixed(3)}`);
  }
  if (layout.metrics.left < viewport.width * 0.04 || layout.metrics.right > viewport.width * 0.57) {
    throw new Error("Metrics overlay is outside the expected left bottom dashboard region");
  }
  if (layout.metrics.top < viewport.height * 0.72 || layout.metrics.bottom > viewport.height * 0.94) {
    throw new Error("Metrics overlay is outside the expected vertical dashboard region");
  }
  if (layout.dining.left < viewport.width * 0.53 || layout.dining.right > viewport.width * 0.95) {
    throw new Error("Dining overlay is outside the expected right bottom dashboard region");
  }
  if (layout.dining.top < viewport.height * 0.72 || layout.dining.bottom > viewport.height * 0.94) {
    throw new Error("Dining overlay is outside the expected vertical dashboard region");
  }
}

async function screenshot(page, file) {
  const outputPath = path.join(outputDir, file);
  await page.screenshot({ path: outputPath, fullPage: false });
  return outputPath;
}

async function capture() {
  fs.mkdirSync(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const results = [];

  for (const viewport of [{ width: 1920, height: 1080, file: "showcase-home-1920.png" }, { width: 1366, height: 768, file: "showcase-home-1366.png" }]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await waitForShowcase(page);
    await assertNoOverflow(page, `showcase ${viewport.width}x${viewport.height}`);
    await assertShowcaseLayout(page, viewport);
    results.push(await screenshot(page, viewport.file));
  }

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`${baseUrl}/agent-console/monitor`, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForSelector(".dx-monitor-page.active", { timeout: 15000 });
  await assertNoOverflow(page, "monitor", { vertical: false });
  results.push(await screenshot(page, "monitor-after-showcase.png"));

  await page.goto(`${baseUrl}/virtual-device`, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForSelector("body", { timeout: 15000 });
  await assertNoOverflow(page, "virtual-device", { vertical: false });
  results.push(await screenshot(page, "virtual-device-after-showcase.png"));

  await browser.close();
  console.log(results.join("\n"));
}

capture().catch((error) => {
  console.error(error);
  process.exit(1);
});
