//! 「新小蝶 Hub」桌面客户端 — 连接与登录的原生实现。
//!
//! 为什么放在 Rust 侧而不在前端 `fetch`：
//! Hub 的 CORS 默认关闭（`app/_app.py` 只在设置 `CORS_ORIGINS` 时启用），
//! 从本地页面直接请求远程 Hub 会被浏览器拦掉。原生请求不受同源策略约束，
//! 这也是 Swift 版当初用 `URLSession` 的原因，这里等价替换为 `reqwest`。
//!
//! 流程与 Swift 版完全一致：
//!   1. `GET  {hub}/api/version`    探测可达 + 取版本号
//!   2. `POST {hub}/api/auth/login` 换 token
//!   3. 保存地址、把 token 注入 Hub 页面后导航到 `/console`
//!
//! 地址持久化写在应用配置目录的 `hub-client.json`，不用 localStorage：
//! 连接页与 Hub 页面不同源，localStorage 无法共享。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::Duration;
use tauri::{Manager, WebviewWindow};

/// 与 Hub 前端读取的键一致（`console/src/api/config.ts` 的 AUTH_TOKEN_KEY）
const AUTH_TOKEN_KEY: &str = "qwenpaw_auth_token";
const CONFIG_FILE: &str = "hub-client.json";

