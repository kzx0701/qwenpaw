import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Alert,
  AutoComplete,
  Button,
  Checkbox,
  Form,
  Input,
  Popconfirm,
  Tooltip,
  message,
  theme,
  type FormInstance,
  type InputRef,
} from "antd";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Download,
  FileUp,
  Gauge,
  Globe,
  HelpCircle,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Phone,
  RefreshCw,
  ShieldCheck,
  User,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import logoUrl from "../../tauri-hub/logo.png";

import {
  emitEnterpriseHubStatusChanged,
  enterpriseHubApi,
  type HubSavedPreferences,
  type HubSavedProfile,
  type HubStatus,
  type HubUsage,
  type PersonalRequestPayload,
  type PersonalRequestResult,
} from "../../api/modules/enterpriseHub";
import { HubModeContext } from "../../contexts/HubModeContext";
import { DEFAULT_AVATAR } from "../../stores/localAvatarStore";
import { getPostLoginHref } from "../../utils/navigationMode";
import {
  creditMicros,
  creditProgress,
  formatCredits,
  isCreditBalance,
  type CreditBalance,
} from "./credits";
import styles from "./index.module.less";

interface ConnectValues {
  baseUrl: string;
  username: string;
  password: string;
}

interface PersonalValues {
  inviteCode: string;
}

type LoginModeTab = "enterprise" | "personal";
type PersonalStep =
  | "request"
  | "request-ready"
  | "activate"
  | "activating"
  | "licensed";

interface RememberedAccount {
  baseUrl: string;
  username: string;
}

const DEFAULT_HUB_URL = "https://hub.xzkingdee.com";
const LAST_ACCOUNT_KEY = "newdee-enterprise-hub-last-account-v1";

function loadRememberedAccount(): RememberedAccount {
  try {
    const raw = localStorage.getItem(LAST_ACCOUNT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const baseUrl =
        typeof parsed?.baseUrl === "string" && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim()
          : DEFAULT_HUB_URL;
      const username =
        typeof parsed?.username === "string" ? parsed.username.trim() : "";
      return { baseUrl, username };
    }
  } catch {
    /* optional cache */
  }
  return { baseUrl: DEFAULT_HUB_URL, username: "" };
}

function saveRememberedAccount(
  baseUrl: string,
  username: string,
): RememberedAccount {
  const next = {
    baseUrl: baseUrl.trim() || DEFAULT_HUB_URL,
    username: username.trim(),
  };
  try {
    localStorage.setItem(LAST_ACCOUNT_KEY, JSON.stringify(next));
  } catch {
    /* storage may be unavailable */
  }
  return next;
}

const zhCopy = {
  title: "新小蝶桌面端",
  dashboardTitle: "账号与额度",
  quotaOverview: "配额分布",
  brandName: "新小蝶",
  brandEdition: "桌面端",
  loginWelcome: "欢迎登录",
  loginSubtitle: "使用企业账号进入工作空间",
  heroTag: "NEWDEE DESKTOP",
  tabEnterprise: "企业用户",
  tabPersonal: "个人用户",
  personalLead: "使用个人专属邀请码进入工作空间",
  applicantCompanyLabel: "公司名称",
  applicantCompanyPlaceholder: "输入所在公司或团队名称",
  applicantCompanyRequired: "请输入公司名称",
  applicantUsernameLabel: "用户名",
  applicantUsernamePlaceholder: "输入您的姓名或常用用户名",
  applicantUsernameRequired: "请输入用户名",
  applicantPhoneLabel: "手机号",
  applicantPhonePlaceholder: "输入用于联系的手机号",
  applicantPhoneRequired: "请输入有效的手机号",
  generateRequestBtn: "生成申请码",
  generatingRequestBtn: "生成中…",
  alreadyHaveCodeLink: "← 返回输入激活码",
  backToRequestLink: "← 返回修改申请信息",
  needRequestCodeLink: "还没有激活码？生成申请码",
  requestReadyBadge: "申请码已生成",
  requestReadyTip: "请复制或导出文件后联系管理员获取邀请码",
  requestCodeFieldLabel: "设备申请码",
  downloadRequestBtn: "下载申请码文件",
  copyRequestBtn: "复制",
  copiedRequestBtn: "已复制",
  copiedRequestToast: "申请码已复制到剪贴板",
  downloadRequestSuccess: "申请码文件已保存",
  downloadRequestFailed: "保存申请码文件失败，请重试",
  goActivateBtn: "前往激活",
  inviteCodeLabel: "激活码",
  inviteCodePlaceholder: "粘贴激活码（ND1....）",
  inviteCodeRequired: "请拖入授权文件或输入激活码",
  licenseDropTitle: "拖入授权文件直接激活",
  licenseDropHint: "支持 .lic / .txt / .json · 点击选择本地文件",
  licenseOrDivider: "或输入激活码",
  invalidLicenseFile: "未在文件中识别到有效的授权码，请检查文件后重试",
  licenseFileTooLarge: "授权文件体积过大，请确认选择的是正确的授权文件",
  personalSubmit: "激活",
  personalEnterBtn: "进入工作空间",
  licensedBadge: "本机已激活",
  licensedActiveSub: "设备离线授权校验通过",
  licensedPermanent: "永久有效",
  licensedExpiresAt: "有效期至",
  licensedValidityLabel: "有效期限",
  licensedExpiredBadge: "授权已过期",
  licensedExpiredBanner: "本机个人授权已过期，请重新申请或输入新激活码",
  switchInviteCodeLink: "更换激活码 / 重新申请",
  invalidInviteCode: "邀请码格式无效或签名校验失败",
  inviteCodeIsRequest: "您输入的是申请码，请将它发给管理员换取邀请码",
  inviteCodeDeviceMismatch: "该邀请码已绑定其他设备，无法在当前电脑使用",
  inviteCodeExpired: "该邀请码已过有效期，请联系管理员重新签发",
  personalLicenseMissing: "本机暂无有效授权，请先激活",
  invalidApplicantInfo: "请检查公司名称、用户名和手机号格式是否正确",
  disconnected: "尚未登录",
  connectingBadge: "正在登录…",
  connected: "已登录",
  server: "企业Hub 地址",
  serverRequired: "请输入企业Hub 地址",
  serverExample:
    "支持域名（https://hub.example.com）或内网 IP（http://192.168.1.10:8000）",
  username: "账号",
  usernameRequired: "请输入企业用户名",
  usernamePlaceholder: "输入企业用户名",
  password: "密码",
  passwordRequired: "请输入登录密码",
  passwordPlaceholder: "输入登录密码",
  rememberAccount: "记住账号",
  rememberPassword: "记住密码",
  passwordTip: "默认仅用于当次登录；勾选“记住密码”后将加密保存在本机",
  securityBadge: "凭证加密存储",
  securityRule1: "密码默认不保存；勾选记住密码后由宿主密钥加密存储",
  securityRule2: "模型与会话凭证由宿主密钥体系加密存储",
  securityRule3: "重新登录将自动轮换当前设备凭证",
  connect: "登录",
  connecting: "登录中…",
  refresh: "刷新",
  disconnect: "退出登录",
  disconnecting: "退出中…",
  disconnectConfirmTitle: "退出当前企业账号？",
  disconnectConfirmDesc: "退出后将清除本机企业模型与加密凭证，并返回登录页",
  disconnectConfirmOk: "退出登录",
  cancel: "取消",
  copyUrl: "点击复制完整地址",
  copiedUrl: "已复制服务器地址",
  staleBadge: "缓存数据",
  staleTip: "暂时无法连接服务器，当前展示最近一次成功数据",
  unavailable: "账号已登录，暂未获取到积分数据",
  retry: "重试",
  invalidCredits: "服务器返回的积分格式异常",
  monthlyRemaining: "本月可用积分",
  unlimited: "不限额",
  charged: "本月已扣",
  reserved: "在途预留",
  reservedTip: "进行中的模型请求暂扣额度，结束后按实际消耗结算",
  limit: "个人额度",
  reset: "重置日期",
  remainingLegend: "可用",
  statusHealthy: "额度正常",
  statusLow: "即将耗尽",
  statusExhausted: "已耗尽",
  organizationBlocked: "企业总积分已用尽，模型请求将暂停",
  memberBlocked: "个人积分已用尽，请联系管理员调整额度",
  legacyTag: "Token 模式",
  legacyTip: "当前服务未启用积分字段，按 Token 展示",
  tokens: "Token",
  tokenRemainingLabel: "本月剩余 Token",
  tokenLimit: "月度额度",
  tokenUsed: "已扣用量",
  tokenReserved: "在途预留",
  connectedToast: "登录成功",
  activatedToast: "激活成功",
  activatingTitle: "正在激活本机授权",
  activatingPhase1: "正在校验签名与设备指纹…",
  activatingPhase2: "正在写入本地离线凭证…",
  disconnectedToast: "已退出登录",
  invalidUrl: "服务器地址格式无效",
  unreachable: "无法连接服务器，请检查地址或网络",
  invalidCredentials: "企业账号或密码错误",
  byocDisabled: "该服务端未开放桌面端接入，请联系管理员",
  serverError: "服务器返回错误",
  unknownError: "登录失败，请重试",
};

