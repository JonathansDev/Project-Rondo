// Load measurement for RD-10: `npm run bench -- [orders]` (default 2000).
// Runs every order round the full flow (order, pay, both kitchens, confirm, complete)
// through the real worker on an in-memory SQLite database, spacing customer orders
// 1.1 s apart in simulated time to stay under the 60-a-minute site cap.
// Node and in-memory SQLite are faster than a Durable Object, so read the numbers
// as a lower bound and as a way to spot slowdowns that grow with the order count.
import { performance } from "node:perf_hooks";
import { API_ROUTES, type AdminReportResponse } from "../core/src/index.ts";
import { completeFirstSetup, createTestEnv, loginStaff } from "./helpers/harness.ts";

const total = Number(process.argv[2] ?? 2000);
const env = createTestEnv();
const counter = await completeFirstSetup(env);
const meat = await counter.json<{ item: { id: string } }>("POST", API_ROUTES.counterMenu, {
  actionId: "bench-meat",
  name: "烤肉",
  price: 80,
  kitchen: "A",
});
const soda = await counter.json<{ item: { id: string } }>("POST", API_ROUTES.counterMenu, {
  actionId: "bench-soda",
  name: "汽水",
  price: 40,
  kitchen: "B",
});
const kitchenA = await loginStaff(env, "kitchen_a");
const kitchenB = await loginStaff(env, "kitchen_b");

const timings = new Map<string, number[]>();
async function timed<T>(step: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await run();
  const list = timings.get(step) ?? [];
  list.push(performance.now() - start);
  timings.set(step, list);
  return result;
}

let failures = 0;
const started = performance.now();
for (let i = 0; i < total; i++) {
  env.advanceBy(1_100);
  const customer = env.createClient();
  const order = await timed("order", () =>
    customer.json<{ order: { id: string } }>(
      "POST",
      API_ROUTES.orders,
      {
        actionId: `o${i}`,
        items: [
          { menuItemId: meat.body.item.id, qty: 1, expectedUnitPrice: 80 },
          { menuItemId: soda.body.item.id, qty: 2, expectedUnitPrice: 40 },
        ],
      },
      { headers: { "cf-connecting-ip": `10.${(i >> 8) & 255}.${i & 255}.1` } },
    ),
  );
  if (order.status !== 201) {
    failures += 1;
    continue;
  }
  const id = order.body.order.id;
  const steps = [
    await timed("pay", () => counter.json("POST", `/api/counter/orders/${id}/pay`, { actionId: `p${i}` })),
    await timed("kitchen", () => kitchenA.json("POST", `/api/kitchen/orders/${id}/complete`, { actionId: `ka${i}` })),
    await timed("kitchen", () => kitchenB.json("POST", `/api/kitchen/orders/${id}/complete`, { actionId: `kb${i}` })),
    await timed("confirm", () => counter.json("POST", `/api/counter/orders/${id}/confirm`, { actionId: `c${i}` })),
    await timed("complete", () => counter.json("POST", `/api/counter/orders/${id}/complete`, { actionId: `d${i}` })),
  ];
  failures += steps.filter((res) => res.status !== 200).length;
  if (i % 10 === 0) {
    await timed("counter list", () => counter.json("GET", API_ROUTES.counterOrders));
    await timed("board", () => customer.json("GET", API_ROUTES.board));
  }
}
const seconds = (performance.now() - started) / 1000;

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}
function mean(values: readonly number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
}

console.log(`${total} orders in ${seconds.toFixed(2)} s, ${failures} failed requests`);
console.log("step          p50 ms  p95 ms  p99 ms  first tenth  last tenth");
for (const [step, values] of timings) {
  const tenth = Math.max(1, Math.floor(values.length / 10));
  console.log(
    [
      step.padEnd(12),
      percentile(values, 0.5).toFixed(2).padStart(7),
      percentile(values, 0.95).toFixed(2).padStart(7),
      percentile(values, 0.99).toFixed(2).padStart(7),
      mean(values.slice(0, tenth)).toFixed(2).padStart(12),
      mean(values.slice(-tenth)).toFixed(2).padStart(11),
    ].join(" "),
  );
}

const pages = env.db.prepare("PRAGMA page_count").get() as { page_count: number };
const pageSize = env.db.prepare("PRAGMA page_size").get() as { page_size: number };
console.log(`SQLite size ${((pages.page_count * pageSize.page_size) / 1024 / 1024).toFixed(2)} MB`);
for (const [table, column] of [
  ["orders", "data"],
  ["idempotency", "record"],
  ["audit_log", "details"],
  ["events", "summary"],
] as const) {
  const row = env.db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(${column})), 0) AS bytes FROM ${table}`).get() as {
    n: number;
    bytes: number;
  };
  console.log(`  ${table.padEnd(12)} ${String(row.n).padStart(6)} rows  ${(row.bytes / 1024 / 1024).toFixed(2)} MB`);
}
const admin = await loginStaff(env, "admin");
const report = await admin.rawRequest("GET", API_ROUTES.adminReport);
const reportText = await report.text();
const counterList = await (await counter.rawRequest("GET", API_ROUTES.counterOrders)).text();
console.log(`admin report ${(reportText.length / 1024).toFixed(0)} KB, counter list ${(counterList.length / 1024).toFixed(0)} KB`);
const paid = (JSON.parse(reportText) as AdminReportResponse).report.paidTotal;
console.log(`paid total ${paid} (expected ${(total - failures) * 160})`);