/// 注入到 Hub 页面的初始化脚本：把 URL hash 里的 token 写进 localStorage。
///
/// 时机要求：必须在 Hub 前端的首屏脚本之前执行，因此通过
/// `WebviewWindowBuilder::initialization_script`（等价 WKUserScript 的
/// documentStart）注册，而不是导航后再 `eval`。
/// 写入后立刻用 `history.replaceState` 清掉 hash，避免 token 停留在地址栏。
pub const TOKEN_BRIDGE_SCRIPT: &str = r#"
(function () {
  try {
    // 默认浅色：宿主未记录过用户偏好时，明确写入 light。
    // 宿主 ThemeContext 的缺省是 "system"，会跟随操作系统深色模式 ——
    // 客户端希望「进来就是浅色」，因此在首帧前锁定。
    // 用户在设置里手动切换后，localStorage 已有值，这里不再覆盖。
    if (!localStorage.getItem("qwenpaw-theme")) {
      localStorage.setItem("qwenpaw-theme", "light");
    }
    // 默认中文：宿主 i18n 的取值顺序是 localStorage.language →
    // navigator.language → "en"。WKWebView 的 navigator.language 跟随系统
    // 语言，英文系统上就会落到 en。客户端面向国内企业用户，这里锁定 zh。
    // 用户在下拉里手动切换过，localStorage 已有值，不再覆盖。
    // 只在**从未记录过**语言时写入 zh。用户在下拉里选过 English 后
    // localStorage 会有 "en"，此时不能覆盖 —— 那是他的主动选择。
    if (!localStorage.getItem("language")) {
      localStorage.setItem("language", "zh");
    }
    var m = /[#&]_nht=([^&]+)/.exec(location.hash || "");
    if (m) {
      localStorage.setItem("__KEY__", decodeURIComponent(m[1]));
      history.replaceState(null, "", location.pathname + location.search);
      // 每次从连接页进入视为新会话，重置冷启动补偿刷新标记
      try {
        sessionStorage.removeItem("_newdee_cold_reload");
      } catch (e) {}
    }
    // 只有进入 Hub 远程页面才盖加载层；本地连接页（macOS 为 tauri://，Windows 为 http://tauri.localhost）不盖。
    if (!/^https?:$/.test(location.protocol) || location.hostname === "tauri.localhost") return;

    // 冷启动插件补偿：
    // 新用户首次登录 Hub 时，个人 runtime 处于 created/starting，宿主的
    // PluginProvider 会在 runtime 就绪前就请求 /api/frontend_plugin（返回 409/503 或空列表，
    // 且宿主之后不会重试）。
    // 为避免 healthz 刚变 running 时 React 立刻渲染出橙色未挂载页、随后又闪烁重载：
    // 当检测到冷启动或插件未就绪时，先在 fetch 层扣住首次 running 响应（保持在启动等待页），
    // 待确认 /api/frontend_plugin 已就绪后原地刷新一次，由统一遮罩无缝衔接进入蓝色新小蝶界面。
    var coldReloadInProgress = false;

    function isThemeReady() {
      if (!document.querySelector('[data-newdee-brand]')) return false;
      var btn = document.querySelector(
        'button[class*="newTask"], .qwenpaw-btn-primary, .ant-btn-primary',
      );
      if (!btn) return true;
      try {
        var bg = window.getComputedStyle(btn).backgroundColor || "";
        // 官方主色为 #FF7F16 -> rgb(255, 127, 22)；若仍为官方橙说明主题插件尚未刷完
        if (bg === "rgb(255, 127, 22)" || bg === "rgb(255, 106, 0)") {
          return false;
        }
      } catch (e) {}
      return true;
    }

    (function setupColdStartPluginRetry() {
      if (typeof window.fetch !== "function") return;
      var origFetch = window.fetch.bind(window);
      var sawColdRuntime = false;
      var pluginIncomplete = false;
      var holdPromise = null;

      function hasBrandPluginMounted() {
        return !!document.querySelector('[data-newdee-brand]');
      }

      function waitForPluginsAndReload(healthResponse) {
        if (holdPromise) return holdPromise;
        try {
          if (
            sessionStorage.getItem("_newdee_cold_reload") === "1" ||
            hasBrandPluginMounted()
          ) {
            return Promise.resolve(healthResponse);
          }
        } catch (e) {
          return Promise.resolve(healthResponse);
        }

        coldReloadInProgress = true;
        var subEl = document.querySelector(".newdee-boot-sub");
        if (subEl) {
          subEl.textContent = "服务已就绪，正在加载新小蝶界面组件…";
        }

        holdPromise = new Promise(function (resolve) {
          var attempts = 0;
          var checkTimer = setInterval(function () {
            attempts += 1;
            if (hasBrandPluginMounted()) {
              clearInterval(checkTimer);
              coldReloadInProgress = false;
              resolve(healthResponse);
              return;
            }
            if (attempts > 24) {
              clearInterval(checkTimer);
              coldReloadInProgress = false;
              resolve(healthResponse);
              return;
            }
            var token = "";
            try {
              token = localStorage.getItem("__KEY__") || "";
            } catch (e) {}
            var headers = token ? { Authorization: "Bearer " + token } : {};
            origFetch("/api/frontend_plugin", { headers: headers })
              .then(function (r) {
                return r.ok ? r.json() : null;
              })
              .then(function (list) {
                if (hasBrandPluginMounted()) {
                  clearInterval(checkTimer);
                  coldReloadInProgress = false;
                  resolve(healthResponse);
                  return;
                }
                var hasFrontend =
                  Array.isArray(list) &&
                  list.some(function (item) {
                    return item && item.frontend_entry;
                  });
                if (hasFrontend) {
                  clearInterval(checkTimer);
                  try {
                    sessionStorage.setItem("_newdee_cold_reload", "1");
                    sessionStorage.setItem("_newdee_seamless_boot", "1");
                  } catch (e) {}
                  // 不再把这一次 running 交给 React，直接原地刷新进入已就绪的蓝色界面
                  location.reload();
                }
              })
              .catch(function () {});
          }, 350);
        });
        return holdPromise;
      }

      window.fetch = function (input, init) {
        var url = "";
        try {
          url =
            typeof input === "string"
              ? input
              : input && typeof input.url === "string"
                ? input.url
                : "";
        } catch (e) {}
        var p = origFetch(input, init);
        if (!url) return p;

        if (/\/api\/frontend_plugin(?:\?|$)/.test(url)) {
          p.then(
            function (res) {
              if (!res.ok) {
                pluginIncomplete = true;
                return;
              }
              res
                .clone()
                .json()
                .then(function (arr) {
                  if (!Array.isArray(arr) || arr.length === 0) {
                    pluginIncomplete = true;
                  }
                })
                .catch(function () {
                  pluginIncomplete = true;
                });
            },
            function () {
              pluginIncomplete = true;
            },
          );
          return p;
        }

        if (/\/api\/hub\/healthz(?:\?|$)/.test(url)) {
          return p.then(function (res) {
            if (!res.ok) return res;
            return res
              .clone()
              .json()
              .then(function (data) {
                if (!data || !data.runtime_available) return res;
                if (data.runtime_state && data.runtime_state !== "running") {
                  sawColdRuntime = true;
                  return res;
                }
                if (
                  data.runtime_state === "running" &&
                  (sawColdRuntime || pluginIncomplete)
                ) {
                  return waitForPluginsAndReload(res);
                }
                return res;
              })
              .catch(function () {
                return res;
              });
          });
        }
        return p;
      };
    })();
    // 美化 Hub 冷启动等待页（BackendLoadingPage）：
    // 原生页面里 Logo 与圆形进度条并排导致图标偏小偏左上，且 Hub 传入的 elapsed 固定为 0s
    // 导致圆环静止不动。这里在等待期间统一成新小蝶蓝白视觉风格 + 居中 Logo + 动效加载环。
    (function setupLoadingPagePolish() {
      var styleInjected = false;
      var bootStartedAt = 0;
      var elapsedTimer = null;

      function ensureStyles() {
        if (styleInjected || !document.head) return;
        styleInjected = true;
        var st = document.createElement("style");
        st.id = "newdee-loading-polish-style";
        st.textContent =
          "@keyframes newdeeSpin{to{transform:rotate(360deg)}}" +
          "@keyframes newdeePulse{0%,100%{transform:scale(1);opacity:.38}50%{transform:scale(1.12);opacity:.14}}" +
          "[data-newdee-boot-page='1']{" +
            "background:radial-gradient(ellipse at 0% 100%,#e2edff 0%,transparent 57%)," +
            "radial-gradient(ellipse at 100% 0%,#e9f3ff 0%,transparent 52%),#f7faff !important;" +
          "}" +
          "[data-newdee-boot-card='1']{" +
            "display:flex !important;flex-direction:column !important;align-items:center !important;" +
            "text-align:center !important;width:min(420px,100%) !important;" +
            "padding:44px 36px 40px !important;border-radius:26px !important;" +
            "border:1px solid #dbe7fb !important;background:#fff !important;" +
            "box-shadow:0 28px 72px -28px rgba(42,81,150,.27),0 4px 18px rgba(36,78,137,.04) !important;" +
          "}" +
          "[data-newdee-boot-card='1'] > img{" +
            "display:block !important;width:72px !important;height:72px !important;" +
            "object-fit:contain !important;margin:0 auto 24px !important;" +
          "}" +
          "[data-newdee-boot-card='1'].newdee-boot-checking .qwenpaw-progress," +
          "[data-newdee-boot-card='1'].newdee-boot-checking .ant-progress{" +
            "display:none !important;" +
          "}" +
          "[data-newdee-boot-card='1'].newdee-boot-checking p{" +
            "display:none !important;" +
          "}" +
          ".newdee-boot-loader{" +
            "display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;" +
          "}" +
          ".newdee-boot-ring-wrap{" +
            "position:relative;width:52px;height:52px;display:flex;align-items:center;justify-content:center;" +
          "}" +
          ".newdee-boot-ring-glow{" +
            "position:absolute;inset:-6px;border-radius:50%;background:rgba(47,108,255,.16);" +
            "animation:newdeePulse 2s ease-in-out infinite;" +
          "}" +
          ".newdee-boot-ring{" +
            "width:44px;height:44px;border-radius:50%;border:3px solid #e3ecff;" +
            "border-top-color:#2f6cff;animation:newdeeSpin .85s linear infinite;box-sizing:border-box;" +
          "}" +
          ".newdee-boot-title{" +
            "margin:6px 0 0;font-size:16px;font-weight:600;color:#172542;letter-spacing:-.01em;" +
          "}" +
          ".newdee-boot-sub{" +
            "margin:0;font-size:13px;color:#536582;line-height:1.55;" +
          "}" +
          ".newdee-boot-elapsed{" +
            "margin-top:2px;font-size:12px;color:#7a8ba8;font-variant-numeric:tabular-nums;" +
          "}";
        document.head.appendChild(st);
      }

      function polishCard() {
        var progress = document.querySelector(
          ".qwenpaw-progress-circle, .ant-progress-circle",
        );
        if (!progress) return;
        var card = progress.parentElement;
        if (!card || card.tagName !== "DIV") return;
        // 确认是 BackendLoadingPage 卡片（直接含 Logo 图与状态段落，且非业务弹窗）
        if (card.closest(".qwenpaw-modal, .ant-modal, [role='dialog']")) return;
        var logoImg = card.querySelector(":scope > img");
        var statusP = card.querySelector(":scope > p");
        if (!logoImg || !statusP) return;

        ensureStyles();
        card.setAttribute("data-newdee-boot-card", "1");
        if (card.parentElement) {
          card.parentElement.setAttribute("data-newdee-boot-page", "1");
        }

        // 确保卡片 Logo 始终居中且用高清内联新小蝶 Logo
        if (logoImg.getAttribute("data-newdee-boot-logo") !== "1") {
          logoImg.setAttribute("data-newdee-boot-logo", "1");
          logoImg.src = "__LOGO__";
          logoImg.alt = "新小蝶";
        }

        var isFailed =
          progress.classList.contains("qwenpaw-progress-status-exception") ||
          progress.classList.contains("ant-progress-status-exception") ||
          !!card.querySelector("button, details");

        var custom = card.querySelector(".newdee-boot-loader");
        if (isFailed) {
          card.classList.remove("newdee-boot-checking");
          if (custom) custom.remove();
          if (elapsedTimer) {
            clearInterval(elapsedTimer);
            elapsedTimer = null;
          }
          return;
        }

        card.classList.add("newdee-boot-checking");
        if (!custom) {
          if (!bootStartedAt) bootStartedAt = Date.now();
          custom = document.createElement("div");
          custom.className = "newdee-boot-loader";
          custom.innerHTML =
            '<div class="newdee-boot-ring-wrap">' +
              '<div class="newdee-boot-ring-glow"></div>' +
              '<div class="newdee-boot-ring"></div>' +
            '</div>' +
            '<div class="newdee-boot-title">正在为您启动专属工作空间…</div>' +
            '<div class="newdee-boot-sub">首次登录需初始化个人服务，请稍候片刻</div>' +
            '<div class="newdee-boot-elapsed">已等待 0s</div>';
          card.appendChild(custom);

          if (!elapsedTimer) {
            elapsedTimer = setInterval(function () {
              var el = document.querySelector(".newdee-boot-elapsed");
              if (!el) {
                clearInterval(elapsedTimer);
                elapsedTimer = null;
                return;
              }
              var sec = Math.max(0, Math.floor((Date.now() - bootStartedAt) / 1000));
              el.textContent = "已等待 " + sec + "s";
            }, 500);
          }
        }
      }

      var bootMo = new MutationObserver(polishCard);
      bootMo.observe(document.documentElement || document, {
        childList: true,
        subtree: true,
      });
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", polishCard);
      }
      polishCard();
    })();

    // 品牌守卫：在 Hub 页面首帧遮住官方元素，等插件改造完立即撤掉。
    //
    // 为什么需要
    // ==========
    // 插件由宿主通过 requestIdleCallback 加载（见 console/src/plugins/
    // PluginContext.tsx），实测要 400~500ms 才开始执行。这期间用户看到的是
    // 官方 Logo（老虎）、橙色主题、QwenPaw 字样 —— 正是两张截图的差异。
    //
    // 为什么不在客户端硬改样式
    // ========================
    // 客户端覆盖 CSS 只能改颜色文字，改不了 Logo 图片与结构，而且会和插件的
    // DOM 补丁打架。这里用**一层纯视觉遮罩**：盖住 → 插件接管 → 淡出。
    // 遮罩不含任何业务逻辑，插件不上线时它也会在超时后自己消失，不会白屏。
    var isSeamlessBoot = false;
    try {
      if (sessionStorage.getItem("_newdee_seamless_boot") === "1") {
        isSeamlessBoot = true;
        sessionStorage.removeItem("_newdee_seamless_boot");
      }
    } catch (e) {}

    var GUARD_HTML = isSeamlessBoot
      ? '<div style="position:fixed;inset:0;z-index:2147483646;' +
        'background:radial-gradient(ellipse at 0% 100%,#e2edff 0%,transparent 57%),' +
        'radial-gradient(ellipse at 100% 0%,#e9f3ff 0%,transparent 52%),#f7faff;' +
        'display:flex;align-items:center;justify-content:center;padding:16px;' +
        'transition:opacity .28s ease">' +
        '<style>@keyframes newdeeSpin{to{transform:rotate(360deg)}}</style>' +
        '<div style="display:flex;flex-direction:column;align-items:center;text-align:center;' +
        'width:min(420px,100%);padding:44px 36px 40px;border-radius:26px;' +
        'border:1px solid #dbe7fb;background:#fff;box-sizing:border-box;' +
        'box-shadow:0 28px 72px -28px rgba(42,81,150,.27),0 4px 18px rgba(36,78,137,.04)">' +
        '<img src="__LOGO__" width="72" height="72" alt="" ' +
        'style="display:block;object-fit:contain;margin:0 auto 24px" />' +
        '<div style="width:44px;height:44px;border-radius:50%;border:3px solid #e3ecff;' +
        'border-top-color:#2f6cff;animation:newdeeSpin .85s linear infinite;box-sizing:border-box"></div>' +
        '<div style="margin:18px 0 6px;font-size:16px;font-weight:600;color:#172542">即将进入新小蝶工作空间…</div>' +
        '<div style="font-size:13px;color:#536582">正在完成界面主题与插件加载</div>' +
        '</div></div>'
      : '<div style="position:fixed;inset:0;z-index:2147483646;background:#f7faff;' +
        'display:flex;align-items:center;justify-content:center;' +
        'transition:opacity .28s ease">' +
        '<div style="display:flex;flex-direction:column;align-items:center;gap:14px">' +
        '<img src="__LOGO__" width="68" height="68" alt="" ' +
        'style="object-fit:contain" />' +
        '<span style="color:#536582;font-size:13px;letter-spacing:.02em">正在加载</span>' +
        '</div></div>';

    function mountGuard() {
      if (document.getElementById("newdee-boot-guard")) return;
      // 尽早挂：documentStart 时 <html> 可能还没有子节点，用 documentElement
      // 兜底；只要能在官方骨架（.qwenpaw-boot）绘制出来之前插入即可 ——
      // 两者都是 fixed 全屏，后插入的 z-index 更高就会盖住前者。
      var root = document.body || document.documentElement;
      if (!root) return;
      var host = document.createElement("div");
      host.id = "newdee-boot-guard";
      host.innerHTML = GUARD_HTML;
      root.appendChild(host);
      var veil = host.firstChild;

      // 撤除条件：
      //   1. 冷启动等待卡片已渲染且未进入重载中 → 立刻露出等待卡片，无需干等 3 秒；
      //   2. 品牌插件已挂载且主题色已从官方橙切换完成 → 平滑淡出；
      //   3. 最多等 5 秒兜底放行，避免异常情况一直盖着。
      var tries = 0;
      var brandSeenTicks = 0;
      var timer = setInterval(function () {
        tries += 1;
        var hasColdCard =
          !isSeamlessBoot &&
          !coldReloadInProgress &&
          !!document.querySelector('[data-newdee-boot-card="1"]');
        var brandMounted = !!document.querySelector('[data-newdee-brand]');
        if (brandMounted) brandSeenTicks += 1;
        var ready = hasColdCard || (brandMounted && (isThemeReady() || brandSeenTicks > 10));
        if (ready || tries > 100) {
          clearInterval(timer);
          veil.style.opacity = "0";
          setTimeout(function () {
            host.remove();
          }, 300);
        }
      }, 50);
    }

    // documentStart 立即挂一次（此时可能已可挂），并在 DOM 就绪、
    // <body> 出现后立刻补挂 —— 必须抢在官方 .qwenpaw-boot 绘制前。
    mountGuard();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountGuard);
    }
    // body 还没解析出来时，用观察器等它出现（通常几毫秒内）
    if (!document.body) {
      var mo = new MutationObserver(function () {
        if (document.body) {
          mountGuard();
          mo.disconnect();
        }
      });
      mo.observe(document.documentElement || document, {
        childList: true,
        subtree: true,
      });
    }

  } catch (e) {}
})();
"#;

