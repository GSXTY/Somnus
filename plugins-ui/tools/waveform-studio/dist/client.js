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
    var CLASS_LABEL = {
      complete: "\u5B8C\u6574 >10s",
      short: "\u226410s \u8F85\u52A9",
      truncated: "\u8FB9\u754C\u622A\u65AD"
    };
    function api() {
      return window.somnusApi;
    }
    async function call(path, init) {
      const bridge = api();
      if (!bridge) throw new Error("Somnus \u63A5\u53E3\u6865\u672A\u5C31\u7EEA");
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
    function parseCsv(text) {
      const rows = [];
      let row = [];
      let field = "";
      let quoted = false;
      const source = text.replace(/^\uFEFF/, "");
      for (let i = 0; i < source.length; i += 1) {
        const ch = source[i];
        if (quoted) {
          if (ch === '"') {
            if (source[i + 1] === '"') {
              field += '"';
              i += 1;
            } else quoted = false;
          } else field += ch;
          continue;
        }
        if (ch === '"') {
          quoted = true;
          continue;
        }
        if (ch === ",") {
          row.push(field);
          field = "";
          continue;
        }
        if (ch === "\n") {
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
          continue;
        }
        if (ch === "\r") continue;
        field += ch;
      }
      if (field !== "" || row.length) {
        row.push(field);
        rows.push(row);
      }
      if (!rows.length) return [];
      const header = rows[0].map((name) => name.trim());
      return rows.slice(1).filter((values) => values.some((value) => value !== "")).map((values) => Object.fromEntries(header.map((name, index) => [name, values[index] ?? ""])));
    }
    function toMark(row) {
      const start = Number(row.start_s);
      const end = Number(row.end_s);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return void 0;
      const duration = Number(row.duration_s);
      return {
        type: row.type || "event",
        start,
        end,
        duration: Number.isFinite(duration) ? duration : end - start,
        durationClass: row.duration_class || "",
        cause: row.cause || "",
        flags: (row.quality_flags || row.review_flags || "").split(/[;,]/).map((v) => v.trim()).filter(Boolean),
        raw: row
      };
    }
    function clock(seconds) {
      if (!Number.isFinite(seconds)) return "\u2014";
      const total = Math.max(0, Math.floor(seconds));
      return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }
    var PLOT = { width: 1e3, height: 320, left: 12, right: 988, top: 14, bottom: 286 };
    var MIN_SPAN = 3;
    function WaveformStudio() {
      const [meta, setMeta] = (0, import_react.useState)();
      const [channel, setChannel] = (0, import_react.useState)();
      const [series, setSeries] = (0, import_react.useState)();
      const [viewport, setViewport] = (0, import_react.useState)({ from: 0, to: 60 });
      const [marks, setMarks] = (0, import_react.useState)([]);
      const [markSource, setMarkSource] = (0, import_react.useState)("");
      const [selected, setSelected] = (0, import_react.useState)(-1);
      const [busy, setBusy] = (0, import_react.useState)("");
      const [error, setError] = (0, import_react.useState)("");
      const [notice, setNotice] = (0, import_react.useState)("");
      const [dragging, setDragging] = (0, import_react.useState)(false);
      const [hover, setHover] = (0, import_react.useState)();
      const [runInfo, setRunInfo] = (0, import_react.useState)();
      const [mode, setMode] = (0, import_react.useState)("light");
      const csvRef = (0, import_react.useRef)(null);
      const markRef = (0, import_react.useRef)(null);
      const plotRef = (0, import_react.useRef)(null);
      const dragRef = (0, import_react.useRef)();
      const requestRef = (0, import_react.useRef)(0);
      const bytesRef = (0, import_react.useRef)();
      const duration = meta?.duration ?? 0;
      const loadWave = (0, import_react.useCallback)(async (target, name, from, to) => {
        const ticket = ++requestRef.current;
        setBusy("wave");
        try {
          const query = new URLSearchParams({
            start: String(Math.max(0, from)),
            end: String(Math.min(target.duration ?? to, to)),
            channel: name,
            pixels: "2400"
          });
          const data = await call(`/api/wave?${query.toString()}`);
          if (ticket !== requestRef.current) return;
          setSeries(data);
        } finally {
          if (ticket === requestRef.current) setBusy("");
        }
      }, []);
      (0, import_react.useEffect)(() => {
        if (!meta || !channel) return;
        const timer = window.setTimeout(() => {
          void loadWave(meta, channel, viewport.from, viewport.to).catch((failure) => {
            setError(failure instanceof Error ? failure.message : "\u8BFB\u53D6\u6CE2\u5F62\u5931\u8D25");
          });
        }, 120);
        return () => window.clearTimeout(timer);
      }, [meta, channel, viewport, loadWave]);
      const importCsv = (0, import_react.useCallback)(async (file) => {
        if (busy === "scan") return;
        setBusy("import");
        setError("");
        setNotice("");
        setMarks([]);
        setMarkSource("");
        setSelected(-1);
        try {
          const bytes = await file.arrayBuffer();
          bytesRef.current = bytes;
          const data = await call("/api/open", {
            method: "POST",
            headers: { "Content-Type": "text/csv", "X-Filename": encodeURIComponent(file.name) },
            body: bytes
          });
          const first = data.channels?.[0];
          setMeta(data);
          setChannel(first);
          const span = data.duration ?? 60;
          setViewport({ from: 0, to: span });
          if (first) await loadWave(data, first, 0, span);
          setNotice(`${data.name ?? file.name} \xB7 ${clock(data.duration ?? 0)} \xB7 ${(data.channels ?? []).length} \u901A\u9053`);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u5BFC\u5165\u5931\u8D25");
          setMeta(void 0);
          setSeries(void 0);
        } finally {
          setBusy("");
        }
      }, [busy, loadWave]);
      const importMarks = (0, import_react.useCallback)(async (file) => {
        try {
          const rows = parseCsv(await file.text());
          const parsed = rows.map(toMark).filter((item) => item !== void 0);
          setMarks(parsed);
          setMarkSource(file.name);
          setSelected(parsed.length ? 0 : -1);
          setError("");
          setNotice(parsed.length ? `\u5DF2\u53E0\u52A0 ${parsed.length} \u4E2A\u4E8B\u4EF6\uFF08${file.name}\uFF09` : "\u8BE5\u6587\u4EF6\u91CC\u6CA1\u6709\u53EF\u8BC6\u522B\u7684\u4E8B\u4EF6\u884C");
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u8BFB\u53D6\u4E8B\u4EF6\u6587\u4EF6\u5931\u8D25");
        }
      }, []);
      const runDetector = (0, import_react.useCallback)(async () => {
        if (!meta || busy) return;
        setBusy("scan");
        setError("");
        setNotice("");
        setRunInfo({ status: "running", elapsed: 0, log: [] });
        try {
          const response = await call("/api/expert/runs", {
            method: "POST",
            headers: {
              "Content-Type": "text/csv",
              "X-Filename": encodeURIComponent(meta.name || "recording.csv"),
              "X-Mode": mode
            },
            body: bytesRef.current
          });
          const poll = async () => {
            const status = await call(`/api/expert/runs/${response.id}`);
            setRunInfo({ status: status.status, elapsed: status.elapsed ?? 0, log: status.log ?? [] });
            if (status.status === "running") {
              window.setTimeout(() => {
                void poll();
              }, 1200);
              return;
            }
            if (status.status === "failed") {
              setError(status.error || "Detector \u672A\u80FD\u5B8C\u6210");
              setBusy("");
              return;
            }
            const packet = await call(`/api/expert/runs/${response.id}/events`);
            const parsed = (packet.events ?? []).map(toMark).filter((item) => item !== void 0);
            setMarks(parsed);
            setMarkSource(`Detector \xB7 ${mode}`);
            setSelected(parsed.length ? 0 : -1);
            setNotice(`Detector \u5B8C\u6210\uFF1A${parsed.length} \u6BB5\u4FDD\u7559\u4E8B\u4EF6`);
            setBusy("");
          };
          void poll();
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u542F\u52A8 Detector \u5931\u8D25");
          setRunInfo(void 0);
          setBusy("");
        }
      }, [busy, meta, mode]);
      const points = (0, import_react.useMemo)(() => series && channel ? series.series[channel] ?? [] : [], [series, channel]);
      const geometry = (0, import_react.useMemo)(() => {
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
        const span = viewport.to - viewport.from || 1;
        const x = (value) => PLOT.left + (value - viewport.from) / span * (PLOT.right - PLOT.left);
        const y = (value) => PLOT.bottom - (value - min) / (max - min) * (PLOT.bottom - PLOT.top);
        let d = "";
        let pen = false;
        for (const [at, value] of points) {
          if (typeof value !== "number" || !Number.isFinite(value)) {
            pen = false;
            continue;
          }
          if (at < viewport.from - span || at > viewport.to + span) continue;
          d += `${pen ? " L" : " M"}${x(at).toFixed(1)},${y(value).toFixed(1)}`;
          pen = true;
        }
        return { d, x, y, min, max };
      }, [points, viewport]);
      const zoom = (0, import_react.useCallback)((factor, anchor) => {
        const span = viewport.to - viewport.from;
        const target = Math.min(Math.max(span * factor, MIN_SPAN), Math.max(duration, MIN_SPAN));
        const pivot = anchor ?? (viewport.from + viewport.to) / 2;
        const ratio = (pivot - viewport.from) / (span || 1);
        let from = pivot - target * ratio;
        let to = from + target;
        if (from < 0) {
          to -= from;
          from = 0;
        }
        if (to > duration) {
          from -= to - duration;
          to = duration;
        }
        setViewport({ from: Math.max(0, from), to: Math.min(duration, Math.max(to, MIN_SPAN)) });
      }, [duration, viewport]);
      const pan = (0, import_react.useCallback)((deltaSeconds) => {
        const span = viewport.to - viewport.from;
        let from = viewport.from + deltaSeconds;
        let to = from + span;
        if (from < 0) {
          to -= from;
          from = 0;
        }
        if (to > duration) {
          from -= to - duration;
          to = duration;
        }
        setViewport({ from: Math.max(0, from), to: Math.max(MIN_SPAN, to) });
      }, [duration, viewport]);
      const focusMark = (0, import_react.useCallback)((index) => {
        setSelected(index);
        const mark = marks[index];
        if (!mark) return;
        const margin = Math.max(6, (mark.end - mark.start) * 0.8);
        setViewport({ from: Math.max(0, mark.start - margin), to: Math.min(duration, mark.end + margin) });
      }, [duration, marks]);
      const onWheel = (0, import_react.useCallback)((event) => {
        if (!plotRef.current) return;
        const rect = plotRef.current.getBoundingClientRect();
        const ratio = (event.clientX - rect.left) / rect.width;
        const anchor = viewport.from + (viewport.to - viewport.from) * ratio;
        zoom(event.deltaY > 0 ? 1.25 : 0.8, anchor);
      }, [viewport, zoom]);
      const onPointerMove = (0, import_react.useCallback)((event) => {
        const rect = plotRef.current?.getBoundingClientRect();
        if (!rect) return;
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        const time = viewport.from + (viewport.to - viewport.from) * ratio;
        if (dragRef.current) {
          const secondsPerPixel = (dragRef.current.to - dragRef.current.from) / rect.width;
          const moved = (dragRef.current.x - event.clientX) * secondsPerPixel;
          setViewport({ from: dragRef.current.from + moved, to: dragRef.current.to + moved });
          return;
        }
        let nearest = null;
        let best = Infinity;
        for (const [at, value] of points) {
          if (typeof value !== "number") continue;
          const distance = Math.abs(at - time);
          if (distance < best) {
            best = distance;
            nearest = value;
          }
        }
        setHover({ x: ratio * rect.width, time, value: best < 2 ? nearest : null });
      }, [points, viewport]);
      const legend = (0, import_react.useMemo)(() => {
        const counts = /* @__PURE__ */ new Map();
        for (const mark of marks) {
          const key = mark.durationClass || "unknown";
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return counts;
      }, [marks]);
      const current = selected >= 0 ? marks[selected] : void 0;
      return /* @__PURE__ */ React.createElement(
        "div",
        {
          className: "waveform-studio",
          onDragOver: (event) => {
            event.preventDefault();
            setDragging(true);
          },
          onDragLeave: () => setDragging(false),
          "data-dragging": dragging ? "true" : void 0,
          onDrop: (event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer?.files?.[0];
            if (!file) return;
            if (file.name.toLowerCase().endsWith(".csv") && /event|review|检测|事件/.test(file.name)) void importMarks(file);
            else void importCsv(file);
          }
        },
        /* @__PURE__ */ React.createElement("header", { className: "ws-head" }, /* @__PURE__ */ React.createElement("div", { className: "ws-title" }, /* @__PURE__ */ React.createElement("h1", null, "CSV \u6570\u636E\u53EF\u89C6\u5316"), /* @__PURE__ */ React.createElement("p", null, "\u5BFC\u5165 CSV \u770B\u6CE2\u5F62 \xB7 \u53E0\u52A0 Detector \u4E8B\u4EF6\u4E0E\u6807\u8BB0 \xB7 \u5DE5\u7A0B\u6CE2\u5F62\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E")), /* @__PURE__ */ React.createElement("div", { className: "ws-actions" }, /* @__PURE__ */ React.createElement(
          "input",
          {
            ref: csvRef,
            type: "file",
            accept: ".csv",
            hidden: true,
            onChange: (event) => {
              const file = event.target.files?.[0];
              if (file) void importCsv(file);
              event.target.value = "";
            }
          }
        ), /* @__PURE__ */ React.createElement(
          "input",
          {
            ref: markRef,
            type: "file",
            accept: ".csv",
            hidden: true,
            onChange: (event) => {
              const file = event.target.files?.[0];
              if (file) void importMarks(file);
              event.target.value = "";
            }
          }
        ), /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "ws-btn",
            disabled: busy === "import",
            onClick: () => csvRef.current?.click()
          },
          busy === "import" ? "\u5BFC\u5165\u4E2D\u2026" : "\u5BFC\u5165 CSV"
        ), /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "ws-btn",
            onClick: () => markRef.current?.click(),
            title: "\u53E0\u52A0\u5DF2\u6709\u68C0\u6D4B\u7ED3\u679C\uFF08reviewed_events.csv\uFF09"
          },
          "\u53E0\u52A0\u4E8B\u4EF6\u8868"
        ), /* @__PURE__ */ React.createElement("label", { className: "ws-mode" }, "\u68C0\u6D4B", /* @__PURE__ */ React.createElement("select", { value: mode, onChange: (event) => setMode(event.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "light" }, "\u8F7B\u91CF"), /* @__PURE__ */ React.createElement("option", { value: "fast" }, "\u5FEB\u901F"), /* @__PURE__ */ React.createElement("option", { value: "deep" }, "\u6DF1\u5EA6"))), /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "ws-btn primary",
            disabled: !meta || busy !== "",
            onClick: () => void runDetector()
          },
          busy === "scan" ? "Detector \u8FD0\u884C\u4E2D\u2026" : "\u8FD0\u884C\u68C0\u6D4B"
        ))),
        error && /* @__PURE__ */ React.createElement("p", { className: "ws-error", role: "alert" }, error),
        !error && notice && /* @__PURE__ */ React.createElement("p", { className: "ws-notice", role: "status" }, notice),
        /* @__PURE__ */ React.createElement("div", { className: "ws-body" }, /* @__PURE__ */ React.createElement("section", { className: "ws-main" }, /* @__PURE__ */ React.createElement("div", { className: "ws-toolbar" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", disabled: !meta, onClick: () => setViewport({ from: 0, to: duration || 60 }) }, "\u5168\u89C8"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", disabled: !meta, onClick: () => zoom(0.5) }, "\u653E\u5927"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", disabled: !meta, onClick: () => zoom(2) }, "\u7F29\u5C0F"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", disabled: !meta, onClick: () => pan(-(viewport.to - viewport.from) * 0.3) }, "\u2190"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", disabled: !meta, onClick: () => pan((viewport.to - viewport.from) * 0.3) }, "\u2192"), /* @__PURE__ */ React.createElement("span", { className: "ws-span" }, clock(viewport.from), " \u2013 ", clock(viewport.to), "\uFF08", Math.round(viewport.to - viewport.from), " s\uFF09"), meta && (meta.channels ?? []).length > 1 && /* @__PURE__ */ React.createElement("label", { className: "ws-mode" }, "\u901A\u9053", /* @__PURE__ */ React.createElement("select", { value: channel ?? "", onChange: (event) => {
          setChannel(event.target.value);
          if (meta) void loadWave(meta, event.target.value, viewport.from, viewport.to);
        } }, (meta.channels ?? []).map((name) => /* @__PURE__ */ React.createElement("option", { key: name, value: name }, name)))), markSource && /* @__PURE__ */ React.createElement("span", { className: "ws-badge" }, "\u4E8B\u4EF6\u6E90\uFF1A", markSource, "\uFF08", marks.length, "\uFF09"), busy === "wave" && /* @__PURE__ */ React.createElement("span", { className: "ws-badge" }, "\u8BFB\u53D6\u4E2D\u2026")), /* @__PURE__ */ React.createElement("div", { className: "ws-canvas" }, !meta && /* @__PURE__ */ React.createElement("div", { className: "ws-empty" }, /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 24 24", width: "26", height: "26", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" })), /* @__PURE__ */ React.createElement("b", null, "\u628A CSV \u62D6\u8FDB\u6765\uFF0C\u6216\u70B9\u300C\u5BFC\u5165 CSV\u300D"), /* @__PURE__ */ React.createElement("span", null, "\u6EDA\u8F6E\u7F29\u653E\u3001\u62D6\u52A8\u5E73\u79FB\uFF1B\u518D\u70B9\u300C\u53E0\u52A0\u4E8B\u4EF6\u8868\u300D\u6216\u300C\u8FD0\u884C\u68C0\u6D4B\u300D\u628A\u6807\u8BB0\u53E0\u4E0A\u6765")), meta && !geometry && /* @__PURE__ */ React.createElement("div", { className: "ws-empty" }, /* @__PURE__ */ React.createElement("b", null, "\u6B63\u5728\u8BFB\u53D6\u6CE2\u5F62\u2026")), geometry && meta && /* @__PURE__ */ React.createElement(
          "svg",
          {
            ref: plotRef,
            viewBox: `0 0 ${PLOT.width} ${PLOT.height}`,
            preserveAspectRatio: "none",
            onWheel,
            onPointerDown: (event) => {
              dragRef.current = { x: event.clientX, from: viewport.from, to: viewport.to };
              event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerUp: (event) => {
              dragRef.current = void 0;
              event.currentTarget.releasePointerCapture(event.pointerId);
            },
            onPointerMove,
            onPointerLeave: () => {
              dragRef.current = void 0;
              setHover(void 0);
            }
          },
          /* @__PURE__ */ React.createElement("g", { stroke: "currentColor", strokeWidth: "1", opacity: ".07" }, [0, 1, 2, 3, 4].map((index) => {
            const y = PLOT.top + (PLOT.bottom - PLOT.top) / 4 * index;
            return /* @__PURE__ */ React.createElement("line", { key: index, x1: PLOT.left, x2: PLOT.right, y1: y, y2: y });
          })),
          marks.map((mark, index) => {
            if (mark.end < viewport.from || mark.start > viewport.to) return null;
            const left = Math.max(PLOT.left, geometry.x(mark.start));
            const right = Math.min(PLOT.right, geometry.x(mark.end));
            const active = index === selected;
            const hatch = mark.durationClass === "truncated";
            const device = mark.cause === "device_associated";
            return /* @__PURE__ */ React.createElement("g", { key: index, onClick: () => focusMark(index), style: { cursor: "pointer" } }, /* @__PURE__ */ React.createElement(
              "rect",
              {
                x: left,
                y: PLOT.top,
                width: Math.max(2, right - left),
                height: PLOT.bottom - PLOT.top,
                fill: device ? "var(--ws-amber, #b7791f)" : "var(--ws-accent, #2f7d6b)",
                fillOpacity: active ? 0.18 : 0.08,
                stroke: device ? "var(--ws-amber, #b7791f)" : "var(--ws-accent, #2f7d6b)",
                strokeWidth: active ? 1.8 : 1,
                strokeDasharray: hatch ? "3 3" : mark.durationClass === "short" ? "6 4" : void 0
              }
            ));
          }),
          /* @__PURE__ */ React.createElement(
            "path",
            {
              d: geometry.d,
              fill: "none",
              stroke: "var(--ws-accent, #2f7d6b)",
              strokeWidth: "1.4",
              strokeLinejoin: "round",
              vectorEffect: "non-scaling-stroke"
            }
          ),
          hover && /* @__PURE__ */ React.createElement("g", null, /* @__PURE__ */ React.createElement(
            "line",
            {
              x1: PLOT.left + hover.x,
              x2: PLOT.left + hover.x,
              y1: PLOT.top,
              y2: PLOT.bottom,
              stroke: "currentColor",
              strokeWidth: "1",
              opacity: ".3"
            }
          ), /* @__PURE__ */ React.createElement(
            "text",
            {
              x: Math.min(PLOT.right - 120, PLOT.left + hover.x + 6),
              y: PLOT.top + 12,
              fontSize: "10.5",
              fontFamily: "Consolas, monospace",
              fill: "currentColor",
              opacity: ".75"
            },
            clock(hover.time),
            hover.value === null ? "" : ` \xB7 ${hover.value.toFixed(3)}`
          )),
          /* @__PURE__ */ React.createElement("g", { fill: "currentColor", opacity: ".5", fontSize: "10", fontFamily: "Consolas, monospace" }, [0, 0.25, 0.5, 0.75, 1].map((part) => /* @__PURE__ */ React.createElement(
            "text",
            {
              key: part,
              x: PLOT.left + (PLOT.right - PLOT.left) * part,
              y: PLOT.height - 6,
              textAnchor: part === 0 ? "start" : part === 1 ? "end" : "middle"
            },
            clock(viewport.from + (viewport.to - viewport.from) * part)
          )))
        )), /* @__PURE__ */ React.createElement("div", { className: "ws-list-head" }, /* @__PURE__ */ React.createElement("h2", null, "\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", { className: "ws-legend" }, [...legend.entries()].map(([key, count]) => /* @__PURE__ */ React.createElement("em", { key, className: "ws-chip ws-chip-" + (key || "unknown") }, CLASS_LABEL[key] ?? key, " ", count)), marks.length === 0 && /* @__PURE__ */ React.createElement("em", { className: "ws-chip" }, "\u672A\u53E0\u52A0"))), /* @__PURE__ */ React.createElement("div", { className: "ws-list" }, !marks.length && /* @__PURE__ */ React.createElement("p", { className: "ws-list-empty" }, "\u5BFC\u5165\u6CE2\u5F62\u540E\uFF0C\u53EF\u70B9\u300C\u53E0\u52A0\u4E8B\u4EF6\u8868\u300D\u8BFB\u5165 Detector \u7684 ", /* @__PURE__ */ React.createElement("code", null, "reviewed_events.csv"), "\uFF0C\u6216\u76F4\u63A5\u70B9\u300C\u8FD0\u884C\u68C0\u6D4B\u300D\u3002"), marks.map((mark, index) => /* @__PURE__ */ React.createElement(
          "button",
          {
            key: index,
            type: "button",
            className: "ws-event",
            "aria-selected": index === selected,
            onClick: () => focusMark(index)
          },
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-time" }, clock(mark.start), "\u2013", clock(mark.end)),
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-type" }, mark.type === "near_absent" ? "\u6C14\u6D41\u8FD1\u4E4E\u6D88\u5931" : mark.type === "reduced" ? "\u6C14\u6D41\u51CF\u5F31" : mark.type, /* @__PURE__ */ React.createElement("em", { className: "ws-chip small ws-chip-" + (mark.durationClass || "unknown") }, CLASS_LABEL[mark.durationClass] ?? "\u672A\u5206\u7C7B"), mark.cause === "device_associated" && /* @__PURE__ */ React.createElement("em", { className: "ws-chip small ws-chip-device" }, "\u8BBE\u5907\u76F8\u5173")),
          /* @__PURE__ */ React.createElement("span", { className: "ws-event-dur" }, mark.duration.toFixed(1), " s")
        ))), runInfo && runInfo.log.length > 0 && /* @__PURE__ */ React.createElement("details", { className: "ws-log" }, /* @__PURE__ */ React.createElement("summary", null, "Detector \u65E5\u5FD7 \xB7 ", runInfo.status, " \xB7 ", runInfo.elapsed, "s"), /* @__PURE__ */ React.createElement("pre", null, runInfo.log.join("\n")))), /* @__PURE__ */ React.createElement("aside", { className: "ws-panel", "aria-label": "\u4E8B\u4EF6\u8BE6\u60C5" }, !current && /* @__PURE__ */ React.createElement("div", { className: "ws-panel-empty" }, /* @__PURE__ */ React.createElement("b", null, "\u672A\u9009\u62E9\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", null, "\u70B9\u753B\u5E03\u4E0A\u7684\u8272\u5757\u6216\u4E0B\u65B9\u5217\u8868\u91CC\u7684\u4EFB\u610F\u4E00\u6761\uFF0C\u56FE\u4F1A\u8DF3\u5230\u8BE5\u6BB5\u5E76\u663E\u793A\u5B57\u6BB5\u3002")), current && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "ws-panel-head" }, /* @__PURE__ */ React.createElement("h2", null, current.type === "near_absent" ? "\u6C14\u6D41\u8FD1\u4E4E\u6D88\u5931" : current.type === "reduced" ? "\u6C14\u6D41\u51CF\u5F31" : current.type), /* @__PURE__ */ React.createElement("p", null, current.raw.candidate_id ?? "\u2014")), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u8D77\u70B9"), /* @__PURE__ */ React.createElement("dd", null, current.start.toFixed(2), " s \xB7 ", clock(current.start))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7EC8\u70B9"), /* @__PURE__ */ React.createElement("dd", null, current.end.toFixed(2), " s \xB7 ", clock(current.end))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F"), /* @__PURE__ */ React.createElement("dd", null, current.duration.toFixed(1), " s")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F\u5206\u7C7B"), /* @__PURE__ */ React.createElement("dd", null, CLASS_LABEL[current.durationClass] ?? current.durationClass ?? "\u2014")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u5F52\u56E0"), /* @__PURE__ */ React.createElement("dd", null, current.cause === "device_associated" ? "device_associated\uFF08\u4F34\u968F\u8BBE\u5907\u53D8\u5316\uFF09" : current.cause || "\u2014"))), current.flags.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u53EF\u6838\u67E5\u6807\u8BB0"), /* @__PURE__ */ React.createElement("div", { className: "ws-flags" }, current.flags.map((flag) => /* @__PURE__ */ React.createElement("span", { key: flag, className: "ws-flag" }, flag)))), /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u5176\u4F59\u5B57\u6BB5"), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, Object.entries(current.raw).filter(([key]) => !["type", "start_s", "end_s", "duration_s", "duration_class", "cause", "candidate_id", "quality_flags", "review_flags"].includes(key)).filter(([, value]) => value !== "").slice(0, 14).map(([key, value]) => /* @__PURE__ */ React.createElement("div", { key }, /* @__PURE__ */ React.createElement("dt", null, key), /* @__PURE__ */ React.createElement("dd", null, value)))))), /* @__PURE__ */ React.createElement("p", { className: "ws-foot" }, "\u68C0\u6D4B\u4E0E\u7ED3\u8BBA\u6765\u81EA Detector V31\uFF1B\u672C\u5DE5\u5177\u53EA\u8D1F\u8D23\u753B\u56FE\u4E0E\u53E0\u52A0\u6807\u8BB0\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E\u3002")))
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
      display: inline-block;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--ws-amber-bg);
      color: var(--ws-amber);
      font-size: 10.5px;
    }

    /* \u753B\u56FE\u5DE5\u5177\uFF1A\u5DE5\u5177\u680F\u3001\u533A\u95F4\u3001\u56FE\u4F8B */
    .waveform-studio .ws-toolbar {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      padding: 8px 14px;
      border-bottom: 1px solid var(--ws-border);
      background: var(--ws-surface-2);
    }
    .waveform-studio .ws-btn.small { height: 26px; padding: 0 9px; font-size: 11.5px; }
    .waveform-studio .ws-span {
      margin-left: 4px;
      color: var(--ws-muted);
      font-size: 11px;
      font-family: Consolas, monospace;
    }
    .waveform-studio .ws-badge {
      margin-left: auto;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--ws-surface-3);
      color: var(--ws-muted);
      font-size: 10.5px;
    }
    .waveform-studio .ws-legend { display: inline-flex; gap: 6px; flex-wrap: wrap; margin-left: auto; }
    .waveform-studio .ws-chip {
      display: inline-block;
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--ws-surface-3);
      color: var(--ws-muted);
      font-size: 10px;
      font-style: normal;
      font-weight: 500;
    }
    .waveform-studio .ws-chip.small { margin-left: 6px; font-size: 9.5px; }
    .waveform-studio .ws-chip-complete { background: var(--ws-accent-soft); color: var(--ws-accent-deep); }
    .waveform-studio .ws-chip-short { background: var(--ws-surface-3); color: var(--ws-muted); }
    .waveform-studio .ws-chip-truncated { background: var(--ws-amber-bg); color: var(--ws-amber); }
    .waveform-studio .ws-chip-device { background: var(--ws-amber-bg); color: var(--ws-amber); }
    .waveform-studio .ws-event-type { display: flex; align-items: center; flex-wrap: wrap; }
    .waveform-studio .ws-flags { display: flex; flex-wrap: wrap; gap: 6px; }
    .waveform-studio .ws-canvas svg { cursor: grab; }
    .waveform-studio .ws-canvas svg:active { cursor: grabbing; }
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
