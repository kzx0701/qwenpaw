/**
 * 云之家频道 · 前端增强
 *
 * 四件事：
 *   1. 频道名注入「云之家」（控制台标题走语言包，不读 label）；
 *   2. 跨机器部署时修正插件图标 URL 的 host 为当前 location.origin；
 *   3. 「机器人 Webhook 地址」字段下方增加快捷跳转与测试连接按钮；
 *   4. Webhook 输入框失焦即校验格式，粘错马上提示。
 *
 * 约束：单文件 ESM，不可用相对路径 import（宿主用 blob URL 动态
 * import）。这里用绝对 URL，宿主同源。
 */

const PLUGIN_ID = "yunzhijia-channel";
const CHANNEL_KEY = "yunzhijia";
const CREATE_URL =
  "https://www.yunzhijia.com/home/?m=open&a=login&redirectUrl=%2Fim%2FpersonalRobotCreate";

const LABELS = {
  zh: "云之家",
  "zh-CN": "云之家",
  "zh-TW": "雲之家",
  en: "YunZhiJia",
  "en-US": "YunZhiJia",
};

// ────────────────────────── 1. 语言包注入 ──────────────────────────

function baseUrl() {
  const host = window.QwenPaw && window.QwenPaw.host;
  if (host && typeof host.apiBaseUrl === "string") return host.apiBaseUrl;
  return "";
}

/**
 * 找出主 bundle 的 URL。
 *
 * Web 端：index.html 里有一个 <script type="module" src="/assets/index-xxx.js">
 * 客户端（Tauri）：先加载 tauri.html 引导页，再 navigate 到后端托管的
 *   console。导航完成后 DOM 与 Web 端一致，但引导页阶段那个 script
 *   指向 bootstrap，不能直接用。
 *
 * 因此这里不认第一个 script，而是挑「看起来像主 bundle」的：
 * 路径里带 /assets/ 且是 .js，优先名字含 index 的。
 */
