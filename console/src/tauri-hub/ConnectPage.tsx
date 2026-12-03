/**
 * 「新小蝶 Hub」桌面客户端的连接页。
 *
 * 设计沿用 Swift 版（clients/newdee-hub/ConnectPage.swift）：白底蓝调、
 * #2f6cff 主色、状态用内联提示而非大段说明文字，交互与原版一致。
 *
 * 与 Swift 版的关键差异只有实现层：
 *   原生代发请求  URLSession → Tauri command（reqwest）
 *   地址持久化    UserDefaults → Tauri command（应用配置目录下的 JSON）
 * 流程完全一致：填地址 → 探测 /api/version → 登录换 token → 导航到 Hub。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import logoUrl from "./logo.png";
import styles from "./ConnectPage.module.less";

interface ConnectResult {
  ok: boolean;
  message?: string;
  version?: string;
}

type StatusKind = "idle" | "error" | "ok";

export default function ConnectPage() {
  const [hubUrl, setHubUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  /**
   * 按钮自身的状态机：
   *   idle    → 「连接」
   *   loading → 「连接中…」+ 转圈
   *   success → 「连接成功」+ 对勾（绿色），随后导航到 Hub
   * 失败时回到 idle，错误用下方状态条显示。
   */
  const [phase, setPhase] = useState<"idle" | "loading" | "success">("idle");
  const [status, setStatus] = useState<{ kind: StatusKind; text: string }>({
    kind: "idle",
    text: "",
  });

  const urlRef = useRef<HTMLInputElement>(null);
  const userRef = useRef<HTMLInputElement>(null);

  // 已保存过地址时自动填入并聚焦账号，省一次点击
  useEffect(() => {
    void invoke<string | null>("hub_saved_url")
      .then((saved) => {
        if (!saved) return;
        setHubUrl(saved);
        userRef.current?.focus();
      })
      .catch(() => {
        /* 读取失败不阻塞使用 */
      });
  }, []);

  useEffect(() => {
    // 没有已存地址时聚焦地址框
    if (!hubUrl) urlRef.current?.focus();
  }, [hubUrl]);

  const clearStatus = useCallback(() => {
    setStatus((current) =>
      current.kind === "idle" ? current : { kind: "idle", text: "" },
    );
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;

    setStatus({ kind: "idle", text: "" });
    setBusy(true);
    setPhase("loading");
    try {
      const result = await invoke<ConnectResult>("hub_connect", {
        url: hubUrl.trim(),
        username: username.trim(),
        password,
      });
      if (result.ok) {
        // 成功态由按钮自身表达（文案+对勾+背景色切换），不额外占一行。
        // 多一行会把卡片撑高，视觉上跳一下，体验差。
        setPhase("success");
        // 播放完成态动效后切到 Hub 页面
        window.setTimeout(() => {
          void invoke("hub_enter").catch((error) => {
            setBusy(false);
            setStatus({
              kind: "error",
              text: typeof error === "string" ? error : String(error),
            });
          });
        }, 700);
        return;
      }
      setBusy(false);
      setPhase("idle");
      setStatus({ kind: "error", text: result.message || "连接失败" });
    } catch (error) {
      setPhase("idle");
      // Tauri 的 invoke 失败时抛出的是**字符串**（命令返回的 Err 内容），
      // 不是 Error 实例。早期实现只认 Error，真实原因被吞成「客户端通信异常」，
      // 排查时完全看不到线索。这里把两种形态都展开。
      setBusy(false);
      setStatus({
        kind: "error",
        text:
          typeof error === "string"
            ? error
            : error instanceof Error
            ? error.message
            : JSON.stringify(error),
      });
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <header className={styles.header}>
          <img src={logoUrl} alt="" width={74} height={79} />
          <h1>新小蝶 Hub</h1>
          <p>连接你所在企业的 Hub</p>
        </header>

        <form onSubmit={handleSubmit} noValidate>
          <div className={styles.field}>
            <label htmlFor="hub-url">企业 Hub 地址</label>
            <input
              id="hub-url"
              ref={urlRef}
              type="text"
              spellCheck={false}
              autoComplete="off"
              placeholder="http://192.168.1.10:8089"
              value={hubUrl}
              disabled={busy}
              onChange={(event) => {
                setHubUrl(event.target.value);
                clearStatus();
              }}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="hub-user">用户名</label>
            <input
              id="hub-user"
              ref={userRef}
              type="text"
              autoComplete="username"
              placeholder="请输入用户名"
              value={username}
              disabled={busy}
              onChange={(event) => {
                setUsername(event.target.value);
                clearStatus();
              }}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="hub-password">密码</label>
            <input
              id="hub-password"
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              disabled={busy}
              onChange={(event) => {
                setPassword(event.target.value);
                clearStatus();
              }}
            />
          </div>

          {status.kind === "error" && (
            <div
              className={`${styles.status} ${styles[status.kind]}`}
              role="status"
            >
              <span className={styles.dot} />
              <span>{status.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className={phase === "success" ? styles.successBtn : undefined}
            data-phase={phase}
          >
            {phase === "loading" && (
              <>
                <span className={styles.spinner} />
                连接中…
              </>
            )}
            {phase === "success" && (
              <>
                <svg
                  className={styles.check}
                  viewBox="0 0 16 16"
                  width={16}
                  height={16}
                  aria-hidden="true"
                >
                  <path
                    d="M3 8.5l3.2 3.2L13 5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                连接成功
              </>
            )}
            {phase === "idle" && "连接"}
          </button>
        </form>

        <p className={styles.hint}>Hub地址由企业管理员提供</p>
      </div>
    </div>
  );
}
