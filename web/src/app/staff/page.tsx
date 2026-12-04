"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Icon } from "@/components";
import {
  getSession,
  login,
  MIN_PASSCODE_LENGTH,
  type ApiClientError,
  type SessionResponse,
  type StaffRole,
} from "@/lib/api";
import { kitchenName } from "@/lib/format";
import { StaffBar } from "./StaffBar";

interface RoleOption {
  readonly value: StaffRole;
  readonly label: string;
  readonly hint: string;
}

const ROLE_OPTIONS: readonly RoleOption[] = [
  { value: "counter", label: "櫃檯", hint: "收款與菜單" },
  { value: "kitchen_a", label: kitchenName("A"), hint: "出餐" },
  { value: "kitchen_b", label: kitchenName("B"), hint: "出餐" },
  { value: "admin", label: "管理頁", hint: "成本與報表" },
];

const ROLE_LABELS: Readonly<Record<StaffRole, string>> = {
  counter: "櫃檯",
  kitchen_a: kitchenName("A"),
  kitchen_b: kitchenName("B"),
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
    <div className="surface-customer c-page">
      <StaffBar role="員工登入" />

      <main className="s-main">
        {activeSessionRole ? (
          <div className="c-state" role="status">
            <div>{`目前已登入：${ROLE_LABELS[activeSessionRole]}`}</div>
            <button
              type="button"
              className="c-btn c-btn--soft"
              onClick={() => router.push(routeForRole(activeSessionRole))}
            >
              {`前往${ROLE_LABELS[activeSessionRole]}`}
            </button>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate>
          <h2 className="c-head s-first" id={roleLabelId}>
            {"工作身分"}
          </h2>
          <div className="c-list" role="group" aria-labelledby={roleLabelId}>
            {ROLE_OPTIONS.map((option) => {
              const active = selectedRole === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className="c-row c-row--line"
                  aria-pressed={active}
                  onClick={() => handleRoleSelect(option.value)}
                >
                  <span className="c-row__txt">
                    <span className="c-row__name">{option.label}</span>
                    <span className="c-row__meta">{option.hint}</span>
                  </span>
                  {active ? (
                    <span className="c-slot s-check">
                      <Icon name="check" />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <h2 className="c-head">
            <label htmlFor={passcodeInputId}>{secretLabel}</label>
          </h2>
          <div className="c-list">
            <div className="s-form">
              <input
                id={passcodeInputId}
                type="password"
                className="s-field__input"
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
              {errorMessage !== null ? (
                <div className="s-field__error" role="alert">
                  {lockoutSeconds > 0
                    ? `嘗試次數過多，請於 ${lockoutSeconds} 秒後再試`
                    : errorMessage}
                </div>
              ) : null}
            </div>
          </div>

          <div className="s-submit">
            <button
              type="submit"
              className="c-btn c-btn--ink"
              disabled={submitting || lockoutSeconds > 0}
            >
              {lockoutSeconds > 0 ? `請稍候（${lockoutSeconds} 秒）` : submitting ? "登入中…" : "登入"}
            </button>
          </div>
        </form>

        <p className="s-note-line s-centered">
          <Link href="/" className="c-navbtn">
            {"返回客人首頁"}
          </Link>
        </p>
      </main>
    </div>
  );
}
