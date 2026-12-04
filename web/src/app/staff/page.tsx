"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Button, Card } from "@/components";
import {
  getSession,
  login,
  MIN_PASSCODE_LENGTH,
  type ApiClientError,
  type SessionResponse,
  type StaffRole,
} from "@/lib/api";
import styles from "./staff.module.css";

interface RoleOption {
  readonly value: StaffRole;
  readonly label: string;
  readonly hint: string;
}

const ROLE_OPTIONS: readonly RoleOption[] = [
  { value: "counter", label: "櫃檯", hint: "收款與菜單" },
  { value: "kitchen_a", label: "廚房 A", hint: "A 區出餐" },
  { value: "kitchen_b", label: "廚房 B", hint: "B 區出餐" },
  { value: "admin", label: "管理頁", hint: "成本與報表" },
];

const ROLE_LABELS: Readonly<Record<StaffRole, string>> = {
  counter: "櫃檯",
  kitchen_a: "廚房 A",
  kitchen_b: "廚房 B",
  admin: "管理頁",
};

function routeForRole(role: StaffRole): string {
  if (role === "counter") {
    return "/counter";
  }
  if (role === "admin") {
    return "/admin";
  }
  return "/kitchen";
}

function extractRetryAfterSeconds(error: ApiClientError): number | null {
  if (typeof error.retryAfterSeconds === "number" && Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds > 0) {
    return Math.ceil(error.retryAfterSeconds);
  }
  const details = error.details;
  if (!details) {
    return null;
  }
  const raw = details["retryAfterSec"] ?? details["retryAfterSeconds"];
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.ceil(raw);
  }
  return null;
}

export default function StaffLoginPage() {
  const router = useRouter();
  const passcodeInputId = useId();
  const roleLabelId = useId();

  const [selectedRole, setSelectedRole] = useState<StaffRole>("counter");
  const [roleChosenByUser, setRoleChosenByUser] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);
  const [sessionInfo, setSessionInfo] = useState<SessionResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getSession(controller.signal).then((result) => {
      if (result.ok) {
        setSessionInfo(result.data);
      }
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (lockoutSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  const isAdmin = selectedRole === "admin";
  const secretLabel = isAdmin ? "管理密碼" : "通行碼";

  const handleRoleSelect = (role: StaffRole): void => {
    setSelectedRole(role);
    setRoleChosenByUser(true);
    setErrorMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting || lockoutSeconds > 0) {
      return;
    }

    if (passcode.length < MIN_PASSCODE_LENGTH) {
      setErrorMessage(`${secretLabel}至少 ${MIN_PASSCODE_LENGTH} 位數`);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    const result = await login({
      role: selectedRole,
      passcode,
    });

    setSubmitting(false);

    if (result.ok) {
      router.replace(routeForRole(result.data.role));
      return;
    }

    const { error } = result;
    const errorCode = error.code as string;

    if (errorCode === "LOCKED_OUT" || errorCode === "RATE_LIMITED" || error.status === 429) {
      const waitSec = extractRetryAfterSeconds(error);
      if (waitSec !== null) {
        setLockoutSeconds(waitSec);
        setErrorMessage(`嘗試次數過多，請於 ${waitSec} 秒後再試`);
      } else {
        setErrorMessage("嘗試次數過多，請稍後再試");
      }
      return;
    }

    if (
      errorCode === "SETUP_REQUIRED" ||
      errorCode === "INVALID_CREDENTIALS" ||
      errorCode === "INVALID_PASSCODE" ||
      error.status === 401
    ) {
      setErrorMessage(`${secretLabel}不正確，請重新確認`);
      return;
    }

    setErrorMessage(error.message);
  };

  const activeSessionRole =
    sessionInfo && sessionInfo.role !== null && !sessionInfo.needsSetup ? sessionInfo.role : null;

  useEffect(() => {
    if (activeSessionRole !== null && !roleChosenByUser) {
      setSelectedRole(activeSessionRole);
    }
  }, [activeSessionRole, roleChosenByUser]);

  return (
    <div className="surface-tool">
      <main className={styles.main}>
        <div className={styles.wrapper}>
          <header className={styles.header}>
            <h1 className="text-headline-4">{"員工登入"}</h1>
            <p className={styles.subtitle}>{"請選擇工作身分並輸入通行碼"}</p>
          </header>

          <Card padding="lg" variant="elevated">
            <form className="stack-md" onSubmit={handleSubmit} noValidate>
              {activeSessionRole ? (
                <div className={styles.notice} role="status">
                  <span>{`目前已登入：${ROLE_LABELS[activeSessionRole]}`}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => router.push(routeForRole(activeSessionRole))}
                  >
                    {`前往${ROLE_LABELS[activeSessionRole]}`}
                  </Button>
                </div>
              ) : null}

              <div className="rondo-field">
                <span id={roleLabelId} className="rondo-field-label">
                  {"工作身分"}
                </span>
                <div className={styles.roleGrid} role="group" aria-labelledby={roleLabelId}>
                  {ROLE_OPTIONS.map((option) => {
                    const active = selectedRole === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`${styles.roleButton}${active ? ` ${styles.roleButtonActive}` : ""}`}
                        aria-pressed={active}
                        onClick={() => handleRoleSelect(option.value)}
                      >
                        <span className={styles.roleTitle}>{option.label}</span>
                        <span className={styles.roleHint}>{option.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rondo-field">
                <label htmlFor={passcodeInputId} className="rondo-field-label">
                  {secretLabel}
                </label>
                <input
                  id={passcodeInputId}
                  type="password"
                  className="rondo-input"
                  inputMode="numeric"
                  autoComplete="current-password"
                  minLength={MIN_PASSCODE_LENGTH}
                  value={passcode}
                  onChange={(event) => {
                    setPasscode(event.target.value);
                    if (errorMessage !== null) {
                      setErrorMessage(null);
                    }
                  }}
                  placeholder={`${secretLabel}至少 ${MIN_PASSCODE_LENGTH} 位數`}
                  required
                />
              </div>

              {errorMessage !== null ? (
                <div className={styles.errorBox} role="alert">
                  {lockoutSeconds > 0
                    ? `嘗試次數過多，請於 ${lockoutSeconds} 秒後再試`
                    : errorMessage}
                </div>
              ) : null}

              <Button
                type="submit"
                variant="primary"
                size="glove"
                fullWidth
                loading={submitting}
                disabled={lockoutSeconds > 0}
              >
                {lockoutSeconds > 0 ? `請稍候（${lockoutSeconds} 秒）` : "登入"}
              </Button>
            </form>
          </Card>

          <div className={styles.footerLinks}>
            <Link href="/" className={styles.homeLink}>
              {"返回客人首頁"}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
