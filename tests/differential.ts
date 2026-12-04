import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import {
  completeOrder,
  confirmOrder,
  createDirectOrder,
  createInitialState,
  createMenuItem,
  createOrder,
  generateAdminReport,
  getKitchenOrders,
  getPublicBoardView,
  kitchenComplete,
  payOrder,
  setActualCash,
  setOpeningCash,
  undoOrder,
  updateMenuItem,
  updateMenuItemCost,
  type CreateOrderItemInput,
  type DomainState,
  type InternalMenuItem,
  type InternalOrder,
  type Kitchen,
  type MutationContext,
  type MutationOutcome,
} from "../core/src/index.ts";

interface ItemSpec {
  readonly menuItemId: string;
  readonly qty: number;
  readonly expectedUnitPrice: number;
}

// The Lean oracle has no voided status, so this union has no void action and no
// generated sequence voids an order; voiding is covered by tests/void-and-cap.test.ts.
type DiffAction =
  | {
      readonly kind: "create_menu_item";
      readonly actionId: string;
      readonly now: number;
      readonly name: string;
      readonly price: number;
      readonly kitchen: Kitchen;
      readonly paused: boolean;
    }
  | {
      readonly kind: "update_menu_item";
      readonly actionId: string;
      readonly now: number;
      readonly itemId: string;
      readonly name: string | undefined;
      readonly price: number | undefined;
      readonly kitchen: Kitchen | undefined;
      readonly paused: boolean | undefined;
    }
  | {
      readonly kind: "update_menu_item_cost";
      readonly actionId: string;
      readonly now: number;
      readonly itemId: string;
      readonly cost: number | null;
    }
  | {
      readonly kind: "create_order";
      readonly actionId: string;
      readonly now: number;
      readonly deviceId: string;
      readonly items: readonly ItemSpec[];
    }
  | {
      readonly kind: "create_direct_order";
      readonly actionId: string;
      readonly now: number;
      readonly items: readonly ItemSpec[];
    }
  | {
      readonly kind: "pay_order";
      readonly actionId: string;
      readonly now: number;
      readonly orderId: string;
    }
  | {
      readonly kind: "kitchen_complete";
      readonly actionId: string;
      readonly now: number;
      readonly orderId: string;
      readonly kitchen: Kitchen;
    }
  | {
      readonly kind: "confirm_order";
      readonly actionId: string;
      readonly now: number;
      readonly orderId: string;
    }
  | {
      readonly kind: "complete_order";
      readonly actionId: string;
      readonly now: number;
      readonly orderId: string;
    }
  | {
      readonly kind: "undo_order";
      readonly actionId: string;
      readonly now: number;
      readonly orderId: string;
      readonly targetKitchen: Kitchen | undefined;
    }
  | {
      readonly kind: "set_opening_cash";
      readonly actionId: string;
      readonly now: number;
      readonly amount: number;
    }
  | {
      readonly kind: "set_actual_cash";
      readonly actionId: string;
      readonly now: number;
      readonly amount: number | null;
    };

class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  nextUint32(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0);
  }

  int(min: number, max: number): number {
    const span = max - min + 1;
    return min + (this.nextUint32() % span);
  }

  chance(numerator: number, denominator: number): boolean {
    return this.int(0, denominator - 1) < numerator;
  }

  pick<T>(items: readonly T[]): T {
    const idx = this.int(0, items.length - 1);
    const chosen = items[idx];
    if (chosen === undefined) {
      throw new Error("Cannot pick from an empty array");
    }
    return chosen;
  }
}

function encodeItemsSpec(items: readonly ItemSpec[]): string {
  return items
    .map((item) => `${item.menuItemId},${item.qty},${item.expectedUnitPrice}`)
    .join(";");
}

