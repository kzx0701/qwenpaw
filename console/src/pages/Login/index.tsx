import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Button,
  Checkbox,
  ConfigProvider,
  Form,
  Input,
  Modal,
  theme,
} from "antd";
import { useAppMessage } from "../../hooks/useAppMessage";
import { Languages, LockKeyhole, UserRound } from "lucide-react";
import { authApi } from "../../api/modules/auth";
import { setAuthToken } from "../../api/config";
import { useTheme } from "../../contexts/ThemeContext";
import { getPostLoginHref } from "../../utils/navigationMode";
import styles from "./index.module.less";

const hubTheme = {
  algorithm: theme.defaultAlgorithm,
  inherit: false,
  token: {
    colorPrimary: "#2f6cff",
    colorLink: "#245ad9",
    colorTextLightSolid: "#fff",
    borderRadius: 10,
  },
};

export default function LoginPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isDark } = useTheme();
  const [loading, setLoading] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [hasUsers, setHasUsers] = useState(true);
  const [registrationEnabled, setRegistrationEnabled] = useState(false);
  const [invitationEnabled, setInvitationEnabled] = useState(false);
  const [isHub, setIsHub] = useState<boolean | null>(null);
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [termsRead, setTermsRead] = useState(false);
  const termsContent = useRef<HTMLDivElement>(null);
  const [pendingCredentials, setPendingCredentials] = useState<{
    username: string;
    password: string;
    invite_code?: string;
  } | null>(null);
  const { message } = useAppMessage();
  const rawRedirect = searchParams.get("redirect") || "/chat";
  const redirect =
    rawRedirect.startsWith("/") && !rawRedirect.startsWith("//")
      ? rawRedirect
      : "/chat";

  const finishNavigation = useCallback(
    (target: string) => {
      const osHref = getPostLoginHref(window.location.pathname, target);
      if (osHref) {
        window.location.replace(osHref);
        return;
      }
      navigate(target, { replace: true });
    },
    [navigate],
  );

  useEffect(() => {
    authApi
      .getStatus()
      .then((res) => {
        if (!res.enabled) {
          finishNavigation(redirect);
          return;
        }
        setHasUsers(res.has_users);
        setRegistrationEnabled(Boolean(res.registration_enabled));
        setIsHub(res.mode === "hub");
        setInvitationEnabled(res.registration_mode === "invite");
        if (!res.has_users) {
          setIsRegister(true);
        }
      })
      .catch(() => setIsHub(false));
  }, [finishNavigation, redirect]);

  const submitCredentials = async (values: {
    username: string;
    password: string;
    invite_code?: string;
  }) => {
    setLoading(true);
    try {
      if (isRegister) {
        const res = await authApi.register(
          values.username,
          values.password,
          values.invite_code,
        );
        if (res.token) {
          setAuthToken(res.token);
          message.success(t("login.registerSuccess"));
          finishNavigation(redirect);
        }
      } else {
        const res = await authApi.login(values.username, values.password);
        if (res.token) {
          setAuthToken(res.token);
          finishNavigation(redirect);
        } else {
          message.info(t("login.authNotEnabled"));
          finishNavigation(redirect);
        }
      }
    } catch (err) {
      let errorMsg = t("login.failed");

      // Check if it's an Error object and use the backend message directly
      if (err instanceof Error) {
        // Use the backend message directly without complex parsing
        errorMsg = err.message;
      } else if (isRegister) {
        errorMsg = t("login.registerFailed");
      }

      message.error(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  const onFinish = async (values: {
    username: string;
    password: string;
    invite_code?: string;
  }) => {
    if (isHub && !disclaimerAccepted) {
      setPendingCredentials(values);
      openTerms();
      return;
    }
    await submitCredentials(values);
  };

  const openTerms = () => {
    setTermsRead(false);
    setTermsOpen(true);
  };

  const acceptTerms = () => {
    if (!termsRead) {
      return;
    }
    setDisclaimerAccepted(true);
    setTermsOpen(false);
    if (pendingCredentials) {
      const credentials = pendingCredentials;
      setPendingCredentials(null);
      void submitCredentials(credentials);
    }
  };

  const cancelTerms = () => {
    setTermsOpen(false);
    setPendingCredentials(null);
  };

  const isChinese = (i18n.resolvedLanguage || i18n.language || "en").startsWith(
    "zh",
  );

  const switchHubLanguage = () => {
    const language = isChinese ? "en" : "zh";
    void i18n.changeLanguage(language);
    localStorage.setItem("language", language);
  };

  if (isHub === null) {
    return null;
  }

  const view = (
    <div
      className={
        isHub
          ? styles.hubPage
          : `${styles.standardPage} ${isDark ? styles.darkPage : ""}`
      }
    >
      {isHub && (
        <button
          className={styles.languageSwitch}
          type="button"
          onClick={switchHubLanguage}
        >
          <Languages size={16} aria-hidden="true" />
          <span className={styles.visuallyHidden}>
            {t("login.switchLanguage")}：
          </span>
          {isChinese ? "English" : "简体中文"}
        </button>
      )}
      <div className={isHub ? styles.hubCard : styles.standardCard}>
        {isHub ? (
          <header className={styles.hubHeader}>
            <img src="/newdee-hub-logo.png" alt="" width={74} height={79} />
            <h1>{t("login.hubBrand")}</h1>
            <p>
              {isRegister ? t("login.registerTitle") : t("login.hubSignIn")}
            </p>
            {!hasUsers && <p>{t("login.firstUserHint")}</p>}
          </header>
        ) : (
          <div className={styles.standardHeader}>
            <img
              src={`${import.meta.env.BASE_URL}newdee-hub-logo.png`}
              alt="新小蝶"
            />
            <h2 className={styles.loginTitle}>
              {isRegister ? t("login.registerTitle") : t("login.title")}
            </h2>
            {!hasUsers && (
              <p className={styles.loginHint}>{t("login.firstUserHint")}</p>
            )}
          </div>
        )}

        <Form
          layout="vertical"
          onFinish={onFinish}
          autoComplete={isHub ? undefined : "off"}
          requiredMark={isHub ? false : undefined}
          size="large"
        >
          <Form.Item
            name="username"
            label={isHub ? t("login.usernamePlaceholder") : undefined}
            className={isHub ? styles.hubField : undefined}
            rules={[{ required: true, message: t("login.usernameRequired") }]}
          >
            <Input
              className={isHub ? styles.hubInput : undefined}
              prefix={
                <UserRound
                  className={styles.fieldIcon}
                  size={17}
                  aria-hidden="true"
                />
              }
              placeholder={t("login.usernamePlaceholder")}
              autoComplete={isHub ? "username" : undefined}
              autoFocus={!isHub}
            />
          </Form.Item>

          <Form.Item
            name="password"
            label={isHub ? t("login.passwordPlaceholder") : undefined}
            className={isHub ? styles.hubField : undefined}
            rules={[{ required: true, message: t("login.passwordRequired") }]}
          >
            <Input.Password
              className={isHub ? styles.hubInput : undefined}
              prefix={
                <LockKeyhole
                  className={styles.fieldIcon}
                  size={17}
                  aria-hidden="true"
                />
              }
              placeholder={t("login.passwordPlaceholder")}
              autoComplete={
                isHub
                  ? isRegister
                    ? "new-password"
                    : "current-password"
                  : undefined
              }
            />
          </Form.Item>

          {isRegister && hasUsers && invitationEnabled && (
            <Form.Item name="invite_code" rules={[{ required: true }]}>
              <Input
                autoComplete="off"
                maxLength={128}
                placeholder={t("login.invitationCode")}
              />
            </Form.Item>
          )}
          {isHub && (
            <div className={styles.consent}>
              <Checkbox
                checked={disclaimerAccepted}
                aria-label={t("login.hubDisclaimerAccept")}
                onChange={(event) => {
                  if (event.target.checked) {
                    openTerms();
                    return;
                  }
                  setDisclaimerAccepted(false);
                }}
              >
                {t("login.hubDisclaimerAcceptPrefix")}
              </Checkbox>
              <button type="button" onClick={openTerms}>
                {t("login.hubTerms")}
              </button>
            </div>
          )}

          <Form.Item style={{ marginBottom: 0, marginTop: 8 }}>
            <Button
              type="primary"
              htmlType="submit"
              loading={loading}
              block
              className={isHub ? styles.hubSubmit : styles.standardSubmit}
            >
              {t(isRegister ? "login.register" : "login.submit")}
            </Button>
          </Form.Item>
        </Form>
        {hasUsers && registrationEnabled && (
          <Button
            type="link"
            block
            onClick={() => setIsRegister((current) => !current)}
            style={{ marginTop: 14 }}
          >
            {isRegister ? t("login.returnToSignIn") : t("login.createAccount")}
          </Button>
        )}
      </div>
      {isHub && (
        <Modal
          open={termsOpen}
          title={t("login.hubTermsTitle")}
          onCancel={cancelTerms}
          footer={
            <Button type="primary" disabled={!termsRead} onClick={acceptTerms}>
              {t("login.hubTermsAgree")}
            </Button>
          }
          centered
          afterOpenChange={(open) => {
            if (open) {
              const content = termsContent.current;
              content?.focus();
              if (
                content?.clientHeight &&
                content.scrollHeight <= content.clientHeight
              ) {
                setTermsRead(true);
              }
            }
          }}
          width={620}
          destroyOnHidden
        >
          <div
            ref={termsContent}
            className={styles.termsScroll}
            tabIndex={0}
            onScroll={(event) => {
              const target = event.currentTarget;
              const remaining =
                target.scrollHeight - target.scrollTop - target.clientHeight;
              if (remaining <= 4) {
                setTermsRead(true);
              }
            }}
          >
            <p>{t("login.hubTermsLead")}</p>
            {[1, 2, 3, 4, 5, 6].map((section) => (
              <section key={section}>
                <h3>{t(`login.hubTermsSection${section}Title`)}</h3>
                <p>{t(`login.hubTermsSection${section}Body`)}</p>
              </section>
            ))}
            <p className={styles.termsEnd}>{t("login.hubTermsEnd")}</p>
          </div>
          {!termsRead && (
            <p className={styles.scrollHint}>{t("login.hubTermsScrollHint")}</p>
          )}
        </Modal>
      )}
    </div>
  );

  return isHub ? (
    <ConfigProvider prefixCls="newdee-login" theme={hubTheme}>
      {view}
    </ConfigProvider>
  ) : (
    view
  );
}