#[derive(Debug, Default, Serialize, Deserialize)]
struct HubClientConfig {
    /// 上次成功连接的 Hub 根地址（不含 /console）
    hub_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ConnectResult {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<String>,
}

impl ConnectResult {
    fn fail(message: impl Into<String>) -> Self {
        Self {
            ok: false,
            message: Some(message.into()),
            version: None,
        }
    }
}

/// state 里只保留「最近一次连接成功的地址与 token」，供 `hub_enter` 使用。
#[derive(Default)]
pub struct HubClientState {
    inner: std::sync::Mutex<Option<(String, String)>>,
    /// 启动时窗口的本地地址（tauri://localhost/index.html）。
    /// 退出登录要回到这里，但它和 Hub 不同源，只能提前记住。
    home_url: std::sync::Mutex<Option<tauri::Url>>,
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("无法定位配置目录：{err}"))?;
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|err| format!("无法创建配置目录：{err}"))?;
    }
    Ok(dir.join(CONFIG_FILE))
}

fn load_config(app: &tauri::AppHandle) -> HubClientConfig {
    let Ok(path) = config_path(app) else {
        return HubClientConfig::default();
    };
    let Ok(text) = std::fs::read_to_string(&path) else {
        return HubClientConfig::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn save_config(app: &tauri::AppHandle, config: &HubClientConfig) -> Result<(), String> {
    let path = config_path(app)?;
    let text = serde_json::to_string_pretty(config).map_err(|err| err.to_string())?;
    std::fs::write(&path, text).map_err(|err| format!("无法保存配置：{err}"))
}

/// 规范化用户输入：补全协议、去掉尾部斜杠与 `/console` 后缀。
///
/// 与 Swift 版 `normalizeBaseURL` 行为一致，避免用户多写少写导致失败。
fn normalize_base_url(raw: &str) -> Option<String> {
    let mut text = raw.trim().to_string();
    if text.is_empty() {
        return None;
    }
    let lower = text.to_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        text = format!("http://{text}");
    }
    while text.ends_with('/') {
        text.pop();
    }
    let lower = text.to_lowercase();
    if lower.ends_with("/console") {
        text.truncate(text.len() - "/console".len());
    }
    // 必须能解析出 host，否则视为无效
    let host_ok = text
        .split("://")
        .nth(1)
        .map(|rest| !rest.is_empty() && !rest.starts_with('/'))
        .unwrap_or(false);
    if !host_ok {
        return None;
    }
    Some(text)
}

/// 当前构建是否为 Hub 客户端。
///
/// 判据：**配置里没有声明任何窗口**。
/// Hub 版（tauri.hub.conf.json）的 windows 为空数组，窗口全部由
/// `setup()` 程序化创建（因为只有 WebviewWindowBuilder 能在 documentStart
/// 注入 token 脚本）；主桌面版则把窗口写在配置里。
///
/// 为什么不看 bundle identifier
/// ===========================
/// 早期用 `identifier.starts_with("io.newdee")` 判断，但裸二进制（未打进
/// .app 包、直接 `cargo run` 或 CI 里跑）拿到的 identifier 不是 bundle 里
/// 那个值，会误判成桌面版，进而去启动 Python 后端并报「后端服务启动失败」。
/// 配置结构是编译期就确定的，不受运行方式影响。
pub fn is_hub_client(config: &tauri::Config) -> bool {
    // 两个判据取并集，覆盖两种运行形态：
    //   裸二进制（cargo run / CI）→ 拿不到 bundle identifier，但配置里 windows 为空
    //   打包后的 .app           → identifier 为 io.newdee.qwenpaw.hubclient，避免误匹配个人版 io.newdee.qwenpaw.desktop
    // 任一条成立即视为 Hub 客户端，避免误走桌面分支去启动不存在的 Python 后端。
    config.app.windows.is_empty() || config.identifier == "io.newdee.qwenpaw.hubclient"
}

/// Hub 模式启动：程序化创建主窗口，并挂上 token 桥接脚本。
///
/// 为什么不用配置文件里的 window
/// ============================
/// token 必须在 **documentStart** 写入 localStorage，早于 Hub 前端读取登录态。
/// 只有 `WebviewWindowBuilder::initialization_script` 能保证这个时机；
/// 配置文件创建的窗口无法追加初始化脚本（`on_page_load` 挂在 WebviewBuilder
/// 上，WebviewWindow 没有该方法）。
///
/// 因此 hub 模式的 `tauri.hub.conf.json` 不声明 window，全部在这里创建。
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let url = tauri::WebviewUrl::App("index.html".into());
    let window = tauri::WebviewWindowBuilder::new(app, "main", url)
        .title("新小蝶 Hub")
        .inner_size(1280.0, 800.0)
        .min_inner_size(960.0, 640.0)
        .resizable(true)
        .initialization_script(token_bridge_script())
        .build()?;
    window.set_focus().ok();

    // 记住本地首页地址：退出登录时要回到它，而那时窗口 URL 已经是 Hub 的
    // 远程地址，无法用 "index.html" 相对路径推导（tauri::Url 不接受相对值）。
    if let Some(state) = app.try_state::<HubClientState>() {
        if let Ok(url) = window.url() {
            if let Ok(mut guard) = state.home_url.lock() {
                *guard = Some(url);
            }
        }
    }

    watch_logout_navigation(&app.handle().clone(), window.clone());
    Ok(())
}