function candidateBundleUrls() {
  const urls = [];
  const scripts = document.querySelectorAll("script[src]");
  for (const el of scripts) {
    const src = el.getAttribute("src") || "";
    if (!/\.js(\?|$)/.test(src)) continue;
    if (!/\/assets\//.test(src)) continue;
    urls.push(src);
  }
  // index-* 主包优先
  urls.sort((a, b) => {
    const ai = /\/index[-.]/.test(a) ? 0 : 1;
    const bi = /\/index[-.]/.test(b) ? 0 : 1;
    return ai - bi;
  });
  return urls;
}

function absUrl(src) {
  return /^https?:/i.test(src)
    ? src
    : new URL(src, window.location.origin).href;
}

/** 从模块导出里找 i18next 实例（不依赖固定导出名）。 */
async function i18nFromBundle() {
  for (const src of candidateBundleUrls()) {
    let mod;
    try {
      mod = await import(/* @vite-ignore */ absUrl(src));
    } catch (e) {
      continue;
    }
    if (!mod) continue;
    // 1) 已知别名 A
    const known = mod.A;
    if (known && typeof known.addResourceBundle === "function") return known;
    // 2) 扫一遍导出，找带 i18next 特征的对象
    for (const key of Object.keys(mod)) {
      const v = mod[key];
      if (
        v &&
        typeof v === "object" &&
        typeof v.addResourceBundle === "function" &&
        typeof v.t === "function" &&
        typeof v.changeLanguage === "function"
      ) {
        return v;
      }
    }
  }
  return null;
}

function i18nFromGlobals() {
  const cands = [
    window.i18n,
    window.__i18n,
    window.QwenPaw && window.QwenPaw.i18n,
    window.QwenPaw && window.QwenPaw.host && window.QwenPaw.host.i18n,
  ];
  for (const c of cands) {
    if (c && typeof c.addResourceBundle === "function") return c;
  }
  return null;
}

/** 从 React 根 fiber 找 i18n context（最后一道兜底）。 */
function i18nFromFiber() {
  try {
    const root = document.getElementById("root");
    if (!root) return null;
    const key = Object.keys(root).find((k) =>
      k.startsWith("__reactContainer"),
    );
    if (!key) return null;
    const seen = new Set();
    const queue = [root[key]];
    let steps = 0;
    while (queue.length && steps < 30000) {
      steps += 1;
      const node = queue.shift();
      if (!node || seen.has(node)) continue;
      seen.add(node);
      const value = node.memoizedProps && node.memoizedProps.value;
      if (value && typeof value === "object") {
        const inst = value.i18n;
        if (inst && typeof inst.addResourceBundle === "function") return inst;
      }
      if (node.child) queue.push(node.child);
      if (node.sibling) queue.push(node.sibling);
    }
  } catch (e) {
    /* 忽略 */
  }
  return null;
}

function applyLabels(i18n) {
  if (!i18n) return false;
  let ok = false;
  for (const [lng, text] of Object.entries(LABELS)) {
    try {
      i18n.addResourceBundle(
        lng,
        "translation",
        { channels: { channelNames: { [CHANNEL_KEY]: text } } },
        true,
        true,
      );
      ok = true;
    } catch (e) {
      /* 单个语言失败不影响其他 */
    }
  }
  if (!ok) return false;
  try {
    i18n.changeLanguage(i18n.language);
  } catch (e) {
    /* 触发重渲染失败也无妨 */
  }
  return true;
}

async function injectLabels() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    let inst = null;
    try {
      inst = await i18nFromBundle();
    } catch (e) {
      /* 继续尝试其他路径 */
    }
    if (!inst) inst = i18nFromGlobals();
    if (!inst) inst = i18nFromFiber();
    if (applyLabels(inst)) {
      console.info(`[${PLUGIN_ID}] 频道名已注入「云之家」`);
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  console.warn(`[${PLUGIN_ID}] 未能注入频道名，将使用默认名`);
}

// ────────────────────── 1.5 跨机器/鉴权加载频道图标 ──────────────────────

const OLD_ICON_FRAGMENT = `/api/plugins/${PLUGIN_ID}/files/`;
const PUBLIC_ICON_PATH = `/api/frontend_plugin/${PLUGIN_ID}/files/assets/icon.png`;

function getAuthToken() {
  const host = window.QwenPaw && window.QwenPaw.host;
  if (host && typeof host.getApiToken === "function") {
    const token = host.getApiToken();
    if (token) return token;
  }
  try {
    return window.localStorage.getItem("qwenpaw_auth_token") || "";
  } catch (e) {
    return "";
  }
}

function iconApiUrl() {
  const host = window.QwenPaw && window.QwenPaw.host;
  if (host && typeof host.getApiUrl === "function") {
    return new URL(
      host.getApiUrl(`/frontend_plugin/${PLUGIN_ID}/files/assets/icon.png`),
      window.location.origin,
    ).href;
  }
  return `${window.location.origin}${PUBLIC_ICON_PATH}`;
}

let iconBlobPromise = null;
let resolvedBlobUrl = "";

/**
 * 通过带 Bearer token 的 fetch 拉取图标并转为 blob URL。
 * Hub 反代 / 带鉴权模式下 <img> 原生请求无法携带请求头会 401，
 * 转成 blob URL 后可同时用于 <img> 与 CSS background-image。
 */
function getAuthedIconBlobUrl() {
  if (resolvedBlobUrl) return Promise.resolve(resolvedBlobUrl);
  if (iconBlobPromise) return iconBlobPromise;

  iconBlobPromise = (async () => {
    try {
      const token = getAuthToken();
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const resp = await fetch(iconApiUrl(), { headers });
      if (!resp.ok) {
        iconBlobPromise = null;
        return "";
      }
      const blob = await resp.blob();
      if (!blob || blob.size === 0) {
        iconBlobPromise = null;
        return "";
      }
      resolvedBlobUrl = URL.createObjectURL(blob);
      return resolvedBlobUrl;
    } catch (e) {
      iconBlobPromise = null;
      return "";
    }
  })();
  return iconBlobPromise;
}

/**
 * 拦截 /config/channels/schemas 响应：
 * - 带鉴权环境置空 icon，避免 <img> 发无头请求在控制台报 401 / ERR_CONNECTION_REFUSED，
 *   由 fixIconHost() 使用带 token 的 blob URL 渲染；
 * - 无鉴权环境直接修正为当前同源地址。
 */
function patchSchemasFetch() {
  if (typeof window === "undefined" || typeof window.fetch !== "function") {
    return;
  }
  if (window.__yzjSchemasFetchPatched) return;
  window.__yzjSchemasFetchPatched = true;

  const origFetch = window.fetch;
  window.fetch = async function patchedFetch(...args) {
    const req = args[0];
    const url = typeof req === "string" ? req : (req && req.url) || "";
    const resp = await origFetch.apply(this, args);
    if (!url.includes("/config/channels/schemas") || !resp || !resp.ok) {
      return resp;
    }
    try {
      const data = await resp.clone().json();
      if (data && data[CHANNEL_KEY] && typeof data[CHANNEL_KEY] === "object") {
        data[CHANNEL_KEY].icon = getAuthToken() ? "" : iconApiUrl();
        const headers = new Headers(resp.headers);
        headers.delete("content-length");
        setTimeout(() => {
          try {
            fixIconHost();
          } catch (e) {
            /* 忽略 */
          }
        }, 50);
        return new Response(JSON.stringify(data), {
          status: resp.status,
          statusText: resp.statusText,
          headers,
        });
      }
    } catch (e) {
      /* 非 JSON 或只读响应忽略，原样透传 */
    }
    return resp;
  };
}

function applyIconUrlToDom(blobUrl) {
  if (!blobUrl) return;

  const imgs = document.querySelectorAll(
    `img[alt="${CHANNEL_KEY}"], img[src*="${OLD_ICON_FRAGMENT}"], img[src*="${PUBLIC_ICON_PATH}"]`,
  );
  for (const img of imgs) {
    if (img.dataset.yzjIconFixed === "1" && img.src === blobUrl) continue;
    img.dataset.yzjIconFixed = "1";
    img.src = blobUrl;
  }

  // ChannelIcon 图片未加载或加载失败时会渲染 <div title="yunzhijia">Y</div>
  // 仅在 blobUrl 已就绪后覆盖背景并隐藏字母，避免拉取失败时变成空白
  const fallbacks = document.querySelectorAll(`div[title="${CHANNEL_KEY}"]`);
  for (const div of fallbacks) {
    if (div.dataset.yzjIconFixed === "1") continue;
    div.dataset.yzjIconFixed = "1";
    div.style.backgroundImage = `url("${blobUrl}")`;
    div.style.backgroundSize = "cover";
    div.style.backgroundPosition = "center";
    div.style.backgroundRepeat = "no-repeat";
    div.style.backgroundColor = "transparent";
    div.style.color = "transparent";
  }
}

/** 定位云之家图标节点，拉取鉴权后的 blob URL 并原地应用。 */
function fixIconHost() {
  const hasTarget = Boolean(
    document.querySelector(
      `img[alt="${CHANNEL_KEY}"]:not([data-yzj-icon-fixed="1"]), ` +
        `img[src*="${OLD_ICON_FRAGMENT}"]:not([data-yzj-icon-fixed="1"]), ` +
        `img[src*="${PUBLIC_ICON_PATH}"]:not([data-yzj-icon-fixed="1"]), ` +
        `div[title="${CHANNEL_KEY}"]:not([data-yzj-icon-fixed="1"])`,
    ),
  );
  if (!hasTarget) return;

  if (resolvedBlobUrl) {
    applyIconUrlToDom(resolvedBlobUrl);
    return;
  }

  getAuthedIconBlobUrl().then((blobUrl) => {
    if (blobUrl) applyIconUrlToDom(blobUrl);
  });
}

// ─────────────────── 1.6 跨运行时打开外链 ───────────────────
//
// Tauri 桌面客户端里 window.open() 不会打开系统浏览器（WebView 内被
// 拦截，表现为「点了没反应」）。宿主为此提供原生命令
// open_external_link（见 console/src-tauri/src/external_link.rs）。
// 这里按运行时优先级选择：Tauri 命令 → pywebview 桥 → 浏览器兜底。

function isTauriRuntime() {
  if (typeof window === "undefined") return false;
  return (
    typeof window.__TAURI_INTERNALS__?.invoke === "function" ||
    typeof window.__TAURI__?.core?.invoke === "function"
  );
}

function openExternal(url) {
  if (!url) return;
  try {
    // 1) Tauri 桌面客户端：走原生命令
    const internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === "function") {
      internals
        .invoke("open_external_link", { url })
        .catch((e) => console.warn("[yunzhijia-channel] 打开外链失败：", e));
      return;
    }
    const tauriCore = window.__TAURI__?.core;
    if (tauriCore && typeof tauriCore.invoke === "function") {
      tauriCore
        .invoke("open_external_link", { url })
        .catch((e) => console.warn("[yunzhijia-channel] 打开外链失败：", e));
      return;
    }
    // 2) pywebview 旧桌面壳
    if (window.pywebview?.api?.open_external_link) {
      window.pywebview.api.open_external_link(url);
      return;
    }
    // 3) 浏览器
    const win = window.open(url, "_blank", "noopener,noreferrer");
    if (!win) {
      // 弹窗被拦截时给出可复制的兜底
      showResult(
        `浏览器拦截了弹窗，请手动打开：${url}`,
        false,
      );
      try {
        navigator.clipboard.writeText(url);
      } catch (e) {
        /* 忽略 */
      }
    }
  } catch (e) {
    console.warn("[yunzhijia-channel] openExternal 异常：", e);
  }
}

