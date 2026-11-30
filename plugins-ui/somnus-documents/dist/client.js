/**
 * Somnus 文档插件客户端模块。
 * 由 build.mjs 自动生成，请勿手改；重新构建：node build.mjs
 *
 * 渲染代码来自仓库 plugins-ui/somnus-documents/src：
 *   entry.tsx → NativeDocumentLibrary.tsx（三栏文档管理器）
 *   documentBridge 从 page_design/frontend/src/documents/documentLibraryBridge 打包进来
 */
window.__ModuleLoader__.load({
  id: '@local/somnus-documents',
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

    // src/NativeDocumentLibrary.tsx
    var import_react = require("react");

    // ../../page_design/frontend/src/documents/documentLibraryBridge.ts
    var personalDocumentsChangedEvent = "somnus:personal-documents-changed";
    var api = "/api/assistant/documents";
    var importAccept = ".pdf,.docx,.docm,.xlsx,.xlsm,.png,.jpg,.jpeg,.gif,.webp,.txt,.md,.markdown,.log,.json,.yaml,.yml,.csv,.tsv,.py,.js,.mjs,.ts,.tsx,.jsx,.java,.c,.cpp,.h,.go,.rs,.sql,.sh,.bat,.ps1,.ini,.toml,.conf,.html,.htm,.xml";
    var maxFile = 10 * 1024 * 1024;
    var maxImport = 40 * 1024 * 1024;
    async function request(path, init) {
      const bridge = window.somnusApi;
      if (bridge) {
        const response2 = await bridge.request(api + path, {
          method: init?.method,
          headers: { "Content-Type": "application/json" },
          body: init?.body
        });
        const text = new TextDecoder().decode(response2.body);
        let body2;
        try {
          body2 = text ? JSON.parse(text) : {};
        } catch {
          throw new Error("\u6587\u6863\u670D\u52A1\u8FD4\u56DE\u4E86\u65E0\u6548\u6570\u636E");
        }
        if (response2.status < 200 || response2.status >= 300) {
          throw new Error(body2?.error?.message || body2?.error || `\u6587\u6863\u64CD\u4F5C\u5931\u8D25\uFF08${response2.status}\uFF09`);
        }
        return body2;
      }
      const response = await fetch(api + path, {
        ...init,
        headers: { "Content-Type": "application/json" }
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error?.message || `\u6587\u6863\u64CD\u4F5C\u5931\u8D25\uFF08${response.status}\uFF09`);
      return body;
    }
    function encode(value) {
      return encodeURIComponent(value);
    }
    function toBase64(buffer) {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let index = 0; index < bytes.length; index += 32768) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
      }
      return btoa(binary);
    }
    function chooseFiles() {
      return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        input.accept = importAccept;
        input.style.display = "none";
        input.addEventListener("change", () => {
          const files = Array.from(input.files || []);
          input.remove();
          resolve(files);
        });
        input.addEventListener("cancel", () => {
          input.remove();
          resolve([]);
        });
        document.body.append(input);
        input.click();
      });
    }
    var httpBridge = {
      list: (scope, folder = "") => request(`?scope=${encode(scope)}&folder=${encode(folder)}`),
      createFolder: (folder, name) => request("/folder", {
        method: "POST",
        body: JSON.stringify({ folder, name })
      }),
      createFile: (folder, name, content = "") => request("/file", {
        method: "POST",
        body: JSON.stringify({ folder, name, content })
      }),
      deleteEntry: (path) => request("/delete", {
        method: "POST",
        body: JSON.stringify({ path })
      }),
      async importFiles(folder, dropped) {
        const files = dropped ? Array.from(dropped) : await chooseFiles();
        if (!files.length) return request(`?scope=private&folder=${encode(folder)}`);
        let total = 0;
        const prepared = [];
        for (const file of files) {
          if (file.size > maxFile) throw new Error(`\u201C${file.name}\u201D\u8D85\u8FC7 10 MiB \u9650\u5236\u3002`);
          total += file.size;
          if (total > maxImport) throw new Error("\u6BCF\u6B21\u6700\u591A\u5BFC\u5165 40 MiB \u6587\u6863\u3002");
          prepared.push({ name: file.name, dataBase64: toBase64(await file.arrayBuffer()) });
        }
        return request("/import", {
          method: "POST",
          body: JSON.stringify({ folder, files: prepared })
        });
      },
      async readFile(scope, path) {
        return request(`/read?scope=${encode(scope)}&path=${encode(path)}`);
      },
      async openFile(scope, path) {
        const file = await httpBridge.readFile(scope, path);
        const bytes = Uint8Array.from(atob(file.dataBase64), (char) => char.charCodeAt(0));
        const href = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.download = file.name;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(href), 3e4);
      }
    };
    var fallback;
    function documentBridge() {
      const native = window.somnusDocuments;
      if (native) return native;
      fallback ?? (fallback = httpBridge);
      return fallback;
    }

    // ../../page_design/frontend/src/shared/errors.mjs
    function describeError(error, fallback2 = "\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5") {
      if (!error) return fallback2;
      const text = typeof error === "string" ? error : error.message || fallback2;
      const code = typeof error === "object" ? error.code : "";
      const message = String(text).replace(/DeepSeek Harness|\bDSH\b/g, "\u539F\u751F\u8FD0\u884C\u73AF\u5883");
      return code ? `${message}\uFF08${code}\uFF09` : message;
    }

    // src/native-documents.css
    var native_documents_default = `/*
     * Somnus \u6587\u6863\u63D2\u4EF6\u6837\u5F0F\u3002
     *
     * \u5E03\u5C40\u539F\u5219\uFF1A\u672C\u63D2\u4EF6\u6E32\u67D3\u7684\u662F\u300C\u5916\u58F3\u91CC\u7684\u4E00\u4E2A\u9875\u9762\u300D\uFF0C\u4E0D\u662F\u72EC\u7ACB\u5E94\u7528\u3002
     *   - \u6839\u8282\u70B9\u900F\u660E\u80CC\u666F\u3001\u6CBF\u7528\u5916\u58F3\u7684\u5185\u5BB9\u533A\u5185\u8FB9\u8DDD\uFF1B\u4E0D\u753B\u81EA\u5DF1\u7684\u54C1\u724C\u680F/\u9876\u680F/\u9762\u5305\u5C51\u3002
     *   - \u4E09\u5217\uFF08\u7A7A\u95F4\u4E0E\u76EE\u5F55 / \u6587\u4EF6\u5217\u8868 / \u8BE6\u60C5\u9884\u89C8\uFF09\u5171\u7528**\u4E00\u4E2A**\u9762\u677F\uFF1A\u4E00\u5C42\u767D\u5E95\u3001
     *     \u4E00\u4E2A\u5706\u89D2\u3001\u4E00\u6761\u8FB9\u6846\uFF0C\u5217\u4E4B\u95F4\u53EA\u6709 1px \u5206\u9694\u7EBF\uFF0C\u6CA1\u6709\u72EC\u7ACB\u6D6E\u5361\u548C\u9634\u5F71\u3002
     * \u914D\u8272\u6CBF\u7528 Somnus \u54C1\u724C\u7EFF\uFF08--sd-teal #2F7D6B\uFF0C\u6697\u8272 #86CDBD\uFF09\u3002
     */

    .sd-documents {
      /* ---- tokens ---- */
      --sd-bg: transparent;
      --sd-surface: #ffffff;
      --sd-surface-2: #f6fbf8;
      --sd-surface-3: #eef6f1;
      --sd-border: #dfede5;
      --sd-border-strong: #c4dacc;
      --sd-text: #173a2e;
      --sd-text-soft: #4f6a61;
      --sd-muted: #6e8578;
      --sd-faint: #8fa89a;
      --sd-teal: #2f7d6b;
      --sd-teal-deep: #1f5d4e;
      --sd-teal-soft: #ddefe4;
      --sd-teal-wash: rgba(47, 125, 107, 0.09);
      --sd-red: #c0392b;
      --sd-amber: #b7791f;
      --sd-radius: 12px;
      --sd-row: 44px;

      /* \u6587\u4EF6\u7C7B\u578B\u8272\uFF08FileIcon \u7528 var(--sd-<tone>) \u53D6\u8272\uFF0CTypeBadge \u7528 --sd-tone\uFF09 */
      --sd-pdf: #c0392b;
      --sd-xls: #1e7a4f;
      --sd-csv: #1e7a4f;
      --sd-doc: #1f5fa8;
      --sd-md: #2f7d6b;
      --sd-txt: #2f7d6b;
      --sd-img: #7a4fb5;
      --sd-code: #4a6fa5;
      --sd-folder: #8a7b3f;

      box-sizing: border-box;
      height: 100%;
      min-height: 0;
      padding: 24px;
      padding-inline-start: max(24px, var(--dsh-frame-leading-clearance, 0px));
      background: var(--sd-bg);
      color: var(--sd-text);
      font: 13px/1.55 "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    .sd-documents[data-dark='true'] {
      --sd-surface: #1a251f;
      --sd-surface-2: #1e2b24;
      --sd-surface-3: #24342b;
      --sd-border: #2c3a33;
      --sd-border-strong: #45594e;
      --sd-text: #e8efea;
      --sd-text-soft: #a8b9ae;
      --sd-muted: #8fa89a;
      --sd-faint: #6e8578;
      --sd-teal: #86cdbd;
      --sd-teal-deep: #a1decf;
      --sd-teal-soft: #24342b;
      --sd-teal-wash: rgba(134, 205, 189, 0.12);
      --sd-red: #f08a7c;
      --sd-amber: #e0b155;
    }

    .sd-documents *,
    .sd-documents *::before,
    .sd-documents *::after,
    .sd-dialog *,
    .sd-dialog *::before,
    .sd-dialog *::after { box-sizing: border-box; }

    .sd-documents button,
    .sd-documents input,
    .sd-documents select,
    .sd-dialog button,
    .sd-dialog input,
    .sd-dialog textarea { font: inherit; color: inherit; }
    .sd-documents button,
    .sd-dialog button { cursor: pointer; }
    .sd-documents :focus-visible,
    .sd-dialog :focus-visible { outline: 2px solid var(--sd-teal); outline-offset: 2px; }
    .sd-documents svg { display: block; }
    .sd-icon { width: 16px; height: 16px; flex: none; }

    /* ---------- \u5355\u9762\u677F\u9AA8\u67B6 -------------------------------------------------- */
    .sd-documents .sd-panel {
      display: grid;
      grid-template-columns: 208px minmax(0, 1fr);
      height: 100%;
      min-height: 0;
      overflow: hidden;
      border: 1px solid var(--sd-border);
      border-radius: var(--sd-radius);
      background: var(--sd-surface);
    }
    .sd-documents .sd-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    .sd-documents .sd-workspace {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 336px;
      flex: 1;
      min-height: 0;
    }

    /* ---------- \u5DE6\u5217\uFF1A\u7A7A\u95F4 + \u76EE\u5F55\u6811 ---------------------------------------- */
    .sd-documents .sd-rail {
      display: flex;
      flex-direction: column;
      min-height: 0;
      border-right: 1px solid var(--sd-border);
      background: var(--sd-surface-2);
    }
    .sd-documents .sd-rail-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 12px; }
    .sd-documents .sd-rail-label {
      padding: 4px 10px 8px;
      color: var(--sd-faint);
      font-size: 10.5px;
      letter-spacing: 0.1em;
    }
    .sd-documents .sd-rail-item {
      display: flex;
      align-items: center;
      gap: 9px;
      width: 100%;
      margin-bottom: 2px;
      padding: 8px 10px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: var(--sd-text-soft);
      font-size: 12.5px;
      text-align: left;
    }
    .sd-documents .sd-rail-item:hover { background: var(--sd-surface-3); color: var(--sd-text); }
    .sd-documents .sd-rail-item.active {
      background: var(--sd-teal-soft);
      color: var(--sd-teal-deep);
      font-weight: 600;
    }
    .sd-documents .sd-rail-item .sd-icon { width: 16px; height: 16px; }
    .sd-documents .sd-count {
      margin-left: auto;
      color: var(--sd-muted);
      font-size: 11px;
      font-weight: 400;
      font-variant-numeric: tabular-nums;
    }
    .sd-documents .sd-ro {
      margin-left: auto;
      padding: 1px 6px;
      border-radius: 5px;
      background: var(--sd-surface-3);
      color: var(--sd-muted);
      font-size: 10px;
    }
    .sd-documents .sd-rail-sep { height: 1px; margin: 12px 10px; background: var(--sd-border); }
    .sd-documents .sd-rail-foot {
      margin: 14px 6px 0;
      color: var(--sd-faint);
      font-size: 10.5px;
      line-height: 1.6;
    }

    .sd-documents .sd-tree { display: flex; flex-direction: column; gap: 1px; }
    .sd-documents .sd-tree-node-wrap[data-depth='1'] { padding-left: 12px; }
    .sd-documents .sd-tree-node-wrap[data-depth='2'] { padding-left: 24px; }
    .sd-documents .sd-tree-node-wrap[data-depth='3'] { padding-left: 36px; }
    .sd-documents .sd-tree-node-wrap[data-depth='4'] { padding-left: 48px; }
    .sd-documents .sd-tree-node {
      display: flex;
      align-items: center;
      gap: 6px;
      width: 100%;
      padding: 7px 9px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--sd-text-soft);
      font-size: 12px;
      text-align: left;
    }
    .sd-documents .sd-tree-node:hover { background: var(--sd-surface-3); }
    .sd-documents .sd-tree-node.active { background: var(--sd-teal-soft); color: var(--sd-teal-deep); font-weight: 600; }
    .sd-documents .sd-tree-node .sd-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sd-documents .sd-folder-ic { width: 14px; height: 14px; flex: none; color: var(--sd-muted); }
    .sd-documents .sd-twisty-btn { display: flex; width: 14px; height: 14px; align-items: center; }
    .sd-documents .sd-twisty { color: var(--sd-faint); transition: transform 0.14s ease; }
    .sd-documents .sd-twisty[data-open='true'] { transform: rotate(90deg); }

    /* ---------- \u4E2D\u5217\uFF1A\u6807\u9898 + \u5DE5\u5177\u6761 + \u5217\u8868 --------------------------------- */
    .sd-documents .sd-list {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      border-right: 1px solid var(--sd-border);
    }
    .sd-documents .sd-panel-head {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      flex-wrap: wrap;
      padding: 16px 18px 12px;
      border-bottom: 1px solid var(--sd-border);
    }
    .sd-documents .sd-heading { min-width: 0; flex: 1 1 200px; }
    .sd-documents .sd-heading h1 {
      margin: 0;
      color: var(--sd-text);
      font-size: 17px;
      font-weight: 650;
      letter-spacing: -0.15px;
    }
    .sd-documents .sd-sub {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
      margin: 3px 0 0;
      color: var(--sd-muted);
      font-size: 11.5px;
    }
    .sd-documents .sd-dot { width: 3px; height: 3px; border-radius: 50%; background: var(--sd-faint); }
    .sd-documents .sd-toolbar {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .sd-documents .sd-search {
      display: flex;
      align-items: center;
      gap: 6px;
      height: 32px;
      padding: 0 10px;
      border: 1px solid var(--sd-border-strong);
      border-radius: 8px;
      background: var(--sd-surface);
      color: var(--sd-faint);
    }
    .sd-documents .sd-search input {
      width: 150px;
      border: 0;
      background: transparent;
      color: var(--sd-text);
      font-size: 12.5px;
      outline: none;
    }
    .sd-documents .sd-search input::placeholder { color: var(--sd-faint); }

    .sd-documents .sd-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 32px;
      padding: 0 11px;
      border: 1px solid var(--sd-border-strong);
      border-radius: 8px;
      background: var(--sd-surface);
      color: var(--sd-text-soft);
      font-size: 12.5px;
      white-space: nowrap;
    }
    .sd-documents .sd-btn:hover:not(:disabled) { border-color: var(--sd-teal); color: var(--sd-teal-deep); }
    .sd-documents .sd-btn:disabled { opacity: 0.45; cursor: default; }
    .sd-documents .sd-btn.primary {
      border-color: var(--sd-teal);
      background: var(--sd-teal);
      color: #fff;
      font-weight: 600;
    }
    .sd-documents .sd-btn.primary:hover:not(:disabled) { background: var(--sd-teal-deep); border-color: var(--sd-teal-deep); color: #fff; }
    .sd-documents .sd-icon-btn {
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      flex: none;
      border: 1px solid var(--sd-border-strong);
      border-radius: 8px;
      background: var(--sd-surface);
      color: var(--sd-text-soft);
    }
    /* \u684C\u9762\u7AEF\u5916\u58F3\u5DF2\u6709\u4FA7\u680F\uFF0C\u8FD9\u91CC\u7684\u62BD\u5C49\u5F00\u5173\u53EA\u5728\u7A84\u5C4F\u51FA\u73B0 */
    .sd-documents .sd-nav-toggle { display: none; }

    .sd-documents .sd-error {
      margin: 10px 18px 0;
      padding: 8px 12px;
      border-radius: 8px;
      background: var(--sd-teal-wash);
      color: var(--sd-red);
      font-size: 12.5px;
    }
    .sd-documents .sd-error button { margin-left: 6px; border: 0; background: none; color: var(--sd-teal-deep); text-decoration: underline; }

    /* ---------- \u5217\u8868 -------------------------------------------------------- */
    .sd-documents .sd-listing {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .sd-documents .sd-listing-head {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 18px;
      border-bottom: 1px solid var(--sd-border);
    }
    .sd-documents .sd-listing-head h2 {
      margin: 0;
      color: var(--sd-muted);
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.04em;
    }
    .sd-documents .sd-listing-tools { display: flex; align-items: center; gap: 8px; margin-left: auto; }
    .sd-documents .sd-cap { color: var(--sd-faint); font-size: 11px; font-variant-numeric: tabular-nums; }
    .sd-documents .sd-segments {
      display: inline-flex;
      padding: 2px;
      border: 1px solid var(--sd-border);
      border-radius: 7px;
      background: var(--sd-surface-2);
    }
    .sd-documents .sd-segments button {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 24px;
      padding: 0 8px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--sd-muted);
      font-size: 11.5px;
    }
    .sd-documents .sd-segments button[aria-pressed='true'] {
      background: var(--sd-surface);
      color: var(--sd-teal-deep);
      font-weight: 600;
      box-shadow: 0 1px 1px rgba(23, 58, 46, 0.07);
    }
    .sd-documents .sd-sort {
      height: 28px;
      padding: 0 6px;
      border: 1px solid var(--sd-border);
      border-radius: 7px;
      background: var(--sd-surface);
      color: var(--sd-text-soft);
      font-size: 11.5px;
    }

    .sd-documents .sd-table-wrap { flex: 1; min-height: 0; overflow: auto; }
    .sd-documents .sd-table { width: 100%; border-collapse: collapse; }
    .sd-documents .sd-table thead th {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 8px 12px;
      border-bottom: 1px solid var(--sd-border);
      background: var(--sd-surface);
      color: var(--sd-faint);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.03em;
      text-align: left;
      white-space: nowrap;
    }
    .sd-documents .sd-table thead th:first-child { padding-left: 18px; }
    .sd-documents .sd-table tbody tr { height: var(--sd-row); cursor: default; }
    .sd-documents .sd-table tbody tr:hover { background: var(--sd-surface-2); }
    .sd-documents .sd-table tbody tr.selected { background: var(--sd-teal-soft); }
    .sd-documents .sd-table td {
      padding: 6px 12px;
      border-bottom: 1px solid var(--sd-border);
      color: var(--sd-text-soft);
      font-size: 12.5px;
      vertical-align: middle;
    }
    .sd-documents .sd-table td:first-child { padding-left: 18px; }
    .sd-documents .sd-name-cell { display: flex; align-items: center; gap: 9px; min-width: 0; }
    .sd-documents .sd-name-text {
      display: block;
      overflow: hidden;
      color: var(--sd-text);
      font-weight: 500;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sd-documents .sd-name-sub { display: block; color: var(--sd-faint); font-size: 10.5px; }
    .sd-documents .sd-meta { color: var(--sd-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .sd-documents .sd-row-actions-cell { text-align: right; }
    .sd-documents .sd-row-actions-cell .sd-btn { height: 26px; padding: 0 9px; font-size: 11.5px; }

    /* \u7C7B\u578B\u6807\u8BB0\uFF1A\u5C0F\u8272\u5757 + \u6269\u5C55\u540D\uFF0C\u4E0D\u662F\u5927\u56FE\u6807\u5361\u7247 */
    .sd-documents .sd-type-badge,
    .sd-documents .sd-file-ext {
      display: grid;
      place-items: center;
      flex: none;
      width: 30px;
      height: 22px;
      border-radius: 5px;
      background: var(--sd-surface-3);
      color: var(--sd-tone, var(--sd-text-soft));
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .sd-documents .sd-file-icon { display: flex; align-items: center; gap: 6px; }
    .sd-documents .sd-file-icon svg { width: 30px; height: 30px; }
    .sd-documents .sd-tag-inline {
      display: inline-block;
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--sd-surface-3);
      color: var(--sd-tone, var(--sd-text-soft));
      font-size: 10.5px;
      white-space: nowrap;
    }
    .sd-documents .tone-pdf { --sd-tone: #c0392b; }
    .sd-documents .tone-xls, .sd-documents .tone-csv { --sd-tone: #1e7a4f; }
    .sd-documents .tone-doc { --sd-tone: #1f5fa8; }
    .sd-documents .tone-md, .sd-documents .tone-txt { --sd-tone: #2f7d6b; }
    .sd-documents .tone-img { --sd-tone: #7a4fb5; }
    .sd-documents .tone-code { --sd-tone: #4a6fa5; }
    .sd-documents .tone-folder { --sd-tone: #8a7b3f; }

    /* \u7F51\u683C\u89C6\u56FE */
    .sd-documents .sd-grid-view {
      flex: 1;
      min-height: 0;
      overflow: auto;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 10px;
      padding: 14px 18px;
      align-content: start;
    }
    .sd-documents .sd-tile {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 12px;
      border: 1px solid var(--sd-border);
      border-radius: 10px;
      background: var(--sd-surface);
    }
    .sd-documents .sd-tile:hover { border-color: var(--sd-teal); }
    .sd-documents .sd-tile.selected { border-color: var(--sd-teal); background: var(--sd-teal-wash); }
    .sd-documents .sd-tile-name {
      overflow: hidden;
      color: var(--sd-text);
      font-size: 12.5px;
      font-weight: 500;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sd-documents .sd-tile-meta { color: var(--sd-faint); font-size: 10.5px; }

    /* \u7A7A\u6001\uFF1A\u5C45\u4E2D\u56FE\u6807 + \u4E00\u884C\u8BF4\u660E + \u4E3B\u6309\u94AE\uFF0C\u4E0D\u94FA\u5927\u6BB5\u6587\u5B57 */
    .sd-documents .sd-empty {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 40px 24px;
      color: var(--sd-muted);
      text-align: center;
    }
    .sd-documents .sd-empty svg { width: 26px; height: 26px; color: var(--sd-faint); }
    .sd-documents .sd-empty b { color: var(--sd-text-soft); font-size: 13px; font-weight: 600; }
    .sd-documents .sd-empty span { max-width: 320px; font-size: 11.5px; line-height: 1.6; }

    /* \u5BFC\u5165\u533A */
    .sd-documents .sd-drop {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 10px 18px 14px;
      padding: 10px 12px;
      border: 1px dashed var(--sd-border-strong);
      border-radius: 9px;
      background: var(--sd-surface-2);
      color: var(--sd-muted);
      font-size: 11.5px;
    }
    .sd-documents .sd-drop[data-dragging='true'] { border-color: var(--sd-teal); background: var(--sd-teal-wash); }
    .sd-documents .sd-drop b { display: block; color: var(--sd-text-soft); font-size: 12px; font-weight: 600; }
    .sd-documents .sd-drop span { display: block; color: var(--sd-faint); font-size: 10.5px; }
    .sd-documents .sd-drop .sd-btn { margin-left: auto; }
    .sd-documents .sd-shared-note {
      margin: 10px 18px 14px;
      color: var(--sd-faint);
      font-size: 11.5px;
    }

    /* ---------- \u53F3\u5217\uFF1A\u8BE6\u60C5 -------------------------------------------------- */
    .sd-documents .sd-detail {
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow-y: auto;
    }
    .sd-documents .sd-detail-empty {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 30px 20px;
      color: var(--sd-faint);
      text-align: center;
    }
    .sd-documents .sd-detail-empty svg { width: 24px; height: 24px; }
    .sd-documents .sd-detail-empty b { color: var(--sd-text-soft); font-size: 12.5px; font-weight: 600; }
    .sd-documents .sd-detail-empty span { max-width: 220px; font-size: 11px; line-height: 1.6; }
    .sd-documents .sd-detail-top {
      padding: 16px 18px 12px;
      border-bottom: 1px solid var(--sd-border);
    }
    .sd-documents .sd-detail-top h2,
    .sd-documents .sd-detail-top h3 {
      margin: 8px 0 0;
      overflow: hidden;
      color: var(--sd-text);
      font-size: 14px;
      font-weight: 650;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sd-documents .sd-detail-where { margin-top: 3px; color: var(--sd-faint); font-size: 10.5px; }
    .sd-documents .sd-detail-actions { display: flex; gap: 6px; margin-top: 12px; flex-wrap: wrap; }
    .sd-documents .sd-detail-actions .sd-btn { height: 30px; font-size: 12px; }
    .sd-documents .sd-detail-close {
      display: none;
      position: absolute;
      top: 10px;
      right: 10px;
      width: 26px;
      height: 26px;
      border: 1px solid var(--sd-border);
      border-radius: 7px;
      background: var(--sd-surface);
      color: var(--sd-muted);
      font-size: 15px;
      line-height: 1;
    }
    .sd-documents .sd-detail-body { padding: 14px 18px 20px; }
    .sd-documents .sd-detail-section + .sd-detail-section { margin-top: 16px; }
    .sd-documents .sd-detail-section h3 {
      margin: 0 0 8px;
      color: var(--sd-muted);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.08em;
    }
    .sd-documents .sd-meta-list { margin: 0; display: grid; gap: 7px; }
    .sd-documents .sd-meta-row { display: flex; gap: 10px; font-size: 11.5px; }
    .sd-documents .sd-meta-row dt { flex: none; width: 62px; color: var(--sd-faint); }
    .sd-documents .sd-meta-row dd {
      margin: 0;
      min-width: 0;
      overflow: hidden;
      color: var(--sd-text-soft);
      text-overflow: ellipsis;
      word-break: break-all;
    }
    .sd-documents .sd-preview-box {
      margin: 0;
      padding: 10px;
      border: 1px solid var(--sd-border);
      border-radius: 8px;
      background: var(--sd-surface-2);
      overflow: auto;
    }
    .sd-documents .sd-preview-box pre {
      margin: 0;
      color: var(--sd-text-soft);
      font: 11.5px/1.65 "Cascadia Mono", Consolas, monospace;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .sd-documents .sd-detail-note { margin: 0; color: var(--sd-faint); font-size: 11px; line-height: 1.6; }
    .sd-documents .sd-dots { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    .sd-documents .sd-dots i {
      height: 26px;
      border-radius: 5px;
      background: var(--sd-teal-wash);
    }

    /* ---------- \u5F39\u7A97 -------------------------------------------------------- */
    .sd-dialog {
      min-width: 340px;
      max-width: min(560px, 92vw);
      padding: 0;
      border: 1px solid var(--sd-border-strong);
      border-radius: 12px;
      background: var(--sd-surface, #fff);
      color: var(--sd-text, #173a2e);
      box-shadow: 0 18px 44px rgba(15, 40, 32, 0.2);
    }
    .sd-dialog::backdrop { background: rgba(12, 34, 28, 0.32); }
    .sd-dialog header {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 14px;
      border-bottom: 1px solid var(--sd-border, #dfede5);
    }
    .sd-dialog header h2 { margin: 0; font-size: 13.5px; font-weight: 650; }
    .sd-dialog header button {
      margin-left: auto;
      width: 26px;
      height: 26px;
      border: 1px solid var(--sd-border, #dfede5);
      border-radius: 7px;
      background: transparent;
      color: var(--sd-muted, #6e8578);
      font-size: 15px;
      line-height: 1;
    }
    .sd-dialog form, .sd-dialog .sd-dialog-body { display: grid; gap: 10px; padding: 14px; }
    .sd-dialog label { display: grid; gap: 5px; font-size: 12px; }
    .sd-dialog label span { color: var(--sd-muted, #6e8578); font-size: 11px; }
    .sd-dialog input, .sd-dialog textarea {
      padding: 7px 9px;
      border: 1px solid var(--sd-border-strong, #c4dacc);
      border-radius: 8px;
      background: var(--sd-surface, #fff);
      color: var(--sd-text, #173a2e);
      font-size: 12.5px;
    }
    .sd-dialog textarea { resize: vertical; font-family: "Cascadia Mono", Consolas, monospace; }
    .sd-dialog .sd-hint { margin: 0; color: var(--sd-faint, #8fa89a); font-size: 11px; }
    .sd-dialog .sd-error { margin: 0; color: #c0392b; font-size: 12px; }
    .sd-dialog footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
    .sd-dialog footer button {
      height: 32px;
      padding: 0 14px;
      border: 1px solid var(--sd-border-strong, #c4dacc);
      border-radius: 8px;
      background: transparent;
      font-size: 12.5px;
    }
    .sd-dialog footer button[type='submit'] {
      border-color: var(--sd-teal, #2f7d6b);
      background: var(--sd-teal, #2f7d6b);
      color: #fff;
      font-weight: 600;
    }
    .sd-dialog .sd-preview { display: grid; gap: 10px; }
    .sd-dialog .sd-preview-canvas { max-height: 56vh; overflow: auto; border: 1px solid var(--sd-border, #dfede5); border-radius: 8px; padding: 10px; }
    .sd-dialog .sd-preview-canvas img { max-width: 100%; height: auto; }
    .sd-dialog .sd-preview-canvas pre { margin: 0; font: 11.5px/1.65 "Cascadia Mono", Consolas, monospace; white-space: pre-wrap; word-break: break-word; }

    /* ---------- \u62BD\u5C49\u906E\u7F69 ---------------------------------------------------- */
    .sd-documents .sd-nav-backdrop,
    .sd-documents .sd-detail-backdrop { display: none; }

    /* ---------- \u54CD\u5E94\u5F0F ------------------------------------------------------ */
    @media (max-width: 1180px) {
      .sd-documents .sd-workspace { grid-template-columns: minmax(0, 1fr) 300px; }
    }
    @media (max-width: 1040px) {
      /* \u8BE6\u60C5\u53D8\u62BD\u5C49\uFF1A\u8986\u76D6\u5728\u5217\u8868\u4E4B\u4E0A\uFF0C\u5E26\u906E\u7F69 */
      .sd-documents .sd-workspace { grid-template-columns: minmax(0, 1fr); }
      .sd-documents .sd-detail {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        z-index: 20;
        width: min(340px, 88vw);
        border-left: 1px solid var(--sd-border);
        background: var(--sd-surface);
        transform: translateX(100%);
        transition: transform 0.18s ease;
      }
      .sd-documents[data-detail-open='true'] .sd-detail { transform: translateX(0); }
      .sd-documents .sd-detail-close { display: grid; place-items: center; top: 12px; }
      .sd-documents[data-detail-open='true'] .sd-detail-backdrop {
        display: block;
        position: absolute;
        inset: 0;
        z-index: 15;
        background: rgba(12, 34, 28, 0.2);
      }
      .sd-documents .sd-main { position: relative; }
    }
    @media (max-width: 860px) {
      /* \u5DE6\u680F\u53D8\u62BD\u5C49 */
      .sd-documents .sd-panel { grid-template-columns: minmax(0, 1fr); }
      .sd-documents .sd-nav-toggle { display: grid; }
      .sd-documents .sd-rail {
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        z-index: 25;
        width: min(240px, 82vw);
        border-right: 1px solid var(--sd-border);
        transform: translateX(-100%);
        transition: transform 0.18s ease;
      }
      .sd-documents[data-nav-open='true'] .sd-rail { transform: translateX(0); }
      .sd-documents[data-nav-open='true'] .sd-nav-backdrop {
        display: block;
        position: absolute;
        inset: 0;
        z-index: 22;
        background: rgba(12, 34, 28, 0.2);
      }
      .sd-documents .sd-panel { position: relative; }
      .sd-documents { padding: 14px; }
    }
    @media (max-width: 620px) {
      .sd-documents .sd-toolbar { justify-content: flex-start; }
      .sd-documents .sd-search input { width: 120px; }
      .sd-documents .sd-listing-tools .sd-cap { display: none; }
    }
    `;

    // src/NativeDocumentLibrary.tsx
    var labels = { private: "\u4E2A\u4EBA\u6587\u6863", shared: "\u5171\u4EAB\u6587\u6863" };
    var emptyPaths = { private: "", shared: "" };
    var collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
    var fileTypes = {
      md: { label: "Markdown", abbr: "MD", tone: "md" },
      markdown: { label: "Markdown", abbr: "MD", tone: "md" },
      csv: { label: "CSV", abbr: "CSV", tone: "txt" },
      tsv: { label: "TSV", abbr: "TSV", tone: "txt" },
      txt: { label: "\u7EAF\u6587\u672C", abbr: "TXT", tone: "txt" },
      log: { label: "\u7EAF\u6587\u672C", abbr: "TXT", tone: "txt" },
      json: { label: "JSON", abbr: "JSON", tone: "txt" },
      pdf: { label: "PDF", abbr: "PDF", tone: "pdf" },
      doc: { label: "Word", abbr: "DOC", tone: "doc" },
      docx: { label: "Word", abbr: "DOC", tone: "doc" },
      docm: { label: "Word", abbr: "DOC", tone: "doc" },
      xls: { label: "Excel", abbr: "XLS", tone: "xls" },
      xlsx: { label: "Excel", abbr: "XLS", tone: "xls" },
      xlsm: { label: "Excel", abbr: "XLS", tone: "xls" },
      png: { label: "\u56FE\u7247", abbr: "IMG", tone: "img" },
      jpg: { label: "\u56FE\u7247", abbr: "IMG", tone: "img" },
      jpeg: { label: "\u56FE\u7247", abbr: "IMG", tone: "img" },
      gif: { label: "\u56FE\u7247", abbr: "IMG", tone: "img" },
      webp: { label: "\u56FE\u7247", abbr: "IMG", tone: "img" },
      py: { label: "\u4EE3\u7801", abbr: "PY", tone: "txt" },
      js: { label: "\u4EE3\u7801", abbr: "JS", tone: "txt" },
      mjs: { label: "\u4EE3\u7801", abbr: "JS", tone: "txt" },
      ts: { label: "\u4EE3\u7801", abbr: "TS", tone: "txt" },
      tsx: { label: "\u4EE3\u7801", abbr: "TS", tone: "txt" },
      jsx: { label: "\u4EE3\u7801", abbr: "JS", tone: "txt" },
      java: { label: "\u4EE3\u7801", abbr: "JAVA", tone: "txt" },
      c: { label: "\u4EE3\u7801", abbr: "C", tone: "txt" },
      cpp: { label: "\u4EE3\u7801", abbr: "C++", tone: "txt" },
      h: { label: "\u4EE3\u7801", abbr: "H", tone: "txt" },
      go: { label: "\u4EE3\u7801", abbr: "GO", tone: "txt" },
      rs: { label: "\u4EE3\u7801", abbr: "RS", tone: "txt" },
      sql: { label: "SQL", abbr: "SQL", tone: "txt" },
      sh: { label: "\u811A\u672C", abbr: "SH", tone: "txt" },
      bat: { label: "\u811A\u672C", abbr: "BAT", tone: "txt" },
      ps1: { label: "\u811A\u672C", abbr: "PS1", tone: "txt" },
      yaml: { label: "\u914D\u7F6E", abbr: "YML", tone: "txt" },
      yml: { label: "\u914D\u7F6E", abbr: "YML", tone: "txt" },
      toml: { label: "\u914D\u7F6E", abbr: "TOML", tone: "txt" },
      ini: { label: "\u914D\u7F6E", abbr: "INI", tone: "txt" },
      conf: { label: "\u914D\u7F6E", abbr: "CFG", tone: "txt" },
      html: { label: "\u7F51\u9875", abbr: "HTML", tone: "txt" },
      htm: { label: "\u7F51\u9875", abbr: "HTML", tone: "txt" },
      xml: { label: "XML", abbr: "XML", tone: "txt" }
    };
    function typeOf(entry) {
      if (entry.kind === "folder") return { label: "\u6587\u4EF6\u5939", abbr: "DIR", tone: "folder" };
      const extension = entry.name.includes(".") ? entry.name.split(".").pop().toLowerCase() : "";
      return fileTypes[extension] ?? {
        label: extension ? extension.toUpperCase() : "\u6587\u4EF6",
        abbr: extension ? extension.toUpperCase().slice(0, 4) : "FILE",
        tone: "txt"
      };
    }
    function extensionOf(entry) {
      return entry.kind === "file" && entry.name.includes(".") ? entry.name.split(".").pop().toUpperCase() : "DIR";
    }
    function formatSize(size) {
      if (typeof size !== "number" || !Number.isFinite(size) || size < 0) return "\u2014";
      if (size < 1024) return `${size} B`;
      if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
      return `${(size / 1024 / 1024).toFixed(1)} MB`;
    }
    function formatModified(value) {
      if (!value) return "\u2014";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "\u2014";
      const pad = (part) => String(part).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }
    function shortModified(value) {
      if (!value) return "\u2014";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "\u2014";
      const pad = (part) => String(part).padStart(2, "0");
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }
    function sortEntries(entries, sort) {
      const metric = (entry) => sort === "modified" ? entry.modifiedAt ? Date.parse(entry.modifiedAt) : Number.NaN : sort === "size" ? entry.size : void 0;
      return [...entries].sort((left, right) => {
        if (left.kind !== right.kind) return left.kind === "folder" ? -1 : 1;
        const a = metric(left), b = metric(right);
        if (typeof a === "number" || typeof b === "number") {
          const knownA = typeof a === "number" && Number.isFinite(a), knownB = typeof b === "number" && Number.isFinite(b);
          if (knownA && knownB && a !== b) return b - a;
          if (knownA !== knownB) return knownA ? -1 : 1;
        }
        return collator.compare(left.name, right.name);
      });
    }
    function TypeBadge({ type }) {
      return /* @__PURE__ */ React.createElement("span", { className: `sd-type-badge tone-${type.tone}`, "aria-hidden": "true" }, type.abbr);
    }
    function FileIcon({ entry }) {
      const type = typeOf(entry);
      const ext = extensionOf(entry);
      return /* @__PURE__ */ React.createElement("div", { className: "sd-file-icon" }, /* @__PURE__ */ React.createElement(
        "svg",
        {
          viewBox: "0 0 48 48",
          fill: "none",
          stroke: `var(--sd-${type.tone})`,
          strokeWidth: "2.4",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true"
        },
        entry.kind === "folder" ? /* @__PURE__ */ React.createElement("path", { d: "M6 13h13l4 5h19v20H6z", fill: `var(--sd-${type.tone})`, fillOpacity: ".08" }) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M11 5h18l9 9v29H11z", fill: `var(--sd-${type.tone})`, fillOpacity: ".08" }), /* @__PURE__ */ React.createElement("path", { d: "M29 5v9h9" }), /* @__PURE__ */ React.createElement("path", { d: "M17 24h14M17 30h14M17 36h9" }))
      ), /* @__PURE__ */ React.createElement("span", { className: "sd-file-ext", style: { color: `var(--sd-${type.tone})` } }, ext));
    }
    function DocumentModal({ title, busy = false, onClose, children }) {
      const ref = (0, import_react.useRef)(null);
      (0, import_react.useEffect)(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.close();
      }, []);
      return /* @__PURE__ */ React.createElement(
        "dialog",
        {
          ref,
          className: "sd-dialog",
          "aria-label": title,
          onCancel: (event) => {
            event.preventDefault();
            if (!busy) onClose();
          }
        },
        /* @__PURE__ */ React.createElement("header", null, /* @__PURE__ */ React.createElement("h2", null, title), /* @__PURE__ */ React.createElement("button", { type: "button", disabled: busy, onClick: onClose, "aria-label": "\u5173\u95ED" }, "\xD7")),
        children
      );
    }
    function DocumentPreview({ file, onClose, onDownload }) {
      const [url, setUrl] = (0, import_react.useState)("");
      const isImage = /^image\/(png|jpeg|gif|webp)$/.test(file.mimeType);
      const isPdf = file.mimeType === "application/pdf";
      const isText = file.mimeType === "text/plain";
      const bytes = Uint8Array.from(atob(file.dataBase64), (char) => char.charCodeAt(0));
      (0, import_react.useEffect)(() => {
        if (!isImage && !isPdf) return;
        const href = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
        setUrl(href);
        return () => URL.revokeObjectURL(href);
      }, [file]);
      return /* @__PURE__ */ React.createElement(DocumentModal, { title: file.name, onClose }, /* @__PURE__ */ React.createElement("div", { className: "sd-preview" }, isText ? /* @__PURE__ */ React.createElement("pre", null, new TextDecoder().decode(bytes)) : isImage && url ? /* @__PURE__ */ React.createElement("img", { src: url, alt: file.name }) : isPdf && url ? /* @__PURE__ */ React.createElement("object", { data: url, type: "application/pdf", "aria-label": file.name }, /* @__PURE__ */ React.createElement("p", null, "\u53EF\u4E0B\u8F7D\u540E\u67E5\u770B PDF\u3002")) : /* @__PURE__ */ React.createElement("p", null, "\u6B64\u683C\u5F0F\u53EF\u4E0B\u8F7D\u540E\u4F7F\u7528\u672C\u673A\u5E94\u7528\u67E5\u770B\u3002")), /* @__PURE__ */ React.createElement("footer", null, /* @__PURE__ */ React.createElement("button", { type: "button", className: "sd-btn", onClick: onDownload }, "\u4E0B\u8F7D"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "sd-btn primary", onClick: onClose }, "\u5173\u95ED")));
    }
    function FolderIcon({ depth = 0, open = false }) {
      return /* @__PURE__ */ React.createElement(
        "svg",
        {
          className: "sd-twisty",
          viewBox: "0 0 24 24",
          width: "14",
          height: "14",
          "aria-hidden": "true",
          "data-open": open ? "true" : void 0
        },
        /* @__PURE__ */ React.createElement("path", { d: "M9 6l6 6-6 6", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" })
      );
    }
    function DetailsIcon() {
      return /* @__PURE__ */ React.createElement(
        "svg",
        {
          viewBox: "0 0 24 24",
          width: "34",
          height: "34",
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "1.5",
          strokeLinecap: "round",
          strokeLinejoin: "round"
        },
        /* @__PURE__ */ React.createElement("path", { d: "M7 4.5h8l3 3V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V6a1.5 1.5 0 0 1 1.5-1.5H7z" }),
        /* @__PURE__ */ React.createElement("path", { d: "M15 4.5V8h3" })
      );
    }
    function NativeDocumentLibrary() {
      const bridge = documentBridge();
      const [scope, setScope] = (0, import_react.useState)("private");
      const [paths, setPaths] = (0, import_react.useState)(emptyPaths);
      const [listing, setListing] = (0, import_react.useState)();
      const [listingScope, setListingScope] = (0, import_react.useState)("private");
      const [listings, setListings] = (0, import_react.useState)({});
      const [loading, setLoading] = (0, import_react.useState)(true);
      const [mutating, setMutating] = (0, import_react.useState)(false);
      const [error, setError] = (0, import_react.useState)("");
      const [revision, setRevision] = (0, import_react.useState)(0);
      const [dialog, setDialog] = (0, import_react.useState)();
      const [name, setName] = (0, import_react.useState)("");
      const [content, setContent] = (0, import_react.useState)("");
      const [dialogError, setDialogError] = (0, import_react.useState)("");
      const [preview, setPreview] = (0, import_react.useState)();
      const [view, setView] = (0, import_react.useState)("list");
      const [sort, setSort] = (0, import_react.useState)("modified");
      const [search, setSearch] = (0, import_react.useState)("");
      const [selected, setSelected] = (0, import_react.useState)();
      const [openFolders, setOpenFolders] = (0, import_react.useState)({});
      const [dragging, setDragging] = (0, import_react.useState)(false);
      const [detailOpen, setDetailOpen] = (0, import_react.useState)(false);
      const [navOpen, setNavOpen] = (0, import_react.useState)(false);
      const [dark, setDark] = (0, import_react.useState)(() => document.body.hasAttribute("data-ds-dark-theme"));
      const locked = (0, import_react.useRef)(false);
      const mounted = (0, import_react.useRef)(true);
      const folder = paths[scope];
      const current = listingScope === scope && listing?.folder === folder ? listing : void 0;
      const busy = loading || mutating;
      const cacheKey = (nextScope, nextFolder) => `${nextScope}:${nextFolder}`;
      (0, import_react.useEffect)(() => {
        const update = () => setDark(document.body.hasAttribute("data-ds-dark-theme"));
        const observer = new MutationObserver(update);
        observer.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme"] });
        update();
        return () => observer.disconnect();
      }, []);
      (0, import_react.useEffect)(() => {
        mounted.current = true;
        return () => {
          mounted.current = false;
        };
      }, []);
      (0, import_react.useEffect)(() => {
        let active = true;
        setLoading(true);
        setError("");
        void bridge.list(scope, folder).then((value) => {
          if (!active) return;
          setListing(value);
          setListingScope(scope);
          setListings((cache) => ({ ...cache, [cacheKey(scope, value.folder)]: value }));
        }).catch((failure) => {
          if (active) setError(describeError(failure, "\u8BFB\u53D6\u6587\u6863\u5931\u8D25"));
        }).finally(() => {
          if (active) setLoading(false);
        });
        return () => {
          active = false;
        };
      }, [bridge, scope, folder, revision]);
      (0, import_react.useEffect)(() => {
        if (scope !== "private") return;
        const refresh = () => setRevision((value) => value + 1);
        window.addEventListener(personalDocumentsChangedEvent, refresh);
        return () => window.removeEventListener(personalDocumentsChangedEvent, refresh);
      }, [scope]);
      function navigate(path) {
        if (path === folder) return;
        setLoading(true);
        setListing(void 0);
        setSelected(void 0);
        setPaths((previous) => ({ ...previous, [scope]: path }));
      }
      function switchScope(next) {
        if (next === scope) return;
        setLoading(true);
        setListing(void 0);
        setScope(next);
        setSearch("");
        setSelected(void 0);
        setNavOpen(false);
      }
      async function run(action, report = setError) {
        if (locked.current) return false;
        locked.current = true;
        setMutating(true);
        setError("");
        try {
          const result = await action();
          if (mounted.current && result) {
            setListing(result);
            setListingScope(scope);
            setListings((cache) => ({ ...cache, [cacheKey(scope, result.folder)]: result }));
            setRevision((value) => value + 1);
          }
          return true;
        } catch (failure) {
          if (mounted.current) report(describeError(failure, "\u6587\u6863\u64CD\u4F5C\u5931\u8D25"));
          return false;
        } finally {
          locked.current = false;
          if (mounted.current) setMutating(false);
        }
      }
      function edit(next) {
        setName("");
        setContent("");
        setDialogError("");
        setDialog(next);
      }
      async function confirm() {
        if (!dialog) return;
        setDialogError("");
        const succeeded = await run(async () => {
          if (dialog.kind === "folder") return bridge.createFolder(folder, name.trim());
          if (dialog.kind === "file") return bridge.createFile(folder, name.trim(), content);
          return bridge.deleteEntry(dialog.entry.path);
        }, setDialogError);
        if (succeeded && mounted.current) setDialog(void 0);
      }
      async function open(entry) {
        await run(async () => {
          const file = await bridge.readFile(scope, entry.path);
          if (mounted.current) setPreview({ file, entry });
        });
      }
      async function dropFiles(event) {
        event.preventDefault();
        setDragging(false);
        if (scope !== "private" || busy) return;
        const files = Array.from(event.dataTransfer.files);
        if (!files.length) return;
        await run(() => bridge.importFiles(folder, files));
      }
      const title = dialog?.kind === "folder" ? "\u65B0\u5EFA\u6587\u4EF6\u5939" : dialog?.kind === "file" ? "\u65B0\u5EFA\u6587\u4EF6" : "\u5220\u9664\u6587\u6863";
      const rootListing = listings[cacheKey(scope, "")];
      const rootCount = rootListing?.configured === false ? void 0 : rootListing?.entries.length;
      const filtered = sortEntries(
        (current?.entries ?? []).filter((entry) => !search.trim() || entry.name.toLowerCase().includes(search.trim().toLowerCase())),
        sort
      );
      const folders = [];
      function collect(parent, depth) {
        const value = listings[cacheKey(scope, parent)];
        if (!value) return;
        for (const entry of value.entries) {
          if (entry.kind !== "folder") continue;
          const childCount = listings[cacheKey(scope, entry.path)]?.entries.length ?? 0;
          folders.push({ entry, depth, children: childCount });
          collect(entry.path, depth + 1);
        }
      }
      collect("", 0);
      const emptyState = (() => {
        if (loading) return /* @__PURE__ */ React.createElement("div", { className: "sd-empty" }, /* @__PURE__ */ React.createElement("span", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u6587\u6863\u2026"));
        if (!current) return /* @__PURE__ */ React.createElement("div", { className: "sd-empty" }, /* @__PURE__ */ React.createElement(DetailsIcon, null), /* @__PURE__ */ React.createElement("b", null, "\u6682\u65F6\u65E0\u6CD5\u663E\u793A\u6587\u6863"), /* @__PURE__ */ React.createElement("span", null, "\u8BF7\u786E\u8BA4\u6587\u6863\u670D\u52A1\u53EF\u7528\uFF0C\u7136\u540E\u70B9\u51FB\u300C\u5237\u65B0\u300D\u91CD\u8BD5\u3002"));
        if (scope === "shared" && current.configured === false) return /* @__PURE__ */ React.createElement("div", { className: "sd-empty" }, /* @__PURE__ */ React.createElement(DetailsIcon, null), /* @__PURE__ */ React.createElement("b", null, "\u5C1A\u672A\u914D\u7F6E\u5171\u4EAB\u6587\u6863"), /* @__PURE__ */ React.createElement("span", null, "\u5171\u4EAB\u76EE\u5F55\u9700\u5728\u914D\u7F6E\u4E2D\u5FC3\u6388\u6743\u5171\u4EAB\u76EE\u5F55\u540E\u53EF\u89C1\uFF1B\u672A\u6388\u6743\u524D\u4E0D\u5C55\u793A\u4EFB\u4F55\u793A\u4F8B\u6587\u4EF6\u3002"));
        if (search.trim() && !filtered.length) return /* @__PURE__ */ React.createElement("div", { className: "sd-empty" }, /* @__PURE__ */ React.createElement(DetailsIcon, null), /* @__PURE__ */ React.createElement("b", null, "\u6CA1\u6709\u5339\u914D\u7684\u6587\u6863"), /* @__PURE__ */ React.createElement("span", null, "\u5F53\u524D\u6587\u4EF6\u5939\u4E2D\u6CA1\u6709\u540D\u79F0\u5305\u542B\u201C", search.trim(), "\u201D\u7684\u6587\u4EF6\u3002"));
        if (current && !current.entries.length) return /* @__PURE__ */ React.createElement("div", { className: "sd-empty" }, /* @__PURE__ */ React.createElement(DetailsIcon, null), /* @__PURE__ */ React.createElement("b", null, folder ? "\u6B64\u6587\u4EF6\u5939\u6682\u65E0\u6587\u6863" : "\u6682\u65E0\u6587\u6863"), /* @__PURE__ */ React.createElement("span", null, scope === "private" ? "\u628A\u6587\u4EF6\u62D6\u5230\u4E0B\u65B9\u5BFC\u5165\u533A\uFF0C\u6216\u4F7F\u7528\u300C\u65B0\u5EFA\u300D\u521B\u5EFA\u3002" : "\u6B64\u76EE\u5F55\u4E3A\u7A7A\u3002"));
        return null;
      })();
      function selectEntry(entry) {
        setSelected(entry);
        setDetailOpen(true);
      }
      function activate(entry) {
        if (entry.kind === "folder") navigate(entry.path);
        else void open(entry);
      }
      function detailPanel() {
        if (!selected) return /* @__PURE__ */ React.createElement("div", { className: "sd-detail-empty" }, /* @__PURE__ */ React.createElement(DetailsIcon, null), /* @__PURE__ */ React.createElement("b", null, "\u5C1A\u672A\u9009\u62E9\u6587\u4EF6"), /* @__PURE__ */ React.createElement("span", null, "\u5728\u6587\u4EF6\u5217\u8868\u4E2D\u70B9\u9009\u4E00\u9879\uFF0C\u67E5\u770B\u5143\u4FE1\u606F\u4E0E\u9884\u89C8\u3002"));
        const type = typeOf(selected);
        const isFolder = selected.kind === "folder";
        return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { type: "button", className: "sd-detail-close", "aria-label": "\u5173\u95ED\u8BE6\u60C5", onClick: () => setDetailOpen(false) }, "\xD7"), /* @__PURE__ */ React.createElement("div", { className: "sd-detail-top" }, /* @__PURE__ */ React.createElement(FileIcon, { entry: selected }), /* @__PURE__ */ React.createElement("h3", null, selected.name), /* @__PURE__ */ React.createElement("div", { className: "sd-detail-where" }, folder || labels[scope]), /* @__PURE__ */ React.createElement("div", { className: "sd-detail-actions" }, isFolder ? /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-btn primary",
            disabled: mutating,
            onClick: () => navigate(selected.path)
          },
          "\u6253\u5F00\u6587\u4EF6\u5939"
        ) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-btn primary",
            disabled: busy,
            onClick: () => void open(selected)
          },
          "\u9884\u89C8"
        ), /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-btn",
            disabled: busy,
            onClick: () => void run(() => bridge.openFile(scope, selected.path))
          },
          "\u4E0B\u8F7D"
        )), scope === "private" && bridge.deleteEntry && /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-btn",
            disabled: busy,
            onClick: () => edit({ kind: "delete", entry: selected })
          },
          "\u5220\u9664"
        ))), /* @__PURE__ */ React.createElement("div", { className: "sd-detail-body" }, /* @__PURE__ */ React.createElement("div", { className: "sd-detail-section" }, /* @__PURE__ */ React.createElement("h4", null, "\u57FA\u672C\u4FE1\u606F"), /* @__PURE__ */ React.createElement("dl", { className: "sd-meta-list" }, /* @__PURE__ */ React.createElement("div", { className: "sd-meta-row" }, /* @__PURE__ */ React.createElement("dt", null, "\u7C7B\u578B"), /* @__PURE__ */ React.createElement("dd", null, /* @__PURE__ */ React.createElement("span", { className: `sd-tag-inline tone-${type.tone}` }, type.label))), /* @__PURE__ */ React.createElement("div", { className: "sd-meta-row" }, /* @__PURE__ */ React.createElement("dt", null, "\u5927\u5C0F"), /* @__PURE__ */ React.createElement("dd", null, isFolder ? "\u2014" : formatSize(selected.size))), /* @__PURE__ */ React.createElement("div", { className: "sd-meta-row" }, /* @__PURE__ */ React.createElement("dt", null, "\u4FEE\u6539\u65F6\u95F4"), /* @__PURE__ */ React.createElement("dd", null, formatModified(selected.modifiedAt))), /* @__PURE__ */ React.createElement("div", { className: "sd-meta-row" }, /* @__PURE__ */ React.createElement("dt", null, "\u6240\u5728\u4F4D\u7F6E"), /* @__PURE__ */ React.createElement("dd", null, folder || "\u6839\u76EE\u5F55", " / ", labels[scope])))), isFolder ? /* @__PURE__ */ React.createElement("div", { className: "sd-detail-section" }, /* @__PURE__ */ React.createElement("h4", null, "\u76EE\u5F55\u5185\u5BB9"), /* @__PURE__ */ React.createElement("p", { className: "sd-detail-note" }, "\u8BE5\u6587\u4EF6\u5939\u5305\u542B ", listings[cacheKey(scope, selected.path)]?.entries.length ?? 0, " \u9879\u3002\u70B9\u51FB\u300C\u6253\u5F00\u6587\u4EF6\u5939\u300D\u6D4F\u89C8\u3002")) : /* @__PURE__ */ React.createElement("div", { className: "sd-detail-section" }, /* @__PURE__ */ React.createElement("h4", null, "\u6587\u4EF6\u9884\u89C8"), /* @__PURE__ */ React.createElement("div", { className: "sd-preview-box" }, /* @__PURE__ */ React.createElement("div", { className: "sd-preview-head" }, /* @__PURE__ */ React.createElement("span", null, "\u5185\u5BB9\u9884\u89C8"), /* @__PURE__ */ React.createElement("span", { className: "sd-dots" }, /* @__PURE__ */ React.createElement("i", null), /* @__PURE__ */ React.createElement("i", null), /* @__PURE__ */ React.createElement("i", null))), /* @__PURE__ */ React.createElement("div", { className: "sd-preview-canvas" }, /* @__PURE__ */ React.createElement("pre", null, `${selected.name}

    \u7C7B\u578B\uFF1A${type.label}
    \u5927\u5C0F\uFF1A${formatSize(selected.size)}
    \u4FEE\u6539\u65F6\u95F4\uFF1A${formatModified(selected.modifiedAt)}

    \u70B9\u51FB\u300C\u9884\u89C8\u300D\u8BFB\u53D6\u771F\u5B9E\u6587\u4EF6\u5185\u5BB9\u3002`))))));
      }
      return /* @__PURE__ */ React.createElement(
        "main",
        {
          className: "sd-documents",
          "data-dark": dark ? "true" : void 0,
          "data-detail-open": detailOpen ? "true" : void 0,
          "data-nav-open": navOpen ? "true" : void 0
        },
        /* @__PURE__ */ React.createElement("div", { className: "sd-nav-backdrop", "aria-hidden": "true", onClick: () => setNavOpen(false) }),
        /* @__PURE__ */ React.createElement("div", { className: "sd-detail-backdrop", "aria-hidden": "true", onClick: () => setDetailOpen(false) }),
        /* @__PURE__ */ React.createElement("div", { className: "sd-panel" }, /* @__PURE__ */ React.createElement("aside", { className: "sd-rail", "aria-label": "\u6587\u6863\u7A7A\u95F4\u4E0E\u76EE\u5F55" }, /* @__PURE__ */ React.createElement("div", { className: "sd-rail-scroll" }, /* @__PURE__ */ React.createElement("div", { className: "sd-rail-label" }, "\u6587\u6863\u7A7A\u95F4"), ["private", "shared"].map((value) => /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            key: value,
            className: `sd-rail-item${scope === value ? " active" : ""}`,
            "aria-current": scope === value ? "true" : void 0,
            onClick: () => switchScope(value)
          },
          value === "private" ? /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8" }, /* @__PURE__ */ React.createElement("path", { d: "M7 4.5h8l3 3V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V6a1.5 1.5 0 0 1 1.5-1.5H7z" }), /* @__PURE__ */ React.createElement("path", { d: "M15 4.5V8h3" })) : /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8" }, /* @__PURE__ */ React.createElement("circle", { cx: "9", cy: "8", r: "3" }), /* @__PURE__ */ React.createElement("path", { d: "M3.5 19c0-3 2.5-4.8 5.5-4.8s5.5 1.8 5.5 4.8" }), /* @__PURE__ */ React.createElement("path", { d: "M17 5.4a3 3 0 0 1 0 5.6M18.5 14.6c1.7.5 2.8 1.9 2.8 4.4" })),
          /* @__PURE__ */ React.createElement("span", null, labels[value]),
          value === "shared" ? /* @__PURE__ */ React.createElement("span", { className: "sd-ro" }, "\u53EA\u8BFB") : rootCount === void 0 ? null : /* @__PURE__ */ React.createElement("span", { className: "sd-count" }, rootCount)
        )), /* @__PURE__ */ React.createElement("div", { className: "sd-rail-sep" }), /* @__PURE__ */ React.createElement("div", { className: "sd-rail-label" }, "\u76EE\u5F55\u6811"), /* @__PURE__ */ React.createElement("nav", { className: "sd-tree", "aria-label": "\u6587\u4EF6\u5939\u5C42\u7EA7" }, /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: `sd-tree-node${folder === "" ? " active" : ""}`,
            "aria-current": folder === "" ? "true" : void 0,
            disabled: mutating,
            onClick: () => navigate("")
          },
          /* @__PURE__ */ React.createElement(FolderIcon, { open: true }),
          /* @__PURE__ */ React.createElement("svg", { className: "sd-folder-ic", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.7" }, /* @__PURE__ */ React.createElement("path", { d: "M3.5 6.5h6l1.8 2.2h9.2v9.8h-17z" })),
          /* @__PURE__ */ React.createElement("span", { className: "sd-label" }, "\u5168\u90E8\u6587\u4EF6"),
          rootCount !== void 0 && /* @__PURE__ */ React.createElement("span", { className: "sd-count" }, rootCount)
        ), folders.map((item) => {
          const isOpen = openFolders[item.entry.path] ?? false;
          return /* @__PURE__ */ React.createElement(import_react.Fragment, { key: item.entry.path }, /* @__PURE__ */ React.createElement("div", { className: "sd-tree-node-wrap", "data-depth": item.depth }, /* @__PURE__ */ React.createElement(
            "button",
            {
              type: "button",
              className: `sd-tree-node${isOpen ? " open" : ""}${folder === item.entry.path ? " active" : ""}`,
              "aria-current": folder === item.entry.path ? "true" : void 0,
              disabled: mutating,
              onClick: () => {
                setOpenFolders((prev) => ({ ...prev, [item.entry.path]: !isOpen }));
                navigate(item.entry.path);
              }
            },
            /* @__PURE__ */ React.createElement(
              "span",
              {
                className: "sd-twisty-btn",
                role: "button",
                tabIndex: -1,
                onClick: (event) => {
                  event.stopPropagation();
                  setOpenFolders((prev) => ({ ...prev, [item.entry.path]: !isOpen }));
                }
              },
              /* @__PURE__ */ React.createElement(FolderIcon, { open: isOpen })
            ),
            /* @__PURE__ */ React.createElement("svg", { className: "sd-folder-ic", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.7" }, /* @__PURE__ */ React.createElement("path", { d: "M3.5 6.5h6l1.8 2.2h9.2v9.8h-17z" })),
            /* @__PURE__ */ React.createElement("span", { className: "sd-label" }, item.entry.name),
            /* @__PURE__ */ React.createElement("span", { className: "sd-count" }, item.children)
          )));
        })), /* @__PURE__ */ React.createElement("p", { className: "sd-rail-foot" }, "\u672C\u673A\u4E2A\u4EBA\u6587\u6863\u4E0E\u56E2\u961F\u5171\u4EAB\u8D44\u6599 \xB7 \u4F9B\u4F1A\u8BDD\u4E0E\u5DE5\u5177\u5F15\u7528", /* @__PURE__ */ React.createElement("br", null), "\u5171\u4EAB\u76EE\u5F55\u9700\u5728\u914D\u7F6E\u4E2D\u5FC3\u6388\u6743\u540E\u53EF\u89C1\u3002"))), /* @__PURE__ */ React.createElement("div", { className: "sd-main" }, /* @__PURE__ */ React.createElement("div", { className: "sd-workspace" }, /* @__PURE__ */ React.createElement("section", { className: "sd-list", "aria-label": "\u6587\u4EF6\u5217\u8868", "aria-busy": busy }, /* @__PURE__ */ React.createElement("div", { className: "sd-panel-head" }, /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-icon-btn sd-nav-toggle",
            "aria-label": "\u5C55\u5F00\u6216\u6536\u8D77\u5DE6\u680F",
            onClick: () => setNavOpen((value) => !value)
          },
          /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M4 7h16M4 12h16M4 17h16" }))
        ), /* @__PURE__ */ React.createElement("div", { className: "sd-heading" }, /* @__PURE__ */ React.createElement("h1", null, scope === "private" ? "\u4E2A\u4EBA\u6587\u6863" : "\u5171\u4EAB\u6587\u6863"), /* @__PURE__ */ React.createElement("p", { className: "sd-sub" }, /* @__PURE__ */ React.createElement("span", null, folder || "\u5168\u90E8\u6587\u4EF6"), /* @__PURE__ */ React.createElement("span", { className: "sd-dot", "aria-hidden": "true" }), /* @__PURE__ */ React.createElement("span", null, scope === "private" ? "\u672C\u673A\u4E2A\u4EBA\u6587\u6863 \xB7 \u53EF\u5BFC\u5165\u3001\u65B0\u5EFA\u4E0E\u5220\u9664" : "\u56E2\u961F\u5171\u4EAB\u8D44\u6599 \xB7 \u53EA\u8BFB\uFF0C\u4E0D\u80FD\u5BFC\u5165\u6216\u65B0\u5EFA"))), /* @__PURE__ */ React.createElement("div", { className: "sd-toolbar" }, /* @__PURE__ */ React.createElement("label", { className: "sd-search" }, /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8" }, /* @__PURE__ */ React.createElement("circle", { cx: "11", cy: "11", r: "6.5" }), /* @__PURE__ */ React.createElement("path", { d: "M16 16l4 4", strokeLinecap: "round" })), /* @__PURE__ */ React.createElement(
          "input",
          {
            type: "search",
            value: search,
            onChange: (event) => setSearch(event.target.value),
            placeholder: "\u641C\u7D22\u6587\u6863\u540D\u2026",
            "aria-label": "\u641C\u7D22\u6587\u6863\u540D"
          }
        )), scope === "private" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-btn",
            disabled: busy || !current,
            onClick: () => void run(() => bridge.importFiles(folder))
          },
          /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M12 16V5M8 9l4-4 4 4" }), /* @__PURE__ */ React.createElement("path", { d: "M5 15v3.5h14V15" })),
          "\u5BFC\u5165\u6587\u4EF6"
        ), bridge.createFile && /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-btn primary",
            disabled: busy || !current,
            onClick: () => edit({ kind: "file" })
          },
          /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M12 5v14M5 12h14" })),
          "\u65B0\u5EFA\u6587\u4EF6"
        ), bridge.createFile && /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            className: "sd-btn",
            disabled: busy || !current,
            onClick: () => edit({ kind: "folder" })
          },
          "\u65B0\u5EFA\u6587\u4EF6\u5939"
        )), /* @__PURE__ */ React.createElement("button", { type: "button", className: "sd-btn", disabled: busy, onClick: () => setRevision((value) => value + 1) }, "\u5237\u65B0"))), error && /* @__PURE__ */ React.createElement("p", { className: "sd-error", role: "alert" }, error, " ", /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setRevision((value) => value + 1) }, "\u91CD\u8BD5")), /* @__PURE__ */ React.createElement("div", { className: "sd-listing" }, /* @__PURE__ */ React.createElement("div", { className: "sd-listing-head" }, /* @__PURE__ */ React.createElement("h2", null, "\u6587\u4EF6\u5217\u8868"), /* @__PURE__ */ React.createElement("div", { className: "sd-listing-tools" }, /* @__PURE__ */ React.createElement("span", { className: "sd-cap" }, filtered.length, " \u9879"), /* @__PURE__ */ React.createElement("div", { className: "sd-segments", role: "group", "aria-label": "\u89C6\u56FE\u5207\u6362" }, ["list", "grid"].map((mode) => /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            key: mode,
            "aria-pressed": view === mode,
            onClick: () => setView(mode)
          },
          mode === "list" ? /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.7" }, /* @__PURE__ */ React.createElement("rect", { x: "3.5", y: "4.5", width: "17", height: "15", rx: "1.5" }), /* @__PURE__ */ React.createElement("path", { d: "M3.5 9.5h17M9 9.5v10" })) : /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.7" }, /* @__PURE__ */ React.createElement("rect", { x: "3.5", y: "3.5", width: "7", height: "7", rx: "1.3" }), /* @__PURE__ */ React.createElement("rect", { x: "13.5", y: "3.5", width: "7", height: "7", rx: "1.3" }), /* @__PURE__ */ React.createElement("rect", { x: "3.5", y: "13.5", width: "7", height: "7", rx: "1.3" }), /* @__PURE__ */ React.createElement("rect", { x: "13.5", y: "13.5", width: "7", height: "7", rx: "1.3" })),
          mode === "list" ? "\u5217\u8868" : "\u7F51\u683C"
        ))), /* @__PURE__ */ React.createElement(
          "select",
          {
            className: "sd-sort",
            "aria-label": "\u6392\u5E8F\u65B9\u5F0F",
            value: sort,
            onChange: (event) => setSort(event.target.value)
          },
          /* @__PURE__ */ React.createElement("option", { value: "name" }, "\u6309\u540D\u79F0"),
          /* @__PURE__ */ React.createElement("option", { value: "modified" }, "\u6309\u4FEE\u6539\u65F6\u95F4"),
          /* @__PURE__ */ React.createElement("option", { value: "size" }, "\u6309\u5927\u5C0F")
        ))), emptyState ?? (view === "list" ? /* @__PURE__ */ React.createElement("div", { className: "sd-table-wrap" }, /* @__PURE__ */ React.createElement("table", { className: "sd-table" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { scope: "col" }, "\u540D\u79F0"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "\u7C7B\u578B"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "\u4FEE\u6539\u65F6\u95F4"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "\u5927\u5C0F"), /* @__PURE__ */ React.createElement("th", { scope: "col" }, "\u64CD\u4F5C"))), /* @__PURE__ */ React.createElement("tbody", null, filtered.map((entry) => {
          const type = typeOf(entry);
          return /* @__PURE__ */ React.createElement(
            "tr",
            {
              key: entry.path,
              tabIndex: 0,
              className: selected?.path === entry.path ? "selected" : void 0,
              onClick: () => selectEntry(entry),
              onKeyDown: (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  selectEntry(entry);
                }
              },
              onDoubleClick: () => activate(entry)
            },
            /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("div", { className: "sd-name-cell" }, /* @__PURE__ */ React.createElement(TypeBadge, { type }), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("span", { className: "sd-name-text" }, entry.name), /* @__PURE__ */ React.createElement("span", { className: "sd-name-sub" }, folder || labels[scope])))),
            /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("span", { className: `sd-tag-inline tone-${type.tone}` }, type.label)),
            /* @__PURE__ */ React.createElement("td", { className: "sd-meta" }, shortModified(entry.modifiedAt)),
            /* @__PURE__ */ React.createElement("td", { className: "sd-meta" }, entry.kind === "folder" ? "\u2014" : formatSize(entry.size)),
            /* @__PURE__ */ React.createElement("td", { className: "sd-row-actions-cell" }, /* @__PURE__ */ React.createElement(
              "button",
              {
                type: "button",
                className: "sd-btn",
                disabled: mutating,
                onClick: (event) => {
                  event.stopPropagation();
                  activate(entry);
                }
              },
              entry.kind === "folder" ? "\u6253\u5F00" : "\u8BE6\u60C5"
            ))
          );
        })))) : /* @__PURE__ */ React.createElement("div", { className: "sd-grid-view" }, filtered.map((entry) => {
          const type = typeOf(entry);
          return /* @__PURE__ */ React.createElement(
            "article",
            {
              key: entry.path,
              tabIndex: 0,
              className: `sd-tile${selected?.path === entry.path ? " selected" : ""}`,
              onClick: () => selectEntry(entry),
              onKeyDown: (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  selectEntry(entry);
                }
              },
              onDoubleClick: () => activate(entry)
            },
            /* @__PURE__ */ React.createElement(FileIcon, { entry }),
            /* @__PURE__ */ React.createElement("div", { className: "sd-tile-name" }, entry.name),
            /* @__PURE__ */ React.createElement("div", { className: "sd-tile-meta" }, /* @__PURE__ */ React.createElement("span", { className: `sd-tag-inline tone-${type.tone}` }, type.label), entry.kind === "folder" ? "" : ` \xB7 ${formatSize(entry.size)}`)
          );
        }))), scope === "private" ? /* @__PURE__ */ React.createElement(
          "div",
          {
            className: "sd-drop",
            "data-dragging": dragging,
            onDragEnter: (event) => {
              event.preventDefault();
              if (!busy) setDragging(true);
            },
            onDragOver: (event) => {
              event.preventDefault();
              if (!busy) setDragging(true);
            },
            onDragLeave: () => setDragging(false),
            onDrop: (event) => void dropFiles(event)
          },
          /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M12 16V5M8 9l4-4 4 4" }), /* @__PURE__ */ React.createElement("path", { d: "M5 15v3.5h14V15" })),
          /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("b", null, "\u628A\u6587\u4EF6\u62D6\u5230\u8FD9\u91CC\u5373\u53EF\u5BFC\u5165"), /* @__PURE__ */ React.createElement("span", null, "\u5BFC\u5165\u540E\u4FDD\u5B58\u5230\u5F53\u524D\u6587\u4EF6\u5939\uFF0C\u539F\u59CB\u6587\u4EF6\u5185\u5BB9\u4E0D\u88AB\u6539\u5199")),
          /* @__PURE__ */ React.createElement(
            "button",
            {
              type: "button",
              className: "sd-btn",
              disabled: busy,
              onClick: () => void run(() => bridge.importFiles(folder))
            },
            "\u9009\u62E9\u6587\u4EF6"
          )
        ) : /* @__PURE__ */ React.createElement("p", { className: "sd-shared-note" }, "\u5171\u4EAB\u6587\u6863\u4E3A\u53EA\u8BFB\uFF0C\u65E0\u6CD5\u5BFC\u5165\u3001\u65B0\u5EFA\u6216\u5220\u9664\u6587\u4EF6\u3002"))), /* @__PURE__ */ React.createElement("aside", { className: "sd-detail", "aria-label": "\u6587\u4EF6\u8BE6\u60C5\u4E0E\u9884\u89C8" }, detailPanel())))),
        dialog && /* @__PURE__ */ React.createElement(DocumentModal, { title, busy: mutating, onClose: () => setDialog(void 0) }, /* @__PURE__ */ React.createElement("form", { onSubmit: (event) => {
          event.preventDefault();
          void confirm();
        } }, dialogError && /* @__PURE__ */ React.createElement("p", { className: "sd-error", role: "alert" }, dialogError), dialog.kind === "delete" ? /* @__PURE__ */ React.createElement("p", null, "\u5220\u9664\u201C", dialog.entry.name, "\u201D\uFF1F", dialog.entry.kind === "folder" ? "\u6587\u4EF6\u5939\u53CA\u5176\u5185\u5BB9\u5C06\u88AB\u5220\u9664\u3002" : "\u5220\u9664\u540E\u65E0\u6CD5\u6062\u590D\u3002") : /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement("span", null, dialog.kind === "folder" ? "\u6587\u4EF6\u5939\u540D\u79F0" : "\u6587\u4EF6\u540D"), /* @__PURE__ */ React.createElement(
          "input",
          {
            autoFocus: true,
            required: true,
            value: name,
            disabled: mutating,
            placeholder: dialog.kind === "file" ? "\u4F8B\u5982 notes.md" : "\u4F8B\u5982\uFF1A\u9879\u76EE\u8D44\u6599",
            onChange: (event) => setName(event.target.value)
          }
        )), dialog.kind === "file" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "sd-hint" }, "\u652F\u6301 TXT\u3001Markdown\u3001CSV \u548C TSV\u3002"), /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement("span", null, "\u6587\u4EF6\u5185\u5BB9\uFF08\u53EF\u9009\uFF09"), /* @__PURE__ */ React.createElement("textarea", { rows: 7, value: content, disabled: mutating, onChange: (event) => setContent(event.target.value) }))), /* @__PURE__ */ React.createElement("footer", null, /* @__PURE__ */ React.createElement("button", { type: "button", className: "sd-btn", disabled: mutating, onClick: () => setDialog(void 0) }, "\u53D6\u6D88"), /* @__PURE__ */ React.createElement("button", { type: "submit", className: "sd-btn primary", disabled: mutating || dialog.kind !== "delete" && !name.trim() }, mutating ? "\u6B63\u5728\u5904\u7406\u2026" : dialog.kind === "delete" ? "\u786E\u8BA4\u5220\u9664" : "\u521B\u5EFA")))),
        preview && /* @__PURE__ */ React.createElement(
          DocumentPreview,
          {
            file: preview.file,
            onClose: () => setPreview(void 0),
            onDownload: () => void run(() => bridge.openFile(scope, preview.entry.path))
          }
        )
      );
    }

    // src/entry.tsx
    var PANEL_ID = "plugin-documents";
    var LOCALE = "somnus-documents-plugin";
    var STYLE_MARK = "somnusDocumentsPlugin";
    function DocumentIcon({ size = 20 }) {
      return /* @__PURE__ */ React.createElement(
        "svg",
        {
          viewBox: "0 0 24 24",
          width: size,
          height: size,
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "1.6",
          strokeLinecap: "round",
          strokeLinejoin: "round"
        },
        /* @__PURE__ */ React.createElement("path", { d: "M7 3.5h7l3 3v14H7z" }),
        /* @__PURE__ */ React.createElement("path", { d: "M14 3.5v3.2h3.2" }),
        /* @__PURE__ */ React.createElement("path", { d: "M9.5 11h5M9.5 14.5h5" })
      );
    }
    function injectDocumentsStyles() {
      if (typeof document === "undefined" || document.head === null) return () => {
      };
      const selector = `style[data-${STYLE_MARK}="styles"]`;
      if (document.head.querySelector(selector) !== null) return () => {
      };
      const style = document.createElement("style");
      style.setAttribute("data-somnus-documents-plugin", "styles");
      style.textContent = native_documents_default;
      document.head.appendChild(style);
      return () => {
        style.remove();
      };
    }
    var inject = ["slots"];
    function apply(ctx) {
      ctx.effect(() => injectDocumentsStyles(), "somnus-documents-plugin: document styles");
      ctx.slots.inject("main", () => ctx.slots.register({
        name: "main",
        key: PANEL_ID,
        locale: LOCALE
      }, () => /* @__PURE__ */ React.createElement(NativeDocumentLibrary, null)));
      ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
        name: "sidebar.panellist",
        id: PANEL_ID,
        order: -9,
        locale: LOCALE,
        label: () => "\u6587\u6863"
      }, ({ size }) => /* @__PURE__ */ React.createElement(DocumentIcon, { size })));
    }

    return module.exports;
  },
});
