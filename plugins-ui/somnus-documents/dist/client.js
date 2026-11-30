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
    var native_documents_default = "/* Somnus \u6587\u6863\u63D2\u4EF6 \xB7 \u4E09\u680F\u5F0F\u6587\u6863\u7BA1\u7406\u5668\u6837\u5F0F\n * \u57FA\u4E8E docs/design/document-library-v1.html \u539F\u578B\uFF0C\u914D\u8272\u6CBF\u7528 Somnus \u54C1\u724C teal\uFF0C\n * \u5168\u90E8\u4F5C\u7528\u57DF\u6536\u5728 .sd-documents \u4E4B\u4E0B\uFF0C\u907F\u514D\u6C61\u67D3\u5BBF\u4E3B\u6837\u5F0F\u3002\n */\n.sd-documents {\n  /* design tokens\uFF08\u6D45\u8272\uFF1A\u767D\u5361 + Somnus \u54C1\u724C\u7EFF\uFF09 */\n  --sd-bg: #F2F8F4;\n  --sd-surface: #FFFFFF;\n  --sd-surface-2: #F7FBF8;\n  --sd-surface-3: #EDF5EF;\n  --sd-border: #DFEDE5;\n  --sd-border-strong: #C9DFD2;\n  --sd-text: #173A2E;\n  --sd-text-soft: #4F6A61;\n  --sd-muted: #6C837A;\n  --sd-faint: #9BB2A7;\n  --sd-teal: #2F7D6B;\n  --sd-teal-deep: #1F5D4E;\n  --sd-teal-soft: #DDEFE4;\n  --sd-teal-wash: rgba(47,125,107,.09);\n  --sd-shadow: 0 1px 2px rgba(23,58,46,.04), 0 1px 3px rgba(23,58,46,.03);\n  --sd-shadow-lg: 0 14px 38px rgba(23,58,46,.16);\n  --sd-radius: 10px;\n\n  --sd-pdf: #D94A4A;   --sd-pdf-bg: #FCEDED;\n  --sd-xls: #2E9E63;   --sd-xls-bg: #E7F6ED;\n  --sd-img: #8762C9;   --sd-img-bg: #F1EDFA;\n  --sd-md: #2E7DD1;    --sd-md-bg: #E8F2FC;\n  --sd-doc: #2F7D6B;   --sd-doc-bg: #E6F3ED;\n  --sd-txt: #6B7C86;   --sd-txt-bg: #EEF2F4;\n  --sd-folder: #C9962F;--sd-folder-bg: #FBF3E2;\n\n  box-sizing: border-box;\n  height: 100%;\n  min-height: 0;\n  background: var(--sd-bg);\n  color: var(--sd-text);\n  font: inherit;\n  font-size: 13px;\n  line-height: 1.55;\n  -webkit-font-smoothing: antialiased;\n  overflow: hidden;\n}\n.sd-documents[data-dark='true'] {\n  --sd-bg: #141D18;\n  --sd-surface: #1A251F;\n  --sd-surface-2: #1F2C25;\n  --sd-surface-3: #25352C;\n  --sd-border: #2C3E33;\n  --sd-border-strong: #3B5344;\n  --sd-text: #E4EFE8;\n  --sd-text-soft: #B7CCC0;\n  --sd-muted: #8FA79A;\n  --sd-faint: #6E8779;\n  --sd-teal: #86CDBD;\n  --sd-teal-deep: #A9E2D4;\n  --sd-teal-soft: #24463A;\n  --sd-teal-wash: rgba(134,205,189,.11);\n  --sd-shadow: 0 1px 2px rgba(0,0,0,.28);\n  --sd-shadow-lg: 0 14px 38px rgba(0,0,0,.45);\n\n  --sd-pdf: #F08A8A;  --sd-pdf-bg: rgba(240,138,138,.12);\n  --sd-xls: #69D6A0;  --sd-xls-bg: rgba(105,214,160,.12);\n  --sd-img: #B79AEF;  --sd-img-bg: rgba(183,154,239,.12);\n  --sd-md: #7FB8F0;   --sd-md-bg: rgba(127,184,240,.12);\n  --sd-doc: #86CDBD;  --sd-doc-bg: rgba(134,205,189,.12);\n  --sd-txt: #A9B8BF;  --sd-txt-bg: rgba(169,184,191,.12);\n  --sd-folder: #E2BE6B;--sd-folder-bg: rgba(226,190,107,.12);\n}\n.sd-documents *, .sd-dialog * { box-sizing: border-box; }\n.sd-documents button, .sd-documents input, .sd-documents select, .sd-dialog button,\n.sd-dialog input, .sd-dialog textarea { font: inherit; color: inherit; }\n.sd-documents button, .sd-dialog button { cursor: pointer; }\n.sd-documents :focus-visible, .sd-dialog :focus-visible { outline: 2px solid var(--sd-teal); outline-offset: 2px; }\n.sd-documents svg { display: block; }\n.sd-icon { width: 16px; height: 16px; flex: none; }\n\n/* ---------- app shell\uFF08\u4E09\u680F\uFF09 ------------------------------------------- */\n.sd-app { display: grid; grid-template-columns: 224px minmax(0,1fr); height: 100%; min-height: 0; }\n.sd-rail {\n  position: relative; z-index: 30; min-height: 0; display: flex; flex-direction: column;\n  background: var(--sd-surface); border-right: 1px solid var(--sd-border); overflow: hidden;\n}\n.sd-brand { height: 60px; flex: none; display: flex; align-items: center; gap: 10px; padding: 0 18px; border-bottom: 1px solid var(--sd-border); }\n.sd-brand-mark { width: 28px; height: 28px; flex: none; border-radius: 8px; background: var(--sd-teal); display: grid; place-items: center; color: #fff; }\n.sd-documents[data-dark='true'] .sd-brand-mark { color: #0B2A22; }\n.sd-brand-mark svg { width: 17px; height: 17px; }\n.sd-brand-name { font-size: 15px; font-weight: 700; letter-spacing: .02em; white-space: nowrap; }\n.sd-brand-tag { font-size: 9.5px; letter-spacing: .1em; color: var(--sd-faint); white-space: nowrap; }\n.sd-rail-scroll { overflow-y: auto; padding: 14px 10px; flex: 1; min-height: 0; }\n.sd-rail-label { font-size: 10px; letter-spacing: .14em; color: var(--sd-faint); padding: 8px 12px 6px; text-transform: uppercase; }\n.sd-rail-item {\n  display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 12px; margin-bottom: 2px;\n  border: 0; border-radius: 8px; background: transparent; color: var(--sd-text-soft); font-size: 13px; text-align: left;\n}\n.sd-rail-item:hover { background: var(--sd-surface-3); color: var(--sd-text); }\n.sd-rail-item.active { background: var(--sd-teal-soft); color: var(--sd-teal-deep); font-weight: 600; }\n.sd-rail-item .sd-icon { width: 17px; height: 17px; }\n.sd-rail-item .sd-count { margin-left: auto; font-size: 11px; color: var(--sd-muted); font-weight: 400; font-variant-numeric: tabular-nums; }\n.sd-rail-item .sd-ro { margin-left: auto; font-size: 10px; padding: 1px 6px; border-radius: 5px; background: var(--sd-surface-3); color: var(--sd-muted); }\n.sd-rail-sep { height: 1px; background: var(--sd-border); margin: 12px 10px; }\n\n/* \u76EE\u5F55\u6811 */\n.sd-tree { display: flex; flex-direction: column; gap: 1px; }\n.sd-tree-node-wrap[data-depth] { margin-left: calc(var(--sd-tree-depth, 0) * 0px); padding-left: calc(min(var(--sd-tree-depth, 0), 4) * 0px); }\n.sd-tree-node-wrap[data-depth='1'] { padding-left: 14px; }\n.sd-tree-node-wrap[data-depth='2'] { padding-left: 28px; }\n.sd-tree-node-wrap[data-depth='3'] { padding-left: 42px; }\n.sd-tree-node-wrap[data-depth='4'] { padding-left: 56px; }\n.sd-tree-node {\n  display: flex; align-items: center; gap: 6px; width: 100%; padding: 7px 10px; margin-bottom: 1px;\n  border: 0; border-radius: 8px; background: transparent; color: var(--sd-text-soft); font-size: 12.5px; text-align: left;\n}\n.sd-tree-node:hover { background: var(--sd-surface-3); }\n.sd-tree-node.active { background: var(--sd-teal-soft); color: var(--sd-teal-deep); font-weight: 600; }\n.sd-twisty { width: 14px; height: 14px; flex: none; color: var(--sd-faint); transition: transform .15s; }\n.sd-twisty[data-open='true'] { transform: rotate(90deg); }\n.sd-twisty-btn { display: grid; place-items: center; }\n.sd-folder-ic { width: 16px; height: 16px; flex: none; color: var(--sd-folder); }\n.sd-tree-node .sd-label { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }\n.sd-tree-node .sd-count { margin-left: auto; font-size: 11px; color: var(--sd-faint); }\n.sd-rail-foot { flex: none; margin: 12px 10px 0; padding-top: 10px; border-top: 1px solid var(--sd-border); font-size: 10.5px; color: var(--sd-faint); line-height: 1.7; }\n\n/* ---------- main / topbar ---------------------------------------------- */\n.sd-main { min-width: 0; display: flex; flex-direction: column; height: 100%; min-height: 0; }\n.sd-topbar {\n  height: 60px; flex: none; position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 12px;\n  padding: 0 22px; background: var(--sd-surface); border-bottom: 1px solid var(--sd-border);\n}\n.sd-icon-btn {\n  width: 32px; height: 32px; flex: none; display: grid; place-items: center;\n  border: 1px solid var(--sd-border); border-radius: 8px; background: var(--sd-surface); color: var(--sd-muted);\n}\n.sd-icon-btn:hover { background: var(--sd-surface-3); color: var(--sd-text); border-color: var(--sd-border-strong); }\n.sd-crumb { color: var(--sd-muted); font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.sd-crumb b { color: var(--sd-text); font-weight: 600; }\n.sd-crumb .sd-sep { margin: 0 8px; color: var(--sd-faint); }\n.sd-crumb button { border: 0; background: transparent; color: var(--sd-teal); padding: 0; font-size: 12.5px; }\n.sd-crumb button:hover { text-decoration: underline; }\n.sd-topbar-right { margin-left: auto; display: flex; align-items: center; gap: 10px; }\n.sd-theme-badge { font-size: 11.5px; color: var(--sd-muted); }\n.sd-avatar { width: 30px; height: 30px; border-radius: 50%; background: var(--sd-teal-soft); color: var(--sd-teal-deep); display: grid; place-items: center; font-size: 12px; font-weight: 700; }\n\n/* ---------- workspace\uFF1A\u4E2D\u680F + \u53F3\u680F ------------------------------------- */\n.sd-workspace { flex: 1; min-height: 0; overflow: auto; display: grid; grid-template-columns: minmax(0,1fr) 340px; gap: 16px; padding: 20px 22px 28px; }\n.sd-doc-panel { min-width: 0; display: flex; flex-direction: column; gap: 14px; }\n.sd-panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px 20px; flex-wrap: wrap; }\n.sd-panel-head h1 { margin: 0; font-size: 21px; font-weight: 650; letter-spacing: -.2px; }\n.sd-panel-head .sd-sub { margin: 5px 0 0; color: var(--sd-muted); font-size: 12px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }\n.sd-panel-head .sd-sub .sd-dot { width: 3px; height: 3px; border-radius: 50%; background: var(--sd-faint); }\n.sd-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }\n.sd-search {\n  display: flex; align-items: center; gap: 7px; height: 34px; padding: 0 11px; min-width: 210px;\n  border: 1px solid var(--sd-border-strong); border-radius: 8px; background: var(--sd-surface); color: var(--sd-muted);\n}\n.sd-search .sd-icon { width: 14px; height: 14px; }\n.sd-search input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; font-size: 12.5px; color: var(--sd-text); }\n.sd-search input::placeholder { color: var(--sd-faint); }\n.sd-search:focus-within { border-color: var(--sd-teal); box-shadow: 0 0 0 3px var(--sd-teal-wash); }\n.sd-btn {\n  height: 34px; display: inline-flex; align-items: center; gap: 7px; padding: 0 12px;\n  border: 1px solid var(--sd-border-strong); border-radius: 8px; background: var(--sd-surface); color: var(--sd-text-soft); font-size: 12.5px;\n}\n.sd-btn:hover:not(:disabled) { border-color: var(--sd-teal); color: var(--sd-teal-deep); background: var(--sd-surface-2); }\n.sd-btn.primary { border-color: var(--sd-teal); background: var(--sd-teal); color: #fff; }\n.sd-documents[data-dark='true'] .sd-btn.primary { color: #0B2A22; }\n.sd-btn.primary:hover:not(:disabled) { background: var(--sd-teal-deep); border-color: var(--sd-teal-deep); color: #fff; }\n.sd-documents[data-dark='true'] .sd-btn.primary:hover:not(:disabled) { color: #0B2A22; }\n.sd-btn:disabled { opacity: .5; cursor: default; }\n.sd-btn .sd-icon { width: 14px; height: 14px; }\n\n.sd-card { background: var(--sd-surface); border: 1px solid var(--sd-border); border-radius: var(--sd-radius); box-shadow: var(--sd-shadow); }\n.sd-listing { overflow: hidden; }\n.sd-listing-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--sd-border); }\n.sd-listing-head h2 { margin: 0; font-size: 13px; font-weight: 600; }\n.sd-listing-tools { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }\n.sd-cap { color: var(--sd-faint); font-size: 11px; font-variant-numeric: tabular-nums; }\n.sd-segments { display: inline-flex; padding: 3px; gap: 2px; border: 1px solid var(--sd-border); border-radius: 8px; background: var(--sd-surface-2); }\n.sd-segments button { border: 0; background: transparent; color: var(--sd-muted); font-size: 11.5px; padding: 5px 10px; border-radius: 6px; display: flex; align-items: center; gap: 5px; }\n.sd-segments button:hover { color: var(--sd-text); }\n.sd-segments button[aria-pressed='true'] { background: var(--sd-surface); color: var(--sd-teal-deep); font-weight: 600; box-shadow: var(--sd-shadow); }\n.sd-segments .sd-icon { width: 14px; height: 14px; }\n.sd-sort { height: 34px; padding: 0 28px 0 10px; border: 1px solid var(--sd-border-strong); border-radius: 8px; background: var(--sd-surface); font-size: 12.5px; color: var(--sd-text-soft); }\n\n/* \u7C7B\u578B\u8272\u6807 */\n.sd-type-badge {\n  flex: none; display: inline-flex; align-items: center; justify-content: center; height: 20px; min-width: 34px; padding: 0 5px;\n  border-radius: 5px; font-size: 9.5px; font-weight: 700; letter-spacing: .02em;\n}\n.sd-type-badge.tone-pdf { color: var(--sd-pdf); background: var(--sd-pdf-bg); }\n.sd-type-badge.tone-xls { color: var(--sd-xls); background: var(--sd-xls-bg); }\n.sd-type-badge.tone-img { color: var(--sd-img); background: var(--sd-img-bg); }\n.sd-type-badge.tone-md { color: var(--sd-md); background: var(--sd-md-bg); }\n.sd-type-badge.tone-doc { color: var(--sd-doc); background: var(--sd-doc-bg); }\n.sd-type-badge.tone-txt { color: var(--sd-txt); background: var(--sd-txt-bg); }\n.sd-type-badge.tone-folder { color: var(--sd-folder); background: var(--sd-folder-bg); }\n.sd-tag-inline { display: inline-flex; padding: 1px 7px; border-radius: 5px; font-size: 10.5px; font-weight: 600; }\n.sd-tag-inline.tone-pdf { color: var(--sd-pdf); background: var(--sd-pdf-bg); }\n.sd-tag-inline.tone-xls { color: var(--sd-xls); background: var(--sd-xls-bg); }\n.sd-tag-inline.tone-img { color: var(--sd-img); background: var(--sd-img-bg); }\n.sd-tag-inline.tone-md { color: var(--sd-md); background: var(--sd-md-bg); }\n.sd-tag-inline.tone-doc { color: var(--sd-doc); background: var(--sd-doc-bg); }\n.sd-tag-inline.tone-txt { color: var(--sd-txt); background: var(--sd-txt-bg); }\n.sd-tag-inline.tone-folder { color: var(--sd-folder); background: var(--sd-folder-bg); }\n\n/* \u5217\u8868 */\n.sd-table-wrap { overflow-x: auto; }\n.sd-table { width: 100%; border-collapse: collapse; min-width: 560px; }\n.sd-table thead th { text-align: left; padding: 9px 16px; background: var(--sd-surface-2); border-bottom: 1px solid var(--sd-border); color: var(--sd-muted); font-size: 11px; font-weight: 500; white-space: nowrap; }\n.sd-table thead th:last-child { text-align: right; }\n.sd-table tbody td { padding: 10px 16px; border-bottom: 1px solid var(--sd-border); font-size: 12.5px; color: var(--sd-text-soft); vertical-align: middle; }\n.sd-table tbody tr:last-child td { border-bottom: 0; }\n.sd-table tbody tr { cursor: pointer; }\n.sd-table tbody tr:hover { background: var(--sd-surface-2); }\n.sd-table tbody tr.selected { background: var(--sd-teal-wash); }\n.sd-table tbody tr.selected td:first-child { box-shadow: inset 3px 0 var(--sd-teal); }\n.sd-table tbody td:last-child { text-align: right; white-space: nowrap; }\n.sd-name-cell { display: flex; align-items: center; gap: 10px; min-width: 0; }\n.sd-name-cell > span { display: grid; min-width: 0; }\n.sd-name-cell .sd-name-text { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--sd-text); font-weight: 600; }\n.sd-name-cell .sd-name-sub { display: block; color: var(--sd-faint); font-size: 10.5px; font-weight: 400; }\n.sd-meta { color: var(--sd-muted); font-size: 11.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.sd-row-actions-cell .sd-btn { height: 26px; padding: 0 9px; font-size: 11.5px; }\n\n/* \u7F51\u683C */\n.sd-grid-view { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px,1fr)); gap: 12px; padding: 14px 16px; }\n.sd-tile { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 16px 10px 13px; border: 1px solid var(--sd-border); border-radius: 10px; background: var(--sd-surface); cursor: pointer; text-align: center; }\n.sd-tile:hover { border-color: var(--sd-border-strong); background: var(--sd-surface-2); }\n.sd-tile.selected { border-color: var(--sd-teal); background: var(--sd-teal-wash); box-shadow: 0 0 0 2px var(--sd-teal-wash); }\n.sd-tile .sd-file-icon { width: 72px; height: 82px; }\n.sd-tile .sd-file-icon svg { width: 36px; height: 36px; }\n.sd-tile-name { font-size: 12.5px; font-weight: 600; color: var(--sd-text); max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }\n.sd-tile-meta { font-size: 10.5px; color: var(--sd-faint); }\n\n.sd-file-icon { width: 88px; height: 104px; flex: none; border-radius: 10px; background: var(--sd-surface-2); border: 1px solid var(--sd-border); display: grid; place-items: center; position: relative; }\n.sd-file-icon svg { width: 46px; height: 46px; }\n.sd-file-icon .sd-file-ext { position: absolute; bottom: 9px; font-size: 10px; font-weight: 700; letter-spacing: .04em; }\n\n/* \u7A7A\u6001 */\n.sd-empty { padding: 48px 20px; text-align: center; color: var(--sd-muted); display: flex; flex-direction: column; align-items: center; gap: 4px; }\n.sd-empty svg { color: var(--sd-faint); margin-bottom: 6px; }\n.sd-empty b { display: block; color: var(--sd-text-soft); font-size: 13px; margin-bottom: 4px; }\n.sd-empty span { font-size: 11.5px; }\n\n/* \u62D6\u653E\u5BFC\u5165 / \u5171\u4EAB\u63D0\u793A */\n.sd-drop { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; margin: 14px 16px 16px; padding: 16px; border: 1px dashed var(--sd-border-strong); border-radius: 12px; background: var(--sd-surface-2); }\n.sd-drop[data-dragging='true'] { border-color: var(--sd-teal); background: var(--sd-teal-wash); }\n.sd-drop > .sd-icon { color: var(--sd-teal); }\n.sd-drop b { display: block; font-size: 12.5px; }\n.sd-drop div span { color: var(--sd-muted); font-size: 11.5px; }\n.sd-drop .sd-btn { margin-left: auto; }\n.sd-shared-note { margin: 16px; padding: 14px 16px; border: 1px dashed var(--sd-border); border-radius: 10px; color: var(--sd-muted); font-size: 12px; }\n.sd-error { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 12px 16px; padding: 10px 12px; border: 1px solid var(--sd-pdf); border-radius: 8px; color: var(--sd-pdf); font-size: 12.5px; overflow-wrap: anywhere; }\n.sd-error button { min-height: 26px; padding: 2px 8px; border: 1px solid currentColor; border-radius: 6px; background: transparent; color: inherit; font-size: 11.5px; }\n.sd-hint { margin: 0; color: var(--sd-faint); font-size: 11px; line-height: 1.6; }\n\n/* ---------- \u53F3\u680F\uFF1A\u8BE6\u60C5 -------------------------------------------------- */\n.sd-detail { position: sticky; top: 0; align-self: start; min-width: 0; display: flex; flex-direction: column; max-height: calc(100vh - 96px); overflow-y: auto; }\n.sd-detail-close { display: none; }\n.sd-detail-empty { padding: 60px 24px; text-align: center; color: var(--sd-faint); display: flex; flex-direction: column; align-items: center; gap: 4px; }\n.sd-detail-empty svg { color: var(--sd-faint); margin-bottom: 6px; }\n.sd-detail-empty b { display: block; color: var(--sd-muted); font-size: 13px; margin-bottom: 4px; }\n.sd-detail-empty span { font-size: 11.5px; }\n.sd-detail-top { padding: 18px; display: flex; flex-direction: column; align-items: center; text-align: center; border-bottom: 1px solid var(--sd-border); }\n.sd-detail-top h3 { margin: 12px 0 3px; font-size: 14.5px; font-weight: 650; word-break: break-all; }\n.sd-detail-where { color: var(--sd-faint); font-size: 11px; }\n.sd-detail-actions { display: flex; gap: 8px; justify-content: center; margin-top: 14px; flex-wrap: wrap; }\n.sd-detail-actions .sd-btn { height: 30px; font-size: 12px; padding: 0 10px; }\n.sd-detail-body { padding: 16px 18px; }\n.sd-detail-section { margin-bottom: 16px; }\n.sd-detail-section h4 { margin: 0 0 9px; font-size: 10px; letter-spacing: .12em; color: var(--sd-faint); text-transform: uppercase; }\n.sd-meta-list { display: flex; flex-direction: column; gap: 8px; margin: 0; }\n.sd-meta-row { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; }\n.sd-meta-row dt { color: var(--sd-muted); }\n.sd-meta-row dd { margin: 0; color: var(--sd-text-soft); text-align: right; font-variant-numeric: tabular-nums; word-break: break-all; }\n.sd-preview-box { border: 1px solid var(--sd-border); border-radius: 8px; background: var(--sd-surface-2); overflow: hidden; }\n.sd-preview-head { display: flex; align-items: center; justify-content: space-between; padding: 7px 10px; border-bottom: 1px solid var(--sd-border); font-size: 10.5px; color: var(--sd-faint); }\n.sd-preview-head .sd-dots { display: flex; gap: 4px; }\n.sd-preview-head .sd-dots i { width: 6px; height: 6px; border-radius: 50%; background: var(--sd-border-strong); }\n.sd-preview-canvas { padding: 14px; min-height: 150px; background: var(--sd-surface); font-size: 11.5px; color: var(--sd-text-soft); }\n.sd-preview-canvas pre { margin: 0; font-family: ui-monospace, Consolas, monospace; font-size: 11px; line-height: 1.7; white-space: pre-wrap; word-break: break-all; }\n.sd-detail-note { margin: 0; color: var(--sd-muted); font-size: 12px; }\n\n/* \u62BD\u5C49\u80CC\u666F */\n.sd-nav-backdrop, .sd-detail-backdrop { display: none; }\n\n/* ---------- \u5BF9\u8BDD\u6846 ----------------------------------------------------- */\n.sd-dialog {\n  border: 1px solid var(--sd-border-strong); border-radius: 12px; padding: 0; width: min(440px, calc(100vw - 32px));\n  background: var(--sd-surface); color: var(--sd-text); box-shadow: var(--sd-shadow-lg); font: inherit;\n}\n.sd-dialog::backdrop { background: rgba(10,30,22,.45); }\n.sd-dialog header { display: flex; align-items: center; justify-content: space-between; padding: 16px 18px; border-bottom: 1px solid var(--sd-border); }\n.sd-dialog header h2 { margin: 0; font-size: 15px; font-weight: 650; }\n.sd-dialog header button { border: 0; background: transparent; color: var(--sd-muted); font-size: 22px; line-height: 1; padding: 0 4px; }\n.sd-dialog form { padding: 18px; display: grid; gap: 14px; }\n.sd-dialog label { display: block; font-size: 12px; color: var(--sd-text-soft); }\n.sd-dialog label span { display: block; margin-bottom: 6px; color: var(--sd-muted); }\n.sd-dialog input, .sd-dialog textarea {\n  width: 100%; padding: 9px 10px; border: 1px solid var(--sd-border-strong); border-radius: 8px;\n  background: var(--sd-surface-2); color: var(--sd-text); font: inherit; font-size: 12.5px; outline: 0;\n}\n.sd-dialog input:focus, .sd-dialog textarea:focus { border-color: var(--sd-teal); box-shadow: 0 0 0 3px var(--sd-teal-wash); }\n.sd-dialog textarea { resize: vertical; min-height: 76px; }\n.sd-dialog footer { display: flex; justify-content: flex-end; gap: 8px; }\n.sd-preview { padding: 4px 18px; max-height: 65vh; overflow: auto; }\n.sd-preview pre { margin: 0; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }\n.sd-preview img { display: block; max-width: 100%; max-height: 60vh; object-fit: contain; margin: auto; }\n.sd-preview object { display: block; width: 100%; height: 55vh; }\n\n/* ---------- \u54CD\u5E94\u5F0F\uFF1A\u7A84\u5C4F\u5DE6/\u53F3\u680F\u53D8\u62BD\u5C49 --------------------------------- */\n@media (max-width: 1180px) {\n  .sd-workspace { grid-template-columns: minmax(0,1fr) 300px; gap: 12px; padding: 18px; }\n}\n@media (max-width: 980px) {\n  .sd-app { grid-template-columns: minmax(0,1fr); }\n  .sd-rail { position: fixed; left: 0; top: 0; bottom: 0; width: 224px; transform: translateX(-100%); transition: transform .22s ease; box-shadow: var(--sd-shadow-lg); }\n  .sd-documents[data-nav-open='true'] .sd-rail { transform: none; }\n  .sd-documents[data-nav-open='true'] .sd-nav-backdrop { display: block; position: fixed; inset: 0; background: rgba(10,30,22,.42); z-index: 25; }\n  .sd-workspace { grid-template-columns: minmax(0,1fr) 300px; }\n}\n@media (max-width: 780px) {\n  .sd-workspace { grid-template-columns: minmax(0,1fr); }\n  .sd-detail {\n    position: fixed; top: 0; right: 0; bottom: 0; width: min(360px,88vw); z-index: 40; max-height: none;\n    background: var(--sd-surface); border-left: 1px solid var(--sd-border); box-shadow: var(--sd-shadow-lg);\n    transform: translateX(100%); transition: transform .22s ease;\n  }\n  .sd-documents[data-detail-open='true'] .sd-detail { transform: none; }\n  .sd-documents[data-detail-open='true'] .sd-detail-backdrop { display: block; position: fixed; inset: 0; background: rgba(10,30,22,.42); z-index: 35; }\n  .sd-detail-close { display: grid; position: sticky; top: 0; align-self: flex-end; margin: 8px 8px -42px 0; width: 28px; height: 28px; z-index: 2; place-items: center; border: 1px solid var(--sd-border); border-radius: 7px; background: var(--sd-surface); color: var(--sd-muted); }\n  .sd-topbar { padding: 0 16px; }\n  .sd-crumb { font-size: 11.5px; }\n}\n@media (min-width: 781px) { .sd-detail-close { display: none; } }\n@media (max-width: 820px) {\n  .sd-workspace { padding: 14px 12px 24px; }\n  .sd-panel-head .sd-sub { width: 100%; }\n  .sd-toolbar { width: 100%; }\n  .sd-search { flex: 1 1 100%; }\n}\n@media (max-width: 480px) {\n  .sd-table thead th, .sd-table tbody td { padding: 8px 10px; }\n}\n@media (prefers-reduced-motion: reduce) {\n  .sd-documents *, .sd-dialog * { transition: none !important; }\n}\n";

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
        /* @__PURE__ */ React.createElement("div", { className: "sd-app" }, /* @__PURE__ */ React.createElement("aside", { className: "sd-rail", "aria-label": "\u6587\u6863\u7A7A\u95F4\u4E0E\u76EE\u5F55" }, /* @__PURE__ */ React.createElement("div", { className: "sd-brand" }, /* @__PURE__ */ React.createElement("span", { className: "sd-brand-mark", "aria-hidden": "true" }, /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M3 13h4l2-5 3 9 2.5-6 2 2H21" }))), /* @__PURE__ */ React.createElement("span", { className: "sd-brand-name" }, "Somnus"), /* @__PURE__ */ React.createElement("span", { className: "sd-brand-tag" }, "DOCS")), /* @__PURE__ */ React.createElement("div", { className: "sd-rail-scroll" }, /* @__PURE__ */ React.createElement("div", { className: "sd-rail-label" }, "\u6587\u6863\u7A7A\u95F4"), ["private", "shared"].map((value) => /* @__PURE__ */ React.createElement(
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
        })), /* @__PURE__ */ React.createElement("p", { className: "sd-rail-foot" }, "\u672C\u673A\u4E2A\u4EBA\u6587\u6863\u4E0E\u56E2\u961F\u5171\u4EAB\u8D44\u6599 \xB7 \u4F9B\u4F1A\u8BDD\u4E0E\u5DE5\u5177\u5F15\u7528", /* @__PURE__ */ React.createElement("br", null), "\u5171\u4EAB\u76EE\u5F55\u9700\u5728\u914D\u7F6E\u4E2D\u5FC3\u6388\u6743\u540E\u53EF\u89C1\u3002"))), /* @__PURE__ */ React.createElement("div", { className: "sd-main" }, /* @__PURE__ */ React.createElement("header", { className: "sd-topbar" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "sd-icon-btn", "aria-label": "\u5C55\u5F00\u6216\u6536\u8D77\u5DE6\u680F", onClick: () => setNavOpen((value) => !value) }, /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M4 7h16M4 12h16M4 17h16" }))), /* @__PURE__ */ React.createElement("div", { className: "sd-crumb" }, "\u5DE5\u4F5C\u53F0", /* @__PURE__ */ React.createElement("span", { className: "sd-sep" }, "/"), /* @__PURE__ */ React.createElement("b", null, "\u6587\u6863"), /* @__PURE__ */ React.createElement("span", { className: "sd-sep" }, "/"), /* @__PURE__ */ React.createElement("span", null, labels[scope]), folder.split("/").filter(Boolean).map((part, index, parts) => /* @__PURE__ */ React.createElement(import_react.Fragment, { key: part + index }, /* @__PURE__ */ React.createElement("span", { className: "sd-sep" }, "/"), /* @__PURE__ */ React.createElement("button", { type: "button", disabled: mutating, onClick: () => navigate(parts.slice(0, index + 1).join("/")) }, part)))), /* @__PURE__ */ React.createElement("div", { className: "sd-topbar-right" }, /* @__PURE__ */ React.createElement("span", { className: "sd-theme-badge", title: "\u660E\u6697\u4E3B\u9898\u8DDF\u968F\u5DE5\u4F5C\u53F0" }, dark ? "\u6DF1\u8272" : "\u6D45\u8272"), /* @__PURE__ */ React.createElement("span", { className: "sd-avatar", title: "Somnus" }, "S"))), /* @__PURE__ */ React.createElement("div", { className: "sd-workspace" }, /* @__PURE__ */ React.createElement("section", { className: "sd-doc-panel", "aria-label": "\u6587\u4EF6\u5217\u8868", "aria-busy": busy }, /* @__PURE__ */ React.createElement("div", { className: "sd-panel-head" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h1", null, scope === "private" ? "\u4E2A\u4EBA\u6587\u6863" : "\u5171\u4EAB\u6587\u6863"), /* @__PURE__ */ React.createElement("p", { className: "sd-sub" }, /* @__PURE__ */ React.createElement("span", null, folder || "\u5168\u90E8\u6587\u4EF6"), /* @__PURE__ */ React.createElement("span", { className: "sd-dot", "aria-hidden": "true" }), /* @__PURE__ */ React.createElement("span", null, scope === "private" ? "\u672C\u673A\u4E2A\u4EBA\u6587\u6863 \xB7 \u53EF\u5BFC\u5165\u3001\u65B0\u5EFA\u4E0E\u5220\u9664" : "\u56E2\u961F\u5171\u4EAB\u8D44\u6599 \xB7 \u53EA\u8BFB\uFF0C\u4E0D\u80FD\u5BFC\u5165\u6216\u65B0\u5EFA"))), /* @__PURE__ */ React.createElement("div", { className: "sd-toolbar" }, /* @__PURE__ */ React.createElement("label", { className: "sd-search" }, /* @__PURE__ */ React.createElement("svg", { className: "sd-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8" }, /* @__PURE__ */ React.createElement("circle", { cx: "11", cy: "11", r: "6.5" }), /* @__PURE__ */ React.createElement("path", { d: "M16 16l4 4", strokeLinecap: "round" })), /* @__PURE__ */ React.createElement(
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
        )), /* @__PURE__ */ React.createElement("button", { type: "button", className: "sd-btn", disabled: busy, onClick: () => setRevision((value) => value + 1) }, "\u5237\u65B0"))), error && /* @__PURE__ */ React.createElement("p", { className: "sd-error", role: "alert" }, error, " ", /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setRevision((value) => value + 1) }, "\u91CD\u8BD5")), /* @__PURE__ */ React.createElement("div", { className: "sd-card sd-listing" }, /* @__PURE__ */ React.createElement("div", { className: "sd-listing-head" }, /* @__PURE__ */ React.createElement("h2", null, "\u6587\u4EF6\u5217\u8868"), /* @__PURE__ */ React.createElement("div", { className: "sd-listing-tools" }, /* @__PURE__ */ React.createElement("span", { className: "sd-cap" }, filtered.length, " \u9879"), /* @__PURE__ */ React.createElement("div", { className: "sd-segments", role: "group", "aria-label": "\u89C6\u56FE\u5207\u6362" }, ["list", "grid"].map((mode) => /* @__PURE__ */ React.createElement(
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
        ) : /* @__PURE__ */ React.createElement("p", { className: "sd-shared-note" }, "\u5171\u4EAB\u6587\u6863\u4E3A\u53EA\u8BFB\uFF0C\u65E0\u6CD5\u5BFC\u5165\u3001\u65B0\u5EFA\u6216\u5220\u9664\u6587\u4EF6\u3002"))), /* @__PURE__ */ React.createElement("aside", { className: "sd-card sd-detail", "aria-label": "\u6587\u4EF6\u8BE6\u60C5\u4E0E\u9884\u89C8" }, detailPanel())))),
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
