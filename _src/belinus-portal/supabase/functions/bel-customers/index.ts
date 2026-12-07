// bel-customers — customers imported from Odoo Belinus Energy BV, the recall dossiers, portal invitations and the customer's recall page.
// Public:      activate { code } -> a fresh password-setting code for an invited customer
// Customer:    recall_open { id } -> the notice, the two options (bel_recalls.terms) and the agreement in progress
//              recall_choose { id, choice: lfp|sodium, read_confirmed, terms_accepted } -> builds the personal recall agreement PDF for that
//                choice as a contract (bel_contracts); the customer then signs it with itsme through bel-clavoris
//              sign_code { id } + recall_sign { id, code, typed_name, signature_png, consent } -> while itsme (Clavoris) is
//                not active: advanced electronic signature in the portal (one-time e-mail code bound to the PDF, drawn
//                signature, signature certificate with audit trail, Belinus digital seal, signed copy e-mailed)
// Super admin: list { sync? } | invite { partner_id } | case_update { id, disconnect_status, disconnected_at?, disconnect_note? }
// Nothing reaches a customer except through "invite", which only the super admin triggers. Secret: ODOO_API_KEY. Deploy: --no-verify-jwt.
import { createClient } from "npm:@supabase/supabase-js@2";
import { appendSignatureCertificate, buildAgreement, fmtDate } from "../_shared/recall-agreement.ts";
import { loadSeal, sealPdf } from "../_shared/seal.ts";
import { orderForNotice, orderPdf } from "../_shared/recall-order.ts";
import { mailHtml } from "../_shared/mail-html.ts";

