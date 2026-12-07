// One-off test of the automatic recall order on the demo customer. Guarded; replaced by a stub afterwards.
import { createRecallOrder, orderPdf } from "../_shared/recall-order.ts";
const GUARD = "t5Yh8Nj2Mk6Lo9Pq3Rs7Uv1W";
Deno.serve(async (req) => {
  if (req.headers.get("x-setup-key") !== GUARD) return new Response("gone", { status: 410 });
  try {
    const b = await req.json().catch(() => ({}));
    const kase = b.hv ? { odoo_partner_id: 173, product: "Belinus Energywall HV", modules: 5, capacity_kwh: 17.8, inverter: "Solis hybride omvormer 3-fase 10 kW", invoice_number: "TEST", disconnected_at: "2026-11-02" }
                      : { odoo_partner_id: 173, product: "Belinus Energywall LV", modules: 2, capacity_kwh: 10.24, inverter: "Solis hybride omvormer 1-fase 5 kW", invoice_number: "TEST", disconnected_at: "2026-11-02" };
    const o = await createRecallOrder({ kase, choice: b.choice === "sodium" ? "sodium" : "lfp", code: "EW-2026-01", ref: String(b.ref || "TEST0001"), partnerId: 173 });
    const old = await orderPdf(2);
    const pdf = await orderPdf(o.id);
    return new Response(JSON.stringify({ ok: true, order: o, existing_order_pdf_bytes: old?.length ?? null, new_order_pdf_bytes: pdf?.length ?? null }), { headers: { "content-type": "application/json" } });
  } catch (e) { return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), { status: 500, headers: { "content-type": "application/json" } }); }
});
