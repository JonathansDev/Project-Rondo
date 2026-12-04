// The network a customer order comes from, for the per-address order limit.
// Cloudflare puts the client's address in `CF-Connecting-IP` and overwrites
// any value a client sends, so the header can be trusted on the live site.

export const CLIENT_IP_HEADER = "cf-connecting-ip";

const IPV4_PART = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_GROUP = /^[0-9a-f]{1,4}$/;

function ipv4Key(address: string): string | null {
  const parts = address.split(".");
  if (parts.length !== 4 || !parts.every((part) => IPV4_PART.test(part))) {
    return null;
  }
  return parts.join(".");
}

/** Expands an IPv6 address into its eight groups without leading zeros, or null when malformed. */
function ipv6Groups(address: string): string[] | null {
  const halves = address.toLowerCase().split("::");
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] === "" ? [] : (halves[0] ?? "").split(":");
  const tail = halves.length === 2 && halves[1] !== "" ? (halves[1] ?? "").split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) {
    return null;
  }
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (!groups.every((group) => IPV6_GROUP.test(group))) {
    return null;
  }
  return groups.map((group) => Number.parseInt(group, 16).toString(16));
}

/**
 * The part of a client address that names one network: a whole IPv4 address,
 * or the first 64 bits of an IPv6 address, because one home or phone is given
 * a whole /64 and can pick any address inside it. Null for anything else.
 */
export function networkKey(address: string | null): string | null {
  if (address === null) {
    return null;
  }
  const trimmed = address.trim();
  if (!trimmed.includes(":")) {
    return ipv4Key(trimmed);
  }
  const lastColon = trimmed.lastIndexOf(":");
  const embedded = trimmed.slice(lastColon + 1);
  if (embedded.includes(".")) {
    const prefix = trimmed.slice(0, lastColon + 1).toLowerCase();
    return prefix === "::ffff:" ? ipv4Key(embedded) : null;
  }
  const groups = ipv6Groups(trimmed);
  return groups === null ? null : groups.slice(0, 4).join(":");
}