// ──────────────────────── 2. 配置面板增强 ────────────────────────

const PANEL_MARK = "data-yzj-enhanced";
const FIELD_ACTIONS_ID = "yzj-webhook-actions";
const RESULT_ID = "yzj-probe-result";

/** 创建风格统一的小按钮（使用宿主 --app-* 变量以适配明暗主题）。 */
function makeButton(label, opts = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  const compact = Boolean(opts.compact);
  const accent = Boolean(opts.accent);
  const danger = Boolean(opts.danger);

  const defaultBorder = danger
    ? "var(--app-error-border, #ffccc7)"
    : accent
      ? "var(--app-info-border, rgba(22, 119, 255, 0.35))"
      : "var(--app-border-strong, #d9d9d9)";
  const defaultBg = danger
    ? "var(--app-error-bg, #fff2f0)"
    : accent
      ? "var(--app-info-bg, rgba(22, 119, 255, 0.08))"
      : "var(--app-surface-raised, #ffffff)";
  const defaultColor = danger
    ? "var(--app-error-text, #ff4d4f)"
    : accent
      ? "var(--app-info-text, #1668dc)"
      : "var(--app-text, #1f1f1f)";

  btn.style.cssText = [
    "display:inline-flex",
    "align-items:center",
    "gap:4px",
    `height:${compact ? 26 : 28}px`,
    `padding:0 ${compact ? 10 : 11}px`,
    "border-radius:6px",
    `font-size:${compact ? 12 : 13}px`,
    "cursor:pointer",
    "transition:all .15s",
    `border:1px solid ${defaultBorder}`,
    `background:${defaultBg}`,
    `color:${defaultColor}`,
    "white-space:nowrap",
  ].join(";");
  btn.onmouseenter = () => {
    if (danger) {
      btn.style.borderColor = "var(--app-error, #ff7875)";
      btn.style.color = "var(--app-error-text, #ff4d4f)";
    } else if (accent) {
      btn.style.background =
        "var(--app-info-bg-hover, rgba(22, 119, 255, 0.16))";
      btn.style.borderColor = "var(--app-selected-border, #1677ff)";
    } else {
      btn.style.borderColor = "var(--app-accent, #1677ff)";
      btn.style.color = "var(--app-accent-text, #1677ff)";
    }
  };
  btn.onmouseleave = () => {
    btn.style.borderColor = defaultBorder;
    btn.style.background = defaultBg;
    btn.style.color = defaultColor;
  };
  return btn;
}

