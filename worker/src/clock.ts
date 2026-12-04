// The business day follows Asia/Taipei, which has a fixed UTC+8 offset all year.

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type Clock = () => number;

export function startOfBusinessDay(now: number): number {
  return Math.floor((now + TAIPEI_OFFSET_MS) / DAY_MS) * DAY_MS - TAIPEI_OFFSET_MS;
}

export function endOfBusinessDay(now: number): number {
  return startOfBusinessDay(now) + DAY_MS;
}
