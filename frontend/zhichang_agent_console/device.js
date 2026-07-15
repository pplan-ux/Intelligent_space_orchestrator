const $ = (selector) => document.querySelector(selector);

const DEVICES = [
  { name: "全部设备", target_id: "all", target_type: "virtual_all", command_type: "all", icon: "ALL" },
  { name: "虚拟电子屏", target_id: "virtual_display_board", target_type: "virtual_display", command_type: "show_message", icon: "SCREEN" },
  { name: "虚拟广播", target_id: "virtual_voice_broadcast", target_type: "virtual_speaker", command_type: "say", icon: "VOICE" },
  { name: "运营人员通知", target_id: "virtual_operator_notice", target_type: "virtual_operator", command_type: "notify", icon: "OPS" },
  { name: "事件日志器", target_id: "virtual_event_logger", target_type: "virtual_logger", command_type: "log_event", icon: "LOG" },
];

const REAL_DEVICES = DEVICES.filter((device) => device.target_id !== "all");
const DISMISSED_KEY = "dingxiang_virtual_device_dismissed_v1";
const AUTO_ACK_KEY = "dingxiang_virtual_device_auto_ack_logger";
const POLL_MS = 2000;

const state = {
  commandsByDevice: {},
  ackHistory: [],
  scorecard: null,
  selectedTargetId: "all",
  selectedCommandId: null,
  dismissed: new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || "[]")),
  notified: new Set(),
  autoAcking: new Set(),
  notificationEnabled: false,
  busy: false,
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function commandType(command) {
  return command?.command?.type || command?.type || "-";
}

function commandParams(command) {
  return command?.command?.params || {};
}

function timeOnly(value) {
  if (!value) return "-";
  const text = String(value);
  const match = text.match(/T(\d\d:\d\d:\d\d)/);
  return match ? match[1] : text.slice(11, 19) || text;
}

function statusClass(status) {
  const normalized = String(status || "").toLowerCase();
  if (["ok", "received", "online", "accurate"].includes(normalized)) return "ok";
  if (["failed", "error", "blocked", "inaccurate"].includes(normalized)) return "bad";
  if (["pending", "running", "partly_accurate"].includes(normalized)) return "warn";
  return "";
}

function priorityClass(command) {
  const priority = String(commandParams(command).priority || command.priority || "low").toLowerCase();
  if (priority === "high" || priority === "p0") return "high";
  if (priority === "medium" || priority === "p1") return "medium";
  return "low";
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || payload.message || `${response.status} ${response.statusText}`);
  }
  return payload;
}

async function fetchOptionalJson(url, fallback) {
  try {
    return await fetchJson(url);
  } catch {
    return fallback;
  }
}

function saveDismissed() {
  localStorage.setItem(DISMISSED_KEY, JSON.stringify([...state.dismissed]));
}

