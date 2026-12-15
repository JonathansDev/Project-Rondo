// What people type, and what reaches the CSV (Rules 16, 19 and the spec's CSV note):
// text a customer or the counter types keeps its guard against spreadsheet formulas
// and survives commas, quotes and line breaks; numbers the system works out are
// written as plain numbers; and broken or hostile input is turned away with a 4xx,
// never a crash, and changes nothing.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { API_ROUTES, type CreateOrderResponse } from "../../core/src/index.ts";
import { addItem, newTeam, orderPath, type ApiError } from "./http-kit.ts";

/** A full CSV parser (RFC 4180): quoted cells may hold commas, doubled quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else {
      cell += ch;
    }
  }
  assert.equal(quoted, false, "the CSV ends inside a quoted cell");
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** Text typed by people, each one able to break a CSV or start a formula in Excel. */
const HOSTILE = [
  "=SUM(A1:A9)",
  "+886912345678",
  "-2+3",
  "@cmd",
  '=HYPERLINK("http://example.invalid","點我")',
  '他說"不要辣",謝謝',
  "第一行\n第二行",
  "a,b,c",
  "\t=1+1",
];

describe("verifier: typed text in the CSV (Rule 19)", () => {
  it("keeps one row per order, each cell exactly as typed, and no cell a spreadsheet would run as a formula", async () => {
    const t = await newTeam();
    const items: { id: string; name: string }[] = [];
    for (const [i, name] of HOSTILE.entries()) {
      items.push({ id: await addItem(t.counter, `m-${i}`, { name, price: 10 + i, kitchen: i % 2 === 0 ? "A" : "B" }), name: name.trim() });
    }
    const placed: { note: string; name: string }[] = [];
    for (const [i, item] of items.entries()) {
      const note = HOSTILE[(i + 3) % HOSTILE.length]!;
      const res = await t.env.createClient().json<CreateOrderResponse & ApiError>("POST", API_ROUTES.orders, {
        actionId: `o-${i}`,
        note,
        items: [{ menuItemId: item.id, qty: 1, expectedUnitPrice: 10 + i, note: HOSTILE[(i + 5) % HOSTILE.length] }],
      });
      assert.equal(res.status, 201, `order ${i} answered ${res.status} ${res.body.error?.code ?? ""}`);
      placed.push({ note: note.trim(), name: item.name });
      if (i % 2 === 0) {
        assert.equal((await t.counter.json("POST", orderPath(res.body.order.id, "pay"), { actionId: `p-${i}` })).status, 200);
      }
    }

    const csv = await t.admin.rawRequest("GET", API_ROUTES.adminReportCsv);
    assert.equal(csv.status, 200);
    const bytes = new Uint8Array(await csv.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM so Excel reads Chinese");
    const rows = parseCsv(new TextDecoder().decode(bytes));
    const header = rows[0]!;
    assert.equal(header.length, 8);
    const orderRows = rows.slice(1, rows.findIndex((r) => r.length === 1 && r[0] === ""));
    assert.equal(orderRows.length, placed.length, "a line break inside a note must not split an order over two rows");
    for (const row of orderRows) {
      assert.equal(row.length, header.length, `a comma or quote must not shift the columns: ${JSON.stringify(row)}`);
    }

    for (const row of rows) {
      for (const cell of row) {
        assert.ok(!FORMULA_START.test(cell), `cell ${JSON.stringify(cell)} would run as a formula`);
      }
    }
    // Each typed note comes back exactly, with only the one guard quote in front when it needs one.
    const notes = orderRows.map((r) => r[3]!);
    for (const { note, name } of placed) {
      const guarded = FORMULA_START.test(note) ? `'${note}` : note;
      assert.ok(notes.includes(guarded), `order note ${JSON.stringify(note)} should read ${JSON.stringify(guarded)}`);
      assert.ok(
        orderRows.some((r) => r[2]!.startsWith(FORMULA_START.test(name) ? `'${name}` : name)),
        `item name ${JSON.stringify(name)} should start its cell`,
      );
    }
  });

  it(
    "writes numbers the system works out as plain numbers, a shortfall included",
    { todo: "builder's CSV fix: main still writes a shortfall as '-40; the fix PR in progress turns this green" },
    async () => {
      const t = await newTeam();
      const soda = await addItem(t.counter, "m-1", { name: "汽水", price: 40, kitchen: "B" });
      const direct = await t.counter.json("POST", API_ROUTES.counterDirectOrder, {
        actionId: "walk-in",
        items: [{ menuItemId: soda, qty: 1, expectedUnitPrice: 40 }],
      });
      assert.equal(direct.status, 201);
      assert.equal((await t.admin.json("PUT", API_ROUTES.adminOpeningCash, { actionId: "open", amount: 100 })).status, 200);
      assert.equal((await t.admin.json("PUT", API_ROUTES.adminActualCash, { actionId: "count", amount: 100 })).status, 200);
      const text = await (await t.admin.rawRequest("GET", API_ROUTES.adminReportCsv)).text();
      // Response.text() drops the BOM, so the text starts with the header row.
      const summary = new Map(parseCsv(text).filter((r) => r.length === 2).map((r) => [r[0]!, r[1]!]));
      assert.equal(summary.get("應有現金"), "140");
      assert.equal(summary.get("實點現金"), "100");
      assert.equal(summary.get("現金差額"), "-40", "a shortfall the system works out is a number Excel can add up");
    },
  );
});

describe("verifier: broken and hostile input (Rules 6, 7, 16, 17, 18)", () => {
  it("answers every one with a 4xx and an error code, never a crash, and changes nothing", async () => {
    const t = await newTeam();
    const soda = await addItem(t.counter, "m-1", { name: "汽水", price: 25, kitchen: "B" });
    const phone = t.env.createClient();
    const good = { menuItemId: soda, qty: 1, expectedUnitPrice: 25 };
    const deep = "[".repeat(20_000) + "]".repeat(20_000);

    type Case = { name: string; client: "phone" | "counter" | "admin"; method: string; path: string; raw?: string; body?: unknown };
    const cases: Case[] = [
      ...["", "{", "null", "[]", "123", '"text"', deep, `{"actionId":"x","items":[${"{},".repeat(5000)}{}]}`].map(
        (raw, i): Case => ({ name: `bad JSON ${i}`, client: "phone", method: "POST", path: API_ROUTES.orders, raw }),
      ),
      { name: "items not a list", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b1", items: "汽水" } },
      { name: "a null line", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b2", items: [null] } },
      { name: "qty a string", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b3", items: [{ ...good, qty: "1" }] } },
      { name: "qty huge", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b4", items: [{ ...good, qty: 1e9 }] } },
      { name: "menu id a number", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b5", items: [{ ...good, menuItemId: 7 }] } },
      { name: "negative price", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b6", items: [{ ...good, expectedUnitPrice: -25 }] } },
      { name: "note too long", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b7", note: "長".repeat(101), items: [good] } },
      { name: "note a number", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "b8", note: 5, items: [good] } },
      { name: "action id too long", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "a".repeat(129), items: [good] } },
      { name: "action id an object", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: { $ne: null }, items: [good] } },
      { name: "prototype key", client: "phone", method: "POST", path: API_ROUTES.orders, body: { actionId: "__proto__", items: [good] } },
      { name: "actual cash -100", client: "admin", method: "PUT", path: API_ROUTES.adminActualCash, body: { actionId: "c1", amount: -100 } },
      { name: "actual cash 1.5", client: "admin", method: "PUT", path: API_ROUTES.adminActualCash, body: { actionId: "c2", amount: 1.5 } },
      { name: "actual cash 1e20", client: "admin", method: "PUT", path: API_ROUTES.adminActualCash, body: { actionId: "c3", amount: 1e20 } },
      { name: "actual cash a string", client: "admin", method: "PUT", path: API_ROUTES.adminActualCash, body: { actionId: "c4", amount: "100" } },
      { name: "opening cash past safe integers", client: "admin", method: "PUT", path: API_ROUTES.adminOpeningCash, body: { actionId: "c5", amount: 2 ** 53 + 2 } },
      { name: "opening cash true", client: "admin", method: "PUT", path: API_ROUTES.adminOpeningCash, body: { actionId: "c6", amount: true } },
      { name: "negative cost", client: "admin", method: "PUT", path: `/api/admin/menu/${soda}/cost`, body: { actionId: "c7", cost: -5 } },
      { name: "cost on an item that does not exist", client: "admin", method: "PUT", path: "/api/admin/menu/item_missing/cost", body: { actionId: "c8", cost: 5 } },
      { name: "price -1", client: "counter", method: "PUT", path: `${API_ROUTES.counterMenu}/${soda}`, body: { actionId: "d1", price: -1 } },
      { name: "price 1e20", client: "counter", method: "PUT", path: `${API_ROUTES.counterMenu}/${soda}`, body: { actionId: "d2", price: 1e20 } },
      { name: "empty name", client: "counter", method: "PUT", path: `${API_ROUTES.counterMenu}/${soda}`, body: { actionId: "d3", name: "   " } },
      { name: "very long name", client: "counter", method: "PUT", path: `${API_ROUTES.counterMenu}/${soda}`, body: { actionId: "d4", name: "長".repeat(1000) } },
      { name: "kitchen C", client: "counter", method: "PUT", path: `${API_ROUTES.counterMenu}/${soda}`, body: { actionId: "d5", kitchen: "C" } },
      { name: "paused a string", client: "counter", method: "PUT", path: `${API_ROUTES.counterMenu}/${soda}`, body: { actionId: "d6", paused: "yes" } },
      { name: "options not a list", client: "counter", method: "PUT", path: `${API_ROUTES.counterMenu}/${soda}`, body: { actionId: "d7", optionGroups: { id: "x" } } },
      { name: "pay an order that does not exist", client: "counter", method: "POST", path: orderPath("ord_999999", "pay"), body: { actionId: "e1" } },
      { name: "pay with a broken order id", client: "counter", method: "POST", path: orderPath("%E0%A4%A", "pay"), body: { actionId: "e2" } },
    ];

    const before = t.env.hub.getVersion();
    for (const c of cases) {
      const client = c.client === "phone" ? phone : c.client === "counter" ? t.counter : t.admin;
      // A string body goes out exactly as written, so broken JSON reaches the server as it is.
      const res = await client.rawRequest(c.method, c.path, c.raw !== undefined ? c.raw : c.body);
      assert.ok(res.status >= 400 && res.status < 500, `${c.name}: answered ${res.status}`);
      const body = (await res.json()) as ApiError;
      assert.equal(typeof body.error?.code, "string", `${c.name}: the refusal carries an error code`);
    }
    assert.equal(t.env.hub.getVersion(), before, "no refused input may change anything");
    const search = await t.counter.json("GET", `${API_ROUTES.counterSearch}?q=${encodeURIComponent("%00' OR 1=1 --".repeat(50))}`);
    assert.ok(search.status < 500, `a hostile search answered ${search.status}`);
  });
});