function encodeActionForLean(action: DiffAction): string {
  switch (action.kind) {
    case "create_menu_item":
      return [
        "CREATE_MENU",
        String(action.now),
        action.actionId,
        action.name,
        String(action.price),
        action.kitchen,
        action.paused ? "1" : "0",
      ].join("\t");
    case "update_menu_item":
      return [
        "UPDATE_MENU",
        String(action.now),
        action.actionId,
        action.itemId,
        action.name === undefined ? "-" : `S:${action.name}`,
        action.price === undefined ? "-" : String(action.price),
        action.kitchen ?? "-",
        action.paused === undefined ? "-" : action.paused ? "1" : "0",
      ].join("\t");
    case "update_menu_item_cost":
      return [
        "UPDATE_COST",
        String(action.now),
        action.actionId,
        action.itemId,
        action.cost === null ? "-" : String(action.cost),
      ].join("\t");
    case "create_order":
      return [
        "CREATE_ORDER",
        String(action.now),
        action.actionId,
        action.deviceId,
        encodeItemsSpec(action.items),
      ].join("\t");
    case "create_direct_order":
      return [
        "CREATE_DIRECT_ORDER",
        String(action.now),
        action.actionId,
        encodeItemsSpec(action.items),
      ].join("\t");
    case "pay_order":
      return ["PAY_ORDER", String(action.now), action.actionId, action.orderId].join("\t");
    case "kitchen_complete":
      return [
        "KITCHEN_COMPLETE",
        String(action.now),
        action.actionId,
        action.orderId,
        action.kitchen,
      ].join("\t");
    case "confirm_order":
      return ["CONFIRM_ORDER", String(action.now), action.actionId, action.orderId].join("\t");
    case "complete_order":
      return ["COMPLETE_ORDER", String(action.now), action.actionId, action.orderId].join("\t");
    case "undo_order":
      return [
        "UNDO_ORDER",
        String(action.now),
        action.actionId,
        action.orderId,
        action.targetKitchen ?? "-",
      ].join("\t");
    case "set_opening_cash":
      return [
        "SET_OPENING_CASH",
        String(action.now),
        action.actionId,
        String(action.amount),
      ].join("\t");
    case "set_actual_cash":
      return [
        "SET_ACTUAL_CASH",
        String(action.now),
        action.actionId,
        action.amount === null ? "-" : String(action.amount),
      ].join("\t");
  }
}

function formatTsStateSummary(state: DomainState): string {
  const report = generateAdminReport(state);
  const kA = getKitchenOrders(state, "A").length;
  const kB = getKitchenOrders(state, "B").length;
  const board = getPublicBoardView(state);
  // The oracle counts orders waiting for the counter under ready; the public board
  // keeps them under preparing, so the board counts are mapped onto the oracle's grouping.
  const waitingForCounter = Object.values(state.orders).filter(
    (order) => order.status === "waiting_counter" && order.pickupCode !== null,
  ).length;
  return [
    String(kA),
    String(kB),
    String(report.paidOrderCount),
    String(report.unpaidOrderCount),
    String(report.paidTotal),
    String(report.openingCash),
    String(report.expectedCash),
    report.actualCash === null ? "-" : String(report.actualCash),
    report.cashDifference === null ? "-" : String(report.cashDifference),
    String(report.totalCost),
    String(report.totalGrossProfit),
    String(board.preparing.length - waitingForCounter),
    String(board.ready.length + waitingForCounter),
  ].join("|");
}

function toOrderItemInputs(items: readonly ItemSpec[]): readonly CreateOrderItemInput[] {
  return items.map((item) => ({
    menuItemId: item.menuItemId,
    qty: item.qty,
    expectedUnitPrice: item.expectedUnitPrice,
  }));
}

interface TsStepResult {
  readonly nextState: DomainState;
  readonly line: string;
  readonly ok: boolean;
  readonly deduplicated: boolean;
  readonly errorCode: string | null;
}

function formatOutcome(
  prevState: DomainState,
  outcome: MutationOutcome<unknown>,
  extractResult: (result: unknown) => {
    readonly orderId: string;
    readonly status: string;
    readonly total: string;
    readonly payCode: string;
    readonly pickCode: string;
    readonly menuItemId: string;
  },
): TsStepResult {
  if (!outcome.ok) {
    return {
      nextState: prevState,
      line: `err|${outcome.error.code}|${formatTsStateSummary(prevState)}`,
      ok: false,
      deduplicated: false,
      errorCode: outcome.error.code,
    };
  }

  const fields = extractResult(outcome.result);
  const line = [
    "ok",
    outcome.deduplicated ? "1" : "0",
    fields.orderId,
    fields.status,
    fields.total,
    fields.payCode,
    fields.pickCode,
    fields.menuItemId,
    formatTsStateSummary(outcome.state),
  ].join("|");

  return {
    nextState: outcome.state,
    line,
    ok: true,
    deduplicated: outcome.deduplicated,
    errorCode: null,
  };
}

function extractOrderFields(result: unknown): {
  readonly orderId: string;
  readonly status: string;
  readonly total: string;
  readonly payCode: string;
  readonly pickCode: string;
  readonly menuItemId: string;
} {
  const order = (result as { readonly order: InternalOrder }).order;
  return {
    orderId: order.id,
    status: order.status,
    total: String(order.total),
    payCode: order.paymentCode ?? "-",
    pickCode: order.pickupCode ?? "-",
    menuItemId: "-",
  };
}

function extractMenuFields(result: unknown): {
  readonly orderId: string;
  readonly status: string;
  readonly total: string;
  readonly payCode: string;
  readonly pickCode: string;
  readonly menuItemId: string;
} {
  const item = (result as { readonly item: InternalMenuItem }).item;
  return {
    orderId: "-",
    status: "-",
    total: "-",
    payCode: "-",
    pickCode: "-",
    menuItemId: item.id,
  };
}

