"use client";

import { useState, type FormEvent } from "react";
import { Button, Card, useToast } from "@/components";
import { completeFirstSetup, MIN_PASSCODE_LENGTH } from "@/lib/api";
import { kitchenName } from "@/lib/format";

export interface CounterSetupProps {
  readonly onSetupComplete: () => Promise<void> | void;
}

/**
 * Mandatory first-login setup screen (Rule 15).
 * Counter cannot access orders or menu until new Counter, Kitchen, and Admin
 * secrets are all configured and accepted by POST /api/setup.
 */
export function CounterSetup({ onSetupComplete }: CounterSetupProps) {
  const { showToast } = useToast();

  const [counterPasscode, setCounterPasscode] = useState("");
  const [counterPasscodeConfirm, setCounterPasscodeConfirm] = useState("");
  const [kitchenPasscode, setKitchenPasscode] = useState("");
  const [kitchenPasscodeConfirm, setKitchenPasscodeConfirm] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const validate = (): string | null => {
    if (counterPasscode.length < MIN_PASSCODE_LENGTH) {
      return `新的櫃檯通行碼至少 ${MIN_PASSCODE_LENGTH} 位數`;
    }
    if (counterPasscode !== counterPasscodeConfirm) {
      return "兩次輸入的櫃檯通行碼不一致";
    }
    if (kitchenPasscode.length < MIN_PASSCODE_LENGTH) {
      return `廚房共用通行碼至少 ${MIN_PASSCODE_LENGTH} 位數`;
    }
    if (kitchenPasscode !== kitchenPasscodeConfirm) {
      return "兩次輸入的廚房通行碼不一致";
    }
    if (adminPassword.length < MIN_PASSCODE_LENGTH) {
      return `管理密碼至少 ${MIN_PASSCODE_LENGTH} 位數`;
    }
    if (adminPassword !== adminPasswordConfirm) {
      return "兩次輸入的管理密碼不一致";
    }
    return null;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const validationError = validate();
    if (validationError !== null) {
      setErrorMessage(validationError);
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);

    const res = await completeFirstSetup({
      counterPasscode,
      kitchenPasscode,
      adminPassword,
    });

    setSubmitting(false);

    if (!res.ok) {
      setErrorMessage(res.error.message);
      return;
    }

    showToast({ message: "首次設定完成，已進入櫃檯畫面", tone: "success" });
    await onSetupComplete();
  };

  return (
    <div className="surface-tool counter-setup-shell">
      <Card as="section" padding="lg" className="counter-setup-card stack-md">
        <div className="stack-xs">
          <h1 className="text-headline-4">{"首次登入通行碼設定"}</h1>
          <p className="text-body-3 text-secondary">
            {"啟用系統前，請先設定今天使用的櫃檯通行碼、廚房共用通行碼與管理密碼。完成前廚房與管理頁皆無法登入。"}
          </p>
        </div>

        <div className="counter-alert-box counter-alert-box--info">
          {`所有通行碼與密碼至少 ${MIN_PASSCODE_LENGTH} 位數。管理密碼設定完成後，只能由管理頁更改。`}
        </div>

        {errorMessage !== null ? (
          <div className="counter-alert-box counter-alert-box--danger" role="alert">
            {errorMessage}
          </div>
        ) : null}

        <form className="stack-md" onSubmit={handleSubmit} noValidate>
          <div className="stack-sm">
            <div className="rondo-field">
              <label htmlFor="setup-counter-passcode" className="rondo-field-label">
                {`新的櫃檯通行碼（至少 ${MIN_PASSCODE_LENGTH} 位數）`}
              </label>
              <input
                id="setup-counter-passcode"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="rondo-input"
                value={counterPasscode}
                onChange={(event) => setCounterPasscode(event.target.value)}
                disabled={submitting}
                required
              />
            </div>

            <div className="rondo-field">
              <label htmlFor="setup-counter-confirm" className="rondo-field-label">
                {"再次輸入新的櫃檯通行碼"}
              </label>
              <input
                id="setup-counter-confirm"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="rondo-input"
                value={counterPasscodeConfirm}
                onChange={(event) => setCounterPasscodeConfirm(event.target.value)}
                disabled={submitting}
                required
              />
            </div>
          </div>

          <div className="stack-sm">
            <div className="rondo-field">
              <label htmlFor="setup-kitchen-passcode" className="rondo-field-label">
                {`${kitchenName("A")}／${kitchenName("B")} 共用通行碼（至少 ${MIN_PASSCODE_LENGTH} 位數）`}
              </label>
              <input
                id="setup-kitchen-passcode"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="rondo-input"
                value={kitchenPasscode}
                onChange={(event) => setKitchenPasscode(event.target.value)}
                disabled={submitting}
                required
              />
            </div>

            <div className="rondo-field">
              <label htmlFor="setup-kitchen-confirm" className="rondo-field-label">
                {"再次輸入廚房共用通行碼"}
              </label>
              <input
                id="setup-kitchen-confirm"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="rondo-input"
                value={kitchenPasscodeConfirm}
                onChange={(event) => setKitchenPasscodeConfirm(event.target.value)}
                disabled={submitting}
                required
              />
            </div>
          </div>

          <div className="stack-sm">
            <div className="rondo-field">
              <label htmlFor="setup-admin-password" className="rondo-field-label">
                {`管理密碼（至少 ${MIN_PASSCODE_LENGTH} 位數）`}
              </label>
              <input
                id="setup-admin-password"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="rondo-input"
                value={adminPassword}
                onChange={(event) => setAdminPassword(event.target.value)}
                disabled={submitting}
                required
              />
              <span className="rondo-field-hint">
                {"用於登入管理頁查看成本、開店金額與對帳報表，櫃檯頁無法修改。"}
              </span>
            </div>

            <div className="rondo-field">
              <label htmlFor="setup-admin-confirm" className="rondo-field-label">
                {"再次輸入管理密碼"}
              </label>
              <input
                id="setup-admin-confirm"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="rondo-input"
                value={adminPasswordConfirm}
                onChange={(event) => setAdminPasswordConfirm(event.target.value)}
                disabled={submitting}
                required
              />
            </div>
          </div>

          <Button
            type="submit"
            variant="clay"
            size="glove"
            fullWidth
            loading={submitting}
          >
            {"完成設定並開始營業"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
