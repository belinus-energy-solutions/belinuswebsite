// Shared helpers for the EVChargeking investor area (bel-inv, bel-inv-auth, bel-inv-admin).
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const CODE = /^[a-z0-9][a-z0-9_.:-]{0,80}$/i;
export function json(o: any, status = 200): Response {
  if (o && typeof o.error === "string" && !CODE.test(o.error)) { console.error("inv error withheld", o.error.slice(0, 500)); o = { error: "server-error" }; }
  return new Response(JSON.stringify(o), { status, headers: { ...cors, "content-type": "application/json" } });
}
export const adminClient = (): SupabaseClient => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
export const APP_URL = (Deno.env.get("INV_APP_URL") || "https://investor.evchargeking.com").replace(/\/$/, "");
export const str = (v: unknown, n: number) => String(v ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ").trim().slice(0, n);
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const clientIp = (r: Request) => (r.headers.get("x-forwarded-for") || "").split(",")[0].trim();
export async function sha256(s: string): Promise<string> { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, "0")).join(""); }
export function randomCode(n = 32): string { return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
export async function audit(a: SupabaseClient, actor: { id: string; email: string } | null, event_type: string, target: string, detail: Record<string, unknown> = {}) {
  // IP addresses are kept only as a one-way hash in the security log (privacy policy, section 2).
  if (typeof detail.ip === "string" && detail.ip) detail = { ...detail, ip: "sha256:" + (await sha256(detail.ip)).slice(0, 32) };
  await a.from("bel_audit").insert({ actor: actor?.id ?? null, actor_email: actor?.email ?? null, event_type: "inv-" + event_type, target, detail }).then(() => {}, () => {});
}
export async function settings(a: SupabaseClient): Promise<Record<string, any>> { const { data } = await a.from("inv_settings").select("key, value"); return Object.fromEntries((data || []).map((r: any) => [r.key, r.value])); }
export function nlDate(d: string | Date, withTime = false): string {
  return new Intl.DateTimeFormat("nl-BE", { timeZone: "Europe/Brussels", weekday: withTime ? "long" : undefined, day: "numeric", month: "long", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(new Date(d));
}
export function addWorkingDays(n: number): string { const d = new Date(); while (n > 0) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) n--; } return d.toISOString().slice(0, 10); }

// ---- languages: every investor mail in NL, FR or EN (inv_investors.lang) ----
export type Lang = "nl" | "fr" | "en";
export const pickLang = (l: unknown): Lang => (l === "fr" || l === "en" ? l : "nl");
const LOC: Record<Lang, string> = { nl: "nl-BE", fr: "fr-BE", en: "en-GB" };
export function dateIn(d: string | Date, withTime: boolean, l: Lang): string {
  return new Intl.DateTimeFormat(LOC[l], { timeZone: "Europe/Brussels", weekday: withTime ? "long" : undefined, day: "numeric", month: "long", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(new Date(d));
}
export const hello = (first: string | null | undefined, l: Lang) => (l === "fr" ? `Bonjour${first ? " " + first : ""},` : l === "en" ? (first ? `Dear ${first},` : "Hello,") : `Beste${first ? " " + first : ""},`);
export const KIND_L: Record<Lang, Record<string, string>> = {
  nl: { visit: "Bezoek op een investeerdersdag", video: "Videogesprek", callback: "Terugbelverzoek" },
  fr: { visit: "Visite lors d'une journée des investisseurs", video: "Appel vidéo", callback: "Demande de rappel" },
  en: { visit: "Visit on an investor day", video: "Video call", callback: "Call-back request" },
};
const EVENT_L: Record<string, [string, string]> = {
  "Investeerdersdag zaterdag 28 november 2026": ["Journée des investisseurs, samedi 28 novembre 2026", "Investor day, Saturday 28 November 2026"],
  "Investeerdersdag zaterdag 5 december 2026": ["Journée des investisseurs, samedi 5 décembre 2026", "Investor day, Saturday 5 December 2026"],
};
export const eventTitle = (t: string, l: Lang) => (l === "nl" || !EVENT_L[t] ? t : EVENT_L[t][l === "fr" ? 0 : 1]);
const MC: Record<Lang, { btn: string; foot: (u: string) => string; sig: string }> = {
  nl: { btn: "Werkt de knop niet? Kopieer dit adres in uw browser:", foot: (u) => `EVChargeking (Some BV), Probastraat 21, 2235 Westmeerbeek<br>Vragen? Antwoord op deze e-mail of maak een afspraak via ${u}/afspraak`, sig: "EVChargeking (Some BV)" },
  fr: { btn: "Le bouton ne fonctionne pas ? Copiez cette adresse dans votre navigateur :", foot: (u) => `EVChargeking (Some BV), Probastraat 21, 2235 Westmeerbeek<br>Des questions ? Répondez à cet e-mail ou prenez rendez-vous via ${u}/afspraak`, sig: "EVChargeking (Some BV)" },
  en: { btn: "Button not working? Copy this address into your browser:", foot: (u) => `EVChargeking (Some BV), Probastraat 21, 2235 Westmeerbeek<br>Questions? Reply to this e-mail or make an appointment at ${u}/afspraak`, sig: "EVChargeking (Some BV)" },
};

// ---- callers ----
export async function currentUser(a: SupabaseClient, req: Request) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await a.auth.getUser(jwt);
  return data?.user ? { id: data.user.id, email: String(data.user.email || "").toLowerCase(), jwt } : null;
}
export function claims(jwt: string): Record<string, any> { try { const b = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(b + "===".slice((b.length + 3) % 4))); } catch { return {}; } }
export async function access(a: SupabaseClient, u: { id: string; jwt: string }): Promise<{ role: string | null; mfa: boolean }> {
  const { data } = await a.from("inv_admins").select("role").eq("user_id", u.id).maybeSingle();
  const c = claims(u.jwt);
  const { data: ok, error } = await a.rpc("bel_mfa_ok_for", { p_user: u.id, p_session: c.session_id || null, p_aal: c.aal || null, p_amr: c.amr || [] });
  if (error) console.error("mfa check", error.message);
  return { role: data?.role || null, mfa: ok === true };
}

// ---- mail: Mailgun EU, else Brevo; both with an optional calendar attachment ----
// White label (9 December 2026): every mail leaves as EVChargeking from noreply@evchargeking.com, through the Mailgun domain
// of EVChargeking (mg.evchargeking.com, the secrets of the webshop in this project). INV_MAILGUN_* overrides; the older
// MAILGUN_* pair is only a fallback when the EVChargeking domain is not configured.
export function mailgun(): { key: string; domain: string; base: string } {
  const own = Deno.env.get("INV_MAILGUN_KEY") && Deno.env.get("INV_MAILGUN_DOMAIN"), evck = Deno.env.get("EVCK_MAILGUN_KEY") && Deno.env.get("EVCK_MAILGUN_DOMAIN");
  const key = own ? Deno.env.get("INV_MAILGUN_KEY")! : evck ? Deno.env.get("EVCK_MAILGUN_KEY")! : Deno.env.get("MAILGUN_API_KEY") || "";
  const domain = own ? Deno.env.get("INV_MAILGUN_DOMAIN")! : evck ? Deno.env.get("EVCK_MAILGUN_DOMAIN")! : Deno.env.get("MAILGUN_DOMAIN") || "";
  return { key, domain, base: (Deno.env.get("INV_MAILGUN_BASE") || Deno.env.get("MAILGUN_API_BASE") || "https://api.eu.mailgun.net").replace(/\/$/, "") };
}
export function mailConfigured(): boolean { const m = mailgun(); return !!(m.key && m.domain) || !!Deno.env.get("BREVO_API_KEY"); }
const NOREPLY = Deno.env.get("INV_MAIL_NOREPLY") || "noreply@evchargeking.com";
const FROM_ADDR = Deno.env.get("INV_MAIL_FROM") || "noreply@evchargeking.com", FROM_NAME = "EVChargeking", REPLY = Deno.env.get("INV_MAIL_REPLY_TO") || "info@evchargeking.com";
// Where the notices about test accounts go (the platform operator).
export const TEST_NOTIFY = Deno.env.get("INV_TEST_NOTIFY") || "steve@vanbeirsconsult.com";
// The logo in the mails is served from the portal itself.
const ASSET_URL = (Deno.env.get("INV_ASSET_URL") || `${APP_URL}/assets`).replace(/\/$/, "");
const FONT = "'Arial Nova','Helvetica Neue',Helvetica,Arial,sans-serif";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const NOREPLY_FOOT = (u: string) => `EVChargeking (Some BV), Probastraat 21, 2235 Westmeerbeek<br>Dit is een automatische e-mail. Stuur uw vragen naar info@evchargeking.com of info@winwinner.be. Meld u aan op ${u} en maak een afspraak.`;
export function html(text: string, cta: { url: string; label: string } | undefined, L: Lang, noreply = false, foot = ""): string {
  const parts = text.replace(/\r/g, "").split(/\n{2,}/).map((p) => {
    if (cta && p.trim() === cta.url) return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 20px"><tr><td bgcolor="#080dd4" style="background:#080dd4;border-radius:999px;padding:12px 28px"><a href="${esc(cta.url)}" style="font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${esc(cta.label)}</a></td></tr></table><p style="margin:0 0 18px;font-family:${FONT};font-size:12px;color:#7A828C">${esc(MC[L].btn)}<br>${esc(cta.url)}</p>`;
    if (p.startsWith("## ")) return `<p style="margin:26px 0 10px;font-family:${FONT};font-size:13px;letter-spacing:.06em;font-weight:700;color:#0A0C0F">${esc(p.slice(3).trim())}</p>`;
    if (/^\d{6}$/.test(p.trim())) return `<p style="margin:6px 0 24px;font-family:${FONT};font-size:40px;line-height:1.2;font-weight:700;letter-spacing:8px;color:#0A0C0F">${esc(p.trim())}</p>`;
    return `<p style="margin:0 0 18px;font-family:${FONT};font-size:15px;line-height:1.6;color:#222830">${esc(p).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>")}</p>`;
  });
  return `<!doctype html><html lang="${L}"><head><meta charset="utf-8"></head><body style="margin:0;background:#F5F6F7"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border-radius:12px;overflow:hidden">`
    + `<tr><td style="padding:26px 36px 0"><img src="${ASSET_URL}/logo-evchargeking.png" width="190" alt="EVChargeking" style="display:block;width:190px;height:auto;border:0"></td></tr><tr><td style="padding:16px 36px 0"><div style="height:2px;background:#080dd4;line-height:2px;font-size:0">&nbsp;</div></td></tr>`
    + `<tr><td style="padding:30px 36px 14px">${parts.join("")}</td></tr>`
    + `<tr><td bgcolor="#F5F6F7" style="padding:18px 36px;font-family:${FONT};font-size:12px;line-height:1.6;color:#7A828C">${foot || (noreply ? NOREPLY_FOOT(APP_URL) : MC[L].foot(APP_URL))}</td></tr></table></td></tr></table></body></html>`;
}
// Last provider error of sendMail (read by the invitation batch to explain a daily limit to the admin).
export let lastMailError = "";
// Extra attachments (e.g. the information PDF). Brevo needs base64; Mailgun takes the bytes.
export type MailAttachment = { name: string; type: string; data: Uint8Array };
const b64 = (bytes: Uint8Array): string => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
export async function sendMail(a: SupabaseClient, m: { to: string; subject: string; text: string; htmlOverride?: string; cta?: { url: string; label: string }; kind: string; ics?: string; attachments?: MailAttachment[]; lang?: Lang; noreply?: boolean; from?: string; replyTo?: string; foot?: string; cc?: string; campaign?: string }): Promise<boolean> {
  lastMailError = "";
  const L = pickLang(m.lang);
  const log = (provider: string, status: string, msgId?: string | null, error?: string | null) => a.from("inv_mail_log").insert({ recipient: m.to, subject: m.subject, kind: m.kind, provider, status, campaign_id: m.campaign || null, message_id: msgId || null, error: error || null }).then(() => {}, () => {});
  const { key, domain, base: mgBase } = mailgun(), brevo = Deno.env.get("BREVO_API_KEY");
  const body = m.text.replace(/^## /gm, "").replace(/\*\*(.+?)\*\*/g, "$1") + "\n\n--\n" + MC[L].sig + (m.noreply ? "\nDit is een automatische e-mail. Stuur uw vragen naar info@evchargeking.com of info@winwinner.be." : "");
  try {
    if (key && domain) {
      const f = new FormData();
      f.set("from", `${FROM_NAME} <${FROM_ADDR}>`); f.set("to", m.to); f.set("subject", m.subject); f.set("text", body); f.set("html", m.htmlOverride || html(m.text, m.cta, L, !!m.noreply, m.foot || ""));
      if (m.noreply) f.set("from", `${FROM_NAME} <${NOREPLY}>`); else { if (m.from) f.set("from", `${FROM_NAME} <${m.from}>`); f.set("h:Reply-To", m.replyTo || REPLY); } if (m.campaign) { f.set("o:tracking", "yes"); f.set("o:tracking-opens", "yes"); f.set("o:tracking-clicks", "yes"); f.set("o:tag", "campaign:" + m.campaign); } else f.set("o:tracking", "no"); f.set("v:kind", m.kind); if (m.cc) f.set("cc", m.cc);
      if (m.ics) f.append("attachment", new File([m.ics], "afspraak.ics", { type: "text/calendar" }));
      for (const at of m.attachments || []) f.append("attachment", new File([at.data], at.name, { type: at.type }));
      const r = await fetch(`${mgBase}/v3/${encodeURIComponent(domain)}/messages`, { method: "POST", headers: { Authorization: "Basic " + btoa("api:" + key) }, body: f });
      if (!r.ok) throw new Error("mailgun " + r.status + " " + (await r.text()).slice(0, 200));
      const jm: any = await r.json().catch(() => ({})); await log("mailgun", "sent", jm.id); return true;
    }
    if (brevo) {
      const r = await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": brevo, "content-type": "application/json" }, body: JSON.stringify({ sender: { name: FROM_NAME, email: m.noreply ? NOREPLY : (m.from || FROM_ADDR) }, to: [{ email: m.to }], ...(m.cc ? { cc: m.cc.split(",").map((e) => ({ email: e.trim() })) } : {}), ...(m.noreply ? {} : { replyTo: { email: m.replyTo || REPLY } }), subject: m.subject, textContent: body, htmlContent: m.htmlOverride || html(m.text, m.cta, L, !!m.noreply, m.foot || ""), tags: [m.kind, ...(m.campaign ? ["campaign:" + m.campaign] : [])], ...(m.ics || m.attachments?.length ? { attachment: [...(m.ics ? [{ name: "afspraak.ics", content: btoa(unescape(encodeURIComponent(m.ics))) }] : []), ...(m.attachments || []).map((at) => ({ name: at.name, content: b64(at.data) }))] } : {}) }) });
      if (!r.ok) throw new Error("brevo " + r.status + " " + (await r.text()).slice(0, 200));
      const jb: any = await r.json().catch(() => ({})); await log("brevo", "sent", jb.messageId); return true;
    }
    await log("none", "no-provider"); return false;
  } catch (e) { lastMailError = (e as Error).message; console.error("inv mail", m.kind, (e as Error).message); await log(key ? "mailgun" : "brevo", "failed", null, lastMailError); return false; }
}

const ACCESS: Record<Lang, { first: string; again: string; label: string; body: (u: string) => string; thanks: string }> = {
  nl: { first: "Stel uw wachtwoord in voor het Investeerdersportaal EVChargeking", again: "Nieuw wachtwoord voor het Investeerdersportaal EVChargeking", label: "Wachtwoord instellen", body: (u) => `Met onderstaande knop stelt u uw wachtwoord in voor het Investeerdersportaal EVChargeking. De link is 24 uur geldig en kan één keer gebruikt worden.\n\n${u}\n\nHebt u dit niet gevraagd? Dan kunt u deze e-mail negeren.`, thanks: "Met vriendelijke groeten,\nEVChargeking" },
  fr: { first: "Définissez votre mot de passe pour le Portail investisseurs EVChargeking", again: "Nouveau mot de passe pour le Portail investisseurs EVChargeking", label: "Définir le mot de passe", body: (u) => `Le bouton ci-dessous vous permet de définir votre mot de passe pour le Portail investisseurs EVChargeking. Le lien est valable 24 heures et ne peut être utilisé qu'une seule fois.\n\n${u}\n\nVous n'avez rien demandé ? Vous pouvez ignorer cet e-mail.`, thanks: "Cordialement,\nEVChargeking" },
  en: { first: "Set your password for the EVChargeking Investor portal", again: "New password for the EVChargeking Investor portal", label: "Set password", body: (u) => `Use the button below to set your password for the EVChargeking Investor portal. The link is valid for 24 hours and can be used once.\n\n${u}\n\nDid you not request this? Then you can ignore this e-mail.`, thanks: "Kind regards,\nEVChargeking" },
};
export async function sendAccessLink(a: SupabaseClient, inv: { id: string; email: string; first_name?: string | null; status: string; lang?: string | null }, lang?: unknown): Promise<boolean> {
  const code = randomCode();
  await a.from("inv_links").delete().eq("investor_id", inv.id);
  await a.from("inv_links").insert({ code_hash: await sha256(code), investor_id: inv.id, expires_at: new Date(Date.now() + 24 * 3600_000).toISOString() });
  const url = `${APP_URL}/#/wachtwoord?code=${encodeURIComponent(code)}`;
  const L = pickLang(inv.lang || lang), T = ACCESS[L];
  return await sendMail(a, { to: inv.email, kind: "access-link", lang: L, subject: inv.status === "invited" ? T.first : T.again, cta: { url, label: T.label }, text: `${hello(inv.first_name, L)}\n\n${T.body(url)}\n\n${T.thanks}` });
}

// ---- choice (investor or admin on behalf) ----
export const CHOICE_TEXT: Record<string, string> = {
  A: "A – Ik ga akkoord met de verlenging. Binnen de drie maanden ontvang ik enkel de interesten, geen kapitaal.",
  B: "B – Ik ga akkoord dat binnen de drie maanden enkel de interesten worden betaald, geen kapitaal. Ik kies het stijgend terugbetalingsplan: vanaf 2027 wordt mijn kapitaal in stappen terugbetaald volgens de planning in het portaal, en de interesten worden betaald op het resterende kapitaal.",
  C: "C – Ik ga niet akkoord.",
};
const CHOICE_L: Record<Lang, Record<string, string>> = {
  nl: CHOICE_TEXT,
  fr: { A: "A – J'accepte la prolongation. Dans les trois mois, je reçois uniquement les intérêts, sans capital.", B: "B – J'accepte que seuls les intérêts, sans capital, soient payés dans les trois mois. Je choisis le plan de remboursement croissant : à partir de 2027, mon capital est remboursé par étapes selon le calendrier du portail, et les intérêts sont payés sur le capital restant.", C: "C – Je ne suis pas d'accord." },
  en: { A: "A – I agree to the extension. Within three months I receive interest only, no principal.", B: "B – I agree that only interest, no principal, is paid within three months. I choose the rising repayment plan: from 2027 my capital is repaid in steps according to the schedule in the portal, and interest is paid on the remaining capital.", C: "C – I do not agree." },
};
const CONFIRM_L: Record<Lang, { subject: string; got: string; next: Record<string, string>; change: string; thanks: string }> = {
  nl: { subject: "Bevestiging van uw keuze – EVChargeking", got: "We hebben uw keuze goed ontvangen:", next: { A: "Zodra alle investeerders hun keuze hebben bevestigd, ontvangt u een e-mail van Winwinner om het addendum bij uw contract te ondertekenen, met daarin uw keuze.", B: "De planning van het stijgend terugbetalingsplan staat in het portaal. Daarna ontvangt u een e-mail van Winwinner om het addendum te ondertekenen.", C: "We nemen binnen de 5 werkdagen contact met u op. Uw bestaande overeenkomst blijft ongewijzigd van toepassing." }, thank: "Hartelijk dank voor uw vertrouwen en uw steun aan EVChargeking.", change: "U ontvangt binnenkort een e-mail van info@winwinner.be om uw contract aan te passen.", thanks: "Met vriendelijke groeten," },
  fr: { subject: "Confirmation de votre choix – EVChargeking", got: "Nous avons bien reçu votre choix :", next: { A: "Dès que tous les investisseurs auront confirmé leur choix, vous recevrez un e-mail de Winwinner pour signer l'avenant à votre contrat, qui reprend votre choix.", B: "Le calendrier du plan de remboursement croissant figure dans le portail. Vous recevrez ensuite un e-mail de Winwinner pour signer l'avenant.", C: "Nous vous contacterons dans les 5 jours ouvrables. Votre contrat existant reste d'application sans modification." }, thank: "Merci beaucoup pour votre confiance et votre soutien envers EVChargeking.", change: "Vous recevrez bientôt un e-mail de info@winwinner.be pour modifier votre contrat.", thanks: "Cordialement," },
  en: { subject: "Confirmation of your choice – EVChargeking", got: "We have received your choice:", next: { A: "As soon as all investors have confirmed their choice, you will receive an e-mail from Winwinner to sign the addendum to your contract, which records your choice.", B: "The schedule of the rising repayment plan is in the portal. You will then receive an e-mail from Winwinner to sign the addendum.", C: "We will contact you within 5 working days. Your existing agreement continues to apply unchanged." }, thank: "Thank you for your trust and support in EVChargeking.", change: "You will soon receive an e-mail from info@winwinner.be to amend your contract.", thanks: "Kind regards," },
};
// auto: registered by the portal for an investor who did not answer (see bel-inv-reminders). Such a choice is tagged, stays changeable and gets its own mail.
export async function applyChoice(a: SupabaseClient, inv: any, c: { choice: string; wish?: string; reason?: string; by_admin?: string; note?: string; ip?: string; auto?: boolean }) {
  const { error } = await a.from("inv_choices").upsert({ investor_id: inv.id, choice: c.choice, wish: c.choice === "B" ? c.wish || null : null, reason: c.choice === "C" ? c.reason || null : null, confirmed_at: new Date().toISOString(), auto: !!c.auto });
  if (error) throw new Error(error.message);
  await a.from("inv_choice_log").insert({ investor_id: inv.id, choice: c.choice, wish: c.wish || null, reason: c.reason || null, by_admin: c.by_admin || null, note: c.note || null, ip: c.ip || null });
  for (const kind of ["B", "C"]) {
    if (kind === c.choice) await a.from("inv_followups").upsert({ investor_id: inv.id, kind, status: "open", due_date: addWorkingDays(kind === "B" ? 10 : 5) }, { onConflict: "investor_id,kind" });
    else await a.from("inv_followups").update({ status: "cancelled" }).eq("investor_id", inv.id).eq("kind", kind);
  }
  if (c.auto) {
    await sendMail(a, { to: inv.email, kind: "choice-auto", lang: "nl", subject: "Automatische registratie van keuze B – EVChargeking", cta: { url: APP_URL, label: "Naar het investeerdersportaal" }, text: `${hello(inv.first_name, "nl")}\n\nWij hebben van u geen keuze ontvangen voor de aanpassing van uw lening aan EVChargeking (Some BV). Zoals aangekondigd hebben wij daarom voor u keuze ${c.choice} geregistreerd.\n\nKeuze B verandert niets aan de einddatum van uw lening. De eerstvolgende betaling verschuift: zij gebeurt ten laatste drie maanden na de vervaldatum van dit jaar.\n\nUw rechten. U heeft het recht om tegen deze automatische keuze te protesteren. Zij is juridisch niet bindend zolang u de contractwijziging niet heeft ondertekend via het Winwinner-platform. U kunt uw keuze nog altijd zelf wijzigen in het investeerdersportaal, of door op deze e-mail te antwoorden.\n\nMet vriendelijke groeten,\n\nErwin Raets\nCEO, EVChargeking (Some BV)` });
    return;
  }
  await sendChoiceConfirmation(a, inv, c.choice);
}

// The confirmation mail of a choice (also used to resend mails that failed).
export async function sendChoiceConfirmation(a: SupabaseClient, inv: any, choice: string): Promise<boolean> {
  const L = pickLang(inv.lang), T = CONFIRM_L[L];
  return sendMail(a, { to: inv.email, kind: "choice", lang: L, subject: T.subject, text: `${hello(inv.first_name, L)}\n\n${T.got}\n\n${CHOICE_L[L][choice]}\n\n${T.next[choice]}${isWinwinlening(inv.tranche) ? `\n\n${WIN_NOTE[L]}` : ""}\n\n${T.thank}\n\n${T.change}\n\n${T.thanks}\nErwin Raets, EVChargeking` });
}

export function strong(p: string): boolean {
  const types = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  return p.length >= 12 && p.length <= 128 && types >= 3 && !/(.)\1\1/su.test(p);
}

// ---- personal invitation (Steve, 8 November 2026): the investor already has an account under this e-mail address; one
// button sets the password and signs in. No-reply: questions go through the portal. The link stays valid until the
// deadline (at least 7 days), is not used up by opening it, and the first sign-in after it needs no extra code.
const eur0 = (n: number) => new Intl.NumberFormat("nl-BE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);
export async function sendInvite(a: SupabaseClient, inv: { id: string; email: string; first_name?: string | null; status: string; invested?: number | string | null }, opts: { cc?: boolean; campaign?: string } = {}): Promise<boolean> {
  const st = await settings(a);
  const deadline = st.deadline ? new Date(st.deadline) : new Date(Date.now() + 7 * 86400_000);
  const expires = new Date(Math.max(deadline.getTime(), Date.now() + 7 * 86400_000));
  const code = randomCode();
  await a.from("inv_links").delete().eq("investor_id", inv.id);
  await a.from("inv_links").insert({ code_hash: await sha256(code), investor_id: inv.id, expires_at: expires.toISOString() });
  const url = `${APP_URL}/#/wachtwoord?code=${encodeURIComponent(code)}&uitnodiging=1`;
  const m = inviteContent(inv, url, deadline, expires);
  return await sendMail(a, { to: inv.email, kind: "invite", lang: "nl", noreply: true, cc: opts.cc ? "info@winwinner.be" : undefined, campaign: opts.campaign, subject: m.subject, cta: m.cta, text: m.text });
}
// Reminder for Winwinner investors who have not made a choice yet. Refers to the first invitation; no new link (they log in on the portal).
export function reminderContent(inv: { email: string; first_name?: string | null; tranche?: string | null }, deadline: Date, extra?: string | null): { subject: string; text: string; cta: { url: string; label: string } } {
  const D = nlDate(deadline);
  const text = `${hello(inv.first_name, "nl")}

Eerder ontving u een e-mail over de voorgestelde verlenging van uw lening aan EVChargeking (Some BV). Met deze herinnering vragen wij u vriendelijk om uw keuze (A, B of C) te maken.

De uiterste datum is ${D}. U bent daartoe niet verplicht, maar wij stellen het op prijs als u tijdig antwoordt. De eerstvolgende geplande betaling (14 november 2026) valt vóór die datum en blijft in afwachting van uw antwoord.

U maakt uw keuze in het investeerdersportaal. Meld u aan op ${APP_URL} met uw e-mailadres (${inv.email}) en uw wachtwoord. Bent u uw wachtwoord vergeten, klik dan op "Wachtwoord vergeten" en u ontvangt meteen een nieuwe link.${extra ? `\n\n${extra}` : ""}
${isWinwinlening(inv.tranche) ? `\n${WIN_NOTE.nl}\n\n**Behoud van uw fiscaal voordeel op optie A en B is gegarandeerd.**` : ""}

Vragen? Stuur ze naar info@evchargeking.com of info@winwinner.be. Beide adressen zijn in kopie (cc) van deze e-mail.

Hartelijk dank voor uw vertrouwen.

Met vriendelijke groeten,

Erwin Raets
Zaakvoerder, EVChargeking (Some BV)`;
  return { subject: "Herinnering: uw keuze voor de EVChargeking-lening", text, cta: { url: APP_URL, label: "Naar het investeerdersportaal" } };
}
export async function sendReminder(a: SupabaseClient, inv: { id: string; email: string; first_name?: string | null; tranche?: string | null }, campaign?: string): Promise<boolean> {
  const { data } = await a.from("inv_settings").select("value").eq("key", "deadline").maybeSingle();
  const parsed = new Date(String(data?.value || ""));
  const deadline = isNaN(parsed.getTime()) ? new Date(Date.now() + 7 * 86400_000) : parsed;
  // A campaign with extra text asks the investor to answer the e-mail: then the mail is a normal one (replies go to REPLY, copied to the info addresses).
  const { data: camp } = campaign ? await a.from("inv_campaigns").select("extra_text").eq("id", campaign).maybeSingle() : { data: null };
  const extra = camp?.extra_text || null;
  const m = reminderContent(inv, deadline, extra);
  return await sendMail(a, { to: inv.email, kind: "reminder", lang: "nl", noreply: !extra, cc: "info@evchargeking.com,info@winwinner.be", campaign, subject: m.subject, cta: m.cta, text: m.text });
}
// The invitation exactly as it is sent; also used for the preview in Beheer (with a dummy link).
// Winwinlening (state-backed) investors: Winwinner executes the choice; subject to signing via the Winwinner platform and possibly PMV validation.
const WIN_NOTE: Record<Lang, string> = {
  nl: "Voor de Winwinlening (door de staat gesteund) wordt u door Winwinner gecontacteerd om uw keuze uit te voeren. Dit gebeurt onder alle voorbehoud van de ondertekening van de definitieve overeenkomst via het Winwinner-platform, en mogelijk onder voorbehoud van validatie door PMV.",
  fr: "Pour le prêt Winwinlening (soutenu par l'État), Winwinner vous contactera pour exécuter votre choix. Cela se fait sous réserve de la signature de l'accord définitif via la plateforme Winwinner et, le cas échéant, sous réserve de validation par PMV.",
  en: "For the Winwinlening (state-backed loan), Winwinner will contact you to execute your choice. This is subject to the signing of the definitive agreement via the Winwinner platform and possibly subject to validation by PMV.",
};
export const isWinwinlening = (tranche?: string | null): boolean => String(tranche || "").startsWith("winwin");
export function inviteContent(inv: { email: string; first_name?: string | null; invested?: number | string | null; tranche?: string | null }, url: string, deadline: Date, expires: Date): { subject: string; text: string; cta: { url: string; label: string } } {
  const D = nlDate(deadline);
  const text = `${hello(inv.first_name, "nl")}

U investeerde in 2024 via Winwinner in EVChargeking (Some BV). Bedankt daarvoor. We hebben belangrijk nieuws en vragen uw steun.

## WAT VERANDERT ER?

EVChargeking wordt deel van de Belinus-groep. Deze transactie wordt nu afgerond en duurt nog ongeveer drie maanden. Vanaf 2027:
• worden onze laadpalen verkocht als Belinus-product;
• krijgen we toegang tot een Europees netwerk van verkoopkanalen;
• lanceren we een leasemodel voor laadpalen voor bedrijven in België.

## WAAROM VRAGEN WE DIT NU?

We willen open zijn: EVChargeking heeft op korte termijn nood aan liquiditeit, voor drie zaken:
1. De lancering in 2027 van een nieuw laadstation voor bedrijven, aangeboden in lease.
2. De verdere ontwikkeling van de ETAPpro, zodat die conform blijft met de nieuwe Europese productregels (o.a. ISO 15118, vanaf januari 2027).
3. De uitbreiding van ons technisch team, om de productie te beheersen, in het bijzonder de aankoop van elektronische componenten en onze "made in EU"-strategie.

De integratie in de Belinus-groep moet de continuïteit van het bedrijf waarborgen. Daarom is uw snelle antwoord belangrijk.

## ONS VOORSTEL

• De looptijd van uw lening wordt met één jaar verlengd.
• De volgende betaling bevat enkel de interesten, geen kapitaal, en gebeurt binnen de drie maanden.
• Vanaf 2027 loopt alles verder zoals gepland, maar één jaar langer.
De rentevoet blijft dezelfde. U ontvangt dus één jaar extra interest.

## UW KEUZE

A – Ik ga akkoord met de verlenging. Binnen de drie maanden ontvang ik enkel de interesten, geen kapitaal.
B – Ik ga akkoord dat binnen de drie maanden enkel de interesten worden betaald, geen kapitaal. Ik kies het stijgend terugbetalingsplan: vanaf 2027 wordt mijn kapitaal in stappen terugbetaald volgens de planning in het portaal, en de interesten worden betaald op het resterende kapitaal.
C – Ik ga niet akkoord. Vermeld kort waarom; we nemen binnen de 5 werkdagen contact met u op. Uw bestaande overeenkomst blijft dan ongewijzigd van toepassing.
${isWinwinlening(inv.tranche) ? "\n**Behoud van uw fiscaal voordeel op optie A en B is gegarandeerd.**\n" : ""}

## UW ACCOUNT STAAT KLAAR – UW KEUZE UITERLIJK OP ${D.toUpperCase()}

We vragen u om binnen 7 kalenderdagen te antwoorden, uiterlijk op ${D}. U bent daartoe niet verplicht. Onze eerstvolgende geplande betaling (14 november 2026) valt echter vóór die datum en blijft in afwachting van uw antwoord.

U hebt al een account in ons investeerdersportaal. Uw gebruikersnaam is het e-mailadres waarop deze e-mail is gericht: ${inv.email}

Klik op de knop hieronder, kies een wachtwoord en u komt meteen bij uw investering${inv.invested ? ` (${eur0(Number(inv.invested))})` : ""}, uw betaalschema en uw keuze.

${url}

Deze knop is persoonlijk en werkt tot en met ${nlDate(expires)}. Stuur deze e-mail niet door.

Daarna meldt u zich aan op ${APP_URL} met uw e-mailadres en wachtwoord. Voor uw veiligheid vragen we vanaf de volgende keer bij elke aanmelding ook een code van 6 cijfers, die u per e-mail ontvangt.

U ontvangt een e-mail ter bevestiging van uw keuze. Zodra alle investeerders hun keuze hebben bevestigd, ontvangt u een e-mail van Winwinner om het addendum bij uw contract te ondertekenen, met daarin uw keuze.${isWinwinlening(inv.tranche) ? `\n\n${WIN_NOTE.nl}` : ""}

## VRAGEN? MAAK EEN AFSPRAAK IN HET PORTAAL

Kom langs op een van onze investeerdersdagen, bij EVChargeking, Probastraat 21, 2235 Westmeerbeek, telkens van 10 tot 12 uur, met koffie en iets lekkers:
• zaterdag 28 november 2026
• zaterdag 5 december 2026

U kiest zelf hoe we elkaar spreken: een bezoek op een investeerdersdag (met maximaal twee personen), een videogesprek of een terugbelverzoek. Na het aanmelden kiest u uw dag en uur onder "Maak een afspraak". U krijgt meteen een bevestiging met een uitnodiging voor uw agenda.

Werkt de knop niet meer? Ga naar ${APP_URL}, klik op "Wachtwoord vergeten" en vul uw e-mailadres in. U krijgt dan meteen een nieuwe link.

## BELINUS IN 2027

Belinus lanceert volgend jaar een residentiële natrium-ionbatterij, made in Belgium: lithiumvrij, veilig en met 15 jaar garantie. Ze maakt deel uit van een totaalpakket met een slim zonnepaneel (in partnerschap met LONGi), een hybride SiC-omvormer, energieopslag, de ETAPpro-laadpaal van EVChargeking en een AI-energiebeheersysteem. Bekijk het aanbod: https://www.belinus.com/b2c/index.html

Antwoorden op deze e-mail kan niet. Stel uw vragen aan info@evchargeking.com of info@winwinner.be. Winwinner is in kopie (cc) van deze e-mail.

Hartelijk dank voor uw vertrouwen.

Met vriendelijke groeten,

Erwin Raets
Zaakvoerder, EVChargeking (Some BV)

Steve Van Beirs
CEO, Belinus`;
  return { subject: `EVChargeking wordt deel van de Belinus-groep – uw keuze uiterlijk op ${D}`, cta: { url, label: "Activeer uw account en maak uw keuze" }, text };
}
export async function invitePreview(a: SupabaseClient, inv: { email: string; first_name?: string | null; invested?: number | string | null; tranche?: string | null }): Promise<{ subject: string; html: string; from: string; to: string }> {
  const st = await settings(a);
  const deadline = st.deadline ? new Date(st.deadline) : new Date(Date.now() + 7 * 86400_000);
  const expires = new Date(Math.max(deadline.getTime(), Date.now() + 7 * 86400_000));
  const m = inviteContent(inv, `${APP_URL}/#/wachtwoord?code=VOORBEELD&uitnodiging=1`, deadline, expires);
  return { subject: m.subject, html: html(m.text, m.cta, "nl", true), from: `${FROM_NAME} <${NOREPLY}>`, to: inv.email };
}

// ---- messages: admins write to an investor. The mail comes from noreply@evchargeking.com with a Reply-To, so it can be
// answered. The investor can also answer in the portal.
export const MSG_FROM = Deno.env.get("INV_MSG_FROM") || "noreply@evchargeking.com";
// With INV_REPLY_DOMAIN (a receiving Mailgun domain of EVChargeking with a route to bel-inv-inbound) an answer by e-mail lands
// in the investor's thread. Without it the answer goes to the mailbox of EVChargeking.
const REPLY_DOMAIN = Deno.env.get("INV_REPLY_DOMAIN") || "";
export const replyAddress = (messageId: string) => REPLY_DOMAIN ? `bericht-${messageId}@${REPLY_DOMAIN}` : REPLY;
export async function mailMessage(a: SupabaseClient, inv: { email: string; first_name?: string | null; lang?: string | null }, body: string, messageId: string): Promise<boolean> {
  const L = pickLang(inv.lang);
  const T = {
    nl: ["Nieuw bericht van EVChargeking", "U hebt een nieuw bericht in het investeerdersportaal:", "U kunt gewoon op deze e-mail antwoorden, of antwoorden in het portaal.", "Bekijk in het portaal", REPLY_DOMAIN ? "U kunt op deze e-mail antwoorden. Uw antwoord komt bij uw berichten in het portaal." : "U kunt op deze e-mail antwoorden of antwoorden in het portaal."],
    fr: ["Nouveau message d'EVChargeking", "Vous avez un nouveau message dans le portail investisseurs :", "Vous pouvez simplement répondre à cet e-mail, ou répondre dans le portail.", "Voir dans le portail", REPLY_DOMAIN ? "Vous pouvez répondre à cet e-mail. Votre réponse sera ajoutée à vos messages dans le portail." : "Vous pouvez répondre à cet e-mail ou répondre dans le portail."],
    en: ["New message from EVChargeking", "You have a new message in the investor portal:", "You can simply reply to this e-mail, or reply in the portal.", "View in the portal", REPLY_DOMAIN ? "You can reply to this e-mail. Your answer is added to your messages in the portal." : "You can reply to this e-mail or reply in the portal."],
  }[L];
  const url = `${APP_URL}/#/berichten`;
  return await sendMail(a, { to: inv.email, kind: "message", lang: L, from: MSG_FROM, replyTo: replyAddress(messageId), foot: `EVChargeking (Some BV), Probastraat 21, 2235 Westmeerbeek<br>${T[4]}`, subject: T[0], cta: { url, label: T[3] }, text: `${hello(inv.first_name, L)}\n\n${T[1]}\n\n${body}\n\n${T[2]}\n\n${url}` });
}

// Calendar invitation (.ics). Same UID per appointment; a moved appointment is sent with METHOD:REQUEST and a higher SEQUENCE so calendars update it.
const icsT = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z/, "Z");
export function icsEvent(b: { id: string; title: string; start: string; end: string; location?: string; url?: string; desc: string; sequence?: number; method?: "PUBLISH" | "REQUEST" }): string {
  const e = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Clavoris//Investeerdersportaal//NL", `METHOD:${b.method || "PUBLISH"}`, "BEGIN:VEVENT", `UID:${b.id}@${new URL(APP_URL).host}`, `DTSTAMP:${icsT(new Date())}`, ...(b.sequence ? [`SEQUENCE:${b.sequence}`] : []), `DTSTART:${icsT(b.start)}`, `DTEND:${icsT(b.end)}`, `SUMMARY:${e(b.title)}`, ...(b.location ? [`LOCATION:${e(b.location)}`] : []), ...(b.url ? [`URL:${b.url}`] : []), `DESCRIPTION:${e(b.desc)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}

// ---- booking confirmation (investor day, video call or call-back). bel-inv sends it; bookingPreview shows it in Beheer. ----
export type BookingB = { starts_at: string; meet_url?: string | null; inv_events?: { title: string; address: string } | null };
export function bookingDetail(kind: string, b: BookingB, arrival: string | null, persons: number, phone: string | null, s: Record<string, any>, l: Lang): string {
  const when = dateIn(b.starts_at, true, l);
  const W = { nl: { arr: "Aankomst", per: "Personen", adr: "Adres", sweet: "Met koffie en iets lekkers.", dt: "Datum en uur", link: "Link naar het gesprek", later: "U ontvangt de link naar het gesprek vóór de afspraak per e-mail.", call: "Wij bellen u op" }, fr: { arr: "Arrivée", per: "Personnes", adr: "Adresse", sweet: "Avec café et douceurs.", dt: "Date et heure", link: "Lien vers l'entretien", later: "Vous recevrez le lien vers l'entretien par e-mail avant le rendez-vous.", call: "Nous vous appellerons au" }, en: { arr: "Arrival", per: "People", adr: "Address", sweet: "With coffee and something sweet.", dt: "Date and time", link: "Link to the call", later: "You will receive the link to the call by e-mail before the appointment.", call: "We will call you on" } }[l];
  return kind === "visit" ? `${eventTitle(b.inv_events!.title, l)}\n${W.arr}: ${arrival || "10:00"}\n${W.per}: ${persons}\n${W.adr}: ${b.inv_events!.address}\n${W.sweet}`
    : kind === "video" ? `${W.dt}: ${when}\n${(b.meet_url || s.video_url) ? W.link + ": " + (b.meet_url || s.video_url) : W.later}`
    : `${W.dt}: ${when}\n${W.call} ${phone}.`;
}
export function bookingMail(kind: string, b: BookingB, arrival: string | null, persons: number, phone: string | null, s: Record<string, any>, first: string | null | undefined, L: Lang): { subject: string; text: string } {
  const K = KIND_L[L][kind];
  const BT = { nl: [`Bevestiging van uw afspraak: ${K}`, "Uw afspraak is bevestigd.", "Afspraak verplaatsen of annuleren kan in het portaal:", "Met vriendelijke groeten,"], fr: [`Confirmation de votre rendez-vous : ${K}`, "Votre rendez-vous est confirmé.", "Vous pouvez déplacer ou annuler le rendez-vous dans le portail :", "Cordialement,"], en: [`Confirmation of your appointment: ${K}`, "Your appointment is confirmed.", "You can move or cancel the appointment in the portal:", "Kind regards,"] }[L];
  return { subject: BT[0], text: `${hello(first, L)}\n\n${BT[1]}\n\n${K}\n${bookingDetail(kind, b, arrival, persons, phone, s, L)}\n\n${BT[2]} ${APP_URL}/afspraak\n\n${BT[3]}\nEVChargeking` };
}
// Preview in Beheer: a visit on the first active investor day, first arrival time, one person, sent from the investor-mail address.
export async function bookingPreview(a: SupabaseClient, kind: string): Promise<{ subject: string; html: string; from: string; to: string; replyTo: string; attachment: string }> {
  const s = await settings(a);
  const { data: ev } = await a.from("inv_events").select("id, title, address, starts_at").eq("active", true).order("starts_at").limit(1).maybeSingle();
  const { data: sl } = ev ? await a.from("inv_event_slots").select("start_time").eq("event_id", ev.id).order("start_time").limit(1).maybeSingle() : { data: null };
  const b: BookingB = { starts_at: ev?.starts_at || new Date().toISOString(), inv_events: { title: ev?.title || "Investeerdersdag", address: ev?.address || "EVChargeking, Probastraat 21, 2235 Westmeerbeek" } };
  const m = bookingMail(kind, b, sl?.start_time || "10:00", 1, null, s, "Jan", "nl");
  return { subject: m.subject, html: html(m.text, undefined, "nl", false, ""), from: `${FROM_NAME} <${FROM_ADDR}>`, to: "jan@voorbeeld.be", replyTo: REPLY, attachment: "afspraak.ics" };
}

// ---- Full previews of the automated mails (Beheer > Automatische e-mails). The texts follow the same wording as the
// mails above, filled with sample data. Keep in step with the mail that is actually sent when the wording changes.
export async function automatedPreview(a: SupabaseClient, kind: string): Promise<{ subject: string; html: string; from: string; to: string } | null> {
  const L = "nl" as Lang, to = "voorbeeld@investeerder.be";
  const fromFull = `${FROM_NAME} <${FROM_ADDR}>`, noreplyFrom = `${FROM_NAME} <${NOREPLY}>`;
  const st = await settings(a);
  const notify = st.notify_email || "erwin@evchargeking.com";
  const when = dateIn(new Date(Date.now() + 7 * 86400_000).toISOString(), true, L);
  const K = KIND_L[L].video, link: string | null = st.video_url || null;
  switch (kind) {
    case "access-link": {
      const url = `${APP_URL}/#/wachtwoord?code=VOORBEELD`, T = ACCESS.nl;
      return { subject: T.first, html: html(`${hello("Jan", L)}\n\n${T.body(url)}\n\n${T.thanks}`, { url, label: T.label }, L, true), from: noreplyFrom, to };
    }
    case "login-code":
      return { subject: "Uw aanmeldcode: 123456", html: html("Uw aanmeldcode voor het Investeerdersportaal EVChargeking is:\n\n123456\n\nDe code is 10 minuten geldig en kan één keer gebruikt worden.\n\nHebt u zich niet net aangemeld? Deel deze code dan niet en wijzig uw wachtwoord.", undefined, L), from: fromFull, to };
    case "choice": {
      const T = CONFIRM_L.nl;
      return { subject: T.subject, html: html(`${hello("Jan", L)}\n\n${T.got}\n\n${CHOICE_L.nl.A}\n\n${T.next.A}\n\n${T.thank}\n\n${T.change}\n\n${T.thanks}\nErwin Raets, EVChargeking`, undefined, L), from: fromFull, to };
    }
    case "booking-moved": {
      const MV = ["Uw afspraak is verplaatst: " + K, `Uw afspraak is verplaatst naar ${when}.`, "Afspraak verplaatsen of annuleren kan in het portaal:", "Met vriendelijke groeten,"];
      const det = `${K}: ${when}${link ? "\nLink: " + link : ""}`;
      return { subject: MV[0], html: html(`${hello("Jan", L)}\n\n${MV[1]}\n\n${det}\n\n${MV[2]} ${APP_URL}/afspraak\n\n${MV[3]}\nEVChargeking`, undefined, L), from: fromFull, to };
    }
    case "booking-cancel":
      return { subject: "Uw afspraak is geannuleerd – EVChargeking", html: html(`Uw afspraak (${K}, ${when}) is geannuleerd.\n\nEen nieuwe afspraak maken kan via ${APP_URL}/afspraak`, undefined, L), from: fromFull, to };
    case "booking-reminder":
      return { subject: "Herinnering: uw afspraak begint over 15 minuten – EVChargeking", html: html(`${hello("Jan", L)}\n\nUw afspraak begint over 15 minuten.\n\n${K}: ${when}${link ? "\nLink: " + link : ""}\n\nMet vriendelijke groeten,\nEVChargeking`, undefined, L), from: fromFull, to };
    case "booking-notice":
      return { subject: "Nieuwe afspraak: Jan Janssen (Videogesprek)", html: html(`Nieuwe afspraak via het investeerdersportaal.\n\nInvesteerder: Jan Janssen (${to})\nVideogesprek\nDatum en uur: ${when}\nOnderwerp: Voorbeeld\nBericht: Voorbeeldbericht`, undefined, L), from: fromFull, to: notify };
    case "message": {
      const url = `${APP_URL}/#/berichten`;
      const text = `${hello("Jan", L)}\n\nU hebt een nieuw bericht in het investeerdersportaal:\n\nDit is een voorbeeldbericht van de beheerder.\n\nU kunt gewoon op deze e-mail antwoorden, of antwoorden in het portaal.\n\n${url}`;
      return { subject: "Nieuw bericht van EVChargeking", html: html(text, { url, label: "Bekijk in het portaal" }, L, false, `EVChargeking (Some BV), Probastraat 21, 2235 Westmeerbeek<br>U kunt op deze e-mail antwoorden. Uw antwoord komt bij uw berichten in het portaal.`), from: `${FROM_NAME} <${MSG_FROM}>`, to };
    }
    case "message-in":
      return { subject: "Nieuw bericht van Jan Janssen", html: html(`Jan Janssen antwoordde in het investeerdersportaal:\n\nVoorbeeldbericht\n\nBekijk en antwoord: ${APP_URL}/#/investeerders/VOORBEELD`, undefined, L), from: fromFull, to: notify };
    default: return null;
  }
}

// Terms of use of the investor platform. Every investor accepts the current version (with the consent to receive e-mails) at the first login and again at the next login after each change of TERMS_VERSION. Bump the version with the text.
export const TERMS_VERSION = "2026-12-09";
export function termsState(inv: any) {
  const ok = !!inv && inv.terms_version === TERMS_VERSION && inv.terms_email_consent === true;
  return { version: TERMS_VERSION, pending: !!inv && !ok, accepted_at: inv?.terms_accepted_at || null, accepted_version: inv?.terms_version || null };
}

// Use agreement of the admin account (see admin-terms.ts): who still has to accept the current version.
import { ADMIN_TERMS } from "./admin-terms.ts";
export const ADMIN_TERMS_VERSION = ADMIN_TERMS.version;
export async function adminTermsPending(a: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await a.from("inv_admin_terms").select("version").eq("user_id", userId).eq("version", ADMIN_TERMS_VERSION).maybeSingle();
  if (error) { console.error("admin terms", error.message); return false; } // a missing table must not lock the admins out
  return !data;
}
