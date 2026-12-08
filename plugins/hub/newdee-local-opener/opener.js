/**
 * newdee-local-opener · 前端注入脚本
 *
 * 在个人版 / 本地运行的 QwenPaw 控制台中，为文件预览抽屉（FilesDrawer）和
 * 展开工作区编辑器（TabbedEditor）工具栏添加：
 *   1. 「本地打开」：调用本机默认程序直接打开文件
 *   2. 「在访达/文件夹中显示」：在系统文件管理器中定位该文件
 *
 * 设计要点：
 *   - 零外部依赖，支持 ESM 与旧页面热安装，无需修改 QwenPaw 本体源码。
 *   - 仅在本地回环域名且后端返回 supported=true（非 Hub 远程模式）时注入。
 *   - 通过只读观察 fetch 请求与 qwenpaw:open-file-preview 事件追踪完整路径与作用域。
 *   - 卸载时自动拆除注入按钮、样式、监听器和 fetch 包装，无残留。
 */
(function () {
  "use strict";

  var PLUGIN_ID = "newdee-local-opener";
  var STYLE_ID = "newdee-local-opener-style";
  var TOAST_ID = "newdee-local-opener-toast";
  var BTN_ATTR = "data-newdee-local-opener";
  var LOCAL_HOSTS = {
    localhost: true,
    "127.0.0.1": true,
    "::1": true,
    "[::1]": true,
    "tauri.localhost": true,
  };

  var state = window.__qwenpawLocalOpenerState;
  if (state && state.active) {
    if (typeof state.scan === "function") state.scan();
    return;
  }

  if (typeof window.__qwenpawLocalOpenerNativeFetch !== "function") {
    window.__qwenpawLocalOpenerNativeFetch = window.fetch;
  }
  var NATIVE_FETCH = window.__qwenpawLocalOpenerNativeFetch;

  var disposed = false;
  var backendSupported = null; // null = unknown, true/false = probed
  var backendPlatform = "";
  var statusInFlight = null;

  var activeDrawerTarget = null;
  var lastObservedTarget = null;
  var knownTargetsByPath = new Map();
  var knownTargetsByName = new Map();

  var observer = null;
  var scanScheduled = false;
  var uninstallTimer = null;
  var toastTimer = null;
  var patchedFetch = null;

  function isLocalOrigin() {
    try {
      var host = String(window.location.hostname || "").toLowerCase();
      return Boolean(LOCAL_HOSTS[host]);
    } catch (e) {
      return false;
    }
  }

  function isZhLocale() {
    try {
      var downloadBtn = document.querySelector(
        'button[aria-label="下载"], button[aria-label="Download"]',
      );
      if (downloadBtn) {
        return downloadBtn.getAttribute("aria-label") === "下载";
      }
      var lang = String(
        document.documentElement.lang || navigator.language || "",
      ).toLowerCase();
      return lang.indexOf("zh") === 0;
    } catch (e) {
      return true;
    }
  }

  function labels() {
    var zh = isZhLocale();
    var plat = backendPlatform || guessClientPlatform();
    var revealText;
    if (zh) {
      revealText =
        plat === "darwin"
          ? "在访达中显示"
          : plat.indexOf("win") === 0
          ? "在资源管理器中显示"
          : "在文件夹中显示";
    } else {
      revealText =
        plat === "darwin"
          ? "Reveal in Finder"
          : plat.indexOf("win") === 0
          ? "Reveal in Explorer"
          : "Reveal in Folder";
    }
    return {
      open: zh ? "本地打开" : "Open locally",
      reveal: revealText,
      missingTarget: zh
        ? "未获取到文件路径，请重新点击该文件后再试"
        : "File path unavailable; please reopen the file and try again",
      openFailed: zh ? "本地打开失败" : "Failed to open locally",
      hubUnsupported: zh
        ? "远程 Hub 模式不支持直接打开本地文件"
        : "Direct local open is unavailable in remote Hub mode",
    };
  }

  function guessClientPlatform() {
    try {
      var ua = String(navigator.platform || navigator.userAgent || "").toLowerCase();
      if (ua.indexOf("mac") !== -1) return "darwin";
      if (ua.indexOf("win") !== -1) return "win32";
      return "linux";
    } catch (e) {
      return "";
    }
  }

  function getApiUrl(path) {
    try {
      var host = window.QwenPaw && window.QwenPaw.host;
      if (host && typeof host.getApiUrl === "function") {
        return host.getApiUrl(path);
      }
    } catch (e) {}
    return path.indexOf("/api") === 0 ? path : "/api" + path;
  }

  function getAuthToken() {
    try {
      var host = window.QwenPaw && window.QwenPaw.host;
      if (host && typeof host.getApiToken === "function") {
        var token = host.getApiToken();
        if (token) return token;
      }
    } catch (e) {}
    try {
      return window.localStorage.getItem("qwenpaw_auth_token") || "";
    } catch (e) {
      return "";
    }
  }

  function apiFetch(path, init) {
    try {
      var host = window.QwenPaw && window.QwenPaw.host;
      if (host && typeof host.fetch === "function") {
        return host.fetch(path, init);
      }
    } catch (e) {}
    var headers = Object.assign({}, (init && init.headers) || {});
    var token = getAuthToken();
    if (token && !headers.Authorization) {
      headers.Authorization = "Bearer " + token;
    }
    return NATIVE_FETCH.call(
      window,
      getApiUrl(path),
      Object.assign({}, init || {}, { headers: headers }),
    );
  }

  function readHeader(headers, targetName) {
    if (!headers) return "";
    var lower = targetName.toLowerCase();
    try {
      if (typeof headers.get === "function") {
        return headers.get(targetName) || headers.get(lower) || "";
      }
      if (Array.isArray(headers)) {
        for (var i = 0; i < headers.length; i++) {
          if (
            Array.isArray(headers[i]) &&
            String(headers[i][0] || "").toLowerCase() === lower
          ) {
            return String(headers[i][1] || "");
          }
        }
        return "";
      }
      var keys = Object.keys(headers);
      for (var k = 0; k < keys.length; k++) {
        if (keys[k].toLowerCase() === lower) {
          return String(headers[keys[k]] || "");
        }
      }
    } catch (e) {}
    return "";
  }

  function normalizePathKey(p) {
    return String(p || "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/^(?:\.\/)+/, "");
  }

  function baseName(p) {
    var norm = normalizePathKey(p);
    var parts = norm.split("/");
    return parts[parts.length - 1] || norm;
  }

  function extractPreviewFilePath(url) {
    var marker = "/files/preview/";
    var idx = url.indexOf(marker);
    if (idx < 0) return "";
    var raw = url.slice(idx + marker.length).split(/[?#]/, 1)[0];
    if (!raw) return "";
    try {
      var decoded = decodeURIComponent(raw).replace(/\\/g, "/");
      decoded = decoded.replace(/^\/+([a-z]:\/)/i, "$1");
      if (/^[a-z]:\//i.test(decoded)) return decoded;
      return "/" + decoded.replace(/^\/+/, "");
    } catch (e) {
      return "";
    }
  }

  function recordTarget(target) {
    if (!target || !target.path) return;
    var normalized = normalizePathKey(target.path);
    var entry = {
      source: target.source || "workspace",
      path: target.path,
      root: target.root || "project",
      artifactUrl: target.artifactUrl || undefined,
      chatId: target.chatId || undefined,
      projectDir: target.projectDir || undefined,
      agentId: target.agentId || undefined,
    };
    lastObservedTarget = entry;
    if (normalized) {
      knownTargetsByPath.set(normalized, entry);
      if (knownTargetsByPath.size > 300) {
        var firstKey = knownTargetsByPath.keys().next().value;
        knownTargetsByPath.delete(firstKey);
      }
    }
    var name = baseName(normalized);
    if (name) {
      knownTargetsByName.set(name, entry);
      if (knownTargetsByName.size > 300) {
        var firstName = knownTargetsByName.keys().next().value;
        knownTargetsByName.delete(firstName);
      }
    }
  }

  function observeFetchCall(input, init) {
    try {
      var rawUrl =
        typeof input === "string"
          ? input
          : input && typeof input.url === "string"
          ? input.url
          : "";
      if (!rawUrl) return;
      var parsed = new URL(rawUrl, window.location.origin);
      var pathname = parsed.pathname || "";
      var headers = (init && init.headers) || (input && input.headers) || null;
      var chatId = readHeader(headers, "X-Chat-Id");
      var projectDir = readHeader(headers, "X-Session-Project-Dir");
      var agentId = readHeader(headers, "X-Agent-Id");

      if (
        /\/workspace\/(?:file-metadata|file-content|file-download)$/.test(
          pathname,
        )
      ) {
        var wsPath = parsed.searchParams.get("path") || "";
        var wsRoot = parsed.searchParams.get("root") || "project";
        if (wsPath) {
          recordTarget({
            source: "workspace",
            path: wsPath,
            root: wsRoot,
            chatId: chatId,
            projectDir: projectDir,
            agentId: agentId,
          });
        }
        return;
      }

      if (pathname.indexOf("/files/preview/") !== -1) {
        var attPath = extractPreviewFilePath(pathname);
        if (attPath) {
          recordTarget({
            source: "attachment",
            path: attPath,
            artifactUrl: rawUrl,
            chatId: chatId,
            projectDir: projectDir,
            agentId: agentId,
          });
        }
        return;
      }

      var profileMatch = /\/workspace\/files\/([^/]+)$/.exec(pathname);
      if (profileMatch) {
        recordTarget({
          source: "profile",
          path: decodeURIComponent(profileMatch[1]),
          agentId: agentId,
        });
        return;
      }

      var memMatch = /\/workspace\/memory\/(daily|digest)\/(.+)$/.exec(
        pathname,
      );
      if (memMatch) {
        recordTarget({
          source: memMatch[1],
          path: decodeURIComponent(memMatch[2]),
          agentId: agentId,
        });
      }
    } catch (e) {}
  }

  function installFetchObserver() {
    if (typeof window.fetch !== "function") return;
    var currentFetch = window.fetch;
    patchedFetch = function (input, init) {
      if (!disposed) {
        observeFetchCall(input, init);
      }
      return currentFetch.apply(this, arguments);
    };
    window.fetch = patchedFetch;
  }

  function onOpenPreviewEvent(event) {
    try {
      var detail = event && event.detail;
      var target = detail && detail.target;
      if (!target || !target.path) return;
      var entry = {
        source: target.source || "workspace",
        path: target.path,
        root: target.root || "project",
        artifactUrl: target.artifactUrl || undefined,
      };
      activeDrawerTarget = entry;
      recordTarget(entry);
      scheduleScan();
    } catch (e) {}
  }

  function probeBackendStatus() {
    if (disposed || !isLocalOrigin()) {
      backendSupported = false;
      return Promise.resolve(false);
    }
    if (backendSupported !== null) {
      return Promise.resolve(backendSupported);
    }
    if (statusInFlight) return statusInFlight;

    statusInFlight = apiFetch("/" + PLUGIN_ID + "/status", { method: "GET" })
      .then(function (resp) {
        if (resp.status === 401 || resp.status === 403) {
          return null;
        }
        if (!resp.ok) return null;
        return resp.json();
      })
      .then(function (data) {
        if (!data || typeof data.supported !== "boolean") return null;
        backendSupported = data.supported;
        if (typeof data.platform === "string") {
          backendPlatform = data.platform;
        }
        if (!backendSupported) {
          removeInjectedButtons();
        } else {
          scheduleScan();
        }
        return backendSupported;
      })
      .catch(function () {
        return null;
      })
      .finally(function () {
        statusInFlight = null;
      });

    return statusInFlight;
  }

  function showToast(text, isError) {
    try {
      var el = document.getElementById(TOAST_ID);
      if (!el) {
        el = document.createElement("div");
        el.id = TOAST_ID;
        document.body.appendChild(el);
      }
      el.textContent = text;
      el.setAttribute("data-kind", isError ? "error" : "info");
      el.classList.add("is-visible");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        el.classList.remove("is-visible");
      }, 2800);
    } catch (e) {}
  }

  function resolveDrawerTarget(drawer) {
    var titleEl = drawer.querySelector("header strong");
    var filename = titleEl ? String(titleEl.textContent || "").trim() : "";

    if (
      activeDrawerTarget &&
      (!filename || baseName(activeDrawerTarget.path) === filename)
    ) {
      var matched =
        knownTargetsByPath.get(normalizePathKey(activeDrawerTarget.path)) ||
        activeDrawerTarget;
      return Object.assign({}, activeDrawerTarget, matched);
    }

    if (
      lastObservedTarget &&
      (!filename || baseName(lastObservedTarget.path) === filename)
    ) {
      return lastObservedTarget;
    }

    if (filename && knownTargetsByName.has(filename)) {
      return knownTargetsByName.get(filename);
    }

    return null;
  }

  function resolveEditorTarget(toolbar) {
    var nameEl = toolbar.querySelector('[class*="fileName"]');
    var displayPath = nameEl ? String(nameEl.textContent || "").trim() : "";
    if (!displayPath) return lastObservedTarget;

    var norm = normalizePathKey(displayPath);
    if (knownTargetsByPath.has(norm)) {
      return knownTargetsByPath.get(norm);
    }

    var name = baseName(norm);
    if (
      lastObservedTarget &&
      (normalizePathKey(lastObservedTarget.path) === norm ||
        baseName(lastObservedTarget.path) === name)
    ) {
      return lastObservedTarget;
    }

    if (name && knownTargetsByName.has(name)) {
      return knownTargetsByName.get(name);
    }

    return {
      source: "workspace",
      path: displayPath,
      root: "project",
    };
  }

  function triggerLocalAction(btn, target, action) {
    var text = labels();
    if (backendSupported === false) {
      showToast(text.hubUnsupported, true);
      return;
    }
    if (!target || !target.path) {
      showToast(text.missingTarget, true);
      return;
    }
    if (btn.getAttribute("data-busy") === "1") return;

    btn.setAttribute("data-busy", "1");
    btn.disabled = true;

    var headers = { "Content-Type": "application/json" };
    if (target.chatId) headers["X-Chat-Id"] = target.chatId;
    if (!target.chatId && target.projectDir) {
      headers["X-Session-Project-Dir"] = target.projectDir;
    }
    if (target.agentId) headers["X-Agent-Id"] = target.agentId;

    apiFetch("/" + PLUGIN_ID + "/open", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        action: action,
        source: target.source || "workspace",
        path: target.path,
        root: target.root || "project",
        artifact_url: target.artifactUrl || null,
      }),
    })
      .then(function (resp) {
        if (resp.ok) return null;
        return resp
          .json()
          .catch(function () {
            return {};
          })
          .then(function (err) {
            var detail =
              (err && (err.detail || err.message)) || "HTTP " + resp.status;
            throw new Error(detail);
          });
      })
      .catch(function (err) {
        var msg = err && err.message ? err.message : "";
        showToast(
          msg ? text.openFailed + "：" + msg : text.openFailed,
          true,
        );
      })
      .finally(function () {
        btn.removeAttribute("data-busy");
        btn.disabled = false;
      });
  }

  function svgIcon(action, size) {
    var s = size || 16;
    if (action === "reveal") {
      return (
        '<svg width="' +
        s +
        '" height="' +
        s +
        '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>' +
        "</svg>"
      );
    }
    return (
      '<svg width="' +
      s +
      '" height="' +
      s +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M15 3h6v6"/>' +
      '<path d="M10 14 21 3"/>' +
      '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>' +
      "</svg>"
    );
  }

  function createActionButton(action, baseClassName, iconSize, onResolve) {
    var text = labels();
    var label = action === "reveal" ? text.reveal : text.open;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = (baseClassName ? baseClassName + " " : "") + "newdee-local-opener-btn";
    btn.setAttribute(BTN_ATTR, action);
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.innerHTML = svgIcon(action, iconSize);
    btn.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      triggerLocalAction(btn, onResolve(), action);
    });
    return btn;
  }

  function findDrawerFullscreenButton(header) {
    var byLabel = header.querySelector(
      'button[aria-label="全屏预览"], button[aria-label="退出全屏预览"], ' +
        'button[aria-label="Enter fullscreen"], button[aria-label="Exit fullscreen"]',
    );
    if (byLabel) return byLabel;
    var closeBtn = header.querySelector(
      'button[aria-label="关闭"], button[aria-label="Close"]',
    );
    if (closeBtn && closeBtn.previousElementSibling instanceof HTMLButtonElement) {
      return closeBtn.previousElementSibling;
    }
    return null;
  }

  function isWorkspaceExpandedDrawer(drawer, header) {
    if (drawer.querySelector('[class*="documentActions"]')) return true;
    var btns = header.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      var txt = String(btns[i].textContent || "").trim();
      if (txt === "返回预览" || txt === "Back to preview") return true;
    }
    return false;
  }

  function syncDrawerButtons() {
    var drawers = document.querySelectorAll(
      'aside[aria-label="文件"], aside[aria-label="Files"]',
    );
    for (var i = 0; i < drawers.length; i++) {
      var drawer = drawers[i];
      var header = drawer.querySelector("header");
      if (!header) continue;

      var existing = header.querySelectorAll("[" + BTN_ATTR + "]");
      if (isWorkspaceExpandedDrawer(drawer, header)) {
        for (var r = 0; r < existing.length; r++) {
          existing[r].remove();
        }
        continue;
      }

      if (existing.length === 2) continue;
      for (var c = 0; c < existing.length; c++) {
        existing[c].remove();
      }

      var fullscreenBtn = findDrawerFullscreenButton(header);
      if (!fullscreenBtn) continue;

      var refDownload = header.querySelector(
        'button[aria-label="下载"], button[aria-label="Download"]',
      );
      var baseCls = (refDownload && refDownload.className) || fullscreenBtn.className || "";

      var openBtn = createActionButton("open", baseCls, 16, function () {
        return resolveDrawerTarget(drawer);
      });
      var revealBtn = createActionButton("reveal", baseCls, 16, function () {
        return resolveDrawerTarget(drawer);
      });

      header.insertBefore(openBtn, fullscreenBtn);
      header.insertBefore(revealBtn, fullscreenBtn);
    }
  }

  function syncEditorButtons() {
    var actionGroups = document.querySelectorAll('[class*="documentActions"]');
    for (var i = 0; i < actionGroups.length; i++) {
      var group = actionGroups[i];
      var toolbar = group.closest('[class*="toolbar"]');
      if (!toolbar) continue;

      var existing = group.querySelectorAll("[" + BTN_ATTR + "]");
      if (existing.length === 2) continue;
      for (var c = 0; c < existing.length; c++) {
        existing[c].remove();
      }

      var downloadBtn = group.querySelector(
        'button[aria-label="下载"], button[aria-label="Download"]',
      );
      var copyBtn = group.querySelector(
        'button[aria-label="复制"], button[aria-label="Copy"]',
      );
      var refBtn = downloadBtn || copyBtn;
      if (!refBtn) continue;

      var baseCls = refBtn.className || "";
      var openBtn = createActionButton("open", baseCls, 13, function () {
        return resolveEditorTarget(toolbar);
      });
      var revealBtn = createActionButton("reveal", baseCls, 13, function () {
        return resolveEditorTarget(toolbar);
      });

      var anchor = refBtn.nextSibling;
      group.insertBefore(openBtn, anchor);
      group.insertBefore(revealBtn, anchor);
    }
  }

  function scanDom() {
    if (disposed || !isLocalOrigin()) return;
    if (backendSupported === false) return;

    var hasTargetSurface = Boolean(
      document.querySelector('aside[aria-label="文件"], aside[aria-label="Files"]') ||
        document.querySelector('[class*="documentActions"]'),
    );
    if (!hasTargetSurface) return;

    if (backendSupported === null) {
      void probeBackendStatus();
    }

    syncDrawerButtons();
    syncEditorButtons();
  }

  function scheduleScan() {
    if (disposed || scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(function () {
      scanScheduled = false;
      scanDom();
    });
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent =
      "button[" +
      BTN_ATTR +
      "][data-busy='1']{opacity:.55;cursor:wait!important}" +
      "#" +
      TOAST_ID +
      "{position:fixed;top:18px;left:50%;transform:translate(-50%,-10px);" +
      "z-index:99999;padding:8px 14px;border-radius:8px;font-size:13px;" +
      "line-height:1.4;color:#fff;background:rgba(24,24,27,.92);" +
      "box-shadow:0 8px 24px rgba(0,0,0,.18);opacity:0;pointer-events:none;" +
      "transition:opacity .18s ease,transform .18s ease;max-width:min(88vw,460px);}" +
      "#" +
      TOAST_ID +
      "[data-kind='error']{background:#dc2626;}" +
      "#" +
      TOAST_ID +
      ".is-visible{opacity:1;transform:translate(-50%,0);}";
    (document.head || document.documentElement).appendChild(style);
  }

  function removeInjectedButtons() {
    var btns = document.querySelectorAll("[" + BTN_ATTR + "]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].remove();
    }
  }

  function onAuthChanged() {
    backendSupported = null;
    void probeBackendStatus();
  }

  function teardown() {
    if (disposed) return;
    disposed = true;
    if (window.__qwenpawLocalOpenerState) {
      window.__qwenpawLocalOpenerState.active = false;
    }

    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (uninstallTimer) {
      clearInterval(uninstallTimer);
      uninstallTimer = null;
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    window.removeEventListener("qwenpaw:open-file-preview", onOpenPreviewEvent);
    window.removeEventListener("qwenpaw:auth-changed", onAuthChanged);

    try {
      if (patchedFetch && window.fetch === patchedFetch) {
        window.fetch = NATIVE_FETCH;
      }
    } catch (e) {}

    removeInjectedButtons();
    var st = document.getElementById(STYLE_ID);
    if (st && st.parentNode) st.parentNode.removeChild(st);
    var toast = document.getElementById(TOAST_ID);
    if (toast && toast.parentNode) toast.parentNode.removeChild(toast);
  }

  function watchUninstall() {
    if (typeof setInterval !== "function") return;
    uninstallTimer = setInterval(function () {
      if (disposed) return;
      var url = getApiUrl("/frontend_plugin");
      var token = getAuthToken();
      var init = token ? { headers: { Authorization: "Bearer " + token } } : {};
      NATIVE_FETCH.call(window, url, init)
        .then(function (resp) {
          return resp.ok ? resp.json() : null;
        })
        .then(function (list) {
          if (!Array.isArray(list)) return;
          var present = list.some(function (p) {
            return p && p.id === PLUGIN_ID;
          });
          if (!present) {
            teardown();
          }
        })
        .catch(function () {});
    }, 5000);
  }

  if (!isLocalOrigin()) return;

  window.__qwenpawLocalOpenerState = {
    active: true,
    scan: scheduleScan,
    teardown: teardown,
  };

  injectStyle();
  installFetchObserver();
  window.addEventListener("qwenpaw:open-file-preview", onOpenPreviewEvent);
  window.addEventListener("qwenpaw:auth-changed", onAuthChanged);

  if (typeof MutationObserver === "function" && document.body) {
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true });
  }

  if (getAuthToken()) {
    void probeBackendStatus();
  }
  scheduleScan();
  watchUninstall();
})();
