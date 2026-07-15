const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const DEFAULT_ROBOT_BASE_URL = "http://127.0.0.1:8731";
const DEFAULT_SPRAY_GATEWAY_URL = "http://192.168.1.50:22001";
const DEFAULT_SMART_PLUG_IP = "192.168.1.156";
const DEFAULT_PLUG_TCP_ENDPOINT = "192.168.1.50:8798";
const GATE_CAMPUS_SPACE_ID = "demo_campus_gate_stop";
const DINING_CAMPUS_SPACE_ID = "dining_hall_shared_space";
const DINING_DEMO_PROFILE = "space_switch_evening";
const DINING_PREDICTION_URL = `/api/dingxiang/prediction/dining-space?horizon_minutes=30&demo_profile=${DINING_DEMO_PROFILE}`;
const ACTIVE_CAMPUS_SPACE_ID = GATE_CAMPUS_SPACE_ID;
const VIRTUAL_TARGET_PREFIX = "virtual_";
const VIRTUAL_OUTPUT_CATEGORY = "virtual_micro_scene";
const DEFAULT_VIDEO_PATH = "tools/micro_scene_sensor/input_videos/demo.mp4";
const HOME_CAMPUS_POINTS = [
  { space_id: "demo_campus_gate_stop", site_name: "校门口候车点", status: "active", semantic_focus: "校门候车 / 人车秩序", x: 18, y: 68 },
  { space_id: "shuttle_bus_stop", site_name: "校园巴士站", status: "planned", semantic_focus: "校园接驳 / 排队压力", x: 39, y: 42 },
  { space_id: "dining_hall_shared_space", site_name: "食堂共享区", status: "prediction_demo", semantic_focus: "座位占用、闲置座位、消费强度、WiFi 人数、空间模式", x: 67, y: 61 },
  { space_id: "library_plaza", site_name: "图书馆前广场", status: "planned", semantic_focus: "广场人流 / 安静秩序", x: 58, y: 26 },
  { space_id: "dorm_road_crossing", site_name: "宿舍区路口", status: "planned", semantic_focus: "夜间通行 / 路口安全", x: 82, y: 36 },
];

const state = {
  page: "monitor",
  activeFrame: "heat",
  turns: [],
  conversation: [],
  worldStates: {},
  commandHistory: [],
  ackHistory: [],
  campusSites: [],
  arbiterStatus: null,
  learningScorecard: null,
  videoSession: null,
  diningPrediction: null,
  selectedMonitorSpaceId: GATE_CAMPUS_SPACE_ID,
  diningDispatch: null,
  ioRegistry: null,
  inputSelection: [],
  outputSelection: [],
  inputLayerFilter: "all",
  outputCategoryFilter: VIRTUAL_OUTPUT_CATEGORY,
  selectedStepId: null,
  busy: false,
};

function cstNow() {
  const now = new Date();
  const cst = new Date(now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000);
  return cst.toISOString().replace("Z", "+08:00");
}