const enCopy: typeof zhCopy = {
  title: "Newdee Desktop",
  dashboardTitle: "Account & Usage",
  quotaOverview: "Quota Distribution",
  brandName: "Newdee",
  brandEdition: "Desktop",
  loginWelcome: "Welcome back",
  loginSubtitle: "Access your enterprise workspace",
  heroTag: "NEWDEE DESKTOP",
  tabEnterprise: "Enterprise",
  tabPersonal: "Personal",
  personalLead: "Access your personal workspace with a device invite code",
  applicantCompanyLabel: "Company",
  applicantCompanyPlaceholder: "Enter company or team name",
  applicantCompanyRequired: "Please enter your company name",
  applicantUsernameLabel: "Username",
  applicantUsernamePlaceholder: "Enter your name or username",
  applicantUsernameRequired: "Please enter a username",
  applicantPhoneLabel: "Phone",
  applicantPhonePlaceholder: "Enter your phone number",
  applicantPhoneRequired: "Please enter a valid phone number",
  generateRequestBtn: "Generate Request Code",
  generatingRequestBtn: "Generating…",
  alreadyHaveCodeLink: "← Back to activation",
  backToRequestLink: "← Edit applicant info",
  needRequestCodeLink: "Need an activation code? Generate request",
  requestReadyBadge: "Request code ready",
  requestReadyTip:
    "Copy or download the file, then contact your administrator for an invite code.",
  requestCodeFieldLabel: "Device Request Code",
  downloadRequestBtn: "Download Request File",
  copyRequestBtn: "Copy",
  copiedRequestBtn: "Copied",
  copiedRequestToast: "Request code copied",
  downloadRequestSuccess: "Request file saved",
  downloadRequestFailed: "Failed to save request file",
  goActivateBtn: "Continue to Activate",
  inviteCodeLabel: "Activation Code",
  inviteCodePlaceholder: "Paste activation code (ND1....)",
  inviteCodeRequired: "Drop a license file or enter an activation code",
  licenseDropTitle: "Drop license file to activate",
  licenseDropHint: ".lic, .txt, .json · Click to browse local file",
  licenseOrDivider: "or enter activation code",
  invalidLicenseFile: "No valid activation code found in the selected file.",
  licenseFileTooLarge: "License file is too large. Please select a valid license file.",
  personalSubmit: "Activate",
  personalEnterBtn: "Enter Workspace",
  licensedBadge: "Device Activated",
  licensedActiveSub: "Offline device license verified",
  licensedPermanent: "Permanent",
  licensedExpiresAt: "Valid until",
  licensedValidityLabel: "Validity",
  licensedExpiredBadge: "License Expired",
  licensedExpiredBanner:
    "Your personal license has expired. Generate a new request or enter a new code.",
  switchInviteCodeLink: "Switch code / Re-apply",
  invalidInviteCode: "Invalid invitation code or signature",
  inviteCodeIsRequest:
    "This is a request code. Send it to your admin to get an invite code.",
  inviteCodeDeviceMismatch: "This invitation code is bound to another device.",
  inviteCodeExpired: "This invitation code has expired.",
  personalLicenseMissing: "No active device license found.",
  invalidApplicantInfo: "Please verify company, username, and phone format.",
  disconnected: "Signed out",
  connectingBadge: "Signing in…",
  connected: "Signed in",
  server: "Enterprise Hub URL",
  serverRequired: "Please enter the Enterprise Hub URL",
  serverExample:
    "HTTPS domain (https://hub.example.com) or LAN IP (http://192.168.1.10:8000)",
  username: "Account",
  usernameRequired: "Please enter your enterprise username",
  usernamePlaceholder: "Enter enterprise username",
  password: "Password",
  passwordRequired: "Please enter your password",
  passwordPlaceholder: "Enter password",
  rememberAccount: "Remember account",
  rememberPassword: "Remember password",
  passwordTip:
    "Used once for sign-in by default; stored encrypted on this device only if you tick Remember password",
  securityBadge: "Encrypted credentials",
  securityRule1:
    "Password is not saved unless you tick Remember password (then encrypted)",
  securityRule2: "Credentials are encrypted by host secret store",
  securityRule3: "Signing in again rotates this device's model key",
  connect: "Sign in",
  connecting: "Signing in…",
  refresh: "Refresh",
  disconnect: "Sign out",
  disconnecting: "Signing out…",
  disconnectConfirmTitle: "Sign out of enterprise account?",
  disconnectConfirmDesc:
    "Local enterprise models and credentials will be cleared and you will return to sign-in",
  disconnectConfirmOk: "Sign out",
  cancel: "Cancel",
  copyUrl: "Click to copy full URL",
  copiedUrl: "Server URL copied",
  staleBadge: "Cached",
  staleTip: "Server unreachable right now; showing last successful snapshot",
  unavailable: "Signed in, but credit details are unavailable",
  retry: "Retry",
  invalidCredits: "Server returned an invalid credit balance",
  monthlyRemaining: "Credits available",
  unlimited: "Unlimited",
  charged: "Charged",
  reserved: "Reserved",
  reservedTip: "Held for active requests; settled upon completion",
  limit: "Allowance",
  reset: "Resets",
  remainingLegend: "Available",
  statusHealthy: "Healthy",
  statusLow: "Running low",
  statusExhausted: "Exhausted",
  organizationBlocked: "Organization credits exhausted; requests paused",
  memberBlocked: "Personal credits exhausted; contact your admin",
  legacyTag: "Token mode",
  legacyTip: "This server reports token allowance instead of credits",
  tokens: "tokens",
  tokenRemainingLabel: "Tokens available",
  tokenLimit: "Allowance",
  tokenUsed: "Charged",
  tokenReserved: "Reserved",
  connectedToast: "Signed in",
  activatedToast: "Activated",
  activatingTitle: "Activating Device License",
  activatingPhase1: "Verifying signature and device fingerprint…",
  activatingPhase2: "Writing offline device credential…",
  disconnectedToast: "Signed out",
  invalidUrl: "Invalid server URL",
  unreachable: "Server unreachable; check URL or network",
  invalidCredentials: "Incorrect account or password",
  byocDisabled: "Desktop access is disabled on this server",
  serverError: "Server error",
  unknownError: "Sign-in failed",
};

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read_failed"));
    reader.readAsText(file);
  });
}

const INVITE_CODE_TOKEN_RE = /ND1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
const REQUEST_CODE_TOKEN_RE = /NDREQ1\.[A-Za-z0-9_-]+\.[0-9a-fA-F]{8}/;
const BUILTIN_TEST_CODE_RE = /(?:^|[^A-Za-z0-9])(NEWDEE2026)(?:[^A-Za-z0-9]|$)/i;

function parseInviteCodeFromContent(
  rawText: string,
):
  | { kind: "invite"; code: string }
  | { kind: "request" }
  | { kind: "invalid" } {
  const inviteMatch = INVITE_CODE_TOKEN_RE.exec(rawText);
  if (inviteMatch) {
    return { kind: "invite", code: inviteMatch[0] };
  }
  if (BUILTIN_TEST_CODE_RE.test(rawText)) {
    return { kind: "invite", code: "NEWDEE2026" };
  }
  if (REQUEST_CODE_TOKEN_RE.test(rawText)) {
    return { kind: "request" };
  }
  return { kind: "invalid" };
}

const ACTIVATION_MIN_DURATION_MS =
  import.meta.env.MODE === "test" ? 0 : 1350;
const ACTIVATION_ERROR_MIN_MS = import.meta.env.MODE === "test" ? 0 : 420;

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function errorCode(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error ?? "");
}

