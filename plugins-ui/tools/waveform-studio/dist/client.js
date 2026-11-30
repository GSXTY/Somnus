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
    var import_react2 = require("react");

    // src/csvDataset.ts
    var COLORS = ["#2f7d6b", "#c9761f", "#8b8f96", "#b8860b", "#7a4fb5", "#1f5fa8", "#c0392b"];
    var MAX_TRACKS = 6;
    var CHANNEL_RULES = [
      /^气压1$/,
      /^气压2$/,
      /差压/,
      /^控制压力$/,
      /^治疗压$/,
      /^流量$/,
      /漏气/
    ];
    function decodeBuffer(buffer) {
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        return new TextDecoder("gbk").decode(buffer);
      }
    }
    function parseStamp(text) {
      const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text);
      if (!match) return NaN;
      const [, y, mo, d, h, mi, s] = match;
      return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) / 1e3;
    }
    function splitLine(line) {
      if (!line.includes('"')) return line.split(",");
      const out = [];
      let field = "";
      let quoted = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (quoted) {
          if (ch === '"') {
            if (line[i + 1] === '"') {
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
          out.push(field);
          field = "";
          continue;
        }
        field += ch;
      }
      out.push(field);
      return out;
    }
    function pickTrackColumns(header) {
      const available = header.map((name, index) => ({ name: name.trim(), index })).slice(1);
      const picked = [];
      for (const pattern of CHANNEL_RULES) {
        const found = available.find((item) => pattern.test(item.name) && !picked.some((p) => p.index === item.index));
        if (found) picked.push(found);
        if (picked.length >= MAX_TRACKS) break;
      }
      if (!picked.length) picked.push(...available.slice(0, 3));
      return picked;
    }
    function parseDataset(text, name) {
      const started = Date.now();
      const lines = text.split("\n");
      if (lines.length < 3) throw new Error("CSV \u81F3\u5C11\u9700\u8981\u4E24\u884C\u6570\u636E");
      const header = splitLine(lines[0]).map((value) => value.replace(/^\uFEFF/, "").trim());
      const columns = pickTrackColumns(header);
      if (!columns.length) throw new Error("\u6CA1\u6709\u627E\u5230\u53EF\u7ED8\u5236\u7684\u6570\u503C\u901A\u9053");
      const capacity = lines.length;
      const stampAt = new Float64Array(capacity);
      const values = columns.map(() => new Float64Array(capacity));
      let n = 0;
      let skipped = 0;
      let startText = "";
      for (let i2 = 1; i2 < lines.length; i2 += 1) {
        const line = lines[i2];
        if (!line || line.length < 4) {
          skipped += 1;
          continue;
        }
        const cells = splitLine(line);
        const stamp = parseStamp(cells[0] ?? "");
        if (!Number.isFinite(stamp)) {
          skipped += 1;
          continue;
        }
        if (!startText) startText = (cells[0] ?? "").trim();
        stampAt[n] = stamp;
        for (let c = 0; c < columns.length; c += 1) {
          const value = Number(cells[columns[c].index]);
          values[c][n] = Number.isFinite(value) ? value : NaN;
        }
        n += 1;
      }
      if (n < 2) throw new Error("\u6CA1\u6709\u89E3\u6790\u5230\u6709\u6548\u6570\u636E\u884C");
      const times = new Float64Array(n);
      const base = stampAt[0];
      let i = 0;
      while (i < n) {
        let j = i;
        while (j + 1 < n && stampAt[j + 1] === stampAt[i]) j += 1;
        const span = j - i + 1;
        for (let k = 0; k < span; k += 1) times[i + k] = stampAt[i] - base + (span > 1 ? k / span : 0);
        i = j + 1;
      }
      const tracks = columns.map((column, index) => ({
        name: column.name,
        values: values[index].subarray(0, n),
        color: COLORS[index % COLORS.length]
      }));
      return {
        dataset: {
          name,
          start: startText,
          duration: times[n - 1],
          times: times.subarray(0, n),
          tracks
        },
        rows: n,
        skipped,
        milliseconds: Date.now() - started
      };
    }
    async function readDataset(file, onProgress) {
      onProgress?.("\u6B63\u5728\u89E3\u7801 CSV\u2026");
      const text = decodeBuffer(await file.arrayBuffer());
      onProgress?.("\u6B63\u5728\u89E3\u6790\u6570\u636E\u884C\u2026");
      return parseDataset(text, file.name ?? "recording.csv");
    }
    function parseMarks(text) {
      const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
      if (!rows.length) return [];
      const header = splitLine(rows[0]).map((value) => value.trim());
      return rows.slice(1).map((line) => {
        const cells = splitLine(line);
        const row = Object.fromEntries(header.map((name, index) => [name, cells[index] ?? ""]));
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
      }).filter((item) => item !== void 0);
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
    function makeClock(start) {
      const base = start ? Date.parse(start.replace(" ", "T")) : NaN;
      return (seconds) => {
        if (!Number.isFinite(base)) {
          const total = Math.max(0, Math.floor(seconds));
          return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
        }
        const at = new Date(base + seconds * 1e3);
        return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}:${String(at.getSeconds()).padStart(2, "0")}`;
      };
    }

    // src/WaveCanvas.tsx
    var import_react = require("react");
    var AXIS_HEIGHT = 26;
    var TRACK_HEIGHT = 180;
    var TRACK_GAP = 14;
    var PAD_LEFT = 62;
    var PAD_RIGHT = 10;
    var PAD_TOP = 10;
    var PAD_BOTTOM = 6;
    function WaveCanvas({
      dataset,
      tracks,
      viewport,
      marks,
      selected,
      hoverRatio,
      clock,
      onZoom,
      onPan,
      onHover,
      onSelect
    }) {
      const stackRef = (0, import_react.useRef)(null);
      const canvasRefs = (0, import_react.useRef)(/* @__PURE__ */ new Map());
      const overlayRef = (0, import_react.useRef)(null);
      const dragRef = (0, import_react.useRef)();
      const [dragPx, setDragPx] = (0, import_react.useState)(0);
      const wheelRef = (0, import_react.useRef)();
      const sizeRef = (0, import_react.useRef)({ width: 0, height: 0 });
      const [measuredWidth, setMeasuredWidth] = (0, import_react.useState)(0);
      const totalHeight = tracks.length * (TRACK_HEIGHT + TRACK_GAP) - TRACK_GAP + AXIS_HEIGHT;
      const columns = (0, import_react.useMemo)(() => {
        const span = viewport.to - viewport.from || 1;
        const width = Math.max(1, measuredWidth);
        const fromIndex = Math.max(0, lowerBound(dataset.times, viewport.from) - 1);
        const toIndex = Math.min(dataset.times.length, lowerBound(dataset.times, viewport.to) + 2);
        return tracks.map((track) => {
          const perColumn = /* @__PURE__ */ new Map();
          let min = Infinity;
          let max = -Infinity;
          for (let i = fromIndex; i < toIndex; i += 1) {
            const value = track.values[i];
            if (!Number.isFinite(value)) continue;
            if (value < min) min = value;
            if (value > max) max = value;
            const column = Math.floor((dataset.times[i] - viewport.from) / span * width);
            if (column < 0 || column >= width) continue;
            const slot = perColumn.get(column);
            if (slot) {
              if (value < slot.min) slot.min = value;
              if (value > slot.max) slot.max = value;
            } else perColumn.set(column, { min: value, max: value });
          }
          if (!Number.isFinite(min) || !Number.isFinite(max)) {
            min = 0;
            max = 1;
          }
          if (min === max) {
            min -= 0.5;
            max += 0.5;
          }
          const pad = (max - min) * 0.06;
          return { track, perColumn, min: min - pad, max: max + pad };
        });
      }, [dataset, tracks, viewport, measuredWidth]);
      const drawTracks = (0, import_react.useCallback)(() => {
        const width = measuredWidth;
        if (!width) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        tracks.forEach((track, index) => {
          const canvas = canvasRefs.current.get(track.name);
          if (!canvas) return;
          const pixelWidth = Math.round(width * dpr);
          const pixelHeight = Math.round(TRACK_HEIGHT * dpr);
          if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
          if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, width, TRACK_HEIGHT);
          const data = columns[index];
          if (!data) return;
          const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
          const plotHeight = TRACK_HEIGHT - PAD_TOP - PAD_BOTTOM;
          const scale = (value) => PAD_TOP + plotHeight - (value - data.min) / (data.max - data.min) * plotHeight;
          ctx.strokeStyle = "rgba(110,133,120,.16)";
          ctx.lineWidth = 1;
          ctx.fillStyle = "#8fa89a";
          ctx.font = "10px Consolas, monospace";
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          for (const part of [0, 0.5, 1]) {
            const y = Math.round(PAD_TOP + plotHeight * part) + 0.5;
            ctx.beginPath();
            ctx.moveTo(PAD_LEFT, y);
            ctx.lineTo(width - PAD_RIGHT, y);
            ctx.stroke();
            const value = data.max - (data.max - data.min) * part;
            ctx.fillText(Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1), PAD_LEFT - 6, y);
          }
          ctx.fillStyle = track.color;
          const ordered = [...data.perColumn.entries()].sort((a, b) => a[0] - b[0]);
          for (const [column, range] of ordered) {
            const top = scale(range.max);
            const bottom = scale(range.min);
            ctx.fillRect(PAD_LEFT + column, top, 1, Math.max(1, bottom - top));
          }
          if (ordered.length > 1) {
            ctx.beginPath();
            let started = false;
            for (const [column, range] of ordered) {
              const mid = (scale(range.max) + scale(range.min)) / 2;
              const px = PAD_LEFT + column + 0.5;
              if (started) ctx.lineTo(px, mid);
              else {
                ctx.moveTo(px, mid);
                started = true;
              }
            }
            ctx.strokeStyle = track.color;
            ctx.lineWidth = 1.2;
            ctx.lineJoin = "round";
            ctx.stroke();
          }
          ctx.fillStyle = track.color;
          ctx.textAlign = "right";
          ctx.textBaseline = "top";
          ctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
          ctx.fillText(track.name, width - PAD_RIGHT - 2, PAD_TOP + 2);
        });
      }, [columns, measuredWidth, tracks]);
      const drawOverlay = (0, import_react.useCallback)(() => {
        const width = measuredWidth;
        const overlay = overlayRef.current;
        if (!width || !overlay) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(totalHeight * dpr);
        if (overlay.width !== pixelWidth) overlay.width = pixelWidth;
        if (overlay.height !== pixelHeight) overlay.height = pixelHeight;
        const ctx = overlay.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, totalHeight);
        const span = viewport.to - viewport.from || 1;
        const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
        const x = (seconds) => PAD_LEFT + (seconds - viewport.from) / span * plotWidth;
        const chartBottom = totalHeight - AXIS_HEIGHT;
        marks.forEach((mark, index) => {
          if (mark.end < viewport.from || mark.start > viewport.to) return;
          const left = Math.max(PAD_LEFT, x(mark.start));
          const right = Math.min(width - PAD_RIGHT, x(mark.end));
          const active = index === selected;
          const device = mark.cause === "device_associated";
          ctx.fillStyle = device ? `rgba(183,121,31,${active ? 0.16 : 0.07})` : `rgba(47,125,107,${active ? 0.16 : 0.07})`;
          ctx.fillRect(left, 0, Math.max(2, right - left), chartBottom);
          ctx.strokeStyle = device ? "#b7791f" : "#2f7d6b";
          ctx.lineWidth = active ? 1.8 : 1;
          ctx.setLineDash(mark.durationClass === "truncated" ? [3, 3] : mark.durationClass === "short" ? [6, 4] : []);
          ctx.strokeRect(left + 0.5, 0.5, Math.max(2, right - left) - 1, chartBottom - 1);
          ctx.setLineDash([]);
        });
        if (hoverRatio !== void 0) {
          const px = Math.round(PAD_LEFT + plotWidth * hoverRatio) + 0.5;
          ctx.strokeStyle = "rgba(110,133,120,.5)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, 0);
          ctx.lineTo(px, chartBottom);
          ctx.stroke();
          const time = viewport.from + span * hoverRatio;
          ctx.fillStyle = "#4f6a61";
          ctx.font = "10.5px Consolas, monospace";
          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.fillText(clock(time), Math.min(width - 70, px + 5), 2);
        }
        ctx.fillStyle = "#8fa89a";
        ctx.font = "10px Consolas, monospace";
        ctx.textBaseline = "alphabetic";
        for (const part of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
          const px = PAD_LEFT + plotWidth * part;
          ctx.textAlign = part === 0 ? "left" : part === 1 ? "right" : "center";
          ctx.fillText(clock(viewport.from + span * part), px, totalHeight - 8);
        }
      }, [clock, hoverRatio, marks, selected, totalHeight, viewport, measuredWidth]);
      (0, import_react.useEffect)(() => {
        const stack = stackRef.current;
        if (!stack) return;
        const measure = () => {
          sizeRef.current = { width: stack.clientWidth, height: stack.clientHeight };
          setMeasuredWidth(stack.clientWidth);
          drawTracks();
          drawOverlay();
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(stack);
        return () => observer.disconnect();
      }, [drawTracks, drawOverlay]);
      (0, import_react.useEffect)(() => {
        drawTracks();
        drawOverlay();
      }, [drawTracks, drawOverlay]);
      const ratioAt = (clientX) => {
        const stack = stackRef.current;
        if (!stack) return 0;
        const rect = stack.getBoundingClientRect();
        const plotWidth = Math.max(1, rect.width - PAD_LEFT - PAD_RIGHT);
        return Math.min(1, Math.max(0, (clientX - rect.left - PAD_LEFT) / plotWidth));
      };
      const markAt = (ratio) => {
        const time = viewport.from + (viewport.to - viewport.from) * ratio;
        const index = marks.findIndex((mark) => time >= mark.start && time <= mark.end);
        if (index >= 0) onSelect(index);
      };
      return /* @__PURE__ */ React.createElement(
        "div",
        {
          className: "wc-stack",
          ref: stackRef,
          style: { height: totalHeight },
          onWheel: (event) => {
            event.preventDefault();
            const factor = event.deltaY > 0 ? 1.25 : 0.8;
            const anchor = viewport.from + (viewport.to - viewport.from) * ratioAt(event.clientX);
            if (wheelRef.current) window.clearTimeout(wheelRef.current);
            wheelRef.current = window.setTimeout(() => onZoom(factor, anchor), 70);
          },
          onPointerDown: (event) => {
            dragRef.current = { x: event.clientX, from: viewport.from, to: viewport.to, moved: 0 };
            setDragPx(0);
            event.currentTarget.setPointerCapture(event.pointerId);
          },
          onPointerUp: (event) => {
            const drag = dragRef.current;
            dragRef.current = void 0;
            setDragPx(0);
            event.currentTarget.releasePointerCapture(event.pointerId);
            if (!drag) return;
            const rect = stackRef.current?.getBoundingClientRect();
            const plotWidth = Math.max(1, (rect?.width ?? 1) - PAD_LEFT - PAD_RIGHT);
            if (Math.abs(drag.moved) > 3) {
              const perPixel = (drag.to - drag.from) / plotWidth;
              onPan(-drag.moved * perPixel);
              return;
            }
            markAt(ratioAt(event.clientX));
          },
          onPointerMove: (event) => {
            const ratio = ratioAt(event.clientX);
            if (dragRef.current) {
              const moved = event.clientX - dragRef.current.x;
              dragRef.current.moved = moved;
              setDragPx(moved);
              return;
            }
            onHover(ratio);
          },
          onPointerLeave: () => {
            dragRef.current = void 0;
            onHover(void 0);
          }
        },
        /* @__PURE__ */ React.createElement("div", { className: "wc-tracks", style: dragPx ? { transform: `translateX(${dragPx}px)` } : void 0 }, tracks.map((track) => /* @__PURE__ */ React.createElement(
          "canvas",
          {
            key: track.name,
            className: "wc-track",
            style: { height: TRACK_HEIGHT, marginBottom: TRACK_GAP },
            ref: (node) => {
              if (node) canvasRefs.current.set(track.name, node);
              else canvasRefs.current.delete(track.name);
            }
          }
        ))),
        /* @__PURE__ */ React.createElement("canvas", { className: "wc-overlay", ref: overlayRef, style: dragPx ? { transform: `translateX(${dragPx}px)` } : void 0 })
      );
    }
    function OverviewStrip({ dataset, viewport, onSeek }) {
      const ref = (0, import_react.useRef)(null);
      const [width, setWidth] = (0, import_react.useState)(0);
      const seconds = dataset.duration || 1;
      (0, import_react.useEffect)(() => {
        const canvas = ref.current;
        if (!canvas) return;
        const measure = () => setWidth(canvas.clientWidth);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(canvas);
        return () => observer.disconnect();
      }, []);
      (0, import_react.useEffect)(() => {
        const canvas = ref.current;
        if (!canvas || !width) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const height = 56;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        const track = dataset.tracks[0];
        const columns = /* @__PURE__ */ new Map();
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < dataset.times.length; i += Math.max(1, Math.floor(dataset.times.length / (width * 2)))) {
          const value = track.values[i];
          if (!Number.isFinite(value)) continue;
          if (value < min) min = value;
          if (value > max) max = value;
          const column = Math.min(width - 1, Math.floor(dataset.times[i] / seconds * width));
          const slot = columns.get(column);
          if (slot) {
            if (value < slot.min) slot.min = value;
            if (value > slot.max) slot.max = value;
          } else columns.set(column, { min: value, max: value });
        }
        if (!Number.isFinite(min) || !Number.isFinite(max)) return;
        const pad = (max - min) * 0.08 || 1;
        min -= pad;
        max += pad;
        const scale = (value) => height - 6 - (value - min) / (max - min) * (height - 12);
        ctx.fillStyle = "rgba(47,125,107,.55)";
        for (const [column, range] of columns) {
          const top = scale(range.max);
          ctx.fillRect(column, top, 1, Math.max(1, scale(range.min) - top));
        }
        const left = viewport.from / seconds * width;
        const right = viewport.to / seconds * width;
        ctx.fillStyle = "rgba(47,125,107,.16)";
        ctx.fillRect(left, 0, Math.max(2, right - left), height);
        ctx.strokeStyle = "#2f7d6b";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(left + 0.5, 0.5, Math.max(2, right - left) - 1, height - 1);
      }, [dataset, seconds, viewport, width]);
      const seek = (clientX) => {
        const rect = ref.current?.getBoundingClientRect();
        if (!rect) return;
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        onSeek(ratio * seconds);
      };
      return /* @__PURE__ */ React.createElement("div", { className: "wc-overview" }, /* @__PURE__ */ React.createElement(
        "canvas",
        {
          ref,
          className: "wc-overview-canvas",
          onPointerDown: (event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            seek(event.clientX);
          },
          onPointerMove: (event) => {
            if (event.buttons === 1) seek(event.clientX);
          }
        }
      ), /* @__PURE__ */ React.createElement("span", { className: "wc-overview-label" }, "\u6574\u6BB5\u6982\u89C8 \xB7 \u70B9\u51FB\u6216\u62D6\u52A8\u5B9A\u4F4D"));
    }

    // src/WaveformStudio.tsx
    var TRACK_HEIGHT2 = 156;
    var TRACK_GAP2 = 18;
    var AXIS_HEIGHT2 = 26;
    var MIN_SPAN = 0.5;
    var viewportKey = (name, seconds) => `somnus-waveview:${name}:${Math.round(seconds)}`;
    function readViewport(dataset) {
      try {
        const raw = window.localStorage.getItem(viewportKey(dataset.name, dataset.duration));
        if (!raw) return void 0;
        const parsed = JSON.parse(raw);
        if (typeof parsed.from !== "number" || typeof parsed.to !== "number") return void 0;
        if (!(parsed.to > parsed.from) || parsed.from < 0) return void 0;
        return { from: parsed.from, to: Math.min(dataset.duration, parsed.to) };
      } catch {
        return void 0;
      }
    }
    function saveViewport(dataset, viewport) {
      try {
        window.localStorage.setItem(viewportKey(dataset.name, dataset.duration), JSON.stringify(viewport));
      } catch {
      }
    }
    var CLASS_LABEL = {
      complete: "\u5B8C\u6574 >10s",
      short: "\u226410s \u8F85\u52A9",
      truncated: "\u8FB9\u754C\u622A\u65AD"
    };
    function WaveformStudio() {
      const [dataset, setDataset] = (0, import_react2.useState)();
      const [hidden, setHidden] = (0, import_react2.useState)([]);
      const [order, setOrder] = (0, import_react2.useState)([]);
      const [viewport, setViewport] = (0, import_react2.useState)({ from: 0, to: 60 });
      const [marks, setMarks] = (0, import_react2.useState)([]);
      const [markSource, setMarkSource] = (0, import_react2.useState)("");
      const [selected, setSelected] = (0, import_react2.useState)(-1);
      const [busy, setBusy] = (0, import_react2.useState)("");
      const [error, setError] = (0, import_react2.useState)("");
      const [notice, setNotice] = (0, import_react2.useState)("");
      const [dragging, setDragging] = (0, import_react2.useState)(false);
      const [hover, setHover] = (0, import_react2.useState)();
      const [fullscreen, setFullscreen] = (0, import_react2.useState)(false);
      const [plotWidth, setPlotWidth] = (0, import_react2.useState)(1e3);
      const canvasRef = (0, import_react2.useRef)(null);
      const csvRef = (0, import_react2.useRef)(null);
      const markRef = (0, import_react2.useRef)(null);
      const plotRef = (0, import_react2.useRef)(null);
      const dragRef = (0, import_react2.useRef)();
      (0, import_react2.useEffect)(() => {
        const node = canvasRef.current;
        if (!node) return;
        const observer = new ResizeObserver((entries) => {
          for (const entry of entries) setPlotWidth(Math.max(360, Math.round(entry.contentRect.width)));
        });
        observer.observe(node);
        return () => observer.disconnect();
      }, []);
      const duration = dataset?.duration ?? 0;
      const clock = (0, import_react2.useMemo)(() => makeClock(dataset?.start), [dataset?.start]);
      const shown = (0, import_react2.useMemo)(() => {
        const tracks = dataset?.tracks ?? [];
        const ordered = order.length ? order.map((name) => tracks.find((track) => track.name === name)).filter((track) => Boolean(track)) : tracks;
        const rest = tracks.filter((track) => !ordered.some((item) => item.name === track.name));
        return [...ordered, ...rest].filter((track) => !hidden.includes(track.name));
      }, [dataset, hidden, order]);
      const importCsv = (0, import_react2.useCallback)(async (file) => {
        setBusy("import");
        setError("");
        setNotice("");
        setMarks([]);
        setMarkSource("");
        setSelected(-1);
        try {
          const parsed = await readDataset(file, (text) => setNotice(text));
          const data = parsed.dataset;
          setDataset(data);
          setHidden([]);
          setOrder(data.tracks.map((track) => track.name));
          const saved = readViewport(data);
          setViewport(saved ?? { from: 0, to: data.duration || 60 });
          setNotice(`${data.name} \xB7 ${data.duration.toFixed(1)} \u79D2 \xB7 ${data.tracks.length} \u4E2A\u901A\u9053 \xB7 ${parsed.rows} \u884C / ${(parsed.milliseconds / 1e3).toFixed(1)} s \u89E3\u6790`);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u89E3\u6790 CSV \u5931\u8D25");
          setDataset(void 0);
        } finally {
          setBusy("");
        }
      }, []);
      const importMarks = (0, import_react2.useCallback)(async (file) => {
        try {
          const parsed = parseMarks(await file.text());
          setMarks(parsed);
          setMarkSource(file.name);
          setSelected(parsed.length ? 0 : -1);
          setError("");
          setNotice(parsed.length ? `\u5DF2\u53E0\u52A0 ${parsed.length} \u4E2A\u4E8B\u4EF6\uFF08${file.name}\uFF09` : "\u8BE5\u6587\u4EF6\u91CC\u6CA1\u6709\u53EF\u8BC6\u522B\u7684\u4E8B\u4EF6\u884C");
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "\u8BFB\u53D6\u4E8B\u4EF6\u6587\u4EF6\u5931\u8D25");
        }
      }, []);
      const plotLeft = 64;
      const plotRight = Math.max(plotLeft + 120, plotWidth - 8);
      const chart = (0, import_react2.useMemo)(() => {
        if (!dataset || !shown.length) return void 0;
        const span = viewport.to - viewport.from || 1;
        const width = plotRight - plotLeft;
        const fromIndex = Math.max(0, lowerBound(dataset.times, viewport.from) - 1);
        const toIndex = Math.min(dataset.times.length, lowerBound(dataset.times, viewport.to) + 2);
        const height = shown.length * (TRACK_HEIGHT2 + TRACK_GAP2) - TRACK_GAP2 + AXIS_HEIGHT2;
        const x = (value) => plotLeft + (value - viewport.from) / span * width;
        const tracksView = shown.map((track) => {
          const index = dataset.tracks.indexOf(track);
          const perColumn = /* @__PURE__ */ new Map();
          let min = Infinity;
          let max = -Infinity;
          let count = 0;
          for (let i = fromIndex; i < toIndex; i += 1) {
            const value = track.values[i];
            if (!Number.isFinite(value)) continue;
            if (value < min) min = value;
            if (value > max) max = value;
            count += 1;
            const column = Math.round((dataset.times[i] - viewport.from) / span * width);
            const current2 = perColumn.get(column);
            if (current2) {
              if (value < current2.min) current2.min = value;
              if (value > current2.max) current2.max = value;
            } else perColumn.set(column, { min: value, max: value });
          }
          if (!Number.isFinite(min) || !Number.isFinite(max)) {
            min = 0;
            max = 1;
          }
          if (min === max) {
            min -= 0.5;
            max += 0.5;
          }
          const pad = (max - min) * 0.08;
          min -= pad;
          max += pad;
          const top = shown.indexOf(track) * (TRACK_HEIGHT2 + TRACK_GAP2);
          const y = (value) => top + TRACK_HEIGHT2 - (value - min) / (max - min) * TRACK_HEIGHT2;
          const sparse = count < width * 2;
          let path = "";
          if (sparse) {
            let pen = false;
            for (let i = fromIndex; i < toIndex; i += 1) {
              const value = track.values[i];
              if (!Number.isFinite(value)) {
                pen = false;
                continue;
              }
              path += `${pen ? " L" : " M"}${x(dataset.times[i]).toFixed(2)},${y(value).toFixed(2)}`;
              pen = true;
            }
          }
          return {
            name: track.name,
            color: track.color,
            top,
            y,
            path,
            bars: sparse ? [] : [...perColumn.entries()].map(([column, range]) => ({
              x: plotLeft + column,
              top: y(range.max),
              bottom: y(range.min)
            })),
            ticks: [0, 0.5, 1].map((part) => ({
              value: max - (max - min) * part,
              y: top + TRACK_HEIGHT2 * part
            })),
            index
          };
        });
        return { x, tracks: tracksView, height };
      }, [dataset, shown, viewport]);
      const zoom = (0, import_react2.useCallback)((factor, anchor) => {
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
      const pan = (0, import_react2.useCallback)((delta) => {
        const span = viewport.to - viewport.from;
        let from = viewport.from + delta;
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
      const focusMark = (0, import_react2.useCallback)((index) => {
        setSelected(index);
        const mark = marks[index];
        if (!mark) return;
        const margin = Math.max(3, (mark.end - mark.start) * 1.5);
        setViewport({ from: Math.max(0, mark.start - margin), to: Math.min(duration, mark.end + margin) });
      }, [duration, marks]);
      (0, import_react2.useEffect)(() => {
        if (dataset) saveViewport(dataset, viewport);
      }, [dataset, viewport]);
      const current = selected >= 0 ? marks[selected] : void 0;
      const legend = (0, import_react2.useMemo)(() => {
        const counts = /* @__PURE__ */ new Map();
        for (const mark of marks) counts.set(mark.durationClass || "unknown", (counts.get(mark.durationClass || "unknown") ?? 0) + 1);
        return counts;
      }, [marks]);
      return /* @__PURE__ */ React.createElement(
        "div",
        {
          className: "waveform-studio",
          "data-full": fullscreen ? "true" : void 0,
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
            if (/event|review|事件|标记/.test(file.name)) void importMarks(file);
            else void importCsv(file);
          }
        },
        /* @__PURE__ */ React.createElement("header", { className: "ws-head" }, /* @__PURE__ */ React.createElement("div", { className: "ws-title" }, /* @__PURE__ */ React.createElement("h1", null, "CSV \u6570\u636E\u53EF\u89C6\u5316"), /* @__PURE__ */ React.createElement("p", null, "\u5168\u5206\u8FA8\u7387\u6CE2\u5F62 \xB7 \u53E0\u52A0 Detector \u4E8B\u4EF6 \xB7 \u5DE5\u7A0B\u6CE2\u5F62\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E")), /* @__PURE__ */ React.createElement("div", { className: "ws-actions" }, /* @__PURE__ */ React.createElement(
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
          busy === "import" ? "\u89E3\u6790\u4E2D\u2026" : "\u5BFC\u5165 CSV"
        ), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn", onClick: () => markRef.current?.click() }, "\u53E0\u52A0\u4E8B\u4EF6\u8868"))),
        error && /* @__PURE__ */ React.createElement("p", { className: "ws-error", role: "alert" }, error),
        !error && notice && /* @__PURE__ */ React.createElement("p", { className: "ws-notice", role: "status" }, notice),
        /* @__PURE__ */ React.createElement("div", { className: "ws-body" }, /* @__PURE__ */ React.createElement("section", { className: "ws-main" }, /* @__PURE__ */ React.createElement("div", { className: "ws-toolbar" }, /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "ws-btn small",
            disabled: !dataset,
            onClick: () => setViewport({ from: 0, to: duration || 60 })
          },
          "\u5168\u89C8"
        ), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", disabled: !dataset, onClick: () => zoom(0.5) }, "\u653E\u5927"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", disabled: !dataset, onClick: () => zoom(2) }, "\u7F29\u5C0F"), /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "ws-btn small",
            disabled: !dataset,
            onClick: () => pan(-(viewport.to - viewport.from) * 0.3)
          },
          "\u2190"
        ), /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "ws-btn small",
            disabled: !dataset,
            onClick: () => pan((viewport.to - viewport.from) * 0.3)
          },
          "\u2192"
        ), /* @__PURE__ */ React.createElement("span", { className: "ws-span" }, clock(viewport.from), " \u2013 ", clock(viewport.to), "\uFF08", (viewport.to - viewport.from).toFixed(1), " s\uFF09"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "ws-btn small", onClick: () => setFullscreen((value) => !value) }, fullscreen ? "\u9000\u51FA\u5168\u5C4F" : "\u5168\u5C4F\u770B\u56FE"), markSource && /* @__PURE__ */ React.createElement("span", { className: "ws-badge" }, "\u4E8B\u4EF6\u6E90\uFF1A", markSource, "\uFF08", marks.length, "\uFF09")), dataset && /* @__PURE__ */ React.createElement("div", { className: "ws-channels" }, dataset.tracks.map((track, index) => {
          const off = hidden.includes(track.name);
          return /* @__PURE__ */ React.createElement(
            "button",
            {
              key: track.name,
              type: "button",
              className: "ws-channel",
              "data-off": off ? "true" : void 0,
              draggable: true,
              onClick: () => setHidden((prev) => off ? prev.filter((name) => name !== track.name) : [...prev, track.name]),
              onDragStart: (event) => {
                event.dataTransfer.setData("text/plain", track.name);
                event.dataTransfer.effectAllowed = "move";
              },
              onDragOver: (event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
              },
              onDrop: (event) => {
                event.preventDefault();
                const dragged = event.dataTransfer.getData("text/plain");
                if (!dragged || dragged === track.name) return;
                setOrder((prev) => {
                  const base = prev.length ? [...prev] : (dataset?.tracks ?? []).map((item) => item.name);
                  const from = base.indexOf(dragged);
                  const to = base.indexOf(track.name);
                  if (from < 0 || to < 0) return base;
                  base.splice(from, 1);
                  base.splice(to, 0, dragged);
                  return base;
                });
              },
              title: off ? "\u70B9\u51FB\u663E\u793A\uFF1B\u62D6\u52A8\u53EF\u6392\u5E8F" : "\u70B9\u51FB\u9690\u85CF\uFF1B\u62D6\u52A8\u53EF\u6392\u5E8F"
            },
            /* @__PURE__ */ React.createElement("i", { style: { background: COLORS[index % COLORS.length] } }),
            track.name
          );
        })), dataset && /* @__PURE__ */ React.createElement(
          OverviewStrip,
          {
            dataset,
            viewport,
            onSeek: (center) => {
              const span = viewport.to - viewport.from;
              const half = span / 2;
              const from = Math.max(0, Math.min(duration - span, center - half));
              setViewport({ from, to: from + span });
            }
          }
        ), /* @__PURE__ */ React.createElement("div", { className: "ws-canvas", ref: canvasRef }, !dataset && /* @__PURE__ */ React.createElement("div", { className: "ws-empty" }, /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 24 24", width: "26", height: "26", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M2 13h3l2-6 3 12 2.5-8 2 4h2.5l2-3h3" })), /* @__PURE__ */ React.createElement("b", null, "\u628A CSV \u62D6\u8FDB\u6765\uFF0C\u6216\u70B9\u300C\u5BFC\u5165 CSV\u300D"), /* @__PURE__ */ React.createElement("span", null, "\u6309\u539F\u59CB\u91C7\u6837\u5168\u5206\u8FA8\u7387\u7ED8\u5236\uFF08\u4E0E Detector \u540C\u4E00\u5957\u65F6\u57FA\uFF09\uFF1B\u6EDA\u8F6E\u7F29\u653E\u3001\u62D6\u52A8\u5E73\u79FB")), dataset && shown.length > 0 && /* @__PURE__ */ React.createElement(
          WaveCanvas,
          {
            dataset,
            tracks: shown,
            viewport,
            marks,
            selected,
            hoverRatio: hover?.ratio,
            clock,
            onZoom: zoom,
            onPan: pan,
            onHover: (ratio) => setHover(ratio === void 0 ? void 0 : {
              ratio,
              time: viewport.from + (viewport.to - viewport.from) * ratio
            }),
            onSelect: focusMark
          }
        )), /* @__PURE__ */ React.createElement("div", { className: "ws-list-head" }, /* @__PURE__ */ React.createElement("h2", null, "\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", { className: "ws-legend" }, [...legend.entries()].map(([key, count]) => /* @__PURE__ */ React.createElement("em", { key, className: "ws-chip ws-chip-" + (key || "unknown") }, CLASS_LABEL[key] ?? key, " ", count)), marks.length === 0 && /* @__PURE__ */ React.createElement("em", { className: "ws-chip" }, "\u672A\u53E0\u52A0"))), /* @__PURE__ */ React.createElement("div", { className: "ws-list" }, !marks.length && /* @__PURE__ */ React.createElement("p", { className: "ws-list-empty" }, "\u70B9\u300C\u53E0\u52A0\u4E8B\u4EF6\u8868\u300D\u8BFB\u5165 Detector \u7684 ", /* @__PURE__ */ React.createElement("code", null, "reviewed_events.csv"), "\u3002"), marks.map((mark, index) => /* @__PURE__ */ React.createElement(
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
        )))), /* @__PURE__ */ React.createElement("aside", { className: "ws-panel", "aria-label": "\u4E8B\u4EF6\u8BE6\u60C5" }, !current && /* @__PURE__ */ React.createElement("div", { className: "ws-panel-empty" }, /* @__PURE__ */ React.createElement("b", null, "\u672A\u9009\u62E9\u4E8B\u4EF6"), /* @__PURE__ */ React.createElement("span", null, "\u70B9\u753B\u5E03\u4E0A\u7684\u8272\u5757\u6216\u4E0B\u65B9\u5217\u8868\u91CC\u7684\u4EFB\u610F\u4E00\u6761\uFF0C\u56FE\u4F1A\u8DF3\u5230\u8BE5\u6BB5\u5E76\u663E\u793A\u5B57\u6BB5\u3002")), current && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "ws-panel-head" }, /* @__PURE__ */ React.createElement("h2", null, current.type === "near_absent" ? "\u6C14\u6D41\u8FD1\u4E4E\u6D88\u5931" : current.type === "reduced" ? "\u6C14\u6D41\u51CF\u5F31" : current.type), /* @__PURE__ */ React.createElement("p", null, current.raw.candidate_id ?? "\u2014")), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u8D77\u70B9"), /* @__PURE__ */ React.createElement("dd", null, current.start.toFixed(2), " s \xB7 ", clock(current.start))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u7EC8\u70B9"), /* @__PURE__ */ React.createElement("dd", null, current.end.toFixed(2), " s \xB7 ", clock(current.end))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F"), /* @__PURE__ */ React.createElement("dd", null, current.duration.toFixed(1), " s")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u65F6\u957F\u5206\u7C7B"), /* @__PURE__ */ React.createElement("dd", null, CLASS_LABEL[current.durationClass] ?? current.durationClass ?? "\u2014")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, "\u5F52\u56E0"), /* @__PURE__ */ React.createElement("dd", null, current.cause === "device_associated" ? "device_associated\uFF08\u4F34\u968F\u8BBE\u5907\u53D8\u5316\uFF09" : current.cause || "\u2014"))), current.flags.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u53EF\u6838\u67E5\u6807\u8BB0"), /* @__PURE__ */ React.createElement("div", { className: "ws-flags" }, current.flags.map((flag) => /* @__PURE__ */ React.createElement("span", { key: flag, className: "ws-flag" }, flag)))), /* @__PURE__ */ React.createElement("div", { className: "ws-group" }, /* @__PURE__ */ React.createElement("h3", null, "\u5176\u4F59\u5B57\u6BB5"), /* @__PURE__ */ React.createElement("dl", { className: "ws-kv" }, Object.entries(current.raw).filter(([key]) => !["type", "start_s", "end_s", "duration_s", "duration_class", "cause", "candidate_id", "quality_flags", "review_flags"].includes(key)).filter(([, value]) => value !== "").slice(0, 14).map(([key, value]) => /* @__PURE__ */ React.createElement("div", { key }, /* @__PURE__ */ React.createElement("dt", null, key), /* @__PURE__ */ React.createElement("dd", null, value)))))), /* @__PURE__ */ React.createElement("p", { className: "ws-foot" }, "\u68C0\u6D4B\u4E0E\u7ED3\u8BBA\u6765\u81EA Detector V31\uFF1B\u672C\u5DE5\u5177\u53EA\u8D1F\u8D23\u753B\u56FE\u4E0E\u53E0\u52A0\u6807\u8BB0\uFF0C\u4E0D\u4F5C\u8BCA\u65AD\u4F9D\u636E\u3002")))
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
    }`;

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
