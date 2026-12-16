import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const migration = readFileSync("supabase/migrations/20261216000000_kds_dashboard_access.sql", "utf8");
const storeA = "10000000-0000-0000-0000-000000000001";
const storeB = "10000000-0000-0000-0000-000000000002";
const storeC = "10000000-0000-0000-0000-000000000003";
const kitchen = "20000000-0000-0000-0000-000000000001";
const manager = "20000000-0000-0000-0000-000000000002";
const setStatus = "SELECT public.kds_app_set_item_status($1, $2, 'receipt-1', 0, $3, $4) AS item";
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  `);
  await db.exec(readFileSync("supabase/schema.sql", "utf8"));
  await db.exec(migration);
  await db.exec(`
    INSERT INTO public.stores (id, name, time_zone, utc_offset) VALUES
      ('${storeA}', 'Jatinangor', 'Asia/Jakarta', '+07:00'),
      ('${storeB}', 'Tanjung Satu', 'Asia/Makassar', '+08:00'),
      ('${storeC}', 'Unassigned', 'Asia/Jakarta', '+07:00');
    INSERT INTO public.app_users (id, username, normalized_username, password_hash, role, kitchen_store_ids) VALUES
      ('${kitchen}', 'sarkopkitchen', 'sarkopkitchen', 'fixture', 'kitchen', ARRAY['${storeA}', '${storeB}']::uuid[]),
      ('${manager}', 'manager', 'manager', 'fixture', 'manager', '{}');
    INSERT INTO public.pos_transactions (store_id, transaction_code, receipt_number, business_date, business_hour, occurred_at)
    SELECT id, 'receipt-1', 1, '2026-12-16', 10, '2026-12-16T03:00:00Z' FROM public.stores;
    INSERT INTO public.pos_transaction_items (store_id, transaction_code, line_number, item_code, item_name, quantity)
    SELECT id, 'receipt-1', 0, 'coffee', name, 1 FROM public.stores;
    SET ROLE service_role;
  `);
}, 15000);

afterAll(async () => { await db?.close(); });

describe("Spark KDS database permissions", () => {
  it("returns only assigned active stores and their orders", async () => {
    expect((await db.query("SELECT id FROM public.kds_app_stores($1)", [kitchen])).rows)
      .toEqual([{ id: storeA }, { id: storeB }]);
    expect((await db.query("SELECT id FROM public.kds_app_stores($1)", [manager])).rows).toEqual([]);
    const listOrders = "SELECT public.kds_app_orders($1, $2, '2026-12-16', 50, 0) AS result";
    expect((await db.query(listOrders, [kitchen, storeA])).rows[0]).toMatchObject({ result: {
      store_id: storeA,
      orders: [{ transaction_code: "receipt-1", items: [{ item_name: "Jatinangor", status: "pending" }] }],
    } });
    await expect(db.query(listOrders, [kitchen, storeC])).rejects.toThrow("Store access denied");
    await expect(db.query(listOrders, [manager, storeA])).rejects.toThrow("Store access denied");
    await expect(db.query(setStatus, [kitchen, storeC, "pending", "ready"])).rejects.toThrow("Store access denied");
    await expect(db.query("SELECT * FROM public.kds_app_item_history($1, $2, 'receipt-1', 0, 50, 0)", [kitchen, storeC]))
      .rejects.toThrow("Store access denied");
  });

  it("writes the status and history together, handling a retry and a stale update", async () => {
    const completed = await db.query(setStatus, [kitchen, storeA, "pending", "done"]);
    expect(completed.rows[0]).toMatchObject({ item: { status: "done", done_at: expect.any(String) } });
    expect((await db.query(setStatus, [kitchen, storeA, "pending", "done"])).rows).toEqual(completed.rows);
    await expect(db.query(setStatus, [kitchen, storeA, "pending", "ready"])).rejects.toMatchObject({ code: "PT409" });
    expect((await db.query(
      "SELECT from_status, to_status FROM public.kds_app_item_history($1, $2, 'receipt-1', 0, 50, 0)", [kitchen, storeA],
    )).rows).toEqual([{ from_status: "pending", to_status: "done" }]);
    expect((await db.query(setStatus, [kitchen, storeA, "done", "preparing"])).rows[0])
      .toMatchObject({ item: { status: "preparing", done_at: null } });
  });

  it("rolls back an item update if its history write fails", async () => {
    await db.exec(`RESET ROLE;
      ALTER TABLE public.pos_item_status_events ADD CONSTRAINT test_history_failure CHECK (to_status <> 'ready');
      SET ROLE service_role;`);
    try {
      await expect(db.query(setStatus, [kitchen, storeB, "pending", "ready"])).rejects.toMatchObject({ code: "23514" });
      expect((await db.query("SELECT status FROM public.pos_transaction_items WHERE store_id = $1", [storeB])).rows)
        .toEqual([{ status: "pending" }]);
    } finally {
      await db.exec("RESET ROLE; ALTER TABLE public.pos_item_status_events DROP CONSTRAINT test_history_failure; SET ROLE service_role;");
    }
  });

  it("applies revocations and keeps direct Supabase client roles out", async () => {
    await db.exec(`RESET ROLE; UPDATE public.stores SET active = false WHERE id = '${storeB}'; SET ROLE service_role;`);
    try {
      expect((await db.query("SELECT id FROM public.kds_app_stores($1)", [kitchen])).rows).toEqual([{ id: storeA }]);
      await expect(db.query(setStatus, [kitchen, storeB, "pending", "ready"])).rejects.toThrow("Store access denied");
      await db.exec(`RESET ROLE; UPDATE public.app_users SET active = false WHERE id = '${kitchen}'; SET ROLE service_role;`);
      await expect(db.query(setStatus, [kitchen, storeA, "preparing", "ready"])).rejects.toThrow("Store access denied");
      await db.exec("RESET ROLE; SET ROLE authenticated;");
      await expect(db.query("SELECT id FROM public.kds_app_stores($1)", [kitchen])).rejects.toThrow("permission denied");
      await expect(db.query("SELECT * FROM public.pos_item_status_events")).rejects.toThrow("permission denied");
    } finally {
      await db.exec(`RESET ROLE; UPDATE public.stores SET active = true WHERE id = '${storeB}';
        UPDATE public.app_users SET active = true WHERE id = '${kitchen}'; SET ROLE service_role;`);
    }
  });
});