function frameId(prefix) {
  return `${prefix}_${Date.now()}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function baseFrame(kind) {
  return {
    message_type: "scene_semantic_frame",
    frame_id: frameId(`ssf_${kind}`),
    timestamp: cstNow(),
    source_id: "field_semantic_fusion",
    time_window: { aggregation: "rolling", duration_sec: 8 },
    confidence: 0.84,
    priority: 0.62,
  };
}

function buildHeatFrame() {
  return {
    ...baseFrame("heat"),
    source_id: "terminal.thermal_crowd_fusion",
    space_id: "cooling_zone_01",
    scene: {
      situation_id: "heat_cooling_loop",
      summary: "热感上升：温度偏高，人群出现轻微热不适。",
      intent_hint: "cooling_request",
      tags: ["hot", "human_hot", "mood_unhappy", "cooling_request"],
    },
    semantics: {
      environment: { label: "hot", level: "warning", values: { temperature_c: 33.4, humidity: 0.51 }, tags: ["hot"] },
      crowd: { label: "crowded", level: "watch", values: { density: 0.74, person_count: 18 }, tags: ["crowded"] },
      emotion: { label: "uncomfortable", level: "watch", values: { negative_ratio: 0.31 }, tags: ["mood_unhappy"] },
    },
    entities: [{ id: "visitor_group_01", type: "person_group", zone: "cooling_zone_01", attributes: { heat_gesture: true } }],
    events: [{ type: "thermal_discomfort_detected", confidence: 0.88 }],
    affordances: [
      { action: "spray_mist", target_zone: "cooling_zone_01" },
      { action: "deliver_ice_water", target_zone: "cooling_handoff_01" },
    ],
    safety: { level: "normal", robot_speed_limit_mps: 0.25, dry_run: true },
    raw_refs: [
      { terminal_id: "thermal_grid_01", modality: "temperature" },
      { terminal_id: "g1_rgb_camera", modality: "rgb" },
      { terminal_id: "g1_depth_camera", modality: "depth" },
      { terminal_id: "g1_microphone", modality: "audio" },
    ],
    semantic_tags: ["hot", "human_hot", "mood_unhappy", "cooling_request"],
    priority: 0.72,
  };
}

function buildHeatFeedbackFrame() {
  return {
    ...baseFrame("heat_feedback"),
    source_id: "terminal.feedback_fusion",
    space_id: "cooling_zone_01",
    scene: {
      situation_id: "cooling_feedback",
      summary: "清凉联动后热感下降，访客状态回到中性。",
      intent_hint: "observe_and_confirm",
      tags: ["cooling_effect_confirmed", "mood_neutral"],
    },
    semantics: {
      environment: { label: "comfortable", level: "normal", values: { temperature_c: 28.1 }, tags: ["comfortable"] },
      emotion: { label: "neutral", level: "normal", values: { negative_ratio: 0.08 }, tags: ["mood_neutral"] },
    },
    events: [{ type: "cooling_effect_observed", confidence: 0.81 }],
    affordances: [{ action: "observe" }],
    safety: { level: "normal" },
    raw_refs: [{ terminal_id: "g1_ack_perception", modality: "ack" }],
    semantic_tags: ["cooling_effect_confirmed", "mood_neutral"],
    priority: 0.38,
  };
}

function buildMusicFrame() {
  return {
    ...baseFrame("music"),
    source_id: "terminal.soundscape_fusion",
    space_id: "sound_cocktail_zone_01",
    scene: {
      situation_id: "music_cocktail_loop",
      summary: "多维声音活跃且略嘈杂，需要转译为更舒展的音乐层。",
      intent_hint: "music_cocktail",
      tags: ["sound_cocktail", "loud", "lively", "music"],
    },
    semantics: {
      soundscape: { label: "lively_noisy", level: "watch", values: { noise_db: 72.6, tempo_hint_bpm: 92 }, tags: ["loud", "lively"] },
      crowd: { label: "active", level: "normal", values: { person_count: 12 }, tags: ["moderate"] },
      emotion: { label: "mixed", level: "normal", values: { positive_ratio: 0.47 }, tags: ["mood_mixed"] },
    },
    events: [{ type: "sound_cocktail_detected", confidence: 0.86 }],
    affordances: [
      { action: "play_music_mix" },
      { action: "project_sound_wave" },
    ],
    safety: { level: "normal", robot_action_required: false },
    raw_refs: [
      { terminal_id: "ambient_mic_array", modality: "audio" },
      { terminal_id: "g1_microphone", modality: "audio" },
    ],
    semantic_tags: ["sound_cocktail", "loud", "lively", "music"],
    priority: 0.66,
  };
}

function buildMusicFeedbackFrame() {
  return {
    ...baseFrame("music_feedback"),
    source_id: "terminal.sound_feedback_fusion",
    space_id: "sound_cocktail_zone_01",
    scene: {
      situation_id: "music_feedback",
      summary: "声画介入后声场更稳定，空间氛围保持活跃。",
      intent_hint: "observe_and_confirm",
      tags: ["soundscape_balanced", "mood_bright"],
    },
    semantics: {
      soundscape: { label: "balanced", level: "normal", values: { noise_db: 63.2 }, tags: ["quiet_enough"] },
      emotion: { label: "bright", level: "normal", values: { positive_ratio: 0.62 }, tags: ["mood_bright"] },
    },
    events: [{ type: "soundscape_balance_observed", confidence: 0.79 }],
    affordances: [{ action: "observe" }],
    safety: { level: "normal" },
    raw_refs: [{ terminal_id: "speaker_projection_ack", modality: "ack" }],
    semantic_tags: ["soundscape_balanced", "mood_bright"],
    priority: 0.36,
  };
}

function buildFrame(name) {
  if (name === "heat-feedback") return buildHeatFeedbackFrame();
  if (name === "music") return buildMusicFrame();
  if (name === "music-feedback") return buildMusicFeedbackFrame();
  return buildHeatFrame();
}

function routeToPage(pathname = window.location.pathname) {
  if (pathname.endsWith("/input-lab")) return "input-lab";
  if (pathname.endsWith("/output-lab")) return "output-lab";
  if (pathname.endsWith("/monitor")) return "monitor";
  if (pathname.endsWith("/home")) return "home";
  if (pathname === "/agent-console" || pathname === "/console" || pathname === "/agent-console/" || pathname === "/console/") return "home";
  return "monitor";
}

function setPage(page, push = false) {
  state.page = page;
  $$(".page").forEach((pageNode) => pageNode.classList.remove("active"));
  const node = page === "home" ? $("#homePage") : page === "input-lab" ? $("#inputLabPage") : page === "output-lab" ? $("#outputLabPage") : $("#monitorPage");
  node?.classList.add("active");
  $$(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.page === page));
  if (push) {
    const nextPath = page === "home" ? "/agent-console" : page === "input-lab" ? "/agent-console/input-lab" : page === "output-lab" ? "/agent-console/output-lab" : "/agent-console/monitor";
    window.history.pushState({ page }, "", nextPath);
  }
}

function setActiveFrame(name) {
  state.activeFrame = name;
  $$(".preset").forEach((button) => button.classList.toggle("active", button.dataset.frame === name));
  const frame = buildFrame(name);
  if ($("#semanticText")) $("#semanticText").value = frame.scene?.summary || "";
  if ($("#semanticJson")) $("#semanticJson").value = JSON.stringify(frame, null, 2);
}

async function fetchJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json; charset=utf-8" } : {}),
      ...(options.headers || {}),
    },
  });
  const raw = await response.text();
  let payload = {};
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { raw };
    }
  }
  if (!response.ok) {
    throw new Error(payload.error || payload.message || payload.detail || `HTTP ${response.status}`);
  }
  return payload;
}

async function fetchOptionalJson(path, fallback) {
  try {
    return await fetchJson(path);
  } catch {
    return fallback;
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function scrubForDisplay(value) {
  if (Array.isArray(value)) return value.map(scrubForDisplay);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
      const cleanKey = key.replaceAll("hermes", "runtime").replaceAll("Hermes", "Runtime");
      return [cleanKey, scrubForDisplay(child)];
    }));
  }
  if (typeof value === "string") {
    return value
      .replaceAll("Hermes", "中枢运行时")
      .replaceAll("hermes", "runtime");
  }
  return value;
}

function pretty(value) {
  return escapeHtml(JSON.stringify(scrubForDisplay(value ?? {}), null, 2));
}

function clip(value, length = 120) {
  const text = String(value ?? "");
  return text.length > length ? `${text.slice(0, length - 1)}...` : text;
}

function last(list) {
  return list && list.length ? list[list.length - 1] : null;
}

function statusClass(status) {
  const normalized = String(status || "").toLowerCase();
  if (["ok", "received", "complete", "completed", "planned", "sent"].includes(normalized)) return "ok";
  if (["failed", "blocked", "error", "needs_review"].includes(normalized)) return "bad";
  if (["pending", "issued", "running", "timeout", "skipped_fast_layer"].includes(normalized)) return "warn";
  return "muted";
}

function commandType(command) {
  return command?.command?.type || "unknown";
}

function taskIdFor(command) {
  return command?.command?.params?.task_id;
}

function robotBaseUrl() {
  return ($("#robotUrl")?.value || DEFAULT_ROBOT_BASE_URL).trim().replace(/\/$/, "");
}

function sprayGatewayUrl() {
  return ($("#sprayUrl")?.value || DEFAULT_SPRAY_GATEWAY_URL).trim().replace(/\/$/, "");
}

function smartPlugIp() {
  return ($("#smartPlugIp")?.value || DEFAULT_SMART_PLUG_IP).trim();
}

function plugTcpEndpoint() {
  return ($("#plugTcpEndpoint")?.value || DEFAULT_PLUG_TCP_ENDPOINT).trim();
}

function outputRoutingOverrides() {
  return {
    spray_gateway: { direct_http: sprayGatewayUrl() },
  };
}

function renderSprayGatewayStatus(payload, failedMessage = "") {
  const node = $("#sprayGatewayStatus");
  if (!node) return;
  if (!payload) {
    node.className = "gateway-status muted";
    node.textContent = "等待检测：中控 → 喷雾网关 → 智能插座";
    return;
  }
  const plug = payload.smart_plug || {};
  const gatewayText = payload.gateway_reachable ? "HTTP 网关可达" : "HTTP 网关不可达";
  const plugText = plug.connected ? "智能插座已接入" : "智能插座未接入";
  const detail = failedMessage || payload.error || payload.upstream?.error || payload.upstream?.stage || "";
  const mode = payload.gateway_reachable && plug.connected ? "ok" : payload.gateway_reachable ? "warn" : "bad";
  node.className = `gateway-status ${mode}`;
  node.innerHTML = `
    <strong>${escapeHtml(gatewayText)} / ${escapeHtml(plugText)}</strong>
    <span>命令：${escapeHtml(payload.command_url || "-")}</span>
    <span>插座：${escapeHtml(plug.ip || smartPlugIp())} → ${escapeHtml(plug.tcp_endpoint || plugTcpEndpoint())}</span>
    ${detail ? `<span>状态：${escapeHtml(detail)}</span>` : ""}
  `;
}

async function refreshSprayGatewayStatus(quiet = false) {
  if (!$("#sprayGatewayStatus")) return null;
  if (!quiet) {
    renderSprayGatewayStatus({
      gateway_reachable: false,
      command_url: `${sprayGatewayUrl()}/api/command`,
      smart_plug: { ip: smartPlugIp(), tcp_endpoint: plugTcpEndpoint(), connected: false },
    }, "检测中");
  }
  try {
    const params = new URLSearchParams({
      url: sprayGatewayUrl(),
      smart_plug_ip: smartPlugIp(),
      plug_tcp_endpoint: plugTcpEndpoint(),
      timeout: "2",
    });
    const payload = await fetchJson(`/api/agent/gateway-health?${params.toString()}`);
    renderSprayGatewayStatus(payload);
    return payload;
  } catch (error) {
    const payload = {
      gateway_reachable: false,
      command_url: `${sprayGatewayUrl().replace(/\/$/, "")}/api/command`,
      smart_plug: { ip: smartPlugIp(), tcp_endpoint: plugTcpEndpoint(), connected: false },
      error: error.message,
    };
    renderSprayGatewayStatus(payload, error.message);
    return payload;
  }
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2600);
}

function setStatus(node, text, mode = "muted") {
  if (!node) return;
  node.textContent = text;
  node.className = `status-pill ${mode}`;
}

function setResult(target, badge, payload, status = "ok") {
  target.textContent = JSON.stringify(scrubForDisplay(payload), null, 2);
  badge.textContent = status;
  badge.className = `mini-badge ${statusClass(status)}`;
}

function markBusy(isBusy) {
  state.busy = isBusy;
  $$("button").forEach((button) => {
    if (button.id !== "refreshButton") button.disabled = isBusy;
  });
}

function installLabTemplates() {
  const inputPage = $("#inputLabPage");
  const outputPage = $("#outputLabPage");
  if (inputPage) {
    inputPage.className = "page lab-shell tri-lab";
    inputPage.innerHTML = `
      <section class="lab-panel registry-panel">
        <div class="panel-head">
          <div>
            <p>Input registry</p>
            <h2>候选语义</h2>
          </div>
          <span id="inputRegistryCount" class="mini-badge">0</span>
        </div>
        <div class="lab-body">
          <div class="filter-row">
            <select id="inputLayerFilter" class="select-input" aria-label="semantic layer"></select>
          </div>
          <div id="inputPresetList" class="preset-list"></div>
          <div id="inputRegistryList" class="registry-list"></div>
        </div>
      </section>
      <section class="lab-panel assembly-panel">
        <div class="panel-head">
          <div>
            <p>World state assembly</p>
            <h2>组装测试输入</h2>
          </div>
          <span id="inputAssemblyCount" class="mini-badge">0</span>
        </div>
        <div class="lab-body">
          <div id="inputAssemblyList" class="assembly-list"></div>
          <label class="field-label" for="inputCustomText">补充语义</label>
          <textarea id="inputCustomText" spellcheck="false" rows="3" placeholder="可选：补充现场语义或合作者给出的自然语言描述"></textarea>
          <div class="input-actions">
            <button id="previewAssemblyButton" type="button">只组装预览</button>
            <button id="sendAssemblyButton" type="button" class="primary">送入中枢 Agent</button>
          </div>
          <button id="clearInputAssemblyButton" type="button" class="ghost-wide">清空组装队列</button>
          <div id="inputAssemblyPreview" class="summary-card"></div>
        </div>
      </section>
      <section class="lab-panel result-panel">
        <div class="panel-head">
          <div>
            <p>Result</p>
            <h2>输入响应</h2>
          </div>
          <span id="inputResultBadge" class="mini-badge">idle</span>
        </div>
        <div class="lab-body result-body">
          <div id="inputResultChain" class="chain-list"></div>
          <details class="json-drawer compact-json">
            <summary>详细 JSON</summary>
            <pre id="inputResult" class="result-json">{}</pre>
          </details>
        </div>
      </section>
    `;
  }
  if (outputPage) {
    outputPage.className = "page lab-shell tri-lab output-lab";
    outputPage.innerHTML = `
      <section class="lab-panel registry-panel">
        <div class="panel-head">
          <div>
            <p>Output registry</p>
            <h2>工具动作</h2>
          </div>
          <span id="outputRegistryCount" class="mini-badge">0</span>
        </div>
        <div class="lab-body">
          <div class="filter-row">
            <select id="outputCategoryFilter" class="select-input" aria-label="tool category"></select>
          </div>
          <div id="outputPresetList" class="preset-list"></div>
          <div id="outputRegistryList" class="registry-list"></div>
        </div>
      </section>
      <section class="lab-panel assembly-panel">
        <div class="panel-head">
          <div>
            <p>DeviceCommand assembly</p>
            <h2>输出链测试</h2>
          </div>
          <span id="outputAssemblyCount" class="mini-badge">0</span>
        </div>
        <div class="lab-body">
          <div class="summary-card">
            <span>Campus micro-scene output</span>
            <strong>仅展示 virtual target</strong>
            <p>当前平台界面默认聚焦电子告示牌、语音播报、运营通知和事件记录。</p>
          </div>
          <div id="outputAssemblyList" class="assembly-list"></div>
          <div class="input-actions">
            <button id="sendOutputSequenceButton" type="button" class="primary">发送选中动作链</button>
            <button id="clearOutputAssemblyButton" type="button">清空动作链</button>
          </div>
          <label class="checkline output-check">
            <input id="autoAckOutput" type="checkbox">
            <span>用模拟 ACK 补齐未直连设备</span>
          </label>
        </div>
      </section>
      <section class="lab-panel result-panel">
        <div class="panel-head">
          <div>
            <p>Result</p>
            <h2>输出响应</h2>
          </div>
          <span id="outputResultBadge" class="mini-badge">idle</span>
        </div>
        <div class="lab-body result-body">
          <div id="outputResultChain" class="chain-list"></div>
          <details class="json-drawer compact-json">
            <summary>详细 JSON</summary>
            <pre id="outputResult" class="result-json">{}</pre>
          </details>
        </div>
      </section>
    `;
  }
}

function registryInputItems() {
  return state.ioRegistry?.input_semantics?.items || [];
}

function registryInputAssemblies() {
  return state.ioRegistry?.input_semantics?.assemblies || [];
}

function registryOutputActions() {
  return state.ioRegistry?.output_tools?.actions || [];
}

function registryOutputPresets() {
  return state.ioRegistry?.output_tools?.presets || [];
}

function inputItemById(id) {
  return registryInputItems().find((item) => item.id === id);
}

function outputActionById(id) {
  return registryOutputActions().find((item) => item.id === id);
}

async function loadIoRegistry() {
  try {
    state.ioRegistry = await fetchJson("/api/agent/io-registry");
    renderInputLab();
    renderOutputLab();
  } catch (error) {
    showToast(`注册表加载失败: ${error.message}`);
  }
}

function renderInputLab() {
  if (!$("#inputRegistryList")) return;
  const layers = state.ioRegistry?.input_semantics?.semantic_layers || [];
  const items = registryInputItems();
  const filter = $("#inputLayerFilter");
  if (filter) {
    const options = [`<option value="all">全部层级</option>`]
      .concat(layers.map((layer) => `<option value="${escapeHtml(layer.id)}">${escapeHtml(layer.label || layer.id)}</option>`));
    filter.innerHTML = options.join("");
    filter.value = state.inputLayerFilter;
  }
  const filtered = state.inputLayerFilter === "all" ? items : items.filter((item) => item.layer === state.inputLayerFilter);
  $("#inputRegistryCount").textContent = `${filtered.length}`;
  $("#inputRegistryList").innerHTML = filtered.map((item) => `
    <button class="candidate-card" type="button" data-input-id="${escapeHtml(item.id)}">
      <span class="candidate-meta">${escapeHtml(item.layer || "-")} / ${escapeHtml(item.source_id || "-")}</span>
      <strong>${escapeHtml(item.label || item.id)}</strong>
      <p>${escapeHtml(item.summary || "")}</p>
      <span class="candidate-tags">${(item.tags || []).slice(0, 4).map((tag) => `<i>${escapeHtml(tag)}</i>`).join("")}</span>
    </button>
  `).join("") || `<div class="empty">没有匹配的语义块</div>`;
  $("#inputPresetList").innerHTML = registryInputAssemblies().map((preset) => `
    <button class="preset-chip" type="button" data-input-preset="${escapeHtml(preset.id)}">
      ${escapeHtml(preset.label || preset.id)}
    </button>
  `).join("");
  renderInputAssembly();
}

function renderInputAssembly() {
  if (!$("#inputAssemblyList")) return;
  $("#inputAssemblyCount").textContent = `${state.inputSelection.length}`;
  $("#inputAssemblyList").innerHTML = state.inputSelection.map((id, index) => {
    const item = inputItemById(id);
    return `
      <article class="assembly-item">
        <span class="assembly-index">${index + 1}</span>
        <div>
          <strong>${escapeHtml(item?.label || id)}</strong>
          <p>${escapeHtml(item?.summary || "")}</p>
          <small>${escapeHtml(item?.layer || "-")} / ${escapeHtml(item?.source_id || "-")}</small>
        </div>
        <button type="button" class="icon-remove" data-remove-input-index="${index}">移除</button>
      </article>
    `;
  }).join("") || `<div class="empty">从左侧选择语义块，按顺序组装 world state</div>`;
  const selected = state.inputSelection.map(inputItemById).filter(Boolean);
  const tags = Array.from(new Set(selected.flatMap((item) => item.tags || []))).slice(0, 8);
  const summary = selected.map((item) => item.summary).filter(Boolean).join(" / ");
  $("#inputAssemblyPreview").innerHTML = selected.length ? `
    <span>预览</span>
    <strong>${escapeHtml(selected.at(-1)?.situation_id || inferScenarioLabel(tags))}</strong>
    <p>${escapeHtml(clip(summary, 220))}</p>
    <div class="terminal-chips">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>
  ` : `<span>预览</span><p>尚未选择语义块。</p>`;
}

function inferScenarioLabel(tags) {
  const text = (tags || []).join(" ");
  if (/sound|music|cocktail|projection/.test(text)) return "music_cocktail_loop";
  if (/heat|hot|cooling|human_hot/.test(text)) return "heat_cooling_loop";
  return "observe_only";
}

function renderOutputLab() {
  if (!$("#outputRegistryList")) return;
  const categories = (state.ioRegistry?.output_tools?.categories || [])
    .filter((category) => category.id === VIRTUAL_OUTPUT_CATEGORY);
  const actions = registryOutputActions().filter((action) => String(action.target_id || "").startsWith(VIRTUAL_TARGET_PREFIX));
  const filter = $("#outputCategoryFilter");
  if (filter) {
    const options = categories.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.label || category.id)}</option>`);
    filter.innerHTML = options.join("");
    filter.value = VIRTUAL_OUTPUT_CATEGORY;
  }
  const filtered = actions.filter((action) => action.category === VIRTUAL_OUTPUT_CATEGORY);
  $("#outputRegistryCount").textContent = `${filtered.length}`;
  $("#outputRegistryList").innerHTML = filtered.map((action) => {
    const commandTypeText = action.command?.type || "g1.unitree_sdk_sequence.step";
    return `
      <button class="candidate-card" type="button" data-output-id="${escapeHtml(action.id)}">
        <span class="candidate-meta">${escapeHtml(action.category || "-")} / ${escapeHtml(action.target_type || "-")}</span>
        <strong>${escapeHtml(action.label || action.id)}</strong>
        <p>${escapeHtml(action.description || "")}</p>
        <span class="candidate-tags"><i>${escapeHtml(commandTypeText)}</i></span>
      </button>
    `;
  }).join("") || `<div class="empty">没有匹配的输出动作</div>`;
  const virtualIds = new Set(actions.map((action) => action.id));
  $("#outputPresetList").innerHTML = registryOutputPresets()
    .filter((preset) => (preset.action_ids || []).every((id) => virtualIds.has(id)))
    .map((preset) => `
    <button class="preset-chip" type="button" data-output-preset="${escapeHtml(preset.id)}">
      ${escapeHtml(preset.label || preset.id)}
    </button>
  `).join("");
  renderOutputAssembly();
}

