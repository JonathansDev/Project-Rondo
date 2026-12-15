// Random action sequences shared by the verifier's engine and HTTP suites.
import fc from "fast-check";
import type { MKitchen } from "./reference-model.ts";

/** Seed for every verifier property; set RONDO_VERIFIER_SEED to explore other sequences. */
export const VERIFIER_SEED = Number.parseInt(process.env["RONDO_VERIFIER_SEED"] ?? "20261215", 10);

export function checkProperty<T>(arb: fc.Arbitrary<T>, predicate: (value: T) => void, numRuns: number): void {
  fc.assert(fc.property(arb, predicate), { seed: VERIFIER_SEED, numRuns, includeErrorInReport: true });
}

export async function checkAsyncProperty<T>(
  arb: fc.Arbitrary<T>,
  predicate: (value: T) => Promise<void>,
  numRuns: number,
): Promise<void> {
  await fc.assert(fc.asyncProperty(arb, predicate), { seed: VERIFIER_SEED, numRuns, includeErrorInReport: true });
}

/**
 * The fixed menu every sequence starts from: four items over both kitchens,
 * one with a required size choice. Slot 4 names an item that does not exist.
 */
export const MENU_FIXTURE = [
  { name: "烤肉串", price: 40, kitchen: "A" as MKitchen, sizes: null },
  { name: "汽水", price: 25, kitchen: "B" as MKitchen, sizes: null },
  { name: "炒麵", price: 50, kitchen: "A" as MKitchen, sizes: [0, 15] as const },
  { name: "檸檬冰", price: 30, kitchen: "B" as MKitchen, sizes: null },
] as const;

/** The option group of the sized item, with its first `keep` sizes. */
export function sizeGroups(deltas: readonly number[]): unknown[] {
  return [
    {
      id: "size",
      title: "份量",
      selectionType: "single",
      required: true,
      choices: deltas.map((delta, i) => ({ id: `s${i}`, label: `份量${i}`, priceDelta: delta })),
    },
  ];
}

/** What a "menu" action sends: only the fields it changes. Sizes apply to the sized item only. */
export function menuChange(action: Extract<Action, { kind: "menu" }>): {
  price?: number;
  kitchen?: MKitchen;
  paused?: boolean;
  name?: string;
  sizes?: readonly number[];
} {
  const fixture = MENU_FIXTURE[action.slot];
  const sized = fixture?.sizes ?? null;
  return {
    ...(action.price !== null ? { price: action.price } : {}),
    ...(action.kitchen !== null ? { kitchen: action.kitchen } : {}),
    ...(action.paused !== null ? { paused: action.paused } : {}),
    ...(action.name !== null ? { name: action.name } : {}),
    ...(action.sizes !== null && sized !== null ? { sizes: sized.slice(0, action.sizes) } : {}),
  };
}

export const MENU_SLOTS = MENU_FIXTURE.length + 1;

export interface LineSpec {
  readonly slot: number;
  readonly qty: number;
  /** 0 = the right price, otherwise added to it to tamper. */
  readonly priceDrift: number;
  /** null = no size; 0 or 1 = a size; 2 = a size that does not exist. */
  readonly choice: number | null;
}

export type Action =
  | { readonly kind: "create"; readonly device: number; readonly lines: readonly LineSpec[] }
  | { readonly kind: "direct"; readonly lines: readonly LineSpec[] }
  | { readonly kind: "pay"; readonly pick: number }
  | { readonly kind: "kitchen"; readonly pick: number; readonly kitchen: MKitchen }
  | { readonly kind: "confirm"; readonly pick: number }
  | { readonly kind: "complete"; readonly pick: number }
  | { readonly kind: "undo"; readonly pick: number; readonly target: MKitchen | null }
  | { readonly kind: "void" }
  | {
      readonly kind: "menu";
      readonly slot: number;
      readonly price: number | null;
      readonly kitchen: MKitchen | null;
      readonly paused: boolean | null;
      /** A new name for the item, or null to keep it. */
      readonly name: string | null;
      /** For the sized item only: how many of its sizes to keep (1 drops the second), or null to leave them. */
      readonly sizes: number | null;
    }
  | { readonly kind: "opening"; readonly amount: number }
  | { readonly kind: "actual"; readonly amount: number | null }
  | { readonly kind: "wait"; readonly ms: number }
  | { readonly kind: "restart" }
  | { readonly kind: "retry" }
  | { readonly kind: "reuse" };

