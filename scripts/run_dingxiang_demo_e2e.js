const fs = require("fs");
const path = require("path");
const { chromium } = require("@playwright/test");

const baseUrl = (process.env.HUB_URL || "http://127.0.0.1:8798").replace(/\/$/, "");
const outputDir = path.resolve(process.env.DEMO_OUTPUT_DIR || "artifacts/audit/demo-e2e");
const headless = process.env.HEADLESS !== "0";
const recordVideo = process.env.RECORD_VIDEO !== "0";
const timeout = Number(process.env.DEMO_TIMEOUT_MS || 90000);

function now() {
  return new Date().toISOString();
}

async function waitForApi(page, predicate, label) {
  const deadline = Date.now() + timeout;
  let lastPayload = null;
  while (Date.now() < deadline) {
    const response = await page.request.get(`${baseUrl}${predicate.path}`);
    if (response.ok()) {
      lastPayload = await response.json();
      if (predicate.test(lastPayload)) return lastPayload;
    }
    await page.waitForTimeout(500);
  }
  throw new Error(`${label}: timed out; last payload=${JSON.stringify(lastPayload).slice(0, 1000)}`);
}

async function submitSelectedFeedback(page, note) {
  await page.locator('[data-feedback-field="accuracy"]').selectOption("accurate");
  await page.locator('[data-feedback-field="action_taken"]').selectOption("true");
  await page.locator('[data-feedback-field="observed_improvement_minutes"]').selectOption("10");
  await page.locator('[data-feedback-field="outcome_type"]').selectOption("crowd_relief");
  await page.locator('[data-feedback-field="operator_note"]').fill(note);
  const ackResponse = page.waitForResponse(
    (response) => response.url().endsWith("/api/device/ack") && response.request().method() === "POST",
    { timeout },
  );
  await page.locator("#submitFeedbackAckButton").click();
  const response = await ackResponse;
  if (!response.ok()) throw new Error(`feedback ACK failed: HTTP ${response.status()}`);
  return response.json();
}

async function main() {
  fs.mkdirSync(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    ...(recordVideo ? { recordVideo: { dir: outputDir, size: { width: 1920, height: 1080 } } } : {}),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);

  const evidence = {
    started_at: now(),
    base_url: baseUrl,
    steps: [],
    api_calls: [],
    console: [],
    page_errors: [],
  };
  page.on("console", (message) => evidence.console.push({ time: now(), type: message.type(), text: message.text() }));
  page.on("pageerror", (error) => evidence.page_errors.push({ time: now(), message: error.message }));
  page.on("response", (response) => {
    if (response.url().startsWith(`${baseUrl}/api/`)) {
      evidence.api_calls.push({
        time: now(),
        method: response.request().method(),
        path: new URL(response.url()).pathname + new URL(response.url()).search,
        status: response.status(),
      });
    }
  });

  try {
    await page.goto(`${baseUrl}/agent-console`, { waitUntil: "domcontentloaded" });
    await page.locator(".dx-showcase-page.active").waitFor();
    await page.locator("#homeLearningMetrics .dx-overlay-metric").first().waitFor();
    await page.locator("#diningPredictionBody").filter({ hasText: "建议" }).waitFor();
    await page.screenshot({ path: path.join(outputDir, "01-home.png") });
    evidence.steps.push({ step: "首页", status: "passed", time: now() });

    await page.getByRole("button", { name: "进入运行监测" }).click();
    await page.locator(".dx-monitor-page.active").waitFor();
    await page.locator('[data-space-id="demo_campus_gate_stop"]').first().click();
    await page.locator("#videoIntervalInput").fill("1");
    await page.locator("#videoMaxFramesInput").fill("3");
    await page.locator("#videoAgentModeSelect").selectOption("state_change");
    // The bundled video has a pedestrian-only first frame. Rain + the second
    // medium-queue frame satisfies the repository's virtual-command gate.
    await page.locator("#demoMultimodalInput").check();
    await page.locator("#weatherConditionSelect").selectOption("rain");
    await page.locator("#temperatureInput").fill("29");
    await page.locator("#humidityInput").fill("78");
    const startResponse = page.waitForResponse(
      (response) => response.url().endsWith("/api/micro-scene/video-session/start") && response.request().method() === "POST",
      { timeout },
    );
    await page.locator("#startVideoSessionButton").click();
    if (!(await startResponse).ok()) throw new Error("video session did not start");
    await waitForApi(
      page,
      { path: "/api/micro-scene/video-session/status", test: (payload) => ["finished", "stopped"].includes(payload.current?.status) },
      "video session completion",
    );
    await waitForApi(
      page,
      { path: "/api/commands/history?limit=100", test: (payload) => payload.commands?.some((item) => item.space_id === "demo_campus_gate_stop" && String(item.target_id).startsWith("virtual_")) },
      "gate virtual DeviceCommand",
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".dx-monitor-page.active").waitFor();
    await page.screenshot({ path: path.join(outputDir, "02-gate-monitor-after-video.png") });
    evidence.steps.push({ step: "校门视频→Agent→DeviceCommand", status: "passed", time: now() });

    await page.goto(`${baseUrl}/virtual-device`, { waitUntil: "domcontentloaded" });
    await page.locator(".dx-command-card.pending").first().waitFor();
    await page.locator(".dx-command-card.pending").first().click();
    const gateFeedback = await submitSelectedFeedback(page, "E2E 校门场景确认：提示准确，已采取行动。");
    await page.screenshot({ path: path.join(outputDir, "03-gate-feedback.png") });
    evidence.steps.push({ step: "虚拟设备 ACK + feedback", status: "passed", ack: gateFeedback.ack, time: now() });

    await page.goto(`${baseUrl}/agent-console/monitor`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-space-id="dining_hall_shared_space"]').click();
    await page.locator("#dispatchDiningPredictionButton").waitFor();
    const dispatchResponse = page.waitForResponse(
      (response) => response.url().endsWith("/api/dingxiang/prediction/dining-space/dispatch") && response.request().method() === "POST",
      { timeout },
    );
    await page.locator("#dispatchDiningPredictionButton").click();
    const dispatch = await dispatchResponse;
    if (!dispatch.ok()) throw new Error(`dining dispatch failed: HTTP ${dispatch.status()}`);
    await page.locator("#diningDispatchStatus").filter({ hasText: /已生成|已下发/ }).waitFor();
    await page.screenshot({ path: path.join(outputDir, "04-dining-advice.png") });
    evidence.steps.push({ step: "食堂预测→行动建议", status: "passed", response: await dispatch.json(), time: now() });

    await page.goto(`${baseUrl}/virtual-device`, { waitUntil: "domcontentloaded" });
    const diningCard = page.locator(".dx-command-card.pending").filter({ hasText: "食堂共享区" }).first();
    await diningCard.waitFor();
    await diningCard.click();
    const diningFeedback = await submitSelectedFeedback(page, "E2E 食堂场景确认：已接收空间切换建议。");
    await page.screenshot({ path: path.join(outputDir, "05-dining-feedback.png") });
    evidence.steps.push({ step: "食堂设备确认", status: "passed", ack: diningFeedback.ack, time: now() });
  } catch (error) {
    evidence.steps.push({ step: "E2E", status: "failed", error: error.message, time: now() });
    await page.screenshot({ path: path.join(outputDir, "failure.png"), fullPage: true }).catch(() => {});
    throw error;
  } finally {
    evidence.finished_at = now();
    await context.close();
    await browser.close();
    fs.writeFileSync(path.join(outputDir, "evidence.json"), JSON.stringify(evidence, null, 2));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