/// 监听窗口导航：Hub 自己跳出登录页时，把用户带回客户端的连接页。
///
/// 为什么要这个
/// ============
/// Hub 前端「退出登录」走的是 `window.location.href = "/login"`（见
/// console/src/layouts/Sidebar.tsx），这是 Hub 自己的登录页，不是我们的
/// 连接页 —— 用户在客户端里会看到 QwenPaw 品牌的登录界面，既突兀又无法
/// 切换 Hub。这里在导航后检测 pathname，命中 /login 就重置回连接页。
///
/// 实现方式：轮询窗口 URL（Tauri 的 WebviewWindow 没有导航完成回调，
/// `on_page_load` 只在 WebviewBuilder 上）。间隔 800ms 对性能无影响。
pub fn watch_logout_navigation(app: &tauri::AppHandle, window: WebviewWindow) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(800)).await;
            let Ok(url) = window.url() else { continue };
            let path = url.path();
            // 只处理 Hub 自己的登录页，连接页（index.html）不干预
            if !path.ends_with("/login") {
                continue;
            }
            log::info!("[hub-client] Hub 退出登录，返回连接页");
            if let Ok(path) = config_path(&app) {
                let _ = std::fs::remove_file(path);
            }
            if let Some(state) = app.try_state::<HubClientState>() {
                if let Ok(mut guard) = state.inner.lock() {
                    *guard = None;
                }
            }
            // 回到启动时记录的本地首页。
            // 不能用 "index.html" 相对路径（tauri::Url 要求绝对 URL，会静默
            // 失败），也不能用当前 URL 拼（现在已是 Hub 的远程 origin）。
            let home = app
                .try_state::<HubClientState>()
                .and_then(|state| state.home_url.lock().ok().and_then(|g| g.clone()));
            match home {
                Some(target) => {
                    if let Err(err) = window.navigate(target) {
                        log::warn!("[hub-client] 返回连接页失败：{err}");
                    }
                }
                None => log::warn!("[hub-client] 缺少本地首页地址，无法返回连接页"),
            }
        }
    });
}