function renderOutputAssembly() {
  if (!$("#outputAssemblyList")) return;
  $("#outputAssemblyCount").textContent = `${state.outputSelection.length}`;
  $("#outputAssemblyList").innerHTML = state.outputSelection.map((id, index) => {
    const action = outputActionById(id);
    const commandTypeText = action?.command?.type || "g1.unitree_sdk_sequence.step";
    return `
      <article class="assembly-item">
        <span class="assembly-index">${index + 1}</span>
        <div>
          <strong>${escapeHtml(action?.label || id)}</strong>
          <p>${escapeHtml(commandTypeText)}</p>
          <small>${escapeHtml(action?.category || "-")} / ${escapeHtml(action?.target_type || "-")}</small>
        </div>
        <button type="button" class="icon-remove" data-remove-output-index="${index}">移除</button>
      </article>
    `;
  }).join("") || `<div class="empty">从左侧选择动作，按顺序组装 DeviceCommand 链</div>`;
}

function renderLabResult(kind, payload, status = "ok") {
  const chainTarget = kind === "input" ? $("#inputResultChain") : $("#outputResultChain");
  const jsonTarget = kind === "input" ? $("#inputResult") : $("#outputResult");
  const badge = kind === "input" ? $("#inputResultBadge") : $("#outputResultBadge");
  if (jsonTarget) jsonTarget.innerHTML = pretty(payload);
  if (badge) {
    badge.textContent = status;
    badge.className = `mini-badge ${statusClass(status)}`;
  }
  if (chainTarget) chainTarget.innerHTML = labChainItems(payload).map(renderChainItem).join("") || `<div class="empty">暂无链条</div>`;
}

function labChainItems(payload) {
  const result = payload?.result || payload || {};
  const items = [];
  if (payload?.preview) {
    items.push({
      badge: "INPUT",
      title: "World state assembled",
      summary: payload.preview.summary,
      meta: `${payload.preview.space_id || "-"} / ${payload.preview.situation_id || "-"} / ${payload.preview.semantic_tags?.length || 0} tags`,
    });
  }
  if (Array.isArray(payload?.chain)) {
    payload.chain.forEach((item) => items.push({
      badge: String(item.phase || "STEP").toUpperCase(),
      title: item.title || item.phase || "step",
      summary: item.summary || "",
      meta: item.message_id || "",
    }));
  }
  const steps = result.hermes_turn?.steps || result.agent_run?.hermes_turn?.steps || [];
  steps.slice(-12).forEach((step) => {
    const view = stepView(step);
    items.push({
      badge: view.badge,
      title: view.title,
      summary: view.summary,
      meta: step.tool_name || step.stage || "",
      status: step.status,
    });
  });
  const commands = result.commands || payload?.commands || [];
  commands.forEach((command) => items.push({
    badge: "CMD",
    title: `${command.target_id || "-"} / ${commandType(command)}`,
    summary: command.command?.params?.content_id || command.command?.params?.scene_id || command.command?.params?.task_id || "",
    meta: command.message_id || "",
    status: "sent",
  }));
  const dispatches = [
    ...(result.dispatch_results || payload?.dispatch_results || []),
    ...(payload?.dispatch_result ? [payload.dispatch_result] : []),
  ];
  dispatches.forEach((dispatch) => items.push({
    badge: "ACK",
    title: dispatch.transport || "dispatch",
    summary: [dispatch.status || dispatch.reason || "", dispatch.response?.stage || dispatch.device_response?.stage || dispatch.error || ""]
      .filter(Boolean)
      .join(" / "),
    meta: dispatch.url || dispatch.message_id || "",
    status: dispatch.status,
  }));
  const ackRecords = [
    ...(result.direct_ack_records || payload?.direct_ack_records || []),
    ...(payload?.direct_ack_record ? [payload.direct_ack_record] : []),
  ].filter(Boolean);
  ackRecords.forEach((record) => {
    const ack = record.ack || {};
    items.push({
      badge: "DEV",
      title: `${ack.target_id || "-"} / ${ack.status || "-"}`,
      summary: [ack.stage, ack.error].filter(Boolean).join(" / "),
      meta: ack.message_id || "",
      status: ack.status,
    });
  });
  return items;
}

function renderChainItem(item) {
  return `
    <article class="chain-item">
      <span class="chain-badge">${escapeHtml(item.badge || "STEP")}</span>
      <div>
        <strong>${escapeHtml(item.title || "")}</strong>
        <p>${escapeHtml(clip(item.summary || "", 180))}</p>
        <small>${escapeHtml(item.meta || "")}</small>
      </div>
      <span class="step-status ${statusClass(item.status || "completed")}">${escapeHtml(item.status || "done")}</span>
    </article>
  `;
}

async function simulateAck(command, stage = "console_auto_ack") {
  const endpoint = command.target_type === "robot" ? "/api/robot/ack" : "/api/device/ack";
  return fetchJson(endpoint, {
    method: "POST",
    body: JSON.stringify({
      message_id: command.message_id,
      task_id: taskIdFor(command),
      target_id: command.target_id,
      target_type: command.target_type,
      status: "ok",
      stage,
      progress: 1,
      executed_steps: ["validate_schema", commandType(command), "report_ready"],
      device_time: cstNow(),
      telemetry: {
        executor: "zhichang_agent_console",
        scenario_id: command.scenario_id,
        space_id: command.space_id,
      },
      simulated: true,
    }),
  });
}

async function simulateDeviceAcks(commands) {
  for (const command of commands || []) {
    if (command.target_type !== "robot") {
      await simulateAck(command);
    }
  }
}

async function simulateAllAcks(commands) {
  for (const command of commands || []) {
    await simulateAck(command, "output_test_auto_ack");
  }
}

