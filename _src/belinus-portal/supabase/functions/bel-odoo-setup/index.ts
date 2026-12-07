// One-off full-chain test on the demo customer (partner 173): agreement PDF -> signature certificate -> Belinus seal -> Odoo order
// (OB number) -> order confirmation PDF -> mail from the portal's sender address to the Belinus service desk only -> clean-up.
// Guarded; replaced by a stub afterwards.
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRecallOrder, nextOrderNumber, orderPdf } from "../_shared/recall-order.ts";
import { appendSignatureCertificate, buildAgreement, fmtDate } from "../_shared/recall-agreement.ts";
import { loadSeal, sealPdf } from "../_shared/seal.ts";
const oe = (n: string) => (Deno.env.get("BEL_ODOO_API_KEY") ? Deno.env.get("BEL_" + n) : Deno.env.get(n));
const ODOO = (oe("ODOO_URL") || "https://van-beirs-consult-bv1.odoo.com").replace(/\/$/, ""), DB = oe("ODOO_DB") || "van-beirs-consult-bv1";
const UID = Number(oe("ODOO_UID") || 2), COMPANY = Number(oe("ODOO_COMPANY_ID") || 3), KEY = oe("ODOO_API_KEY") || "";
async function rpc(model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}): Promise<any> {
  const r = await (await fetch(`${ODOO}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "call", id: 1, params: { service: "object", method: "execute_kw", args: [DB, UID, KEY, model, method, args, { ...kw, context: { allowed_company_ids: [COMPANY], disable_cancel_warning: true } }] } }) })).json();
  if (r.error) throw new Error(r.error?.data?.message || r.error?.message);
  return r.result;
}
const AT = String.fromCharCode(64);
const DESK = Deno.env.get("BELINUS_SUPPORT_INBOX") || "service" + AT + "belinus.com";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
// same sender, layout and Mailgun settings as the portal's own mails (bel-customers)
async function mail(to: string, subject: string, text: string, files: { name: string; bytes: Uint8Array }[]) {
  const key = Deno.env.get("MAILGUN_API_KEY"), domain = Deno.env.get("MAILGUN_DOMAIN");
  if (!key || !domain) return { ok: false, error: "mailgun-not-configured" };
  const from = Deno.env.get("BELINUS_MAIL_FROM") || "noreply" + AT + "belinus.com";
  const paras = text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;font:15px/1.6 Arial,sans-serif;color:#222830">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const html = `<div style="background:#F5F6F7;padding:28px 12px"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;border-top:3px solid #2EB9EA"><img src="https://belinus.com/assets/press/belinus-logo-blue.png" height="28" alt="belinus" style="display:block;height:28px;width:auto;border:0;margin:0 0 22px">${paras}<p style="margin:22px 0 0;font:12px/1.5 Arial,sans-serif;color:#7A828C">belinus energy B.V. · Frankrijklei 5, 2000 Antwerpen · BTW BE 1020 081 989</p></div></div>`;
  const f = new FormData();
  f.set("from", `Belinus <${from}>`); f.set("to", to); f.set("subject", subject); f.set("text", text); f.set("html", html);
  for (const x of files) f.append("attachment", new Blob([x.bytes], { type: "application/pdf" }), x.name);
  f.set("h:Reply-To", DESK); f.set("o:tracking", "no"); f.set("v:kind", "recall-test");
  const r = await fetch(`${(Deno.env.get("MAILGUN_API_BASE") || "https://api.eu.mailgun.net").replace(/\/$/, "")}/v3/${encodeURIComponent(domain)}/messages`, { method: "POST", headers: { Authorization: "Basic " + btoa("api:" + key) }, body: f });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, from, domain, to, id: j?.id || null, message: j?.message || null };
}
Deno.serve(async (req) => {
  if (req.headers.get("x-setup-key") !== "j6Hn2Bv9Cx4Zl7Kq1Wp5Rt8M") return new Response("gone", { status: 410 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: r } = await admin.from("bel_recalls").select("code, terms").eq("code", "EW-2026-01").maybeSingle();
  const seal = await loadSeal(admin);
  const runs: unknown[] = [];
  for (const c of [{ choice: "lfp" as const, hv: false, ref: "FULLLV01" }, { choice: "sodium" as const, hv: true, ref: "FULLHV02" }]) {
    const out: Record<string, unknown> = { case: `${c.hv ? "HV" : "LV"} keuze ${c.choice === "lfp" ? 1 : 2}` };
    let orderId = 0;
    try {
      if (!r?.terms || !seal) throw new Error("terms-or-seal-missing");
      const kase = c.hv ? { odoo_partner_id: 173, product: "Belinus Energywall HV", modules: 5, capacity_kwh: 17.8, inverter: "Solis hybride omvormer 3-fase 10 kW", invoice_number: "TEST", disconnected_at: "2026-11-02" }
                        : { odoo_partner_id: 173, product: "Belinus Energywall LV", modules: 2, capacity_kwh: 10.24, inverter: "Solis hybride omvormer 1-fase 5 kW", invoice_number: "TEST", disconnected_at: "2026-11-02" };
      const now = new Date().toISOString(), demo = "demo" + AT + "example.org";
      const agreement = await buildAgreement({ lang: "nl", code: r.code, choice: c.choice, terms: r.terms, ref: c.ref, date: fmtDate(now, "nl"),
        customer: { name: "Demo klant 1", company: null, street: "Teststraat 1", postal_code: "2000", city: "Antwerpen", email: demo },
        system: { product: kase.product, model: null, modules: kase.modules, capacity_kwh: kase.capacity_kwh, installed_at: "2025-03-01", invoice: "TEST", disconnected_at: kase.disconnected_at, hv: c.hv } } as any);
      out.agreement_bytes = agreement.length;
      const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (ch) => ch.charCodeAt(0));
      const withCert = await appendSignatureCertificate(agreement, { lang: "nl", code: r.code, ref: c.ref, name: "Demo klant 1", email: demo, signedAt: now, ip: "203.0.113.1", ua: "full-chain-test", sentTo: "d***" + AT + "example.org", sentAt: now, originalSha: await hex(agreement), png, termsVersion: (r.terms as any).version || "", termsAcceptedAt: now,
        events: [{ at: now, what: "Keuze gemaakt, algemene voorwaarden aanvaard, akkoord opgemaakt", detail: "" }, { at: now, what: "Code correct ingevoerd en akkoord ondertekend", detail: "203.0.113.1" }] } as any);
      const sealed = await sealPdf(withCert, "TEST - elektronisch ondertekend door Demo klant 1", seal);
      out.sealed_bytes = sealed.length; out.sealed_sha256 = await hex(sealed);
      const so = await createRecallOrder({ kase, choice: c.choice, code: r.code, ref: c.ref, partnerId: 173 });
      orderId = so.id; out.order = so.name;
      const pdf = await orderPdf(so.id, 45000);
      out.order_pdf_bytes = pdf?.length ?? null;
      const files = [{ name: `TEST Belinus ${r.code} ${c.ref} ondertekend.pdf`, bytes: sealed }];
      if (pdf) files.push({ name: `TEST Belinus orderbevestiging ${so.name}.pdf`, bytes: pdf });
      out.mail = await mail(DESK, `TEST Belinus terugroeping ${r.code}: ${out.case} (${so.name})`,
        `Dit is een TESTBERICHT van het Belinus-klantenportaal. Er is niets naar een klant verstuurd.\n\nBeste Demo klant 1,\n\nU ondertekende uw akkoord voor de terugroeping ${r.code}.\n\nUw orderbevestiging ${so.name} vindt u in bijlage en in het portaal onder Bestellingen en leveringen. Daar volgt u ook de levering op.\n\nDe testorder in Odoo is na dit bericht geannuleerd; het ordernummer is opnieuw vrijgegeven.`, files);
    } catch (e) { out.error = (e as Error).message; }
    if (orderId) {
      try {
        await rpc("sale.order", "action_cancel", [[orderId]]);
        await rpc("sale.order", "write", [[orderId], { name: `TEST-${c.ref}-${orderId}`, client_order_ref: "TEST terugroeping (geannuleerd)" }]);
        out.cleaned = (await rpc("sale.order", "read", [[orderId], ["name", "state"]]))[0];
      } catch (e) { out.cleanup_error = (e as Error).message; }
    }
    runs.push(out);
  }
  let next = ""; try { next = await nextOrderNumber(); } catch (e) { next = (e as Error).message; }
  return Response.json({ ok: true, runs, next_order_number: next });
});
