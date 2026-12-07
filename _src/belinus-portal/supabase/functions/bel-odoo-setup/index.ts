// One-off (7 December 2026): delete the test order of the demo partner in Odoo, and send portal invitations through bel-customers.
// Guarded; replaced by a stub afterwards.
const oe = (n: string) => (Deno.env.get("BEL_ODOO_API_KEY") ? Deno.env.get("BEL_" + n) : Deno.env.get(n));
const ODOO = (oe("ODOO_URL") || "https://van-beirs-consult-bv1.odoo.com").replace(/\/$/, ""), DB = oe("ODOO_DB") || "van-beirs-consult-bv1";
const UID = Number(oe("ODOO_UID") || 2), COMPANY = Number(oe("ODOO_COMPANY_ID") || 3), KEY = oe("ODOO_API_KEY") || "";
async function rpc(model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}): Promise<any> {
  const r = await (await fetch(`${ODOO}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "call", id: 1, params: { service: "object", method: "execute_kw", args: [DB, UID, KEY, model, method, args, { ...kw, context: { allowed_company_ids: [COMPANY], disable_cancel_warning: true } }] } }) })).json();
  if (r.error) throw new Error(r.error?.data?.message || r.error?.message);
  return r.result;
}
Deno.serve(async (req) => {
  if (req.headers.get("x-setup-key") !== "z5Xc1Vb8Nm4Lk7Jh2Gf9Ds6A") return new Response("gone", { status: 410 });
  const out: Record<string, unknown> = {};
  try {
    const b = await req.json().catch(() => ({}));
    if (b.step === "delete_order") {
      const orders = await rpc("sale.order", "search_read", [[["id", "=", 216], ["name", "=", "OB-00129"], ["partner_id", "=", 173], ["company_id", "=", COMPANY]]], { fields: ["name", "state", "picking_ids", "invoice_ids"] });
      if (!orders.length) return Response.json({ ok: true, note: "order not found (already deleted?)" });
      if (orders[0].invoice_ids.length) throw new Error("order has invoices");
      if (orders[0].state !== "cancel") await rpc("sale.order", "action_cancel", [[216]]);
      const picks = orders[0].picking_ids.length ? await rpc("stock.picking", "search_read", [[["id", "in", orders[0].picking_ids], ["state", "=", "cancel"]]], { fields: ["name"] }) : [];
      try { if (picks.length) await rpc("stock.picking", "unlink", [picks.map((p: any) => p.id)]); out.deliveries_deleted = picks.map((p: any) => p.name); } catch (e) { out.deliveries_error = (e as Error).message; }
      await rpc("sale.order", "unlink", [[216]]);
      out.left = await rpc("sale.order", "search_read", [[["partner_id", "=", 173], ["company_id", "=", COMPANY]]], { fields: ["name", "state"] });
      const ob = await rpc("sale.order", "search_read", [[["company_id", "=", COMPANY], ["name", "=like", "O_-%"]]], { fields: ["name"], order: "id desc", limit: 3 });
      out.latest_numbers = ob.map((o: any) => o.name);
      return Response.json({ ok: true, ...out });
    }
    if (b.step === "invite") {
      const results: unknown[] = [];
      for (const pid of (Array.isArray(b.partners) ? b.partners : []).map(Number).filter(Boolean)) {
        const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/bel-customers`, { method: "POST", headers: { "content-type": "application/json", "x-bel-internal": Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "" }, body: JSON.stringify({ action: "invite", partner_id: pid }) });
        results.push({ partner: pid, status: r.status, body: await r.json().catch(() => ({})) });
      }
      return Response.json({ ok: true, results });
    }
    return Response.json({ ok: false, error: "no-step" }, { status: 400 });
  } catch (e) { return Response.json({ ok: false, error: (e as Error).message, ...out }, { status: 500 }); }
});
