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
    var META_LABELS = {
      start: "\u8D77\u70B9",
      end: "\u7EC8\u70B9",
      duration: "\u65F6\u957F",
      score: "\u8BC4\u5206",
      ratio: "\u5E45\u5EA6\u6BD4\u4F8B",
      threshold: "\u9608\u503C",
      reference: "\u53C2\u8003",
      baseline: "\u57FA\u7EBF",
      min_duration: "\u6700\u77ED\u65F6\u957F",
      window_seconds: "\u7A97\u53E3",
      trials: "\u8BD5\u63A2\u6B21\u6570",
      method: "\u65B9\u6CD5",
      side: "\u4FA7",
      reason: "\u539F\u56E0",
      review_flags: "\u590D\u6838\u6807\u8BB0",
      user_confirmed_patient_flow: "\u7528\u6237\u786E\u8BA4\u60A3\u8005\u6D41\u91CF",
      clinical_scoring: "\u4E34\u5E8A\u8BA1\u5206",
      hypopnea_confirmation: "\u4F4E\u901A\u6C14\u786E\u8BA4"
    };
    function formatValue(value) {
      if (value === null || value === void 0) return "\u2014";
      if (typeof value === "number") {
        if (!Number.isFinite(value)) return "\u2014";
        return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e3) / 1e3);
      }
      if (typeof value === "boolean") return value ? "\u662F" : "\u5426";
      if (Array.isArray(value)) return value.length ? value.map(formatValue).join("\u3001") : "\u2014";
      if (typeof value === "object") {
        const text = JSON.stringify(value);
        return text.length > 140 ? `${text.slice(0, 137)}\u2026` : text;
      }
      return String(value);
    }
    function clock(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return "\u2014";
      const total = Math.floor(seconds);
      const m = Math.floor(total / 60);
      const s = total % 60;
      return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    var PLOT = { width: 1e3, height: 300, left: 10, right: 990, top: 12, bottom: 268 };
    function WaveformStudio() {
      const [meta, setMeta] = (0, import_react.useState)();
      const [wave, setWave] = (0, import_react.useState)();
      const [channel, setChannel] = (0, import_react.useState)();
      const [events, setEvents] = (0, import_react.useState)([]);
      const [selected, setSelected] = (0, import_react.useState)();
      const [busy, setBusy] = (0, import_react.useState)("");
      const [error, setError] = (0, import_react.useState)("");
      const [notice, setNotice] = (0, import_react.useState)("");
      const [dragging, setDragging] = (0, import_react.useState)(false);
      const [warnings, setWarnings] = (0, import_react.useState)([]);
      const inputRef = (0, import_react.useRef)(null);
      const loadWave = (0, import_react.useCallback)(async (info, target) => {
        const name = target ?? info.channels?.[0];
        if (!name) throw new Error("\u8BE5\u6587\u4EF6\u6CA1\u6709\u53EF\u7528\u901A\u9053");
        const query = new URLSearchParams({
          start: "0",
          end: String(info.duration ?? 0),
          channel: name,
          pixels: "1800"
        });
        const data = await call(`/api/wave?${query.toString()}`);
        setWave(data);
        setChannel(name);
      }, []);
      const importFile = (0, import_react.useCallback)(async (file) => {
        if (busy) return;
        setBusy("import");
        setError("");
        setNotice("");
        setEvents([]);
        setSelected("");
        setWave(void 0);
        setWarnings([]);
        try {
          const buffer = await file.arrayBuffer();
          const data = await call("/api/open", {
            method: "POST",
            headers: { "Content-Type": "text/csv", "X-Filename": encodeURIComponent(file.name) },
            body: buffer
          });
          setMeta(data);
          await loadWave(data);
          const gaps = Array.isArray(data.gaps) ? data.gaps.length : 0;
          setNotice(`\u5DF2\u8F7D\u5165 ${data.name ?? file.name}\uFF1A${clock(data.duration ?? 0)} \xB7 ${(data.channels ?? []).length} \u901A\u9053${gaps ? ` \xB7 ${gaps} \u5904\u91C7\u6837\u7F3A\u53E3` : ""}`);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u5BFC\u5165\u5931\u8D25");
          setMeta(void 0);
        } finally {
          setBusy("");
        }
      }, [busy, loadWave]);
      const scan = (0, import_react.useCallback)(async () => {
        if (!meta || busy) return;
        setBusy("scan");
        setError("");
        setNotice("");
        try {
          const result = await call("/api/detect", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            // profile 必传：后端在写入扫描记录时要读 result['settings']['profile']。
            body: JSON.stringify({
              file_id: meta.file_id,
              start: 0,
              end: meta.duration ?? 0,
              min_duration: 10,
              profile: "patient_flow_v4"
            })
          });
          const list = (result.events ?? []).slice().sort((a, b) => a.start - b.start);
          setEvents(list);
          setWarnings(result.warnings ?? []);
          setSelected(list[0]?.id);
          setNotice(list.length ? `\u7B5B\u67E5\u5B8C\u6210\uFF1A${list.length} \u4E2A\u5019\u9009\uFF08\u4EC5\u5DE5\u7A0B\u6CE2\u5F62\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\uFF09` : "\u7B5B\u67E5\u5B8C\u6210\uFF1A\u672C\u6B21\u8303\u56F4\u5185\u6CA1\u6709\u5019\u9009");
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u7B5B\u67E5\u5931\u8D25");
        } finally {
          setBusy("");
        }
      }, [busy, meta]);
      const points = (0, import_react.useMemo)(() => {
        if (!wave || !channel) return [];
        return wave.series[channel] ?? [];
      }, [wave, channel]);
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
        const x = (secondsValue) => PLOT.left + (secondsValue - wave.start) / span * (PLOT.right - PLOT.left);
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
        return { d, x, min, max, span };
      }, [wave, points]);
      const selectedEvent = events.find((item) => item.id === selected);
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
        /* @__PURE__ */ React.createElement("header", { className: "ws-head" }, /* @__PURE__ */ React.createElement("div", { className: "ws-title" }, /* @__PURE__ */ React.createElement("h1", null, "\u6CE2\u5F62\u67E5\u770B\u5668"), /* @__PURE__ */ React.createElement("p", null, "\u624B\u52A8\u5BFC\u5165 CSV \xB7 \u4E8B\u4EF6\u5217\u8868\u4E0E\u9010\u4E8B\u4EF6\u8BC1\u636E \xB7 \u4EC5\u5DE5\u7A0B\u6CE2\u5F62\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E")), /* @__PURE__ */ React.createElement("div", { className: "ws-actions" }, /* @__PURE__ */ React.createElement(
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
        ), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn", disabled: busy !== "", onClick: () => inputRef.current?.click() }, busy === "import" ? "\u6B63\u5728\u5BFC\u5165\u2026" : "\u5BFC\u5165 CSV"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn primary", disabled: !meta || busy !== "", onClick: () => void scan() }, busy === "scan" ? "\u7B5B\u67E5\u4E2D\u2026" : "\u5F00\u59CB\u7B5B\u67E5"))),
        error && /* @__PURE__ */ React.createElement("p", { className: "ws-error", role: "alert" }, error),
        !error && notice && /* @__PURE__ */ React.createElement("p", { className: "ws-notice", role: "status" }, notice),
        /* @__PURE__ */ React.createElement("div", { className: "ws-body" }, /* @__PURE__ */ React.createElement("section", { className: "ws-main" }, /* @__PURE__ */ React.createElement("div", { className: "ws-meta" }, meta ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, meta.name ?? "\u672A\u547D\u540D")), /* @__PURE__ */ React.createElement("span", null, "\u65F6\u957F ", clock(meta.duration ?? 0)), /* @__PURE__ */ React.createElement("span", null, "\u901A\u9053 ", (meta.channels ?? []).length), (meta.channels ?? []).length > 1 && /* @__PURE__ */ React.createElement("label", null, "\u663E\u793A", /* @__PURE__ */ React.createElement("select", { value: channel ?? "", onChange: (event) => {
          const next = event.target.value;
          setChannel(next);
          if (meta) void loadWave(meta, next).catch((failure) => setError(failure instanceof Error ? failure.message : "\u8BFB\u53D6\u5931\u8D25"));
        } }, (meta.channels ?? []).map((name) => /* @__PURE__ */ React.createElement("option", { key: name, value: name }, name))))) : /* @__PURE__ */ React.createElement("span", null, "\u5C1A\u672A\u5BFC\u5165\u6587\u4EF6")), /* @__PURE__ */ React.createElement("div", { className: "ws-canvas" }, !meta && /* @__PURE__ */ React.createElement("div", { className: "ws-empty" }, /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 24 24", width: "26", height: "26", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" })), /* @__PURE__ */ React.createElement("b", null, "\u628A CSV \u62D6\u5230\u8FD9\u91CC\uFF0C\u6216\u70B9\u300C\u5BFC\u5165 CSV\u300D"), /* @__PURE__ */ React.createElement("span", null, "\u5BFC\u5165\u540E\u81EA\u52A8\u8BFB\u53D6\u6CE2\u5F62\uFF1B\u70B9\u300C\u5F00\u59CB\u7B5B\u67E5\u300D\u751F\u6210\u5019\u9009\u4E8B\u4EF6")), meta && !geometry && /* @__PURE__ */ React.createElement("div", { className: "ws-empty" }, /* @__PURE__ */ React.createElement("b", null, "\u6B63\u5728\u8BFB\u53D6\u6CE2\u5F62\u2026")), geometry && /* @__PURE__ */ React.createElement("svg", { viewBox: `0 0 ${PLOT.width} ${PLOT.height}`, preserveAspectRatio: "none", "aria-label": "\u6CE2\u5F62" }, /* @__PURE__ */ React.createElement("g", { stroke: "currentColor", strokeWidth: "1", opacity: ".07" }, [0, 1, 2, 3, 4].map((index) => {
          const y = PLOT.top + (PLOT.bottom - PLOT.top) / 4 * index;
          return /* @__PURE__ */ React.createElement("line", { key: index, x1: PLOT.left, x2: PLOT.right, y1: y, y2: y });
        })), events.map((item) => {
          const active = item.id === selected;
          return /* @__PURE__ */ React.createElement(
            "rect",
            {
              key: item.id,
              x: geometry.x(item.start),
              y: PLOT.top,
              width: Math.max(2, geometry.x(item.end) - geometry.x(item.start)),
              height: PLOT.bottom - PLOT.top,
              fill: "currentColor",
              fillOpacity: active ? 0.12 : 0.05,
              stroke: "currentColor",
              strokeWidth: active ? 1.6 : 1,
              strokeDasharray: "5 4",
              strokeOpacity: active ? 0.9 : 0.45,
              onClick: () => setSelected(item.id),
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
          const at = from + (to - from) * part;
          return /* @__PURE__ */ React.createElement(
            "text",
            {
              key: part,
              x: PLOT.left + (PLOT.right - PLOT.left) * part,
              y: PLOT.height - 6,
              textAnchor: part === 0 ? "start" : part === 1 ? "end" : "middle"
            },
            clock(at)
          );
        })))), /* @__PURE__ */ React.createElement("div", { className: "ws-list-head" }, /* @__PURE__ */ React.createElement("h2", null, "\u5019\u9009\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", null, events.length, " \u9879")), /* @__PURE__ */ React.createElement("div", { className: "ws-list" }, !events.length && /* @__PURE__ */ React.createElement("p", { className: "ws-list-empty" }, meta ? "\u5C1A\u672A\u7B5B\u67E5\u3002\u70B9\u53F3\u4E0A\u89D2\u300C\u5F00\u59CB\u7B5B\u67E5\u300D\u3002" : "\u5BFC\u5165\u6587\u4EF6\u540E\u53EF\u5F00\u59CB\u7B5B\u67E5\u3002"), events.map((item) => /* @__PURE__ */ React.createElement(
          "button",
          {
            key: item.id,
            type: "button",
            className: "ws-event",
            "aria-selected": item.id === selected,
            onClick: () => setSelected(item.id)
          },
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-time" }, clock(item.start), "\u2013", clock(item.end)),
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-type" }, item.type ?? "\u5019\u9009"),
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-dur" }, (item.end - item.start).toFixed(1), " s")
        ))), warnings.length > 0 && /* @__PURE__ */ React.createElement("ul", { className: "ws-warn" }, warnings.map((text) => /* @__PURE__ */ React.createElement("li", { key: text }, text)))), /* @__PURE__ */ React.createElement("aside", { className: "ws-panel", "aria-label": "\u4E8B\u4EF6\u8BC1\u636E" }, !selectedEvent && /* @__PURE__ */ React.createElement("div", { className: "ws-panel-empty" }, /* @__PURE__ */ React.createElement("b", null, "\u672A\u9009\u62E9\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", null, "\u5728\u5DE6\u4FA7\u70B9\u9009\u4E00\u4E2A\u5019\u9009\uFF0C\u67E5\u770B\u5B83\u7684\u65F6\u95F4\u3001\u7B97\u6CD5\u8BBE\u7F6E\u4E0E\u539F\u59CB\u8BC1\u636E\u3002")), selectedEvent && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "ws-panel-head" }, /* @__PURE__ */ React.createElement("h2", null, selectedEvent.type ?? "\u5019\u9009\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("p", null, selectedEvent.id)), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u8D77\u70B9"), /* @__PURE__ */ React.createElement("dd", null, selectedEvent.start.toFixed(2), " s \xB7 ", clock(selectedEvent.start))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7EC8\u70B9"), /* @__PURE__ */ React.createElement("dd", null, selectedEvent.end.toFixed(2), " s \xB7 ", clock(selectedEvent.end))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F"), /* @__PURE__ */ React.createElement("dd", null, (selectedEvent.end - selectedEvent.start).toFixed(1), " s")), selectedEvent.status && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u72B6\u6001"), /* @__PURE__ */ React.createElement("dd", null, selectedEvent.status))), /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u68C0\u6D4B\u8BBE\u7F6E"), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, selectedEvent.detection_version && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7B97\u6CD5\u7248\u672C"), /* @__PURE__ */ React.createElement("dd", null, selectedEvent.detection_version)), selectedEvent.detection_profile && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u914D\u7F6E"), /* @__PURE__ */ React.createElement("dd", null, selectedEvent.detection_profile)), typeof selectedEvent.detection_window_seconds === "number" && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7A97\u53E3"), /* @__PURE__ */ React.createElement("dd", null, selectedEvent.detection_window_seconds, " s")), typeof selectedEvent.detection_min_duration === "number" && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u6700\u77ED\u65F6\u957F"), /* @__PURE__ */ React.createElement("dd", null, selectedEvent.detection_min_duration, " s")))), /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u539F\u59CB\u8BC1\u636E"), selectedEvent.evidence && Object.keys(selectedEvent.evidence).length > 0 ? /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, Object.entries(selectedEvent.evidence).map(([key, value]) => /* @__PURE__ */ React.createElement("div", { key }, /* @__PURE__ */ React.createElement("dt", null, META_LABELS[key] ?? key), /* @__PURE__ */ React.createElement("dd", null, formatValue(value))))) : /* @__PURE__ */ React.createElement("p", { className: "ws-muted" }, "\u8BE5\u4E8B\u4EF6\u6CA1\u6709\u9644\u5E26\u8BC1\u636E\u5B57\u6BB5\u3002")), selectedEvent.note && /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u5907\u6CE8"), /* @__PURE__ */ React.createElement("p", { className: "ws-note" }, selectedEvent.note))), /* @__PURE__ */ React.createElement("p", { className: "ws-foot" }, "\u5DE5\u7A0B\u6CE2\u5F62\u8BC1\u636E\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E\uFF1B\u5019\u9009\u4E8B\u4EF6\u4E0D\u7B49\u4E8E\u4E34\u5E8A\u4E8B\u4EF6\u3002")))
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