// Odoo of Belinus Energy BV: when BEL_ODOO_API_KEY is set, only BEL_ODOO_* settings are used (defaults: group Odoo, user 2, company 3),
// so the EVChargeking webshop settings (ODOO_*) in the same project cannot redirect the Belinus portal.
const oe = (n: string) => (Deno.env.get("BEL_ODOO_API_KEY") ? Deno.env.get("BEL_" + n) : Deno.env.get(n));
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "content-type": "application/json" } });
const ODOO = (oe("ODOO_URL") || "https://van-beirs-consult-bv1.odoo.com").replace(/\/$/, ""), DB = oe("ODOO_DB") || "van-beirs-consult-bv1", UID = Number(oe("ODOO_UID") || 2), COMPANY = Number(oe("ODOO_COMPANY_ID") || 3), KEY = oe("ODOO_API_KEY") || "";
const APP = (Deno.env.get("BELINUS_APP_URL") || "https://portal.belinus.com").replace(/\/$/, "");
const INVITE_DAYS = 14, SYNC_MINUTES = 10;
type L = "nl" | "fr" | "en";
const lang = (x: unknown): L => { const s = String(x || "").slice(0, 2).toLowerCase(); return s === "fr" || s === "en" ? s : "nl"; };
const str = (v: unknown, n: number) => String(v ?? "").replace(/[\x00-\x1f]/g, " ").trim().slice(0, n);
const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pick = (o: any, l: L) => (o && typeof o === "object" ? (o[l] || o.nl || o.en || "") : String(o || ""));
const claims = (jwt: string): Record<string, any> => { try { const b = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(b + "===".slice((b.length + 3) % 4))); } catch { return {}; } };
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
async function sha256(s: string): Promise<string> { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, "0")).join(""); }
function randomCode(n = 32): string { return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
async function rpc(model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}): Promise<any> {
  const r = await (await fetch(`${ODOO}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(30000), body: JSON.stringify({ jsonrpc: "2.0", method: "call", id: 1, params: { service: "object", method: "execute_kw", args: [DB, UID, KEY, model, method, args, { ...kw, context: { allowed_company_ids: [COMPANY] } }] } }) })).json();
  if (r.error) throw new Error(r.error?.data?.message || r.error?.message);
  return r.result;
}
const a = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const DESK = Deno.env.get("BELINUS_SUPPORT_INBOX") || "service" + "\u0040belinus.com";
async function mail(admin: any, to: string, subject: string, text: string, kind: string, l: L, cta?: { url: string; label: string }, files?: { name: string; bytes: Uint8Array }[]): Promise<boolean> {
  const key = Deno.env.get("MAILGUN_API_KEY"), domain = Deno.env.get("MAILGUN_DOMAIN");
  if (!key || !domain) return false;
  // a paragraph that is only a 6-digit code is shown large and bold
  const paras = text.split(/\n{2,}/).map((p) => /^\d{6}$/.test(p.trim())
    ? `<p style="margin:4px 0 20px;font:700 34px/1.2 'Courier New',Courier,monospace;letter-spacing:6px;color:#0A0C0F;background:#F0F8FC;border-radius:8px;padding:14px 18px;text-align:center">${p.trim()}</p>`
    : `<p style="margin:0 0 16px;font:15px/1.6 Arial,sans-serif;color:#222830">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const button = cta ? `<p style="margin:8px 0 16px"><a href="${esc(cta.url)}" style="display:inline-block;background:#2EB9EA;color:#fff;font:700 15px Arial,sans-serif;text-decoration:none;padding:12px 22px;border-radius:8px">${esc(cta.label)}</a></p>` : "";
  const html = mailHtml({ text, lang: l, kind, subject, cta, ctaAtEnd: true, contact: DESK }); // document-style layout
  const _legacy = `<div style="background:#F5F6F7;padding:28px 12px"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;border-top:3px solid #2EB9EA"><img src="https://belinus.com/assets/press/belinus-logo-blue.png" height="28" alt="belinus" style="display:block;height:28px;width:auto;border:0;margin:0 0 22px">${paras}${button}<p style="margin:22px 0 0;font:12px/1.5 Arial,sans-serif;color:#7A828C">belinus energy B.V. · Frankrijklei 5, 2000 Antwerpen · BTW BE 1020 081 989</p></div></div>`;
  const f = new FormData();
  f.set("from", `Belinus <${Deno.env.get("BELINUS_MAIL_FROM") || "noreply@belinus.com"}>`); f.set("to", to); f.set("subject", subject); f.set("text", cta ? `${text}\n\n${cta.url}` : text); f.set("html", html);
  for (const x of files || []) f.append("attachment", new Blob([x.bytes], { type: "application/pdf" }), x.name);
  f.set("h:Reply-To", "service@belinus.com"); f.set("o:tracking", "no"); f.set("v:kind", kind);
  try {
    const r = await fetch(`${(Deno.env.get("MAILGUN_API_BASE") || "https://api.eu.mailgun.net").replace(/\/$/, "")}/v3/${encodeURIComponent(domain)}/messages`, { method: "POST", headers: { Authorization: "Basic " + btoa("api:" + key) }, body: f });
    if (!r.ok) { console.error("customers mail", r.status); return false; }
    const j = await r.json().catch(() => ({}));
    await admin.from("bel_mail_log").insert({ message_id: String(j?.id || crypto.randomUUID()).replace(/^<|>$/g, ""), recipient: to.toLowerCase(), subject, kind, lang: l }).then(() => {}, () => {});
    return true;
  } catch (e) { console.error("customers mail", (e as Error).message); return false; }
}

const INVITE: Record<L, { s: string; rs: string; t: string; rt: string; cta: string }> = {
  nl: { s: "Belinus: activeer uw toegang tot het klantenportaal", rs: "Belinus terugroeping Energywall: maak uw keuze in het serviceportaal", cta: "Toegang activeren",
    t: "Beste {name},\n\nU hebt een persoonlijke toegang tot het Belinus-klantenportaal. Daar vindt u uw producten, bestellingen, facturen en documenten en kunt u terecht voor ondersteuning.\n\nKlik op de knop om uw toegang te activeren en een wachtwoord te kiezen. De link is {days} dagen geldig.",
    rt: "Beste {name},\n\nAls vervolg op ons terugroepingsbericht van 2 november 2026 nodigen we u uit in het Belinus-serviceportaal. Daar kiest u hoe wij uw batterij kosteloos vervangen en ondertekent u uw keuze.\n\nZo werkt het:\n1. Klik op de knop hieronder, activeer uw toegang en kies een wachtwoord. De link is {days} dagen geldig.\n2. Bij elke aanmelding sturen we een code van 6 cijfers naar dit e-mailadres. Die code vult u in om verder te gaan.\n3. Na uw eerste aanmelding komt u op de pagina van de terugroeping. U kiest een van de twee vervangopties, leest de algemene voorwaarden en ondertekent uw keuze elektronisch.\n4. Meteen daarna ontvangt u per e-mail uw orderbevestiging en het ondertekende akkoord met het bewijs van ondertekening.\n\nIn het portaal volgt u daarna de status van uw bestelling en de levering, downloadt u al uw documenten en stelt u vragen via een supportticket.\n\nHebt u de batterij nog niet uitgeschakeld? Doe dat dan vandaag nog volgens de instructies in het terugroepingsbericht.\n\nVragen? Antwoord op deze e-mail of schrijf naar {desk}." },
  fr: { s: "Belinus : activez votre accès au portail client", rs: "Belinus : activez votre accès au portail client – rappel Energywall", cta: "Activer l'accès",
    t: "Bonjour {name},\n\nVous disposez d'un accès personnel au portail client Belinus : vos produits, commandes, factures et documents, ainsi que l'assistance.\n\nCliquez sur le bouton pour activer votre accès et choisir un mot de passe. Le lien est valable {days} jours.",
    rt: "Bonjour {name},\n\nComme annoncé dans notre avis de rappel du 2 novembre 2026, vous avez désormais accès au portail client Belinus pour faire votre choix et suivre votre dossier.\n\nCliquez sur le bouton pour activer votre accès et choisir un mot de passe. Le lien est valable {days} jours." },
  en: { s: "Belinus: activate your customer portal access", rs: "Belinus: activate your customer portal access – Energywall recall", cta: "Activate access",
    t: "Dear {name},\n\nYou have personal access to the Belinus customer portal: your products, orders, invoices, documents and support.\n\nClick the button to activate your access and choose a password. The link is valid for {days} days.",
    rt: "Dear {name},\n\nAs announced in our recall notice of 2 November 2026, you can now use the Belinus customer portal to make your choice and follow your case.\n\nClick the button to activate your access and choose a password. The link is valid for {days} days." },
};
const SIGNED: Record<L, { s: string; t: string }> = {
  nl: { s: "Belinus terugroeping {code}: uw keuze", t: "Beste {name},\n\nU ondertekende op {when} uw akkoord voor de terugroeping {code}.\n\nUw keuze: {choice}\n\nHet ondertekende akkoord staat in het portaal. Belinus neemt contact met u op om de vervanging in te plannen." },
  fr: { s: "Rappel Belinus {code} : votre choix", t: "Bonjour {name},\n\nVous avez signé le {when} votre accord pour le rappel {code}.\n\nVotre choix : {choice}\n\nL'accord signé se trouve dans le portail. Belinus vous contacte pour planifier le remplacement." },
  en: { s: "Belinus recall {code}: your choice", t: "Dear {name},\n\nOn {when} you signed your agreement for recall {code}.\n\nYour choice: {choice}\n\nThe signed agreement is in the portal. Belinus will contact you to plan the replacement." },
};
const CHOICE: Record<L, Record<string, string>> = {
  nl: { lfp: "Keuze 1 – nieuwe LFP-batterij van een Belinus-partnerfabrikant", sodium: "Keuze 2 – nieuwe Belinus Energywall H1, natrium-ion" },
  fr: { lfp: "Choix 1 – nouvelle batterie LFP d'un fabricant partenaire de Belinus", sodium: "Choix 2 – nouvelle Belinus Energywall H1, sodium-ion" },
  en: { lfp: "Choice 1 – new LFP battery from a Belinus partner manufacturer", sodium: "Choice 2 – new Belinus Energywall H1, sodium-ion" },
};
const CLV = (Deno.env.get("CLAVORIS_API_URL") || "https://gihetiiuqawfhlwixncn.supabase.co/functions/v1/clv-api").replace(/\/$/, "");
const qesOn = () => !!Deno.env.get("CLAVORIS_API_KEY");
const AGR_TITLE: Record<L, string> = { nl: "Akkoord terugroeping {code} – {choice}", fr: "Accord de rappel {code} – {choice}", en: "Recall agreement {code} – {choice}" };
const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

async function sync(admin: any) {
  const rows = await rpc("res.partner", "search_read", [[["customer_rank", ">", 0], "|", ["company_id", "=", COMPANY], ["company_id", "=", false]]], { fields: ["name", "email", "phone", "street", "street2", "zip", "city", "country_id", "vat", "is_company", "lang", "sale_order_count", "total_invoiced"], limit: 5000 });
  const { data: cases } = await admin.from("bel_recall_cases").select("odoo_partner_id, portal_email");
  const portal = new Map((cases || []).map((c: any) => [c.odoo_partner_id, c.portal_email]));
  const now = new Date().toISOString();
  const up = rows.filter((p: any) => !/^demo klant/i.test(p.name || "") && String(p.email || "").trim().toLowerCase() !== "steve@belinus.com").map((p: any) => ({
    odoo_partner_id: p.id, name: p.name, email: portal.get(p.id) || (String(p.email || "").trim().toLowerCase() || null), phone: p.phone || null,
    street: [p.street, p.street2].filter(Boolean).join(" ") || null, postal_code: p.zip || null, city: p.city || null, country: p.country_id ? p.country_id[1] : null, vat: p.vat || null, lang: p.lang || null,
    is_company: !!p.is_company, orders: p.sale_order_count || 0, invoiced: p.total_invoiced || 0, synced_at: now }));
  const { error } = await admin.from("bel_customers").upsert(up, { onConflict: "odoo_partner_id" });
  if (error) throw new Error(error.message);
  await admin.rpc("bel_link_all");
  return up.length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const admin = a();

  if (action === "activate") {
    const code = str(body.code, 100);
    if (!code) return json({ error: "invite-invalid" }, 400);
    const { data: inv } = await admin.from("bel_invites").select("user_id, expires_at").eq("code_hash", await sha256(code)).maybeSingle();
    if (!inv || new Date(inv.expires_at).getTime() < Date.now()) return json({ error: "invite-invalid" }, 400);
    const { data: p } = await admin.from("bel_profiles").select("id, email, status, last_login_at").eq("id", inv.user_id).maybeSingle();
    if (!p || p.status === "suspended" || p.last_login_at) return json({ error: "invite-used" }, 400);
    const { data: link, error } = await admin.auth.admin.generateLink({ type: "recovery", email: p.email, options: { redirectTo: APP + "/#/reset" } });
    if (error || !link?.properties?.hashed_token) { console.error("activate link", error?.message); return json({ error: "generic" }, 500); }
    const reset = randomCode();
    await admin.from("bel_reset_links").delete().eq("user_id", p.id);
    const { error: e2 } = await admin.from("bel_reset_links").insert({ code_hash: await sha256(reset), user_id: p.id, token_hash: link.properties.hashed_token, expires_at: new Date(Date.now() + 30 * 60000).toISOString() });
    if (e2) { console.error("activate store", e2.message); return json({ error: "generic" }, 500); }
    return json({ ok: true, code: reset });
  }

  // TEMPORARY (invitation run of 7 December 2026): another Belinus function may trigger "invite" with the service-role key.
  const internal = action === "invite" && !!req.headers.get("x-bel-internal") && req.headers.get("x-bel-internal") === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  let me: any = internal ? { id: null, email: "system", role: "super", status: "active" } : null;
  let user: any = null;
  if (!internal) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ error: "unauthorized" }, 401);
  const { data: ud } = await admin.auth.getUser(jwt);
  user = ud?.user;
  if (!user) return json({ error: "unauthorized" }, 401);
  const c = claims(jwt);
  const { data: ok } = await admin.rpc("bel_mfa_ok_for", { p_user: user.id, p_session: c.session_id || null, p_aal: c.aal || null, p_amr: c.amr || [] });
  if (ok !== true) return json({ error: "mfa-required" }, 401);
  const { data: prof0 } = await admin.from("bel_profiles").select("id, email, role, status, full_name, first_name, last_name, mobile, lang").eq("id", user.id).maybeSingle();
  me = prof0;
  if (!me || me.status === "suspended") return json({ error: "forbidden" }, 403);
  }
  const audit = (ev: string, target: string, detail: Record<string, unknown> = {}) => admin.from("bel_audit").insert({ actor: me.id, actor_email: me.email, event_type: ev, target, detail }).then(() => {}, () => {});
  const nameOf = (p: any) => String(p.full_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || "").trim();

  async function notice(id: unknown) {
    if (!isUuid(id)) return null;
    const { data: n } = await admin.from("bel_recall_notices").select("*, bel_recalls(*)").eq("id", id).maybeSingle();
    if (!n || n.owner_id !== me!.id || n.bel_recalls?.status === "draft") return null;
    return n as any;
  }

  async function kaseOf(n: any) {
    const { data } = await admin.from("bel_recall_cases").select("*").eq("notice_id", n.id).maybeSingle();
    return data as any;
  }
  async function contractOf(n: any) {
    if (!n.contract_id) return null;
    const { data } = await admin.from("bel_contracts").select("id, status, title, signed_at, signer_name").eq("id", n.contract_id).maybeSingle();
    return data && data.status !== "cancelled" ? data : null;
  }

  if (action === "recall_open") {
    const n = await notice(body.id);
    if (!n) return json({ error: "not-found" }, 404);
    const r = n.bel_recalls, l: L = "nl"; // this recall is in Dutch only (all recall customers are Dutch-speaking)
    const [{ data: y }, kase, contract] = await Promise.all([
      n.system_id ? admin.from("bel_systems").select("kind, product, model, serial, installed_at").eq("id", n.system_id).maybeSingle() : Promise.resolve({ data: null }),
      kaseOf(n), contractOf(n)]);
    if (n.status === "sent") await admin.from("bel_recall_notices").update({ status: "opened", opened_at: new Date().toISOString() }).eq("id", n.id);
    return json({ ok: true, notice: { id: n.id, status: n.status === "sent" ? "opened" : n.status, signed_at: n.signed_at, signed_name: n.signed_name, sign_method: n.sign_method, choice: n.choice, appointment_at: n.appointment_at, code: r.code, risk: r.risk,
      title: pick(r.title, l), summary: pick(r.summary, l), instructions: kase?.instructions || pick(r.instructions, l), offer: r.terms ? "" : pick(r.offer, l), pdf: null, system: y, account_name: nameOf(me) || me.email,
      terms: r.terms ? { ...(r.terms[l] || r.terms.nl), sheets: r.terms.sheets || [] } : null,
      kase: kase ? { kwh: kase.capacity_kwh, hv: /\bHV\b/i.test(kase.product || ""), disconnected_at: kase.disconnected_at, product: kase.product, model: kase.model, modules: kase.modules,
        installed_at: kase.installed_at, invoice: kase.invoice_number, company: kase.company_name, street: kase.street, postal_code: kase.postal_code, city: kase.city } : null,
      contract, terms_accepted: !!n.terms_accepted_at, order: n.odoo_order_name || null, qes: qesOn() } });
  }

  if (action === "recall_choose") {
    const n = await notice(body.id);
    if (!n) return json({ error: "not-found" }, 404);
    if (n.signed_at) return json({ error: "already-signed" }, 409);
    // The general terms are accepted afterwards (recall_accept), once the customer has gone through the full agreement made here.
    const choice =["lfp", "sodium"].includes(body.choice) ? body.choice as "lfp" | "sodium" : null;
    if (!choice) return json({ error: "choice-required" }, 400);
    const accountName = nameOf(me);
    if (!accountName) return json({ error: "profile-name-required" }, 400);
    const r = n.bel_recalls, kase = await kaseOf(n);
    if (!r.terms || !kase) return json({ error: "not-found" }, 404);
    const prev = await contractOf(n);
    const acceptedAt = new Date().toISOString(), termsVersion = String(r.terms?.version || ""), ipAddr = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    if (prev && n.choice === choice) return json({ ok: true, contract_id: prev.id, qes: qesOn() });
    if (prev) {
      if (prev.status === "signing") {
        const { data: pc } = await admin.from("bel_contracts").select("clavoris_id").eq("id", prev.id).maybeSingle();
        if (pc?.clavoris_id) {
          const x = await fetch(`${CLV}/v1/signatures/${pc.clavoris_id}/cancel`, { method: "POST", headers: { authorization: "Bearer " + (Deno.env.get("CLAVORIS_API_KEY") || "") } }).catch(() => null);
          if (!x || !x.ok) { await x?.body?.cancel().catch(() => {}); return json({ error: "signing-busy" }, 409); }
          await x.body?.cancel().catch(() => {});
        }
      }
      await admin.from("bel_contracts").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", prev.id).neq("status", "signed");
    }
    const { data: cu } = await admin.from("bel_customers").select("odoo_partner_id, name, is_company").eq("odoo_partner_id", kase.odoo_partner_id).maybeSingle();
    const l: L = "nl", id = crypto.randomUUID(), ref = id.slice(0, 8).toUpperCase(), today = fmtDate(new Date().toISOString(), l);
    let pdf: Uint8Array;
    try {
      pdf = await buildAgreement({ lang: l, code: r.code, choice, terms: r.terms, ref, date: today,
        customer: { name: accountName, company: kase.company_name || (cu?.is_company ? cu.name : null), street: kase.street, postal_code: kase.postal_code, city: kase.city, email: me.email },
        system: { product: kase.product, model: kase.model, modules: kase.modules, capacity_kwh: kase.capacity_kwh, installed_at: kase.installed_at, invoice: kase.invoice_number, disconnected_at: kase.disconnected_at, hv: /\bHV\b/i.test(kase.product || "") } });
    } catch (e) { console.error("agreement pdf", (e as Error).message); return json({ error: "pdf-unavailable" }, 500); }
    const path = `contracts/${id}/original.pdf`;
    const up = await admin.storage.from("bel-docs").upload(path, pdf, { contentType: "application/pdf" });
    if (up.error) { console.error("agreement store", up.error.message); return json({ error: "save-failed" }, 500); }
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", pdf))).map((b) => b.toString(16).padStart(2, "0")).join("");
    const title = fill(AGR_TITLE[l], { code: r.code, choice: CHOICE[l][choice] });
    const { error } = await admin.from("bel_contracts").insert({ id, odoo_partner_id: kase.odoo_partner_id, title, file_name: `Belinus ${r.code} ${ref}.pdf`, original_path: path, sha256_original: hash, created_by: me.id });
    if (error) { console.error("agreement insert", error.message); return json({ error: "save-failed" }, 500); }
    await admin.from("bel_recall_notices").update({ choice, contract_id: id, terms_accepted_at: null, terms_version: termsVersion }).eq("id", n.id).is("signed_at", null);
    await audit("recall-choice", r.code, { notice: n.id, choice, contract: id, doc_sha256: hash, ip: ipAddr });
    return json({ ok: true, contract_id: id, qes: qesOn() });
  }

  // The customer went through the whole agreement on screen (to its end) and accepts the general terms of this recall.
  if (action === "recall_accept") {
    const n = await notice(body.id);
    if (!n) return json({ error: "not-found" }, 404);
    if (n.signed_at) return json({ error: "already-signed" }, 409);
    const ct = await contractOf(n);
    if (!ct || !n.choice) return json({ error: "choice-required" }, 400);
    if (body.read_to_end !== true || body.read_confirmed !== true) return json({ error: "read-required" }, 400);
    if (body.terms_accepted !== true) return json({ error: "terms-required" }, 400);
    const at = new Date().toISOString(), termsVersion = String(n.bel_recalls.terms?.version || ""), ipAddr = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    await admin.from("bel_recall_notices").update({ terms_accepted_at: at, terms_version: termsVersion }).eq("id", n.id).is("signed_at", null);
    await audit("recall-terms-accepted", n.bel_recalls.code, { notice: n.id, choice: n.choice, contract: ct.id, read_to_end: true, terms_version: termsVersion, ip: ipAddr });
    return json({ ok: true });
  }

  // ---- Advanced electronic signature in the portal (used while itsme through Clavoris is not active) ----
  // 1) sign_code: a one-time code by e-mail, bound to this agreement's exact PDF (SHA-256).
  // 2) recall_sign: code + full name + drawn signature + consent -> signature certificate pages, Belinus seal, stored,
  //    and a copy of the signed PDF e-mailed to the customer.
  async function agreementOf(n: any) {
    const contract = await contractOf(n);
    if (!contract || !n.choice) return null;
    const { data: ct } = await admin.from("bel_contracts").select("id, title, original_path, sha256_original, status").eq("id", contract.id).single();
    return ct as any;
  }
  const maskMail = (e: string) => { const [u, d] = String(e).split("@"); return d ? (u.length <= 2 ? u[0] + "•" : u.slice(0, 2) + "•".repeat(Math.min(6, u.length - 2))) + "@" + d : e; };
  const SIGN_CODE: Record<L, { s: string; t: string }> = {
    nl: { s: "Uw code om het akkoord {code} te ondertekenen: {otp}", t: "Beste {name},\n\nU staat op het punt uw akkoord voor de terugroeping {code} elektronisch te ondertekenen ({choice}).\n\nUw ondertekeningscode is:\n\n{otp}\n\nDe code is 10 minuten geldig en geldt alleen voor dit akkoord. Hebt u dit niet zelf gevraagd? Gebruik de code dan niet en neem contact op met Belinus." },
    fr: { s: "Votre code pour signer l'accord {code} : {otp}", t: "Bonjour {name},\n\nVous êtes sur le point de signer électroniquement votre accord pour le rappel {code} ({choice}).\n\nVotre code de signature est :\n\n{otp}\n\nLe code est valable 10 minutes et uniquement pour cet accord. Vous n'êtes pas à l'origine de cette demande ? N'utilisez pas le code et contactez Belinus." },
    en: { s: "Your code to sign agreement {code}: {otp}", t: "Dear {name},\n\nYou are about to sign your agreement for recall {code} electronically ({choice}).\n\nYour signing code is:\n\n{otp}\n\nThe code is valid for 10 minutes and only for this agreement. Did you not ask for this? Do not use the code and contact Belinus." },
  };
  const DONE: Record<L, { s: string; t: string }> = {
    nl: { s: "Belinus terugroeping {code}: uw ondertekend akkoord", t: "Beste {name},\n\nU ondertekende op {when} uw akkoord voor de terugroeping {code}.\n\nUw keuze: {choice}\n\nIn bijlage vindt u het ondertekende en door Belinus verzegelde akkoord. Bewaar het goed. U vindt het ook in het portaal.\n\nBelinus neemt contact met u op om de vervanging in te plannen." },
    fr: { s: "Rappel Belinus {code} : votre accord signé", t: "Bonjour {name},\n\nVous avez signé le {when} votre accord pour le rappel {code}.\n\nVotre choix : {choice}\n\nVous trouverez en annexe l'accord signé et scellé par Belinus. Conservez-le. Il se trouve aussi dans le portail.\n\nBelinus vous contacte pour planifier le remplacement." },
    en: { s: "Belinus recall {code}: your signed agreement", t: "Dear {name},\n\nOn {when} you signed your agreement for recall {code}.\n\nYour choice: {choice}\n\nAttached is the signed agreement, sealed by Belinus. Please keep it. It is also in the portal.\n\nBelinus will contact you to plan the replacement." },
  };

  if (action === "sign_code") {
    if (qesOn()) return json({ error: "use-qes" }, 400);
    const n = await notice(body.id);
    if (!n) return json({ error: "not-found" }, 404);
    if (n.signed_at) return json({ error: "already-signed" }, 409);
    const ct = await agreementOf(n);
    if (!ct || !n.terms_accepted_at) return json({ error: "choice-required" }, 400);
    const { data: recent } = await admin.from("bel_sign_codes").select("created_at").eq("user_id", me.id).gte("created_at", new Date(Date.now() - 3600_000).toISOString()).order("created_at", { ascending: false });
    if (recent?.length && Date.now() - new Date(recent[0].created_at).getTime() < 30_000) return json({ error: "wait" }, 429);
    if ((recent?.length || 0) >= 6) return json({ error: "too-many" }, 429);
    const a32 = new Uint32Array(1); let v: number; do { crypto.getRandomValues(a32); v = a32[0]; } while (v >= 4294000000);
    const otp = String(v % 1000000).padStart(6, "0");
    await admin.from("bel_sign_codes").update({ used_at: new Date().toISOString() }).eq("notice_id", n.id).is("used_at", null);
    const { error } = await admin.from("bel_sign_codes").insert({ notice_id: n.id, user_id: me.id, contract_id: ct.id, document_sha256: ct.sha256_original, code_hash: await sha256(`${n.id}:${ct.sha256_original}:${otp}`), sent_to: me.email, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
    if (error) { console.error("sign code", error.message); return json({ error: "generic" }, 500); }
    const l: L = "nl", vv = { name: nameOf(me) || me.email, code: n.bel_recalls.code, choice: CHOICE[l][n.choice], otp };
    if (!(await mail(admin, me.email, fill(SIGN_CODE[l].s, vv), fill(SIGN_CODE[l].t, vv), "sign-code", l))) return json({ error: "mail-failed" }, 502);
    await audit("recall-sign-code-sent", n.bel_recalls.code, { notice: n.id, contract: ct.id, to: maskMail(me.email), doc_sha256: ct.sha256_original });
    return json({ ok: true, sent_to: maskMail(me.email) });
  }

  if (action === "recall_sign") {
    if (qesOn()) return json({ error: "use-qes" }, 400);
    const seal = await loadSeal(admin);
    if (!seal) return json({ error: "signing-unavailable" }, 503);
    const n = await notice(body.id);
    if (!n) return json({ error: "not-found" }, 404);
    if (n.signed_at) return json({ error: "already-signed" }, 409);
    const ct = await agreementOf(n);
    if (!ct || !n.terms_accepted_at) return json({ error: "choice-required" }, 400);
    if (body.consent !== true) return json({ error: "consent-required" }, 400);
    const typed = str(body.typed_name, 160), accountName = nameOf(me);
    if (!accountName) return json({ error: "profile-name-required" }, 400);
    if (norm(typed) !== norm(accountName)) return json({ error: "name-mismatch" }, 400);
    const pngB64 = String(body.signature_png || "").replace(/^data:image\/png;base64,/, "");
    if (pngB64.length < 200 || pngB64.length > 600_000) return json({ error: "signature-required" }, 400);
    let png: Uint8Array;
    try { png = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0)); } catch { return json({ error: "signature-required" }, 400); }
    if (png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) return json({ error: "signature-required" }, 400);
    // one-time code, bound to the exact agreement PDF
    const otp = String(body.code || "").replace(/\D/g, "");
    const { data: sc } = await admin.from("bel_sign_codes").select("*").eq("notice_id", n.id).eq("user_id", me.id).is("used_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!sc) return json({ error: "code-required" }, 400);
    if (new Date(sc.expires_at).getTime() < Date.now()) return json({ error: "expired" }, 400);
    if (sc.attempts >= 5) return json({ error: "too-many-attempts" }, 400);
    if (sc.document_sha256 !== ct.sha256_original || sc.contract_id !== ct.id) return json({ error: "code-required" }, 400);
    if (otp.length !== 6 || (await sha256(`${n.id}:${ct.sha256_original}:${otp}`)) !== sc.code_hash) {
      await admin.from("bel_sign_codes").update({ attempts: sc.attempts + 1 }).eq("id", sc.id);
      await audit("recall-sign-code-wrong", n.bel_recalls.code, { notice: n.id });
      return json({ error: "wrong-code" }, 400);
    }
    const now = new Date().toISOString(), ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim(), ua = str(req.headers.get("user-agent"), 300);
    await admin.from("bel_sign_codes").update({ used_at: now }).eq("id", sc.id);
    // the original agreement must still be exactly the one the code was sent for
    const dl = await admin.storage.from("bel-docs").download(ct.original_path);
    if (dl.error) return json({ error: "document-unavailable" }, 500);
    const original = new Uint8Array(await dl.data.arrayBuffer());
    const origSha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", original))).map((b) => b.toString(16).padStart(2, "0")).join("");
    if (origSha !== ct.sha256_original) { console.error("agreement hash mismatch", ct.id); return json({ error: "document-unavailable" }, 500); }
    // audit trail of this customer for this recall
    const l: L = "nl", code = n.bel_recalls.code;
    const EV: Record<string, Record<L, string>> = {
      "customer-invited": { nl: "Uitnodiging tot het portaal verstuurd", fr: "Invitation au portail envoyée", en: "Portal invitation sent" },
      "password-changed": { nl: "Toegang geactiveerd, wachtwoord ingesteld", fr: "Accès activé, mot de passe défini", en: "Access activated, password set" },
      login: { nl: "Aangemeld met wachtwoord en tweede factor", fr: "Connexion avec mot de passe et second facteur", en: "Signed in with password and second factor" },
      "recall-choice": { nl: "Keuze gemaakt, persoonlijk akkoord opgemaakt", fr: "Choix fait, accord personnel préparé", en: "Choice made, personal agreement prepared" },
      "recall-terms-accepted": { nl: "Volledig akkoord tot het einde doorlopen, algemene voorwaarden aanvaard", fr: "Accord parcouru jusqu'à la fin, conditions générales acceptées", en: "Agreement read to the end, general terms accepted" },
      "recall-sign-code-sent": { nl: "Ondertekeningscode verstuurd", fr: "Code de signature envoyé", en: "Signing code sent" },
      "recall-sign-code-wrong": { nl: "Foute ondertekeningscode ingevoerd", fr: "Code de signature erroné saisi", en: "Wrong signing code entered" },
    };
    const [{ data: mine }, { data: inv }] = await Promise.all([
      admin.from("bel_audit").select("created_at, event_type, detail").eq("actor", me.id).in("event_type", ["password-changed", "login", "recall-choice", "recall-terms-accepted", "recall-sign-code-sent", "recall-sign-code-wrong"]).order("created_at").limit(200),
      admin.from("bel_audit").select("created_at, event_type, detail").eq("event_type", "customer-invited").ilike("target", me.email).order("created_at").limit(5)]);
    const events = [...(inv || []), ...(mine || [])].sort((p: any, q: any) => p.created_at.localeCompare(q.created_at)).slice(-60).map((e: any) => ({
      at: e.created_at, what: EV[e.event_type]?.[l] || e.event_type,
      detail: [e.detail?.method, e.detail?.ip, e.event_type === "recall-terms-accepted" && e.detail?.terms_version ? "v" + e.detail.terms_version : "", e.detail?.to].filter(Boolean).join(" · ") }));
    if (n.opened_at) events.push({ at: n.opened_at, what: { nl: "Terugroepingspagina geopend", fr: "Page de rappel ouverte", en: "Recall page opened" }[l], detail: "" });
    events.push({ at: now, what: { nl: "Code correct ingevoerd en akkoord ondertekend", fr: "Code saisi correctement et accord signé", en: "Code entered correctly and agreement signed" }[l], detail: ip });
    events.sort((p, q) => p.at.localeCompare(q.at));
    let sealed: Uint8Array;
    try {
      const pdf = await appendSignatureCertificate(original, { lang: l, code, ref: ct.id.slice(0, 8).toUpperCase(), name: accountName, email: me.email, signedAt: now, ip, ua, sentTo: maskMail(sc.sent_to), sentAt: sc.created_at, originalSha: origSha, png, termsVersion: n.terms_version || "", termsAcceptedAt: n.terms_accepted_at, events });
      sealed = await sealPdf(pdf, `${ct.title} - elektronisch ondertekend door ${accountName}`, seal);
    } catch (e) { console.error("sign build", (e as Error).message); return json({ error: "sign-failed" }, 500); }
    const sealedSha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", sealed))).map((b) => b.toString(16).padStart(2, "0")).join("");
    const base = `contracts/${ct.id}`, store = admin.storage.from("bel-docs");
    const up = await store.upload(`${base}/signed.pdf`, sealed, { contentType: "application/pdf", upsert: true });
    if (up.error) { console.error("signed store", up.error.message); return json({ error: "sign-failed" }, 500); }
    await store.upload(`${base}/signature.png`, png, { contentType: "image/png", upsert: true });
    const { error } = await admin.from("bel_recall_notices").update({ status: "signed", signed_at: now, sign_method: "aes", signed_name: typed, signed_ip: ip, signed_document_sha256: sealedSha }).eq("id", n.id).is("signed_at", null);
    if (error) { console.error("recall sign", error.message); return json({ error: "sign-failed" }, 500); }
    await admin.from("bel_contracts").update({ status: "signed", signed_path: `${base}/signed.pdf`, sha256_signed: sealedSha, signed_at: now, signer_name: accountName, signer_method: "belinus-aes", name_check: "match", updated_at: now }).eq("id", ct.id);
    await audit("recall-signed", code, { notice: n.id, choice: n.choice, contract: ct.id, method: "aes", original_sha256: origSha, signed_sha256: sealedSha, ip, ua });
    const when = new Date(now).toLocaleString(l === "en" ? "en-GB" : `${l}-BE`, { timeZone: "Europe/Brussels", dateStyle: "long", timeStyle: "short" });
    const vv = { name: accountName, when, code, choice: CHOICE[l][n.choice] };
    const fileName = `Belinus ${code} ${ct.id.slice(0, 8).toUpperCase()} ondertekend.pdf`;
    // the order confirmation in Odoo for the chosen hardware (shows in the portal under orders and deliveries)
    const so = await orderForNotice(admin, { noticeId: n.id, choice: n.choice, code, ref: ct.id.slice(0, 8).toUpperCase() });
    if (so) await audit("recall-order", code, { notice: n.id, odoo_order: so.id, number: so.name });
    await admin.from("bel_recall_events").insert({ notice_id: n.id, step: "confirmed", state: "done", on_date: now.slice(0, 10), note: `Akkoord ondertekend${so ? `, orderbevestiging ${so.name} verstuurd` : ""}.`, created_by_name: "Belinus-portaal" }).then(() => {}, () => {});
    const after = (async () => {
      const files = [{ name: fileName, bytes: sealed }];
      const op = so ? await orderPdf(so.id, 45000) : null;
      if (op && so) files.push({ name: `Belinus orderbevestiging ${so.name}.pdf`, bytes: op });
      // summary block (shown as a table), then where the documents are and how to follow the replacement
      const summary = [`Uw keuze: ${CHOICE.nl[n.choice]}`, so ? `Orderbevestiging: ${so.name}` : "", `Verwachte levering: ${n.choice === "lfp" ? "Binnen 30 werkdagen na ondertekening" : "Vanaf het derde kwartaal van 2027"}`, "Vergoeding: € 50 per maand tot de levering"].filter(Boolean).join("\n");
      const body = `Beste ${accountName},\n\nU ondertekende op ${when} uw akkoord voor de terugroeping ${code}.\n\n${summary}\n\nIn bijlage vindt u het ondertekende en door Belinus verzegelde akkoord${op ? " en uw orderbevestiging" : ""}. Bewaar ${op ? "ze" : "het"} goed. U vindt ${op ? "beide" : "het"} ook in het portaal.\n\nIn het portaal volgt u elke stap van de vervanging onder Bestellingen en leveringen. Bij elke nieuwe stap krijgt u een e-mail.`;
      await mail(admin, me.email, fill(DONE[l].s, vv), body, "recall-signed", l, { url: `${APP}/#/orders`, label: "Mijn bestelling volgen" }, files);
      await mail(admin, DESK, `Terugroeping ${code}: akkoord ondertekend door ${accountName}`, `${accountName} (${me.email}${me.mobile ? ", " + me.mobile : ""}) ondertekende het akkoord voor de terugroeping ${code} (geavanceerde elektronische handtekening in het portaal).\n\nKeuze: ${CHOICE.nl[n.choice]}\n${so ? `Verkooporder in Odoo: ${so.name} (bevestigd, alle lijnen aan € 0)` : "Let op: de verkooporder kon niet automatisch in Odoo worden aangemaakt. Maak die handmatig aan."}\nSHA-256 ondertekend document: ${sealedSha}`, "recall-desk", "nl", undefined, files);
    })().catch((e) => console.error("recall mails", (e as Error).message));
    const rt = (globalThis as any).EdgeRuntime;
    if (rt?.waitUntil) rt.waitUntil(after); else await after;
    return json({ ok: true, signed_at: now, order: so?.name || null });
  }

  // ---- Follow-up of the replacements (Belinus staff and super admin): events per signed recall; each event is mailed ----
  if (action === "recall_track_list" || action === "recall_event_add") {
    if (me.role !== "super" && me.role !== "staff") return json({ error: "forbidden" }, 403);
    const STEP: Record<string, string> = { stock: "Product in voorraad", install_date: "Installatiedatum", delivery: "Levering van de hardware bij u ter plaatse", install: "Installatie", inspection: "Technische keuring", active: "Systeem actief en verbonden", note: "Bericht van Belinus" };
    const STATE: Record<string, string> = { done: "uitgevoerd", busy: "bezig", info: "" };
    if (action === "recall_track_list") {
      const { data: ns } = await admin.from("bel_recall_notices").select("id, owner_id, choice, signed_at, odoo_order_name, bel_recalls(code)").not("signed_at", "is", null).order("signed_at");
      const ids = (ns || []).map((x: any) => x.id), owners = [...new Set((ns || []).map((x: any) => x.owner_id))];
      const [{ data: people }, { data: evs }] = await Promise.all([
        owners.length ? admin.from("bel_profiles").select("id, full_name, first_name, last_name, email").in("id", owners) : Promise.resolve({ data: [] as any[] }),
        ids.length ? admin.from("bel_recall_events").select("id, notice_id, step, state, on_date, note, internal, created_by_name, created_at").in("notice_id", ids).order("created_at", { ascending: false }) : Promise.resolve({ data: [] as any[] })]);
      return json({ ok: true, notices: (ns || []).map((x: any) => { const p = (people || []).find((y: any) => y.id === x.owner_id) || {}; return { id: x.id, name: nameOf(p) || p.email || "", email: p.email || "", choice: x.choice, signed_at: x.signed_at, order: x.odoo_order_name, code: x.bel_recalls?.code || "", events: (evs || []).filter((e: any) => e.notice_id === x.id) }; }) });
    }
    if (!isUuid(body.notice_id) || !STEP[String(body.step)]) return json({ error: "bad-request" }, 400);
    const step = String(body.step), state = step === "note" ? "info" : body.state === "busy" ? "busy" : "done", internal = body.internal === true;
    const onDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.on_date || "")) ? String(body.on_date) : new Date().toISOString().slice(0, 10), note = str(body.note, 1000);
    if (step === "note" && !note) return json({ error: "note-required" }, 400);
    const { data: n } = await admin.from("bel_recall_notices").select("id, owner_id, signed_at, odoo_order_name, bel_recalls(code)").eq("id", body.notice_id).maybeSingle();
    if (!n || !n.signed_at) return json({ error: "not-found" }, 404);
    const by = nameOf(me) || me.email;
    const { error } = await admin.from("bel_recall_events").insert({ notice_id: n.id, step, state, on_date: onDate, note: note || null, internal, created_by: me.id, created_by_name: by });
    if (error) { console.error("recall event", error.message); return json({ error: "save-failed" }, 500); }
    const code = (n as any).bel_recalls?.code || "", order = n.odoo_order_name || "";
    const { data: c } = await admin.from("bel_profiles").select("email, full_name, first_name, last_name").eq("id", n.owner_id).maybeSingle();
    const cname = c ? nameOf(c) || c.email : "";
    const dateNl = fmtDate(onDate + "T12:00:00Z", "nl");
    const line = step === "note" ? "" : step === "install_date" ? `${STEP[step]}: ${dateNl} (${state === "done" ? "bevestigd" : "voorstel, nog te bevestigen"})` : `${STEP[step]}: ${STATE[state]} op ${dateNl}`;
    const body2 = [line, note].filter(Boolean).join("\n\n");
    await audit("recall-event", code, { notice: n.id, step, state, on_date: onDate, internal });
    if (!internal && c?.email) {
      await mail(admin, c.email, `Belinus terugroeping ${code}: ${STEP[step]}`, `Beste ${cname},\n\nEr is nieuws over de vervanging van uw batterij${order ? ` (order ${order})` : ""}.\n\n${body2}\n\nU volgt alle stappen op in het portaal onder Bestellingen en leveringen.`, "recall-event", "nl", { url: `${APP}/#/orders`, label: "Mijn bestelling volgen" });
    }
    await mail(admin, DESK, `Terugroeping ${code}: ${STEP[step]} – ${cname}${internal ? " (intern)" : ""}`, `${by} registreerde een ${internal ? "interne " : ""}gebeurtenis voor ${cname}${c?.email ? " (" + c.email + ")" : ""}${order ? ", order " + order : ""}.\n\n${body2}\n\n${internal ? "Niet zichtbaar voor de klant; er is geen e-mail naar de klant verstuurd." : "De klant kreeg hiervan een e-mail."}`, "recall-desk", "nl");
    return json({ ok: true });
  }

  if (me.role !== "super") return json({ error: "forbidden" }, 403);

  if (action === "list") {
    let synced: number | null = null, syncError: string | null = null;
    const { data: last } = await admin.from("bel_customers").select("synced_at").not("synced_at", "is", null).order("synced_at", { ascending: false }).limit(1).maybeSingle();
    if (body.sync === true || !last || Date.now() - new Date(last.synced_at).getTime() > SYNC_MINUTES * 60000) {
      try { synced = await sync(admin); } catch (e) { syncError = (e as Error).message; console.error("customers sync", syncError); }
    }
    const [{ data: customers }, { data: cases }, { data: notices }] = await Promise.all([
      admin.from("bel_customers").select("*, bel_profiles(last_login_at, status)").order("name").limit(5000),
      admin.from("bel_recall_cases").select("*").order("installed_at"),
      admin.from("bel_recall_notices").select("id, status, choice, signed_at, sign_method, contract_id")]);
    return json({ ok: true, synced, sync_error: syncError, customers: customers || [], cases: cases || [], notices: notices || [] });
  }

  if (action === "case_update") {
    if (!isUuid(body.id) || !["pending", "confirmed"].includes(body.disconnect_status)) return json({ error: "bad-request" }, 400);
    const when = /^\d{4}-\d{2}-\d{2}$/.test(String(body.disconnected_at || "")) ? body.disconnected_at : body.disconnect_status === "confirmed" ? new Date().toISOString().slice(0, 10) : null;
    const patch: Record<string, unknown> = { disconnect_status: body.disconnect_status, disconnected_at: body.disconnect_status === "confirmed" ? when : null };
    if (body.disconnect_note !== undefined) patch.disconnect_note = str(body.disconnect_note, 1000);
    const { error } = await admin.from("bel_recall_cases").update(patch).eq("id", body.id);
    if (error) return json({ error: "save-failed" }, 500);
    await audit("recall-case-updated", body.id, patch);
    return json({ ok: true });
  }

  if (action === "invite") {
    const { data: cu } = await admin.from("bel_customers").select("*").eq("odoo_partner_id", Number(body.partner_id)).maybeSingle();
    if (!cu) return json({ error: "not-found" }, 404);
    if (!cu.email) return json({ error: "no-email" }, 400);
    const email = cu.email.toLowerCase();
    const { data: kase } = await admin.from("bel_recall_cases").select("contact_name").eq("odoo_partner_id", cu.odoo_partner_id).maybeSingle();
    let { data: prof } = await admin.from("bel_profiles").select("id, last_login_at").ilike("email", email).maybeSingle();
    if (!prof) {
      const { data: u, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: kase?.contact_name || cu.name }, app_metadata: { app: "belinus-portal" } });
      if (error || !u?.user) { console.error("invite createUser", error?.message); return json({ error: "invite-failed" }, 500); }
      await admin.rpc("bel_profile_for_user", { p_user: u.user.id, p_first: "", p_last: "", p_company: "", p_phone: cu.phone || "", p_lang: lang(cu.lang) });
      prof = { id: u.user.id, last_login_at: null };
    } else { await admin.rpc("bel_link_customer", { p_profile: prof.id }); }
    const l: L = kase ? "nl" : lang(cu.lang), T = INVITE[l], name = kase?.contact_name || cu.name, v = { name, days: String(INVITE_DAYS), desk: DESK };
    let cta = { url: `${APP}/#/login`, label: T.cta };
    if (!prof.last_login_at) {
      const code = randomCode();
      await admin.from("bel_invites").delete().eq("odoo_partner_id", cu.odoo_partner_id);
      await admin.from("bel_invites").insert({ code_hash: await sha256(code), odoo_partner_id: cu.odoo_partner_id, user_id: prof.id, expires_at: new Date(Date.now() + INVITE_DAYS * 86400000).toISOString() });
      cta = { url: `${APP}/#/activate?code=${encodeURIComponent(code)}`, label: T.cta };
    }
    const sent = await mail(admin, email, kase ? T.rs : T.s, fill(kase ? T.rt : T.t, v), kase ? "invite-recall" : "invite", l, cta);
    if (!sent) return json({ error: "mail-failed" }, 502);
    await admin.from("bel_customers").update({ invited_at: new Date().toISOString() }).eq("odoo_partner_id", cu.odoo_partner_id);
    await audit("customer-invited", email, { partner: cu.odoo_partner_id, recall: !!kase });
    return json({ ok: true });
  }

  return json({ error: "bad-action" }, 400);
});
