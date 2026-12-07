// After a recall agreement is signed: a confirmed sales order in Odoo (Belinus Energy BV) for the hardware the customer chose,
// every line at EUR 0. The order then shows in the portal under "Bestellingen en leveringen" (bel-odoo reads Odoo live) and the PDF
// service renders the order confirmation in the Belinus template. Safe to call twice: one order per recall notice.
const oe = (n: string) => (Deno.env.get("BEL_ODOO_API_KEY") ? Deno.env.get("BEL_" + n) : Deno.env.get(n));
const ODOO = (oe("ODOO_URL") || "https://van-beirs-consult-bv1.odoo.com").replace(/\/$/, ""), DB = oe("ODOO_DB") || "van-beirs-consult-bv1";
const UID = Number(oe("ODOO_UID") || 2), COMPANY = Number(oe("ODOO_COMPANY_ID") || 3), KEY = oe("ODOO_API_KEY") || "";
const PDF_SERVICE = (Deno.env.get("PDF_SERVICE_URL") || "https://mc-o3dciawlm0.bunny.run").replace(/\/$/, "");

async function rpc(model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}): Promise<any> {
  const r = await (await fetch(`${ODOO}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(30000), body: JSON.stringify({ jsonrpc: "2.0", method: "call", id: 1, params: { service: "object", method: "execute_kw", args: [DB, UID, KEY, model, method, args, { ...kw, context: { allowed_company_ids: [COMPANY], lang: "nl_BE", ...(kw.context as object || {}) } }] } }) })).json();
  if (r.error) throw new Error(r.error?.data?.message || r.error?.message);
  return r.result;
}
const nl = (n: number) => Number(n).toLocaleString("nl-BE", { maximumFractionDigits: 2 });

export type RecallCase = { odoo_partner_id: number; product: string; modules: number | null; capacity_kwh: number | null; inverter: string | null; invoice_number: string | null; disconnected_at: string | null };
type Line = { code: string; qty: number; name: string };

// The lines of the order, by internal reference of the Odoo product.
export function recallLines(k: RecallCase, choice: "lfp" | "sodium"): Line[] {
  const hv = /\bHV\b/i.test(k.product || ""), kwh = Number(k.capacity_kwh || 0), mods = Math.max(1, Number(k.modules || 1));
  const solis = k.inverter || (hv ? "Solis hybride omvormer 3-fase 10 kW" : "Solis hybride omvormer 1-fase 5 kW");
  const themis: Line = { code: "HRETHEMIS01", qty: 1, name: "belinus Themis energiebeheersysteem\nHome Smart System met Themis-app · geen vergoeding voor EMS-diensten · 15 jaar hardwaregarantie" };
  const bebat: Line = { code: hv ? "BEBATEWHV" : "BEBATEWLV", qty: mods, name: `Bebat – ophaling en recyclage van de oude batterijmodules\n${mods} modules ${hv ? "Energywall HV" : "Energywall LV"}` };
  if (choice === "lfp") {
    const battery: Line = hv
      ? { code: kwh < 16 ? "RCLLFPHV142" : "RCLLFPHV178", qty: 1, name: `Vervangende LFP-hoogspanningsbatterij – ${nl(kwh)} kWh of meer\nNieuwe batterij van een Belinus-partnerfabrikant · compatibel met uw ${solis} · 10 jaar fabrieksgarantie` }
      : { code: "RCLLFPLV512", qty: mods, name: `Vervangende LFP-batterijmodule – 5,12 kWh\n${mods} modules van 5,12 kWh, samen ${nl(kwh)} kWh · nieuwe modules van een Belinus-partnerfabrikant · geplaatst in uw bestaande Belinus-batterijkast · compatibel met uw ${solis} · 10 jaar fabrieksgarantie` };
    return [battery, themis,
      { code: "SRIRCL001", qty: 1, name: hv ? "Installatie en ingebruikname\nDemontage van de oude batterij, plaatsing en ingebruikname" : "Installatie en ingebruikname\nDemontage van de oude modules, plaatsing in de bestaande Belinus-batterijkast, ingebruikname" },
      bebat];
  }
  return [
    { code: "HRESEWH1001", qty: 1, name: `belinus Energywall H1 – natrium-ion\n1 kast, geconfigureerd voor ${nl(kwh)} kWh · lithiumvrije laagspanningsbatterij · 20 jaar fabrieksgarantie` },
    hv ? { code: "HRIPBS31001", qty: 1, name: "belinus Powerbox S3-10 – hybride SiC-omvormer\n3-fase · 10 kW · laagspanning · vervangt uw Solis-omvormer · 10 jaar fabrieksgarantie" }
       : { code: "HRIPBS1501", qty: 1, name: "belinus Powerbox S1-5 – hybride SiC-omvormer\n1-fase · 5 kW · laagspanning · vervangt uw Solis-omvormer · 10 jaar fabrieksgarantie" },
    themis,
    { code: "SRIRCL001", qty: 1, name: "Installatie en ingebruikname\nDemontage van de oude batterij en omvormer, plaatsing en ingebruikname" },
    { code: "SRIRCL002", qty: 1, name: `Terugname Solis-omvormer\n${solis} · door Belinus teruggenomen` },
    bebat];
}

// Belinus order numbers continue the existing series in Odoo (OB-00127, OC-00128 -> OB-00129, ...); Odoo's own sequence only
// hands out quotation numbers (QT...). Cancelled orders keep their number.
export async function nextOrderNumber(): Promise<string> {
  const rows = await rpc("sale.order", "search_read", [[["company_id", "=", COMPANY], ["name", "=like", "O_-%"]]], { fields: ["name"], context: { active_test: false } });
  const max = rows.reduce((m: number, o: any) => { const x = /^O[A-Z]-(\d+)$/.exec(o.name || ""); return x ? Math.max(m, Number(x[1])) : m; }, 0);
  if (!max) throw new Error("odoo-order-series-not-found");
  return "OB-" + String(max + 1).padStart(5, "0");
}

export async function createRecallOrder(o: { kase: RecallCase; choice: "lfp" | "sodium"; code: string; ref: string; partnerId?: number }): Promise<{ id: number; name: string }> {
  if (!KEY) throw new Error("odoo-not-configured");
  const clientRef = `Terugroeping ${o.code} – akkoord ${o.ref}`, partner = o.partnerId || o.kase.odoo_partner_id;
  const had = await rpc("sale.order", "search_read", [[["client_order_ref", "=", clientRef], ["partner_id", "=", partner], ["company_id", "=", COMPANY], ["state", "!=", "cancel"]]], { fields: ["name"], limit: 1 });
  if (had.length) return { id: had[0].id, name: had[0].name };
  const lines = recallLines(o.kase, o.choice);
  const prods = await rpc("product.product", "search_read", [[["default_code", "in", lines.map((l) => l.code)]]], { fields: ["default_code"] });
  const pid = new Map<string, number>(prods.map((p: any) => [p.default_code, p.id]));
  for (const l of lines) if (!pid.has(l.code)) throw new Error("odoo-product-missing " + l.code);
  const hv = /\bHV\b/i.test(o.kase.product || "");
  const note = [
    `Kosteloze vervanging in het kader van terugroeping ${o.code}, volgens het ondertekende akkoord ${o.ref} (keuze ${o.choice === "lfp" ? "1" : "2"}).`,
    `Vervangt: ${o.kase.product}${o.kase.capacity_kwh ? " " + nl(o.kase.capacity_kwh) + " kWh" : ""}${o.kase.invoice_number ? ", factuur " + o.kase.invoice_number : ""}.`,
    o.choice === "lfp" ? "Verwachte levering: binnen 30 werkdagen na ondertekening." : "Verwachte levering: vanaf het derde kwartaal van 2027.",
    !hv && o.choice === "lfp" ? "De nieuwe batterijmodules worden geplaatst in de bestaande Belinus-batterijkast." : "",
    "Vergoeding: € 50 per maand vanaf de loskoppeling tot de levering, per kwartaal via creditnota.",
  ].filter(Boolean).join("\n");
  // delivery date on the order: 30 working days after signing (choice 1) or the start of the third quarter of 2027 (choice 2)
  const due = new Date(); if (o.choice === "lfp") { let n = 30; while (n > 0) { due.setUTCDate(due.getUTCDate() + 1); const w = due.getUTCDay(); if (w !== 0 && w !== 6) n--; } }
  const commitment = o.choice === "lfp" ? due.toISOString().slice(0, 10) + " 12:00:00" : "2027-07-01 12:00:00";
  const id = await rpc("sale.order", "create", [{
    name: await nextOrderNumber(), commitment_date: commitment, partner_id: partner, company_id: COMPANY, client_order_ref: clientRef, note,
    order_line: lines.map((l) => [0, 0, { product_id: pid.get(l.code), name: l.name, product_uom_qty: l.qty, price_unit: 0 }]),
  }]);
  await rpc("sale.order", "action_confirm", [[id]], { context: { send_email: false, mail_notrack: true } });
  await rpc("sale.order", "message_post", [[id]], { body: `Automatisch aangemaakt door het Belinus-klantenportaal na ondertekening van het akkoord ${o.ref} (terugroeping ${o.code}).`, message_type: "comment", subtype_xmlid: "mail.mt_note" }).catch(() => {});
  const [so] = await rpc("sale.order", "read", [[id], ["name"]]);
  return { id, name: so.name };
}

// The order for a signed recall notice: looks up the case, creates the order once and stores its number on the notice.
// Never throws: signing must not fail because Odoo is unreachable (the desk mail then says the order is still to be made).
export async function orderForNotice(admin: any, o: { noticeId: string; choice: string; code: string; ref: string }): Promise<{ id: number; name: string } | null> {
  try {
    const { data: n } = await admin.from("bel_recall_notices").select("odoo_order_id, odoo_order_name").eq("id", o.noticeId).maybeSingle();
    if (n?.odoo_order_id) return { id: n.odoo_order_id, name: n.odoo_order_name || "" };
    const { data: kase } = await admin.from("bel_recall_cases").select("odoo_partner_id, product, modules, capacity_kwh, inverter, invoice_number, disconnected_at").eq("notice_id", o.noticeId).maybeSingle();
    if (!kase?.odoo_partner_id || (o.choice !== "lfp" && o.choice !== "sodium")) return null;
    const so = await createRecallOrder({ kase, choice: o.choice, code: o.code, ref: o.ref });
    await admin.from("bel_recall_notices").update({ odoo_order_id: so.id, odoo_order_name: so.name }).eq("id", o.noticeId);
    return so;
  } catch (e) { console.error("recall order", (e as Error).message); return null; }
}

// A document PDF in the Belinus template, from the PDF service (null when it is not available in time).
export const orderPdf = (orderId: number, ms = 60000) => docPdf("order", orderId, ms);
export async function docPdf(kind: "order" | "invoice", orderId: number, ms = 60000): Promise<Uint8Array | null> {
  try {
    const ts = Math.floor(Date.now() / 1000), enc = new TextEncoder();
    const k = await crypto.subtle.importKey("raw", enc.encode(KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`belinus-docs|${kind}:${orderId}|${ts}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const r = await fetch(`${PDF_SERVICE}/api/belinus-docs/pdf`, { method: "POST", headers: { "content-type": "application/json", "x-belinus-sig": `${ts}.${mac}` }, body: JSON.stringify({ kind, id: orderId }), signal: AbortSignal.timeout(ms) });
    if (!r.ok) { await r.body?.cancel().catch(() => {}); return null; }
    const b = new Uint8Array(await r.arrayBuffer());
    return new TextDecoder().decode(b.subarray(0, 5)) === "%PDF-" ? b : null;
  } catch { return null; }
}