function extractCashFields(): {
  readonly orderId: string;
  readonly status: string;
  readonly total: string;
  readonly payCode: string;
  readonly pickCode: string;
  readonly menuItemId: string;
} {
  return {
    orderId: "-",
    status: "-",
    total: "-",
    payCode: "-",
    pickCode: "-",
    menuItemId: "-",
  };
}

function runTsStep(state: DomainState, action: DiffAction): TsStepResult {
  const ctx: MutationContext = {
    now: action.now,
    actor: "counter",
    recordIdempotencyInState: true,
    recordAuditInState: false,
  };

  switch (action.kind) {
    case "create_menu_item": {
      const outcome = createMenuItem(
        state,
        {
          actionId: action.actionId,
          name: action.name,
          price: action.price,
          kitchen: action.kitchen,
          paused: action.paused,
        },
        ctx,
      );
      return formatOutcome(state, outcome, extractMenuFields);
    }
    case "update_menu_item": {
      const input: {
        actionId: string;
        itemId: string;
        name?: string;
        price?: number;
        kitchen?: Kitchen;
        paused?: boolean;
      } = {
        actionId: action.actionId,
        itemId: action.itemId,
      };
      if (action.name !== undefined) {
        input.name = action.name;
      }
      if (action.price !== undefined) {
        input.price = action.price;
      }
      if (action.kitchen !== undefined) {
        input.kitchen = action.kitchen;
      }
      if (action.paused !== undefined) {
        input.paused = action.paused;
      }
      const outcome = updateMenuItem(state, input, ctx);
      return formatOutcome(state, outcome, extractMenuFields);
    }
    case "update_menu_item_cost": {
      const outcome = updateMenuItemCost(
        state,
        {
          actionId: action.actionId,
          itemId: action.itemId,
          cost: action.cost,
        },
        ctx,
      );
      return formatOutcome(state, outcome, extractMenuFields);
    }
    case "create_order": {
      const outcome = createOrder(
        state,
        {
          actionId: action.actionId,
          deviceId: action.deviceId,
          items: toOrderItemInputs(action.items),
        },
        ctx,
      );
      return formatOutcome(state, outcome, extractOrderFields);
    }
    case "create_direct_order": {
      const outcome = createDirectOrder(
        state,
        {
          actionId: action.actionId,
          items: toOrderItemInputs(action.items),
        },
        ctx,
      );
      return formatOutcome(state, outcome, extractOrderFields);
    }
    case "pay_order": {
      const outcome = payOrder(
        state,
        { actionId: action.actionId, orderId: action.orderId },
        ctx,
      );
      return formatOutcome(state, outcome, extractOrderFields);
    }
    case "kitchen_complete": {
      const outcome = kitchenComplete(
        state,
        {
          actionId: action.actionId,
          orderId: action.orderId,
          kitchen: action.kitchen,
        },
        ctx,
      );
      return formatOutcome(state, outcome, extractOrderFields);
    }
    case "confirm_order": {
      const outcome = confirmOrder(
        state,
        { actionId: action.actionId, orderId: action.orderId },
        ctx,
      );
      return formatOutcome(state, outcome, extractOrderFields);
    }
    case "complete_order": {
      const outcome = completeOrder(
        state,
        { actionId: action.actionId, orderId: action.orderId },
        ctx,
      );
      return formatOutcome(state, outcome, extractOrderFields);
    }
    case "undo_order": {
      const outcome =
        action.targetKitchen === undefined
          ? undoOrder(state, { actionId: action.actionId, orderId: action.orderId }, ctx)
          : undoOrder(
              state,
              {
                actionId: action.actionId,
                orderId: action.orderId,
                targetKitchen: action.targetKitchen,
              },
              ctx,
            );
      return formatOutcome(state, outcome, extractOrderFields);
    }
    case "set_opening_cash": {
      const outcome = setOpeningCash(
        state,
        { actionId: action.actionId, amount: action.amount },
        ctx,
      );
      return formatOutcome(state, outcome, extractCashFields);
    }
    case "set_actual_cash": {
      const outcome = setActualCash(
        state,
        { actionId: action.actionId, amount: action.amount },
        ctx,
      );
      return formatOutcome(state, outcome, extractCashFields);
    }
  }
}

class LeanOracleClient {
  private readonly child: ChildProcess;
  private readonly stdin: Writable;
  private readonly stdout: Readable;
  private readonly lineQueue: string[] = [];
  private readonly waiters: Array<{
    readonly resolve: (line: string) => void;
    readonly reject: (err: Error) => void;
  }> = [];
  private buffer = "";
  private closedError: Error | null = null;

