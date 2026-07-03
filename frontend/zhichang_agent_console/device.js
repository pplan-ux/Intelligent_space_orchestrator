const $ = (selector) => document.querySelector(selector);

const DEVICES = [
  {
    name: "虚拟电子屏",
    target_id: "virtual_display_board",
    target_type: "virtual_display",
    command_type: "show_message",
  },
  {
    name: "虚拟广播",
    target_id: "virtual_voice_broadcast",
    target_type: "virtual_speaker",
    command_type: "say",
  },
  {
    name: "运营人员通知",
    target_id: "virtual_operator_notice",
    target_type: "virtual_operator",
    command_type: "notify",
  },
  {
    name: "事件日志器",
    target_id: "virtual_event_logger",
    target_type: "virtual_logger",
    command_type: "log_event",
  },
];

const DISMISSED_KEY = "dingxiang_virtual_device_dismissed_v1";
const AUTO_ACK_KEY = "dingxiang_virtual_device_auto_ack_logger";
const POLL_MS = 2000;

const state = {
  commandsByDevice: {},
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
  if (["ok", "received", "online"].includes(normalized)) return "ok";
  if (["failed", "error", "blocked"].includes(normalized)) return "bad";
  if (["pending", "running"].includes(normalized)) return "warn";
  return "";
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

function feedbackForm(messageId) {
  return Array.from(document.querySelectorAll("[data-feedback-form]"))
    .find((form) => form.dataset.feedbackForm === messageId);
}

function collectFeedback(messageId) {
  const form = feedbackForm(messageId);
  const field = (name) => form?.querySelector(`[data-feedback-field="${name}"]`);
  const improvementValue = field("observed_improvement_minutes")?.value || "";
  return {
    accuracy: field("accuracy")?.value || "accurate",
    action_taken: Boolean(field("action_taken")?.checked),
    observed_improvement_minutes: improvementValue ? Number(improvementValue) : null,
    outcome_type: field("outcome_type")?.value || "no_action_needed",
    operator_note: field("operator_note")?.value || "",
  };
}

function ackPayload(command, status) {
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
      feedback: collectFeedback(command.message_id),
    },
    executed_steps: failed ? [] : [
      "received_command",
      "displayed_on_virtual_device",
      "operator_confirmed",
    ],
    error: failed ? "operator_marked_failed" : null,
  };
}

async function sendAck(command, status = "ok") {
  state.busy = true;
  try {
    const result = await fetchJson("/api/device/ack", {
      method: "POST",
      body: JSON.stringify(ackPayload(command, status)),
    });
    showToast(result.ok === false ? "ACK 未匹配命令" : `ACK ${status}`);
    await refreshAll();
  } catch (error) {
    showToast(`ACK 失败: ${error.message}`);
  } finally {
    state.busy = false;
  }
}

function dismissCommand(messageId) {
  state.dismissed.add(messageId);
  saveDismissed();
  renderDevices();
}

function pendingCommands() {
  return DEVICES.flatMap((device) => {
    const commands = state.commandsByDevice[device.target_id] || [];
    return commands.filter((command) => !command.latest_device_ack && !state.dismissed.has(command.message_id));
  });
}