/// 内联的新小蝶 Logo（PNG base64）。
///
/// 必须内联：守卫脚本在 documentStart 执行，此时 Hub 页面还没加载完，
/// 从插件资源目录取图会额外发一次网络请求，反而更慢、更闪。
/// 17KB 的 base64 塞进注入脚本，开销可忽略。
const LOGO_DATA_URI: &str = concat!("data:image/png;base64,", include_str!("logo.b64"));

/// 返回填好 token key 与 Logo 的桥接脚本，供窗口初始化时注册。
pub fn token_bridge_script() -> String {
    TOKEN_BRIDGE_SCRIPT
        .replace("__KEY__", AUTH_TOKEN_KEY)
        .replace("__LOGO__", LOGO_DATA_URI)
}

/// 展开 reqwest 错误的 source 链，拼成一行可读文本。
///
/// 例：`error sending request for url (...): client error (Connect):
/// connection error: Operation not permitted (os error 1)`
fn describe_error(err: &dyn std::error::Error) -> String {
    let mut parts = vec![err.to_string()];
    let mut current = err.source();
    while let Some(cause) = current {
        let text = cause.to_string();
        // 跳过与上一层重复的描述
        if !parts.iter().any(|p| p == &text) {
            parts.push(text);
        }
        current = cause.source();
    }
    parts.join(" → ")
}

