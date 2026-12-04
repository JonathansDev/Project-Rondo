"use client";

import { useState, type FormEvent } from "react";
import { Button, Modal, useToast } from "@/components";
import {
  MIN_PASSCODE_LENGTH,
  updateCounterPasscode,
  updateKitchenPasscode,
} from "@/lib/api";
import { kitchenName } from "@/lib/format";

export interface SettingsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCounterPasscodeSavingChange?: (saving: boolean) => void;
  readonly onCounterPasscodeUpdated?: () => void;
  readonly onUnauthorized?: () => void;
}

/**
 * Counter passcode settings modal (Rule 15).
 * Allows changing Counter and Kitchen passcodes only; never exposes Admin password controls.
 */
export function SettingsModal({
  open,
  onClose,
  onCounterPasscodeSavingChange,
  onCounterPasscodeUpdated,
  onUnauthorized,
}: SettingsModalProps) {
  const { showToast } = useToast();

  const [counterPasscode, setCounterPasscode] = useState("");
  const [counterConfirm, setCounterConfirm] = useState("");
  const [counterError, setCounterError] = useState<string | null>(null);
  const [savingCounter, setSavingCounter] = useState(false);

  const [kitchenPasscode, setKitchenPasscode] = useState("");
  const [kitchenConfirm, setKitchenConfirm] = useState("");
  const [kitchenError, setKitchenError] = useState<string | null>(null);
  const [savingKitchen, setSavingKitchen] = useState(false);

  const handleClose = (): void => {
    setCounterError(null);
    setKitchenError(null);
    onClose();
  };

  const handleSaveCounter = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (counterPasscode.length < MIN_PASSCODE_LENGTH) {
      setCounterError(`櫃檯通行碼至少 ${MIN_PASSCODE_LENGTH} 位數`);
      return;
    }
    if (counterPasscode !== counterConfirm) {
      setCounterError("兩次輸入的櫃檯通行碼不一致");
      return;
    }

    setCounterError(null);
    setSavingCounter(true);
    onCounterPasscodeSavingChange?.(true);
    const res = await updateCounterPasscode({ passcode: counterPasscode });
    setSavingCounter(false);

    if (!res.ok) {
      onCounterPasscodeSavingChange?.(false);
      if (res.error.status === 401) {
        onUnauthorized?.();
        return;
      }
      setCounterError(res.error.message);
      return;
    }

    setCounterPasscode("");
    setCounterConfirm("");
    showToast({
      message: "已更新櫃檯通行碼，其他櫃檯裝置需重新登入",
      tone: "success",
    });
    onCounterPasscodeUpdated?.();
    onCounterPasscodeSavingChange?.(false);
  };

  const handleSaveKitchen = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (kitchenPasscode.length < MIN_PASSCODE_LENGTH) {
      setKitchenError(`廚房通行碼至少 ${MIN_PASSCODE_LENGTH} 位數`);
      return;
    }
    if (kitchenPasscode !== kitchenConfirm) {
      setKitchenError("兩次輸入的廚房通行碼不一致");
      return;
    }

    setKitchenError(null);
    setSavingKitchen(true);
    const res = await updateKitchenPasscode({ passcode: kitchenPasscode });
    setSavingKitchen(false);

    if (!res.ok) {
      if (res.error.status === 401) {
        onUnauthorized?.();
        return;
      }
      setKitchenError(res.error.message);
      return;
    }

    setKitchenPasscode("");
    setKitchenConfirm("");
    showToast({
      message: "已更新廚房通行碼，所有廚房裝置需重新登入",
      tone: "success",
    });
  };

  return (
    <Modal open={open} title="通行碼設定" onClose={handleClose}>
      <div className="stack-lg">
        <div className="counter-alert-box counter-alert-box--warning">
          {"更改通行碼後，使用舊通行碼登入的裝置會立即登出，必須重新輸入新通行碼才能繼續使用。"}
        </div>

        <form className="stack-sm" onSubmit={handleSaveCounter} noValidate>
          <h3 className="text-headline-6">{"更改櫃檯通行碼"}</h3>
          {counterError !== null ? (
            <div className="counter-alert-box counter-alert-box--danger" role="alert">
              {counterError}
            </div>
          ) : null}
          <div className="rondo-field">
            <label htmlFor="settings-counter-passcode" className="rondo-field-label">
              {`新的櫃檯通行碼（至少 ${MIN_PASSCODE_LENGTH} 位數）`}
            </label>
            <input
              id="settings-counter-passcode"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              className="rondo-input"
              value={counterPasscode}
              onChange={(event) => setCounterPasscode(event.target.value)}
              disabled={savingCounter}
              required
            />
          </div>
          <div className="rondo-field">
            <label htmlFor="settings-counter-confirm" className="rondo-field-label">
              {"再次輸入新的櫃檯通行碼"}
            </label>
            <input
              id="settings-counter-confirm"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              className="rondo-input"
              value={counterConfirm}
              onChange={(event) => setCounterConfirm(event.target.value)}
              disabled={savingCounter}
              required
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            size="glove"
            fullWidth
            loading={savingCounter}
          >
            {"更新櫃檯通行碼"}
          </Button>
        </form>

        <hr style={{ border: 0, borderTop: "1px solid var(--border-tertiary)", margin: 0 }} />

        <form className="stack-sm" onSubmit={handleSaveKitchen} noValidate>
          <h3 className="text-headline-6">{`更改 ${kitchenName("A")}／${kitchenName("B")} 共用通行碼`}</h3>
          {kitchenError !== null ? (
            <div className="counter-alert-box counter-alert-box--danger" role="alert">
              {kitchenError}
            </div>
          ) : null}
          <div className="rondo-field">
            <label htmlFor="settings-kitchen-passcode" className="rondo-field-label">
              {`新的廚房共用通行碼（至少 ${MIN_PASSCODE_LENGTH} 位數）`}
            </label>
            <input
              id="settings-kitchen-passcode"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              className="rondo-input"
              value={kitchenPasscode}
              onChange={(event) => setKitchenPasscode(event.target.value)}
              disabled={savingKitchen}
              required
            />
          </div>
          <div className="rondo-field">
            <label htmlFor="settings-kitchen-confirm" className="rondo-field-label">
              {"再次輸入新的廚房共用通行碼"}
            </label>
            <input
              id="settings-kitchen-confirm"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              className="rondo-input"
              value={kitchenConfirm}
              onChange={(event) => setKitchenConfirm(event.target.value)}
              disabled={savingKitchen}
              required
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="glove"
            fullWidth
            loading={savingKitchen}
          >
            {"更新廚房通行碼"}
          </Button>
        </form>
      </div>
    </Modal>
  );
}
