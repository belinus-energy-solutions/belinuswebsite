// One-off test of the OB order numbering on the demo customer (partner 173). Guarded; replaced by a stub afterwards.
import { createRecallOrder, nextOrderNumber, orderPdf } from "../_shared/recall-order.ts";
const oe = (n: string) => (Deno.env.get("BEL_ODOO_API_KEY") ? Deno.env.get("BEL_" + n) : Deno.env.get(n));
const ODOO = (oe("ODOO_URL") || "https://van-beirs-consult-bv1.odoo.com").replace(/\/$/, ""), DB = oe("ODOO_DB") || "van-beirs-consult-bv1";
const UID = Number(oe("ODOO_UID") || 2), COMPANY = Number(oe("ODOO_COMPANY_ID") || 3), KEY = oe("ODOO_API_KEY") || "";
async function rpc(model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}): Promise<any> {
  const r = await (await fetch(`${ODOO}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "call", id: 1, params: { service: "object", method: "execute_kw", args: [DB, UID, KEY, model, method, args, { ...kw, context: { allowed_company_ids: [COMPANY], disable_cancel_warning: true } }] } }) })).json();
  if (r.error) throw new Error(r.error?.data?.message || r.error?.message);
  return r.result;
}
Deno.serve(async (req) => {
  if (req.headers.get("x-setup-key") !== "m2Kd8Qs5Wx1Zr7Tv4Yb9Nc3H") return new Response("gone", { status: 410 });
  const out: Record<string, unknown> = {};
  try {
    const b = await req.json().catch(() => ({}));
    if (b.peek) return Response.json({ ok: true, next: await nextOrderNumber() });
    const kase = { odoo_partner_id: 173, product: "Belinus Energywall HV", modules: 5, capacity_kwh: 17.8, inverter: "Solis hybride omvormer 3-fase 10 kW", invoice_number: "TEST", disconnected_at: "2026-11-02" };
    const so = await createRecallOrder({ kase, choice: "sodium", code: "EW-2026-01", ref: "OBTEST01", partnerId: 173 });
    out.order = so;
    const pdf = await orderPdf(so.id, 45000);
    out.order_pdf_bytes = pdf?.length ?? null;
    // clean up: cancel the test order and give its number back
    await rpc("sale.order", "action_cancel", [[so.id]]);
    await rpc("sale.order", "write", [[so.id], { name: "TEST-" + so.name, client_order_ref: "TEST terugroeping (geannuleerd)" }]);
    const [after] = await rpc("sale.order", "read", [[so.id], ["name", "state"]]);
    out.after = after; out.next_after_cleanup = await nextOrderNumber();
    return Response.json({ ok: true, ...out });
  } catch (e) { return Response.json({ ok: false, error: (e as Error).message, ...out }, { status: 500 }); }
});
