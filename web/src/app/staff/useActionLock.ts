"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How long next-step buttons stay disabled after an action finishes. */
export const ACTION_SETTLE_MS = 400;

/**
 * Holds every next-step button disabled while an action runs and for a short
 * moment after it, so a second tap meant for the finished card cannot land on
 * the card that moved up into its place.
 */
export function useActionLock(settleMs: number = ACTION_SETTLE_MS) {
  const [locked, setLocked] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const runLocked = useCallback(
    async (action: () => Promise<void>): Promise<void> => {
      clearTimer();
      setLocked(true);
      try {
        await action();
      } finally {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setLocked(false);
        }, settleMs);
      }
    },
    [clearTimer, settleMs],
  );

  return { locked, runLocked };
}
