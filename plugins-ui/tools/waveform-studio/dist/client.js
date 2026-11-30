/**
 * Somnus 业务工具插件客户端模块（波形查看器新版）。
 * 由 build.mjs 自动生成，请勿手改；重新构建：node build.mjs
 */
window.__ModuleLoader__.load({
  id: '@local/somnus-tool-waveform-studio',
  factory(require) {
    var React = require('react');
    var module = { exports: {} };
    var exports = module.exports;
    var __defProp = Object.defineProperty;
    var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __hasOwnProp = Object.prototype.hasOwnProperty;
    var __export = (target, all) => {
      for (var name in all)
        __defProp(target, name, { get: all[name], enumerable: true });
    };
    var __copyProps = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames(from))
          if (!__hasOwnProp.call(to, key) && key !== except)
            __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

    // src/entry.tsx
    var entry_exports = {};
    __export(entry_exports, {
      apply: () => apply,
      inject: () => inject
    });
    module.exports = __toCommonJS(entry_exports);

    // src/WaveformStudio.tsx
    var import_react = require("react");
    var MODES = [
      { value: "light", label: "\u8F7B\u91CF\uFF08\u4E0D\u8C03\u7528\u6A21\u578B\uFF09" },
      { value: "fast", label: "\u5FEB\u901F\uFF08\u672A\u89E3\u51B3\u5019\u9009\u4EA4\u6A21\u578B\uFF09" },
      { value: "deep", label: "\u6DF1\u5EA6\uFF08\u5019\u9009\u4EA4\u6A21\u578B\u53D6\u8BC1\uFF09" }
    ];
    function api() {
      return window.somnusApi;
    }
    async function call(path, init) {
      const bridge = api();
      if (!bridge) throw new Error("Somnus \u63A5\u53E3\u6865\u672A\u5C31\u7EEA\uFF0C\u8BF7\u4ECE Somnus \u5BA2\u6237\u7AEF\u6253\u5F00");
      const response = await bridge.request(path, init);
      const text = new TextDecoder().decode(response.body);
      let data = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error("\u63A5\u53E3\u8FD4\u56DE\u4E86\u975E JSON \u5185\u5BB9");
        }
      }
      if (response.status < 200 || response.status >= 300) {
        const message = data?.error;
        throw new Error(typeof message === "string" ? message : `\u8BF7\u6C42\u5931\u8D25\uFF08${response.status}\uFF09`);
      }
      return data;
    }
    var FIELD_LABELS = {
      type: "\u7C7B\u578B",
      start_s: "\u8D77\u70B9\uFF08\u79D2\uFF09",
      end_s: "\u7EC8\u70B9\uFF08\u79D2\uFF09",
      duration_s: "\u65F6\u957F\uFF08\u79D2\uFF09",
      duration_class: "\u65F6\u957F\u5206\u7C7B",
      cause: "\u5F52\u56E0",
      status: "\u72B6\u6001",
      event_status: "\u4E8B\u4EF6\u72B6\u6001",
      candidate_id: "\u5019\u9009\u7F16\u53F7",
      candidate_origin: "\u5019\u9009\u6765\u6E90",
      decision_source: "\u51B3\u7B56\u6765\u6E90",
      reviewer: "\u590D\u6838\u8005",
      reason: "\u7406\u7531",
      flow_reference_amplitude: "\u53C2\u8003\u632F\u5E45",
      flow_interval_amplitude: "\u533A\u95F4\u632F\u5E45",
      flow_excursion_remaining_fraction: "\u5269\u4F59\u5E45\u5EA6",
      flow_rms_remaining_fraction: "\u5269\u4F59 RMS",
      max_leak: "\u6F0F\u6C14\u5CF0\u503C",
      max_raw_leak: "\u539F\u59CB\u6F0F\u6C14\u5CF0\u503C",
      pressure_command: "\u538B\u529B\u6307\u4EE4",
      duration_lower_bound_s: "\u4FDD\u5B88\u4E0B\u754C\uFF08\u79D2\uFF09",
      verification_code: "\u6838\u9A8C\u4EE3\u7801",
      is_main_count: "\u8BA1\u5165\u6B63\u5F0F\u4E8B\u4EF6",
      is_event: "\u662F\u4E8B\u4EF6"
    };
    var CLASS_TEXT = {
      complete: "\u5B8C\u6574\uFF08>10 \u79D2\uFF0C\u8BA1\u5165\u4E8B\u4EF6\uFF09",
      short: "\u226410 \u79D2\uFF08\u4EC5\u8F85\u52A9\uFF0C\u4E0D\u8BA1\u4E8B\u4EF6\uFF09",
      truncated: "\u8FB9\u754C\u622A\u65AD\uFF08\u4EC5\u62A5\u544A\u53EF\u89C1\u90E8\u5206\uFF09"
    };
    function clock(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return "\u2014";
      const total = Math.floor(seconds);
      return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }
    function num(value) {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    var PLOT = { width: 1e3, height: 300, left: 10, right: 990, top: 12, bottom: 268 };
    function WaveformStudio() {
      const [meta, setMeta] = (0, import_react.useState)();
      const [wave, setWave] = (0, import_react.useState)();
      const [channel, setChannel] = (0, import_react.useState)();
      const [busy, setBusy] = (0, import_react.useState)("");
      const [error, setError] = (0, import_react.useState)("");
      const [notice, setNotice] = (0, import_react.useState)("");
      const [dragging, setDragging] = (0, import_react.useState)(false);
      const [mode, setMode] = (0, import_react.useState)("light");
      const [run, setRun] = (0, import_react.useState)();
      const [events, setEvents] = (0, import_react.useState)([]);
      const [selected, setSelected] = (0, import_react.useState)(-1);
      const [origin, setOrigin] = (0, import_react.useState)("");
      const [showReport, setShowReport] = (0, import_react.useState)(false);
      const fileRef = (0, import_react.useRef)();
      const inputRef = (0, import_react.useRef)(null);
      const pollRef = (0, import_react.useRef)();
      (0, import_react.useEffect)(() => {
        void api()?.origin?.().then(setOrigin).catch(() => setOrigin(""));
        return () => {
          if (pollRef.current) window.clearTimeout(pollRef.current);
        };
      }, []);
      const loadWave = (0, import_react.useCallback)(async (info, target) => {
        const name = target ?? info.channels?.[0];
        if (!name) throw new Error("\u8BE5\u6587\u4EF6\u6CA1\u6709\u53EF\u7528\u901A\u9053");
        const query = new URLSearchParams({
          start: "0",
          end: String(info.duration ?? 0),
          channel: name,
          pixels: "1800"
        });
        setWave(await call(`/api/wave?${query.toString()}`));
        setChannel(name);
      }, []);
      const importFile = (0, import_react.useCallback)(async (file) => {
        if (busy) return;
        setBusy("import");
        setError("");
        setNotice("");
        setEvents([]);
        setSelected(-1);
        setRun(void 0);
        setWave(void 0);
        setShowReport(false);
        try {
          const bytes = await file.arrayBuffer();
          fileRef.current = { name: file.name, bytes };
          const data = await call("/api/open", {
            method: "POST",
            headers: { "Content-Type": "text/csv", "X-Filename": encodeURIComponent(file.name) },
            body: bytes
          });
          setMeta(data);
          await loadWave(data);
          const gaps = Array.isArray(data.gaps) ? data.gaps.length : 0;
          setNotice(`\u5DF2\u8F7D\u5165 ${data.name ?? file.name}\uFF1A${clock(data.duration ?? 0)} \xB7 ${(data.channels ?? []).length} \u901A\u9053${gaps ? ` \xB7 ${gaps} \u5904\u7F3A\u53E3` : ""}`);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u5BFC\u5165\u5931\u8D25");
          setMeta(void 0);
        } finally {
          setBusy("");
        }
      }, [busy, loadWave]);
      const poll = (0, import_react.useCallback)((runId) => {
        pollRef.current = window.setTimeout(async () => {
          try {
            const status = await call(`/api/expert/runs/${runId}`);
            setRun(status);
            if (status.status === "running") {
              poll(runId);
              return;
            }
            if (status.status === "failed") setError(status.error || "Detector \u672A\u80FD\u5B8C\u6210");
            if (status.status === "done") {
              const packet = await call(`/api/expert/runs/${runId}/events`);
              setEvents(packet.events ?? []);
              setSelected(packet.events?.length ? 0 : -1);
              setNotice(`Detector \u5BA1\u6838\u5B8C\u6210\uFF08${status.elapsed ?? "\u2014"} \u79D2\uFF09\uFF1A\u4FDD\u7559 ${packet.events?.length ?? 0} \u6BB5`);
            }
            setBusy("");
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : "\u67E5\u8BE2\u4EFB\u52A1\u5931\u8D25");
            setBusy("");
          }
        }, 1200);
      }, []);
      const scan = (0, import_react.useCallback)(async () => {
        if (!meta || busy) return;
        const file = fileRef.current;
        if (!file) {
          setError("\u8BF7\u91CD\u65B0\u5BFC\u5165 CSV");
          return;
        }
        setBusy("scan");
        setError("");
        setNotice("");
        setEvents([]);
        setSelected(-1);
        setShowReport(false);
        try {
          const started = await call("/api/expert/runs", {
            method: "POST",
            headers: {
              "Content-Type": "text/csv",
              "X-Filename": encodeURIComponent(file.name),
              "X-Mode": mode
            },
            body: file.bytes
          });
          setRun(started);
          setNotice("Detector \u5DF2\u5F00\u59CB\u5BA1\u6838\u2026");
          poll(started.id);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u542F\u52A8 Detector \u5931\u8D25");
          setBusy("");
        }
      }, [busy, meta, mode, poll]);
      const points = (0, import_react.useMemo)(() => wave && channel ? wave.series[channel] ?? [] : [], [wave, channel]);
      const geometry = (0, import_react.useMemo)(() => {
        if (!wave) return void 0;
        const values = [];
        for (const point of points) if (typeof point[1] === "number" && Number.isFinite(point[1])) values.push(point[1]);
        if (!values.length) return void 0;
        let min = Math.min(...values);
        let max = Math.max(...values);
        if (min === max) {
          min -= 0.5;
          max += 0.5;
        }
        const pad = (max - min) * 0.08;
        min -= pad;
        max += pad;
        const span = wave.end - wave.start || 1;
        const x = (value) => PLOT.left + (value - wave.start) / span * (PLOT.right - PLOT.left);
        const y = (value) => PLOT.bottom - (value - min) / (max - min) * (PLOT.bottom - PLOT.top);
        let d = "";
        let pen = false;
        for (const [at, value] of points) {
          if (typeof value !== "number" || !Number.isFinite(value)) {
            pen = false;
            continue;
          }
          d += `${pen ? " L" : " M"}${x(at).toFixed(1)},${y(value).toFixed(1)}`;
          pen = true;
        }
        return { d, x };
      }, [wave, points]);
      const current = selected >= 0 ? events[selected] : void 0;
      const reportUrl = run && run.status === "done" && origin ? `${origin}/api/expert/runs/${run.id}/report` : "";
      return /* @__PURE__ */ React.createElement(
        "div",
        {
          className: "waveform-studio",
          onDragOver: (event) => {
            event.preventDefault();
            if (!busy) setDragging(true);
          },
          onDragLeave: () => setDragging(false),
          onDrop: (event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer?.files?.[0];
            if (file) void importFile(file);
          },
          "data-dragging": dragging ? "true" : void 0
        },
        /* @__PURE__ */ React.createElement("header", { className: "ws-head" }, /* @__PURE__ */ React.createElement("div", { className: "ws-title" }, /* @__PURE__ */ React.createElement("h1", null, "\u6CE2\u5F62\u67E5\u770B\u5668"), /* @__PURE__ */ React.createElement("p", null, "\u624B\u52A8\u5BFC\u5165 CSV \xB7 \u68C0\u6D4B\u7531 Detector V31 \u6267\u884C \xB7 \u4EC5\u5DE5\u7A0B\u6CE2\u5F62\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E")), /* @__PURE__ */ React.createElement("div", { className: "ws-actions" }, /* @__PURE__ */ React.createElement(
          "input",
          {
            ref: inputRef,
            type: "file",
            accept: ".csv",
            hidden: true,
            onChange: (event) => {
              const file = event.target.files?.[0];
              if (file) void importFile(file);
              event.target.value = "";
            }
          }
        ), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn", disabled: busy !== "", onClick: () => inputRef.current?.click() }, busy === "import" ? "\u6B63\u5728\u5BFC\u5165\u2026" : "\u5BFC\u5165 CSV"), /* @__PURE__ */ React.createElement("label", { className: "ws-mode" }, "\u68C0\u6D4B", /* @__PURE__ */ React.createElement("select", { value: mode, disabled: busy !== "", onChange: (event) => setMode(event.target.value) }, MODES.map((item) => /* @__PURE__ */ React.createElement("option", { key: item.value, value: item.value }, item.label)))), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn primary", disabled: !meta || busy !== "", onClick: () => void scan() }, busy === "scan" ? "Detector \u5BA1\u6838\u4E2D\u2026" : "\u5F00\u59CB\u68C0\u6D4B"))),
        error && /* @__PURE__ */ React.createElement("p", { className: "ws-error", role: "alert" }, error),
        !error && notice && /* @__PURE__ */ React.createElement("p", { className: "ws-notice", role: "status" }, notice),
        /* @__PURE__ */ React.createElement("div", { className: "ws-body" }, /* @__PURE__ */ React.createElement("section", { className: "ws-main" }, /* @__PURE__ */ React.createElement("div", { className: "ws-meta" }, meta ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, meta.name ?? "\u672A\u547D\u540D")), /* @__PURE__ */ React.createElement("span", null, "\u65F6\u957F ", clock(meta.duration ?? 0)), /* @__PURE__ */ React.createElement("span", null, "\u901A\u9053 ", (meta.channels ?? []).length), (meta.channels ?? []).length > 1 && /* @__PURE__ */ React.createElement("label", null, "\u663E\u793A", /* @__PURE__ */ React.createElement("select", { value: channel ?? "", onChange: (event) => {
          const next = event.target.value;
          setChannel(next);
          if (meta) void loadWave(meta, next).catch((failure) => setError(failure instanceof Error ? failure.message : "\u8BFB\u53D6\u5931\u8D25"));
        } }, (meta.channels ?? []).map((name) => /* @__PURE__ */ React.createElement("option", { key: name, value: name }, name)))), run && /* @__PURE__ */ React.createElement("span", { className: "ws-run ws-run-" + run.status }, run.status === "running" ? `Detector \u8FD0\u884C\u4E2D \xB7 ${run.elapsed ?? 0}s` : run.status === "done" ? `\u5DF2\u5B8C\u6210 \xB7 ${run.elapsed ?? 0}s` : "\u5BA1\u6838\u5931\u8D25")) : /* @__PURE__ */ React.createElement("span", null, "\u5C1A\u672A\u5BFC\u5165\u6587\u4EF6")), /* @__PURE__ */ React.createElement("div", { className: "ws-canvas" }, !meta && /* @__PURE__ */ React.createElement("div", { className: "ws-empty" }, /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 24 24", width: "26", height: "26", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" })), /* @__PURE__ */ React.createElement("b", null, "\u628A CSV \u62D6\u5230\u8FD9\u91CC\uFF0C\u6216\u70B9\u300C\u5BFC\u5165 CSV\u300D"), /* @__PURE__ */ React.createElement("span", null, "\u5BFC\u5165\u540E\u81EA\u52A8\u8BFB\u53D6\u6CE2\u5F62\uFF1B\u70B9\u300C\u5F00\u59CB\u68C0\u6D4B\u300D\u4EA4\u7ED9 Detector \u5BA1\u6838")), meta && !geometry && /* @__PURE__ */ React.createElement("div", { className: "ws-empty" }, /* @__PURE__ */ React.createElement("b", null, "\u6B63\u5728\u8BFB\u53D6\u6CE2\u5F62\u2026")), geometry && /* @__PURE__ */ React.createElement("svg", { viewBox: `0 0 ${PLOT.width} ${PLOT.height}`, preserveAspectRatio: "none", "aria-label": "\u6CE2\u5F62" }, /* @__PURE__ */ React.createElement("g", { stroke: "currentColor", strokeWidth: "1", opacity: ".07" }, [0, 1, 2, 3, 4].map((index) => {
          const y = PLOT.top + (PLOT.bottom - PLOT.top) / 4 * index;
          return /* @__PURE__ */ React.createElement("line", { key: index, x1: PLOT.left, x2: PLOT.right, y1: y, y2: y });
        })), events.map((item, index) => {
          const start = num(item.start_s);
          const end = num(item.end_s);
          if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
          const active = index === selected;
          return /* @__PURE__ */ React.createElement(
            "rect",
            {
              key: index,
              x: geometry.x(start),
              y: PLOT.top,
              width: Math.max(2, geometry.x(end) - geometry.x(start)),
              height: PLOT.bottom - PLOT.top,
              fill: "currentColor",
              fillOpacity: active ? 0.12 : 0.05,
              stroke: "currentColor",
              strokeWidth: active ? 1.6 : 1,
              strokeDasharray: "5 4",
              strokeOpacity: active ? 0.9 : 0.45,
              onClick: () => setSelected(index),
              style: { cursor: "pointer", color: "var(--ws-accent, #2f7d6b)" }
            }
          );
        }), /* @__PURE__ */ React.createElement(
          "path",
          {
            d: geometry.d,
            fill: "none",
            stroke: "var(--ws-accent, #2f7d6b)",
            strokeWidth: "1.4",
            strokeLinejoin: "round",
            vectorEffect: "non-scaling-stroke"
          }
        ), /* @__PURE__ */ React.createElement("g", { fill: "currentColor", opacity: ".5", fontSize: "10", fontFamily: "Consolas, monospace" }, [0, 0.25, 0.5, 0.75, 1].map((part) => {
          const from = wave?.start ?? 0;
          const to = wave?.end ?? 0;
          return /* @__PURE__ */ React.createElement(
            "text",
            {
              key: part,
              x: PLOT.left + (PLOT.right - PLOT.left) * part,
              y: PLOT.height - 6,
              textAnchor: part === 0 ? "start" : part === 1 ? "end" : "middle"
            },
            clock(from + (to - from) * part)
          );
        })))), /* @__PURE__ */ React.createElement("div", { className: "ws-list-head" }, /* @__PURE__ */ React.createElement("h2", null, "Detector \u4FDD\u7559\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", null, events.length, " \u9879")), /* @__PURE__ */ React.createElement("div", { className: "ws-list" }, !events.length && /* @__PURE__ */ React.createElement("p", { className: "ws-list-empty" }, meta ? "\u5C1A\u672A\u68C0\u6D4B\u3002\u9009\u597D\u6A21\u5F0F\u540E\u70B9\u53F3\u4E0A\u89D2\u300C\u5F00\u59CB\u68C0\u6D4B\u300D\u3002" : "\u5BFC\u5165\u6587\u4EF6\u540E\u53EF\u5F00\u59CB\u68C0\u6D4B\u3002"), events.map((item, index) => /* @__PURE__ */ React.createElement(
          "button",
          {
            key: index,
            type: "button",
            className: "ws-event",
            "aria-selected": index === selected,
            onClick: () => setSelected(index)
          },
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-time" }, clock(num(item.start_s)), "\u2013", clock(num(item.end_s))),
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-type" }, item.type === "near_absent" ? "\u6C14\u6D41\u8FD1\u4E4E\u6D88\u5931" : item.type === "reduced" ? "\u6C14\u6D41\u51CF\u5F31" : item.type ?? "\u4E8B\u4EF6"),
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-dur" }, Number.isFinite(num(item.duration_s)) ? num(item.duration_s).toFixed(1) + " s" : "\u2014")
        ))), run?.log && run.log.length > 0 && /* @__PURE__ */ React.createElement("details", { className: "ws-log" }, /* @__PURE__ */ React.createElement("summary", null, "Detector \u65E5\u5FD7\uFF08", run.log.length, " \u884C\uFF09"), /* @__PURE__ */ React.createElement("pre", null, run.log.join("\n"))), run?.status === "done" && /* @__PURE__ */ React.createElement("div", { className: "ws-report" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn", onClick: () => setShowReport((value) => !value) }, showReport ? "\u6536\u8D77\u5B8C\u6574\u62A5\u544A" : "\u6253\u5F00\u5B8C\u6574\u62A5\u544A\uFF08comparison.html\uFF09"), !showReport && /* @__PURE__ */ React.createElement("span", { className: "ws-report-hint" }, "\u62A5\u544A 5 MB \u7EA7\uFF0C\u5C55\u5F00\u524D\u4E0D\u52A0\u8F7D")), showReport && reportUrl && /* @__PURE__ */ React.createElement("div", { className: "ws-iframe-box" }, /* @__PURE__ */ React.createElement("iframe", { src: reportUrl, title: "Detector \u5B8C\u6574\u62A5\u544A" }), /* @__PURE__ */ React.createElement("p", { className: "ws-report-hint" }, "\u82E5\u4E0A\u65B9\u7A7A\u767D\uFF0C\u62A5\u544A\u6587\u4EF6\u5728 ", /* @__PURE__ */ React.createElement("code", null, run?.id), " \u4EFB\u52A1\u76EE\u5F55\u91CC\uFF0C\u53EF\u7528\u300C\u5BFC\u51FA\u300D\u4E0B\u8F7D\u6216\u672C\u5730\u6253\u5F00\u3002"))), /* @__PURE__ */ React.createElement("aside", { className: "ws-panel", "aria-label": "\u4E8B\u4EF6\u8BC1\u636E" }, !current && /* @__PURE__ */ React.createElement("div", { className: "ws-panel-empty" }, /* @__PURE__ */ React.createElement("b", null, "\u672A\u9009\u62E9\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", null, "\u5148\u5BFC\u5165 CSV \u5E76\u8FD0\u884C Detector\uFF0C\u7136\u540E\u5728\u5DE6\u4FA7\u70B9\u9009\u4E00\u6BB5\u4FDD\u7559\u4E8B\u4EF6\u3002")), current && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "ws-panel-head" }, /* @__PURE__ */ React.createElement("h2", null, current.type === "near_absent" ? "\u6C14\u6D41\u8FD1\u4E4E\u6D88\u5931" : current.type === "reduced" ? "\u6C14\u6D41\u51CF\u5F31" : current.type ?? "\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("p", null, current.candidate_id ?? "\u2014")), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u8D77\u70B9"), /* @__PURE__ */ React.createElement("dd", null, num(current.start_s).toFixed(2), " s \xB7 ", clock(num(current.start_s)))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7EC8\u70B9"), /* @__PURE__ */ React.createElement("dd", null, num(current.end_s).toFixed(2), " s \xB7 ", clock(num(current.end_s)))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F"), /* @__PURE__ */ React.createElement("dd", null, num(current.duration_s).toFixed(1), " s")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F\u5206\u7C7B"), /* @__PURE__ */ React.createElement("dd", null, CLASS_TEXT[current.duration_class] ?? current.duration_class ?? "\u2014")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u5F52\u56E0"), /* @__PURE__ */ React.createElement("dd", null, current.cause === "device_associated" ? "device_associated\uFF08\u4F34\u968F\u8BBE\u5907\u53D8\u5316\uFF09" : current.cause ?? "\u2014"))), current.cause === "device_associated" && /* @__PURE__ */ React.createElement("p", { className: "ws-flag" }, "\u8BE5\u6C14\u6D41\u53D8\u5316\u4E0E\u8BBE\u5907\u538B\u529B/\u6F0F\u6C14\u53D8\u5316\u540C\u65F6\u51FA\u73B0\uFF1B\u4E0D\u80FD\u636E\u6B64\u8BA4\u5B9A\u60A3\u8005\u751F\u7406\u5F02\u5E38\uFF0C\u4E5F\u4E0D\u8BC1\u660E\u56E0\u679C\u3002"), /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "Detector \u8BC1\u636E\u5B57\u6BB5"), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, Object.entries(current).filter(([key]) => !["type", "start_s", "end_s", "duration_s", "duration_class", "cause", "candidate_id"].includes(key)).filter(([, value]) => value !== "" && value !== void 0).slice(0, 18).map(([key, value]) => /* @__PURE__ */ React.createElement("div", { key }, /* @__PURE__ */ React.createElement("dt", null, FIELD_LABELS[key] ?? key), /* @__PURE__ */ React.createElement("dd", null, value)))))), /* @__PURE__ */ React.createElement("p", { className: "ws-foot" }, "\u68C0\u6D4B\u7531 Detector V31 \u6267\u884C\uFF1B\u53E3\u5F84\u89C1\u5176 README\u3002\u5DE5\u7A0B\u6CE2\u5F62\u8BC1\u636E\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E\u3002")))
      );
    }

    // src/studio.css
    var studio_default = `/*
     * \u6CE2\u5F62\u67E5\u770B\u5668\uFF08\u65B0\u7248\uFF09\u6837\u5F0F\u3002
     * \u4F5C\u7528\u57DF\uFF1A.waveform-studio\uFF08\u63D2\u4EF6\u81EA\u6CE8\u5165\uFF0C\u4E0D\u6C61\u67D3\u5BBF\u4E3B\uFF09\u3002
     * \u914D\u8272\u4E0E Somnus \u4E00\u81F4\uFF1A--ws-accent #2F7D6B\uFF0C\u6697\u8272 #86CDBD\u3002
     */

    .waveform-studio {
      --ws-bg: transparent;
      --ws-surface: #ffffff;
      --ws-surface-2: #f6fbf8;
      --ws-surface-3: #eef6f1;
      --ws-border: #dfede5;
      --ws-border-strong: #c4dacc;
      --ws-ink: #173a2e;
      --ws-ink-soft: #4f6a61;
      --ws-muted: #6e8578;
      --ws-faint: #8fa89a;
      --ws-accent: #2f7d6b;
      --ws-accent-deep: #1f5d4e;
      --ws-accent-soft: #ddefe4;
      --ws-accent-wash: rgba(47, 125, 107, .08);
      --ws-red: #c0392b;
      --ws-red-bg: #fbeae7;
      --ws-amber: #b7791f;
      --ws-amber-bg: #fdf3e0;

      box-sizing: border-box;
      height: 100%;
      min-height: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 20px 24px 24px;
      background: var(--ws-bg);
      color: var(--ws-ink);
      font: 13px/1.55 "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    .waveform-studio *,
    .waveform-studio *::before,
    .waveform-studio *::after { box-sizing: border-box; }
    .waveform-studio button,
    .waveform-studio input,
    .waveform-studio select { font: inherit; color: inherit; }
    .waveform-studio button { cursor: pointer; }
    .waveform-studio :focus-visible { outline: 2px solid var(--ws-accent); outline-offset: 2px; }
    .waveform-studio svg { display: block; }

    /* \u62D6\u62FD\u63D0\u793A */
    .waveform-studio[data-dragging='true'] { background: var(--ws-accent-wash); }
    .waveform-studio[data-dragging='true'] .ws-canvas { border-color: var(--ws-accent); background: var(--ws-accent-wash); }

    /* \u5934\u90E8 */
    .waveform-studio .ws-head {
      display: flex;
      align-items: flex-start;
      gap: 16px;
      flex-wrap: wrap;
    }
    .waveform-studio .ws-title { min-width: 0; }
    .waveform-studio .ws-title h1 {
      margin: 0;
      font-size: 18px;
      font-weight: 650;
      letter-spacing: -.2px;
    }
    .waveform-studio .ws-title p {
      margin: 3px 0 0;
      color: var(--ws-muted);
      font-size: 11.5px;
    }
    .waveform-studio .ws-actions { display: flex; gap: 8px; margin-left: auto; }
    .waveform-studio .ws-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 32px;
      padding: 0 12px;
      border: 1px solid var(--ws-border-strong);
      border-radius: 8px;
      background: var(--ws-surface);
      color: var(--ws-ink-soft);
      font-size: 12.5px;
      white-space: nowrap;
    }
    .waveform-studio .ws-btn:hover:not(:disabled) { border-color: var(--ws-accent); color: var(--ws-accent-deep); }
    .waveform-studio .ws-btn:disabled { opacity: .45; cursor: default; }
    .waveform-studio .ws-btn.primary {
      border-color: var(--ws-accent);
      background: var(--ws-accent);
      color: #fff;
      font-weight: 600;
    }
    .waveform-studio .ws-btn.primary:hover:not(:disabled) { background: var(--ws-accent-deep); border-color: var(--ws-accent-deep); color: #fff; }

    /* \u63D0\u793A\u6761 */
    .waveform-studio .ws-error,
    .waveform-studio .ws-notice {
      margin: 0;
      padding: 8px 12px;
      border-radius: 8px;
      font-size: 12px;
    }
    .waveform-studio .ws-error { background: var(--ws-red-bg); color: var(--ws-red); }
    .waveform-studio .ws-notice { background: var(--ws-surface-2); color: var(--ws-ink-soft); }

    /* \u4E3B\u4F53\uFF1A\u5DE6\u5217 + \u8BC1\u636E\u9762\u677F */
    .waveform-studio .ws-body {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      gap: 12px;
    }
    .waveform-studio .ws-main {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      border: 1px solid var(--ws-border);
      border-radius: 12px;
      background: var(--ws-surface);
      overflow: hidden;
    }

    /* \u6587\u4EF6\u4FE1\u606F\u6761 */
    .waveform-studio .ws-meta {
      display: flex;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
      padding: 9px 14px;
      border-bottom: 1px solid var(--ws-border);
      color: var(--ws-muted);
      font-size: 11.5px;
    }
    .waveform-studio .ws-meta b { color: var(--ws-ink); font-weight: 600; }
    .waveform-studio .ws-meta label { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
    .waveform-studio .ws-meta select {
      height: 26px;
      padding: 0 6px;
      border: 1px solid var(--ws-border);
      border-radius: 6px;
      background: var(--ws-surface);
      color: var(--ws-ink-soft);
      font-size: 11.5px;
    }

    /* \u6CE2\u5F62\u753B\u5E03 */
    .waveform-studio .ws-canvas {
      position: relative;
      padding: 8px 10px 0;
      border-bottom: 1px solid var(--ws-border);
      min-height: 220px;
    }
    .waveform-studio .ws-canvas svg {
      width: 100%;
      height: 264px;
      color: var(--ws-faint);
    }
    .waveform-studio .ws-empty {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      color: var(--ws-muted);
      text-align: center;
      padding: 20px;
    }
    .waveform-studio .ws-empty svg { width: 26px; height: 26px; color: var(--ws-faint); }
    .waveform-studio .ws-empty b { color: var(--ws-ink-soft); font-size: 13px; }
    .waveform-studio .ws-empty span { font-size: 11.5px; }

    /* \u4E8B\u4EF6\u5217\u8868 */
    .waveform-studio .ws-list-head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-bottom: 1px solid var(--ws-border);
      background: var(--ws-surface-2);
    }
    .waveform-studio .ws-list-head h2 { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .05em; color: var(--ws-muted); }
    .waveform-studio .ws-list-head span { margin-left: auto; color: var(--ws-faint); font-size: 11px; font-variant-numeric: tabular-nums; }
    .waveform-studio .ws-list { flex: 1; min-height: 80px; overflow: auto; }
    .waveform-studio .ws-list-empty { margin: 0; padding: 18px 14px; color: var(--ws-faint); font-size: 11.5px; }
    .waveform-studio .ws-event {
      display: grid;
      grid-template-columns: auto 1fr auto;
      align-items: center;
      gap: 12px;
      width: 100%;
      padding: 9px 14px;
      border: 0;
      border-bottom: 1px solid var(--ws-border);
      background: transparent;
      text-align: left;
      color: var(--ws-ink-soft);
    }
    .waveform-studio .ws-event:hover { background: var(--ws-surface-2); }
    .waveform-studio .ws-event[aria-selected='true'] {
      background: var(--ws-accent-wash);
      box-shadow: inset 3px 0 0 var(--ws-accent);
    }
    .waveform-studio .ws-event-time { font-family: Consolas, monospace; font-size: 11px; color: var(--ws-muted); white-space: nowrap; }
    .waveform-studio .ws-event-type { font-size: 12.5px; color: var(--ws-ink); font-weight: 500; }
    .waveform-studio .ws-event-dur { font-family: Consolas, monospace; font-size: 11px; color: var(--ws-muted); white-space: nowrap; }

    .waveform-studio .ws-warn {
      margin: 0;
      padding: 10px 14px 12px 30px;
      border-top: 1px solid var(--ws-border);
      background: var(--ws-surface-2);
      color: var(--ws-faint);
      font-size: 10.5px;
      line-height: 1.7;
    }

    /* \u8BC1\u636E\u9762\u677F */
    .waveform-studio .ws-panel {
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow-y: auto;
      border: 1px solid var(--ws-border);
      border-radius: 12px;
      background: var(--ws-surface);
    }
    .waveform-studio .ws-panel-empty {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 28px 20px;
      text-align: center;
      color: var(--ws-faint);
    }
    .waveform-studio .ws-panel-empty b { color: var(--ws-ink-soft); font-size: 12.5px; }
    .waveform-studio .ws-panel-empty span { max-width: 230px; font-size: 11px; line-height: 1.6; }
    .waveform-studio .ws-panel-head { padding: 13px 14px 11px; border-bottom: 1px solid var(--ws-border); }
    .waveform-studio .ws-panel-head h2 { margin: 0; font-size: 14px; font-weight: 650; }
    .waveform-studio .ws-panel-head p { margin: 3px 0 0; color: var(--ws-faint); font-size: 10.5px; font-family: Consolas, monospace; }
    .waveform-studio .ws-kv { margin: 0; padding: 12px 14px; display: grid; gap: 6px; }
    .waveform-studio .ws-kv > div { display: flex; gap: 10px; font-size: 11.5px; }
    .waveform-studio .ws-kv dt { flex: none; width: 84px; color: var(--ws-muted); }
    .waveform-studio .ws-kv dd { margin: 0; min-width: 0; color: var(--ws-ink-soft); font-variant-numeric: tabular-nums; word-break: break-word; }
    .waveform-studio .ws-group { padding: 11px 14px; border-top: 1px solid var(--ws-border); }
    .waveform-studio .ws-group h3 {
      margin: 0 0 8px;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: .09em;
      color: var(--ws-faint);
    }
    .waveform-studio .ws-group .ws-kv { padding: 0; }
    .waveform-studio .ws-note { margin: 0; color: var(--ws-ink-soft); font-size: 11px; line-height: 1.65; }
    .waveform-studio .ws-muted { margin: 0; color: var(--ws-faint); font-size: 11px; }
    .waveform-studio .ws-foot {
      margin: auto 0 0;
      padding: 10px 14px;
      border-top: 1px solid var(--ws-border);
      background: var(--ws-surface-2);
      color: var(--ws-faint);
      font-size: 10px;
      line-height: 1.6;
    }

    /* \u54CD\u5E94\u5F0F\uFF1A\u7A84\u5C4F\u8BC1\u636E\u9762\u677F\u6536\u5230\u4E0B\u65B9 */
    @media (max-width: 1080px) {
      .waveform-studio .ws-body { grid-template-columns: minmax(0, 1fr); }
      .waveform-studio .ws-panel { max-height: 46vh; }
    }

    /* Detector \u8FD0\u884C\u72B6\u6001 / \u65E5\u5FD7 / \u62A5\u544A */
    .waveform-studio .ws-mode {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--ws-muted);
      font-size: 11.5px;
    }
    .waveform-studio .ws-mode select {
      height: 30px;
      padding: 0 6px;
      border: 1px solid var(--ws-border);
      border-radius: 7px;
      background: var(--ws-surface);
      color: var(--ws-ink-soft);
      font-size: 11.5px;
    }
    .waveform-studio .ws-run {
      margin-left: auto;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--ws-surface-3);
      color: var(--ws-muted);
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
    }
    .waveform-studio .ws-run-done { background: var(--ws-accent-soft); color: var(--ws-accent-deep); }
    .waveform-studio .ws-run-failed { background: var(--ws-red-bg); color: var(--ws-red); }

    .waveform-studio .ws-log {
      border-top: 1px solid var(--ws-border);
      background: var(--ws-surface-2);
    }
    .waveform-studio .ws-log summary {
      padding: 8px 14px;
      cursor: pointer;
      color: var(--ws-muted);
      font-size: 11px;
    }
    .waveform-studio .ws-log pre {
      margin: 0;
      max-height: 160px;
      overflow: auto;
      padding: 0 14px 12px;
      color: var(--ws-faint);
      font: 10.5px/1.6 Consolas, monospace;
      white-space: pre-wrap;
    }

    .waveform-studio .ws-report {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 14px;
      border-top: 1px solid var(--ws-border);
      flex-wrap: wrap;
    }
    .waveform-studio .ws-report-hint { color: var(--ws-faint); font-size: 10.5px; }
    .waveform-studio .ws-iframe-box { border-top: 1px solid var(--ws-border); }
    .waveform-studio .ws-iframe-box iframe {
      width: 100%;
      height: 520px;
      border: 0;
      background: #fff;
    }
    .waveform-studio .ws-iframe-box .ws-report-hint { display: block; padding: 8px 14px; }
    .waveform-studio .ws-flag {
      margin: 0;
      padding: 9px 14px;
      border-top: 1px solid var(--ws-border);
      background: var(--ws-amber-bg);
      color: var(--ws-amber);
      font-size: 10.5px;
      line-height: 1.6;
    }
    `;

    // src/entry.tsx
    var PANEL_ID = "plugin-tool-waveform-studio";
    var LOCALE = "somnus-tool-waveform-studio";
    var STYLE_MARK = "somnus-tool-waveform-studio";
    function injectStyles() {
      if (typeof document === "undefined" || document.head === null) return () => {
      };
      const selector = `style[data-${STYLE_MARK}="styles"]`;
      if (document.head.querySelector(selector) !== null) return () => {
      };
      const style = document.createElement("style");
      style.setAttribute("data-somnus-waveform-studio", "styles");
      style.textContent = studio_default;
      document.head.appendChild(style);
      return () => {
        style.remove();
      };
    }
    var inject = ["slots"];
    function apply(ctx) {
      ctx.effect(() => injectStyles(), "somnus-tool-waveform-studio: styles");
      ctx.slots.inject("main", () => ctx.slots.register({
        name: "main",
        key: PANEL_ID,
        locale: LOCALE
      }, () => /* @__PURE__ */ React.createElement(WaveformStudio, null)));
      ctx.inject(["somnusTools"], (scope) => {
        const registry = scope.get("somnusTools");
        if (!registry) return;
        ctx.effect(() => registry.register({
          id: "waveform-studio",
          title: "\u6CE2\u5F62\u67E5\u770B\u5668\uFF08\u65B0\u7248\uFF09",
          hint: "\u624B\u52A8\u5BFC\u5165 CSV\uFF0C\u9010\u4E8B\u4EF6\u67E5\u770B\u8BC1\u636E",
          prereq: "files",
          icon: "wave",
          panelKey: PANEL_ID,
          order: 4
        }), "somnus tool card: waveform-studio");
      });
    }

    return module.exports;
  },
});
