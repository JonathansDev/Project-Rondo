import type { SelectedOptionSnapshot } from "../../../core/src/types.ts";

const taipeiTimeFormatter = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Formats an integer TWD amount as "$N" (or "-$N" when negative). */
export function formatCurrency(amount: number): string {
  if (amount < 0) {
    return `-$${Math.abs(amount)}`;
  }
  return `$${amount}`;
}

/** Formats a signed cash difference as "+$N", "-$N", or "$0". */
export function formatSignedCurrency(amount: number): string {
  if (amount > 0) {
    return `+$${amount}`;
  }
  if (amount < 0) {
    return `-$${Math.abs(amount)}`;
  }
  return "$0";
}

/**
 * Formats an option price delta for display.
 * Never shows "+0" or "+$0": returns empty string when delta <= 0.
 */
export function formatPriceDelta(delta: number): string {
  if (delta <= 0) {
    return "";
  }
  return `+$${delta}`;
}

/** Formats a single option choice label with optional positive price delta. */
export function formatOptionChoice(label: string, priceDelta: number): string {
  const deltaText = formatPriceDelta(priceDelta);
  return deltaText.length > 0 ? `${label} (${deltaText})` : label;
}

/** Formats selected option snapshots into a readable plain-text summary. */
export function formatSelectedOptions(options: readonly SelectedOptionSnapshot[]): string {
  const parts: string[] = [];
  for (const group of options) {
    if (group.choices.length === 0) {
      continue;
    }
    const labels = group.choices.map((choice) =>
      formatOptionChoice(choice.label, choice.priceDelta),
    );
    parts.push(`${group.groupTitle}：${labels.join("、")}`);
  }
  return parts.join(" / ");
}

/** Lists only the chosen option labels, joined with the Chinese list comma. */
export function formatOptionLabels(options: readonly SelectedOptionSnapshot[]): string {
  return options
    .flatMap((group) => group.choices.map((choice) => choice.label))
    .join("、");
}

/** Formats a millisecond timestamp as HH:mm in Asia/Taipei, or "—" when null. */
export function formatTime(timestampMs: number | null): string {
  if (timestampMs === null) {
    return "—";
  }
  return taipeiTimeFormatter.format(new Date(timestampMs));
}

/** Formats elapsed minutes since createdAt for display on waiting lists. */
export function formatElapsedMinutes(createdAt: number, now: number): string {
  const diffMin = Math.floor(Math.max(0, now - createdAt) / 60_000);
  if (diffMin < 1) {
    return "剛才";
  }
  return `${diffMin} 分鐘前`;
}
