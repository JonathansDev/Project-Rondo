import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as entry from "../worker/src/index.ts";
import { OrderHub } from "../worker/src/order-hub.ts";

// The Workers runtime refuses to start when the main module exports anything
// other than handlers and Durable Object classes ("Incorrect type for map entry").
describe("worker main module", () => {
  it("exports only the default handler and the OrderHub Durable Object", () => {
    assert.deepEqual(Object.keys(entry).sort(), ["OrderHub", "default"]);
    assert.equal(entry.OrderHub, OrderHub);
    assert.equal(typeof entry.default.fetch, "function");
  });
});