/// 判断是否可能是 macOS 本地网络权限弹窗拦截导致的首次连接失败。
///
/// macOS 15+ 在应用首次访问局域网 IP（如 192.168.x.x）时，内核会先返回
/// `No route to host (os error 65)` 或 `Operation not permitted (os error 1)`，
/// 等系统权限评估或用户点击「允许」后再次请求才会放行。
fn is_local_network_block(err: &(dyn std::error::Error + 'static)) -> bool {
    #[cfg(target_os = "macos")]
    {
        let mut current: Option<&dyn std::error::Error> = Some(err);
        while let Some(cause) = current {
            if let Some(io_err) = cause.downcast_ref::<std::io::Error>() {
                if matches!(io_err.raw_os_error(), Some(65) | Some(1)) {
                    return true;
                }
            }
            current = cause.source();
        }
        let text = describe_error(err);
        text.contains("os error 65") || text.contains("os error 1)")
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = err;
        false
    }
}

/// 读取上次保存的 Hub 地址，供连接页回填。
#[tauri::command]
pub fn hub_saved_url(app: tauri::AppHandle) -> Option<String> {
    load_config(&app).hub_url
}

/// 探测 + 登录。成功后把 (base_url, token) 暂存到 state，等前端调 `hub_enter`。
#[tauri::command]
pub async fn hub_connect(
    app: tauri::AppHandle,
    url: String,
    username: String,
    password: String,
) -> Result<ConnectResult, String> {
    let Some(base) = normalize_base_url(&url) else {
        return Ok(ConnectResult::fail("请输入有效的 Hub 地址，例如 http://192.168.1.10:8089"));
    };
    if username.trim().is_empty() {
        return Ok(ConnectResult::fail("请输入用户名"));
    }
    if password.is_empty() {
        return Ok(ConnectResult::fail("请输入密码"));
    }

    // 说明：Hub 默认走 HTTP（service.py 未配置 TLS）。若将来前置 Nginx 上
    // HTTPS 且是自签证书，需在 Cargo.toml 为 reqwest 启用 TLS feature，
    // 再打开 danger_accept_invalid_certs(true)。
    // 显式禁用代理：企业环境常见系统级代理，会把内网地址也代理走，
    // 表现为「curl 能通、app 连不上」。Hub 是内网直连场景，不需要代理。
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .no_proxy()
        .build()
    {
        Ok(client) => client,
        Err(err) => return Ok(ConnectResult::fail(format!("网络组件初始化失败：{err}"))),
    };

    // 第一步：探测 Hub 是否可达
    // macOS 15+ 首次连接局域网 IP 可能因本地网络权限弹窗/TCC 评估短暂返回
    // os error 65 (EHOSTUNREACH) / os error 1 (EPERM)，这里在有界时间内自动重试，
    // 让用户点一次「连接」并允许弹窗后即可直接连上，不必手动点第二次。
    let version_url = format!("{base}/api/version");
    let probe_start = std::time::Instant::now();
    let mut attempt = 0u32;
    let version_response = loop {
        attempt += 1;
        match client.get(&version_url).send().await {
            Ok(response) => break response,
            Err(err) => {
                if is_local_network_block(&err)
                    && attempt < 15
                    && probe_start.elapsed() < Duration::from_secs(12)
                {
                    let wait_ms = if attempt == 1 { 350 } else { 800 };
                    tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                    continue;
                }
                let hint = if is_local_network_block(&err) {
                    "（若系统弹出「本地网络」权限窗口，请点击“允许”后重试）"
                } else {
                    ""
                };
                // reqwest 的 Display 只有 "error sending request" 一层，真正的
                // 原因（Connection refused / Operation not permitted / DNS 失败）
                // 在 source 链里。必须逐层展开，否则界面上看不出任何有用信息。
                return Ok(ConnectResult::fail(format!(
                    "无法连接该地址{hint}。\n原因：{}",
                    describe_error(&err)
                )));
            }
        }
    };

    let version = if version_response.status().is_success() {
        version_response
            .text()
            .await
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|value| value.get("version")?.as_str().map(str::to_string))
            .unwrap_or_default()
    } else {
        return Ok(ConnectResult::fail(match version_response.status().as_u16() {
            404 => "该地址不是 Hub 服务".to_string(),
            code => format!("Hub 返回异常状态：{code}"),
        }));
    };

    // 第二步：登录换 token
    let login_url = format!("{base}/api/auth/login");
    let body = serde_json::json!({ "username": username.trim(), "password": password })
        .to_string();
    let login_response = match client
        .post(&login_url)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
    {
        Ok(response) => response,
        Err(err) => return Ok(ConnectResult::fail(format!("登录请求失败：{err}"))),
    };

    let status = login_response.status();
    if !status.is_success() {
        return Ok(ConnectResult::fail(match status.as_u16() {
            401 => "用户名或密码不正确".to_string(),
            404 => "该地址不是 Hub 服务".to_string(),
            code => format!("登录失败（HTTP {code}）"),
        }));
    }

    let payload = match login_response.text().await {
        Ok(text) => match serde_json::from_str::<serde_json::Value>(&text) {
            Ok(value) => value,
            Err(_) => return Ok(ConnectResult::fail("登录响应异常，无法解析返回内容")),
        },
        Err(_) => return Ok(ConnectResult::fail("登录响应异常，无法读取返回内容")),
    };
    let Some(token) = payload.get("token").and_then(|v| v.as_str()) else {
        return Ok(ConnectResult::fail("登录响应异常，未获取到凭证"));
    };
    let token = token.to_string();

    // 地址持久化失败不阻断登录，但要把原因带回去，否则「下次启动地址没回填」
    // 这种问题在日志里完全看不到线索。
    let saved = save_config(
        &app,
        &HubClientConfig {
            hub_url: Some(base.clone()),
        },
    )
    .err();

    if let Some(state) = app.try_state::<HubClientState>() {
        if let Ok(mut guard) = state.inner.lock() {
            *guard = Some((base, token));
        }
    }

    Ok(ConnectResult {
        ok: true,
        message: saved.map(|err| format!("地址保存失败：{err}")),
        version: Some(version),
    })
}

