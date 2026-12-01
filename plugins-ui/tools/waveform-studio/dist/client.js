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

    // src/DetectorReport.tsx
    var import_react = require("react");

    // src/reportData.ts
    var DATA_TAG = /<script[^>]*id=["']data["'][^>]*>([\s\S]*?)<\/script>/i;
    function number(value, fallback = NaN) {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : fallback;
    }
    function text(value) {
      return typeof value === "string" ? value : "";
    }
    function parseReport(html, name) {
      const match = DATA_TAG.exec(html);
      if (!match) throw new Error("\u8FD9\u4E0D\u662F Detector \u62A5\u544A\uFF08\u627E\u4E0D\u5230\u5185\u5D4C\u6570\u636E\u6BB5\uFF09");
      let data;
      try {
        data = JSON.parse(match[1]);
      } catch {
        throw new Error("\u62A5\u544A\u5185\u5D4C\u6570\u636E\u89E3\u6790\u5931\u8D25");
      }
      const rawPlots = Array.isArray(data.plots) ? data.plots : [];
      const plots = [];
      for (const entry of rawPlots) {
        if (!entry || typeof entry !== "object") continue;
        const plot = entry;
        const points = Array.isArray(plot.points) ? plot.points : [];
        if (!points.length) continue;
        const times = new Float64Array(points.length);
        const values = new Float64Array(points.length);
        let last = 0;
        for (let i = 0; i < points.length; i += 1) {
          const point = points[i];
          if (!Array.isArray(point)) {
            times[i] = last;
            values[i] = NaN;
            continue;
          }
          const at = number(point[0], last);
          last = at;
          times[i] = at;
          values[i] = number(point[1]);
        }
        const bounds = Array.isArray(plot.y_bounds) ? plot.y_bounds : [];
        const low = number(bounds[0], NaN);
        const high = number(bounds[1], NaN);
        plots.push({
          name: text(plot.name) || `\u901A\u9053 ${plots.length + 1}`,
          times,
          values,
          yBounds: Number.isFinite(low) && Number.isFinite(high) && high > low ? [low, high] : [NaN, NaN]
        });
      }
      if (!plots.length) throw new Error("\u62A5\u544A\u91CC\u6CA1\u6709\u53EF\u7ED8\u5236\u7684\u901A\u9053");
      const candidates = (Array.isArray(data.candidates) ? data.candidates : []).map((entry) => {
        const row = entry;
        const start = number(row.start_s);
        const end = number(row.end_s);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return void 0;
        return {
          id: text(row.candidate_id) || `${start}-${end}`,
          start,
          end,
          type: text(row.type),
          durationClass: text(row.duration_class),
          cause: text(row.cause),
          status: text(row.status),
          raw: row
        };
      }).filter((item) => item !== void 0);
      const funnel = data.admission_funnel ?? null;
      const excluded = [];
      if (funnel && Array.isArray(funnel.excluded_leads)) {
        for (const entry of funnel.excluded_leads) {
          const row = entry;
          const start = number(row.start_s);
          const end = number(row.end_s);
          if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
          const reasons = Array.isArray(row.reason_codes) ? row.reason_codes.map((code) => String(code)) : [];
          excluded.push({ id: text(row.candidate_id), start, end, reasons });
        }
      }
      const missingSpans = [];
      if (Array.isArray(data.missing_spans_s)) {
        for (const entry of data.missing_spans_s) {
          if (!Array.isArray(entry) || entry.length < 2) continue;
          const start = number(entry[0]);
          const end = number(entry[1]);
          if (Number.isFinite(start) && Number.isFinite(end) && end > start) missingSpans.push([start, end]);
        }
      }
      const rawEnd = number(data.end, NaN);
      const duration = Number.isFinite(rawEnd) && rawEnd > 0 ? rawEnd : Math.max(...plots.map((plot) => plot.times[plot.times.length - 1] || 0));
      return {
        name,
        duration,
        plots,
        candidates,
        excluded,
        funnel,
        expert: data.expert_review ?? null,
        missingSpans,
        rules: data.detection_rules ?? null
      };
    }
    function defaultChannels(plots) {
      const priority = [/^流量$/, /差压/, /^气压1$/, /^控制压力$/, /^治疗压$/, /漏气/];
      const picked = [];
      for (const pattern of priority) {
        const found = plots.find((plot) => pattern.test(plot.name) && !picked.includes(plot.name));
        if (found) picked.push(found.name);
      }
      for (const plot of plots) {
        if (picked.length >= 6) break;
        if (!picked.includes(plot.name)) picked.push(plot.name);
      }
      return picked;
    }

    // src/DetectorReport.tsx
    var PAD_LEFT = 64;
    var PAD_RIGHT = 12;
    var PAD_TOP = 10;
    var PAD_BOTTOM = 4;
    var TRACK_HEIGHT = 150;
    var TRACK_GAP = 14;
    var AXIS_HEIGHT = 24;
    var MIN_SPAN = 1;
    var COLORS = ["#2f7d6b", "#c9761f", "#8b8f96", "#b8860b", "#7a4fb5", "#1f5fa8", "#c0392b", "#0e7490", "#7c3aed", "#a16207"];
    var CLASS_LABEL = {
      complete: "\u5B8C\u6574 >10s",
      short: "\u226410s \u8F85\u52A9",
      truncated: "\u8FB9\u754C\u622A\u65AD"
    };
    function clock(seconds) {
      if (!Number.isFinite(seconds)) return "\u2014";
      const total = Math.max(0, Math.floor(seconds));
      return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }
    function lowerBound(times, value) {
      let lo = 0;
      let hi = times.length;
      while (lo < hi) {
        const mid = lo + hi >> 1;
        if (times[mid] < value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    function DetectorReport() {
      const [report, setReport] = (0, import_react.useState)();
      const [error, setError] = (0, import_react.useState)("");
      const [status, setStatus] = (0, import_react.useState)("");
      const [visible, setVisible] = (0, import_react.useState)([]);
      const [viewport, setViewport] = (0, import_react.useState)({ from: 0, to: 60 });
      const [selected, setSelected] = (0, import_react.useState)(-1);
      const [hoverRatio, setHoverRatio] = (0, import_react.useState)();
      const canvasRef = (0, import_react.useRef)(null);
      const wrapRef = (0, import_react.useRef)(null);
      const fileRef = (0, import_react.useRef)(null);
      const dragRef = (0, import_react.useRef)();
      const [width, setWidth] = (0, import_react.useState)(1e3);
      const shown = (0, import_react.useMemo)(() => {
        if (!report) return [];
        return report.plots.filter((plot) => visible.includes(plot.name));
      }, [report, visible]);
      const totalHeight = Math.max(120, shown.length * (TRACK_HEIGHT + TRACK_GAP) - TRACK_GAP + AXIS_HEIGHT);
      const importReport = (0, import_react.useCallback)(async (file) => {
        setError("");
        setStatus("\u6B63\u5728\u89E3\u6790\u62A5\u544A\u2026");
        try {
          const text2 = await file.text();
          const parsed = parseReport(text2, file.name);
          setReport(parsed);
          setVisible(defaultChannels(parsed.plots));
          setViewport({ from: 0, to: parsed.duration || 60 });
          setSelected(parsed.candidates.length ? 0 : -1);
          setStatus(`${parsed.name} \xB7 ${parsed.duration.toFixed(1)} \u79D2 \xB7 ${parsed.plots.length} \u4E2A\u901A\u9053 \xB7 ${parsed.candidates.length} \u6BB5\u4FDD\u7559\u4E8B\u4EF6`);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u89E3\u6790\u5931\u8D25");
          setReport(void 0);
          setStatus("");
        }
      }, []);
      (0, import_react.useEffect)(() => {
        const node = wrapRef.current;
        if (!node) return;
        const measure = () => setWidth(Math.max(320, node.clientWidth));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
      }, []);
      const draw = (0, import_react.useCallback)(() => {
        const canvas = canvasRef.current;
        if (!canvas || !report) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(totalHeight * dpr);
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        canvas.style.height = `${totalHeight}px`;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, totalHeight);
        const span = viewport.to - viewport.from || 1;
        const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
        const x = (seconds) => PAD_LEFT + (seconds - viewport.from) / span * plotWidth;
        const chartBottom = totalHeight - AXIS_HEIGHT;
        shown.forEach((plot, index) => {
          const top = index * (TRACK_HEIGHT + TRACK_GAP);
          const dataHeight = TRACK_HEIGHT - PAD_TOP - PAD_BOTTOM;
          const low = Number.isFinite(plot.yBounds[0]) ? plot.yBounds[0] : 0;
          const high = Number.isFinite(plot.yBounds[1]) ? plot.yBounds[1] : 1;
          const y = (value) => top + PAD_TOP + dataHeight - (value - low) / (high - low || 1) * dataHeight;
          ctx.strokeStyle = "rgba(110,133,120,.16)";
          ctx.lineWidth = 1;
          ctx.fillStyle = "#8fa89a";
          ctx.font = "10px Consolas, monospace";
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          for (const part of [0, 0.5, 1]) {
            const at = Math.round(top + PAD_TOP + dataHeight * part) + 0.5;
            ctx.beginPath();
            ctx.moveTo(PAD_LEFT, at);
            ctx.lineTo(width - PAD_RIGHT, at);
            ctx.stroke();
            const value = high - (high - low) * part;
            ctx.fillText(Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1), PAD_LEFT - 6, at);
          }
          const color = COLORS[report.plots.indexOf(plot) % COLORS.length];
          const columns = /* @__PURE__ */ new Map();
          const lo = Math.max(0, lowerBound(plot.times, viewport.from) - 1);
          const hi = Math.min(plot.times.length, lowerBound(plot.times, viewport.to) + 2);
          for (let i = lo; i < hi; i += 1) {
            const value = plot.values[i];
            if (!Number.isFinite(value)) continue;
            const column = Math.floor((plot.times[i] - viewport.from) / span * plotWidth);
            if (column < 0 || column > plotWidth) continue;
            const slot = columns.get(column);
            if (slot) {
              if (value < slot.min) slot.min = value;
              if (value > slot.max) slot.max = value;
            } else columns.set(column, { min: value, max: value });
          }
          const ordered = [...columns.entries()].sort((a, b) => a[0] - b[0]);
          ctx.fillStyle = color;
          for (const [column, range] of ordered) {
            const topY = y(range.max);
            ctx.fillRect(PAD_LEFT + column, topY, 1, Math.max(1, y(range.min) - topY));
          }
          if (ordered.length > 1) {
            ctx.beginPath();
            ordered.forEach(([column, range], order) => {
              const mid = (y(range.max) + y(range.min)) / 2;
              const px = PAD_LEFT + column + 0.5;
              if (order === 0) ctx.moveTo(px, mid);
              else ctx.lineTo(px, mid);
            });
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }
          ctx.fillStyle = color;
          ctx.textAlign = "right";
          ctx.textBaseline = "top";
          ctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
          ctx.fillText(plot.name, width - PAD_RIGHT - 2, top + 2);
        });
        ctx.fillStyle = "rgba(110,133,120,.16)";
        for (const [start, end] of report.missingSpans) {
          if (end < viewport.from || start > viewport.to) continue;
          const left = Math.max(PAD_LEFT, x(start));
          const right = Math.min(width - PAD_RIGHT, x(end));
          ctx.fillRect(left, 0, Math.max(1, right - left), chartBottom);
        }
        ctx.strokeStyle = "rgba(192,57,43,.35)";
        ctx.setLineDash([2, 3]);
        for (const lead of report.excluded) {
          if (lead.end < viewport.from || lead.start > viewport.to) continue;
          const left = Math.max(PAD_LEFT, x(lead.start));
          const right = Math.min(width - PAD_RIGHT, x(lead.end));
          ctx.strokeRect(left + 0.5, 0.5, Math.max(1, right - left), chartBottom - 1);
        }
        ctx.setLineDash([]);
        report.candidates.forEach((candidate, index) => {
          if (candidate.end < viewport.from || candidate.start > viewport.to) return;
          const left = Math.max(PAD_LEFT, x(candidate.start));
          const right = Math.min(width - PAD_RIGHT, x(candidate.end));
          const active = index === selected;
          const device = candidate.cause === "device_associated";
          ctx.fillStyle = device ? active ? "rgba(183,121,31,.20)" : "rgba(183,121,31,.09)" : active ? "rgba(47,125,107,.20)" : "rgba(47,125,107,.09)";
          ctx.fillRect(left, 0, Math.max(2, right - left), chartBottom);
          ctx.strokeStyle = device ? "#b7791f" : "#2f7d6b";
          ctx.lineWidth = active ? 2 : 1.2;
          ctx.setLineDash(candidate.durationClass === "truncated" ? [3, 3] : candidate.durationClass === "short" ? [6, 4] : []);
          ctx.strokeRect(left + 0.5, 0.5, Math.max(2, right - left) - 1, chartBottom - 1);
          ctx.setLineDash([]);
          if (active) {
            ctx.fillStyle = device ? "#b7791f" : "#2f7d6b";
            ctx.font = "10px Consolas, monospace";
            ctx.textAlign = "left";
            ctx.textBaseline = "top";
            ctx.fillText(`${candidate.id} \xB7 ${(candidate.end - candidate.start).toFixed(1)}s`, left + 4, 4);
          }
        });
        if (hoverRatio !== void 0) {
          const px = Math.round(PAD_LEFT + plotWidth * hoverRatio) + 0.5;
          ctx.strokeStyle = "rgba(110,133,120,.55)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, 0);
          ctx.lineTo(px, chartBottom);
          ctx.stroke();
          ctx.fillStyle = "#4f6a61";
          ctx.font = "10.5px Consolas, monospace";
          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.fillText(clock(viewport.from + span * hoverRatio), Math.min(width - 60, px + 5), 2);
        }
        ctx.fillStyle = "#8fa89a";
        ctx.font = "10px Consolas, monospace";
        ctx.textBaseline = "alphabetic";
        for (const part of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
          const px = PAD_LEFT + plotWidth * part;
          ctx.textAlign = part === 0 ? "left" : part === 1 ? "right" : "center";
          ctx.fillText(clock(viewport.from + span * part), px, totalHeight - 7);
        }
      }, [hoverRatio, report, selected, shown, totalHeight, viewport, width]);
      (0, import_react.useEffect)(() => {
        draw();
      }, [draw]);
      const zoom = (factor, anchor) => {
        if (!report) return;
        const span = viewport.to - viewport.from;
        const target = Math.min(Math.max(span * factor, MIN_SPAN), Math.max(report.duration, MIN_SPAN));
        const pivot = anchor ?? (viewport.from + viewport.to) / 2;
        const ratio = (pivot - viewport.from) / (span || 1);
        let from = pivot - target * ratio;
        let to = from + target;
        if (from < 0) {
          to -= from;
          from = 0;
        }
        if (to > report.duration) {
          from -= to - report.duration;
          to = report.duration;
        }
        setViewport({ from: Math.max(0, from), to: Math.max(Math.min(report.duration, to), MIN_SPAN) });
      };
      const ratioAt = (clientX) => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect) return 0;
        return Math.min(1, Math.max(0, (clientX - rect.left - PAD_LEFT) / Math.max(1, rect.width - PAD_LEFT - PAD_RIGHT)));
      };
      const current = selected >= 0 ? report?.candidates[selected] : void 0;
      const funnel = report?.funnel;
      return /* @__PURE__ */ React.createElement("div", { className: "dr" }, /* @__PURE__ */ React.createElement("header", { className: "dr-head" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h1", null, "Detector \u62A5\u544A"), /* @__PURE__ */ React.createElement("p", null, "\u6570\u636E\u3001\u6EE4\u6CE2\u4E0E\u547C\u5438\u8282\u5F8B\u7EDF\u8BA1\u5747\u6765\u81EA Detector \u62A5\u544A\uFF1B\u672C\u9875\u53EA\u8D1F\u8D23\u663E\u793A")), /* @__PURE__ */ React.createElement("div", { className: "dr-actions" }, /* @__PURE__ */ React.createElement(
        "input",
        {
          ref: fileRef,
          type: "file",
          accept: ".html,.htm",
          hidden: true,
          onChange: (event) => {
            const file = event.target.files?.[0];
            if (file) void importReport(file);
            event.target.value = "";
          }
        }
      ), /* @__PURE__ */ React.createElement("button", { type: "button", className: "dr-btn", onClick: () => fileRef.current?.click() }, "\u5BFC\u5165 comparison.html"))), error && /* @__PURE__ */ React.createElement("p", { className: "dr-error", role: "alert" }, error), !error && status && /* @__PURE__ */ React.createElement("p", { className: "dr-status", role: "status" }, status), report && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "dr-toolbar" }, /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          className: "dr-btn small",
          onClick: () => setViewport({ from: 0, to: report.duration })
        },
        "\u5168\u89C8"
      ), /* @__PURE__ */ React.createElement("button", { type: "button", className: "dr-btn small", onClick: () => zoom(0.5) }, "\u653E\u5927"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "dr-btn small", onClick: () => zoom(2) }, "\u7F29\u5C0F"), /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          className: "dr-btn small",
          onClick: () => {
            const size = viewport.to - viewport.from;
            setViewport((v) => ({ from: Math.max(0, v.from - size * 0.3), to: Math.max(MIN_SPAN, v.to - size * 0.3) }));
          }
        },
        "\u2190"
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          className: "dr-btn small",
          onClick: () => {
            const size = viewport.to - viewport.from;
            setViewport((v) => ({ from: Math.min(report.duration - size, v.from + size * 0.3), to: Math.min(report.duration, v.to + size * 0.3) }));
          }
        },
        "\u2192"
      ), /* @__PURE__ */ React.createElement("span", { className: "dr-span" }, clock(viewport.from), " \u2013 ", clock(viewport.to), "\uFF08", (viewport.to - viewport.from).toFixed(1), " s\uFF09")), /* @__PURE__ */ React.createElement("div", { className: "dr-channels" }, report.plots.map((plot, index) => {
        const off = !visible.includes(plot.name);
        return /* @__PURE__ */ React.createElement(
          "button",
          {
            key: plot.name,
            type: "button",
            className: "dr-chip",
            "data-off": off ? "true" : void 0,
            onClick: () => setVisible((prev) => off ? [...prev, plot.name] : prev.filter((name) => name !== plot.name))
          },
          /* @__PURE__ */ React.createElement("i", { style: { background: COLORS[index % COLORS.length] } }),
          plot.name
        );
      })), /* @__PURE__ */ React.createElement(
        "div",
        {
          className: "dr-plot",
          ref: wrapRef,
          onWheel: (event) => {
            event.preventDefault();
            zoom(event.deltaY > 0 ? 1.25 : 0.8, viewport.from + (viewport.to - viewport.from) * ratioAt(event.clientX));
          },
          onPointerDown: (event) => {
            dragRef.current = { x: event.clientX, from: viewport.from, to: viewport.to };
            event.currentTarget.setPointerCapture(event.pointerId);
          },
          onPointerUp: (event) => {
            dragRef.current = void 0;
            event.currentTarget.releasePointerCapture(event.pointerId);
          },
          onPointerMove: (event) => {
            const ratio = ratioAt(event.clientX);
            if (dragRef.current) {
              const span = dragRef.current.to - dragRef.current.from;
              const rect = wrapRef.current?.getBoundingClientRect();
              const plotWidth = Math.max(1, (rect?.width ?? 1) - PAD_LEFT - PAD_RIGHT);
              const moved = (dragRef.current.x - event.clientX) / plotWidth * span;
              setViewport({
                from: Math.max(0, dragRef.current.from + moved),
                to: Math.min(report.duration, dragRef.current.to + moved)
              });
              return;
            }
            setHoverRatio(ratio);
          },
          onPointerLeave: () => {
            dragRef.current = void 0;
            setHoverRatio(void 0);
          }
        },
        /* @__PURE__ */ React.createElement("canvas", { ref: canvasRef })
      ), /* @__PURE__ */ React.createElement("div", { className: "dr-events" }, /* @__PURE__ */ React.createElement("h2", null, "\u4FDD\u7559\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("div", { className: "dr-event-list" }, !report.candidates.length && /* @__PURE__ */ React.createElement("p", { className: "dr-muted" }, "\u8BE5\u62A5\u544A\u6CA1\u6709\u4FDD\u7559\u4E8B\u4EF6"), report.candidates.map((candidate, index) => /* @__PURE__ */ React.createElement(
        "button",
        {
          key: candidate.id,
          type: "button",
          className: "dr-event",
          "aria-selected": index === selected,
          onClick: () => {
            setSelected(index);
            const margin = Math.max(4, (candidate.end - candidate.start) * 1.2);
            setViewport({ from: Math.max(0, candidate.start - margin), to: Math.min(report.duration, candidate.end + margin) });
          }
        },
        /* @__PURE__ */ React.createElement("span", { className: "dr-event-time" }, clock(candidate.start), "\u2013", clock(candidate.end)),
        /* @__PURE__ */ React.createElement("span", { className: "dr-event-type" }, candidate.type === "near_absent" ? "\u6C14\u6D41\u8FD1\u4E4E\u6D88\u5931" : candidate.type === "reduced" ? "\u6C14\u6D41\u51CF\u5F31" : candidate.type, /* @__PURE__ */ React.createElement("em", null, CLASS_LABEL[candidate.durationClass] ?? "\u672A\u5206\u7C7B"), candidate.cause === "device_associated" && /* @__PURE__ */ React.createElement("em", { className: "device" }, "\u8BBE\u5907\u76F8\u5173")),
        /* @__PURE__ */ React.createElement("span", { className: "dr-event-dur" }, (candidate.end - candidate.start).toFixed(1), " s")
      ))))), /* @__PURE__ */ React.createElement("aside", { className: "dr-panel" }, !report && /* @__PURE__ */ React.createElement("p", { className: "dr-muted" }, "\u5BFC\u5165 Detector \u5BA1\u6838\u76EE\u5F55\u91CC\u7684 ", /* @__PURE__ */ React.createElement("code", null, "comparison.html"), " \u5373\u53EF\u67E5\u770B\u3002"), report && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("dl", { className: "dr-kv" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u8BB0\u5F55"), /* @__PURE__ */ React.createElement("dd", null, report.name)), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F"), /* @__PURE__ */ React.createElement("dd", null, clock(report.duration))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u901A\u9053"), /* @__PURE__ */ React.createElement("dd", null, report.plots.length))), funnel && /* @__PURE__ */ React.createElement("div", { className: "dr-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u51C6\u5165\u6F0F\u6597"), /* @__PURE__ */ React.createElement("dl", { className: "dr-kv" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7B5B\u67E5\u7EBF\u7D22"), /* @__PURE__ */ React.createElement("dd", null, String(funnel.screening_leads ?? "\u2014"))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u51C6\u5165"), /* @__PURE__ */ React.createElement("dd", null, String(funnel.admitted ?? "\u2014"))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u51C6\u5165\u9636\u6BB5\u6392\u9664"), /* @__PURE__ */ React.createElement("dd", null, String(funnel.excluded_at_admission ?? "\u2014"))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u4FDD\u7559\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("dd", null, String(funnel.retained_events ?? "\u2014"))))), current && /* @__PURE__ */ React.createElement("div", { className: "dr-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u4E8B\u4EF6 ", current.id), /* @__PURE__ */ React.createElement("dl", { className: "dr-kv" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u8D77\u6B62"), /* @__PURE__ */ React.createElement("dd", null, current.start.toFixed(2), " \u2013 ", current.end.toFixed(2), " s")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F"), /* @__PURE__ */ React.createElement("dd", null, (current.end - current.start).toFixed(1), " s")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F\u5206\u7C7B"), /* @__PURE__ */ React.createElement("dd", null, CLASS_LABEL[current.durationClass] ?? current.durationClass)), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u5F52\u56E0"), /* @__PURE__ */ React.createElement("dd", null, current.cause || "\u2014")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u72B6\u6001"), /* @__PURE__ */ React.createElement("dd", null, current.status || "\u2014")), typeof current.raw.flow_excursion_remaining_fraction === "number" && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u5269\u4F59\u5E45\u5EA6"), /* @__PURE__ */ React.createElement("dd", null, (Number(current.raw.flow_excursion_remaining_fraction) * 100).toFixed(0), "%")), typeof current.raw.max_leak === "number" && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u6F0F\u6C14\u5CF0\u503C"), /* @__PURE__ */ React.createElement("dd", null, String(current.raw.max_leak))), current.raw.reason ? /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7406\u7531"), /* @__PURE__ */ React.createElement("dd", null, String(current.raw.reason))) : null))), /* @__PURE__ */ React.createElement("p", { className: "dr-foot" }, "\u68C0\u6D4B\u4E0E\u7ED3\u8BBA\u6765\u81EA Detector\uFF1B\u5DE5\u7A0B\u6CE2\u5F62\u8BC1\u636E\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E\u3002")));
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
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 6px 10px 8px;
      border-bottom: 1px solid var(--ws-border);
    }
    .waveform-studio .ws-canvas svg {
      display: block;
      width: 100%;
      color: var(--ws-faint);
    }
    .waveform-studio .ws-list { flex: 0 0 auto; max-height: 26%; min-height: 64px; overflow: auto; }
    .waveform-studio .ws-empty { position: absolute; inset: 0; }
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

    /* \u901A\u9053\u5F00\u5173\uFF08\u591A\u901A\u9053\u5806\u53E0\u65F6\u63A7\u5236\u663E\u793A\u54EA\u51E0\u6761\uFF09 */
    .waveform-studio .ws-channels {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      padding: 8px 14px;
      border-bottom: 1px solid var(--ws-border);
    }
    .waveform-studio .ws-channel {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 26px;
      padding: 0 10px 0 7px;
      border: 1px solid var(--ws-border);
      border-radius: 999px;
      background: var(--ws-surface);
      color: var(--ws-ink-soft);
      font-size: 11.5px;
    }
    .waveform-studio .ws-channel i { width: 8px; height: 8px; border-radius: 50%; flex: none; }
    .waveform-studio .ws-channel[data-off='true'] { opacity: .42; }
    .waveform-studio .ws-channel:hover { border-color: var(--ws-accent); }
    .waveform-studio .ws-canvas { padding: 8px 10px 0; }
    .waveform-studio .ws-canvas svg { display: block; }


    /* \u5168\u5C4F\u770B\u56FE\uFF1A\u9690\u85CF\u53F3\u4FA7\u4E8B\u4EF6\u9762\u677F\u4E0E\u901A\u9053\u884C\uFF0C\u628A\u5BBD\u5EA6\u5168\u7ED9\u6CE2\u5F62 */
    .waveform-studio[data-full='true'] .ws-panel { display: none; }
    .waveform-studio[data-full='true'] .ws-body { grid-template-columns: minmax(0, 1fr); }

    /* Canvas \u7ED8\u56FE\u5C42\uFF08\u4E0E\u5185\u7F6E\u6CE2\u5F62\u9875\u4E00\u81F4\u7684\u505A\u6CD5\uFF09 */
    .waveform-studio .wc-stack { position: relative; width: 100%; }
    .waveform-studio .wc-tracks { display: block; }
    .waveform-studio .wc-track {
      display: block;
      width: 100%;
      touch-action: none;
      cursor: crosshair;
    }
    .waveform-studio .wc-overlay {
      position: absolute;
      left: 0;
      top: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }
    /* \u6574\u591C\u6982\u89C8\u6761 */
    .waveform-studio .wc-overview {
      position: relative;
      flex: none;
      border-bottom: 1px solid var(--ws-border);
      background: var(--ws-surface-2);
    }
    .waveform-studio .wc-overview-canvas {
      display: block;
      width: 100%;
      height: 58px;
      cursor: pointer;
      touch-action: none;
    }
    .waveform-studio .wc-overview-label {
      position: absolute;
      left: 66px;
      top: 6px;
      color: var(--ws-faint);
      font-size: 10px;
      pointer-events: none;
    }

    /* \u7A97\u53E3\u8F83\u7A84\u65F6\u81EA\u52A8\u8BA9\u51FA\u5BBD\u5EA6\u7ED9\u6CE2\u5F62\uFF08\u53F3\u4FA7\u4E8B\u4EF6\u9762\u677F\u6536\u8D77\uFF09 */
    @media (max-width: 1280px) {
      .waveform-studio .ws-panel { display: none; }
      .waveform-studio .ws-body { grid-template-columns: minmax(0, 1fr); }
    }
    /* Detector \u62A5\u544A\u67E5\u770B\u5668 */
    .dr { --dr-border:#dfede5; --dr-surface:#fff; --dr-surface2:#f6fbf8; --dr-ink:#173a2e; --dr-soft:#4f6a61; --dr-muted:#6e8578; --dr-faint:#8fa89a; --dr-accent:#2f7d6b; --dr-soft-bg:#ddefe4;
      display:flex; flex-direction:column; gap:10px; height:100%; min-height:0; padding:20px 24px 24px;
      background:transparent; color:var(--dr-ink); font:13px/1.55 "Segoe UI","Microsoft YaHei UI",sans-serif; box-sizing:border-box }
    .dr * { box-sizing:border-box }
    .dr-head { display:flex; align-items:flex-start; gap:16px; flex-wrap:wrap }
    .dr-head h1 { margin:0; font-size:18px; font-weight:650; letter-spacing:-.2px }
    .dr-head p { margin:3px 0 0; color:var(--dr-muted); font-size:11.5px }
    .dr-actions { margin-left:auto; display:flex; gap:8px }
    .dr-btn { height:30px; padding:0 12px; border:1px solid #c4dacc; border-radius:8px; background:#fff; color:var(--dr-soft); font-size:12.5px; cursor:pointer }
    .dr-btn.small { height:26px; padding:0 9px; font-size:11.5px }
    .dr-btn:hover { border-color:var(--dr-accent); color:var(--dr-accent) }
    .dr-error { margin:0; padding:8px 12px; border-radius:8px; background:#fbeae7; color:#c0392b; font-size:12px }
    .dr-status { margin:0; padding:8px 12px; border-radius:8px; background:var(--dr-surface2); color:var(--dr-soft); font-size:12px }
    .dr-toolbar { display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding:7px 12px; border:1px solid var(--dr-border); border-radius:10px; background:var(--dr-surface) }
    .dr-span { margin-left:6px; color:var(--dr-muted); font-size:11px; font-family:Consolas,monospace }
    .dr-channels { display:flex; gap:6px; flex-wrap:wrap }
    .dr-chip { display:inline-flex; align-items:center; gap:6px; height:26px; padding:0 10px 0 7px; border:1px solid var(--dr-border); border-radius:999px; background:#fff; color:var(--dr-soft); font-size:11.5px; cursor:pointer }
    .dr-chip i { width:8px; height:8px; border-radius:50%; flex:none }
    .dr-chip[data-off='true'] { opacity:.42 }
    .dr-plot { flex:1; min-height:0; overflow-y:auto; border:1px solid var(--dr-border); border-radius:10px; background:#fff; padding:6px 8px; touch-action:none; cursor:crosshair }
    .dr-plot canvas { display:block; width:100% }
    .dr-events { flex:none; max-height:170px; overflow:auto; border:1px solid var(--dr-border); border-radius:10px; background:#fff }
    .dr-events h2 { margin:0; padding:8px 12px; border-bottom:1px solid var(--dr-border); font-size:11px; font-weight:600; letter-spacing:.05em; color:var(--dr-muted); background:var(--dr-surface2) }
    .dr-event { display:grid; grid-template-columns:auto 1fr auto; align-items:center; gap:12px; width:100%; padding:8px 12px; border:0; border-bottom:1px solid var(--dr-border); background:transparent; text-align:left; cursor:pointer }
    .dr-event:hover { background:var(--dr-surface2) }
    .dr-event[aria-selected='true'] { background:rgba(47,125,107,.08); box-shadow:inset 3px 0 0 var(--dr-accent) }
    .dr-event-time { font-family:Consolas,monospace; font-size:11px; color:var(--dr-muted) }
    .dr-event-type { font-size:12.5px; color:var(--dr-ink); display:flex; align-items:center; gap:6px; flex-wrap:wrap }
    .dr-event-type em { font-style:normal; font-size:10px; padding:1px 6px; border-radius:999px; background:var(--dr-soft-bg); color:var(--dr-accent) }
    .dr-event-type em.device { background:#fdf3e0; color:#b7791f }
    .dr-event-dur { font-family:Consolas,monospace; font-size:11px; color:var(--dr-muted) }
    .dr-panel { flex:none; border:1px solid var(--dr-border); border-radius:10px; background:#fff; padding:10px 14px; max-height:38%; overflow:auto }
    .dr-kv { margin:0; display:grid; gap:5px }
    .dr-kv > div { display:flex; gap:10px; font-size:11.5px }
    .dr-kv dt { flex:none; width:88px; color:var(--dr-muted) }
    .dr-kv dd { margin:0; min-width:0; color:var(--dr-soft); word-break:break-word }
    .dr-group { margin-top:10px; padding-top:8px; border-top:1px solid var(--dr-border) }
    .dr-group h3 { margin:0 0 6px; font-size:10.5px; letter-spacing:.08em; font-weight:600; color:var(--dr-faint) }
    .dr-muted { margin:0; color:var(--dr-faint); font-size:11.5px }
    .dr-foot { margin:10px 0 0; padding-top:8px; border-top:1px solid var(--dr-border); color:var(--dr-faint); font-size:10px }`;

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
      }, () => /* @__PURE__ */ React.createElement(DetectorReport, null)));
      ctx.inject(["somnusTools"], (scope) => {
        const registry = scope.get("somnusTools");
        if (!registry) return;
        ctx.effect(() => registry.register({
          id: "waveform-studio",
          title: "Detector \u62A5\u544A",
          hint: "\u5BFC\u5165 Detector \u62A5\u544A\uFF0C\u591A\u901A\u9053\u770B\u56FE\u4E0E\u4E8B\u4EF6\u8BC1\u636E",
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