  constructor(binaryPath: string) {
    const child = spawn(binaryPath, [], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    if (child.stdin === null || child.stdout === null) {
      throw new Error("Failed to open stdin/stdout pipes to Lean oracle");
    }
    this.child = child;
    this.stdin = child.stdin;
    this.stdout = child.stdout;

    this.stdout.setEncoding("utf8");
    this.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let newlineIdx = this.buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const raw = this.buffer.slice(0, newlineIdx);
        this.buffer = this.buffer.slice(newlineIdx + 1);
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        const waiter = this.waiters.shift();
        if (waiter !== undefined) {
          waiter.resolve(line);
        } else {
          this.lineQueue.push(line);
        }
        newlineIdx = this.buffer.indexOf("\n");
      }
    });

    this.child.on("error", (err: Error) => {
      this.failAll(new Error(`Lean oracle process error: ${err.message}`));
    });

    this.child.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
      this.failAll(
        new Error(
          `Lean oracle exited unexpectedly (code=${String(code)}, signal=${String(signal)})`,
        ),
      );
    });
  }

  private failAll(err: Error): void {
    if (this.closedError === null) {
      this.closedError = err;
    }
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift();
      if (waiter !== undefined) {
        waiter.reject(this.closedError);
      }
    }
  }

  private readLine(): Promise<string> {
    const buffered = this.lineQueue.shift();
    if (buffered !== undefined) {
      return Promise.resolve(buffered);
    }
    if (this.closedError !== null) {
      return Promise.reject(this.closedError);
    }
    return new Promise<string>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  async runSequence(actions: readonly DiffAction[]): Promise<string[]> {
    const wireLines: string[] = ["RESET"];
    for (const action of actions) {
      wireLines.push(encodeActionForLean(action));
    }
    wireLines.push("SYNC");

    const payload = `${wireLines.join("\n")}\n`;
    const canContinue = this.stdin.write(payload);
    if (!canContinue) {
      await new Promise<void>((resolve, reject) => {
        this.stdin.once("drain", resolve);
        this.stdin.once("error", reject);
      });
    }

    const resetAck = await this.readLine();
    if (resetAck !== "RESET_OK") {
      throw new Error(`Expected RESET_OK from Lean oracle, got: ${resetAck}`);
    }

    const results: string[] = [];
    for (let i = 0; i < actions.length; i += 1) {
      const line = await this.readLine();
      if (line.startsWith("PARSE_ERR|")) {
        throw new Error(`Lean oracle failed to parse wire command at step ${i}: ${line}`);
      }
      results.push(line);
    }

    const syncAck = await this.readLine();
    if (syncAck !== "SYNC_OK") {
      throw new Error(`Expected SYNC_OK from Lean oracle, got: ${syncAck}`);
    }

    return results;
  }

  async close(): Promise<void> {
    this.stdin.end();
    await new Promise<void>((resolve, reject) => {
      if (this.child.exitCode !== null) {
        if (this.child.exitCode === 0) {
          resolve();
        } else {
          reject(new Error(`Lean oracle exited with code ${this.child.exitCode}`));
        }
        return;
      }
      this.child.once("close", (code: number | null) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Lean oracle exited with code ${String(code)}`));
        }
      });
    });
  }

  kill(): void {
    this.child.kill("SIGKILL");
  }
}

function buildTargetedEdgeSequences(): readonly (readonly DiffAction[])[] {
  return [
    // Edge sequence 1: full mixed-kitchen flow, price change after order,
    // kitchen change before & after pay, exact replay, conflict replay, undo & re-pay.
    [
      {
        kind: "set_opening_cash",
        actionId: "e1_open",
        now: 1000,
        amount: 2000,
      },
      {
        kind: "create_menu_item",
        actionId: "e1_m1",
        now: 1100,
        name: "Noodles",
        price: 80,
        kitchen: "A",
        paused: false,
      },
      {
        kind: "create_menu_item",
        actionId: "e1_m2",
        now: 1200,
        name: "Tea",
        price: 35,
        kitchen: "B",
        paused: false,
      },
      {
        kind: "update_menu_item_cost",
        actionId: "e1_c1",
        now: 1300,
        itemId: "item_0001",
        cost: 30,
      },
      {
        kind: "create_order",
        actionId: "e1_o1",
        now: 1400,
        deviceId: "dev_a",
        items: [
          { menuItemId: "item_0001", qty: 2, expectedUnitPrice: 80 },
          { menuItemId: "item_0002", qty: 1, expectedUnitPrice: 35 },
        ],
      },
      // Exact idempotent replay with whitespace around actionId
      {
        kind: "create_order",
        actionId: " e1_o1 ",
        now: 1450,
        deviceId: "dev_a",
        items: [
          { menuItemId: "item_0001", qty: 2, expectedUnitPrice: 80 },
          { menuItemId: "item_0002", qty: 1, expectedUnitPrice: 35 },
        ],
      },
      // Conflicting payload with same actionId
      {
        kind: "pay_order",
        actionId: "e1_o1",
        now: 1460,
        orderId: "ord_000001",
      },
      // Change price of item_0001 after order creation (must not change ord_000001 total!)
      {
        kind: "update_menu_item",
        actionId: "e1_up1",
        now: 1500,
        itemId: "item_0001",
        name: undefined,
        price: 100,
        kitchen: undefined,
        paused: undefined,
      },
      // Stale price order must fail
      {
        kind: "create_order",
        actionId: "e1_stale",
        now: 1550,
        deviceId: "dev_a",
        items: [{ menuItemId: "item_0001", qty: 1, expectedUnitPrice: 80 }],
      },
      // Pay ord_000001
      {
        kind: "pay_order",
        actionId: "e1_pay1",
        now: 1600,
        orderId: "ord_000001",
      },
      // Kitchen A and B both complete at same timestamp (tie-break test for undo)
      {
        kind: "kitchen_complete",
        actionId: "e1_ka1",
        now: 1700,
        orderId: "ord_000001",
        kitchen: "A",
      },
      {
        kind: "kitchen_complete",
        actionId: "e1_kb1",
        now: 1700,
        orderId: "ord_000001",
        kitchen: "B",
      },
      // Confirm and complete
      {
        kind: "confirm_order",
        actionId: "e1_conf1",
        now: 1800,
        orderId: "ord_000001",
      },
      {
        kind: "complete_order",
        actionId: "e1_comp1",
        now: 1900,
        orderId: "ord_000001",
      },
      // Undo all the way back to waiting_payment!
      {
        kind: "undo_order",
        actionId: "e1_u1",
        now: 2000,
        orderId: "ord_000001",
        targetKitchen: undefined,
      },
      {
        kind: "undo_order",
        actionId: "e1_u2",
        now: 2100,
        orderId: "ord_000001",
        targetKitchen: undefined,
      },
      {
        kind: "undo_order",
        actionId: "e1_u3",
        now: 2200,
        orderId: "ord_000001",
        targetKitchen: undefined,
      },
      {
        kind: "undo_order",
        actionId: "e1_u4",
        now: 2300,
        orderId: "ord_000001",
        targetKitchen: undefined,
      },
      {
        kind: "undo_order",
        actionId: "e1_u5",
        now: 2400,
        orderId: "ord_000001",
        targetKitchen: undefined,
      },
      // Direct order + undo payment (must allocate a fresh payment code)
      {
        kind: "create_direct_order",
        actionId: "e1_dir1",
        now: 2500,
        items: [{ menuItemId: "item_0001", qty: 1, expectedUnitPrice: 100 }],
      },
      {
        kind: "undo_order",
        actionId: "e1_udir",
        now: 2600,
        orderId: "ord_000002",
        targetKitchen: undefined,
      },
      {
        kind: "set_actual_cash",
        actionId: "e1_act",
        now: 2700,
        amount: 1950,
      },
    ],
    // Edge sequence 2: max 3 unpaid orders per device + cumulative qty > 20 + multi-error precedence
    [
      {
        kind: "create_menu_item",
        actionId: "e2_m1",
        now: 1000,
        name: "Cake",
        price: 50,
        kitchen: "A",
        paused: false,
      },
      {
        kind: "create_menu_item",
        actionId: "e2_m2",
        now: 1001,
        name: "PausedJuice",
        price: 40,
        kitchen: "B",
        paused: true,
      },
      // Price mismatch on line 0 + paused on line 1 -> ITEM_PAUSED wins over PRICE_MISMATCH!
      {
        kind: "create_order",
        actionId: "e2_prec",
        now: 1002,
        deviceId: "dev_1",
        items: [
          { menuItemId: "item_0001", qty: 1, expectedUnitPrice: 999 },
          { menuItemId: "item_0002", qty: 1, expectedUnitPrice: 40 },
        ],
      },
      // Cumulative qty > 20 across two lines of same item
      {
        kind: "create_order",
        actionId: "e2_cum",
        now: 1003,
        deviceId: "dev_1",
        items: [
          { menuItemId: "item_0001", qty: 12, expectedUnitPrice: 50 },
          { menuItemId: "item_0001", qty: 9, expectedUnitPrice: 50 },
        ],
      },
      // 4 unpaid orders for dev_1 -> 4th rejected
      {
        kind: "create_order",
        actionId: "e2_o1",
        now: 1004,
        deviceId: "dev_1",
        items: [{ menuItemId: "item_0001", qty: 1, expectedUnitPrice: 50 }],
      },
      {
        kind: "create_order",
        actionId: "e2_o2",
        now: 1005,
        deviceId: "dev_1",
        items: [{ menuItemId: "item_0001", qty: 1, expectedUnitPrice: 50 }],
      },
      {
        kind: "create_order",
        actionId: "e2_o3",
        now: 1006,
        deviceId: "dev_1",
        items: [{ menuItemId: "item_0001", qty: 1, expectedUnitPrice: 50 }],
      },
      {
        kind: "create_order",
        actionId: "e2_o4",
        now: 1007,
        deviceId: "dev_1",
        items: [{ menuItemId: "item_0001", qty: 1, expectedUnitPrice: 50 }],
      },
    ],
  ];
}

function generateRandomSequence(rng: SeededRng, seqIndex: number): DiffAction[] {
  const actions: DiffAction[] = [];
  const stepCount = rng.int(12, 28);
  let now = 1_700_000_000_000 + seqIndex * 100_000;
  let actionSeq = 1;

  // Lightweight shadow tracking purely to steer the generator toward interesting
  // valid AND invalid states (NOT used as oracle!).
  let shadowState = createInitialState();
  const pastActions: DiffAction[] = [];

  const nextActionId = (): string => {
    const id = `a_${seqIndex}_${actionSeq}`;
    actionSeq += 1;
    if (rng.chance(1, 25)) {
      return ` ${id} `;
    }
    return id;
  };

  const advanceNow = (): number => {
    // Occasionally keep identical timestamp to test tie-breakers
    if (!rng.chance(1, 8)) {
      now += rng.int(1, 5000);
    }
    return now;
  };

  const devices = ["dev_1", "dev_2", "dev_3"] as const;
  const kitchens: readonly Kitchen[] = ["A", "B"];

  // Seed 2-4 initial menu items so sequences immediately exercise real orders
  const initialMenuCount = rng.int(2, 4);
  for (let i = 0; i < initialMenuCount; i += 1) {
    const action: DiffAction = {
      kind: "create_menu_item",
      actionId: nextActionId(),
      now: advanceNow(),
      name: `Item_${i + 1}`,
      price: rng.int(1, 15) * 10,
      kitchen: i === 0 ? "A" : i === 1 ? "B" : rng.pick(kitchens),
      paused: rng.chance(1, 8),
    };
    actions.push(action);
    const stepped = runTsStep(shadowState, action);
    shadowState = stepped.nextState;
    pastActions.push(action);
  }

  for (let step = 0; step < stepCount; step += 1) {
    const menuItems = Object.values(shadowState.menu);
    const orders = Object.values(shadowState.orders);
    const activeMenuItems = menuItems.filter((m) => !m.paused);

    // 10% chance: replay a previous action (either exact replay or conflicting payload)
    if (pastActions.length > 0 && rng.chance(1, 10)) {
      const prev = rng.pick(pastActions);
      if (rng.chance(2, 3)) {
        // Exact replay (possibly with different timestamp)
        const replay: DiffAction = { ...prev, now: advanceNow() };
        actions.push(replay);
        const stepped = runTsStep(shadowState, replay);
        shadowState = stepped.nextState;
        continue;
      } else {
        // Same actionId, different payload -> tests ACTION_ID_CONFLICT (or fresh if prev failed)
        const conflict: DiffAction = {
          kind: "set_opening_cash",
          actionId: prev.actionId,
          now: advanceNow(),
          amount: rng.int(0, 5000),
        };
        actions.push(conflict);
        const stepped = runTsStep(shadowState, conflict);
        shadowState = stepped.nextState;
        pastActions.push(conflict);
        continue;
      }
    }

    const roll = rng.int(0, 99);
    let action: DiffAction;

    if (roll < 16) {
      // create_order (mostly valid, sometimes stale price / paused / bad qty / empty / >3 unpaid)
      const items: ItemSpec[] = [];
      if (rng.chance(1, 25)) {
        // empty order
      } else {
        const lineCount = rng.int(1, 3);
        for (let l = 0; l < lineCount; l += 1) {
          if (menuItems.length === 0 || rng.chance(1, 20)) {
            items.push({
              menuItemId: "item_9999",
              qty: rng.int(1, 3),
              expectedUnitPrice: 50,
            });
          } else {
            const chosen =
              activeMenuItems.length > 0 && !rng.chance(1, 8)
                ? rng.pick(activeMenuItems)
                : rng.pick(menuItems);
            const qty = rng.chance(1, 14)
              ? rng.pick([-1, 0, 21, 15])
              : rng.int(1, 5);
            const expectedUnitPrice = rng.chance(1, 7)
              ? chosen.price + rng.pick([-10, 10, 25])
              : chosen.price;
            items.push({
              menuItemId: chosen.id,
              qty,
              expectedUnitPrice,
            });
          }
        }
      }
      action = {
        kind: "create_order",
        actionId: rng.chance(1, 40) ? "   " : nextActionId(),
        now: advanceNow(),
        deviceId: rng.chance(1, 40) ? " " : rng.pick(devices),
        items,
      };
    } else if (roll < 24) {
      // create_direct_order
      const items: ItemSpec[] = [];
      const lineCount = rng.int(1, 2);
      for (let l = 0; l < lineCount; l += 1) {
        const pool = activeMenuItems.length > 0 ? activeMenuItems : menuItems;
        if (pool.length > 0) {
          const chosen = rng.pick(pool);
          items.push({
            menuItemId: chosen.id,
            qty: rng.int(1, 4),
            expectedUnitPrice: rng.chance(1, 10) ? chosen.price + 5 : chosen.price,
          });
        }
      }
      action = {
        kind: "create_direct_order",
        actionId: nextActionId(),
        now: advanceNow(),
        items,
      };
    } else if (roll < 38 && orders.length > 0) {
      // pay_order (prefer waiting_payment, sometimes out-of-order or nonexistent)
      const unpaid = orders.filter((o) => o.status === "waiting_payment");
      const targetId = rng.chance(1, 12)
        ? "ord_999999"
        : unpaid.length > 0 && rng.chance(4, 5)
          ? rng.pick(unpaid).id
          : rng.pick(orders).id;
      action = {
        kind: "pay_order",
        actionId: nextActionId(),
        now: advanceNow(),
        orderId: targetId,
      };
    } else if (roll < 54 && orders.length > 0) {
      // kitchen_complete
      const making = orders.filter((o) => o.status === "making");
      const targetOrder =
        making.length > 0 && rng.chance(4, 5) ? rng.pick(making) : rng.pick(orders);
      let chosenKitchen: Kitchen = rng.pick(kitchens);
      if (targetOrder.status === "making" && rng.chance(3, 4)) {
        if (targetOrder.kitchenStatus.A.required && !targetOrder.kitchenStatus.A.done) {
          chosenKitchen = "A";
        } else if (targetOrder.kitchenStatus.B.required && !targetOrder.kitchenStatus.B.done) {
          chosenKitchen = "B";
        }
      }
      action = {
        kind: "kitchen_complete",
        actionId: nextActionId(),
        now: advanceNow(),
        orderId: rng.chance(1, 15) ? "ord_999999" : targetOrder.id,
        kitchen: chosenKitchen,
      };
    } else if (roll < 64 && orders.length > 0) {
      // confirm_order
      const wc = orders.filter((o) => o.status === "waiting_counter");
      const targetId =
        wc.length > 0 && rng.chance(4, 5) ? rng.pick(wc).id : rng.pick(orders).id;
      action = {
        kind: "confirm_order",
        actionId: nextActionId(),
        now: advanceNow(),
        orderId: targetId,
      };
    } else if (roll < 74 && orders.length > 0) {
      // complete_order
      const rp = orders.filter((o) => o.status === "ready_pickup");
      const targetId =
        rp.length > 0 && rng.chance(4, 5) ? rng.pick(rp).id : rng.pick(orders).id;
      action = {
        kind: "complete_order",
        actionId: nextActionId(),
        now: advanceNow(),
        orderId: targetId,
      };
    } else if (roll < 84 && orders.length > 0) {
      // undo_order (with and without explicit targetKitchen)
      const nonUnpaid = orders.filter((o) => o.status !== "waiting_payment");
      const targetOrder =
        nonUnpaid.length > 0 && rng.chance(4, 5) ? rng.pick(nonUnpaid) : rng.pick(orders);
      const targetKitchen: Kitchen | undefined = rng.chance(1, 3)
        ? rng.pick(kitchens)
        : undefined;
      action = {
        kind: "undo_order",
        actionId: nextActionId(),
        now: advanceNow(),
        orderId: targetOrder.id,
        targetKitchen,
      };
    } else if (roll < 88) {
      // create_menu_item
      action = {
        kind: "create_menu_item",
        actionId: nextActionId(),
        now: advanceNow(),
        name: rng.chance(1, 10) ? "   " : `Dish_${step}`,
        price: rng.chance(1, 10) ? -10 : rng.int(0, 200),
        kitchen: rng.pick(kitchens),
        paused: rng.chance(1, 4),
      };
    } else if (roll < 93 && menuItems.length > 0) {
      // update_menu_item (change price, kitchen, paused, or name)
      const target = rng.pick(menuItems);
      action = {
        kind: "update_menu_item",
        actionId: nextActionId(),
        now: advanceNow(),
        itemId: rng.chance(1, 12) ? "item_9999" : target.id,
        name: rng.chance(1, 3) ? (rng.chance(1, 8) ? "" : `Renamed_${step}`) : undefined,
        price: rng.chance(1, 2) ? (rng.chance(1, 10) ? -5 : rng.int(10, 250)) : undefined,
        kitchen: rng.chance(1, 2) ? rng.pick(kitchens) : undefined,
        paused: rng.chance(1, 2) ? rng.chance(1, 3) : undefined,
      };
    } else if (roll < 96 && menuItems.length > 0) {
      // update_menu_item_cost
      const target = rng.pick(menuItems);
      action = {
        kind: "update_menu_item_cost",
        actionId: nextActionId(),
        now: advanceNow(),
        itemId: target.id,
        cost: rng.chance(1, 4) ? null : rng.chance(1, 10) ? -1 : rng.int(0, 120),
      };
    } else if (roll < 98) {
      // set_opening_cash
      action = {
        kind: "set_opening_cash",
        actionId: nextActionId(),
        now: advanceNow(),
        amount: rng.chance(1, 10) ? -100 : rng.int(0, 10000),
      };
    } else {
      // set_actual_cash
      action = {
        kind: "set_actual_cash",
        actionId: nextActionId(),
        now: advanceNow(),
        amount: rng.chance(1, 4) ? null : rng.chance(1, 10) ? -50 : rng.int(0, 15000),
      };
    }

    actions.push(action);
    const stepped = runTsStep(shadowState, action);
    shadowState = stepped.nextState;
    pastActions.push(action);
  }

  return actions;
}

async function main(): Promise<void> {
  const oracleUrl = new URL("../lean/.lake/build/bin/rondo-oracle", import.meta.url);
  const oraclePath = fileURLToPath(oracleUrl.href);
  if (!existsSync(oraclePath)) {
    throw new Error(
      `Lean oracle binary not found at ${oraclePath}. Build it first with 'lake build' in lean/.`,
    );
  }

  const seed = Number.parseInt(process.env["RONDO_DIFF_SEED"] ?? "20261204", 10);
  const randomSequences = Number.parseInt(
    process.env["RONDO_DIFF_SEQUENCES"] ?? "10000",
    10,
  );
  if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(randomSequences) || randomSequences < 1) {
    throw new Error("Invalid RONDO_DIFF_SEED or RONDO_DIFF_SEQUENCES");
  }

  const rng = new SeededRng(seed);
  const oracle = new LeanOracleClient(oraclePath);
  const startMs = Date.now();

  let totalSteps = 0;
  let totalOk = 0;
  let totalDeduplicated = 0;
  let totalErrors = 0;
  const errorHistogram = new Map<string, number>();

  const verifySequence = async (label: string, actions: readonly DiffAction[]): Promise<void> => {
    let tsState = createInitialState();
    const tsLines: string[] = [];

    for (const action of actions) {
      const stepped = runTsStep(tsState, action);
      tsState = stepped.nextState;
      tsLines.push(stepped.line);
      totalSteps += 1;
      if (stepped.ok) {
        totalOk += 1;
        if (stepped.deduplicated) {
          totalDeduplicated += 1;
        }
      } else {
        totalErrors += 1;
        const code = stepped.errorCode ?? "UNKNOWN";
        errorHistogram.set(code, (errorHistogram.get(code) ?? 0) + 1);
      }
    }

    const leanLines = await oracle.runSequence(actions);
    if (leanLines.length !== tsLines.length) {
      oracle.kill();
      throw new Error(
        `Length mismatch in ${label} (seed=${seed}): ts=${tsLines.length}, lean=${leanLines.length}`,
      );
    }

    for (let i = 0; i < tsLines.length; i += 1) {
      const tsLine = tsLines[i];
      const leanLine = leanLines[i];
      if (tsLine !== leanLine) {
        oracle.kill();
        const trace = actions
          .slice(0, i + 1)
          .map((act, idx) => `  [${idx}] ${encodeActionForLean(act)}`)
          .join("\n");
        console.error(
          [
            `DIFFERENTIAL MISMATCH in ${label} at step ${i}`,
            `Seed: ${seed} (re-run with RONDO_DIFF_SEED=${seed})`,
            `TS  : ${String(tsLine)}`,
            `Lean: ${String(leanLine)}`,
            `Action trace up to failure:`,
            trace,
          ].join("\n"),
        );
        process.exit(1);
      }
    }
  };

  try {
    const targeted = buildTargetedEdgeSequences();
    for (let i = 0; i < targeted.length; i += 1) {
      const seq = targeted[i];
      if (seq !== undefined) {
        await verifySequence(`targeted#${i}`, seq);
      }
    }

    for (let seqIdx = 0; seqIdx < randomSequences; seqIdx += 1) {
      const actions = generateRandomSequence(rng, seqIdx);
      await verifySequence(`random#${seqIdx}`, actions);
    }

    await oracle.close();
  } catch (err) {
    oracle.kill();
    console.error(`Differential test aborted (seed=${seed}):`, err);
    process.exit(1);
  }

  const elapsedMs = Date.now() - startMs;
  const topErrors = [...errorHistogram.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => `${code}=${count}`)
    .join(", ");

  console.log(
    `PASS: Differential test matched 100% across ${randomSequences} random + ${buildTargetedEdgeSequences().length} targeted sequences (${totalSteps} steps: ${totalOk} ok, ${totalDeduplicated} replays, ${totalErrors} errors) in ${elapsedMs}ms [seed=${seed}]`,
  );
  console.log(`Error coverage: ${topErrors}`);
}

await main();