async function sendFrame(frame) {
  const payload = clone(frame);
  if (payload.scene?.situation_id === "heat_cooling_loop") {
    payload.robot_url = robotBaseUrl();
  }
  const result = await fetchJson("/api/scene/semantic/ingest", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  await simulateDeviceAcks(result.commands || []);
  return result;
}

function buildOperatorGoalFrame(text) {
  const worldState = latestWorldState();
  const lower = text.toLowerCase();
  const tags = ["operator_goal", "human_intent"];
  if (/活跃|兴奋|热闹|active|lively|energy|氛围/.test(lower)) tags.push("atmosphere_more_active");
  if (/安静|舒缓|calm|quiet/.test(lower)) tags.push("atmosphere_more_calm");
  if (/凉|冷|降温|cool|ice|water/.test(lower)) tags.push("cooling_preference");
  if (/音乐|声音|投影|music|sound|projection/.test(lower)) tags.push("soundscape_preference");
  const inferredScene = tags.includes("cooling_preference")
    ? "heat_cooling_loop"
    : (tags.includes("soundscape_preference") || tags.includes("atmosphere_more_active") || tags.includes("atmosphere_more_calm"))
      ? "music_cocktail_loop"
      : null;
  const activeScene = inferredScene || (worldState?.active_scene_id && worldState.active_scene_id !== "observe_only"
    ? worldState.active_scene_id
    : "operator_goal_setting");
  const inferredSpace = activeScene === "music_cocktail_loop"
    ? "sound_cocktail_zone_01"
    : activeScene === "heat_cooling_loop"
      ? "cooling_zone_01"
      : "operator_control_zone";
  return {
    ...baseFrame("operator_goal"),
    source_id: "operator.goal_console",
    space_id: inferredScene ? inferredSpace : (worldState?.space_id || inferredSpace),
    scene: {
      situation_id: activeScene,
      summary: `控制者目标：${text}`,
      intent_hint: "operator_goal",
      tags,
    },
    semantics: {
      operator_goal: {
        label: text,
        level: "goal",
        source: "main_monitor",
        tags,
      },
    },
    events: [{ type: "operator_goal_updated", confidence: 0.86 }],
    affordances: [{ action: "adapt_scene_toward_goal" }],
    safety: { level: "normal" },
    raw_refs: [{ terminal_id: "operator_console", modality: "human_goal" }],
    semantic_tags: tags,
    confidence: 0.86,
    priority: 0.7,
  };
}

async function submitOperatorGoal() {
  if (state.busy) return;
  const input = $("#operatorGoalText");
  const status = $("#goalStatus");
  const text = input?.value?.trim() || "";
  if (!text) {
    showToast("请先输入一个场景目标");
    return;
  }
  markBusy(true);
  if (status) status.textContent = "sending";
  try {
    const frame = buildOperatorGoalFrame(text);
    const result = await sendFrame(frame);
    if (status) status.textContent = result.status || "ok";
    showToast(`目标已进入中枢 / ${result.command_count || 0} commands`);
    await delayedRefresh();
  } catch (error) {
    if (status) status.textContent = "failed";
    showToast(`目标注入失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

async function sendCurrentText() {
  if (state.busy) return;
  markBusy(true);
  try {
    const frame = buildFrame(state.activeFrame);
    const text = $("#semanticText").value.trim();
    if (text) {
      frame.scene.summary = text;
      frame.semantics.operator_note = { label: text, role: "input_lab" };
    }
    const result = await sendFrame(frame);
    setResult($("#inputResult"), $("#inputResultBadge"), result, result.status || "processed");
    showToast(`${result.planner_decision?.scenario_id || "observe"} / ${result.command_count || 0} commands`);
    await delayedRefresh();
  } catch (error) {
    setResult($("#inputResult"), $("#inputResultBadge"), { error: error.message }, "failed");
    showToast(`输入测试失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

async function sendCurrentJson() {
  if (state.busy) return;
  markBusy(true);
  try {
    const frame = JSON.parse($("#semanticJson").value);
    const result = await sendFrame(frame);
    setResult($("#inputResult"), $("#inputResultBadge"), result, result.status || "processed");
    showToast(`${result.planner_decision?.scenario_id || "observe"} / ${result.command_count || 0} commands`);
    await delayedRefresh();
  } catch (error) {
    setResult($("#inputResult"), $("#inputResultBadge"), { error: error.message }, "failed");
    showToast(`JSON 注入失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

async function sendInputAssembly(runAgent = true) {
  if (state.busy) return;
  if (!state.inputSelection.length) {
    showToast("请先从左侧选择语义块");
    return;
  }
  markBusy(true);
  try {
    const result = await fetchJson("/api/agent/input-test/assemble", {
      method: "POST",
      body: JSON.stringify({
        selected_ids: state.inputSelection,
        custom_text: $("#inputCustomText")?.value?.trim() || "",
        run_agent: runAgent,
        robot_url: robotBaseUrl(),
      }),
    });
    const commands = result.result?.commands || [];
    if (runAgent) await simulateDeviceAcks(commands);
    renderLabResult("input", result, result.status || "processed");
    showToast(runAgent ? `Agent 响应 ${commands.length} 条命令` : "World state 已组装预览");
    await delayedRefresh();
  } catch (error) {
    renderLabResult("input", { error: error.message }, "failed");
    showToast(`输入组装失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

async function runLoop() {
  if (state.busy) return;
  markBusy(true);
  const results = [];
  try {
    for (const name of ["heat", "heat-feedback", "music", "music-feedback"]) {
      setActiveFrame(name);
      const result = await sendFrame(buildFrame(name));
      results.push({ frame: name, scenario_id: result.planner_decision?.scenario_id, command_count: result.command_count });
      await sleep(500);
      await refreshAll();
    }
    setResult($("#inputResult"), $("#inputResultBadge"), { loop: results }, "completed");
    showToast("两场景闭环完成");
  } catch (error) {
    setResult($("#inputResult"), $("#inputResultBadge"), { loop: results, error: error.message }, "failed");
    showToast(`闭环失败: ${error.message}`);
  } finally {
    markBusy(false);
    await refreshAll();
  }
}

async function sendOutputSequence() {
  if (state.busy) return;
  if (!state.outputSelection.length) {
    showToast("请先从左侧选择输出动作");
    return;
  }
  markBusy(true);
  try {
    const result = await fetchJson("/api/agent/output-test/sequence", {
      method: "POST",
      body: JSON.stringify({
        action_ids: state.outputSelection,
        robot_url: robotBaseUrl(),
        routing_overrides: outputRoutingOverrides(),
        execute: true,
      }),
    });
    if ($("#autoAckOutput")?.checked) {
      const directAcked = new Set((result.direct_ack_records || []).map((record) => record?.ack?.message_id).filter(Boolean));
      await simulateAllAcks((result.commands || []).filter((command) => !directAcked.has(command.message_id)));
    }
    renderLabResult("output", result, result.status || "sent");
    if ((result.commands || []).some((command) => command.target_type === "spray_gateway")) {
      await refreshSprayGatewayStatus(true);
    }
    showToast(`输出链已发送 ${result.commands?.length || 0} 条命令`);
    await delayedRefresh();
  } catch (error) {
    renderLabResult("output", { error: error.message }, "failed");
    showToast(`输出链发送失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

function outputCommandTemplate(kind) {
  const taskId = `output_test_${kind}_${Date.now()}`;
  if (kind === "spray") {
    return {
      target_id: "spray_gateway",
      target_type: "spray_gateway",
      command: { type: "spray.scene", params: { task_id: taskId, op: "mist", zone: "cooling_zone_01", duration_sec: 20, intensity: 0.45 } },
      ack_required: true,
      timeout_ms: 15000,
    };
  }
  if (kind === "speaker") {
    return {
      target_id: "speaker_gateway",
      target_type: "speaker_gateway",
      command: { type: "speaker.play", params: { task_id: taskId, op: "play", content_id: "music_cocktail_loop", volume: 0.62, loop: false } },
      ack_required: true,
      timeout_ms: 15000,
    };
  }
  if (kind === "projection") {
    return {
      target_id: "projection_gateway",
      target_type: "projection_gateway",
      command: { type: "projection.play", params: { task_id: taskId, op: "play", content_id: "sound_wave_visual", loop: false } },
      ack_required: true,
      timeout_ms: 15000,
    };
  }
  return {
    target_id: "unitree_g1",
    target_type: "robot",
    command: {
      type: "g1.unitree_sdk_sequence",
      params: {
        task_id: taskId,
        scene_id: "output_test_robot_sequence",
        speech_cn: "清凉补给已送达。",
        safety: { dry_run: true, speed_limit_mps: 0.25, min_human_distance_m: 0.8 },
        sdk_sequence: [
          { step: 1, action: "SafetyGuard.CheckPreconditions" },
          { step: 2, action: "G1.NavigateTo", args: { waypoint: "ice_water_station" } },
          { step: 3, action: "G1.PickObject", args: { object_id: "ice_water_cup" } },
          { step: 4, action: "G1.NavigateTo", args: { waypoint: "cooling_handoff_01" } },
          { step: 5, action: "G1.DeliverObject", args: { object_id: "ice_water_cup" } },
          { step: 6, action: "G1.Speak", args: { text: "清凉补给已送达。" } },
          { step: 7, action: "FeedbackAdapter.ReportReady" },
        ],
      },
    },
    ack_required: true,
    timeout_ms: 60000,
  };
}

async function sendOutputCommand(kind) {
  if (state.busy) return;
  markBusy(true);
  try {
    const command = outputCommandTemplate(kind);
    const result = await fetchJson("/api/agent/output-test/command", {
      method: "POST",
      body: JSON.stringify({
        command,
        scenario_id: "output_test",
        space_id: kind === "speaker" || kind === "projection" ? "sound_cocktail_zone_01" : "cooling_zone_01",
        robot_url: robotBaseUrl(),
        routing_overrides: outputRoutingOverrides(),
      }),
    });
    if ($("#autoAckOutput").checked && !result.direct_ack_record) await simulateAck(result.command, "output_test_manual_command");
    renderLabResult("output", result, result.status || "sent");
    if (kind === "spray") await refreshSprayGatewayStatus(true);
    showToast(`${commandType(result.command)} 已发送`);
    await delayedRefresh();
  } catch (error) {
    renderLabResult("output", { error: error.message }, "failed");
    showToast(`输出测试失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

async function sendOutputNaturalLanguage() {
  if (state.busy) return;
  markBusy(true);
  try {
    const text = $("#outputText").value.trim();
    const result = await fetchJson("/api/hermes/message", {
      method: "POST",
      body: JSON.stringify({
        text,
        mode: "output_tool_test",
        robot_url: robotBaseUrl(),
        routing_overrides: outputRoutingOverrides(),
      }),
    });
    const commands = result.result?.commands || [];
    if ($("#autoAckOutput").checked) {
      const directAcked = new Set((result.result?.direct_ack_records || []).map((record) => record?.ack?.message_id).filter(Boolean));
      await simulateAllAcks(commands.filter((command) => !directAcked.has(command.message_id)));
    }
    renderLabResult("output", result, result.status || "processed");
    if (commands.some((command) => command.target_type === "spray_gateway")) {
      await refreshSprayGatewayStatus(true);
    }
    showToast(`Agent 输出 ${commands.length} 条命令`);
    await delayedRefresh();
  } catch (error) {
    renderLabResult("output", { error: error.message }, "failed");
    showToast(`动作链生成失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function delayedRefresh() {
  await refreshAll();
  await sleep(500);
  await refreshAll();
  await sleep(1000);
  await refreshAll();
}

async function refreshAll() {
  try {
    const [health, runtime, turns, conversation, worldState, commandHistory, ackHistory, campusSites, arbiterStatus, learningScorecard, videoSession, diningPrediction] = await Promise.all([
      fetchJson("/api/health"),
      fetchJson("/api/hermes/status"),
      fetchJson("/api/hermes/turns/latest?limit=30"),
      fetchJson("/api/hermes/conversation?limit=160"),
      fetchOptionalJson(`/api/agent/world-state/${ACTIVE_CAMPUS_SPACE_ID}`, { world_state: null }),
      fetchOptionalJson("/api/commands/history?limit=20", { commands: [] }),
      fetchOptionalJson("/api/device/ack/history?limit=20", { acks: [] }),
      fetchOptionalJson("/api/dingxiang/sites", { sites: [] }),
      fetchOptionalJson("/api/campus/arbiter/status", null),
      fetchOptionalJson("/api/dingxiang/learning-scorecard", null),
      fetchOptionalJson("/api/micro-scene/video-session/status", null),
      fetchOptionalJson(DINING_PREDICTION_URL, null),
    ]);
    state.turns = turns.turns || [];
    state.conversation = conversation.messages || [];
    state.worldStates = worldState.world_state ? { [ACTIVE_CAMPUS_SPACE_ID]: worldState.world_state } : {};
    state.commandHistory = commandHistory.commands || [];
    state.ackHistory = ackHistory.acks || [];
    state.campusSites = campusSites.sites || [];
    state.arbiterStatus = arbiterStatus;
    state.learningScorecard = learningScorecard;
    state.videoSession = videoSession;
    state.diningPrediction = diningPrediction;

    const provider = (runtime.candidate_providers || []).find((item) => item.configured) || (runtime.candidate_providers || [])[0] || {};
    const latestTurn = last(state.turns);
    const latestMode = latestTurn?.agent_mode || latestTurn?.planner_decision?.provider || {};
    const llmStatus = latestTurn?.planner_decision?.provider?.llm_status;
    const thinking = latestTurn?.agent_mode?.thinking?.type || runtime.runtime_policy?.default_thinking || "disabled";

    setStatus($("#hubStatus"), health.status === "ok" ? "中枢在线" : "中枢异常", health.status === "ok" ? "ok" : "warn");
    setStatus($("#modelStatus"), provider.model ? `${provider.provider} / ${provider.model}` : "模型未配置", provider.api_key_configured ? "ok" : "bad");
    setStatus($("#policyStatus"), `${latestMode.mode || "fast_planner"} · thinking ${thinking}${llmStatus ? ` · ${llmStatus}` : ""}`, thinking === "enabled" ? "warn" : "ok");

    renderMonitorPage();
    renderVideoSessionStatus();
    renderHomepage();
    if (state.page === "output") {
      refreshSprayGatewayStatus(true);
    }
  } catch (error) {
    setStatus($("#hubStatus"), "中枢离线", "bad");
    showToast(`刷新失败: ${error.message}`);
  }
}

function protocolMessages() {
  return state.conversation.filter((message) => {
    const kind = message.kind || "";
    return ["scene_semantic_frame", "robot_ack", "device_ack"].includes(kind);
  });
}

function terminalLabel(message) {
  const kind = message.kind || "";
  const frame = message.frame || {};
  const ack = message.ack || {};
  const source = frame.source_id || ack.target_id || "";
  const text = `${source} ${message.content || ""}`.toLowerCase();
  if (kind === "robot_ack") return "G1 自身 ACK / 执行感知";
  if (kind === "device_ack") return "设备网关 ACK";
  if (text.includes("sound") || text.includes("music") || text.includes("声音")) return "场地声学感知组";
  if (text.includes("thermal") || text.includes("heat") || text.includes("cooling") || text.includes("热")) return "场地热环境感知组";
  return "场地语义融合端";
}

function protocolName(message) {
  if (message.kind === "robot_ack") return "RobotACK";
  if (message.kind === "device_ack") return "DeviceACK";
  return "SceneSemanticFrame";
}

function renderConversation() {
  if (!$("#streamCount") || !$("#streamList")) return;
  const messages = protocolMessages();
  $("#streamCount").textContent = `${messages.length}`;
  const container = $("#streamList");
  if (!messages.length) {
    container.innerHTML = `<div class="empty">等待感知终端回传</div>`;
    return;
  }
  container.innerHTML = messages.slice(-32).map((message) => {
    const frame = message.frame || {};
    const ack = message.ack || {};
    const chips = [protocolName(message)];
    if (frame.source_id) chips.push(frame.source_id);
    if (frame.space_id) chips.push(frame.space_id);
    if (Array.isArray(frame.semantic_tags)) chips.push(...frame.semantic_tags.slice(0, 3));
    if (ack.status) chips.push(ack.status);
    if (ack.stage) chips.push(ack.stage);
    const content = frame.scene?.summary || message.content || ack.stage || "";
    return `
      <article class="stream-item ${escapeHtml(message.kind || "message")}">
        <div class="stream-meta">
          <span>${escapeHtml(protocolName(message))}</span>
          <time>${escapeHtml(timeOnly(message.timestamp || ack.device_time))}</time>
        </div>
        <strong class="terminal-name">${escapeHtml(terminalLabel(message))}</strong>
        <p class="terminal-text">${escapeHtml(clip(content, 144))}</p>
        <div class="terminal-chips">${chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join("")}</div>
      </article>
    `;
  }).join("");
  container.scrollTop = container.scrollHeight;
}

function isVirtualCommand(command) {
  return String(command?.target_id || "").startsWith(VIRTUAL_TARGET_PREFIX);
}

function virtualCommands() {
  return (state.commandHistory || []).filter(isVirtualCommand);
}

function latestTurn() {
  const turns = state.turns || [];
  return [...turns].reverse().find((turn) => (
    turn.space_id === ACTIVE_CAMPUS_SPACE_ID
    || turn.world_state?.space_id === ACTIVE_CAMPUS_SPACE_ID
    || turn.scenario_id === "micro_scene_campus_gate_transit_stop"
    || turn.planner_decision?.scenario_id === "micro_scene_campus_gate_transit_stop"
  )) || last(turns);
}

function commandAck(command) {
  if (command?.latest_device_ack) return command.latest_device_ack;
  return (state.ackHistory || []).find((ack) => ack.message_id === command?.message_id) || null;
}

function riskClass(risk) {
  const normalized = String(risk || "low").toLowerCase();
  if (normalized === "high") return "risk-high";
  if (normalized === "medium") return "risk-medium";
  return "risk-low";
}

function renderMetric(label, value, extraClass = "") {
  return `
    <div class="metric-tile ${extraClass}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value ?? "-")}</strong>
    </div>
  `;
}

function sourceLabelFor(sourceType) {
  const source = String(sourceType || "").toLowerCase();
  if (source.includes("calgary_demo")) return "Calgary Demo Sequence";
  if (source.includes("local_video") || source.includes("video_file")) return "Local MP4";
  if (source.includes("calgary")) return "Calgary Traffic Camera";
  if (source.includes("sample")) return "Sample";
  if (source.includes("webcam")) return "Webcam";
  return sourceType || "-";
}

function llmStatusForWorldState(worldState) {
  const hints = worldState?.runtime_hints || {};
  if (hints.agent_mode === "state_change" && worldState?.state_changed === false) return "因状态未变跳过";
  if (hints.agent_mode === "state_change" && worldState?.last_agent_triggered_signature === worldState?.state_signature) return "已触发";
  if (hints.skip_llm === true) return "已跳过";
  if (hints.agent_mode === "always") return "已触发";
  if (hints.agent_mode === "trigger" && ["medium", "high"].includes(String(worldState?.safety?.risk_level || "").toLowerCase())) {
    return "已触发";
  }
  return "等待";
}

function renderVideoSessionStatus() {
  const node = $("#videoSessionStatus");
  if (!node) return;
  const session = state.videoSession?.current || state.videoSession?.session || null;
  if (!session) {
    node.className = "video-session-status muted";
    node.textContent = "waiting";
    return;
  }
  const status = session.status || "-";
  const frame = `${session.current_frame_index ?? 0}/${session.frame_count ?? 0}`;
  const timestamp = session.video_timestamp_ms == null ? "-" : `${session.video_timestamp_ms} ms`;
  const detail = session.last_error ? ` / ${session.last_error}` : "";
  node.className = `video-session-status ${statusClass(status)}`;
  node.textContent = `${session.video_name || "demo.mp4"} · ${status} · frame ${frame} · ${timestamp}${detail}`;
}

function videoSessionPayload() {
  return {
    video_path: ($("#videoPathInput")?.value || DEFAULT_VIDEO_PATH).trim(),
    space_id: ACTIVE_CAMPUS_SPACE_ID,
    site_name: "校门口候车点",
    scene_type: "campus_gate_or_transit_stop",
    frame_interval_sec: Number($("#videoIntervalInput")?.value || 7),
    max_frames: Number($("#videoMaxFramesInput")?.value || 3),
    agent_mode: $("#videoAgentModeSelect")?.value || "state_change",
    demo_multimodal: Boolean($("#demoMultimodalInput")?.checked),
    weather_condition: $("#weatherConditionSelect")?.value || "clear",
    temperature_c: Number($("#temperatureInput")?.value || 29),
    humidity_pct: Number($("#humidityInput")?.value || 78),
    wifi_people_count: Number($("#wifiPeopleInput")?.value || 42),
  };
}

async function refreshVideoSessionStatus() {
  state.videoSession = await fetchOptionalJson("/api/micro-scene/video-session/status", null);
  renderVideoSessionStatus();
  return state.videoSession;
}

async function startVideoSession() {
  markBusy(true);
  try {
    const result = await fetchJson("/api/micro-scene/video-session/start", {
      method: "POST",
      body: JSON.stringify(videoSessionPayload()),
    });
    state.videoSession = { current: result.session, sessions: [result.session], count: 1 };
    renderVideoSessionStatus();
    showToast("视频采集已启动");
    await delayedRefresh();
  } catch (error) {
    showToast(`视频采集启动失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

async function stopVideoSession() {
  markBusy(true);
  try {
    const sessionId = state.videoSession?.current?.session_id || state.videoSession?.session?.session_id;
    const result = await fetchJson("/api/micro-scene/video-session/stop", {
      method: "POST",
      body: JSON.stringify({ session_id: sessionId }),
    });
    state.videoSession = { current: result.session, sessions: [result.session], count: 1 };
    renderVideoSessionStatus();
    showToast("视频采集已停止");
    await refreshAll();
  } catch (error) {
    showToast(`视频采集停止失败: ${error.message}`);
  } finally {
    markBusy(false);
  }
}

function updateFramePreview(worldState) {
  const image = $("#framePreviewImage");
  const preview = $("#framePreview");
  const fallback = $("#framePreviewFallback");
  if (!image || !preview) return;

  if (!worldState) {
    image.removeAttribute("src");
    preview.classList.add("no-image");
    preview.classList.remove("has-image");
    if (fallback) fallback.textContent = "暂无最新画面";
    return;
  }

  image.onload = () => {
    preview.classList.add("has-image");
    preview.classList.remove("no-image");
  };
  image.onerror = () => {
    image.removeAttribute("src");
    preview.classList.add("no-image");
    preview.classList.remove("has-image");
    if (fallback) fallback.textContent = "画面暂不可用";
  };
  const spaceId = encodeURIComponent(worldState.space_id || ACTIVE_CAMPUS_SPACE_ID);
  image.src = `/api/micro-scene/frame/${spaceId}?t=${Date.now()}`;
}

function initHeroImage() {
  const heroImage = $("#heroImage");
  const heroVisual = $("#heroVisual");
  if (!heroImage || !heroVisual) return;
  const homePage = $("#homePage");

  heroImage.onload = () => {
    heroVisual.classList.add("has-image");
    heroVisual.classList.remove("no-image");
    homePage?.classList.remove("no-image");
  };
  heroImage.onerror = () => {
    console.warn("dx-campus-showcase image failed to load");
    heroVisual.classList.add("no-image");
    heroVisual.classList.remove("has-image");
    homePage?.classList.add("no-image");
  };
  const source = heroImage.dataset.src || heroImage.getAttribute("src");
  if (source && heroImage.getAttribute("src") !== source) heroImage.src = source;
  if (heroImage.complete && heroImage.naturalWidth > 0) heroImage.onload();
}

function renderCampusSites() {
  const container = $("#campusSceneList");
  if (!container) return;
  const sites = (state.campusSites || []).length ? state.campusSites : HOME_CAMPUS_POINTS;
  const selected = state.selectedMonitorSpaceId || GATE_CAMPUS_SPACE_ID;
  container.innerHTML = [
    `<button type="button" class="campus-scene overview ${selected === "overview" ? "active" : ""}" data-space-id="overview"><strong>校园总览</strong><span>campus overview</span></button>`,
    ...sites.map((site) => {
      const selectable = site.space_id === GATE_CAMPUS_SPACE_ID || site.space_id === DINING_CAMPUS_SPACE_ID || site.status === "active";
      const active = site.space_id === selected ? " active" : "";
      const live = site.space_id === GATE_CAMPUS_SPACE_ID ? " live" : "";
      const disabled = selectable ? "" : " disabled";
      const risk = site.risk_level && site.risk_level !== "unknown" ? ` / ${site.risk_level}` : "";
      return `
        <button type="button" class="campus-scene${live}${active}${disabled}" data-space-id="${escapeHtml(site.space_id || "")}" ${selectable ? "" : "disabled"}>
          <strong>${escapeHtml(site.site_name || site.space_id)}</strong>
          <span>${escapeHtml(site.space_id || "-")} / ${escapeHtml(site.status || "-")}${escapeHtml(risk)}</span>
        </button>
      `;
    }),
  ].join("");
}

function renderArbiterStatus() {
  const node = $("#arbiterStatusBody");
  if (!node) return;
  const status = state.arbiterStatus || {};
  const decision = status.last_decision || {};
  node.innerHTML = `
    <div><dt>当前模式</dt><dd>${escapeHtml(status.mode || "active")}</dd></div>
    <div><dt>当前生效场景</dt><dd>${escapeHtml(decision.space_id || ACTIVE_CAMPUS_SPACE_ID)}</dd></div>
    <div><dt>approved</dt><dd>${escapeHtml(status.approved_count ?? 0)}</dd></div>
    <div><dt>suppressed</dt><dd>${escapeHtml(status.suppressed_count ?? 0)}</dd></div>
  `;
}

function renderLearningScorecard() {
  const node = $("#learningScorecardBody");
  if (!node) return;
  const scorecard = state.learningScorecard || {};
  const metrics = scorecard.metrics || {};
  const derived = scorecard.derived || {};
  node.innerHTML = `
    <div><dt>frames</dt><dd>${escapeHtml(metrics.total_frames ?? 0)}</dd></div>
    <div><dt>high risk</dt><dd>${escapeHtml(metrics.high_risk_frames ?? 0)}</dd></div>
    <div><dt>approved</dt><dd>${escapeHtml(metrics.commands_approved ?? 0)}</dd></div>
    <div><dt>suppressed</dt><dd>${escapeHtml(metrics.commands_suppressed ?? 0)}</dd></div>
    <div><dt>ack success</dt><dd>${escapeHtml(derived.ack_success_rate ?? 0)}</dd></div>
  `;
}

function siteStatusLabel(status) {
  if (status === "prediction_demo") return "预测演示";
  return status === "active" || status === "running" ? "运行中" : "接入中";
}

function formatRate(value) {
  const number = Number(value || 0);
  return `${Math.round(number * 100)}%`;
}

function ackRateDisplay(metrics = {}, derived = {}) {
  if (!Number(metrics.acks_received || 0)) return "待接入反馈";
  return formatRate(derived.ack_success_rate);
}

function homeCampusSites() {
  const liveSites = new Map((state.campusSites || []).map((site) => [site.space_id, site]));
  return HOME_CAMPUS_POINTS.map((point) => ({
    ...point,
    ...(liveSites.get(point.space_id) || {}),
    x: point.x,
    y: point.y,
    site_name: (liveSites.get(point.space_id) || {}).site_name || point.site_name,
    status: (liveSites.get(point.space_id) || {}).status || point.status,
    semantic_focus: (liveSites.get(point.space_id) || {}).semantic_focus || point.semantic_focus,
  }));
}

function mapMarkerClass(site) {
  const risk = String(site.risk_level || "unknown").toLowerCase();
  const status = String(site.status || "").toLowerCase();
  if (risk === "high") return "map-high";
  if (risk === "medium") return "map-medium";
  if (status === "prediction_demo") return "map-prediction";
  if (site.space_id === ACTIVE_CAMPUS_SPACE_ID || status === "active" || status === "running") return "map-running";
  return "map-planned";
}

function renderHomepage() {
  renderHomeLearningMetrics();
  renderDiningPrediction();
}

function renderHomeLearningMetrics() {
  const container = $("#homeLearningMetrics");
  if (!container) return;
  const scorecard = state.learningScorecard || {};
  const metrics = scorecard.metrics || {};
  const derived = scorecard.derived || {};
  const ackRate = ratioToPercent(derived.ack_success_rate ?? metrics.ack_success_rate);
  const avgImprove = derived.avg_observed_improvement_minutes ?? metrics.avg_observed_improvement_minutes;
  const items = [
    {
      label: "命令生成",
      value: metrics.commands_generated ?? "—",
      hint: "Agent 输出",
    },
    {
      label: "ACK 成功率",
      value: Number.isFinite(ackRate) ? `${Math.round(ackRate)}%` : "待反馈",
      hint: Number(metrics.acks_received || 0) ? `${metrics.ack_success ?? 0}/${metrics.acks_received ?? 0} 已确认` : "等待设备确认",
    },
    {
      label: "反馈样本",
      value: metrics.feedback_received ?? "—",
      hint: "学习闭环",
    },
    {
      label: "平均改善时间",
      value: avgImprove == null ? "—" : `${avgImprove} min`,
      hint: avgImprove ? "观测改善" : "待积累",
    },
  ];
  container.innerHTML = `
    ${items.map((item) => `
      <article class="dx-overlay-metric">
        <span class="dx-overlay-metric-label">${escapeHtml(item.label)}</span>
        <strong class="dx-overlay-metric-value">${escapeHtml(item.value)}</strong>
        <small class="dx-overlay-metric-note">${escapeHtml(item.hint)}</small>
      </article>
    `).join("")}
  `;
}

function ratioToPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return Number.NaN;
  return Math.max(0, Math.min(100, number <= 1 ? number * 100 : number));
}

function scaledGauge(value, target = 100) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.max(12, Math.min(96, (number / Math.max(target, 1)) * 100));
}

function iconSvg(paths) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
}

function iconCommand() {
  return iconSvg(`<path d="M4 12 20 4l-5 16-3-6-8-2Z"/><path d="m12 14 3-4"/>`);
}

function iconShield() {
  return iconSvg(`<path d="M12 3 5 6v5c0 4.2 2.8 7.8 7 10 4.2-2.2 7-5.8 7-10V6l-7-3Z"/><path d="m8.8 12 2.2 2.2 4.5-5"/>`);
}

function iconCheck() {
  return iconSvg(`<circle cx="12" cy="12" r="8"/><path d="m8.5 12.2 2.2 2.2 4.8-5"/>`);
}

function iconFeedback() {
  return iconSvg(`<path d="M6 5h12v14H6z"/><path d="M9 8h6M9 12h6M9 16h3"/>`);
}

function iconClock() {
  return iconSvg(`<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>`);
}

function iconPeople() {
  return iconSvg(`<circle cx="9" cy="8" r="3"/><circle cx="16" cy="9" r="2.4"/><path d="M4 20c.7-3.4 2.5-5.2 5-5.2s4.3 1.8 5 5.2"/><path d="M13.5 15.5c2.6.2 4.3 1.7 4.8 4.5"/>`);
}

function iconChair() {
  return iconSvg(`<path d="M8 4h7a2 2 0 0 1 2 2v7H8V4Z"/><path d="M6 10h2v9M17 13h2v6M7 19h11"/>`);
}

function percentText(value) {
  if (value == null || Number.isNaN(Number(value))) return "-";
  return `${Math.round(Number(value) * 100)}%`;
}

function modeLabel(mode) {
  return ({
    dining: "就餐",
    transition: "过渡",
    study_social: "轻学习/交流",
    self_study_social: "自习优先 / 交流混合",
    cleaning: "清洁",
  })[mode] || mode || "-";
}

function pressureLabel(value) {
  return ({
    low: "低",
    medium: "中",
    high: "高",
  })[value] || value || "-";
}

function renderPredictionMetric(label, value, extraClass = "") {
  return `
    <div class="prediction-metric ${extraClass}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value ?? "-")}</strong>
    </div>
  `;
}

function seriesPath(points, key, { width = 360, height = 130, padding = 18, min = 0, max = 1 } = {}) {
  if (!points.length) return "";
  const span = Math.max(points.length - 1, 1);
  return points.map((point, index) => {
    const raw = Number(point[key] || 0);
    const x = padding + (index / span) * (width - padding * 2);
    const y = height - padding - ((raw - min) / Math.max(max - min, 0.001)) * (height - padding * 2);
    return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");
}

function renderPredictionTrend(series = []) {
  const points = series.slice(-18);
  if (!points.length) return `<div class="empty compact">等待预测趋势数据</div>`;
  const maxTx = Math.max(...points.map((item) => Number(item.transaction_count || 0)), 1);
  return `
    <svg class="prediction-chart" viewBox="0 0 360 130" role="img" aria-label="食堂共享区座位占用率与消费笔数趋势">
      <path class="chart-grid" d="M18 26 H342 M18 65 H342 M18 104 H342" />
      <path class="chart-line occupancy" d="${escapeHtml(seriesPath(points, "occupancy_rate"))}" />
      <path class="chart-line transaction" d="${escapeHtml(seriesPath(points, "transaction_count", { min: 0, max: maxTx }))}" />
      <g class="chart-legend">
        <text x="18" y="120">座位占用率</text>
        <text x="130" y="120">消费笔数</text>
      </g>
    </svg>
  `;
}

function trendFromRecentSeries(series = []) {
  const rows = Array.isArray(series) ? series : [];
  return {
    occupancy_rate_series: rows.map((item) => item?.occupancy_rate),
    transaction_count_series: rows.map((item) => item?.transaction_count),
  };
}

function normalizedPolyline(values, { width = 560, height = 150, left = 42, right = 28, top = 28, bottom = 26, min = 0, max = 1, normalizer } = {}) {
  const series = values.map((value) => Number(value)).filter((value) => Number.isFinite(value));
  if (!series.length) return "";
  const span = Math.max(series.length - 1, 1);
  const range = Math.max(max - min, 0.001);
  return series.map((value, index) => {
    const normalizedValue = typeof normalizer === "function" ? normalizer(value) : value;
    const x = left + (index / span) * (width - left - right);
    const y = height - bottom - ((normalizedValue - min) / range) * (height - top - bottom);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

function renderDiningTrendSvg(trend = {}, options = {}) {
  const isMonitor = options.variant === "monitor";
  const width = isMonitor ? 640 : 560;
  const height = isMonitor ? 260 : 150;
  const bounds = isMonitor
    ? { width, height, left: 54, right: 36, top: 36, bottom: 38 }
    : { width, height, left: 42, right: 28, top: 28, bottom: 26 };
  const occupancy = Array.isArray(trend.occupancy_rate_series) ? trend.occupancy_rate_series.map(Number) : [];
  const transactions = Array.isArray(trend.transaction_count_series) ? trend.transaction_count_series.map(Number) : [];
  const hasOccupancy = occupancy.some((value) => Number.isFinite(value));
  const maxTx = Math.max(...transactions.filter((value) => Number.isFinite(value)), 1);
  const occupancyLine = hasOccupancy ? normalizedPolyline(occupancy, { ...bounds, min: 0, max: 1, normalizer: (value) => value > 1 ? value / 100 : value }) : "";
  const txLine = transactions.some((value) => Number.isFinite(value))
    ? normalizedPolyline(transactions, { ...bounds, min: 0, max: maxTx })
    : "";
  const lastOccupancy = occupancy.slice().reverse().find((value) => Number.isFinite(value));
  let lastIndex = occupancy.length - 1;
  while (lastIndex > 0 && !Number.isFinite(occupancy[lastIndex])) lastIndex -= 1;
  const lastX = bounds.left + (Math.max(lastIndex, 0) / Math.max(occupancy.length - 1, 1)) * (width - bounds.left - bounds.right);
  const lastRatio = Number(lastOccupancy || 0) > 1 ? Number(lastOccupancy || 0) / 100 : Number(lastOccupancy || 0);
  const lastY = height - bounds.bottom - lastRatio * (height - bounds.top - bounds.bottom);
  const title = options.title || "占用率趋势（今日）";
  const plotRight = width - bounds.right;
  const plotBottom = height - bounds.bottom;
  const plotMidY = bounds.top + (plotBottom - bounds.top) / 2;
  const xTickY = height - (isMonitor ? 14 : 6);
  const labelFont = isMonitor ? 12 : 10;
  const titleFont = isMonitor ? 12 : 10;
  const lineWidth = isMonitor ? 4 : 3;
  const legendY = isMonitor ? 20 : 14;
  const legendX = isMonitor ? width - 270 : width - 238;
  const valueX = Math.min(lastX + 8, width - bounds.right - 44);
  const valueY = Math.max(lastY - 8, bounds.top + 9);
  return `
    <svg class="dx-dining-trend-svg ${escapeHtml(options.variant || "")}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="${isMonitor ? "xMidYMid meet" : "none"}" role="img" aria-label="食堂共享区占用率与消费笔数趋势" style="--trend-line-width:${lineWidth};--trend-transaction-width:${Math.max(lineWidth - 0.4, 2.4)};--trend-label-size:${labelFont}px;--trend-title-size:${titleFont}px">
      <rect class="dx-trend-bg" x="0" y="0" width="${width}" height="${height}" rx="8" />
      <text class="dx-trend-title" x="${bounds.left}" y="${isMonitor ? 22 : 16}">${escapeHtml(title)}</text>
      <g class="dx-trend-legend">
        <line x1="${legendX}" y1="${legendY}" x2="${legendX + 24}" y2="${legendY}" class="occupancy" />
        <text x="${legendX + 30}" y="${legendY + 3}">座位占用率</text>
        <line x1="${legendX + 116}" y1="${legendY}" x2="${legendX + 140}" y2="${legendY}" class="transaction" />
        <text x="${legendX + 146}" y="${legendY + 3}">消费笔数</text>
      </g>
      <path class="dx-trend-grid" d="M${bounds.left} ${bounds.top} H${plotRight} M${bounds.left} ${plotMidY.toFixed(1)} H${plotRight} M${bounds.left} ${plotBottom} H${plotRight}" />
      <g class="dx-trend-y-axis">
        <text x="${isMonitor ? 12 : 8}" y="${bounds.top + 4}">100%</text>
        <text x="${isMonitor ? 20 : 14}" y="${plotMidY + 4}">50%</text>
        <text x="${isMonitor ? 28 : 20}" y="${plotBottom + 4}">0%</text>
      </g>
      ${occupancyLine ? `<polyline class="dx-trend-line occupancy" points="${escapeHtml(occupancyLine)}" />` : ""}
      ${txLine ? `<polyline class="dx-trend-line transaction" points="${escapeHtml(txLine)}" />` : ""}
      ${hasOccupancy ? `<circle class="dx-trend-end" cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="4.5" />
      <text class="dx-trend-value" x="${valueX.toFixed(1)}" y="${valueY.toFixed(1)}">${escapeHtml(`${Math.round(ratioToPercent(lastOccupancy))}%`)}</text>` : `<text class="dx-trend-empty" x="${width / 2 - 48}" y="${height / 2 + 4}">等待预测趋势数据</text>`}
      <g class="dx-trend-axis">
        <text x="${bounds.left}" y="${xTickY}">00:00</text>
        <text x="${(bounds.left + (plotRight - bounds.left) * 0.25 - 13).toFixed(1)}" y="${xTickY}">06:00</text>
        <text x="${(bounds.left + (plotRight - bounds.left) * 0.5 - 13).toFixed(1)}" y="${xTickY}">12:00</text>
        <text x="${(bounds.left + (plotRight - bounds.left) * 0.75 - 13).toFixed(1)}" y="${xTickY}">18:00</text>
        <text x="${plotRight - 26}" y="${xTickY}">24:00</text>
      </g>
    </svg>
  `;
}

function renderDiningPrediction() {
  const container = $("#diningPredictionBody");
  if (!container) return;
  const payload = state.diningPrediction;
  if (!payload || payload.ok === false) {
    container.innerHTML = `<div class="empty compact">等待食堂共享区预测数据</div>`;
    return;
  }
  const forecast = payload.forecast || {};
  const recommendations = payload.recommendations || [];
  const primaryRecommendation = recommendations[0];
  const switchText = forecast.recommended_switch_time || "等待预测";
  const durationText = forecast.estimated_duration_minutes == null ? "预计时长 —" : `预计时长 ${forecast.estimated_duration_minutes} min`;
  const actionText = primaryRecommendation?.message || "等待食堂运营预测";
  container.innerHTML = `
    <article class="dx-showcase-dining-time">
      <span>食堂共享区 · 建议切换时间</span>
      <strong>${escapeHtml(switchText)}</strong>
      <small>${escapeHtml(durationText)}</small>
    </article>
    <article class="dx-showcase-dining-action">
      <span>建议动作</span>
      <p>${escapeHtml(actionText)}</p>
      <small>推荐策略</small>
    </article>
  `;
}

function diningPredictionCommands(payload = state.diningPrediction) {
  const predictionId = payload?.prediction_id;
  const signature = payload?.state_signature;
  return (state.commandHistory || []).filter((command) => {
    if (command.scenario_id !== "dining_space_flex_prediction") return false;
    const params = command.command?.params || {};
    return (predictionId && params.prediction_id === predictionId) || (signature && params.state_signature === signature);
  });
}

function sceneNameFor(spaceId) {
  if (spaceId === DINING_CAMPUS_SPACE_ID) return "食堂共享区";
  if (spaceId === GATE_CAMPUS_SPACE_ID) return "校门口候车点";
  return spaceId || "-";
}

function shortSignature(value) {
  const text = String(value || "-");
  return text.length > 18 ? `${text.slice(0, 8)}...${text.slice(-6)}` : text;
}

function renderSceneTabs() {
  const node = $("#dxSceneTabs");
  if (!node) return;
  const selected = state.selectedMonitorSpaceId || GATE_CAMPUS_SPACE_ID;
  const tabs = [
    [GATE_CAMPUS_SPACE_ID, "校门口候车点 · 实时感知", false],
    [DINING_CAMPUS_SPACE_ID, "食堂共享区 · 预测运营", false],
    ["shuttle_bus_stop", "校园巴士站 · 接入中", true],
    ["library_plaza", "图书馆前广场 · 接入中", true],
    ["dorm_road_crossing", "宿舍区路口 · 接入中", true],
  ];
  node.innerHTML = tabs.map(([spaceId, label, disabled]) => `
    <button type="button" data-space-id="${escapeHtml(spaceId)}" class="${selected === spaceId ? "active" : ""}" ${disabled ? "disabled" : ""}>${escapeHtml(label)}</button>
  `).join("");
}

function renderPanelMetric(label, value, className = "") {
  return `
    <article class="dx-panel-metric ${escapeHtml(className)}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value ?? "-")}</strong>
    </article>
  `;
}

function latestRawRef(worldState) {
  return last(worldState?.terminal_refs || []) || last(worldState?.raw_refs || []) || {};
}

function gateRiskAdvice(worldState) {
  const risk = worldState?.risk_phase || worldState?.safety?.risk_level || "low";
  if (risk === "high") return "风险等级：高，建议优先执行人流疏导与信息引导。";
  if (risk === "medium") return "风险等级：中，建议关注人车混行与队列外溢。";
  return "风险等级：低，保持观察并等待状态变化触发。";
}

function renderGatePrimaryPanel() {
  const node = $("#monitorPrimaryPanel");
  if (!node) return;
  const worldState = latestWorldState();
  const runtimeHints = worldState?.runtime_hints || {};
  const rawRef = latestRawRef(worldState);
  const risk = worldState?.risk_phase || worldState?.safety?.risk_level || "low";
  const frameProgress = runtimeHints.frame_index && runtimeHints.frame_count ? `${runtimeHints.frame_index}/${runtimeHints.frame_count}` : "-";
  const videoTimestamp = runtimeHints.video_timestamp_ms == null ? "-" : `${runtimeHints.video_timestamp_ms} ms`;
  node.innerHTML = `
    <section class="dx-panel-card dx-primary-scene-card">
      <header class="dx-split-title">
        <div>
          <p>Current Scene State</p>
          <h2>当前场景主状态</h2>
          <div class="scene-name">校门口候车点</div>
        </div>
        <span class="mini-badge">${escapeHtml(timeOnly(worldState?.updated_at) || "waiting")}</span>
      </header>
      <div id="framePreview" class="frame-preview ${worldState ? "" : "no-image"}">
        <img id="framePreviewImage" alt="latest micro-scene frame preview">
        <span id="framePreviewFallback">暂无最新画面</span>
      </div>
      <div class="dx-video-meta">
        ${renderPanelMetric("frame", frameProgress)}
        ${renderPanelMetric("timestamp", videoTimestamp)}
        ${renderPanelMetric("source", sourceLabelFor(rawRef.source_type))}
      </div>
      <div class="video-control-panel compact">
        <label class="video-path-field"><span>视频路径</span><input id="videoPathInput" type="text" value="tools/micro_scene_sensor/input_videos/demo.mp4"></label>
        <label><span>间隔</span><input id="videoIntervalInput" type="number" min="1" step="1" value="7"></label>
        <label><span>帧数</span><input id="videoMaxFramesInput" type="number" min="1" step="1" value="3"></label>
        <label><span>Agent</span><select id="videoAgentModeSelect"><option value="state_change" selected>state_change</option><option value="observe_only">observe_only</option><option value="trigger">trigger</option><option value="every_n">every_n</option><option value="always">always</option></select></label>
        <label><span>天气</span><select id="weatherConditionSelect"><option value="clear" selected>晴</option><option value="rain">雨</option><option value="snow">雪</option></select></label>
        <label><span>温度</span><input id="temperatureInput" type="number" step="0.5" value="29"></label>
        <label><span>湿度</span><input id="humidityInput" type="number" min="0" max="100" step="1" value="78"></label>
        <label><span>WiFi</span><input id="wifiPeopleInput" type="number" min="0" step="1" value="42"></label>
        <label class="video-toggle-field"><span>多源</span><input id="demoMultimodalInput" type="checkbox"></label>
        <div class="video-control-actions">
          <button id="startVideoSessionButton" type="button" class="primary">开始采集</button>
          <button id="stopVideoSessionButton" type="button">停止采集</button>
          <button id="refreshVideoSessionButton" type="button">刷新状态</button>
        </div>
        <div id="videoSessionStatus" class="video-session-status">waiting</div>
      </div>
      <article class="dx-risk-card ${escapeHtml(riskClass(risk))}">
        <span>risk_phase</span>
        <strong>${escapeHtml(String(risk).toUpperCase())}</strong>
        <p>${escapeHtml(gateRiskAdvice(worldState))}</p>
      </article>
    </section>
  `;
  updateFramePreview(worldState);
  renderVideoSessionStatus();
}

function renderGateSemanticAgentPanel() {
  const node = $("#monitorCenterPanel");
  if (!node) return;
  const worldState = latestWorldState();
  const signals = worldState?.signals || {};
  const runtimeHints = worldState?.runtime_hints || {};
  const video = signals.video || {};
  const weather = signals.weather || {};
  const environment = signals.environment || {};
  const occupancy = signals.occupancy || {};
  const fusion = signals.fusion || {};
  const turn = latestTurn();
  const frameIndex = runtimeHints.frame_index || 1;
  node.innerHTML = `
    <section class="dx-panel-card">
      <header class="dx-split-title">
        <div>
          <p>Scene Semantics & Agent</p>
          <h2>场景语义与 Agent</h2>
        </div>
      </header>
      <div class="dx-world-state-grid">
        ${renderPanelMetric("risk_phase", worldState?.risk_phase || worldState?.safety?.risk_level || "-")}
        ${renderPanelMetric("state_changed", worldState ? String(Boolean(worldState.state_changed)) : "-")}
        ${renderPanelMetric("stage_transition", worldState?.scene_stage_transition || "-")}
        ${renderPanelMetric("state_signature", shortSignature(worldState?.state_signature), "wide")}
      </div>
    </section>
    <section class="dx-panel-card">
      <header class="dx-compact-head"><h3>多源语义融合</h3><span>${worldState ? "fusion view" : "waiting"}</span></header>
      <div class="dx-fusion-list">
        ${renderPanelMetric("video", `行人 ${video.pedestrian_level || signals.pedestrian_level || "-"} / 车辆 ${video.vehicle_level || signals.vehicle_level || "-"} / 队列 ${video.queue_pressure || signals.queue_pressure || "-"}`, "wide")}
        ${renderPanelMetric("weather", weather.condition || "-")}
        ${renderPanelMetric("environment", `${environment.temperature_c ?? "-"} C / ${environment.humidity_pct ?? "-"}%`)}
        ${renderPanelMetric("occupancy", `WiFi ${occupancy.wifi_people_count ?? "-"}`)}
        ${renderPanelMetric("fusion", `${(fusion.risk_modifiers || []).join(", ") || "-"} / ${fusion.action_intensity || "-"}`, "wide")}
      </div>
    </section>
    <section class="dx-panel-card">
      <header class="dx-compact-head"><h3>Agent Trace / state_change</h3><span>${escapeHtml(turn?.planner_decision?.provider?.llm_status || "trace")}</span></header>
      <div class="dx-agent-timeline">
        <article class="${frameIndex === 1 ? "active" : ""}"><strong>frame 1</strong><span>触发 Agent</span><em>state_change baseline</em></article>
        <article class="${worldState?.state_changed === false ? "active skipped" : ""}"><strong>frame 2</strong><span>no_state_change</span><em>跳过 LLM</em></article>
        <article class="${worldState?.scene_stage_transition && worldState.scene_stage_transition !== "unchanged" ? "active" : ""}"><strong>frame 3</strong><span>阶段变化触发</span><em>${escapeHtml(worldState?.scene_stage_transition || "waiting")}</em></article>
      </div>
    </section>
  `;
}

function renderDiningPrimaryPanel() {
  const node = $("#monitorPrimaryPanel");
  if (!node) return;
  const payload = state.diningPrediction;
  const current = payload?.current_state || {};
  node.innerHTML = `
    <section class="dx-panel-card dx-primary-scene-card dining">
      <header class="dx-split-title">
        <div>
          <p>Current Scene State</p>
          <h2>当前场景主状态</h2>
          <div class="scene-name">食堂共享区</div>
        </div>
        <span class="demo-data-badge">演示数据</span>
      </header>
      <div class="dx-dining-state-grid">
        ${renderPanelMetric("当前空间模式", modeLabel(current.flexible_space_mode), "wide")}
        ${renderPanelMetric("座位容量", current.seat_capacity)}
        ${renderPanelMetric("已占座位", current.occupied_seats)}
        ${renderPanelMetric("闲置座位", current.idle_seats, "green")}
        ${renderPanelMetric("占用率", percentText(current.occupancy_rate), "green")}
        ${renderPanelMetric("WiFi 人数估计", current.wifi_people_count)}
        ${renderPanelMetric("消费笔数", current.transaction_count)}
        ${renderPanelMetric("视频座位占用等级", current.video_seat_occupancy_level)}
      </div>
    </section>
  `;
}

function renderDiningPredictionAgentPanel() {
  const node = $("#monitorCenterPanel");
  if (!node) return;
  const payload = state.diningPrediction;
  if (!payload || payload.ok === false) {
    node.innerHTML = `<section class="dx-panel-card"><div class="empty compact">等待食堂共享区预测数据</div></section>`;
    return;
  }
  const forecast = payload.forecast || {};
  const trend = payload.trend || {};
  const recommendations = payload.recommendations || [];
  const commands = diningPredictionCommands(payload);
  const ackedCount = commands.filter((command) => command.latest_device_ack).length;
  node.innerHTML = `
    <section class="dx-panel-card">
      <header class="dx-split-title">
        <div>
          <p>Prediction Ops & Agent</p>
          <h2>预测运营与 Agent</h2>
        </div>
        <button id="dispatchDiningPredictionButton" type="button" class="primary">生成食堂行动建议</button>
      </header>
      <div class="dx-world-state-grid">
        ${renderPanelMetric("预测占用率", percentText(forecast.predicted_occupancy_rate), "green")}
        ${renderPanelMetric("预测闲置座位", forecast.predicted_idle_seats)}
        ${renderPanelMetric("座位压力", pressureLabel(forecast.predicted_seat_pressure))}
        ${renderPanelMetric("建议空间模式", modeLabel(forecast.predicted_flexible_space_mode), "wide green")}
        ${renderPanelMetric("建议切换时间", `${forecast.recommended_switch_in_minutes ?? 0} 分钟`)}
        ${renderPanelMetric("预计清场/消散", `${forecast.estimated_clearance_minutes ?? "-"} 分钟`)}
        ${renderPanelMetric("置信度", percentText(forecast.confidence))}
      </div>
      <div id="diningDispatchStatus" class="dx-dispatch-status">
        ${commands.length ? `已生成 ${commands.length} 条命令 / ACK ${ackedCount}` : "暂无食堂行动命令"}
      </div>
    </section>
    <section class="dx-panel-card">
      <header class="dx-compact-head"><h3>趋势图</h3><span>${escapeHtml(trend.seat_pressure_direction || "stable")}</span></header>
      <div class="dx-monitor-dining-trend">
        ${renderDiningTrendSvg(
          trend.occupancy_rate_series?.length ? trend : trendFromRecentSeries(payload.recent_series || []),
          { variant: "monitor", title: "食堂共享区趋势" },
        )}
      </div>
    </section>
    <section class="dx-panel-card">
      <header class="dx-compact-head"><h3>Recommendations</h3><span>${escapeHtml(payload.prediction_id || "-")}</span></header>
      <div class="recommendation-list">
        ${recommendations.map((item) => `
          <article class="${escapeHtml(item.level || "info")}">
            <span>${escapeHtml(item.target || "log")}</span>
            <strong>${escapeHtml(item.message || "-")}</strong>
          </article>
        `).join("") || `<div class="empty compact">暂无建议</div>`}
      </div>
    </section>
  `;
}

function commandsForSpace(spaceId) {
  return virtualCommands().filter((command) => {
    const params = command.command?.params || {};
    if (command.space_id === spaceId || params.site_id === spaceId || params.space_id === spaceId) return true;
    if (spaceId === DINING_CAMPUS_SPACE_ID && command.scenario_id === "dining_space_flex_prediction") return true;
    if (spaceId === GATE_CAMPUS_SPACE_ID && command.scenario_id === "micro_scene_campus_gate_transit_stop") return true;
    return false;
  });
}

function renderActionCommand(command) {
  const params = command.command?.params || {};
  const ack = commandAck(command);
  const priority = String(params.priority || command.priority || "low").toLowerCase();
  return `
    <article class="command-card ${ack ? "acked" : "pending"} priority-${escapeHtml(priority)}">
      <div class="command-card-head">
        <strong>${escapeHtml(command.target_id || "-")}</strong>
        <span>${escapeHtml(priority.toUpperCase())}</span>
      </div>
      <p>${escapeHtml(params.message || params.recommendation_message || params.task_id || "")}</p>
      <dl>
        <div><dt>command.type</dt><dd>${escapeHtml(commandType(command))}</dd></div>
        <div><dt>prediction</dt><dd>${escapeHtml(params.prediction_id || "-")}</dd></div>
        <div><dt>mode</dt><dd>${escapeHtml(modeLabel(params.predicted_flexible_space_mode) || "-")}</dd></div>
        <div><dt>switch</dt><dd>${escapeHtml(params.recommended_switch_in_minutes == null ? "-" : `${params.recommended_switch_in_minutes} min`)}</dd></div>
        <div><dt>ACK</dt><dd>${escapeHtml(ack?.status || "pending")}</dd></div>
      </dl>
    </article>
  `;
}

function renderActionLoopPanel(spaceId) {
  const node = $("#monitorRightPanel");
  if (!node) return;
  const commands = commandsForSpace(spaceId).slice(-8).reverse();
  const commandIds = new Set(commands.map((command) => command.message_id));
  const acks = [
    ...commands.map(commandAck).filter(Boolean),
    ...(state.ackHistory || []).filter((ack) => ack.space_id === spaceId || commandIds.has(ack.message_id)),
  ].slice(-8).reverse();
  const metrics = state.learningScorecard?.metrics || {};
  const derived = state.learningScorecard?.derived || {};
  const emptyText = spaceId === DINING_CAMPUS_SPACE_ID
    ? "暂无食堂行动命令，请点击生成食堂行动建议"
    : "暂无校门口行动命令，等待状态变化触发 Agent";
  node.innerHTML = `
    <section class="dx-panel-card">
      <header class="dx-split-title">
        <div>
          <p>Action Loop</p>
          <h2>行动闭环</h2>
          <div class="scene-name">${escapeHtml(sceneNameFor(spaceId))}</div>
        </div>
        <button type="button" data-open-virtual-device>打开虚拟设备端</button>
      </header>
      <div class="command-list">
        ${commands.length ? commands.map(renderActionCommand).join("") : `<div class="empty compact">${escapeHtml(emptyText)}</div>`}
      </div>
    </section>
    <section class="dx-panel-card">
      <header class="dx-compact-head"><h3>ACK / Feedback Log</h3><span>${acks.length}</span></header>
      <div class="ack-list">
        ${acks.length ? acks.map((ack) => `
          <article class="ack-card">
            <div class="command-card-head">
              <strong>${escapeHtml(ack.target_id || "-")}</strong>
              <span class="${statusClass(ack.status)}">${escapeHtml(ack.status || "-")}</span>
            </div>
            <dl>
              <div><dt>stage</dt><dd>${escapeHtml(ack.stage || "-")}</dd></div>
              <div><dt>time</dt><dd>${escapeHtml(timeOnly(ack.device_time))}</dd></div>
            </dl>
          </article>
        `).join("") : `<div class="empty compact">等待 ACK / feedback</div>`}
      </div>
    </section>
    <section class="dx-panel-card">
      <header class="dx-compact-head"><h3>学习评估</h3><span>online</span></header>
      <div class="dx-learning-mini">
        ${renderPanelMetric("feedback_received", metrics.feedback_received ?? 0)}
        ${renderPanelMetric("avg_improvement", `${derived.avg_observed_improvement_minutes ?? 0} min`)}
        ${renderPanelMetric("actions_taken", metrics.actions_taken ?? 0)}
      </div>
    </section>
  `;
}

function renderMonitorPage() {
  renderSceneTabs();
  const selected = state.selectedMonitorSpaceId || GATE_CAMPUS_SPACE_ID;
  if (selected === DINING_CAMPUS_SPACE_ID) {
    renderDiningPrimaryPanel();
    renderDiningPredictionAgentPanel();
    renderActionLoopPanel(DINING_CAMPUS_SPACE_ID);
    return;
  }
  renderGatePrimaryPanel();
  renderGateSemanticAgentPanel();
  renderActionLoopPanel(GATE_CAMPUS_SPACE_ID);
}

function renderMonitorSceneViews() {
  renderMonitorPage();
}

async function dispatchDiningPrediction() {
  state.selectedMonitorSpaceId = DINING_CAMPUS_SPACE_ID;
  const button = $("#dispatchDiningPredictionButton");
  const status = $("#diningDispatchStatus");
  button?.setAttribute("disabled", "true");
  if (status) status.textContent = "生成中...";
  try {
    const result = await fetchJson("/api/dingxiang/prediction/dining-space/dispatch", {
      method: "POST",
      body: JSON.stringify({ site_id: DINING_CAMPUS_SPACE_ID, horizon_minutes: 30, demo_profile: DINING_DEMO_PROFILE }),
    });
    state.diningDispatch = result;
    const count = result.command_count ?? result.commands?.length ?? 0;
    if (status) {
      status.textContent = result.suppressed_by_same_prediction ? "同一预测已下发" : `已生成 ${count} 条`;
    }
    showToast(result.suppressed_by_same_prediction ? "同一食堂预测已下发，未重复生成" : `食堂行动建议 ${count} 条`);
    await delayedRefresh();
    renderMonitorPage();
  } catch (error) {
    if (status) status.textContent = "生成失败";
    showToast(`食堂行动建议失败: ${error.message}`);
  } finally {
    button?.removeAttribute("disabled");
  }
}

function latestWorldState() {
  return state.worldStates?.[ACTIVE_CAMPUS_SPACE_ID] || null;
}

function stepView(step) {
  const tool = step.tool_name || "";
  const stage = step.stage || "";
  const title = scrubForDisplay(step.title || stage || "step");
  if (tool.includes("observe_scene")) return { layer: "l1", badge: "L1 采样", title: "多源采样进入中枢", summary: step.summary || "场地与机器人感知语义进入当前回合。" };
  if (tool.includes("retrieve_context")) return { layer: "l2", badge: "L2 上下文", title: "检索短期状态与长期记忆", summary: step.summary || "读取 world state、近期命令、ACK 与记忆卡。" };
  if (tool.includes("select_scene_policy")) return { layer: "l3", badge: "L3 推理", title: "意图生成与场景策略", summary: step.summary || "选择热感清凉或声音鸡尾酒策略。" };
  if (stage.includes("runtime.llm")) return { layer: "l3", badge: "L3 模型", title: "V4 Flash 模型回合", summary: step.summary || "模型在工具约束下推进推理。" };
  if (stage.includes("runtime.fast_layer")) return { layer: "l2", badge: "快层", title: "快层处理反馈帧", summary: step.summary || "反馈或低优先级输入不等待模型回合。" };
  if (stage.includes("runtime.tool")) return { layer: "l3", badge: "L3 工具", title: title || "模型调用工具", summary: step.summary || "注册工具被模型调用并返回结果。" };
  if (tool.includes("plan_device_commands")) return { layer: "l3", badge: "L3 工具", title: "编排设备工具", summary: step.summary || "把策略翻译为标准 DeviceCommand。" };
  if (tool.includes("emit_device_command")) return { layer: "l3", badge: "L3 执行", title: "联动输出", summary: step.summary || "喷雾、音乐、投影或机器人动作进入设备协议。" };
  if (stage.includes("dispatch")) return { layer: "l3", badge: "L3 下发", title: "DeviceCommand 下发", summary: step.summary || "通过 HTTP/轮询/网关路由到设备。" };
  if (tool.includes("record_physical_feedback") || stage.includes("ack")) return { layer: "l4", badge: "L4 评估", title: "反馈评估", summary: step.summary || "机器人或设备 ACK 回到中枢。" };
  if (stage.includes("public_trace")) return { layer: "l3", badge: "轨迹", title: "公开轨迹抽取", summary: step.summary || "抽取可展示的推理/执行链。" };
  return { layer: "l3", badge: "RUN", title, summary: step.summary || "" };
}

function renderTrajectory() {
  const turn = latestTurn();
  const container = $("#agentTraceSummary");
  if (!container) return;
  if (!turn) {
    $("#traceCommandCount").textContent = "0 commands";
    container.innerHTML = `<div class="empty compact">暂无 Agent 回合</div>`;
    return;
  }
  const provider = turn.planner_decision?.provider || {};
  const commands = (turn.commands || []).filter(isVirtualCommand);
  const llmStatus = provider.llm_status || turn.llm_attempt?.status || "-";
  $("#traceCommandCount").textContent = `${commands.length} commands`;
  container.innerHTML = `
    ${renderMetric("scenario_id", turn.scenario_id || turn.planner_decision?.scenario_id || "observe_only")}
    ${renderMetric("intent", turn.intent || turn.planner_decision?.intent || "-")}
    ${renderMetric("llm_status", llmStatus)}
    ${renderMetric("model", provider.model || turn.llm_attempt?.model || "-")}
    ${renderMetric("command_count", commands.length)}
  `;
}

function renderStep(step) {
  const view = stepView(step);
  const selected = step.step_id === state.selectedStepId ? " selected" : "";
  return `
    <article class="step ${escapeHtml(view.layer)}${selected}" data-step-id="${escapeHtml(step.step_id)}">
      <button class="step-main" type="button" data-step-id="${escapeHtml(step.step_id)}">
        <span class="step-icon">${escapeHtml(view.badge)}</span>
        <span class="step-copy">
          <span class="step-title">${escapeHtml(view.title)}</span>
          <span class="step-summary">${escapeHtml(view.summary)}</span>
          <span class="step-raw">${escapeHtml(String(step.tool_name || step.stage || "").replaceAll("hermes", "runtime"))}</span>
        </span>
        <span class="step-status ${statusClass(step.status)}">${escapeHtml(step.status || "done")}</span>
      </button>
    </article>
  `;
}

function renderInspector() {
  const raw = $("#rawJsonBody");
  if (!raw) return;
  raw.innerHTML = pretty({
    world_state: latestWorldState(),
    latest_turn: latestTurn(),
    virtual_commands: virtualCommands(),
    virtual_acks: (state.ackHistory || []).filter((ack) => String(ack.target_id || "").startsWith(VIRTUAL_TARGET_PREFIX)),
  });
}

function timeOnly(value) {
  if (!value) return "";
  const text = String(value);
  const match = text.match(/T(\d\d:\d\d:\d\d)/);
  return match ? match[1] : text.slice(11, 19);
}

function bindEvents() {
  const bind = (selector, eventName, handler) => {
    const node = $(selector);
    if (node) node.addEventListener(eventName, handler);
  };
  $$(".nav-link").forEach((link) => {
    link.addEventListener("click", (event) => {
      if (!link.dataset.page) return;
      event.preventDefault();
      setPage(link.dataset.page, true);
      refreshAll();
    });
  });
  $$("[data-navigate-page]").forEach((button) => {
    button.addEventListener("click", () => {
      setPage(button.dataset.navigatePage, true);
      refreshAll();
    });
  });
  $$("[data-scroll-target]").forEach((button) => {
    button.addEventListener("click", () => {
      document.getElementById(button.dataset.scrollTarget)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  initHeroImage();
  window.addEventListener("popstate", () => setPage(routeToPage(), false));
  $$(".preset").forEach((button) => {
    button.addEventListener("click", () => setActiveFrame(button.dataset.frame));
  });
  bind("#refreshButton", "click", () => {
    loadIoRegistry();
    refreshAll();
  });
  bind("#startVideoSessionButton", "click", startVideoSession);
  bind("#stopVideoSessionButton", "click", stopVideoSession);
  bind("#refreshVideoSessionButton", "click", refreshVideoSessionStatus);
  bind("#campusSceneList", "click", (event) => {
    const button = event.target.closest("[data-space-id]");
    if (!button || button.disabled) return;
    const spaceId = button.dataset.spaceId;
    state.selectedMonitorSpaceId = spaceId === "overview" ? GATE_CAMPUS_SPACE_ID : spaceId;
    renderCampusSites();
    renderMonitorSceneViews();
  });
  bind("#dxSceneTabs", "click", (event) => {
    const button = event.target.closest("[data-space-id]");
    if (!button || button.disabled) return;
    state.selectedMonitorSpaceId = button.dataset.spaceId;
    renderMonitorPage();
  });
  bind("#monitorPage", "click", (event) => {
    if (event.target.closest("#startVideoSessionButton")) {
      startVideoSession();
      return;
    }
    if (event.target.closest("#stopVideoSessionButton")) {
      stopVideoSession();
      return;
    }
    if (event.target.closest("#refreshVideoSessionButton")) {
      refreshVideoSessionStatus();
      return;
    }
    if (event.target.closest("#dispatchDiningPredictionButton")) {
      dispatchDiningPrediction();
      return;
    }
    if (event.target.closest("[data-open-virtual-device]")) {
      window.open("/virtual-device", "_blank", "noopener");
    }
  });
  bind("#dispatchDiningPredictionButton", "click", dispatchDiningPrediction);
  bind("#openVirtualDeviceButton", "click", () => window.open("/virtual-device", "_blank", "noopener"));
  bind("#viewDiningPredictionButton", "click", () => {
    setPage("home", true);
    window.setTimeout(() => document.getElementById("homeDiningPrediction")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  });
  bind("#sendTextButton", "click", sendCurrentText);
  bind("#sendFrameButton", "click", sendCurrentJson);
  bind("#sendGoalButton", "click", submitOperatorGoal);
  bind("#runLoopButton", "click", runLoop);
  bind("#sendOutputTextButton", "click", sendOutputNaturalLanguage);
  bind("#checkSprayGatewayButton", "click", async () => {
    const payload = await refreshSprayGatewayStatus(false);
    if (payload?.gateway_reachable && payload?.smart_plug?.connected) {
      showToast("喷雾链路在线");
    } else if (payload?.gateway_reachable) {
      showToast("喷雾网关在线，智能插座未接入");
    } else {
      showToast("喷雾网关不可达");
    }
  });
  bind("#previewAssemblyButton", "click", () => sendInputAssembly(false));
  bind("#sendAssemblyButton", "click", () => sendInputAssembly(true));
  bind("#clearInputAssemblyButton", "click", () => {
    state.inputSelection = [];
    renderInputAssembly();
  });
  bind("#sendOutputSequenceButton", "click", sendOutputSequence);
  bind("#clearOutputAssemblyButton", "click", () => {
    state.outputSelection = [];
    renderOutputAssembly();
  });
  bind("#inputLayerFilter", "change", (event) => {
    state.inputLayerFilter = event.target.value;
    renderInputLab();
  });
  bind("#outputCategoryFilter", "change", (event) => {
    state.outputCategoryFilter = event.target.value;
    renderOutputLab();
  });
  bind("#inputRegistryList", "click", (event) => {
    const button = event.target.closest("[data-input-id]");
    if (!button) return;
    state.inputSelection.push(button.dataset.inputId);
    renderInputAssembly();
  });
  bind("#inputPresetList", "click", (event) => {
    const button = event.target.closest("[data-input-preset]");
    if (!button) return;
    const preset = registryInputAssemblies().find((item) => item.id === button.dataset.inputPreset);
    state.inputSelection = [...(preset?.item_ids || [])];
    renderInputAssembly();
  });
  bind("#inputAssemblyList", "click", (event) => {
    const button = event.target.closest("[data-remove-input-index]");
    if (!button) return;
    state.inputSelection.splice(Number(button.dataset.removeInputIndex), 1);
    renderInputAssembly();
  });
  bind("#outputRegistryList", "click", (event) => {
    const button = event.target.closest("[data-output-id]");
    if (!button) return;
    state.outputSelection.push(button.dataset.outputId);
    renderOutputAssembly();
  });
  bind("#outputPresetList", "click", (event) => {
    const button = event.target.closest("[data-output-preset]");
    if (!button) return;
    const preset = registryOutputPresets().find((item) => item.id === button.dataset.outputPreset);
    state.outputSelection = [...(preset?.action_ids || [])];
    renderOutputAssembly();
  });
  bind("#outputAssemblyList", "click", (event) => {
    const button = event.target.closest("[data-remove-output-index]");
    if (!button) return;
    state.outputSelection.splice(Number(button.dataset.removeOutputIndex), 1);
    renderOutputAssembly();
  });
  $$(".command-grid button").forEach((button) => {
    button.addEventListener("click", () => sendOutputCommand(button.dataset.command));
  });
  bind("#trajectoryList", "click", (event) => {
    const button = event.target.closest("[data-step-id]");
    if (!button) return;
    state.selectedStepId = button.dataset.stepId;
    renderTrajectory();
    renderInspector();
  });
}

installLabTemplates();
bindEvents();
setPage(routeToPage(), false);
setActiveFrame("heat");
loadIoRegistry();
refreshAll();
window.setInterval(() => {
  if (!state.busy) refreshAll();
}, 3500);
