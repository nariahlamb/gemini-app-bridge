(() => {
  "use strict";

  const STORAGE_KEY_API = "orchestrator.dashboard.apiBase";
  const DEFAULT_API_BASE = "http://127.0.0.1:17421";

  const FALLBACK_SAMPLE_STATE = {
    generatedAt: "2026-12-14T10:40:00Z",
    profiles: [
      {
        id: "prof-core-a",
        name: "Core Worker A",
        status: "online",
        concurrency: 4,
        activeTasks: 2,
        weight: 100,
        tags: ["gpu", "high-mem"],
        endpoint: "http://127.0.0.1:9101"
      },
      {
        id: "prof-edge-b",
        name: "Edge Worker B",
        status: "degraded",
        concurrency: 2,
        activeTasks: 1,
        weight: 60,
        tags: ["cpu", "low-latency"],
        endpoint: "http://127.0.0.1:9102"
      },
      {
        id: "prof-batch-c",
        name: "Batch Worker C",
        status: "offline",
        concurrency: 6,
        activeTasks: 0,
        weight: 0,
        tags: ["batch"],
        endpoint: "http://127.0.0.1:9103"
      }
    ],
    tasks: [
      {
        id: "task-1041",
        name: "index-embeddings-v2",
        status: "running",
        profileId: "prof-core-a",
        stickyKey: "tenant:alpha",
        durationMs: 4280,
        retries: 0,
        updatedAt: "2026-12-14T10:39:54Z",
        error: ""
      },
      {
        id: "task-1042",
        name: "compile-prompt-graph",
        status: "queued",
        profileId: "prof-core-a",
        stickyKey: "tenant:beta",
        durationMs: 0,
        retries: 0,
        updatedAt: "2026-12-14T10:39:58Z",
        error: ""
      },
      {
        id: "task-1039",
        name: "sync-checkpoint-delta",
        status: "failed",
        profileId: "prof-edge-b",
        stickyKey: "tenant:gamma",
        durationMs: 12940,
        retries: 2,
        updatedAt: "2026-12-14T10:38:10Z",
        error: "UPSTREAM_TIMEOUT: heartbeat missed after 12000ms"
      },
      {
        id: "task-1038",
        name: "export-audit-bundle",
        status: "succeeded",
        profileId: "prof-core-a",
        stickyKey: "tenant:alpha",
        durationMs: 1840,
        retries: 0,
        updatedAt: "2026-12-14T10:36:22Z",
        error: ""
      },
      {
        id: "task-1035",
        name: "drain-legacy-queue",
        status: "cancelled",
        profileId: "prof-batch-c",
        stickyKey: "tenant:ops",
        durationMs: 650,
        retries: 1,
        updatedAt: "2026-12-14T10:30:05Z",
        error: "Cancelled by operator"
      }
    ],
    metrics: {
      requestsPerMin: 142,
      successRate: 0.946,
      p50LatencyMs: 310,
      p95LatencyMs: 1890,
      queueDepth: 3,
      retryRate: 0.042
    },
    stickiness: [
      { key: "tenant:alpha", profileId: "prof-core-a", hits: 48, ttlSec: 540, state: "bound" },
      { key: "tenant:beta", profileId: "prof-core-a", hits: 11, ttlSec: 420, state: "bound" },
      { key: "tenant:gamma", profileId: "prof-edge-b", hits: 6, ttlSec: 45, state: "degraded" }
    ],
    faults: [
      {
        id: "fault-01",
        target: "prof-batch-c",
        severity: "critical",
        code: "CIRCUIT_OPEN",
        message: "连续 5 次健康检查失败，熔断器已开启",
        active: true,
        since: "2026-12-14T10:29:40Z"
      },
      {
        id: "fault-02",
        target: "prof-edge-b",
        severity: "warning",
        code: "HIGH_P95_LATENCY",
        message: "P95 延迟超过 1500ms 阈值，权重已降级至 60",
        active: true,
        since: "2026-12-14T10:37:12Z"
      }
    ]
  };

  const store = {
    apiBase: DEFAULT_API_BASE,
    sourceLabel: "正在连接",
    state: normalizeState({}),
    filters: {
      query: "",
      taskStatus: "all",
      profileId: "all",
      faultSeverity: "all"
    },
    busyTaskIds: new Set()
  };

  const el = {};

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeApiBase(raw) {
    return String(raw || "").trim().replace(/\/+$/, "");
  }

  function loadSavedApiBase() {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY_API);
      return normalizeApiBase(saved) || DEFAULT_API_BASE;
    } catch {
      return DEFAULT_API_BASE;
    }
  }

  function saveApiBase(base) {
    const normalized = normalizeApiBase(base) || DEFAULT_API_BASE;
    store.apiBase = normalized;
    if (el.apiBaseInput) el.apiBaseInput.value = normalized;
    try {
      window.localStorage.setItem(STORAGE_KEY_API, normalized);
    } catch {
      // ignore storage errors in restricted contexts
    }
    return normalized;
  }

  function setFeedback(message, level = "info") {
    if (!el.feedbackBanner) return;
    el.feedbackBanner.textContent = message || "";
    el.feedbackBanner.className = "feedback";
    if (level === "error") el.feedbackBanner.classList.add("is-error");
    if (level === "success") el.feedbackBanner.classList.add("is-success");
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("状态根对象必须是 JSON Object");
    }

    const root = raw.state && typeof raw.state === "object" ? raw.state : raw;
    const profiles = Array.isArray(root.profiles) ? root.profiles : [];
    const tasks = Array.isArray(root.tasks) ? root.tasks : [];
    const stickiness = Array.isArray(root.stickiness)
      ? root.stickiness
      : Array.isArray(root.stickyBindings)
        ? root.stickyBindings
        : [];
    const faults = Array.isArray(root.faults) ? root.faults : [];
    const metrics = root.metrics && typeof root.metrics === "object" ? root.metrics : {};

    return {
      generatedAt: root.generatedAt || root.updatedAt || new Date().toISOString(),
      profiles: profiles.map((p, idx) => ({
        id: String(p.id || p.name || "profile-" + (idx + 1)),
        name: String(p.name || p.id || "Profile " + (idx + 1)),
        status: String(p.status || "online").toLowerCase(),
        concurrency: Number.isFinite(Number(p.concurrency)) ? Number(p.concurrency) : 0,
        activeTasks: Number.isFinite(Number(p.activeTasks)) ? Number(p.activeTasks) : 0,
        weight: Number.isFinite(Number(p.weight)) ? Number(p.weight) : 100,
        tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
        endpoint: String(p.endpoint || "")
      })),
      tasks: tasks.map((t, idx) => ({
        id: String(t.id || "task-" + (idx + 1)),
        name: String(t.name || t.type || "unnamed-task"),
        status: String(t.status || "queued").toLowerCase(),
        profileId: String(t.profileId || t.profile || "-"),
        stickyKey: String(t.stickyKey || t.stickinessKey || "-"),
        durationMs: Number.isFinite(Number(t.durationMs)) ? Number(t.durationMs) : 0,
        retries: Number.isFinite(Number(t.retries)) ? Number(t.retries) : 0,
        updatedAt: String(t.updatedAt || ""),
        error: String(t.error || t.reason || "")
      })),
      metrics: {
        requestsPerMin: Number(metrics.requestsPerMin ?? metrics.rpm ?? 0),
        successRate: normalizeRate(metrics.successRate),
        p50LatencyMs: Number(metrics.p50LatencyMs ?? metrics.p50Ms ?? 0),
        p95LatencyMs: Number(metrics.p95LatencyMs ?? metrics.p95Ms ?? 0),
        queueDepth: Number(metrics.queueDepth ?? tasks.filter((t) => String(t.status).toLowerCase() === "queued").length),
        retryRate: normalizeRate(metrics.retryRate)
      },
      stickiness: stickiness.map((s, idx) => ({
        key: String(s.key || s.stickyKey || "key-" + (idx + 1)),
        profileId: String(s.profileId || s.targetProfile || "-"),
        hits: Number.isFinite(Number(s.hits)) ? Number(s.hits) : 0,
        ttlSec: Number.isFinite(Number(s.ttlSec)) ? Number(s.ttlSec) : 0,
        state: String(s.state || s.status || "bound").toLowerCase()
      })),
      faults: faults.map((f, idx) => ({
        id: String(f.id || "fault-" + (idx + 1)),
        target: String(f.target || f.profileId || f.component || "system"),
        severity: String(f.severity || f.level || "warning").toLowerCase(),
        code: String(f.code || "FAULT"),
        message: String(f.message || f.detail || ""),
        active: f.active !== false,
        since: String(f.since || f.timestamp || "")
      }))
    };
  }

  function normalizeRate(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return n > 1 ? Math.min(1, n / 100) : Math.max(0, n);
  }

  function statusPillClass(status) {
    switch (status) {
      case "online":
      case "succeeded":
      case "bound":
      case "healthy":
        return "pill-success";
      case "running":
      case "info":
        return "pill-info";
      case "degraded":
      case "queued":
      case "warning":
        return "pill-warning";
      case "offline":
      case "failed":
      case "critical":
      case "broken":
        return "pill-danger";
      default:
        return "pill-muted";
    }
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "-";
    if (ms < 1000) return ms + " ms";
    return (ms / 1000).toFixed(2) + " s";
  }

  function formatPercent(rate) {
    if (!Number.isFinite(rate)) return "-";
    return (rate * 100).toFixed(1) + "%";
  }

  function matchesQuery(parts) {
    const q = store.filters.query.trim().toLowerCase();
    if (!q) return true;
    return parts.some((part) => String(part ?? "").toLowerCase().includes(q));
  }

  function syncProfileFilterOptions() {
    if (!el.profileFilter) return;
    const current = store.filters.profileId;
    const ids = new Set(store.state.profiles.map((p) => p.id));
    for (const t of store.state.tasks) {
      if (t.profileId && t.profileId !== "-") ids.add(t.profileId);
    }

    const options = ['<option value="all">全部 Profiles</option>'];
    for (const id of Array.from(ids).sort()) {
      const selected = id === current ? " selected" : "";
      options.push('<option value="' + escapeHtml(id) + '"' + selected + '>' + escapeHtml(id) + "</option>");
    }
    el.profileFilter.innerHTML = options.join("");
    if (current !== "all" && !ids.has(current)) {
      store.filters.profileId = "all";
      el.profileFilter.value = "all";
    }
  }

  function renderKpis() {
    const { profiles, tasks, metrics, stickiness, faults } = store.state;
    const onlineProfiles = profiles.filter((p) => p.status === "online").length;
    const runningTasks = tasks.filter((t) => t.status === "running").length;
    const queuedTasks = tasks.filter((t) => t.status === "queued").length;
    const activeFaults = faults.filter((f) => f.active).length;

    el.kpiProfiles.textContent = onlineProfiles + " / " + profiles.length;
    el.kpiProfilesSub.textContent = "降级: " + profiles.filter((p) => p.status === "degraded").length + " · 离线: " + profiles.filter((p) => p.status === "offline").length;

    el.kpiTasksActive.textContent = runningTasks + " / " + queuedTasks;
    el.kpiTasksTotal.textContent = "总任务: " + tasks.length + " · 失败: " + tasks.filter((t) => t.status === "failed").length;

    el.kpiSuccessRate.textContent = formatPercent(metrics.successRate);
    el.kpiLatency.textContent = "RPM: " + metrics.requestsPerMin + " · P95: " + metrics.p95LatencyMs + " ms";

    el.kpiStickinessFaults.textContent = stickiness.length + " / " + activeFaults;
    el.kpiFaultSummary.textContent = activeFaults > 0 ? "存在活跃故障/降级告警" : "系统无活跃故障";
  }

  function renderTasks() {
    const filtered = store.state.tasks.filter((t) => {
      if (store.filters.taskStatus !== "all" && t.status !== store.filters.taskStatus) return false;
      if (store.filters.profileId !== "all" && t.profileId !== store.filters.profileId) return false;
      return matchesQuery([t.id, t.name, t.status, t.profileId, t.stickyKey, t.error]);
    });

    el.tasksCountText.textContent = filtered.length + " / " + store.state.tasks.length + " 项";

    if (filtered.length === 0) {
      el.tasksTableBody.innerHTML = '<tr><td colspan="6"><div class="empty-state">无匹配任务</div></td></tr>';
      return;
    }

    el.tasksTableBody.innerHTML = filtered
      .map((t) => {
        const canCancel = t.status === "running" || t.status === "queued";
        const canRetry = t.status === "failed" || t.status === "cancelled";
        const busy = !store.sourceLabel.startsWith('API (') || store.busyTaskIds.has(t.id);
        const reconcile = ['quota','uncertain'].includes(t.status);
        const errorHtml = t.error ? '<div class="muted">' + escapeHtml(t.error) + "</div>" : "";

        return (
          "<tr>" +
            '<td><div class="mono">' + escapeHtml(t.id) + "</div><div>" + escapeHtml(t.name) + "</div>" + errorHtml + "</td>" +
            '<td><span class="pill ' + statusPillClass(t.status) + '">' + escapeHtml(t.status) + "</span></td>" +
            '<td class="mono">' + escapeHtml(t.profileId) + "</td>" +
            '<td class="mono">' + escapeHtml(t.stickyKey) + "</td>" +
            '<td class="mono">' + escapeHtml(formatDuration(t.durationMs)) + " / " + escapeHtml(t.retries) + "</td>" +
            '<td><div class="action-cell">' +
              (reconcile && !busy ? '<button class="btn btn-xs btn-warn" data-action="acknowledge" data-task-id="'+escapeHtml(t.id)+'">核对状态</button>' : '') +
              '<button class="btn btn-xs btn-danger" type="button" data-action="cancel" data-task-id="' + escapeHtml(t.id) + '"' + (canCancel && !busy ? "" : " disabled") + ">取消</button>" +
              '<button class="btn btn-xs btn-warn" type="button" data-action="retry" data-task-id="' + escapeHtml(t.id) + '"' + (canRetry && !busy ? "" : " disabled") + ">重试</button>" +
            "</div></td>" +
          "</tr>"
        );
      })
      .join("");
  }

  function renderProfiles() {
    const filtered = store.state.profiles.filter((p) => {
      if (store.filters.profileId !== "all" && p.id !== store.filters.profileId) return false;
      return matchesQuery([p.id, p.name, p.status, p.endpoint, p.tags.join(",")]);
    });

    el.profilesCountText.textContent = filtered.length + " / " + store.state.profiles.length + " 项";

    if (filtered.length === 0) {
      el.profilesList.innerHTML = '<div class="empty-state">无匹配 Profile</div>';
      return;
    }

    el.profilesList.innerHTML = filtered
      .map((p) => {
        const tags = p.tags.map((tag) => '<span class="pill pill-muted">' + escapeHtml(tag) + "</span>").join(" ");
        return (
          '<article class="item-card">' +
            '<div class="item-row">' +
              '<div><strong>' + escapeHtml(p.name) + '</strong> <span class="mono muted">(' + escapeHtml(p.id) + ")</span></div>" +
              '<span class="pill ' + statusPillClass(p.status) + '">' + escapeHtml(p.status) + "</span>" +
            "</div>" +
            '<div class="item-row muted mono">' +
              "<span>并发: " + escapeHtml(p.activeTasks) + "/" + escapeHtml(p.concurrency) + "</span>" +
              "<span>权重: " + escapeHtml(p.weight) + "</span>" +
              "<span>" + escapeHtml(p.endpoint || "-") + "</span>" +
            "</div>" +
            (tags ? '<div class="item-row">' + tags + "</div>" : "") +
          "</article>"
        );
      })
      .join("");
  }

  function renderMetrics() {
    const m = store.state.metrics;
    const items = [
      { label: "吞吐 (RPM)", value: String(m.requestsPerMin) },
      { label: "成功率", value: formatPercent(m.successRate) },
      { label: "P50 延迟", value: m.p50LatencyMs + " ms" },
      { label: "P95 延迟", value: m.p95LatencyMs + " ms" },
      { label: "队列深度", value: String(m.queueDepth) },
      { label: "重试率", value: formatPercent(m.retryRate) }
    ];

    el.metricsGrid.innerHTML = items
      .map((item) =>
        '<div class="metric-box"><div class="label">' + escapeHtml(item.label) + '</div><div class="val">' + escapeHtml(item.value) + "</div></div>"
      )
      .join("");
  }

  function renderStickiness() {
    const filtered = store.state.stickiness.filter((s) => {
      if (store.filters.profileId !== "all" && s.profileId !== store.filters.profileId) return false;
      return matchesQuery([s.key, s.profileId, s.state]);
    });

    el.stickinessCountText.textContent = filtered.length + " / " + store.state.stickiness.length + " 条绑定";

    if (filtered.length === 0) {
      el.stickinessTableBody.innerHTML = '<tr><td colspan="4"><div class="empty-state">无匹配粘性记录</div></td></tr>';
      return;
    }

    el.stickinessTableBody.innerHTML = filtered
      .map((s) =>
        "<tr>" +
          '<td class="mono">' + escapeHtml(s.key) + "</td>" +
          '<td class="mono">' + escapeHtml(s.profileId) + "</td>" +
          '<td class="mono">' + escapeHtml(s.hits) + " / " + escapeHtml(s.ttlSec) + "s</td>" +
          '<td><span class="pill ' + statusPillClass(s.state) + '">' + escapeHtml(s.state) + "</span></td>" +
        "</tr>"
      )
      .join("");
  }

  function renderFaults() {
    const filtered = store.state.faults.filter((f) => {
      if (store.filters.faultSeverity !== "all" && f.severity !== store.filters.faultSeverity) return false;
      if (store.filters.profileId !== "all" && f.target !== store.filters.profileId) return false;
      return matchesQuery([f.id, f.target, f.severity, f.code, f.message]);
    });

    el.faultsCountText.textContent = filtered.length + " / " + store.state.faults.length + " 项";

    if (filtered.length === 0) {
      el.faultsList.innerHTML = '<div class="empty-state">无匹配故障记录</div>';
      return;
    }

    el.faultsList.innerHTML = filtered
      .map((f) =>
        '<article class="item-card">' +
          '<div class="item-row">' +
            '<div class="mono"><strong>' + escapeHtml(f.code) + "</strong> · " + escapeHtml(f.target) + "</div>" +
            '<span class="pill ' + statusPillClass(f.severity) + '">' + escapeHtml(f.severity) + (f.active ? " · active" : " · resolved") + "</span>" +
          "</div>" +
          "<div>" + escapeHtml(f.message || "-") + "</div>" +
          '<div class="muted mono">ID: ' + escapeHtml(f.id) + (f.since ? " · Since: " + escapeHtml(f.since) : "") + "</div>" +
        "</article>"
      )
      .join("");
  }

  function renderAll() {
    syncProfileFilterOptions();
    el.dataSourcePill.textContent = "数据源: " + store.sourceLabel;
    el.lastUpdatedText.textContent = "最后更新: " + (store.state.generatedAt || "-");
    renderKpis();
    renderTasks();
    renderProfiles();
    renderMetrics();
    renderStickiness();
    renderFaults();
  }

  function applyRawState(raw, sourceLabel) {
    store.state = normalizeState(raw);
    const toggle=document.getElementById('poolToggle');
    toggle.disabled=!sourceLabel.startsWith('API (');
    toggle.textContent=raw.paused?'恢复派单':'暂停派单';
    toggle.onclick=async()=>{try{const res=await fetch('/api/pause',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({paused:!raw.paused})});if(!res.ok)throw Error('请求失败');await refreshFromApi()}catch(e){setFeedback(e.message,'error')}};
    store.sourceLabel = sourceLabel;
    renderAll();
  }

  async function fetchJsonWithFallback(urls) {
    let lastErr = null;
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          method: "GET",
          headers: { Accept: "application/json" }
        });
        if (!res.ok) {
          throw new Error("HTTP " + res.status + " (" + url + ")");
        }
        return await res.json();
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("无法连接 API");
  }

  async function refreshFromApi() {
    const base = saveApiBase(el.apiBaseInput.value);
    setFeedback("正在从 " + base + " 刷新状态...", "info");
    try {
      const payload = await fetchJsonWithFallback([
        base + "/api/state",
        base + "/state",
        base + "/status"
      ]);
      applyRawState(payload, "API (" + base + ")");
      setFeedback("已从 API 刷新状态", "success");
    } catch (err) {
      setFeedback("刷新失败: " + (err && err.message ? err.message : String(err)), "error");
    }
  }

  async function sendTaskAction(taskId, action) {
    const base = saveApiBase(el.apiBaseInput.value);
    const verb = action === 'acknowledge'?'核对':action === 'cancel'?'取消':'重试';
    const endpoint = base + "/api/tasks/" + encodeURIComponent(taskId) + "/" + action;

    store.busyTaskIds.add(taskId);
    renderTasks();
    setFeedback("正在发送" + verb + "请求: " + endpoint, "info");

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({ taskId, action, requestedAt: new Date().toISOString() })
      });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        throw new Error("HTTP " + res.status + (bodyText ? " - " + bodyText : ""));
      }

      const data = await res.json().catch(() => null);
      if (data && (Array.isArray(data.tasks) || (data.state && Array.isArray(data.state.tasks)))) {
        applyRawState(data, "API (" + base + ")");
      } else {
        const target = store.state.tasks.find((t) => t.id === taskId);
        if (target) {
          if (action === "cancel") {
            target.status = "cancelled";
            target.error = "Cancelled via dashboard";
          } else {
            target.status = "queued";
            target.retries += 1;
            target.error = "";
          }
          target.updatedAt = new Date().toISOString();
        }
        renderAll();
      }
      setFeedback("任务 " + taskId + " " + verb + "请求已成功发送到 " + base, "success");
    } catch (err) {
      setFeedback("任务 " + taskId + " " + verb + "失败: " + (err && err.message ? err.message : String(err)), "error");
    } finally {
      store.busyTaskIds.delete(taskId);
      renderTasks();
    }
  }

  function importJsonText(text, sourceLabel) {
    try {
      const parsed = JSON.parse(text);
      applyRawState(parsed, sourceLabel);
      setFeedback("已导入状态 JSON（" + sourceLabel + "）", "success");
      return true;
    } catch (err) {
      setFeedback("JSON 导入失败: " + (err && err.message ? err.message : String(err)), "error");
      return false;
    }
  }

  function bindEvents() {
    el.saveApiBtn.addEventListener("click", () => {
      const base = saveApiBase(el.apiBaseInput.value);
      setFeedback("API Base 已保存为 " + base, "success");
    });

    el.refreshBtn.addEventListener("click", () => {
      refreshFromApi();
    });

    el.loadDemoBtn.addEventListener("click", () => {
      applyRawState(structuredCloneSafe(FALLBACK_SAMPLE_STATE), "内置示例");
      setFeedback("已重置为内置示例状态", "success");
    });

    el.jsonFileInput.addEventListener("change", async (evt) => {
      const file = evt.target.files && evt.target.files[0];
      if (!file) return;
      const text = await file.text();
      importJsonText(text, "文件: " + file.name);
      evt.target.value = "";
    });

    el.pasteJsonBtn.addEventListener("click", () => {
      el.pasteJsonTextarea.value = JSON.stringify(store.state, null, 2);
      if (typeof el.pasteDialog.showModal === "function") {
        el.pasteDialog.showModal();
      } else {
        el.pasteDialog.setAttribute("open", "open");
      }
    });

    el.closePasteBtn.addEventListener("click", () => {
      if (typeof el.pasteDialog.close === "function") {
        el.pasteDialog.close();
      } else {
        el.pasteDialog.removeAttribute("open");
      }
    });

    el.applyPasteBtn.addEventListener("click", () => {
      const ok = importJsonText(el.pasteJsonTextarea.value, "粘贴 JSON");
      if (ok) {
        if (typeof el.pasteDialog.close === "function") {
          el.pasteDialog.close();
        } else {
          el.pasteDialog.removeAttribute("open");
        }
      }
    });

    el.searchInput.addEventListener("input", (e) => {
      store.filters.query = e.target.value;
      renderAll();
    });

    el.taskStatusFilter.addEventListener("change", (e) => {
      store.filters.taskStatus = e.target.value;
      renderTasks();
    });

    el.profileFilter.addEventListener("change", (e) => {
      store.filters.profileId = e.target.value;
      renderAll();
    });

    el.faultSeverityFilter.addEventListener("change", (e) => {
      store.filters.faultSeverity = e.target.value;
      renderFaults();
    });

    el.clearFiltersBtn.addEventListener("click", () => {
      store.filters = { query: "", taskStatus: "all", profileId: "all", faultSeverity: "all" };
      el.searchInput.value = "";
      el.taskStatusFilter.value = "all";
      el.profileFilter.value = "all";
      el.faultSeverityFilter.value = "all";
      renderAll();
      setFeedback("过滤条件已清空", "info");
    });

    el.tasksTableBody.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action][data-task-id]");
      if (!btn || btn.disabled) return;
      const action = btn.getAttribute("data-action");
      const taskId = btn.getAttribute("data-task-id");
      if (action==='acknowledge'&&!confirm('确认原请求已核对、配额已恢复且没有待取回的远端结果？此操作不会自动重发。')) return;
      if (taskId && ['cancel','retry','acknowledge'].includes(action)) {
        sendTaskAction(taskId, action);
      }
    });
  }

  function cacheElements() {
    const ids = [
      "apiBaseInput",
      "saveApiBtn",
      "refreshBtn",
      "jsonFileInput",
      "pasteJsonBtn",
      "loadDemoBtn",
      "dataSourcePill",
      "lastUpdatedText",
      "feedbackBanner",
      "kpiProfiles",
      "kpiProfilesSub",
      "kpiTasksActive",
      "kpiTasksTotal",
      "kpiSuccessRate",
      "kpiLatency",
      "kpiStickinessFaults",
      "kpiFaultSummary",
      "searchInput",
      "taskStatusFilter",
      "profileFilter",
      "faultSeverityFilter",
      "clearFiltersBtn",
      "tasksCountText",
      "tasksTableBody",
      "profilesCountText",
      "profilesList",
      "metricsGrid",
      "stickinessCountText",
      "stickinessTableBody",
      "faultsCountText",
      "faultsList",
      "pasteDialog",
      "closePasteBtn",
      "pasteJsonTextarea",
      "applyPasteBtn"
    ];
    for (const id of ids) {
      el[id] = document.getElementById(id);
    }
  }

  function init() {
    cacheElements();
    store.apiBase = loadSavedApiBase();
    el.apiBaseInput.value = store.apiBase;
    bindEvents();
    renderAll();
    refreshFromApi();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