/** 在「机器人 Webhook 地址」输入框下方插入快捷跳转与测试连接操作条。 */
function buildFieldActions(onTest) {
  const wrap = document.createElement("div");
  wrap.id = FIELD_ACTIONS_ID;
  wrap.style.cssText = [
    "display:flex",
    "flex-direction:column",
    "gap:6px",
    "margin-top:8px",
  ].join(";");

  const row = document.createElement("div");
  row.style.cssText =
    "display:flex;align-items:center;gap:8px;flex-wrap:wrap";

  const openBtn = makeButton("🔗 前往云之家获取 Webhook 地址 ↗", {
    compact: true,
    accent: true,
  });
  openBtn.title = CREATE_URL;
  openBtn.onclick = () => openExternal(CREATE_URL);

  const testBtn = makeButton("测试连接", { compact: true });
  testBtn.onclick = () => onTest(testBtn);

  row.append(openBtn, testBtn);
  wrap.appendChild(row);
  return wrap;
}

/** 取表单里 send_msg_url 的真实值（React 受控组件需读 DOM）。 */
function readUrlInput() {
  const el = document.getElementById("send_msg_url");
  if (!el) return "";
  return (el.value || "").trim();
}

async function callProbe(path, url) {
  const host = window.QwenPaw && window.QwenPaw.host;
  const api = host && typeof host.getApiUrl === "function"
    ? host.getApiUrl(`/yunzhijia/${path}`)
    : `/api/yunzhijia/${path}`;
  const headers = { "Content-Type": "application/json" };
  const token = host && typeof host.getApiToken === "function"
    ? host.getApiToken()
    : "";
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(api, {
    method: "POST",
    headers,
    body: JSON.stringify({ send_msg_url: url }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

/** 展示校验 / 测试连接结果提示（紧贴 Webhook 字段下方）。 */
function showResult(text, ok) {
  let el = document.getElementById(RESULT_ID);
  if (!el) {
    el = document.createElement("div");
    el.id = RESULT_ID;
    el.style.cssText = "font-size:12px;line-height:1.6;word-break:break-word";
    const fieldActions = document.getElementById(FIELD_ACTIONS_ID);
    if (fieldActions) {
      fieldActions.appendChild(el);
    } else {
      const input = document.getElementById("send_msg_url");
      const formItem = input && input.closest(".qwenpaw-form-item, .ant-form-item");
      if (formItem) {
        el.style.marginTop = "6px";
        formItem.appendChild(el);
      }
    }
  }
  el.style.color = ok
    ? "var(--app-success-text, #389e0d)"
    : "var(--app-error-text, #d4380d)";
  el.textContent = text;
}

async function runTest(btn) {
  const url = readUrlInput();
  if (!url) {
    showResult("请先粘贴 Webhook 地址", false);
    return;
  }
  const original = btn.textContent;
  btn.textContent = "测试中…";
  btn.disabled = true;
  try {
    const r = await callProbe("probe", url);
    if (r.ok) {
      showResult(`✅ ${r.message || "连接正常"}` +
        (r.websocket_url ? `（入站：${r.websocket_url}）` : ""), true);
    } else {
      showResult(`❌ ${r.message || "校验失败"}`, false);
    }
  } catch (e) {
    showResult(`❌ 测试请求失败：${e.message}`, false);
  } finally {
    btn.textContent = original;
    btn.disabled = false;
  }
}

/** 输入框失焦时静默校验格式，提前发现粘贴错误。 */
function attachInputCheck(input) {
  if (input.dataset.yzjBound === "1") return;
  input.dataset.yzjBound = "1";
  input.addEventListener("blur", async () => {
    const url = (input.value || "").trim();
    if (!url) return;
    try {
      const r = await callProbe("validate", url);
      if (!r.ok && r.message) showResult(`⚠️ ${r.message}`, false);
      else if (r.ok && r.token_masked) {
        showResult(
          `✅ 地址格式正确（token ${r.token_masked}）`,
          true,
        );
      }
    } catch (e) {
      /* 静默失败，不打扰输入 */
    }
  });
}

/** 判断当前打开的是不是云之家配置面板（兼容 Modal 与 Drawer）。 */
function isYunzhijiaPanel() {
  const input = document.getElementById("send_msg_url");
  if (!input) return null;
  return (
    input.closest(
      ".qwenpaw-modal-body, .qwenpaw-drawer-body, .ant-modal-body, .ant-drawer-body",
    ) || input.closest("form")
  );
}

function enhancePanel() {
  const body = isYunzhijiaPanel();
  if (!body) return;

  const input = document.getElementById("send_msg_url");
  if (input) {
    attachInputCheck(input);
    const formItem = input.closest(".qwenpaw-form-item, .ant-form-item");
    if (formItem && !formItem.querySelector(`#${FIELD_ACTIONS_ID}`)) {
      formItem.appendChild(buildFieldActions(runTest));
    }
  }

  body.setAttribute(PANEL_MARK, "1");
}

// ────────────────────────── 3. 生命周期 ──────────────────────────

let lastKey = "";

function tick() {
  try {
    fixIconHost();
    const body = isYunzhijiaPanel();
    const key = body ? "yzj" : "";
    if (key !== lastKey) {
      lastKey = key;
      if (body) enhancePanel();
    } else if (body) {
      // 面板已开：确保输入框绑定及注入节点完整（React 可能局部重建节点）
      enhancePanel();
    }
  } catch (e) {
    /* 任何异常都不影响页面 */
  }
}

function start() {
  patchSchemasFetch();
  injectLabels();
  // 抽屉是 React 条件渲染，用轮询观察（MutationObserver 对 portal 不稳定）
  setInterval(tick, 600);
  tick();
}

start();
