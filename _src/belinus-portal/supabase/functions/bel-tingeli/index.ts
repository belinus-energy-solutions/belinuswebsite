// bel-tingeli — the Belinus portal as a business on Tingeli (Tingeli Business API v2).
// Brief and status report: Nextcloud Documents/Tingeli/tingeli-business-api-v2-brief.md (section 8) and
// tingeli-business-api-v2-status-for-belinus.md. Shared client and outgoing ticket messages: _shared/tingeli.ts.
//
// 1. Webhook receiver (called by Tingeli; recognised by the Tingeli-Event header):
//    signature v1 = HMAC-SHA256(secret, "<timestamp>.<raw body>"), timestamp at most 300 s old, every delivery id once.
//    contact.connected / contact.disconnected / message.created / action.invoked / message.read.
//    Ticket rules for a customer message (Steve, 9 Dec 2026):
//      1. a Reply on a message tagged with a ticket            -> that ticket
//      2. no reply, a ticket-tagged message less than 24 h ago -> that ticket
//      3. otherwise                                            -> a new ticket
//      ticket open/answered -> logged as the customer's reply and tagged; ticket closed -> kept in
//      bel_tingeli_pending and answered with "reopen / new request" buttons; no tap within 7 days -> a new ticket.
//    A staff message written in the Tingeli app is logged as a staff answer: its ref, else the context ticket (no
//    24 h limit), else the customer's latest open ticket flagged "check ticket", else a new ticket.
// 2. Portal actions (POST { action }):
//    public:  config | waitlist { email, lang } | signin_start { phone? } | signin_poll { handle }
//    staff:   status | contacts { refresh? } | invite { user_ids[] } | staff_map | staff_map_set { staff_id, profile_id }
//    super:   waitlist_list | set_live { on }
//    job:     expire_pending   (pg_cron, header x-bel-cron = bel_private_config.tingeli_cron_key)
//    tests:   sandbox { op, ... } (same header): the calls of the Tingeli sandbox, with TINGELI_SANDBOX_KEY
// Secrets: TINGELI_API_KEY, TINGELI_WEBHOOK_SECRET, TINGELI_OIDC_CLIENT_ID, TINGELI_OIDC_CLIENT_SECRET; for the
// tests TINGELI_SANDBOX_KEY and TINGELI_SANDBOX_WEBHOOK_SECRET. Optional TINGELI_OIDC_ISSUER, TINGELI_API_BASE,
// TINGELI_RETURN_URL (default: the portal address).
// Setting bel_settings.tingeli_signin_live: off = the Tingeli button opens the "Soon available" pop-up.
// Deploy: --no-verify-jwt (the function checks each caller itself).
import QRCode from "npm:qrcode@1.5.4";
import { adminClient, anonClient, APP_URL, audit, clientIp, cors, displayName, isStaff, json, jwtClaims, jwtOf, notifyDesk, pickLang, randomCode, requireUser, sameSecret, sendMail, sha256, type Lang, type Profile } from "../_shared/bel.ts";
import { mockCalls, retagTicket, sendTicketMessage, T_BASE, tagMessage, tApi, ticketLabel, tingeliConfigured, tingeliMock, type TContact, type TEnv } from "../_shared/tingeli.ts";

const ISSUER = (Deno.env.get("TINGELI_OIDC_ISSUER") || "https://auth.tingeli.com/business").replace(/\/$/, "");
const DAY = 86400_000;
const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const str = (v: unknown, n: number) => { const t = String(v ?? "").replace(/\r\n/g, "\n").trim(); return t ? t.slice(0, n) : ""; };
const isEmail = (s: string) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(s);
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmacHex(secret: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
}
const b64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

