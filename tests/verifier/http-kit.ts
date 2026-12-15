// Shared set-up for the verifier's HTTP tests: a signed-in staff team, a small menu,
// and a restart of the order hub on the same database.
import assert from "node:assert/strict";
import { API_ROUTES, type CounterMenuMutationResponse } from "../../core/src/index.ts";
import { MemorySocketRegistry, RondoHub, createWorkerApp, nodeSqlite } from "../../worker/src/app.ts";
import { TEST_SECRETS, completeFirstSetup, createTestEnv, loginStaff, type TestClient, type TestEnv } from "../helpers/harness.ts";

export type ApiError = { error?: { code: string } };

export interface Team {
  readonly env: TestEnv;
  readonly counter: TestClient;
  readonly kitchens: { readonly A: TestClient; readonly B: TestClient };
  readonly admin: TestClient;
}

export async function newTeam(): Promise<Team> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  return {
    env,
    counter,
    kitchens: { A: await loginStaff(env, "kitchen_a"), B: await loginStaff(env, "kitchen_b") },
    admin: await loginStaff(env, "admin"),
  };
}

export async function addItem(
  counter: TestClient,
  actionId: string,
  item: { name: string; price: number; kitchen: "A" | "B"; optionGroups?: unknown[] },
): Promise<string> {
  const res = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, { actionId, ...item });
  assert.equal(res.status, 201, `menu item ${item.name} should be created`);
  return res.body.item.id;
}

/**
 * A fresh order hub on the same SQLite database, as when Cloudflare puts the
 * Durable Object to sleep and wakes it. Only what was written to the database
 * survives; every client keeps its cookies and talks to the new hub.
 */
export function restartHub(env: TestEnv): void {
  const sockets = new MemorySocketRegistry();
  const hub = new RondoHub({ storage: nodeSqlite(env.db), secrets: TEST_SECRETS, sockets, now: () => env.getNow() });
  const writable = env as { -readonly [K in keyof TestEnv]: TestEnv[K] };
  writable.sockets = sockets;
  writable.hub = hub;
  writable.app = createWorkerApp(hub);
}

export function orderPath(id: string, step: string): string {
  return `/api/counter/orders/${encodeURIComponent(id)}/${step}`;
}

export function kitchenPath(id: string): string {
  return `/api/kitchen/orders/${encodeURIComponent(id)}/complete`;
}