function showToast(message) {
  const toast = $("#deviceToast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2200);
}

function allCommands() {
  return REAL_DEVICES.flatMap((device) => state.commandsByDevice[device.target_id] || []);
}

function visibleCommands() {
  const commands = allCommands()
    .filter((command) => command.latest_device_ack || !state.dismissed.has(command.message_id));
  const filtered = state.selectedTargetId === "all"
    ? commands
    : commands.filter((command) => command.target_id === state.selectedTargetId);
  return filtered.sort((a, b) => String(b.created_at || b.timestamp || "").localeCompare(String(a.created_at || a.timestamp || "")));
}

function pendingCommands() {
  return allCommands().filter((command) => !command.latest_device_ack && !state.dismissed.has(command.message_id));
}

function findCommand(messageId) {
  return allCommands().find((command) => command.message_id === messageId);
}

function selectedCommand() {
  return state.selectedCommandId ? findCommand(state.selectedCommandId) : null;
}

function collectFeedback() {
  const field = (name) => document.querySelector(`[data-feedback-field="${name}"]`);
  const improvementValue = field("observed_improvement_minutes")?.value || "";
  return {
    accuracy: field("accuracy")?.value || "accurate",
    action_taken: field("action_taken")?.value === "true",
    observed_improvement_minutes: improvementValue ? Number(improvementValue) : null,
    outcome_type: field("outcome_type")?.value || "no_action_needed",
    operator_note: field("operator_note")?.value || "",
  };
}

function ackPayload(command, status, includeFeedback = false) {
  const failed = status === "failed";
  return {
    message_id: command.message_id,
    target_id: command.target_id,
    target_type: command.target_type,
    status,
    stage: failed ? "simulated_failed" : "simulated_done",
    progress: failed ? 0 : 1,
    simulated: true,
    telemetry: {
      device_console: "browser_virtual_device",
      operator: "local_demo",
      feedback: includeFeedback ? collectFeedback() : null,
    },
    executed_steps: failed ? [] : ["received_command", "displayed_on_virtual_device", "operator_confirmed"],
    error: failed ? "operator_marked_failed" : null,
  };
}

function selectNextPending() {
  const next = pendingCommands().find((command) => command.message_id !== state.selectedCommandId);
  state.selectedCommandId = next?.message_id || null;
}

async function sendAck(command, status = "ok", includeFeedback = false) {
  state.busy = true;
  try {
    const result = await fetchJson("/api/device/ack", {
      method: "POST",
      body: JSON.stringify(ackPayload(command, status, includeFeedback)),
    });
    showToast(result.ok === false ? "ACK 未匹配命令" : includeFeedback ? "ACK + 反馈已提交" : `ACK ${status}`);
    selectNextPending();
    await refreshAll();
  } catch (error) {
    showToast(`ACK 失败: ${error.message}`);
  } finally {
    state.busy = false;
  }
}

function dismissCommand(messageId) {
  state.dismissed.add(messageId);
  if (state.selectedCommandId === messageId) selectNextPending();
  saveDismissed();
  renderAll();
}

function notifyForNewCommands(commands) {
  if (!state.notificationEnabled || Notification.permission !== "granted") return;
  commands.forEach((command) => {
    if (command.latest_device_ack || state.dismissed.has(command.message_id) || state.notified.has(command.message_id)) return;
    state.notified.add(command.message_id);
    const device = REAL_DEVICES.find((item) => item.target_id === command.target_id);
    const params = commandParams(command);
    new Notification(`${device?.name || command.target_id}收到新命令`, {
      body: params.message || params.reason || commandType(command),
    });
  });
}

function scheduleAutoAck(commands) {
  if (!$("#autoAckLoggerToggle")?.checked) return;
  commands.forEach((command) => {
    if (command.target_id !== "virtual_event_logger") return;
    if (commandType(command) !== "log_event") return;
    if (command.latest_device_ack || state.dismissed.has(command.message_id) || state.autoAcking.has(command.message_id)) return;
    state.autoAcking.add(command.message_id);
    window.setTimeout(() => sendAck(command, "ok"), 1000);
  });
}

async function refreshAll() {
  try {
    const [health, scorecard, ackHistory, ...devicePayloads] = await Promise.all([
      fetchJson("/api/health"),
      fetchJson("/api/dingxiang/learning-scorecard"),
      fetchOptionalJson("/api/device/ack/history?limit=30", { acks: [] }),
      ...REAL_DEVICES.map((device) => fetchJson(`/api/devices/${encodeURIComponent(device.target_id)}/commands?include_acked=1&limit=20`)),
    ]);
    REAL_DEVICES.forEach((device, index) => {
      state.commandsByDevice[device.target_id] = devicePayloads[index]?.commands || [];
    });
    state.scorecard = scorecard;
    state.ackHistory = ackHistory.acks || [];

    const metrics = scorecard.metrics || {};
    const derived = scorecard.derived || {};
    const pending = pendingCommands();
    $("#deviceHubStatus").textContent = health.status === "ok" ? "中枢在线" : "中枢异常";
    $("#deviceHubStatus").className = health.status === "ok" ? "ok" : "bad";
    $("#devicePendingCount").textContent = pending.length;
    $("#deviceAckSuccess").textContent = metrics.ack_success ?? 0;
    $("#deviceFeedbackCount").textContent = metrics.feedback_received ?? 0;
    $("#deviceAvgImprove").textContent = `${derived.avg_observed_improvement_minutes ?? 0} min`;
    if (!state.selectedCommandId && pending.length) state.selectedCommandId = pending[0].message_id;

    const commands = allCommands();
    notifyForNewCommands(commands);
    scheduleAutoAck(commands);
    renderAll();
  } catch (error) {
    $("#deviceHubStatus").textContent = "中枢离线";
    $("#deviceHubStatus").className = "bad";
    showToast(`刷新失败: ${error.message}`);
  }
}

function renderDeviceList() {
  const node = $("#deviceList");
  if (!node) return;
  node.innerHTML = DEVICES.map((device) => {
    const commands = device.target_id === "all" ? allCommands() : (state.commandsByDevice[device.target_id] || []);
    const pendingCount = commands.filter((command) => !command.latest_device_ack && !state.dismissed.has(command.message_id)).length;
    const latestAck = [...commands].reverse().find((command) => command.latest_device_ack)?.latest_device_ack;
    const busy = pendingCount ? "忙碌" : "空闲";
    return `
      <button type="button" class="dx-device-item ${state.selectedTargetId === device.target_id ? "active" : ""}" data-target-id="${escapeHtml(device.target_id)}">
        <span class="dx-device-icon">${escapeHtml(device.icon)}</span>
        <strong>${escapeHtml(device.name)}</strong>
        <small>状态：${escapeHtml(device.target_id === "all" ? "在线" : busy)} · pending ${pendingCount}</small>
        <em>最近 ACK ${escapeHtml(timeOnly(latestAck?.device_time))}</em>
      </button>
    `;
  }).join("");
}

function renderCommandCard(command) {
  const params = commandParams(command);
  const ack = command.latest_device_ack;
  const pending = !ack;
  const selected = state.selectedCommandId === command.message_id;
  const priority = priorityClass(command);
  const sceneName = command.space_id === "dining_hall_shared_space" ? "食堂共享区" : "校门口候车点";
  return `
    <article class="dx-command-card ${pending ? "pending" : "acked"} priority-${priority} ${selected ? "selected" : ""}" data-select-command="${escapeHtml(command.message_id)}">
      <div class="dx-command-top">
        <span class="priority-badge">${priority.toUpperCase()}</span>
        <strong>${escapeHtml(sceneName)}</strong>
        <time>${escapeHtml(timeOnly(command.created_at || command.timestamp))}</time>
      </div>
      <p>${escapeHtml(params.message || params.task_id || "-")}</p>
      <dl>
        <div><dt>target_id</dt><dd>${escapeHtml(command.target_id || "-")}</dd></div>
        <div><dt>command.type</dt><dd>${escapeHtml(commandType(command))}</dd></div>
        <div><dt>reason</dt><dd>${escapeHtml(params.reason || "-")}</dd></div>
        <div><dt>prediction_id</dt><dd>${escapeHtml(params.prediction_id || "-")}</dd></div>
        <div><dt>space_mode</dt><dd>${escapeHtml(params.predicted_flexible_space_mode || "-")}</dd></div>
        <div><dt>switch_in</dt><dd>${escapeHtml(params.recommended_switch_in_minutes == null ? "-" : `${params.recommended_switch_in_minutes} min`)}</dd></div>
        <div><dt>source</dt><dd>${escapeHtml(params.source_frame_id || params.prediction_id || "-")}</dd></div>
        <div><dt>ACK</dt><dd>${escapeHtml(ack?.status || "pending")}</dd></div>
      </dl>
      ${pending ? `
        <div class="device-command-actions">
          <button type="button" class="primary" data-ack="ok" data-message-id="${escapeHtml(command.message_id)}">确认执行</button>
          <button type="button" data-ack="failed" data-message-id="${escapeHtml(command.message_id)}">执行失败</button>
          <button type="button" data-dismiss="${escapeHtml(command.message_id)}">稍后处理</button>
        </div>
      ` : ""}
    </article>
  `;
}

function renderQueue() {
  const node = $("#commandQueue");
  if (!node) return;
  const commands = visibleCommands().slice(0, 30);
  const pendingCount = commands.filter((command) => !command.latest_device_ack).length;
  $("#deviceQueueCount").textContent = `${pendingCount} 条待处理`;
  node.innerHTML = commands.length ? commands.map(renderCommandCard).join("") : `<div class="empty compact">暂无命令</div>`;
}

function renderFeedbackPanel() {
  const node = $("#feedbackPanelBody");
  if (!node) return;
  const command = selectedCommand();
  const params = commandParams(command);
  const pending = command && !command.latest_device_ack;
  $("#selectedCommandBadge").textContent = command ? command.message_id : "未选中";
  if (!command) {
    node.innerHTML = `<div class="empty compact">请选择一条 pending 命令</div>`;
    return;
  }
  node.innerHTML = `
    <section class="dx-selected-command">
      <span>${escapeHtml(command.target_id || "-")} / ${escapeHtml(commandType(command))}</span>
      <strong>${escapeHtml(params.message || params.task_id || "-")}</strong>
      <p>${escapeHtml(params.reason || "等待现场反馈")}</p>
    </section>
    <div class="device-feedback-grid dx-feedback-form">
      <label><span>是否准确</span><select data-feedback-field="accuracy"><option value="accurate">准确</option><option value="partly_accurate">部分准确</option><option value="inaccurate">不准确</option></select></label>
      <label><span>是否采取行动</span><select data-feedback-field="action_taken"><option value="true">是</option><option value="false">否</option></select></label>
      <label><span>改善时间</span><select data-feedback-field="observed_improvement_minutes"><option value="5">5 min</option><option value="10" selected>10 min</option><option value="15">15 min</option><option value="30">30 min</option><option value="">未改善</option></select></label>
      <label><span>结果类型</span><select data-feedback-field="outcome_type"><option value="seat_release">seat_release</option><option value="crowd_relief">crowd_relief</option><option value="table_cleaned">table_cleaned</option><option value="false_alarm">false_alarm</option><option value="no_action_needed">no_action_needed</option></select></label>
      <label class="wide"><span>备注</span><textarea rows="4" maxlength="200" data-feedback-field="operator_note" placeholder="请输入补充说明（可选）..."></textarea></label>
    </div>
    <button id="submitFeedbackAckButton" type="button" class="primary" ${pending ? "" : "disabled"}>提交 ACK + 反馈</button>
    ${pending ? "" : `<small class="dx-feedback-note">该命令已 ACK，反馈表单已锁定。</small>`}
  `;
}

function feedbackEvents() {
  const events = (state.scorecard?.recent_events || [])
    .filter((event) => event.type === "action_feedback_received");
  if (events.length) return events.slice(-8).reverse().map((event) => ({
    time: event.timestamp || event.time,
    scene: event.space_id === "dining_hall_shared_space" ? "食堂共享区" : "校门口候车点",
    command: event.command_type || event.target_id || "DeviceCommand",
    outcome: event.feedback?.outcome_type || event.outcome_type || "-",
    accuracy: event.feedback?.accuracy || event.accuracy || "-",
    improvement: event.feedback?.observed_improvement_minutes ?? event.observed_improvement_minutes,
  }));
  return [...state.ackHistory].slice(-8).reverse().map((ack) => {
    const feedback = ack.telemetry?.feedback || {};
    return {
      time: ack.device_time,
      scene: ack.space_id === "dining_hall_shared_space" ? "食堂共享区" : "校门口候车点",
      command: ack.target_id || "DeviceCommand",
      outcome: feedback.outcome_type || ack.stage || "-",
      accuracy: feedback.accuracy || ack.status || "-",
      improvement: feedback.observed_improvement_minutes,
    };
  });
}

function renderTimeline() {
  const node = $("#feedbackTimeline");
  if (!node) return;
  const events = feedbackEvents();
  node.innerHTML = events.length ? events.map((event) => `
    <article class="dx-feedback-event">
      <time>${escapeHtml(timeOnly(event.time))}</time>
      <strong>${escapeHtml(event.scene)}</strong>
      <span>${escapeHtml(event.command)}</span>
      <em>${escapeHtml(event.outcome)} · ${escapeHtml(event.accuracy)} · ${event.improvement == null ? "未改善" : `${escapeHtml(event.improvement)}min`}</em>
    </article>
  `).join("") : `<div class="empty compact">等待 ACK feedback 事件</div>`;
}

function renderAll() {
  renderDeviceList();
  renderQueue();
  renderFeedbackPanel();
  renderTimeline();
}

function bindEvents() {
  $("#deviceList")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-target-id]");
    if (!button) return;
    state.selectedTargetId = button.dataset.targetId;
    renderAll();
  });
  $("#commandQueue")?.addEventListener("click", (event) => {
    const ackButton = event.target.closest("[data-ack]");
    if (ackButton) {
      const command = findCommand(ackButton.dataset.messageId);
      if (command) sendAck(command, ackButton.dataset.ack);
      return;
    }
    const dismissButton = event.target.closest("[data-dismiss]");
    if (dismissButton) {
      dismissCommand(dismissButton.dataset.dismiss);
      return;
    }
    const card = event.target.closest("[data-select-command]");
    if (card) {
      state.selectedCommandId = card.dataset.selectCommand;
      renderAll();
    }
  });
  $("#feedbackPanelBody")?.addEventListener("click", (event) => {
    if (event.target.id !== "submitFeedbackAckButton") return;
    const command = selectedCommand();
    if (command) sendAck(command, "ok", true);
  });
  $("#ackAllButton")?.addEventListener("click", async () => {
    const pending = pendingCommands();
    if (!pending.length) {
      showToast("没有 pending 命令");
      return;
    }
    if (!window.confirm("确认将所有 pending 虚拟命令标记为已执行？")) return;
    for (const command of pending) {
      await sendAck(command, "ok");
    }
  });
  $("#autoAckLoggerToggle")?.addEventListener("change", (event) => {
    localStorage.setItem(AUTO_ACK_KEY, event.target.checked ? "1" : "0");
    scheduleAutoAck(allCommands());
  });
  $("#enableNotificationButton")?.addEventListener("click", async () => {
    if (!("Notification" in window)) {
      $("#notificationStatus").textContent = "浏览器不支持通知";
      return;
    }
    const permission = await Notification.requestPermission();
    state.notificationEnabled = permission === "granted";
    $("#notificationStatus").textContent = state.notificationEnabled ? "通知已启用" : "通知未授权";
  });
}

$("#autoAckLoggerToggle").checked = localStorage.getItem(AUTO_ACK_KEY) === "1";
bindEvents();
refreshAll();
window.setInterval(() => {
  if (!state.busy) refreshAll();
}, POLL_MS);