const TXT: Record<string, Record<Lang, string>> = {
  closedAsk: {
    nl: "Uw vraag {n} – {title} is afgesloten. Wilt u deze vraag heropenen, of een nieuwe vraag openen met dit bericht?",
    fr: "Votre demande {n} – {title} est clôturée. Souhaitez-vous la rouvrir, ou ouvrir une nouvelle demande avec ce message ?",
    en: "Your request {n} – {title} has been closed. Would you like to reopen it, or open a new request with this message?",
  },
  btnReopen: { nl: "Vraag {n} heropenen", fr: "Rouvrir la demande {n}", en: "Reopen request {n}" },
  btnNew: { nl: "Nieuwe vraag openen", fr: "Ouvrir une nouvelle demande", en: "Open a new request" },
  reopened: { nl: "Vraag {n} is heropend.", fr: "La demande {n} est rouverte.", en: "Request {n} has been reopened." },
  opened: { nl: "We openden vraag {n} – {title} voor u.", fr: "Nous avons ouvert la demande {n} – {title} pour vous.", en: "We opened request {n} – {title} for you." },
  invite: { nl: "Volg uw dossier en stel uw vragen aan Belinus via Tingeli.", fr: "Suivez votre dossier et posez vos questions à Belinus via Tingeli.", en: "Follow your file and ask Belinus your questions on Tingeli." },
  subject: { nl: "Bericht via Tingeli", fr: "Message via Tingeli", en: "Message via Tingeli" },
  liveS: { nl: "Aanmelden met Tingeli is nu beschikbaar", fr: "La connexion avec Tingeli est disponible", en: "Signing in with Tingeli is now available" },
  liveT: {
    nl: "Hallo,\n\nU vroeg ons om u te verwittigen: u kunt zich nu met Tingeli aanmelden op het Belinus-portaal. Kies op de aanmeldpagina \"Aanmelden met Tingeli\" en scan de QR-code met de Tingeli-app.\n\nNaar het portaal:\n{portal}\n\nOver Tingeli: https://www.tingeli.com\n\nDit is het enige bericht dat u hierover krijgt; uw adres is daarna uit deze lijst verwijderd.",
    fr: "Bonjour,\n\nVous nous avez demandé de vous prévenir : vous pouvez maintenant vous connecter au portail Belinus avec Tingeli. Sur la page de connexion, choisissez « Se connecter avec Tingeli » et scannez le code QR avec l'application Tingeli.\n\nVers le portail :\n{portal}\n\nÀ propos de Tingeli : https://www.tingeli.com\n\nC'est le seul message que vous recevrez à ce sujet ; votre adresse est ensuite supprimée de cette liste.",
    en: "Hello,\n\nYou asked us to let you know: you can now sign in to the Belinus portal with Tingeli. On the sign-in page choose \"Sign in with Tingeli\" and scan the QR code with the Tingeli app.\n\nTo the portal:\n{portal}\n\nAbout Tingeli: https://www.tingeli.com\n\nThis is the only message you will get about this; your address is then removed from this list.",
  },
};
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...cors, "Access-Control-Allow-Headers": cors["Access-Control-Allow-Headers"] + ", x-bel-cron" } });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const admin = adminClient();
  tingeliMock(false);
  const raw = await req.text();
  const privateValue = async (key: string) => String((await admin.from("bel_private_config").select("value").eq("key", key).maybeSingle()).data?.value || "");
  const SUPA = Deno.env.get("SUPABASE_URL")!, SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const setting = async (key: string) => (await admin.from("bel_settings").select("value").eq("key", key).maybeSingle()).data?.value;
  const live = async () => (await setting("tingeli_signin_live")) === true;

  // ---- what happens in bel-support is done by bel-support (one place for status, service levels and mails) ----
  async function support(asUser: string, payload: Record<string, unknown>): Promise<any> {
    const r = await fetch(`${SUPA}/functions/v1/bel-support`, { method: "POST", headers: { "content-type": "application/json", "x-bel-internal": SRK, apikey: Deno.env.get("SUPABASE_ANON_KEY") || "" }, body: JSON.stringify({ ...payload, as_user: asUser, channel: "tingeli" }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error("bel-support " + (j.error || r.status));
    return j;
  }
  const ticketById = async (id: unknown) => (isUuid(id) ? (await admin.from("bel_support_tickets").select("*").eq("id", id).maybeSingle()).data : null);
  const profileById = async (id: unknown) => (isUuid(id) ? (await admin.from("bel_profiles").select("id, email, full_name, first_name, last_name, role, status, lang").eq("id", id).maybeSingle()).data : null);

  // ================= 1. webhook =================
  if (req.headers.get("tingeli-event")) {
    const ts = req.headers.get("tingeli-timestamp") || "", sig = req.headers.get("tingeli-signature") || "", delivery = str(req.headers.get("tingeli-delivery"), 120);
    const secrets: [TEnv, string][] = [["prod", Deno.env.get("TINGELI_WEBHOOK_SECRET") || ""], ["sandbox", Deno.env.get("TINGELI_SANDBOX_WEBHOOK_SECRET") || ""]];
    // rule tests without Tingeli: a test secret in bel_private_config signs sandbox deliveries that are handled as a
    // dry run (nothing is sent to Tingeli). No row = this door does not exist.
    const testSecret = await privateValue("tingeli_test_webhook_secret");
    let env: TEnv | null = null, dry = false;
    if (testSecret.length >= 32) { const want = "v1=" + (await hmacHex(testSecret, `${ts}.${raw}`)); if (want.length === sig.length && sameSecret(want, sig)) { env = "sandbox"; dry = true; } }
    if (!env) for (const [e, sec] of secrets) { if (!sec) continue; const want = "v1=" + (await hmacHex(sec, `${ts}.${raw}`)); if (want.length === sig.length && sameSecret(want, sig)) { env = e; break; } }
    if (!env) return json({ error: "bad-signature" }, 401);
    const tsN = Number(ts);
    if (!Number.isFinite(tsN) || Math.abs(Date.now() / 1000 - tsN) > 300) return json({ error: "stale-timestamp" }, 401);
    if (!delivery) return json({ error: "no-delivery-id" }, 400);
    let ev: any;
    try { ev = JSON.parse(raw); } catch { return json({ error: "bad-json" }, 400); }
    const event = String(ev.event || req.headers.get("tingeli-event") || "");
    // every delivery id once: a repeat is acknowledged and not processed again
    const ins = await admin.from("bel_tingeli_deliveries").insert({ delivery_id: delivery, env, event });
    if (ins.error) return (ins.error as { code?: string }).code === "23505" ? json({ ok: true, duplicate: true }) : json({ error: "store-failed" }, 500);
    try {
      if (dry) tingeliMock(true);
      await handle(env, event, ev);
      return json(dry ? { ok: true, dry_run: mockCalls.map((c) => ({ method: c.method, path: c.path, body: c.body, idem: c.idem })) } : { ok: true });
    } catch (e) {
      // not processed: forget the delivery id so Tingeli's retry is handled
      console.error("bel-tingeli webhook", event, (e as Error).message);
      await admin.from("bel_tingeli_deliveries").delete().eq("delivery_id", delivery);
      return json({ error: "processing-failed" }, 500);
    }
  }

  async function contactRow(env: TEnv, ev: any): Promise<any> {
    const cid = str(ev.contact_id, 120);
    if (!cid) return null;
    const { data: row } = await admin.from("bel_tingeli_contacts").select("*").eq("env", env).eq("contact_id", cid).maybeSingle();
    if (row) return row;
    // first time we hear of this contact: link it through the external id we gave Tingeli (the portal profile id)
    const p = await profileById(ev.external_id);
    if (!p) return null;
    const { data: mine } = await admin.from("bel_tingeli_contacts").select("*").eq("env", env).eq("profile_id", p.id).maybeSingle();
    if (mine) { const { data: u } = await admin.from("bel_tingeli_contacts").update({ contact_id: cid, updated_at: new Date().toISOString() }).eq("id", mine.id).select("*").single(); return u; }
    const { data: created } = await admin.from("bel_tingeli_contacts").insert({ env, profile_id: p.id, contact_id: cid, status: "connected", source: "invitation", connected_at: new Date().toISOString() }).select("*").single();
    return created;
  }

  async function handle(env: TEnv, event: string, ev: any): Promise<void> {
    const now = new Date().toISOString();
    if (event === "contact.connected") {
      const cid = str(ev.contact_id, 120), source = ["invitation", "sign_in", "chat"].includes(ev.source) ? ev.source : "invitation";
      const patch = { contact_id: cid, status: "connected", source, display_name: str(ev.display_name, 120) || null, connected_at: now, disconnected_at: null, updated_at: now };
      const { data: byC } = await admin.from("bel_tingeli_contacts").select("id").eq("env", env).eq("contact_id", cid).maybeSingle();
      if (byC) { await admin.from("bel_tingeli_contacts").update(patch).eq("id", byC.id); return; }
      const p = await profileById(ev.external_id);
      if (p) {
        const { data: byP } = await admin.from("bel_tingeli_contacts").select("id").eq("env", env).eq("profile_id", p.id).maybeSingle();
        if (byP) await admin.from("bel_tingeli_contacts").update(patch).eq("id", byP.id);
        else await admin.from("bel_tingeli_contacts").insert({ env, profile_id: p.id, ...patch });
        await audit(admin, null, "tingeli-connected", p.email, { env, source });
      } else await admin.from("bel_tingeli_contacts").insert({ env, profile_id: null, ...patch }); // linked at the customer's next Tingeli sign-in
      return;
    }
    if (event === "contact.disconnected") {
      await admin.from("bel_tingeli_contacts").update({ status: "disconnected", disconnected_at: now, updated_at: now }).eq("env", env).eq("contact_id", str(ev.contact_id, 120));
      return;
    }
    if (event === "message.read") return;
    if (event === "action.invoked") {
      const { data: p } = await admin.from("bel_tingeli_pending").select("*").eq("env", env).eq("prompt_message_id", str(ev.message_id, 120)).is("resolved_at", null).maybeSingle();
      if (!p) return;
      const how = ev.action_id === "reopen" ? "reopen" : ev.action_id === "new" ? "new" : null;
      if (how) await resolvePending(p, how);
      return;
    }
    if (event !== "message.created") return;

    const mid = str(ev.message_id, 120);
    if (!mid) return;
    const { data: seen } = await admin.from("bel_tingeli_messages").select("id").eq("env", env).eq("message_id", mid).maybeSingle();
    if (seen) return;
    const row = await contactRow(env, ev);
    const customer = row?.profile_id ? await profileById(row.profile_id) : null;
    const files = Array.isArray(ev.attachments) ? ev.attachments.slice(0, 10) : [];
    const fileNote = files.length ? "\n\n" + files.map((f: any) => `[Bijlage in Tingeli: ${str(f.name, 120) || "bestand"}${f.mime ? ", " + str(f.mime, 60) : ""}]`).join("\n") : "";
    const text = (str(ev.text, 7000) || (files.length ? "(bijlage)" : "")) + fileNote;
    if (!customer || !row) {
      await notifyDesk("Tingeli: bericht van een niet-gekoppeld contact", `Een Tingeli-contact dat nog niet aan een portaalaccount gekoppeld is, stuurde een bericht (${env}). Het is niet in een ticket gezet.\n\nNaam in Tingeli: ${str(ev.display_name, 120) || "onbekend"}\n\n${text}`);
      return;
    }
    const contact: TContact = { id: row.id, env, profile_id: row.profile_id, contact_id: row.contact_id, status: row.status };
    const sentAt = new Date(ev.sent_at || ev.occurred_at || Date.now()).getTime();
    const refId = ev.ref?.type === "ticket" ? ev.ref.id : null, ctxId = ev.context_ref?.type === "ticket" ? ev.context_ref.id : null;
    const own = async (id: unknown) => { const t = await ticketById(id); return t && t.user_id === customer.id && !t.merged_into ? t : null; };
    const msg = { message_id: mid, text, sent_at: new Date(sentAt).toISOString() };

    // ---- a staff member wrote as Belinus Energy in the Tingeli app ----
    if (ev.sender === "staff") {
      const staffId = str(ev.staff_id, 80), staffName = str(ev.staff_name, 80) || "Belinus";
      let actor: any = null;
      if (staffId) {
        const { data: sm } = await admin.from("bel_tingeli_staff").upsert({ staff_id: staffId, env, staff_name: staffName, last_seen_at: now }, { onConflict: "staff_id" }).select("profile_id").single();
        const p = sm?.profile_id ? await profileById(sm.profile_id) : null;
        if (p && isStaff(p)) actor = p;
      }
      const known = !!actor;
      if (!actor) actor = (await admin.from("bel_profiles").select("id, email, full_name, first_name, last_name, role, status, lang").eq("role", "super").order("created_at").limit(1).maybeSingle()).data;
      if (!actor) throw new Error("no staff profile to record a Tingeli staff answer");
      let t = (await own(refId)) || (await own(ctxId)), flag = "";
      if (!t) {
        const { data: open } = await admin.from("bel_support_tickets").select("*").eq("user_id", customer.id).is("merged_into", null).neq("status", "closed").order("last_message_at", { ascending: false }).limit(1).maybeSingle();
        if (open) { t = open; flag = "Dit antwoord werd in Tingeli geschreven zonder ticket; het is op het laatst geopende ticket van de klant gezet. Controleer of dit het juiste ticket is."; }
      }
      let supportMsg: string | null = null;
      if (t) {
        const r = await support(actor.id, { action: "reply", id: t.id, body: text, tingeli_message_id: mid });
        supportMsg = r.message_id || null;
      } else {
        const r = await support(actor.id, { action: "create_for", user_id: customer.id, subject: subjectOf(text, pickLang(customer.lang)), category: "other", body: text.length < 5 ? text + " (Tingeli)" : text, tingeli_message_id: mid });
        t = await ticketById(r.id); supportMsg = r.message_id || null;
        flag = "Dit ticket is geopend door een antwoord dat in Tingeli geschreven werd zonder bestaand ticket.";
      }
      if (!known) flag = (flag ? flag + " " : "") + `Geschreven in Tingeli door ${staffName}; dit teamlid is nog niet gekoppeld aan een portaalgebruiker (Klanten, Tingeli).`;
      const fresh = (await ticketById(t.id)) || t;
      if (flag) {
        await admin.from("bel_support_messages").insert({ ticket_id: fresh.id, author_id: actor.id, staff: true, internal: true, body: flag, channel: "tingeli" });
        await admin.from("bel_support_events").insert({ ticket_id: fresh.id, actor_id: actor.id, kind: "tingeli_check", detail: { staff_id: staffId || null, staff_name: staffName } });
      }
      await tagMessage(admin, env, contact.contact_id, mid, fresh, "staff", supportMsg);
      await retagTicket(admin, fresh);
      return;
    }

    // ---- the customer wrote ----
    // a Reply on another ticket's message goes to that ticket even while a choice is pending
    const replied = ev.reply_to ? await own(refId) : null;
    const { data: pend } = await admin.from("bel_tingeli_pending").select("*").eq("env", env).eq("contact_id", contact.contact_id).is("resolved_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (pend && (!replied || replied.id === pend.ticket_id)) {
      if (new Date(pend.expires_at).getTime() < Date.now()) await resolvePending(pend, "expired");
      else {
        await admin.from("bel_tingeli_pending").update({ messages: [...(pend.messages || []), msg] }).eq("id", pend.id);
        await admin.from("bel_tingeli_messages").upsert({ env, contact_id: contact.contact_id, message_id: mid, ticket_id: null, direction: "in", sender: "contact", kind: "pending" }, { onConflict: "env,message_id" });
        return; // added to the same pending set; no second automatic answer
      }
    }
    let t = replied;                                                                   // rule 1
    if (!t && !ev.reply_to && ctxId) {                                                 // rule 2
      const at = new Date(ev.context_ref_at || 0).getTime();
      if (at && sentAt - at < DAY && sentAt - at > -300_000) t = await own(ctxId);
    }
    if (!t) { await newTicket(contact, customer, [msg]); return; }                     // rule 3
    if (t.status === "closed") { await askReopenOrNew(contact, customer, t, msg); return; }
    const r = await support(customer.id, { action: "reply", id: t.id, body: text, tingeli_message_id: mid });
    await tagMessage(admin, env, contact.contact_id, mid, (await ticketById(t.id)) || t, "contact", r.message_id || null);
  }

  function subjectOf(text: string, L: Lang): string {
    const first = text.split("\n")[0].replace(/\s+/g, " ").trim();
    return first.length >= 3 && !first.startsWith("[Bijlage") && first !== "(bijlage)" ? (first.length > 80 ? first.slice(0, 77) + "…" : first) : TXT.subject[L];
  }

  // A new ticket from one or more Tingeli messages of the customer; the customer is told its number.
  async function newTicket(contact: TContact, customer: any, msgs: { message_id: string; text: string }[], why = "message"): Promise<any> {
    const L = pickLang(customer.lang), first = msgs[0];
    let r: any;
    try { r = await support(customer.id, { action: "create", subject: subjectOf(first.text, L), category: "other", body: first.text.length < 5 ? first.text + " (Tingeli)" : first.text, tingeli_message_id: first.message_id, context: { page: "tingeli" } }); }
    catch (e) {
      // nothing may get lost: the desk gets the text by mail when the ticket could not be opened
      await notifyDesk("Tingeli: bericht kon niet als ticket geopend worden", `${displayName(customer, "nl")} (${customer.email}) schreef via Tingeli, maar het ticket kon niet geopend worden (${(e as Error).message}).\n\n${msgs.map((m) => m.text).join("\n\n")}`);
      return null;
    }
    for (const m of msgs.slice(1)) await support(customer.id, { action: "reply", id: r.id, body: m.text, tingeli_message_id: m.message_id }).catch((e) => console.error("tingeli extra message", (e as Error).message));
    const t = await ticketById(r.id);
    if (!t) return null;
    for (const m of msgs) await tagMessage(admin, contact.env, contact.contact_id, m.message_id, t, "contact", null);
    await sendTicketMessage(admin, t, fill(TXT.opened[L], { n: ticketLabel(t), title: t.subject }), { key: `ticket-${t.id}-opened`, kind: why === "message" ? "opened" : "opened-" + why, replyTo: first.message_id, contact });
    return t;
  }

  // The ticket the message belongs to is closed: ask, with two buttons, and keep the message until the answer.
  async function askReopenOrNew(contact: TContact, customer: any, t: any, msg: { message_id: string; text: string; sent_at: string }): Promise<void> {
    const L = pickLang(customer.lang), n = ticketLabel(t), expires = new Date(Date.now() + 7 * DAY).toISOString();
    const { data: p, error } = await admin.from("bel_tingeli_pending").insert({ env: contact.env, contact_id: contact.contact_id, profile_id: customer.id, ticket_id: t.id, messages: [msg], expires_at: expires }).select("*").single();
    if (error || !p) throw new Error("pending not stored");
    await admin.from("bel_tingeli_messages").upsert({ env: contact.env, contact_id: contact.contact_id, message_id: msg.message_id, ticket_id: null, direction: "in", sender: "contact", kind: "pending" }, { onConflict: "env,message_id" });
    const promptId = await sendTicketMessage(admin, t, fill(TXT.closedAsk[L], { n, title: t.subject }), { key: `pending-${p.id}`, kind: "closed-choice", replyTo: msg.message_id, contact,
      actions: [{ id: "reopen", label: fill(TXT.btnReopen[L], { n }) }, { id: "new", label: TXT.btnNew[L] }], actionsExpireAt: expires });
    if (!promptId) { await resolvePending(p, "new"); return; } // the question could not be asked: do not leave the message waiting
    await admin.from("bel_tingeli_pending").update({ prompt_message_id: promptId }).eq("id", p.id);
  }

  async function resolvePending(p: any, how: "reopen" | "new" | "expired"): Promise<void> {
    // claim it first, so a second tap or the job cannot handle the same set again
    const { data: claimed } = await admin.from("bel_tingeli_pending").update({ resolved_at: new Date().toISOString(), resolution: how }).eq("id", p.id).is("resolved_at", null).select("*").maybeSingle();
    if (!claimed) return;
    const customer = await profileById(claimed.profile_id);
    const { data: row } = await admin.from("bel_tingeli_contacts").select("*").eq("env", claimed.env).eq("contact_id", claimed.contact_id).maybeSingle();
    if (!customer || !row) return;
    const contact: TContact = { id: row.id, env: claimed.env, profile_id: row.profile_id, contact_id: row.contact_id, status: row.status };
    const msgs = (claimed.messages || []) as { message_id: string; text: string }[];
    const L = pickLang(customer.lang);
    const old = await ticketById(claimed.ticket_id);
    if (how === "reopen" && old) {
      try {
        await support(customer.id, { action: "reopen", id: old.id });
        let last: any = null;
        for (const m of msgs) { last = await support(customer.id, { action: "reply", id: old.id, body: m.text, tingeli_message_id: m.message_id }); }
        const t = (await ticketById(old.id)) || old;
        for (const m of msgs) await tagMessage(admin, contact.env, contact.contact_id, m.message_id, t, "contact", msgs.length === 1 ? last?.message_id || null : null);
        await sendTicketMessage(admin, t, fill(TXT.reopened[L], { n: ticketLabel(t) }), { key: `pending-${claimed.id}-reopened`, kind: "reopened", contact });
        await retagTicket(admin, t);
        return;
      } catch (e) { console.error("tingeli reopen", (e as Error).message); }
    }
    await newTicket(contact, customer, msgs, how === "expired" ? "expired" : "choice");
    if (old) await retagTicket(admin, old);
  }

  // ================= 2. portal actions =================
  let body: any = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { return json({ error: "bad-json" }, 400); }
  const action = String(body.action || "");

  // the job and the sandbox tests: a key kept in the service-role-only table bel_private_config
  const cronGiven = req.headers.get("x-bel-cron") || "";
  let maintenance = false;
  if (cronGiven.length >= 32) { const k = await privateValue("tingeli_cron_key"); maintenance = k.length >= 32 && k.length === cronGiven.length && sameSecret(k, cronGiven); }

  if (action === "config") return json({ ok: true, live: await live() });

  if (action === "waitlist") {
    const email = str(body.email, 200).toLowerCase();
    if (str(body.website, 50)) return json({ ok: true }); // filled in by a robot
    if (!isEmail(email)) return json({ error: "bad-email" }, 400);
    const { count } = await admin.from("bel_tingeli_waitlist").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 3600_000).toISOString());
    if ((count || 0) >= 200) return json({ error: "too-many" }, 429);
    const { data: have } = await admin.from("bel_tingeli_waitlist").select("id").ilike("email", email.replace(/[%_\\]/g, "\\$&")).maybeSingle();
    if (!have) {
      let profileId: string | null = null;
      const jwt = jwtOf(req);
      if (jwt) { const { data: u } = await admin.auth.getUser(jwt); profileId = u?.user?.id || null; }
      const { error } = await admin.from("bel_tingeli_waitlist").insert({ email, lang: pickLang(body.lang), profile_id: profileId });
      if (error && (error as { code?: string }).code !== "23505") return json({ error: "store-failed" }, 500);
    }
    return json({ ok: true });
  }

  // ---- sign in with Tingeli: QR code (OAuth 2.0 device authorization grant) ----
  async function oidc() {
    const r = await fetch(`${ISSUER}/.well-known/openid-configuration`);
    if (!r.ok) throw new Error("discovery " + r.status);
    return await r.json();
  }
  const oidcClient = (env: TEnv) => env === "sandbox" && Deno.env.get("TINGELI_SANDBOX_OIDC_CLIENT_ID")
    ? { id: Deno.env.get("TINGELI_SANDBOX_OIDC_CLIENT_ID")!, secret: Deno.env.get("TINGELI_SANDBOX_OIDC_CLIENT_SECRET") || "" }
    : { id: Deno.env.get("TINGELI_OIDC_CLIENT_ID") || "", secret: Deno.env.get("TINGELI_OIDC_CLIENT_SECRET") || "" };
  const basic = (c: { id: string; secret: string }) => "Basic " + btoa(`${encodeURIComponent(c.id)}:${encodeURIComponent(c.secret)}`);

  if (action === "signin_start") {
    const env: TEnv = maintenance && body.sandbox === true ? "sandbox" : "prod";
    if (!maintenance && !(await live())) return json({ error: "tingeli-not-live" }, 409);
    const c = oidcClient(env);
    if (!c.id || !c.secret) return json({ error: "tingeli-not-configured" }, 503);
    const ip = clientIp(req);
    const { count } = await admin.from("bel_tingeli_signins").select("id", { count: "exact", head: true }).eq("ip", ip).gte("created_at", new Date(Date.now() - 600_000).toISOString());
    if (ip && (count || 0) >= 20) return json({ error: "too-many" }, 429);
    let d: any;
    try {
      const conf = await oidc();
      const form = new URLSearchParams({ scope: "openid email urn:tingeli:business:connect", browser_user_agent: (req.headers.get("user-agent") || "").slice(0, 300), return_to: Deno.env.get("TINGELI_RETURN_URL") || `${APP_URL}/` }); // registered with the sign-in client; the page picks the sign-in up again by itself
      const country = (req.headers.get("cf-ipcountry") || req.headers.get("x-country") || req.headers.get("x-vercel-ip-country") || "").toUpperCase();
      if (/^[A-Z]{2}$/.test(country) && country !== "XX") form.set("browser_country", country);
      const r = await fetch(conf.device_authorization_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", authorization: basic(c) }, body: form });
      d = await r.json().catch(() => ({}));
      if (!r.ok || !d.device_code || !d.verification_uri_complete) { console.error("tingeli device_authorization", r.status, String(d.error || "")); return json({ error: "tingeli-unavailable" }, 502); }
    } catch (e) { console.error("tingeli signin_start", (e as Error).message); return json({ error: "tingeli-unavailable" }, 502); }
    // the app only accepts links on the Tingeli sign-in host; refuse to show anything else
    let host = ""; try { host = new URL(d.verification_uri_complete).host; } catch { /* not a URL */ }
    if (host !== new URL(ISSUER).host) return json({ error: "tingeli-unavailable" }, 502);
    const handle = randomCode(32), ttl = Math.min(Number(d.expires_in) || 120, 300);
    const { error } = await admin.from("bel_tingeli_signins").insert({ handle_hash: await sha256(handle), device_code: d.device_code, env, ip, expires_at: new Date(Date.now() + ttl * 1000).toISOString() });
    if (error) return json({ error: "store-failed" }, 500);
    const qr = await QRCode.toString(d.verification_uri_complete, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    return json({ ok: true, handle, qr, link: d.verification_uri_complete, match_number: d.match_number != null ? String(d.match_number) : null, expires_in: ttl, interval: Math.max(2, Number(d.interval) || 2) });
  }

  if (action === "signin_poll") {
    const { data: s } = await admin.from("bel_tingeli_signins").select("*").eq("handle_hash", await sha256(str(body.handle, 100))).maybeSingle();
    if (!s) return json({ error: "not-found" }, 404);
    if (s.status !== "pending") return json({ ok: true, status: s.status === "ok" ? "used" : s.status });
    const done = async (status: string, extra: Record<string, unknown> = {}) => { await admin.from("bel_tingeli_signins").update({ status, device_code: "-" }).eq("id", s.id); return json({ ok: true, status, ...extra }); };
    if (new Date(s.expires_at).getTime() < Date.now()) return await done("expired");
    if (s.last_poll_at && Date.now() - new Date(s.last_poll_at).getTime() < 1900) return json({ ok: true, status: "pending" });
    await admin.from("bel_tingeli_signins").update({ last_poll_at: new Date().toISOString() }).eq("id", s.id);
    const c = oidcClient(s.env as TEnv);
    let conf: any, tok: any, tr: Response;
    try {
      conf = await oidc();
      tr = await fetch(conf.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", authorization: basic(c) }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: s.device_code }) });
      tok = await tr.json().catch(() => ({}));
    } catch (e) { console.error("tingeli token", (e as Error).message); return json({ ok: true, status: "pending" }); }
    if (!tr.ok || !tok.id_token) {
      if (tok.error === "authorization_pending" || tok.error === "slow_down") return json({ ok: true, status: "pending" });
      if (tok.error === "access_denied") return await done("denied");
      if (tok.error === "expired_token") return await done("expired");
      console.error("tingeli token", tr.status, String(tok.error || ""));
      return await done("error");
    }
    // ---- verify the ID token: RS256 with Tingeli's published key, issuer, audience, expiry ----
    let claims: Record<string, any>;
    try {
      const [h, p, sg] = String(tok.id_token).split(".");
      const head = JSON.parse(new TextDecoder().decode(b64u(h)));
      if (head.alg !== "RS256") throw new Error("alg");
      const jwks = await (await fetch(conf.jwks_uri)).json();
      const jwk = (jwks.keys || []).find((k: any) => k.kid === head.kid && k.kty === "RSA") || (!head.kid && (jwks.keys || []).length === 1 ? jwks.keys[0] : null);
      if (!jwk) throw new Error("key");
      const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(sg), new TextEncoder().encode(`${h}.${p}`)))) throw new Error("signature");
      claims = JSON.parse(new TextDecoder().decode(b64u(p)));
      const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (String(claims.iss || "").replace(/\/$/, "") !== String(conf.issuer || ISSUER).replace(/\/$/, "")) throw new Error("iss");
      if (!aud.includes(c.id)) throw new Error("aud");
      if (!(Number(claims.exp) > Date.now() / 1000 - 30)) throw new Error("exp");
      if (!claims.sub) throw new Error("sub");
    } catch (e) { console.error("tingeli id token rejected:", (e as Error).message); return await done("error"); }
    // the confirmation in the app, behind the app lock, is the second factor: without it there is no sign-in
    const amr = Array.isArray(claims.amr) ? claims.amr.map(String) : [];
    if (!amr.includes("qr") || !amr.includes("app_lock")) { console.error("tingeli sign-in without qr + app_lock"); return await done("error"); }
    const env = s.env as TEnv, sub = String(claims.sub), ip = clientIp(req);
    // ---- which portal account: an already linked Tingeli account, else (once) the same verified e-mail address ----
    let { data: link } = await admin.from("bel_tingeli_contacts").select("*").eq("env", env).eq("sub", sub).maybeSingle();
    let profile: any = link?.profile_id ? (await admin.from("bel_profiles").select("*").eq("id", link.profile_id).maybeSingle()).data : null;
    if (!profile && claims.email && claims.email_verified === true) {
      const email = String(claims.email).trim().toLowerCase();
      const { data: p } = await admin.from("bel_profiles").select("*").ilike("email", email.replace(/[%_\\]/g, "\\$&")).maybeSingle();
      if (p) {
        profile = p;
        const { data: byP } = await admin.from("bel_tingeli_contacts").select("*").eq("env", env).eq("profile_id", p.id).maybeSingle();
        if (byP) link = (await admin.from("bel_tingeli_contacts").update({ sub, updated_at: new Date().toISOString() }).eq("id", byP.id).select("*").single()).data;
        else link = (await admin.from("bel_tingeli_contacts").insert({ env, profile_id: p.id, sub, status: "invited", source: "sign_in" }).select("*").single()).data;
        await audit(admin, { id: p.id, email: p.email }, "tingeli-linked", p.email, { env, by: "verified e-mail", ip });
      }
    }
    if (!profile || profile.status === "suspended") return await done("no_account");
    // ---- "Allow Belinus Energy to message me" was ticked: the customer is a contact from now on ----
    const cid = str(claims.tingeli_contact_id, 120);
    if (cid && link && link.contact_id !== cid) {
      const { data: loose } = await admin.from("bel_tingeli_contacts").select("id").eq("env", env).eq("contact_id", cid).is("profile_id", null).maybeSingle();
      if (loose) await admin.from("bel_tingeli_contacts").delete().eq("id", loose.id); // the webhook arrived first, unlinked
      const up = await admin.from("bel_tingeli_contacts").update({ contact_id: cid, status: "connected", source: link.source || "sign_in", connected_at: link.connected_at || new Date().toISOString(), disconnected_at: null, updated_at: new Date().toISOString() }).eq("id", link.id);
      if (!up.error) await tApi(env, "PATCH", `/contacts/${encodeURIComponent(cid)}`, { external_id: profile.id });
    }
    // ---- a portal session for this person, complete without an e-mail code ----
    const gl = await admin.auth.admin.generateLink({ type: "magiclink", email: profile.email });
    const th = gl.data?.properties?.hashed_token;
    if (gl.error || !th) { console.error("tingeli session link", gl.error?.message); return await done("error"); }
    const v = await anonClient().auth.verifyOtp({ token_hash: th, type: "magiclink" });
    const sess = v.data?.session;
    if (v.error || !sess) { console.error("tingeli session", v.error?.message); return await done("error"); }
    const sid = jwtClaims(sess.access_token).session_id;
    if (sid) await admin.from("bel_mfa_sessions").upsert({ session_id: sid, user_id: profile.id, method: "tingeli", verified_at: new Date().toISOString() });
    const patch: Record<string, unknown> = { last_login_at: new Date().toISOString() };
    if (profile.status === "registered") patch.status = "active";
    await admin.from("bel_profiles").update(patch).eq("id", profile.id);
    await audit(admin, { id: profile.id, email: profile.email }, "login", profile.email, { method: "tingeli", note: "signed in with Tingeli (QR + app lock)", ip, ua: (req.headers.get("user-agent") || "").slice(0, 300) });
    return await done("ok", { session: { access_token: sess.access_token, refresh_token: sess.refresh_token } });
  }

  // ---- the job: a closed-ticket choice nobody answered within 7 days opens a new ticket ----
  if (action === "expire_pending") {
    if (!maintenance) return json({ error: "forbidden" }, 403);
    if (body.dry === true && (await privateValue("tingeli_test_webhook_secret")).length >= 32) tingeliMock(true);
    const { data: due } = await admin.from("bel_tingeli_pending").select("*").is("resolved_at", null).lt("expires_at", new Date().toISOString()).limit(50);
    for (const p of due || []) await resolvePending(p, "expired").catch((e) => console.error("tingeli expire", (e as Error).message));
    await admin.from("bel_tingeli_deliveries").delete().lt("received_at", new Date(Date.now() - 30 * DAY).toISOString());
    await admin.from("bel_tingeli_signins").delete().lt("created_at", new Date(Date.now() - DAY).toISOString());
    return json({ ok: true, expired: (due || []).length });
  }

  // ---- tests: the calls of the Tingeli sandbox (a fake customer), only with the maintenance key ----
  if (action === "sandbox") {
    if (!maintenance) return json({ error: "forbidden" }, 403);
    const op = str(body.op, 80);
    if (!/^(invitations\/[A-Za-z0-9_-]+\/(accept|decline)|reply|tap|read|sign-in|block|disconnect|unblock)$/.test(op)) return json({ error: "bad-op" }, 400);
    const r = await tApi("sandbox", "POST", `/sandbox/${op}`, body.data && typeof body.data === "object" ? body.data : {});
    return json({ ok: r.ok, status: r.status, data: r.data });
  }

  // ---- signed-in staff (the maintenance key acts as the first super admin, for the sandbox tests) ----
  let me: Profile;
  if (maintenance) {
    const { data: p } = await admin.from("bel_profiles").select("id, email, full_name, first_name, last_name, salutation, role, status, lang, mobile, customer_type, company_name, last_login_at").eq("role", "super").order("created_at").limit(1).maybeSingle();
    if (!p) return json({ error: "forbidden" }, 403);
    me = p as Profile;
  } else {
    const who = await requireUser(admin, req);
    if (who instanceof Response) return who;
    me = who;
  }
  if (!isStaff(me)) return json({ error: "forbidden" }, 403);
  const isSuper = me.role === "super";

  if (action === "status") {
    const [{ count: connected }, { count: invited }, { count: waiting }, { count: pending }] = await Promise.all([
      admin.from("bel_tingeli_contacts").select("id", { count: "exact", head: true }).eq("env", "prod").eq("status", "connected"),
      admin.from("bel_tingeli_contacts").select("id", { count: "exact", head: true }).eq("env", "prod").eq("status", "invited").not("invitation_id", "is", null),
      admin.from("bel_tingeli_waitlist").select("id", { count: "exact", head: true }),
      admin.from("bel_tingeli_pending").select("id", { count: "exact", head: true }).is("resolved_at", null),
    ]);
    return json({ ok: true, live: await live(), api_base: T_BASE, configured: { api: tingeliConfigured("prod"), webhook: !!Deno.env.get("TINGELI_WEBHOOK_SECRET"), signin: !!Deno.env.get("TINGELI_OIDC_CLIENT_ID") && !!Deno.env.get("TINGELI_OIDC_CLIENT_SECRET"), sandbox: tingeliConfigured("sandbox"), sandbox_webhook: !!Deno.env.get("TINGELI_SANDBOX_WEBHOOK_SECRET") },
      counts: { connected: connected || 0, invited: invited || 0, waitlist: waiting || 0, pending: pending || 0 }, webhook_url: `${SUPA}/functions/v1/bel-tingeli` });
  }

  if (action === "contacts") {
    const env: TEnv = maintenance && body.sandbox === true ? "sandbox" : "prod";
    if (body.refresh === true && tingeliConfigured(env)) {
      const { data: open } = await admin.from("bel_tingeli_contacts").select("id, invitation_id").eq("env", env).eq("status", "invited").not("invitation_id", "is", null).order("invited_at", { ascending: false }).limit(15);
      for (const r of open || []) {
        const g = await tApi(env, "GET", `/invitations/${encodeURIComponent(r.invitation_id)}`);
        const st = g.ok ? String(g.data?.status || "") : "";
        if (st === "declined" || st === "expired") await admin.from("bel_tingeli_contacts").update({ status: st, updated_at: new Date().toISOString() }).eq("id", r.id);
      }
    }
    const { data } = await admin.from("bel_tingeli_contacts").select("profile_id, status, source, invited_at, connected_at, display_name").eq("env", env).not("profile_id", "is", null);
    return json({ ok: true, contacts: data || [] });
  }

  if (action === "invite") {
    const env: TEnv = maintenance && body.sandbox === true ? "sandbox" : "prod";
    if (!tingeliConfigured(env)) return json({ error: "tingeli-not-configured" }, 503);
    const ids = (Array.isArray(body.user_ids) ? body.user_ids : []).filter(isUuid).slice(0, 50);
    if (!ids.length) return json({ error: "customer-required" }, 400);
    const { data: people } = await admin.from("bel_profiles").select("id, email, full_name, first_name, last_name, lang, role, status").in("id", ids);
    const out: Record<string, string> = {};
    for (const p of people || []) {
      if (p.role !== "customer" || !p.email || p.status === "suspended") { out[p.id] = "skipped"; continue; }
      const { data: have } = await admin.from("bel_tingeli_contacts").select("*").eq("env", env).eq("profile_id", p.id).maybeSingle();
      if (have?.status === "connected") { out[p.id] = "connected"; continue; }
      const L = pickLang(p.lang);
      const r = await tApi(env, "POST", "/invitations", { external_id: p.id, email: p.email, name: displayName(p, L), lang: L, message: TXT.invite[L] }, `invite-${p.id}-${new Date().toISOString().slice(0, 10)}`);
      if (!r.ok) { out[p.id] = r.status === 429 ? "limit" : "failed"; continue; }
      const patch = { invitation_id: String(r.data?.invitation_id || ""), invite_url: str(r.data?.invite_url, 500) || null, status: "invited", source: "invitation", invited_by: me.id, invited_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      if (have) await admin.from("bel_tingeli_contacts").update(patch).eq("id", have.id);
      else await admin.from("bel_tingeli_contacts").insert({ env, profile_id: p.id, ...patch });
      await audit(admin, me, "tingeli-invited", p.email, { env });
      out[p.id] = "invited";
    }
    return json({ ok: true, result: out });
  }

  if (action === "staff_map") {
    const { data: rows } = await admin.from("bel_tingeli_staff").select("staff_id, staff_name, profile_id, last_seen_at").order("last_seen_at", { ascending: false });
    const { data: staff } = await admin.from("bel_profiles").select("id, full_name, email").in("role", ["staff", "super"]).order("full_name");
    return json({ ok: true, team: rows || [], staff: (staff || []).map((p: any) => ({ id: p.id, name: p.full_name || p.email })) });
  }

  if (!isSuper) return json({ error: "forbidden" }, 403);

  if (action === "staff_map_set") {
    const sid = str(body.staff_id, 80);
    if (!sid) return json({ error: "not-found" }, 404);
    let pid: string | null = null;
    if (isUuid(body.profile_id)) { const p = await profileById(body.profile_id); if (!p || !isStaff(p)) return json({ error: "not-staff" }, 400); pid = p.id; }
    await admin.from("bel_tingeli_staff").update({ profile_id: pid }).eq("staff_id", sid);
    await audit(admin, me, "tingeli-staff-mapped", sid, { profile_id: pid });
    return json({ ok: true });
  }

  if (action === "waitlist_list") {
    const { data } = await admin.from("bel_tingeli_waitlist").select("email, lang, profile_id, created_at").order("created_at", { ascending: false }).limit(1000);
    return json({ ok: true, waitlist: data || [] });
  }

  if (action === "set_live") {
    const on = body.on === true, was = await live();
    if (on && !(Deno.env.get("TINGELI_OIDC_CLIENT_ID") && Deno.env.get("TINGELI_OIDC_CLIENT_SECRET"))) return json({ error: "tingeli-not-configured" }, 503);
    await admin.from("bel_settings").upsert({ key: "tingeli_signin_live", value: on, updated_at: new Date().toISOString(), updated_by: me.id });
    await audit(admin, me, "tingeli-signin-live", on ? "on" : "off", {});
    let mailed = 0;
    if (on && !was) {
      // one mail to everyone who asked, then the list is emptied
      const { data: list } = await admin.from("bel_tingeli_waitlist").select("id, email, lang").limit(2000);
      for (const w of list || []) {
        const L = pickLang(w.lang);
        const ok = await sendMail(w.email, TXT.liveS[L], fill(TXT.liveT[L], { portal: `${APP_URL}/#/login` }), L, { url: `${APP_URL}/#/login`, label: L === "fr" ? "Vers le portail" : L === "en" ? "To the portal" : "Naar het portaal" }, "invite").catch(() => false);
        if (ok) { mailed++; await admin.from("bel_tingeli_waitlist").delete().eq("id", w.id); }
      }
    }
    return json({ ok: true, live: on, mailed });
  }

  return json({ error: "bad-action" }, 400);
});