function notifyForNewCommands(commands) {
  if (!state.notificationEnabled || Notification.permission !== "granted") return;
  commands.forEach((command) => {
    if (command.latest_device_ack || state.dismissed.has(command.message_id) || state.notified.has(command.message_id)) return;
    state.notified.add(command.message_id);
    const device = DEVICES.find((item) => item.target_id === command.target_id);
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
    const [health, scorecard, ...devicePayloads] = await Promise.all([
      fetchJson("/api/health"),
      fetchJson("/api/dingxiang/learning-scorecard"),
      ...DEVICES.map((device) => fetchJson(`/api/devices/${encodeURIComponent(device.target_id)}/commands?include_acked=1&limit=20`)),
    ]);
    DEVICES.forEach((device, index) => {
      state.commandsByDevice[device.target_id] = devicePayloads[index]?.commands || [];
    });
    const metrics = scorecard.metrics || {};
    $("#deviceHubStatus").textContent = health.status === "ok" ? "中枢在线" : "中枢异常";
    $("#deviceHubStatus").className = health.status === "ok" ? "ok" : "bad";
    $("#deviceAckSuccess").textContent = metrics.ack_success ?? 0;
    $("#deviceAckFailed").textContent = metrics.ack_failed ?? 0;
    const commands = DEVICES.flatMap((device) => state.commandsByDevice[device.target_id] || []);
    notifyForNewCommands(commands);
    scheduleAutoAck(commands);
    renderDevices();
  } catch (error) {
    $("#deviceHubStatus").textContent = "中枢离线";
    $("#deviceHubStatus").className = "bad";
    showToast(`刷新失败: ${error.message}`);
  }
}

function renderCommand(command) {
  const params = commandParams(command);
  const ack = command.latest_device_ack;
  const pending = !ack;
  return `
    <article class="device-command-card ${pending ? "pending" : "acked"}">
      <div class="device-command-top">
        <strong>${escapeHtml(commandType(command))}</strong>
        <span class="${statusClass(ack?.status || "pending")}">${escapeHtml(ack?.status || "pending")}</span>
      </div>
      <p>${escapeHtml(params.message || params.task_id || "-")}</p>
      <dl>
        <div><dt>priority</dt><dd>${escapeHtml(params.priority || "-")}</dd></div>
        <div><dt>reason</dt><dd>${escapeHtml(params.reason || "-")}</dd></div>
        <div><dt>scenario</dt><dd>${escapeHtml(command.scenario_id || "-")}</dd></div>
        <div><dt>space</dt><dd>${escapeHtml(command.space_id || "-")}</dd></div>
        <div><dt>prediction</dt><dd>${escapeHtml(params.prediction_id || "-")}</dd></div>
        <div><dt>mode</dt><dd>${escapeHtml(params.predicted_flexible_space_mode || "-")}</dd></div>
        <div><dt>switch</dt><dd>${escapeHtml(params.recommended_switch_in_minutes == null ? "-" : `${params.recommended_switch_in_minutes} min`)}</dd></div>
        <div><dt>message_id</dt><dd>${escapeHtml(command.message_id || "-")}</dd></div>
        <div><dt>ACK 时间</dt><dd>${escapeHtml(timeOnly(ack?.device_time))}</dd></div>
      </dl>
      ${pending ? `
        <details class="device-feedback" data-feedback-form="${escapeHtml(command.message_id)}">
          <summary>执行结果反馈</summary>
          <div class="device-feedback-grid">
            <label>
              <span>准确性</span>
              <select data-feedback-field="accuracy">
                <option value="accurate">accurate</option>
                <option value="partly_accurate">partly_accurate</option>
                <option value="inaccurate">inaccurate</option>
              </select>
            </label>
            <label class="feedback-checkbox">
              <input type="checkbox" data-feedback-field="action_taken">
              <span>已采取行动</span>
            </label>
            <label>
              <span>改善时间</span>
              <select data-feedback-field="observed_improvement_minutes">
                <option value="">未改善</option>
                <option value="5">5 分钟</option>
                <option value="10">10 分钟</option>
                <option value="15">15 分钟</option>
                <option value="30">30 分钟</option>
              </select>
            </label>
            <label>
              <span>结果类型</span>
              <select data-feedback-field="outcome_type">
                <option value="no_action_needed">no_action_needed</option>
                <option value="crowd_relief">crowd_relief</option>
                <option value="seat_release">seat_release</option>
                <option value="table_cleaned">table_cleaned</option>
                <option value="queue_reduced">queue_reduced</option>
                <option value="false_alarm">false_alarm</option>
              </select>
            </label>
            <label class="wide">
              <span>operator_note</span>
              <textarea rows="2" data-feedback-field="operator_note" placeholder="可选：记录现场反馈"></textarea>
            </label>
          </div>
        </details>
        <div class="device-command-actions">
          <button type="button" class="primary" data-ack="ok" data-message-id="${escapeHtml(command.message_id)}">确认执行</button>
          <button type="button" data-ack="failed" data-message-id="${escapeHtml(command.message_id)}">执行失败</button>
          <button type="button" data-dismiss="${escapeHtml(command.message_id)}">忽略 / 稍后处理</button>
        </div>
      ` : ""}
    </article>
  `;
}

function renderDevices() {
  const panels = $("#devicePanels");
  if (!panels) return;
  const pending = pendingCommands();
  $("#devicePendingCount").textContent = pending.length;
  panels.innerHTML = DEVICES.map((device) => {
    const allCommands = state.commandsByDevice[device.target_id] || [];
    const visibleCommands = allCommands
      .filter((command) => command.latest_device_ack || !state.dismissed.has(command.message_id))
      .slice(-8)
      .reverse();
    const pendingCount = visibleCommands.filter((command) => !command.latest_device_ack).length;
    const latestAck = [...allCommands].reverse().find((command) => command.latest_device_ack)?.latest_device_ack;
    const latestCommand = visibleCommands[0];
    const latestMessage = latestCommand ? commandParams(latestCommand).message : "";
    return `
      <section class="device-panel">
        <div class="device-panel-head">
          <div>
            <p>${escapeHtml(device.command_type)}</p>
            <h2>${escapeHtml(device.name)}</h2>
          </div>
          <span class="device-online">模拟在线</span>
        </div>
        <dl class="device-meta">
          <div><dt>target_id</dt><dd>${escapeHtml(device.target_id)}</dd></div>
          <div><dt>target_type</dt><dd>${escapeHtml(device.target_type)}</dd></div>
          <div><dt>pending</dt><dd>${pendingCount}</dd></div>
          <div><dt>最近 ACK</dt><dd>${escapeHtml(timeOnly(latestAck?.device_time))}</dd></div>
          <div class="wide"><dt>最近命令</dt><dd>${escapeHtml(latestMessage || "-")}</dd></div>
        </dl>
        <div class="device-command-list">
          ${visibleCommands.length ? visibleCommands.map(renderCommand).join("") : `<div class="empty compact">暂无命令</div>`}
        </div>
      </section>
    `;
  }).join("");
}

function findCommand(messageId) {
  return DEVICES
    .flatMap((device) => state.commandsByDevice[device.target_id] || [])
    .find((command) => command.message_id === messageId);
}

function bindEvents() {
  $("#devicePanels")?.addEventListener("click", (event) => {
    const ackButton = event.target.closest("[data-ack]");
    if (ackButton) {
      const command = findCommand(ackButton.dataset.messageId);
      if (command) sendAck(command, ackButton.dataset.ack);
      return;
    }
    const dismissButton = event.target.closest("[data-dismiss]");
    if (dismissButton) dismissCommand(dismissButton.dataset.dismiss);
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
    scheduleAutoAck(DEVICES.flatMap((device) => state.commandsByDevice[device.target_id] || []));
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