function describeError(error: unknown, text: typeof zhCopy): string {
  const code = errorCode(error).replace(/^['"]|['"]$/g, "");
  if (code.includes("invalid_url")) return text.invalidUrl;
  if (code.includes("unreachable")) return text.unreachable;
  if (code.includes("invalid_credentials")) return text.invalidCredentials;
  if (code.includes("invalid_invite_code_is_request"))
    return text.inviteCodeIsRequest;
  if (code.includes("invite_code_device_mismatch"))
    return text.inviteCodeDeviceMismatch;
  if (code.includes("invite_code_expired")) return text.inviteCodeExpired;
  if (code.includes("personal_license_missing"))
    return text.personalLicenseMissing;
  if (code.includes("invalid_applicant_")) return text.invalidApplicantInfo;
  if (code.includes("invalid_invite_code")) return text.invalidInviteCode;
  if (code.includes("hub_byoc_disabled")) return text.byocDisabled;
  const match = code.match(/server_error_([^\s"']+)/);
  if (match) return `${text.serverError} (${match[1]})`;
  return text.unknownError;
}

function formatDate(
  value: string | undefined,
  locale: string,
  timezone: string,
): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "—";
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      month: "short",
      day: "numeric",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
    }).format(date);
  }
}

function formatInteger(
  value: number | null | undefined,
  locale: string,
): string {
  return value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat(locale).format(value);
}

function hostOf(url: string | null): string {
  if (!url) return "—";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function looksLikeUrl(value: string): boolean {
  const trimmed = (value || "").trim();
  if (!trimmed) return false;
  return /^(https?:\/\/)?[a-zA-Z0-9.-]+(:\d+)?(\/.*)?$/.test(trimmed);
}

function splitCreditShares(balance: CreditBalance): {
  chargedPct: number;
  reservedPct: number;
  remainingPct: number;
} | null {
  if (balance.limit === null) return null;
  const limit = creditMicros(balance.limit);
  if (limit <= 0n) {
    return { chargedPct: 100, reservedPct: 0, remainingPct: 0 };
  }
  const charged = creditMicros(balance.charged);
  const reserved = creditMicros(balance.reserved);
  const chargedPct = Math.min(100, Number((charged * 10_000n) / limit) / 100);
  const reservedPct = Math.min(
    100 - chargedPct,
    Number((reserved * 10_000n) / limit) / 100,
  );
  const remainingPct = Math.max(
    0,
    Number((100 - chargedPct - reservedPct).toFixed(2)),
  );
  return { chargedPct, reservedPct, remainingPct };
}

function CreditRing({
  percentRemaining,
  tone,
  unlimited,
}: {
  percentRemaining: number | null;
  tone: "brand" | "warn" | "danger";
  unlimited?: boolean;
}) {
  const size = 94;
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = unlimited
    ? 100
    : Math.max(0, Math.min(100, percentRemaining ?? 0));
  const offset = circumference - (pct / 100) * circumference;

  const wrapClass = [
    styles.ringWrap,
    tone === "warn" ? styles.ringWrapWarn : "",
    tone === "danger" ? styles.ringWrapDanger : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapClass} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          className={styles.ringTrack}
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
          fill="none"
        />
        <circle
          className={`${styles.ringFill} ${
            unlimited ? styles.ringFillUnlimited : ""
          }`}
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className={styles.ringCenter}>
        {unlimited ? (
          <span className={styles.ringInfinity}>∞</span>
        ) : (
          <span className={styles.ringPct}>
            {Math.round(pct)}
            <small>%</small>
          </span>
        )}
      </div>
    </div>
  );
}

function MetricTile({
  icon: IconCmp,
  label,
  value,
  note,
  tip,
  accentDot,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  note?: string;
  tip?: string;
  accentDot?: string;
}) {
  return (
    <div className={styles.tile}>
      <div className={styles.tileHead}>
        <span className={styles.tileLabel}>
          {accentDot ? (
            <span
              className={styles.dot}
              style={{ background: accentDot }}
              aria-hidden="true"
            />
          ) : null}
          <span>{label}</span>
          {tip ? (
            <Tooltip title={tip}>
              <span className={styles.tipTrigger} tabIndex={0}>
                <HelpCircle size={12} />
              </span>
            </Tooltip>
          ) : null}
        </span>
        <span className={styles.tileIcon}>
          <IconCmp size={15} strokeWidth={1.75} />
        </span>
      </div>
      <div className={styles.tileValue}>{value}</div>
      {note ? <div className={styles.tileNote}>{note}</div> : null}
    </div>
  );
}

function CreditLedger({
  balance,
  usage,
  locale,
  text,
}: {
  balance: CreditBalance;
  usage: HubUsage;
  locale: string;
  text: typeof zhCopy;
}) {
  const isZh = locale.startsWith("zh");
  const unit = isZh ? "积分" : "credits";
  const format = (value: string) => `${formatCredits(value, locale)} ${unit}`;

  const shares = splitCreditShares(balance);
  const usedProgress = creditProgress(balance);
  const remainingPct = shares !== null ? shares.remainingPct : null;

  const memberExhausted =
    balance.remaining !== null && creditMicros(balance.remaining) === 0n;
  const exhausted = usage.organization_blocked || memberExhausted;
  const low = !exhausted && usedProgress !== null && usedProgress >= 85;
  const tone: "brand" | "warn" | "danger" = exhausted
    ? "danger"
    : low
    ? "warn"
    : "brand";

  const statusLabel = exhausted
    ? text.statusExhausted
    : low
    ? text.statusLow
    : balance.remaining === null
    ? text.unlimited
    : text.statusHealthy;

  const heroClass = [
    styles.heroCard,
    tone === "warn" ? styles.heroCardWarn : "",
    tone === "danger" ? styles.heroCardDanger : "",
  ]
    .filter(Boolean)
    .join(" ");

  const chipClass = [
    styles.statusChip,
    tone === "danger"
      ? styles.statusChipDanger
      : tone === "warn"
      ? styles.statusChipWarn
      : styles.statusChipBrand,
  ].join(" ");

  return (
    <div className={styles.dashboardStack}>
      {usage.organization_blocked ? (
        <Alert
          type="error"
          showIcon
          className={styles.alert}
          message={text.organizationBlocked}
        />
      ) : memberExhausted ? (
        <Alert
          type="warning"
          showIcon
          className={styles.alert}
          message={text.memberBlocked}
        />
      ) : null}

      <div className={styles.bentoHeroGrid}>
        <section className={heroClass} aria-label={text.monthlyRemaining}>
          <div className={styles.heroTop}>
            <div className={styles.heroKickerRow}>
              <span className={styles.heroKicker}>{text.monthlyRemaining}</span>
              <span className={chipClass}>
                <span className={styles.statusDot} />
                {statusLabel}
              </span>
            </div>
            <div className={styles.heroAmount}>
              {balance.remaining === null ? (
                <span className={styles.heroUnlimited}>{text.unlimited}</span>
              ) : (
                <>
                  <span>{formatCredits(balance.remaining, locale)}</span>
                  <small>{unit}</small>
                </>
              )}
            </div>
          </div>

          {shares !== null && (
            <div className={styles.stackMeter}>
              <div
                className={styles.stackBar}
                role="progressbar"
                aria-valuenow={Math.round(usedProgress ?? 0)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className={`${styles.barSeg} ${styles.barSegCharged}`}
                  style={{ width: `${shares.chargedPct}%` }}
                />
                <div
                  className={`${styles.barSeg} ${styles.barSegReserved}`}
                  style={{ width: `${shares.reservedPct}%` }}
                />
              </div>
              <div className={styles.stackLegend}>
                <span>
                  <i className={`${styles.dot} ${styles.dotCharged}`} />
                  {text.charged} {shares.chargedPct.toFixed(0)}%
                </span>
                <Tooltip title={text.reservedTip}>
                  <span className={styles.legendInteractive}>
                    <i className={`${styles.dot} ${styles.dotReserved}`} />
                    {text.reserved} {shares.reservedPct.toFixed(0)}%
                  </span>
                </Tooltip>
                <span>
                  <i className={`${styles.dot} ${styles.dotRemaining}`} />
                  {text.remainingLegend} {shares.remainingPct.toFixed(0)}%
                </span>
              </div>
            </div>
          )}
        </section>

        <section className={styles.gaugeCard} aria-label={text.quotaOverview}>
          <div className={styles.gaugeCardHead}>
            <span className={styles.heroKicker}>{text.quotaOverview}</span>
          </div>
          <div className={styles.gaugeCardBody}>
            <CreditRing
              percentRemaining={remainingPct}
              tone={tone}
              unlimited={balance.remaining === null}
            />
            <div className={styles.gaugeStats}>
              <div className={styles.gaugeStatRow}>
                <span className={styles.gaugeStatLabel}>
                  <i className={`${styles.dot} ${styles.dotRemaining}`} />
                  {text.remainingLegend}
                </span>
                <strong className={styles.gaugeStatVal}>
                  {balance.remaining === null
                    ? text.unlimited
                    : format(balance.remaining)}
                </strong>
              </div>
              <div className={styles.gaugeStatRow}>
                <span className={styles.gaugeStatLabel}>
                  <i className={`${styles.dot} ${styles.dotCharged}`} />
                  {text.charged}
                </span>
                <strong className={styles.gaugeStatVal}>
                  {format(balance.charged)}
                </strong>
              </div>
              <div className={styles.gaugeStatRow}>
                <Tooltip title={text.reservedTip}>
                  <span
                    className={`${styles.gaugeStatLabel} ${styles.legendInteractive}`}
                  >
                    <i className={`${styles.dot} ${styles.dotReserved}`} />
                    {text.reserved}
                  </span>
                </Tooltip>
                <strong className={styles.gaugeStatVal}>
                  {format(balance.reserved)}
                </strong>
              </div>
            </div>
          </div>

          <div className={styles.gaugeMeta}>
            <div className={styles.gaugeMetaItem}>
              <span className={styles.gaugeMetaLabel}>
                <Gauge size={13} strokeWidth={1.75} />
                {text.limit}
              </span>
              <strong className={styles.gaugeMetaVal}>
                {balance.limit === null
                  ? text.unlimited
                  : format(balance.limit)}
              </strong>
            </div>
            <div className={styles.gaugeMetaItem}>
              <span className={styles.gaugeMetaLabel}>
                <Clock size={13} strokeWidth={1.75} />
                {text.reset}
              </span>
              <strong className={styles.gaugeMetaVal}>
                <span>
                  {formatDate(usage.reset_at, locale, usage.timezone)}
                </span>
                {usage.timezone ? (
                  <small className={styles.gaugeMetaSub}>
                    {usage.timezone}
                  </small>
                ) : null}
              </strong>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function LegacyUsage({
  usage,
  locale,
  text,
}: {
  usage: HubUsage;
  locale: string;
  text: typeof zhCopy;
}) {
  const member = usage.member;
  const limit = member.token_limit;
  const charged = member.charged ?? 0;
  const reserved = member.reserved ?? 0;

  let chargedPct = 0;
  let reservedPct = 0;
  let remainingPct: number | null = null;
  if (typeof limit === "number" && limit > 0) {
    chargedPct = Math.min(100, (charged / limit) * 100);
    reservedPct = Math.min(100 - chargedPct, (reserved / limit) * 100);
    remainingPct = Math.max(0, 100 - chargedPct - reservedPct);
  }

  const exhausted =
    usage.organization_blocked ||
    (member.remaining !== null &&
      member.remaining !== undefined &&
      member.remaining <= 0);
  const tone: "brand" | "warn" | "danger" = exhausted
    ? "danger"
    : remainingPct !== null && remainingPct <= 15
    ? "warn"
    : "brand";

  const heroClass = [
    styles.heroCard,
    tone === "warn" ? styles.heroCardWarn : "",
    tone === "danger" ? styles.heroCardDanger : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={styles.dashboardStack}>
      {usage.organization_blocked && (
        <Alert
          type="error"
          showIcon
          className={styles.alert}
          message={text.organizationBlocked}
        />
      )}

      <section className={heroClass}>
        <div className={styles.heroMain}>
          <div className={styles.heroLeft}>
            <div className={styles.heroKickerRow}>
              <span className={styles.heroKicker}>
                {text.tokenRemainingLabel}
              </span>
              <Tooltip title={text.legacyTip}>
                <span className={styles.modeChip}>{text.legacyTag}</span>
              </Tooltip>
            </div>
            <div className={styles.heroAmount}>
              {member.remaining === null || member.remaining === undefined ? (
                <span className={styles.heroUnlimited}>{text.unlimited}</span>
              ) : (
                <>
                  <span>{formatInteger(member.remaining, locale)}</span>
                  <small>{text.tokens}</small>
                </>
              )}
            </div>
          </div>

          <CreditRing
            percentRemaining={remainingPct}
            tone={tone}
            unlimited={limit === null || limit === undefined}
          />
        </div>

        {remainingPct !== null && (
          <div className={styles.stackMeter}>
            <div className={styles.stackBar}>
              <div
                className={`${styles.barSeg} ${styles.barSegCharged}`}
                style={{ width: `${chargedPct}%` }}
              />
              <div
                className={`${styles.barSeg} ${styles.barSegReserved}`}
                style={{ width: `${reservedPct}%` }}
              />
            </div>
            <div className={styles.stackLegend}>
              <span>
                <i className={`${styles.dot} ${styles.dotCharged}`} />
                {text.tokenUsed} {chargedPct.toFixed(0)}%
              </span>
              <span>
                <i className={`${styles.dot} ${styles.dotReserved}`} />
                {text.tokenReserved} {reservedPct.toFixed(0)}%
              </span>
              <span>
                <i className={`${styles.dot} ${styles.dotRemaining}`} />
                {text.remainingLegend} {remainingPct.toFixed(0)}%
              </span>
            </div>
          </div>
        )}
      </section>

      <div className={styles.bentoGrid}>
        <MetricTile
          icon={Coins}
          label={text.tokenUsed}
          value={formatInteger(member.charged, locale)}
          accentDot="var(--neh-brand)"
        />
        <MetricTile
          icon={Activity}
          label={text.tokenReserved}
          value={formatInteger(member.reserved, locale)}
          accentDot="#f59e0b"
        />
        <MetricTile
          icon={Gauge}
          label={text.tokenLimit}
          value={
            member.token_limit === null || member.token_limit === undefined
              ? text.unlimited
              : `${formatInteger(member.token_limit, locale)} ${text.tokens}`
          }
        />
        <MetricTile
          icon={Clock}
          label={text.reset}
          value={formatDate(usage.reset_at, locale, usage.timezone)}
          note={usage.timezone}
        />
      </div>
    </div>
  );
}

function UsagePanel({
  usage,
  locale,
  text,
}: {
  usage: HubUsage;
  locale: string;
  text: typeof zhCopy;
}) {
  const credits = usage.member?.credits;
  if (isCreditBalance(credits)) {
    return (
      <CreditLedger
        balance={credits}
        usage={usage}
        locale={locale}
        text={text}
      />
    );
  }
  if (credits !== undefined) {
    return <Alert type="warning" showIcon message={text.invalidCredits} />;
  }
  return <LegacyUsage usage={usage} locale={locale} text={text} />;
}

export default function EnterpriseHubPage({
  standalone = false,
}: {
  standalone?: boolean;
} = {}) {
  const hubMode = useContext(HubModeContext);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { i18n } = useTranslation();
  const locale = i18n.language || "zh-CN";
  const text = locale.startsWith("zh") ? zhCopy : enCopy;
  const { token } = theme.useToken();

  const rawRedirect = searchParams.get("redirect") || "/chat";
  const redirectTarget =
    rawRedirect.startsWith("/") &&
    !rawRedirect.startsWith("//") &&
    !rawRedirect.startsWith("/enterprise-hub/connect")
      ? rawRedirect
      : "/chat";

  const finishStandaloneNavigation = useCallback(() => {
    const osHref = getPostLoginHref(window.location.pathname, redirectTarget);
    if (osHref) {
      window.location.replace(osHref);
      return;
    }
    navigate(redirectTarget, { replace: true });
  }, [navigate, redirectTarget]);

  const [form] = Form.useForm<ConnectValues>();
  const [requestForm] = Form.useForm<PersonalRequestPayload>();
  const [personalForm] = Form.useForm<PersonalValues>();
  const [loginTab, setLoginTab] = useState<LoginModeTab>("enterprise");
  const [personalStep, setPersonalStep] = useState<PersonalStep>("activate");
  const [personalStepInitialized, setPersonalStepInitialized] = useState(false);
  const [requestArtifact, setRequestArtifact] =
    useState<PersonalRequestResult | null>(null);
  const [lastRequestPayload, setLastRequestPayload] =
    useState<PersonalRequestPayload | null>(null);
  const [copiedRequest, setCopiedRequest] = useState(false);
  const [downloadingRequest, setDownloadingRequest] = useState(false);
  const [activatingPhase, setActivatingPhase] = useState<1 | 2>(1);
  const [licenseDragOver, setLicenseDragOver] = useState(false);
  const licenseDragDepth = useRef(0);
  const licenseFileInputRef = useRef<HTMLInputElement | null>(null);
  const [status, setStatus] = useState<HubStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);
  const [connectError, setConnectError] = useState("");
  const [shakeKey, setShakeKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [remembered, setRemembered] = useState(() => loadRememberedAccount());
  const rememberedRef = useRef(remembered);
  rememberedRef.current = remembered;
  const [watchedUrl, setWatchedUrl] = useState(
    () => loadRememberedAccount().baseUrl,
  );
  const passwordInputRef = useRef<InputRef>(null);
  const focusPasswordOnMount = useRef(false);
  const sequence = useRef(0);
  const [savedProfiles, setSavedProfiles] = useState<HubSavedProfile[]>([]);
  const [rememberAccount, setRememberAccount] = useState(true);
  const [rememberPassword, setRememberPassword] = useState(false);

  const applySavedPreferences = useCallback(
    (
      prefs: HubSavedPreferences & { lastBaseUrl?: string | null },
      fill: boolean,
    ) => {
      const profiles = prefs.savedProfiles ?? [];
      const remAccount = prefs.rememberAccount ?? true;
      const remPassword = remAccount && (prefs.rememberPassword ?? false);
      setSavedProfiles(profiles);
      setRememberAccount(remAccount);
      setRememberPassword(remPassword);
      if (!fill) return;
      const url = prefs.lastBaseUrl || profiles[0]?.baseUrl;
      const profile =
        profiles.find((item) => item.baseUrl === url) ?? profiles[0];
      if (url && !form.isFieldTouched?.("baseUrl")) {
        form.setFieldValue("baseUrl", url);
        setWatchedUrl(url);
      }
      if (!profile) return;
      if (
        remAccount &&
        profile.username &&
        !form.isFieldTouched?.("username")
      ) {
        form.setFieldValue("username", profile.username);
      }
      if (
        remPassword &&
        profile.password &&
        !form.isFieldTouched?.("password")
      ) {
        form.setFieldValue("password", profile.password);
      }
    },
    [form],
  );

  const refresh = useCallback(
    async (quiet = false) => {
      const current = ++sequence.current;
      if (!quiet) setRefreshing(true);
      try {
        const result = await enterpriseHubApi.getStatus();
        if (current !== sequence.current) return;
        setStatus(result);
        if (!personalStepInitialized) {
          setPersonalStep(
            result.personalLicense?.valid ? "licensed" : "activate",
          );
          setPersonalStepInitialized(true);
        }
        emitEnterpriseHubStatusChanged(result);
        const remoteUrl = result.baseUrl || result.lastBaseUrl;
        const remoteUser = result.username || result.lastUsername;
        if (remoteUrl || remoteUser) {
          const prev = rememberedRef.current;
          const next = saveRememberedAccount(
            remoteUrl || prev.baseUrl,
            remoteUser || prev.username,
          );
          setRemembered(next);
          if (!result.connected) {
            if (!form.isFieldTouched?.("baseUrl")) {
              form.setFieldValue("baseUrl", next.baseUrl);
              setWatchedUrl(next.baseUrl);
            }
            if (!form.isFieldTouched?.("username") && next.username) {
              form.setFieldValue("username", next.username);
            }
          }
        }
        applySavedPreferences(result, !result.connected);
        setStale(Boolean(result.connected && !result.usage));
      } catch {
        if (current === sequence.current) setStale(true);
      } finally {
        if (current === sequence.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [applySavedPreferences, form, personalStepInitialized],
  );

  useEffect(() => {
    if (hubMode) return;
    void refresh(true);
  }, [hubMode, refresh]);

  useEffect(() => {
    if (hubMode || !status?.connected) return undefined;
    const timer = window.setInterval(() => void refresh(true), 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [hubMode, refresh, status?.connected]);

  useEffect(() => {
    if (!loading && !status?.connected && focusPasswordOnMount.current) {
      focusPasswordOnMount.current = false;
      window.setTimeout(() => passwordInputRef.current?.focus?.(), 60);
    }
  }, [loading, status?.connected]);

  useEffect(() => {
    if (
      !standalone ||
      hubMode ||
      loading ||
      (!status?.connected && !status?.personalMode)
    ) {
      return;
    }
    finishStandaloneNavigation();
  }, [
    finishStandaloneNavigation,
    hubMode,
    loading,
    standalone,
    status?.connected,
    status?.personalMode,
  ]);

  const urlValid = useMemo(() => looksLikeUrl(watchedUrl), [watchedUrl]);

  if (hubMode) {
    return <Navigate to="/chat" replace />;
  }

  if (!standalone && !loading && status?.personalMode) {
    return <Navigate to="/chat" replace />;
  }

  if (standalone && !loading && (status?.connected || status?.personalMode)) {
    return null;
  }

  const connect = async (values: ConnectValues) => {
    if (connecting) return;
    const current = ++sequence.current;
    setConnecting(true);
    setConnectError("");
    setStale(false);
    try {
      const result = await enterpriseHubApi.connect({
        base_url: values.baseUrl.trim(),
        username: values.username.trim(),
        password: values.password,
        remember_account: rememberAccount,
        remember_password: rememberAccount && rememberPassword,
      });
      if (current !== sequence.current) return;
      const nextRemembered = saveRememberedAccount(
        result.baseUrl,
        result.username,
      );
      setRemembered(nextRemembered);
      setWatchedUrl(nextRemembered.baseUrl);
      applySavedPreferences(result, false);
      const nextStatus: HubStatus = {
        connected: true,
        personalMode: false,
        baseUrl: result.baseUrl,
        username: result.username,
        usage: result.usage,
        rememberAccount: result.rememberAccount,
        rememberPassword: result.rememberPassword,
        savedProfiles: result.savedProfiles,
      };
      setStatus(nextStatus);
      emitEnterpriseHubStatusChanged(nextStatus);
      setStale(!result.usage);
      form.setFieldValue("password", "");
      message.success(text.connectedToast);
    } catch (error) {
      if (current === sequence.current) {
        setConnectError(describeError(error, text));
        setShakeKey((k) => k + 1);
      }
    } finally {
      if (current === sequence.current) setConnecting(false);
    }
  };

  const generatePersonalRequest = async (values: PersonalRequestPayload) => {
    if (connecting) return;
    const payload: PersonalRequestPayload = {
      company: values.company.trim(),
      username: values.username.trim(),
      phone: values.phone.trim(),
    };
    const current = ++sequence.current;
    setConnecting(true);
    setConnectError("");
    try {
      const artifact = await enterpriseHubApi.createPersonalRequest(payload);
      if (current !== sequence.current) return;
      setLastRequestPayload(payload);
      setRequestArtifact(artifact);
      setCopiedRequest(false);
      setPersonalStep("request-ready");
    } catch (error) {
      if (current === sequence.current) {
        setConnectError(describeError(error, text));
        setShakeKey((k) => k + 1);
      }
    } finally {
      if (current === sequence.current) setConnecting(false);
    }
  };

  const downloadPersonalRequest = async () => {
    if (!lastRequestPayload || !requestArtifact || downloadingRequest) return;
    setDownloadingRequest(true);
    try {
      const saved = await enterpriseHubApi.downloadPersonalRequestFile(
        lastRequestPayload,
        requestArtifact.filename,
      );
      if (saved) {
        message.success(text.downloadRequestSuccess);
      }
    } catch {
      message.error(text.downloadRequestFailed);
    } finally {
      setDownloadingRequest(false);
    }
  };

  const copyPersonalRequest = () => {
    if (!requestArtifact) return;
    navigator.clipboard?.writeText(requestArtifact.requestCode).then(
      () => {
        setCopiedRequest(true);
        message.success(text.copiedRequestToast);
        window.setTimeout(() => setCopiedRequest(false), 1800);
      },
      () => {},
    );
  };

  const activatePersonal = async (inviteCode: string) => {
    if (connecting) return;
    const trimmedCode = inviteCode.trim();
    const current = ++sequence.current;
    const startedAt = Date.now();
    setConnecting(true);
    setConnectError("");
    setStale(false);
    setActivatingPhase(1);
    setPersonalStep("activating");
    const phaseTimer =
      ACTIVATION_MIN_DURATION_MS > 0
        ? window.setTimeout(() => {
            if (current === sequence.current) {
              setActivatingPhase(2);
            }
          }, Math.round(ACTIVATION_MIN_DURATION_MS * 0.48))
        : null;
    try {
      const nextStatus = await enterpriseHubApi.activatePersonal(trimmedCode);
      const elapsed = Date.now() - startedAt;
      const remaining = ACTIVATION_MIN_DURATION_MS - elapsed;
      if (remaining > 0) {
        await sleepMs(remaining);
      }
      if (current !== sequence.current) return;
      setStatus(nextStatus);
      personalForm.resetFields();
      setPersonalStep("licensed");
      message.success(text.activatedToast);
    } catch (error) {
      const elapsed = Date.now() - startedAt;
      const remaining = ACTIVATION_ERROR_MIN_MS - elapsed;
      if (remaining > 0) {
        await sleepMs(remaining);
      }
      if (current === sequence.current) {
        setPersonalStep("activate");
        window.requestAnimationFrame(() => {
          personalForm.setFieldValue("inviteCode", trimmedCode);
        });
        setConnectError(describeError(error, text));
        setShakeKey((k) => k + 1);
      }
    } finally {
      if (phaseTimer !== null) {
        window.clearTimeout(phaseTimer);
      }
      if (current === sequence.current) setConnecting(false);
    }
  };

  const connectPersonal = async (inviteCode?: string) => {
    if (connecting) return;
    const current = ++sequence.current;
    setConnecting(true);
    setConnectError("");
    setStale(false);
    try {
      const nextStatus = await enterpriseHubApi.connectPersonal(
        inviteCode?.trim() || undefined,
      );
      if (current !== sequence.current) return;
      setStatus(nextStatus);
      emitEnterpriseHubStatusChanged(nextStatus);
      personalForm.resetFields();
      message.success(text.connectedToast);
    } catch (error) {
      if (current === sequence.current) {
        setConnectError(describeError(error, text));
        setShakeKey((k) => k + 1);
      }
    } finally {
      if (current === sequence.current) setConnecting(false);
    }
  };

  const switchLoginTab = (nextTab: LoginModeTab) => {
    if (connecting || nextTab === loginTab) return;
    if (nextTab === "personal") {
      setPersonalStep(status?.personalLicense?.valid ? "licensed" : "activate");
    }
    setLoginTab(nextTab);
    setConnectError("");
    licenseDragDepth.current = 0;
    setLicenseDragOver(false);
  };

  const switchPersonalStep = (nextStep: PersonalStep) => {
    if (connecting || nextStep === personalStep) return;
    setPersonalStep(nextStep);
    setConnectError("");
    licenseDragDepth.current = 0;
    setLicenseDragOver(false);
  };

  const handleLicenseFile = async (file: File) => {
    if (connecting) return;
    if (file.size > 256 * 1024) {
      message.error({
        content: text.licenseFileTooLarge,
        key: "login-form-validation",
      });
      return;
    }
    let content = "";
    try {
      content = await readFileAsText(file);
    } catch {
      message.error({
        content: text.invalidLicenseFile,
        key: "login-form-validation",
      });
      return;
    }
    const parsed = parseInviteCodeFromContent(content);
    if (parsed.kind === "request") {
      message.error({
        content: text.inviteCodeIsRequest,
        key: "login-form-validation",
      });
      return;
    }
    if (parsed.kind !== "invite") {
      message.error({
        content: text.invalidLicenseFile,
        key: "login-form-validation",
      });
      return;
    }
    personalForm.setFieldValue("inviteCode", parsed.code);
    clearChangedFieldErrors(personalForm, { inviteCode: parsed.code });
    await activatePersonal(parsed.code);
  };

  const handleLicenseDragEnter = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    licenseDragDepth.current += 1;
    if (!connecting && !licenseDragOver) {
      setLicenseDragOver(true);
    }
  };

  const handleLicenseDragOver = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = connecting ? "none" : "copy";
    }
  };

  const handleLicenseDragLeave = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    licenseDragDepth.current = Math.max(0, licenseDragDepth.current - 1);
    if (licenseDragDepth.current === 0) {
      setLicenseDragOver(false);
    }
  };

  const handleLicenseDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    licenseDragDepth.current = 0;
    setLicenseDragOver(false);
    if (connecting) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void handleLicenseFile(file);
    }
  };

  const handleLicenseInputChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) {
      void handleLicenseFile(file);
    }
  };

  const handleFormFinishFailed = (errorInfo: {
    errorFields?: Array<{ errors?: string[] }>;
  }) => {
    const firstError = errorInfo.errorFields?.find(
      (field) => field.errors && field.errors.length > 0,
    )?.errors?.[0];
    if (firstError) {
      message.error({
        content: firstError,
        key: "login-form-validation",
      });
    }
  };

  const clearChangedFieldErrors = <T extends object>(
    targetForm: FormInstance<T>,
    changedValues: Partial<T>,
  ) => {
    const names = Object.keys(changedValues);
    if (names.length === 0) return;
    (targetForm as FormInstance).setFields(
      names.map((name) => ({
        name: [name],
        errors: [],
      })),
    );
  };

  const disconnect = async () => {
    const current = ++sequence.current;
    setDisconnecting(true);
    try {
      const disconnectResult = await enterpriseHubApi.disconnect();
      if (current !== sequence.current) return;
      applySavedPreferences(disconnectResult, false);
      const nextRemembered = saveRememberedAccount(
        status?.baseUrl || remembered.baseUrl,
        status?.username || remembered.username,
      );
      setRemembered(nextRemembered);
      setWatchedUrl(nextRemembered.baseUrl);
      focusPasswordOnMount.current = true;
      const nextStatus: HubStatus = {
        connected: false,
        baseUrl: null,
        username: null,
        lastBaseUrl: nextRemembered.baseUrl,
        lastUsername: nextRemembered.username,
        usage: null,
        rememberAccount: disconnectResult.rememberAccount,
        rememberPassword: disconnectResult.rememberPassword,
        savedProfiles: disconnectResult.savedProfiles,
      };
      setStatus(nextStatus);
      emitEnterpriseHubStatusChanged(nextStatus);
      const reconnectProfile = (disconnectResult.savedProfiles ?? []).find(
        (item) => item.baseUrl === nextRemembered.baseUrl,
      );
      form.setFieldsValue({
        baseUrl: nextRemembered.baseUrl,
        username: nextRemembered.username,
        password: disconnectResult.rememberPassword
          ? reconnectProfile?.password ?? ""
          : "",
      });
      setStale(false);
      setConnectError("");
      message.success(text.disconnectedToast);
    } catch (error) {
      if (current === sequence.current) message.error(errorCode(error));
    } finally {
      if (current === sequence.current) setDisconnecting(false);
    }
  };

  const copyHubUrl = () => {
    if (!status?.baseUrl) return;
    navigator.clipboard?.writeText(status.baseUrl).then(
      () => {
        setCopied(true);
        message.success(text.copiedUrl);
        window.setTimeout(() => setCopied(false), 1800);
      },
      () => {},
    );
  };

  const stageState: "idle" | "connecting" | "error" = connecting
    ? "connecting"
    : connectError
    ? "error"
    : "idle";

  const pageStyle = {
    "--neh-bg": token.colorBgContainer || "#ffffff",
    "--neh-bg-canvas":
      token.colorBgLayout || token.colorBgContainer || "#f5f7fb",
    "--neh-bg-elevated":
      token.colorBgElevated || token.colorBgContainer || "#ffffff",
    "--neh-bg-soft": token.colorFillTertiary || "rgba(15, 23, 42, 0.03)",
    "--neh-bg-chip": token.colorFillSecondary || "rgba(15, 23, 42, 0.05)",
    "--neh-text": token.colorText || "#17212b",
    "--neh-muted": token.colorTextSecondary || "#64748b",
    "--neh-faint": token.colorTextTertiary || "#94a3b8",
    "--neh-line": token.colorBorderSecondary || "rgba(15, 23, 42, 0.08)",
    "--neh-brand": "var(--app-accent, #2f6cff)",
    "--neh-brand-hover": "var(--app-accent-hover, #245ad9)",
    "--neh-brand-soft": "var(--app-accent-soft, rgba(47, 108, 255, 0.1))",
    "--neh-success": token.colorSuccess || "#10b981",
    "--neh-warn": token.colorWarning || "#f59e0b",
    "--neh-danger": token.colorError || "#ef4444",
  } as CSSProperties;

  return (
    <main
      className={`${styles.shell} ${standalone ? styles.shellStandalone : ""}`}
      style={pageStyle}
    >
      {loading ? (
        <div className={`${styles.loading} ${styles.fadeUp}`}>
          <div className={styles.loadingOrb}>
            <Loader2 size={24} className={styles.spin} />
          </div>
        </div>
      ) : status?.connected ? (
        <div key="connected" className={`${styles.dashboard} ${styles.fadeUp}`}>
          <header className={styles.connBar}>
            <div className={styles.connBarLeft}>
              <div className={styles.connIdentity}>
                <div className={styles.connTitleRow}>
                  <h1>{text.dashboardTitle}</h1>
                  {stale && (
                    <Tooltip title={text.staleTip}>
                      <span className={`${styles.pill} ${styles.pillStale}`}>
                        {text.staleBadge}
                      </span>
                    </Tooltip>
                  )}
                </div>

                <div className={styles.connMetaRow}>
                  <span className={styles.metaChip}>
                    <User size={12} />
                    <span>{status.username || "—"}</span>
                  </span>
                  <Tooltip title={text.copyUrl}>
                    <button
                      type="button"
                      className={`${styles.metaChip} ${styles.metaChipInteractive}`}
                      onClick={copyHubUrl}
                    >
                      <Globe size={12} />
                      <span>{hostOf(status.baseUrl)}</span>
                      {copied ? <Check size={11} /> : <Copy size={11} />}
                    </button>
                  </Tooltip>
                </div>
              </div>
            </div>

            <div className={styles.connBarActions}>
              <Button
                className={styles.btnSoft}
                icon={
                  <RefreshCw
                    size={15}
                    className={refreshing ? styles.spin : ""}
                  />
                }
                disabled={disconnecting}
                onClick={() => void refresh(false)}
              >
                {text.refresh}
              </Button>

              <Popconfirm
                title={text.disconnectConfirmTitle}
                description={text.disconnectConfirmDesc}
                okText={text.disconnectConfirmOk}
                cancelText={text.cancel}
                okButtonProps={{ danger: true }}
                onConfirm={() => void disconnect()}
              >
                <Button
                  danger
                  className={styles.btnGhostDanger}
                  icon={
                    disconnecting ? (
                      <Loader2 size={15} className={styles.spin} />
                    ) : (
                      <LogOut size={15} />
                    )
                  }
                  disabled={refreshing || disconnecting}
                >
                  {disconnecting ? text.disconnecting : text.disconnect}
                </Button>
              </Popconfirm>
            </div>
          </header>

          {status.usage ? (
            <UsagePanel usage={status.usage} locale={locale} text={text} />
          ) : (
            <section className={styles.emptyUsage}>
              <AlertCircle size={28} />
              <span>{text.unavailable}</span>
              <Button
                type="primary"
                className={styles.btnPrimary}
                icon={
                  <RefreshCw
                    size={14}
                    className={refreshing ? styles.spin : ""}
                  />
                }
                onClick={() => void refresh(false)}
              >
                {text.retry}
              </Button>
            </section>
          )}
        </div>
      ) : standalone ? (
        <MotionConfig reducedMotion="user">
          <div key="standalone-login" className={styles.standaloneStage}>
            <div className={styles.showcaseOrbs} aria-hidden="true">
              <span className={`${styles.orb} ${styles.orbPrimary}`} />
              <span className={`${styles.orb} ${styles.orbSecondary}`} />
              <span className={`${styles.orb} ${styles.orbAccent}`} />
            </div>
            <div className={styles.showcaseGrid} aria-hidden="true" />
            <div className={styles.stageRings} aria-hidden="true">
              <span className={styles.stageRingOuter} />
              <span className={styles.stageRingInner} />
            </div>

            <div
              className={`${styles.stageMascotWrap} ${
                stageState === "connecting" ? styles.stageMascotActive : ""
              }`}
              aria-hidden="true"
            >
              <span className={styles.stageMascotAura} />
              <img
                src={DEFAULT_AVATAR}
                alt=""
                className={styles.stageMascotImg}
                draggable={false}
              />
            </div>

            <section className={`${styles.loginCenterCard} ${styles.fadeUp}`}>
              <div
                key={stageState === "error" ? `brand-err-${shakeKey}` : "brand"}
                className={`${styles.standaloneLogoWrap} ${
                  stageState === "connecting"
                    ? styles.standaloneLogoConnecting
                    : ""
                } ${stageState === "error" ? styles.loginBrandError : ""}`}
              >
                <img
                  src={logoUrl}
                  alt={text.title}
                  className={styles.standaloneLogo}
                  draggable={false}
                />
              </div>

              <header
                key={stageState === "error" ? `head-err-${shakeKey}` : "head"}
                className={`${styles.loginCenterHeader} ${
                  stageState === "error" ? styles.loginHeaderError : ""
                }`}
              >
                <div className={styles.loginCenterTitleRow}>
                  <h1 className={styles.loginCenterTitle}>{text.brandName}</h1>
                </div>
                {stageState === "error" && connectError ? (
                  <div className={styles.loginErrorBanner} role="alert">
                    <AlertCircle size={15} />
                    <span>{connectError}</span>
                  </div>
                ) : (
                  <div className={styles.loginLeadSlot}>
                    <AnimatePresence initial={false}>
                      <motion.p
                        key={loginTab}
                        className={styles.loginCenterLead}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{
                          duration: 0.16,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                      >
                        {loginTab === "enterprise"
                          ? text.loginSubtitle
                          : text.personalLead}
                      </motion.p>
                    </AnimatePresence>
                  </div>
                )}
              </header>

              <div
                className={styles.modeTabs}
                role="tablist"
                aria-label={text.title}
              >
                <span
                  aria-hidden="true"
                  className={`${styles.modeTabPill} ${
                    loginTab === "personal" ? styles.modeTabPillRight : ""
                  }`}
                />
                <button
                  type="button"
                  role="tab"
                  id="login-tab-enterprise"
                  aria-selected={loginTab === "enterprise"}
                  aria-controls="login-panel-enterprise"
                  disabled={connecting}
                  className={`${styles.modeTab} ${
                    loginTab === "enterprise" ? styles.modeTabActive : ""
                  }`}
                  onClick={() => switchLoginTab("enterprise")}
                >
                  <span className={styles.modeTabLabel}>
                    <Building2 size={15} aria-hidden="true" />
                    <span>{text.tabEnterprise}</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="login-tab-personal"
                  aria-selected={loginTab === "personal"}
                  aria-controls="login-panel-personal"
                  disabled={connecting}
                  className={`${styles.modeTab} ${
                    loginTab === "personal" ? styles.modeTabActive : ""
                  }`}
                  onClick={() => switchLoginTab("personal")}
                >
                  <span className={styles.modeTabLabel}>
                    <UserRound size={15} aria-hidden="true" />
                    <span>{text.tabPersonal}</span>
                  </span>
                </button>
              </div>

              <div
                className={styles.tabViewport}
                style={{
                  height:
                    status?.personalLicense?.expired &&
                    loginTab === "personal" &&
                    personalStep === "request"
                      ? 406
                      : 364,
                }}
              >
                <AnimatePresence initial={false}>
                  {loginTab === "enterprise" ? (
                    <motion.div
                      key="panel-enterprise"
                      role="tabpanel"
                      id="login-panel-enterprise"
                      aria-labelledby="login-tab-enterprise"
                      className={styles.tabPanel}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -10 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <Form
                        form={form}
                        layout="vertical"
                        validateTrigger="onSubmit"
                        className={`${styles.form} ${styles.tabForm} ${styles.formNoInlineError}`}
                        requiredMark={false}
                        initialValues={{
                          baseUrl: remembered.baseUrl || DEFAULT_HUB_URL,
                          username: remembered.username,
                          password: rememberPassword
                            ? savedProfiles.find(
                                (item) => item.baseUrl === remembered.baseUrl,
                              )?.password ?? ""
                            : "",
                        }}
                        onValuesChange={(changed: Partial<ConnectValues>) => {
                          clearChangedFieldErrors(form, changed);
                          if (typeof changed.baseUrl === "string") {
                            setWatchedUrl(changed.baseUrl);
                            const typed = changed.baseUrl
                              .trim()
                              .replace(/\/+$/, "")
                              .toLowerCase();
                            const matched = savedProfiles.find(
                              (item) => item.baseUrl.toLowerCase() === typed,
                            );
                            if (matched) {
                              if (rememberAccount && matched.username) {
                                form.setFieldValue(
                                  "username",
                                  matched.username,
                                );
                              }
                              if (rememberPassword && matched.password) {
                                form.setFieldValue(
                                  "password",
                                  matched.password,
                                );
                              }
                            }
                          }
                          if (connectError) setConnectError("");
                        }}
                        onFinish={(values: ConnectValues) =>
                          void connect(values)
                        }
                        onFinishFailed={handleFormFinishFailed}
                      >
                        <Form.Item
                          name="baseUrl"
                          help={false}
                          label={
                            <span className={styles.fieldLabel}>
                              <span>{text.server}</span>
                              <Tooltip title={text.serverExample}>
                                <span
                                  className={styles.tipTrigger}
                                  tabIndex={0}
                                >
                                  <HelpCircle size={12} />
                                </span>
                              </Tooltip>
                            </span>
                          }
                          rules={[
                            {
                              required: true,
                              whitespace: true,
                              message: text.serverRequired,
                            },
                          ]}
                        >
                          <AutoComplete
                            size="large"
                            disabled={connecting}
                            className={styles.hubUrlSelect}
                            popupClassName={styles.hubUrlPopup}
                            options={savedProfiles.map((item) => ({
                              value: item.baseUrl,
                              label: (
                                <span className={styles.hubOption}>
                                  <Globe size={13} />
                                  <span className={styles.hubOptionUrl}>
                                    {item.baseUrl}
                                  </span>
                                </span>
                              ),
                            }))}
                            filterOption={(input, option) =>
                              !input ||
                              String(option?.value ?? "")
                                .toLowerCase()
                                .includes(input.trim().toLowerCase())
                            }
                          >
                            <Input
                              size="large"
                              placeholder="https://hub.example.com"
                              autoComplete="off"
                              prefix={
                                <Globe size={16} className={styles.inputIcon} />
                              }
                              suffix={
                                <span
                                  className={`${styles.urlDot} ${
                                    urlValid
                                      ? styles.urlDotOk
                                      : styles.urlDotBad
                                  }`}
                                  aria-hidden="true"
                                />
                              }
                            />
                          </AutoComplete>
                        </Form.Item>

                        <Form.Item
                          name="username"
                          help={false}
                          label={
                            <span className={styles.fieldLabel}>
                              {text.username}
                            </span>
                          }
                          rules={[
                            {
                              required: true,
                              whitespace: true,
                              message: text.usernameRequired,
                            },
                          ]}
                        >
                          <Input
                            size="large"
                            disabled={connecting}
                            placeholder={text.usernamePlaceholder}
                            autoComplete="username"
                            prefix={
                              <User size={16} className={styles.inputIcon} />
                            }
                          />
                        </Form.Item>

                        <Form.Item
                          name="password"
                          help={false}
                          label={
                            <span className={styles.fieldLabel}>
                              <span>{text.password}</span>
                              <Tooltip title={text.passwordTip}>
                                <span
                                  className={styles.inlineShield}
                                  tabIndex={0}
                                >
                                  <ShieldCheck size={13} />
                                </span>
                              </Tooltip>
                            </span>
                          }
                          rules={[
                            {
                              required: true,
                              message: text.passwordRequired,
                            },
                          ]}
                        >
                          <Input.Password
                            ref={passwordInputRef}
                            size="large"
                            disabled={connecting}
                            placeholder={text.passwordPlaceholder}
                            autoComplete="current-password"
                            prefix={
                              <KeyRound
                                size={16}
                                className={styles.inputIcon}
                              />
                            }
                          />
                        </Form.Item>

                        <div className={styles.rememberRow}>
                          <Checkbox
                            checked={rememberAccount}
                            disabled={connecting}
                            onChange={(event) => {
                              setRememberAccount(event.target.checked);
                              if (!event.target.checked)
                                setRememberPassword(false);
                            }}
                          >
                            {text.rememberAccount}
                          </Checkbox>
                          <Checkbox
                            checked={rememberPassword}
                            disabled={connecting}
                            onChange={(event) => {
                              setRememberPassword(event.target.checked);
                              if (event.target.checked)
                                setRememberAccount(true);
                            }}
                          >
                            {text.rememberPassword}
                          </Checkbox>
                        </div>

                        <Button
                          type="primary"
                          size="large"
                          block
                          htmlType="submit"
                          disabled={false}
                          autoInsertSpace={false}
                          className={`${styles.btnPrimary} ${
                            styles.submitBtn
                          } ${styles.tabSubmitBtn} ${
                            connecting ? styles.btnPrimaryConnecting : ""
                          }`}
                          icon={
                            connecting ? (
                              <Loader2 size={16} className={styles.spin} />
                            ) : (
                              <LogIn size={16} />
                            )
                          }
                        >
                          {connecting ? text.connecting : text.connect}
                        </Button>
                      </Form>
                    </motion.div>
                  ) : (
                    <motion.div
                      key={`panel-personal-${personalStep}`}
                      role="tabpanel"
                      id="login-panel-personal"
                      aria-labelledby="login-tab-personal"
                      className={styles.tabPanel}
                      initial={{ opacity: 0, x: 10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 10 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    >
                      {personalStep === "licensed" &&
                      status?.personalLicense?.valid ? (
                        <div className={styles.tabForm}>
                          <motion.div
                            className={styles.licensedCard}
                            initial={{ opacity: 0, y: 8, scale: 0.975 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            transition={{
                              duration: 0.32,
                              ease: [0.22, 1, 0.36, 1],
                            }}
                          >
                            <div className={styles.licensedHero}>
                              <motion.div
                                className={styles.licensedEmblem}
                                initial={{ scale: 0.72, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                transition={{
                                  type: "spring",
                                  stiffness: 380,
                                  damping: 22,
                                  delay: 0.06,
                                }}
                              >
                                <span
                                  className={styles.licensedEmblemRipple}
                                  aria-hidden="true"
                                />
                                <ShieldCheck size={20} strokeWidth={2} />
                              </motion.div>
                              <div className={styles.licensedHeroCopy}>
                                <strong>{text.licensedBadge}</strong>
                                <span>{text.licensedActiveSub}</span>
                              </div>
                            </div>

                            <div className={styles.licensedMetaList}>
                              <div className={styles.licensedMetaRow}>
                                <span className={styles.licensedMetaLabel}>
                                  <User size={13} />
                                  <span>{text.applicantUsernameLabel}</span>
                                </span>
                                <strong className={styles.licensedMetaValue}>
                                  {status.personalLicense.username}
                                </strong>
                              </div>
                              <div className={styles.licensedMetaRow}>
                                <span className={styles.licensedMetaLabel}>
                                  <Building2 size={13} />
                                  <span>{text.applicantCompanyLabel}</span>
                                </span>
                                <span className={styles.licensedMetaValue}>
                                  {status.personalLicense.company}
                                </span>
                              </div>
                              <div className={styles.licensedMetaRow}>
                                <span className={styles.licensedMetaLabel}>
                                  <Phone size={13} />
                                  <span>{text.applicantPhoneLabel}</span>
                                </span>
                                <span
                                  className={`${styles.licensedMetaValue} ${styles.licensedMetaMono}`}
                                >
                                  {status.personalLicense.phone}
                                </span>
                              </div>
                              <div className={styles.licensedMetaRow}>
                                <span className={styles.licensedMetaLabel}>
                                  <Clock size={13} />
                                  <span>{text.licensedValidityLabel}</span>
                                </span>
                                <span className={styles.licensedMetaValidity}>
                                  {status.personalLicense.expiresAt
                                    ? new Intl.DateTimeFormat(locale, {
                                        year: "numeric",
                                        month: "2-digit",
                                        day: "2-digit",
                                      }).format(
                                        new Date(
                                          status.personalLicense.expiresAt *
                                            1000,
                                        ),
                                      )
                                    : text.licensedPermanent}
                                </span>
                              </div>
                            </div>
                          </motion.div>

                          <div className={styles.stepSwitchRow}>
                            <button
                              type="button"
                              className={styles.stepLinkBtn}
                              disabled={connecting}
                              onClick={() => switchPersonalStep("activate")}
                            >
                              {text.switchInviteCodeLink}
                            </button>
                          </div>

                          <Button
                            type="primary"
                            size="large"
                            block
                            disabled={false}
                            autoInsertSpace={false}
                            onClick={() => void connectPersonal()}
                            className={`${styles.btnPrimary} ${
                              styles.submitBtn
                            } ${styles.tabSubmitBtn} ${
                              connecting ? styles.btnPrimaryConnecting : ""
                            }`}
                            icon={
                              connecting ? (
                                <Loader2 size={16} className={styles.spin} />
                              ) : (
                                <LogIn size={16} />
                              )
                            }
                          >
                            {connecting
                              ? text.connecting
                              : text.personalEnterBtn}
                          </Button>
                        </div>
                      ) : personalStep === "activating" ? (
                        <div
                          className={`${styles.tabForm} ${styles.activatingStage}`}
                          role="status"
                          aria-live="polite"
                        >
                          <div className={styles.activatingOrbit}>
                            <span
                              className={styles.activatingAura}
                              aria-hidden="true"
                            />
                            <svg
                              className={styles.activatingRingSvg}
                              viewBox="0 0 84 84"
                              aria-hidden="true"
                            >
                              <circle
                                cx="42"
                                cy="42"
                                r="38"
                                className={styles.activatingTrack}
                              />
                              <circle
                                cx="42"
                                cy="42"
                                r="38"
                                className={styles.activatingArc}
                              />
                            </svg>
                            <div className={styles.activatingCore}>
                              <ShieldCheck size={24} strokeWidth={1.9} />
                            </div>
                          </div>

                          <strong className={styles.activatingTitle}>
                            {text.activatingTitle}
                          </strong>

                          <div className={styles.activatingSubSlot}>
                            <AnimatePresence initial={false}>
                              <motion.span
                                key={`phase-${activatingPhase}`}
                                className={styles.activatingSubText}
                                initial={{ opacity: 0, y: 5 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -5 }}
                                transition={{
                                  duration: 0.22,
                                  ease: [0.22, 1, 0.36, 1],
                                }}
                              >
                                {activatingPhase === 1
                                  ? text.activatingPhase1
                                  : text.activatingPhase2}
                              </motion.span>
                            </AnimatePresence>
                          </div>

                          <div
                            className={styles.activatingProgressTrack}
                            aria-hidden="true"
                          >
                            <motion.div
                              className={styles.activatingProgressBar}
                              initial={{ scaleX: 0.08 }}
                              animate={{ scaleX: 0.94 }}
                              transition={{
                                duration: 1.25,
                                ease: [0.22, 1, 0.36, 1],
                              }}
                            />
                          </div>
                        </div>
                      ) : personalStep === "request-ready" &&
                        requestArtifact ? (
                        <div className={styles.tabForm}>
                          <div className={styles.requestStatusBanner}>
                            <CheckCircle2
                              size={16}
                              className={styles.requestStatusIcon}
                            />
                            <div className={styles.requestStatusCopy}>
                              <strong>{text.requestReadyBadge}</strong>
                              <span>{text.requestReadyTip}</span>
                            </div>
                          </div>

                          <div className={styles.requestFieldGroup}>
                            <span className={styles.fieldLabel}>
                              {text.requestCodeFieldLabel}
                            </span>
                            <div className={styles.requestTokenBox}>
                              <span
                                className={styles.requestTokenValue}
                                title={requestArtifact.requestCode}
                              >
                                {requestArtifact.requestCode}
                              </span>
                              <button
                                type="button"
                                className={`${styles.requestInlineCopyBtn} ${
                                  copiedRequest
                                    ? styles.requestInlineCopyBtnDone
                                    : ""
                                }`}
                                onClick={copyPersonalRequest}
                              >
                                {copiedRequest ? (
                                  <Check size={13} />
                                ) : (
                                  <Copy size={13} />
                                )}
                                <span>
                                  {copiedRequest
                                    ? text.copiedRequestBtn
                                    : text.copyRequestBtn}
                                </span>
                              </button>
                            </div>
                          </div>

                          <Button
                            size="large"
                            block
                            className={styles.requestDownloadBtn}
                            loading={downloadingRequest}
                            icon={<Download size={15} />}
                            onClick={() => void downloadPersonalRequest()}
                          >
                            {text.downloadRequestBtn}
                          </Button>

                          <div className={styles.stepSwitchRow}>
                            <button
                              type="button"
                              className={styles.stepLinkBtn}
                              disabled={connecting}
                              onClick={() => switchPersonalStep("request")}
                            >
                              {text.backToRequestLink}
                            </button>
                          </div>

                          <Button
                            type="primary"
                            size="large"
                            block
                            autoInsertSpace={false}
                            onClick={() => switchPersonalStep("activate")}
                            className={`${styles.btnPrimary} ${styles.submitBtn} ${styles.tabSubmitBtn}`}
                            icon={<ArrowRight size={16} />}
                          >
                            {text.goActivateBtn}
                          </Button>
                        </div>
                      ) : personalStep === "activate" ? (
                        <Form
                          form={personalForm}
                          layout="vertical"
                          validateTrigger="onSubmit"
                          className={`${styles.form} ${styles.tabForm} ${styles.formNoInlineError}`}
                          requiredMark={false}
                          onDragEnter={handleLicenseDragEnter}
                          onDragOver={handleLicenseDragOver}
                          onDragLeave={handleLicenseDragLeave}
                          onDrop={handleLicenseDrop}
                          onValuesChange={(changed: Partial<PersonalValues>) => {
                            clearChangedFieldErrors(personalForm, changed);
                            if (connectError) setConnectError("");
                          }}
                          onFinish={(values: PersonalValues) =>
                            void activatePersonal(values.inviteCode)
                          }
                          onFinishFailed={handleFormFinishFailed}
                        >
                          <input
                            ref={licenseFileInputRef}
                            type="file"
                            hidden
                            style={{ display: "none" }}
                            accept=".lic,.ndlic,.txt,.json,text/plain,application/json"
                            tabIndex={-1}
                            onChange={handleLicenseInputChange}
                          />

                          <button
                            type="button"
                            disabled={connecting}
                            className={`${styles.licenseDropZone} ${
                              licenseDragOver
                                ? styles.licenseDropZoneActive
                                : ""
                            }`}
                            onClick={() =>
                              licenseFileInputRef.current?.click()
                            }
                          >
                            <FileUp
                              size={32}
                              strokeWidth={1.5}
                              className={styles.licenseDropIcon}
                            />
                            <strong className={styles.licenseDropTitle}>
                              {text.licenseDropTitle}
                            </strong>
                            <span className={styles.licenseDropHint}>
                              {text.licenseDropHint}
                            </span>
                          </button>

                          <div className={styles.activateDivider} aria-hidden="true">
                            <span>{text.licenseOrDivider}</span>
                          </div>

                          <Form.Item
                            name="inviteCode"
                            help={false}
                            rules={[
                              {
                                required: true,
                                whitespace: true,
                                message: text.inviteCodeRequired,
                              },
                            ]}
                          >
                            <Input
                              size="large"
                              allowClear
                              disabled={connecting}
                              placeholder={text.inviteCodePlaceholder}
                              autoComplete="off"
                              maxLength={2048}
                              className={styles.inviteCodeInput}
                              prefix={
                                <KeyRound
                                  size={16}
                                  className={styles.inputIcon}
                                />
                              }
                            />
                          </Form.Item>

                          <div className={styles.stepSwitchRow}>
                            <button
                              type="button"
                              className={styles.stepLinkBtn}
                              disabled={connecting}
                              onClick={() => switchPersonalStep("request")}
                            >
                              {text.needRequestCodeLink}
                            </button>
                          </div>

                          <Button
                            type="primary"
                            size="large"
                            block
                            htmlType="submit"
                            disabled={false}
                            autoInsertSpace={false}
                            className={`${styles.btnPrimary} ${
                              styles.submitBtn
                            } ${styles.tabSubmitBtn} ${
                              connecting ? styles.btnPrimaryConnecting : ""
                            }`}
                            icon={
                              connecting ? (
                                <Loader2 size={16} className={styles.spin} />
                              ) : (
                                <ShieldCheck size={16} />
                              )
                            }
                          >
                            {connecting ? text.connecting : text.personalSubmit}
                          </Button>
                        </Form>
                      ) : (
                        <Form
                          form={requestForm}
                          layout="vertical"
                          validateTrigger="onSubmit"
                          className={`${styles.form} ${styles.tabForm} ${styles.formNoInlineError}`}
                          requiredMark={false}
                          initialValues={lastRequestPayload ?? undefined}
                          onValuesChange={(
                            changed: Partial<PersonalRequestPayload>,
                          ) => {
                            clearChangedFieldErrors(requestForm, changed);
                            if (connectError) setConnectError("");
                          }}
                          onFinish={(values: PersonalRequestPayload) =>
                            void generatePersonalRequest(values)
                          }
                          onFinishFailed={handleFormFinishFailed}
                        >
                          {status?.personalLicense?.expired &&
                            !connectError && (
                              <div
                                className={styles.expiredInlineNotice}
                                role="status"
                              >
                                <AlertCircle size={14} />
                                <span>{text.licensedExpiredBanner}</span>
                              </div>
                            )}

                          <Form.Item
                            name="company"
                            help={false}
                            label={
                              <span className={styles.fieldLabel}>
                                {text.applicantCompanyLabel}
                              </span>
                            }
                            rules={[
                              {
                                required: true,
                                whitespace: true,
                                message: text.applicantCompanyRequired,
                              },
                            ]}
                          >
                            <Input
                              size="large"
                              disabled={connecting}
                              placeholder={text.applicantCompanyPlaceholder}
                              maxLength={120}
                              prefix={
                                <Building2
                                  size={16}
                                  className={styles.inputIcon}
                                />
                              }
                            />
                          </Form.Item>

                          <Form.Item
                            name="username"
                            help={false}
                            label={
                              <span className={styles.fieldLabel}>
                                {text.applicantUsernameLabel}
                              </span>
                            }
                            rules={[
                              {
                                required: true,
                                whitespace: true,
                                message: text.applicantUsernameRequired,
                              },
                            ]}
                          >
                            <Input
                              size="large"
                              disabled={connecting}
                              placeholder={text.applicantUsernamePlaceholder}
                              maxLength={80}
                              prefix={
                                <User size={16} className={styles.inputIcon} />
                              }
                            />
                          </Form.Item>

                          <Form.Item
                            name="phone"
                            help={false}
                            label={
                              <span className={styles.fieldLabel}>
                                {text.applicantPhoneLabel}
                              </span>
                            }
                            rules={[
                              {
                                required: true,
                                whitespace: true,
                                pattern: /^[0-9+\-\s()]{5,32}$/,
                                message: text.applicantPhoneRequired,
                              },
                            ]}
                          >
                            <Input
                              size="large"
                              disabled={connecting}
                              placeholder={text.applicantPhonePlaceholder}
                              maxLength={32}
                              prefix={
                                <Phone size={16} className={styles.inputIcon} />
                              }
                            />
                          </Form.Item>

                          <div className={styles.stepSwitchRow}>
                            <button
                              type="button"
                              className={styles.stepLinkBtn}
                              disabled={connecting}
                              onClick={() => switchPersonalStep("activate")}
                            >
                              {text.alreadyHaveCodeLink}
                            </button>
                          </div>

                          <Button
                            type="primary"
                            size="large"
                            block
                            htmlType="submit"
                            disabled={false}
                            autoInsertSpace={false}
                            className={`${styles.btnPrimary} ${
                              styles.submitBtn
                            } ${styles.tabSubmitBtn} ${
                              connecting ? styles.btnPrimaryConnecting : ""
                            }`}
                            icon={
                              connecting ? (
                                <Loader2 size={16} className={styles.spin} />
                              ) : (
                                <KeyRound size={15} />
                              )
                            }
                          >
                            {connecting
                              ? text.generatingRequestBtn
                              : text.generateRequestBtn}
                          </Button>
                        </Form>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </section>
          </div>
        </MotionConfig>
      ) : (
        <div
          key="disconnected"
          className={`${styles.centerStage} ${styles.fadeUp}`}
        >
          <section className={styles.connectCard}>
            <div
              key={stageState === "error" ? `brand-err-${shakeKey}` : "brand"}
              className={`${styles.loginBrand} ${
                stageState === "connecting" ? styles.loginBrandConnecting : ""
              } ${stageState === "error" ? styles.loginBrandError : ""}`}
            >
              <div className={styles.loginLogoWrap}>
                <img
                  src={logoUrl}
                  alt={text.title}
                  className={styles.loginLogo}
                  draggable={false}
                />
              </div>
            </div>

            <div className={styles.connectHead}>
              <h1 className={styles.loginTitle}>{text.title}</h1>
              {stageState === "error" && connectError ? (
                <div className={styles.badgeStrip}>
                  <Tooltip title={connectError}>
                    <span
                      key={`err-${shakeKey}`}
                      className={`${styles.pill} ${styles.pillError} ${styles.pillSwap} ${styles.pillErrorFull}`}
                      role="alert"
                    >
                      <AlertCircle size={13} />
                      <span className={styles.pillText}>{connectError}</span>
                    </span>
                  </Tooltip>
                </div>
              ) : (
                <p className={styles.loginSubtitle}>{text.loginSubtitle}</p>
              )}
            </div>

            <Form
              form={form}
              layout="vertical"
              validateTrigger="onSubmit"
              className={`${styles.form} ${styles.formNoInlineError}`}
              requiredMark={false}
              initialValues={{
                baseUrl: remembered.baseUrl || DEFAULT_HUB_URL,
                username: remembered.username,
                password: rememberPassword
                  ? savedProfiles.find(
                      (item) => item.baseUrl === remembered.baseUrl,
                    )?.password ?? ""
                  : "",
              }}
              onValuesChange={(changed: Partial<ConnectValues>) => {
                clearChangedFieldErrors(form, changed);
                if (typeof changed.baseUrl === "string") {
                  setWatchedUrl(changed.baseUrl);
                  const typed = changed.baseUrl
                    .trim()
                    .replace(/\/+$/, "")
                    .toLowerCase();
                  const matched = savedProfiles.find(
                    (item) => item.baseUrl.toLowerCase() === typed,
                  );
                  if (matched) {
                    if (rememberAccount && matched.username) {
                      form.setFieldValue("username", matched.username);
                    }
                    if (rememberPassword && matched.password) {
                      form.setFieldValue("password", matched.password);
                    }
                  }
                }
                if (connectError) setConnectError("");
              }}
              onFinish={(values: ConnectValues) => void connect(values)}
              onFinishFailed={handleFormFinishFailed}
            >
              <Form.Item
                name="baseUrl"
                help={false}
                label={
                  <span className={styles.fieldLabel}>
                    <span>{text.server}</span>
                    <Tooltip title={text.serverExample}>
                      <span className={styles.tipTrigger} tabIndex={0}>
                        <HelpCircle size={12} />
                      </span>
                    </Tooltip>
                  </span>
                }
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    message: text.serverRequired,
                  },
                ]}
              >
                <AutoComplete
                  size="large"
                  disabled={connecting}
                  className={styles.hubUrlSelect}
                  popupClassName={styles.hubUrlPopup}
                  options={savedProfiles.map((item) => ({
                    value: item.baseUrl,
                    label: (
                      <span className={styles.hubOption}>
                        <Globe size={13} />
                        <span className={styles.hubOptionUrl}>
                          {item.baseUrl}
                        </span>
                      </span>
                    ),
                  }))}
                  filterOption={(input, option) =>
                    !input ||
                    String(option?.value ?? "")
                      .toLowerCase()
                      .includes(input.trim().toLowerCase())
                  }
                >
                  <Input
                    size="large"
                    placeholder="https://hub.example.com"
                    autoComplete="off"
                    prefix={<Globe size={16} className={styles.inputIcon} />}
                    suffix={
                      <span
                        className={`${styles.urlDot} ${
                          urlValid ? styles.urlDotOk : styles.urlDotBad
                        }`}
                        aria-hidden="true"
                      />
                    }
                  />
                </AutoComplete>
              </Form.Item>

              <Form.Item
                name="username"
                help={false}
                label={
                  <span className={styles.fieldLabel}>{text.username}</span>
                }
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    message: text.usernameRequired,
                  },
                ]}
              >
                <Input
                  size="large"
                  disabled={connecting}
                  placeholder={text.usernamePlaceholder}
                  autoComplete="username"
                  prefix={<User size={16} className={styles.inputIcon} />}
                />
              </Form.Item>

              <Form.Item
                name="password"
                help={false}
                label={
                  <span className={styles.fieldLabel}>
                    <span>{text.password}</span>
                    <Tooltip title={text.passwordTip}>
                      <span className={styles.inlineShield} tabIndex={0}>
                        <ShieldCheck size={13} />
                      </span>
                    </Tooltip>
                  </span>
                }
                rules={[{ required: true, message: text.passwordRequired }]}
              >
                <Input.Password
                  ref={passwordInputRef}
                  size="large"
                  disabled={connecting}
                  placeholder={text.passwordPlaceholder}
                  autoComplete="current-password"
                  prefix={<KeyRound size={16} className={styles.inputIcon} />}
                />
              </Form.Item>

              <div className={styles.rememberRow}>
                <Checkbox
                  checked={rememberAccount}
                  disabled={connecting}
                  onChange={(event) => {
                    setRememberAccount(event.target.checked);
                    if (!event.target.checked) setRememberPassword(false);
                  }}
                >
                  {text.rememberAccount}
                </Checkbox>
                <Checkbox
                  checked={rememberPassword}
                  disabled={connecting}
                  onChange={(event) => {
                    setRememberPassword(event.target.checked);
                    if (event.target.checked) setRememberAccount(true);
                  }}
                >
                  {text.rememberPassword}
                </Checkbox>
              </div>

              <Button
                type="primary"
                size="large"
                block
                htmlType="submit"
                disabled={false}
                autoInsertSpace={false}
                className={`${styles.btnPrimary} ${styles.submitBtn} ${
                  connecting ? styles.btnPrimaryConnecting : ""
                }`}
                icon={
                  connecting ? (
                    <Loader2 size={16} className={styles.spin} />
                  ) : (
                    <LogIn size={16} />
                  )
                }
              >
                {connecting ? text.connecting : text.connect}
              </Button>
            </Form>
          </section>
        </div>
      )}
    </main>
  );
}
