// Addenda to a signed recall agreement, for example a personal guarantee for one customer.
// Flow: a super admin drafts the addendum for a customer and releases it -> the Belinus-side signer (the "guarantor",
// the admin who made it) gets a mail, signs in and signs it under Contracts (code by e-mail, drawn signature, typed name)
// -> the customer gets a mail and accepts it the same way -> the final PDF, with both signature certificates and the
// Belinus seal, goes to both and to the service desk, and stays downloadable in the portal.
// Signing is built here (advanced electronic signature); it can be replaced by Clavoris later without touching the rest.
// Table bel_addenda is service-role only; everything goes through this function.
import { adminClient, APP_URL, audit, clientIp, cors, isStaff, json, MAIL_FROM, requireUser, sameName, sameSecret, sha256, type Profile } from "../_shared/bel.ts";
import { appendSignatureCertificate, buildAgreement, fmtDate, stamp, type SignInfo } from "../_shared/recall-agreement.ts";
import { loadSeal, sealPdf } from "../_shared/seal.ts";
import { mailHtml } from "../_shared/mail-html.ts";

const BUCKET = "bel-docs";
const DESK = Deno.env.get("BELINUS_SUPPORT_INBOX") || MAIL_FROM.replace(/^[^@]*/, "service");
const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const str = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);
const mask = (e: string) => { const [u, d] = String(e || "").split("@"); return d ? u.slice(0, 2) + "***@" + d : e; };
const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function mail(to: string, subject: string, text: string, kind: string, cta?: { url: string; label: string }, files: { name: string; bytes: Uint8Array }[] = []) {
  const key = Deno.env.get("MAILGUN_API_KEY"), domain = Deno.env.get("MAILGUN_DOMAIN");
  if (!key || !domain || !to) return false;
  const f = new FormData();
  f.set("from", `Belinus <${MAIL_FROM}>`); f.set("to", to); f.set("subject", subject);
  f.set("text", text + (cta ? `\n\n${cta.label}: ${cta.url}` : "")); f.set("html", mailHtml({ text, lang: "nl", kind, subject, cta, ctaAtEnd: true, contact: DESK }));
  for (const x of files) f.append("attachment", new Blob([x.bytes], { type: "application/pdf" }), x.name);
  f.set("h:Reply-To", DESK); f.set("o:tracking", "no"); f.set("v:kind", kind);
  try {
    const r = await fetch(`${(Deno.env.get("MAILGUN_API_BASE") || "https://api.eu.mailgun.net").replace(/\/$/, "")}/v3/${encodeURIComponent(domain)}/messages`, { method: "POST", headers: { Authorization: "Basic " + btoa("api:" + key) }, body: f });
    if (!r.ok) console.error("mail", r.status, await r.text().catch(() => "")); else await r.body?.cancel().catch(() => {});
    return r.ok;
  } catch (e) { console.error("mail", (e as Error).message); return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const admin = adminClient();
  const who = await requireUser(admin, req);
  if (who instanceof Response) return who;
  const me = who as Profile;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const store = admin.storage.from(BUCKET);
  const ip = clientIp(req), ua = (req.headers.get("user-agent") || "").slice(0, 300);

  // The addendum with everything needed to show, build or sign it.
  async function load(id: unknown) {
    if (!isUuid(id)) return null;
    const { data: a } = await admin.from("bel_addenda").select("*").eq("id", id).maybeSingle();
    if (!a) return null;
    const [{ data: n }, { data: k }, { data: owner }, { data: g }] = await Promise.all([
      admin.from("bel_recall_notices").select("id, choice, signed_at, contract_id, odoo_order_name, bel_recalls(code)").eq("id", a.notice_id).maybeSingle(),
      admin.from("bel_recall_cases").select("contact_name, company_name, street, postal_code, city, product, model, modules, capacity_kwh, installed_at, invoice_number, disconnected_at").eq("notice_id", a.notice_id).maybeSingle(),
      admin.from("bel_profiles").select("id, email, full_name").eq("id", a.owner_id).maybeSingle(),
      a.guarantor_id ? admin.from("bel_profiles").select("id, email, full_name").eq("id", a.guarantor_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const code = (n as any)?.bel_recalls?.code || "", customerName = k?.contact_name || owner?.full_name || "";
    return { a, n, k, owner, g, code, customerName };
  }
  type Ctx = NonNullable<Awaited<ReturnType<typeof load>>>;
  const roleOf = (c: Ctx) => (c.a.guarantor_id === me.id ? "guarantor" : c.a.owner_id === me.id ? "customer" : isStaff(me) ? "staff" : null);
  const visible = (c: Ctx, role: string | null) => role === "guarantor" || role === "staff" || (role === "customer" && ["customer_pending", "completed"].includes(c.a.status));
  const myTurn = (c: Ctx, role: string | null) => (role === "guarantor" && c.a.status === "guarantor_pending") || (role === "customer" && c.a.status === "customer_pending");
  const build = (c: Ctx) => buildAgreement({
    lang: "nl", code: c.code, choice: c.n?.choice === "lfp" ? "lfp" : "sodium", terms: {}, ref: c.a.ref, date: fmtDate(new Date().toISOString(), "nl"),
    customer: { name: c.customerName, company: c.k?.company_name, street: c.k?.street, postal_code: c.k?.postal_code, city: c.k?.city, email: c.owner?.email || "" },
    system: { product: c.k?.product || "", model: c.k?.model, modules: c.k?.modules, capacity_kwh: c.k?.capacity_kwh, installed_at: c.k?.installed_at, invoice: c.k?.invoice_number, disconnected_at: c.k?.disconnected_at, hv: /\bHV\b/i.test(c.k?.product || "") },
    addendum: { docTitle: c.a.data.doc_title || `Addendum ${c.a.number}`, sub: "Bij het akkoord terugroeping", partyLabel: c.a.data.party_label || "Waarborggever", party: c.a.data.party || "", basisTitle: "Voorwerp", basis: c.a.data.basis || "",
      title: c.a.title, clauses: c.a.data.clauses || [], closing: c.a.data.closing || "", signFirst: `Handtekening van de ${(c.a.data.party_label || "waarborggever").toLowerCase()}`, signFirstName: c.a.data.signer_name || "", signSecond: "Aanvaarding door de klant" },
  } as any);
  const url = async (path: string) => (await store.createSignedUrl(path, 300)).data?.signedUrl || null;
  const publicView = (c: Ctx, role: string | null) => ({ id: c.a.id, number: c.a.number, title: c.a.title, ref: c.a.ref, status: c.a.status, role, my_turn: myTurn(c, role), code: c.code, customer_name: c.customerName,
    signer_name: c.a.data.signer_name || "", party_label: c.a.data.party_label || "Waarborggever", g_signed_at: c.a.g_signed_at, c_signed_at: c.a.c_signed_at, created_at: c.a.created_at });

  // ---------- lists ----------
  if (action === "mine") {
    const { data } = await admin.from("bel_addenda").select("id, number, title, ref, status, owner_id, guarantor_id, g_signed_at, c_signed_at, data, created_at")
      .or(`guarantor_id.eq.${me.id},owner_id.eq.${me.id}`).neq("status", "cancelled").neq("status", "draft").order("created_at", { ascending: false });
    const rows = (data || []).filter((a: any) => a.guarantor_id === me.id || ["customer_pending", "completed"].includes(a.status));
    return json({ ok: true, addenda: rows.map((a: any) => { const role = a.guarantor_id === me.id ? "guarantor" : "customer"; return { id: a.id, number: a.number, title: a.title, ref: a.ref, status: a.status, role,
      my_turn: (role === "guarantor" && a.status === "guarantor_pending") || (role === "customer" && a.status === "customer_pending"), signer_name: a.data?.signer_name || "", g_signed_at: a.g_signed_at, c_signed_at: a.c_signed_at }; }) });
  }
  if (action === "admin_list") {
    if (!isStaff(me)) return json({ error: "forbidden" }, 403);
    const { data } = await admin.from("bel_addenda").select("id, notice_id, number, title, ref, status, g_signed_at, c_signed_at, data, created_at").neq("status", "cancelled").order("created_at");
    return json({ ok: true, addenda: (data || []).map((a: any) => ({ id: a.id, notice_id: a.notice_id, number: a.number, title: a.title, ref: a.ref, status: a.status, signer_name: a.data?.signer_name || "", g_signed_at: a.g_signed_at, c_signed_at: a.c_signed_at })) });
  }

  // ---------- drafting (super admin) ----------
  if (action === "create") {
    if (me.role !== "super") return json({ error: "forbidden" }, 403);
    if (!isUuid(body.notice_id)) return json({ error: "bad-request" }, 400);
    const { data: n } = await admin.from("bel_recall_notices").select("id, owner_id, signed_at, contract_id").eq("id", body.notice_id).maybeSingle();
    if (!n || !n.signed_at) return json({ error: "agreement-not-signed" }, 409);
    const { data: k } = await admin.from("bel_recall_cases").select("odoo_partner_id").eq("notice_id", n.id).maybeSingle();
    const clauses = (Array.isArray(body.clauses) ? body.clauses : String(body.clauses || "").split(/\n{2,}/)).map((x: unknown) => str(x, 3000).replace(/^\d+\.\s+/, "")).filter(Boolean).slice(0, 20);
    const title = str(body.title, 120), signer = str(body.signer_name, 120), party = str(body.party, 600);
    if (!title || !signer || !party || !clauses.length) return json({ error: "fields-required" }, 400);
    const { count } = await admin.from("bel_addenda").select("id", { count: "exact", head: true }).eq("notice_id", n.id).neq("status", "cancelled");
    const number = (count || 0) + 1, ref = `${String(n.contract_id || n.id).slice(0, 8).toUpperCase()}-A${number}`;
    const data = { doc_title: `Addendum ${number}`, party_label: str(body.party_label, 40) || "Waarborggever", party, basis: str(body.basis, 800), clauses, closing: str(body.closing, 800), signer_name: signer, amount_words: str(body.amount_words, 200) || null };
    const { data: row, error } = await admin.from("bel_addenda").insert({ notice_id: n.id, odoo_partner_id: k?.odoo_partner_id || 0, owner_id: n.owner_id, guarantor_id: me.id, number, title, ref, data, created_by: me.id }).select("id").single();
    if (error) { console.error("addendum create", error.message); return json({ error: "save-failed" }, 500); }
    await audit(admin, me, "addendum-created", ref, { id: row.id, notice: n.id });
    return json({ ok: true, id: row.id });
  }
  if (action === "claim") { // a draft prepared without a signer is taken by the super admin who opens it
    if (me.role !== "super") return json({ error: "forbidden" }, 403);
    await admin.from("bel_addenda").update({ guarantor_id: me.id, updated_at: new Date().toISOString() }).eq("id", body.id).eq("status", "draft").is("guarantor_id", null);
    return json({ ok: true });
  }

  const c = await load(body.id);
  if (!c) return json({ error: "not-found" }, 404);
  const role = roleOf(c);
  if (!visible(c, role)) return json({ error: "not-found" }, 404);
  const now = new Date().toISOString();

  if (action === "preview") {
    if (!isStaff(me) && role !== "guarantor") return json({ error: "forbidden" }, 403);
    if (c.a.status !== "draft" && c.a.original_path) return json({ ok: true, url: await url(c.a.original_path) });
    const pdf = await build(c), path = `addenda/${c.a.id}/preview.pdf`;
    const up = await store.upload(path, pdf, { contentType: "application/pdf", upsert: true });
    if (up.error) return json({ error: "store-failed" }, 500);
    return json({ ok: true, url: await url(path) });
  }
  if (action === "release") {
    if (me.role !== "super") return json({ error: "forbidden" }, 403);
    if (c.a.status !== "draft") return json({ error: "already-released" }, 409);
    const guarantor = c.g || { id: me.id, email: me.email, full_name: me.full_name };
    const pdf = await build(c), path = `addenda/${c.a.id}/original.pdf`, hash = await sha256(pdf);
    const up = await store.upload(path, pdf, { contentType: "application/pdf", upsert: true });
    if (up.error) return json({ error: "store-failed" }, 500);
    await admin.from("bel_addenda").update({ status: "guarantor_pending", guarantor_id: guarantor.id, original_path: path, sha256_original: hash, updated_at: now }).eq("id", c.a.id);
    await audit(admin, me, "addendum-released", c.a.ref, { id: c.a.id, doc_sha256: hash });
    await mail(guarantor.email, `Belinus ${c.code}: addendum klaar om te ondertekenen`, `Beste ${c.a.data.signer_name},\n\nHet addendum hieronder staat klaar voor uw handtekening.\n\nAddendum: ${c.a.title}\nKlant: ${c.customerName}\nReferentie: ${c.a.ref}\n\nMeld u aan in het portaal, lees het addendum tot het einde en onderteken het met de code die u per e-mail krijgt. Daarna krijgt de klant het ter aanvaarding.`, "addendum", { url: `${APP_URL}/#/addendum/${c.a.id}`, label: "Addendum ondertekenen" });
    return json({ ok: true, mine: guarantor.id === me.id });
  }
  if (action === "cancel") {
    if (me.role !== "super") return json({ error: "forbidden" }, 403);
    if (c.a.status === "completed") return json({ error: "already-completed" }, 409);
    await admin.from("bel_addenda").update({ status: "cancelled", updated_at: now }).eq("id", c.a.id);
    await audit(admin, me, "addendum-cancelled", c.a.ref, { id: c.a.id });
    return json({ ok: true });
  }
  if (action === "open") {
    return json({ ok: true, addendum: { ...publicView(c, role), party: c.a.data.party, basis: c.a.data.basis, clauses: c.a.data.clauses || [], closing: c.a.data.closing,
      type_name: role === "guarantor" ? c.a.data.signer_name : c.customerName, amount_words: role === "guarantor" ? c.a.data.amount_words || null : null, has_final: !!c.a.final_path, has_signed: !!c.a.g_signed_path } });
  }
  if (action === "file") {
    const which = String(body.which || "original");
    const path = which === "final" ? c.a.final_path : which === "signed" ? c.a.g_signed_path : c.a.original_path;
    if (!path) return json({ error: "not-found" }, 404);
    return json({ ok: true, url: await url(path) });
  }

  // ---------- signing ----------
  if (action === "code") {
    if (!myTurn(c, role)) return json({ error: "not-your-turn" }, 409);
    if (c.a.code_sent_at && Date.now() - new Date(c.a.code_sent_at).getTime() < 30_000 && c.a.code_for === me.id) return json({ error: "too-soon" }, 429);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    await admin.from("bel_addenda").update({ code_hash: await sha256(`${code}|${c.a.id}|${me.id}|${c.a.sha256_original}`), code_for: me.id, code_expires: new Date(Date.now() + 10 * 60_000).toISOString(), code_attempts: 0, code_sent_to: me.email, code_sent_at: now }).eq("id", c.a.id);
    const ok = await mail(me.email, `Uw code om het addendum ${c.a.ref} te ondertekenen: ${code}`, `Beste ${role === "guarantor" ? c.a.data.signer_name : c.customerName},\n\nU staat op het punt het addendum "${c.a.title}" (${c.a.ref}) elektronisch te ondertekenen.\n\nUw ondertekeningscode is:\n\n${code}\n\nDe code is 10 minuten geldig en geldt alleen voor dit addendum. Hebt u dit niet zelf gevraagd? Gebruik de code dan niet en neem contact op met Belinus.`, "sign-code");
    if (!ok) return json({ error: "mail-failed" }, 502);
    await audit(admin, me, "addendum-code-sent", c.a.ref, { id: c.a.id, role });
    return json({ ok: true, sent_to: mask(me.email) });
  }
  if (action === "sign") {
    if (!myTurn(c, role)) return json({ error: "not-your-turn" }, 409);
    if (body.read_to_end !== true) return json({ error: "read-required" }, 400);
    if (body.consent !== true) return json({ error: "consent-required" }, 400);
    const expected = role === "guarantor" ? c.a.data.signer_name : c.customerName;
    if (!sameName(str(body.typed_name, 200), expected)) return json({ error: "name-mismatch" }, 400);
    if (role === "guarantor" && c.a.data.amount_words && !sameName(str(body.amount_words, 300), c.a.data.amount_words)) return json({ error: "amount-mismatch" }, 400);
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.signature_png || ""));
    if (!m || m[1].length < 400 || m[1].length > 700_000) return json({ error: "signature-required" }, 400);
    if (!c.a.code_hash || c.a.code_for !== me.id || !c.a.code_expires || new Date(c.a.code_expires).getTime() < Date.now()) return json({ error: "code-required" }, 400);
    if (c.a.code_attempts >= 5) return json({ error: "code-locked" }, 429);
    const given = await sha256(`${str(body.code, 6)}|${c.a.id}|${me.id}|${c.a.sha256_original}`);
    if (!sameSecret(given, c.a.code_hash)) { await admin.from("bel_addenda").update({ code_attempts: c.a.code_attempts + 1 }).eq("id", c.a.id); await audit(admin, me, "addendum-code-wrong", c.a.ref, { id: c.a.id }); return json({ error: "code-wrong" }, 400); }
    const seal = await loadSeal(admin);
    if (!seal) return json({ error: "signing-unavailable" }, 503);
    const dl = await store.download(c.a.original_path);
    if (dl.error) return json({ error: "store-failed" }, 500);
    const original = new Uint8Array(await dl.data.arrayBuffer());
    if ((await sha256(original)) !== c.a.sha256_original) return json({ error: "document-changed" }, 409);
    const label = String(c.a.data.party_label || "Waarborggever");
    const info: SignInfo = { lang: "nl", code: c.code, ref: c.a.ref, name: expected, email: me.email, signedAt: now, ip, ua, sentTo: mask(c.a.code_sent_to || me.email), sentAt: c.a.code_sent_at || now, originalSha: c.a.sha256_original, png: unb64(m[1]), termsVersion: "", termsAcceptedAt: null,
      events: role === "guarantor"
        ? [{ at: c.a.created_at, what: "Addendum opgemaakt" }, { at: c.a.code_sent_at || now, what: `Code verstuurd naar ${mask(c.a.code_sent_to || me.email)}` }, { at: now, what: `Addendum tot het einde gelezen en ondertekend door de ${label.toLowerCase()}`, detail: ip }]
        : [{ at: c.a.g_signed_at || now, what: `Ondertekend door de ${label.toLowerCase()} ${c.a.data.signer_name}` }, { at: c.a.code_sent_at || now, what: `Code verstuurd naar ${mask(c.a.code_sent_to || me.email)}` }, { at: now, what: "Addendum tot het einde gelezen en aanvaard door de klant", detail: ip }],
      texts: role === "guarantor"
        ? { intro: `Dit certificaat maakt deel uit van het addendum hierboven. Het beschrijft hoe de ${label.toLowerCase()} geïdentificeerd werd en het addendum ondertekende. Het volledige document is daarna verzegeld met het digitale zegel van Belinus Energy BV: elke wijziging na de ondertekening maakt dat zegel ongeldig.`, signer: label,
            identV: "Persoonlijk beheerdersaccount op het Belinus-portaal, met wachtwoord en tweede factor bij elke aanmelding.", otpV: `Eenmalige code verstuurd naar {to} op {at}, door de ${label.toLowerCase()} correct ingevoerd.`,
            consentV: `De ${label.toLowerCase()} las het addendum tot het einde, verklaarde elektronisch te ondertekenen en typte zijn of haar volledige naam${c.a.data.amount_words ? ` en het gewaarborgde bedrag voluit: "${c.a.data.amount_words}"` : ""}.` }
        : { intro: "Dit certificaat maakt deel uit van het addendum hierboven. Het beschrijft hoe de klant geïdentificeerd werd en het addendum aanvaardde. Het volledige document is daarna verzegeld met het digitale zegel van Belinus Energy BV: elke wijziging na de ondertekening maakt dat zegel ongeldig.", signer: "Klant",
            consentV: "De klant las het addendum tot het einde, verklaarde het elektronisch te aanvaarden en typte zijn of haar volledige naam." } };
    const base = `addenda/${c.a.id}`, fileName = `Belinus ${c.code} ${c.a.ref} addendum.pdf`;
    if (role === "guarantor") {
      const sealed = await sealPdf(await appendSignatureCertificate(original, info), `Addendum ${c.a.ref} ondertekend door ${expected}`, seal);
      const up = await store.upload(`${base}/guarantor-signed.pdf`, sealed, { contentType: "application/pdf", upsert: true });
      const up2 = await store.upload(`${base}/guarantor-info.json`, new TextEncoder().encode(JSON.stringify({ ...info, png: b64(info.png) })), { contentType: "application/json", upsert: true });
      if (up.error || up2.error) return json({ error: "store-failed" }, 500);
      await admin.from("bel_addenda").update({ status: "customer_pending", g_signed_at: now, g_signed_path: `${base}/guarantor-signed.pdf`, g_info_path: `${base}/guarantor-info.json`, code_hash: null, code_for: null, code_expires: null, updated_at: now }).eq("id", c.a.id);
      await audit(admin, me, "addendum-signed-guarantor", c.a.ref, { id: c.a.id, ip, sha256: await sha256(sealed) });
      const files = [{ name: fileName, bytes: sealed }];
      if (c.owner?.email) await mail(c.owner.email, `Belinus terugroeping ${c.code}: addendum bij uw akkoord`, `Beste ${c.customerName},\n\nBij uw akkoord voor de terugroeping ${c.code} hoort nu een addendum: ${c.a.title}.\n\nAddendum: ${c.a.title}\nOndertekend door: ${c.a.data.signer_name}\nReferentie: ${c.a.ref}\n\nU vindt het addendum in bijlage. Meld u aan in het portaal, lees het en bevestig dat u het aanvaardt. Daarna krijgt u het definitieve document met beide handtekeningen.`, "addendum", { url: `${APP_URL}/#/addendum/${c.a.id}`, label: "Addendum bekijken en aanvaarden" }, files);
      await mail(me.email, `Belinus ${c.code}: u ondertekende het addendum ${c.a.ref}`, `Beste ${expected},\n\nU ondertekende het addendum "${c.a.title}" voor ${c.customerName}. Uw ondertekende exemplaar vindt u in bijlage.\n\nDe klant is per e-mail uitgenodigd om het addendum te aanvaarden. U krijgt bericht zodra dat gebeurd is.`, "addendum", undefined, files);
      await mail(DESK, `Terugroeping ${c.code}: addendum ${c.a.ref} ondertekend door ${expected}`, `${expected} ondertekende het addendum "${c.a.title}" voor ${c.customerName}${c.owner?.email ? " (" + c.owner.email + ")" : ""}. De klant is uitgenodigd om het te aanvaarden.`, "recall-desk", undefined, files);
      return json({ ok: true, status: "customer_pending" });
    }
    // customer: the final document carries both certificates and is sealed once
    const gi = await store.download(c.a.g_info_path);
    if (gi.error) return json({ error: "store-failed" }, 500);
    const gj = JSON.parse(await gi.data.text());
    const first = await (await appendSignatureCertificate(original, { ...gj, png: unb64(gj.png) })).save();
    const sealed = await sealPdf(await appendSignatureCertificate(first, info), `Addendum ${c.a.ref} ondertekend door ${c.a.data.signer_name} en aanvaard door ${expected}`, seal);
    const finalSha = await sha256(sealed);
    const up = await store.upload(`${base}/final.pdf`, sealed, { contentType: "application/pdf", upsert: true });
    if (up.error) return json({ error: "store-failed" }, 500);
    await admin.from("bel_addenda").update({ status: "completed", c_signed_at: now, final_path: `${base}/final.pdf`, sha256_final: finalSha, code_hash: null, code_for: null, code_expires: null, updated_at: now }).eq("id", c.a.id);
    await audit(admin, me, "addendum-accepted-customer", c.a.ref, { id: c.a.id, ip, sha256: finalSha });
    await admin.from("bel_recall_events").insert({ notice_id: c.a.notice_id, step: "note", state: "info", on_date: now.slice(0, 10), note: `Addendum "${c.a.title}" (${c.a.ref}) ondertekend door ${c.a.data.signer_name} en door u aanvaard.`, created_by_name: "Belinus-portaal" }).then(() => {}, () => {});
    const files = [{ name: fileName, bytes: sealed }];
    const summary = `Addendum: ${c.a.title}\nReferentie: ${c.a.ref}\nOndertekend door: ${c.a.data.signer_name}, ${stamp(c.a.g_signed_at || now, "nl")}\nAanvaard door: ${expected}, ${stamp(now, "nl")}`;
    await mail(me.email, `Belinus terugroeping ${c.code}: uw addendum ${c.a.ref}`, `Beste ${expected},\n\nU aanvaardde het addendum bij uw akkoord voor de terugroeping ${c.code}.\n\n${summary}\n\nIn bijlage vindt u het definitieve, door Belinus verzegelde document met beide handtekeningen. Bewaar het goed. U vindt het ook in het portaal onder Contracten.`, "recall-signed", { url: `${APP_URL}/#/contracts`, label: "Mijn contracten" }, files);
    if (c.g?.email) await mail(c.g.email, `Belinus ${c.code}: addendum ${c.a.ref} aanvaard door ${expected}`, `Beste ${c.a.data.signer_name},\n\n${expected} aanvaardde het addendum "${c.a.title}".\n\n${summary}\n\nHet definitieve, verzegelde document vindt u in bijlage en in het portaal onder Contracten.`, "recall-signed", undefined, files);
    await mail(DESK, `Terugroeping ${c.code}: addendum ${c.a.ref} volledig ondertekend`, `Het addendum "${c.a.title}" voor ${expected} is ondertekend door ${c.a.data.signer_name} en aanvaard door de klant.\n\n${summary}\nSHA-256 definitief document: ${finalSha}`, "recall-desk", undefined, files);
    return json({ ok: true, status: "completed" });
  }
  return json({ error: "unknown-action" }, 400);
});