const lineArb: fc.Arbitrary<LineSpec> = fc.record({
  slot: fc.oneof({ weight: 12, arbitrary: fc.integer({ min: 0, max: 3 }) }, { weight: 1, arbitrary: fc.constant(4) }),
  qty: fc.oneof(
    { weight: 10, arbitrary: fc.integer({ min: 1, max: 4 }) },
    { weight: 2, arbitrary: fc.integer({ min: 5, max: 20 }) },
    { weight: 1, arbitrary: fc.constantFrom(0, -1, 21, 1.5) },
  ),
  priceDrift: fc.oneof({ weight: 12, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.constantFrom(-1, 5) }),
  choice: fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom<number | null>(0, 1) },
    { weight: 6, arbitrary: fc.constant<number | null>(null) },
    { weight: 1, arbitrary: fc.constant<number | null>(2) },
  ),
});

const linesArb = fc.oneof(
  { weight: 20, arbitrary: fc.array(lineArb, { minLength: 1, maxLength: 3 }) },
  { weight: 1, arbitrary: fc.constant<readonly LineSpec[]>([]) },
);

const pickArb = fc.nat({ max: 40 });
const kitchenArb = fc.constantFrom<MKitchen>("A", "B");

export const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 8, arbitrary: fc.record({ kind: fc.constant("create" as const), device: fc.nat({ max: 4 }), lines: linesArb }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("direct" as const), lines: linesArb }) },
  { weight: 7, arbitrary: fc.record({ kind: fc.constant("pay" as const), pick: pickArb }) },
  { weight: 7, arbitrary: fc.record({ kind: fc.constant("kitchen" as const), pick: pickArb, kitchen: kitchenArb }) },
  { weight: 5, arbitrary: fc.record({ kind: fc.constant("confirm" as const), pick: pickArb }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant("complete" as const), pick: pickArb }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("undo" as const),
      pick: pickArb,
      target: fc.constantFrom<MKitchen | null>(null, null, "A", "B"),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: "void" as const }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("menu" as const),
      slot: fc.nat({ max: 3 }),
      price: fc.option(fc.oneof(fc.integer({ min: 0, max: 120 }), fc.constantFrom(-1, 2.5)), { nil: null }),
      kitchen: fc.option(kitchenArb, { nil: null }),
      paused: fc.option(fc.boolean(), { nil: null }),
      name: fc.oneof(
        { weight: 3, arbitrary: fc.constant<string | null>(null) },
        { weight: 1, arbitrary: fc.constantFrom<string | null>("改名的品項", "  有空白的名字  ", "=SUM(A1)", '雙引號"與,逗號') },
      ),
      sizes: fc.oneof(
        { weight: 2, arbitrary: fc.constant<number | null>(null) },
        { weight: 1, arbitrary: fc.constantFrom<number | null>(1, 2) },
      ),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("opening" as const), amount: fc.oneof(fc.integer({ min: 0, max: 50_000 }), fc.constant(-3)) }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("actual" as const),
      amount: fc.option(fc.oneof(fc.integer({ min: 0, max: 50_000 }), fc.constant(0.5)), { nil: null }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("wait" as const),
      ms: fc.constantFrom(0, 1, 999, 20_000, 59_999, 60_000, 15 * 60_000, 15 * 60_000 + 1),
    }),
  },
  // The order hub is put to sleep and woken (a Durable Object restart); only the database survives.
  { weight: 2, arbitrary: fc.constant({ kind: "restart" as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: "retry" as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: "reuse" as const }) },
);

export function actionsArb(maxLength: number): fc.Arbitrary<readonly Action[]> {
  return fc.array(actionArb, { minLength: Math.ceil(maxLength / 2), maxLength, size: "max" });
}
