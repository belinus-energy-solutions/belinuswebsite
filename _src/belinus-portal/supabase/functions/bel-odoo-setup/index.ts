// One-off: set the contact address of the demo partner (173) in Odoo and send it the portal invitation through bel-customers.
// Guarded; replaced by a stub afterwards.
const oe = (n: string) => (Deno.env.get("BEL_ODOO_API_KEY") ? Deno.env.get("BEL_" + n) : Deno.env.get(n));
const ODOO = (oe("ODOO_URL") || "https://van-beirs-consult-bv1.odoo.com").replace(/\/$/, ""), DB = oe("ODOO_DB") || "van-beirs-consult-bv1";
const UID = Number(oe("ODOO_UID") || 2), COMPANY = Number(oe("ODOO_COMPANY_ID") || 3), KEY = oe("ODOO_API_KEY") || "";
async function rpc(model: string, method: string, args: unknown[]): Promise<any> {
  const r = await (await fetch(`${ODOO}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "call", id: 1, params: { service: "object", method: "execute_kw", args: [DB, UID, KEY, model, method, args, { context: { allowed_company_ids: [COMPANY] } }] } }) })).json();
  if (r.error) throw new Error(r.error?.data?.message || r.error?.message);
  return r.result;
}
Deno.serve(async (req) => {
  if (req.headers.get("x-setup-key") !== "p3Lz8Xw5Vn2Qc7Gd4Fs9Hj6K") return new Response("gone", { status: 410 });
  const out: Record<string, unknown> = {};
  try {
    const b = await req.json().catch(() => ({}));
    const addr = String(b.addr || "").toLowerCase();
    if (!/^\S+\.[a-z]+$/.test(addr)) throw new Error("addr-required");
    const [before] = await rpc("res.partner", "read", [[173], ["name", "email"]]);
    out.odoo_before = before.email;
    if (String(before.email || "").toLowerCase() !== addr) await rpc("res.partner", "write", [[173], { email: addr }]);
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/bel-customers`, { method: "POST", headers: { "content-type": "application/json", "x-bel-internal": Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "" }, body: JSON.stringify({ action: "invite", partner_id: 173 }) });
    out.invite_status = r.status; out.invite = await r.json().catch(() => ({}));
    return Response.json({ ok: r.ok, ...out });
  } catch (e) { return Response.json({ ok: false, error: (e as Error).message, ...out }, { status: 500 }); }
});