/// 导航到 Hub 的 /console，并在文档开始前把 token 写入 localStorage。
///
/// 为什么用 URL 的 **hash** 传 token
/// ================================
/// Hub 前端在文档初始化时就读 localStorage，早于任何 `eval`，所以不能
/// 「先导航再注入」。而 hash 片段不会被发送到服务端（不进访问日志），
/// 再由初始化脚本读出、写入 localStorage 并立即从地址栏抹掉，安全性可接受。
///
/// 配套的初始化脚本 `token_bridge_script()` 需在窗口创建时注册
/// （`lib.rs` 的 hub 模式分支）。
#[tauri::command]
pub fn hub_enter(app: tauri::AppHandle, window: WebviewWindow) -> Result<(), String> {
    let state = app
        .try_state::<HubClientState>()
        .ok_or_else(|| "客户端状态不可用".to_string())?;
    let (base, token) = state
        .inner
        .lock()
        .map_err(|_| "客户端状态不可用".to_string())?
        .clone()
        .ok_or_else(|| "请先连接 Hub".to_string())?;

    // token 通过 URL hash 传给初始化脚本（`token_bridge_script`）。
    // 初始化脚本由 WebviewWindowBuilder::initialization_script 注册，在
    // **documentStart** 执行 —— 与 Swift 版 WKUserScript 的时机完全等价，
    // 一定能早于 Hub 前端读取 localStorage 判断登录态。
    //
    // hash 不会发给服务端（不进访问日志），且脚本写入后立刻 replaceState
    // 抹掉，不留在地址栏。
    let console_url = format!("{base}/console#_nht={token}");
    window
        .navigate(
            console_url
                .parse::<tauri::Url>()
                .map_err(|err| err.to_string())?,
        )
        .map_err(|err| format!("导航失败：{err}"))
}

/// 清除保存的 Hub 地址并返回连接页（保留 token 不必清，导航即失效）。
#[tauri::command]
pub fn hub_reset(app: tauri::AppHandle, window: WebviewWindow) -> Result<(), String> {
    if let Ok(path) = config_path(&app) {
        let _ = std::fs::remove_file(path);
    }
    if let Some(state) = app.try_state::<HubClientState>() {
        if let Ok(mut guard) = state.inner.lock() {
            *guard = None;
        }
    }
    // 同 watch_logout_navigation：必须用启动时记录的本地首页地址，
    // 不能用相对路径或当前（Hub 远程）URL 推导。
    let home = app
        .try_state::<HubClientState>()
        .and_then(|state| state.home_url.lock().ok().and_then(|g| g.clone()))
        .ok_or_else(|| "缺少本地首页地址".to_string())?;
    window
        .navigate(home)
        .map_err(|err| format!("返回连接页失败：{err}"))
}
