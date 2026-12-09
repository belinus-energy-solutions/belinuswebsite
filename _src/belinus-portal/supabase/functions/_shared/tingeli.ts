// Tingeli Business API v2 — what the portal functions share: the API client, the ticket reference shown in the
// Tingeli conversation, and the outgoing ticket messages (staff answers, status changes).
// Brief: Nextcloud Documents/Tingeli/tingeli-business-api-v2-brief.md (section 8) and
// tingeli-business-api-v2-status-for-belinus.md (what Tingeli built; it wins where the two differ).
// Secrets: TINGELI_API_KEY (production app), TINGELI_SANDBOX_KEY (sandbox app, tests only). Without a key every
// call here is a quiet no-op, so the portal works unchanged until Tingeli is configured.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { APP_URL, type Lang } from "./bel.ts";

export type TEnv = "prod" | "sandbox";
export const T_BASE = (Deno.env.get("TINGELI_API_BASE") || "https://tingeli.com/pling/business/v2").replace(/\/$/, "");
export function tKey(env: TEnv): string { return (env === "sandbox" ? Deno.env.get("TINGELI_SANDBOX_KEY") : Deno.env.get("TINGELI_API_KEY")) || ""; }
// Dry run for the portal's own rule tests (bel-tingeli switches it on for one request, and only for the sandbox
// side): calls are not sent to Tingeli; they are answered as accepted and kept in `mockCalls`.
let MOCK = false;
export const mockCalls: { method: string; path: string; body: unknown; idem?: string }[] = [];
export function tingeliMock(on: boolean): void { MOCK = on; mockCalls.length = 0; }
export function tingeliConfigured(env: TEnv = "prod"): boolean { return !!tKey(env) || (MOCK && env === "sandbox"); }

export type TResult = { ok: boolean; status: number; data: any };
// One call to the Business API. A 429 with a short Retry-After is retried once.
export async function tApi(env: TEnv, method: string, path: string, body?: unknown, idem?: string): Promise<TResult> {
  if (MOCK && env === "sandbox") { mockCalls.push({ method, path, body, idem }); return { ok: true, status: method === "POST" ? 201 : 200, data: method === "POST" ? { message_id: "msg_mock_" + crypto.randomUUID().slice(0, 12), invitation_id: "inv_mock_" + crypto.randomUUID().slice(0, 12), status: "sent" } : {} }; }
  const key = tKey(env);
  if (!key) return { ok: false, status: 0, data: { error: "tingeli-not-configured" } };
  const headers: Record<string, string> = { authorization: `Bearer ${key}`, accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (idem) headers["idempotency-key"] = idem.slice(0, 200);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try { res = await fetch(T_BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch (e) { console.error("tingeli fetch", method, path, (e as Error).message); return { ok: false, status: 0, data: { error: "tingeli-unreachable" } }; }
    const data = await res.json().catch(() => ({}));
    const wait = Number(res.headers.get("retry-after") || 0);
    if (res.status === 429 && attempt === 0 && wait > 0 && wait <= 3 && data?.error !== "message_limit_reached") { await new Promise((r) => setTimeout(r, wait * 1000)); continue; }
    if (!res.ok) console.error("tingeli api", method, path, res.status, String(data?.error || "").slice(0, 80));
    return { ok: res.ok, status: res.status, data };
  }
}

const custStatus = (s: string) => (s === "on_hold" ? "open" : s);
export const ticketLabel = (t: { number: number }) => `#${t.number}`;
// The tag Tingeli shows above a message: number, title, status and the link to the request in the portal.
export function ticketRef(t: { id: string; number: number; subject: string; status: string }) {
  return { type: "ticket", id: t.id, label: ticketLabel(t), title: String(t.subject || "").slice(0, 120), status: custStatus(t.status), url: `${APP_URL}/#/support/${t.id}` };
}

export type TContact = { id: string; env: TEnv; profile_id: string | null; contact_id: string; status: string };
// The connected Tingeli contact of a portal customer (production first; a sandbox contact only exists in tests).
export async function contactOf(admin: SupabaseClient, profileId: string): Promise<TContact | null> {
  const { data } = await admin.from("bel_tingeli_contacts").select("id, env, profile_id, contact_id, status").eq("profile_id", profileId).eq("status", "connected").not("contact_id", "is", null);
  const rows = (data || []) as TContact[];
  return rows.find((r) => r.env === "prod" && tingeliConfigured("prod")) || rows.find((r) => r.env === "sandbox" && tingeliConfigured("sandbox")) || null;
}

type SendOpts = { key: string; supportMessageId?: string | null; staffName?: string | null; replyTo?: string | null; kind?: string;
  actions?: { id: string; label: string }[]; actionsExpireAt?: string; contact?: TContact | null; noRef?: boolean };
// Send one message about a ticket into the customer's Tingeli conversation and remember it, so its tag can be
// updated later. Returns the Tingeli message id, or null when the customer is not connected or the call failed.
export async function sendTicketMessage(admin: SupabaseClient, t: any, text: string, o: SendOpts): Promise<string | null> {
  const c = o.contact === undefined ? await contactOf(admin, t.user_id) : o.contact;
  if (!c) return null;
  const body: Record<string, unknown> = { text: String(text).slice(0, 4000) };
  if (!o.noRef) body.ref = ticketRef(t);
  if (o.replyTo) body.reply_to = o.replyTo;
  if (o.actions?.length) { body.actions = o.actions.slice(0, 3); if (o.actionsExpireAt) body.actions_expire_at = o.actionsExpireAt; }
  if (o.staffName) body.staff_name = String(o.staffName).slice(0, 60);
  const r = await tApi(c.env, "POST", `/contacts/${encodeURIComponent(c.contact_id)}/messages`, body, o.key);
  if (!r.ok) {
    if (r.status === 409 && r.data?.error === "contact_disconnected") await admin.from("bel_tingeli_contacts").update({ status: "disconnected", disconnected_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", c.id);
    return null;
  }
  const id = String(r.data?.message_id || "");
  if (!id) return null;
  await admin.from("bel_tingeli_messages").upsert({ env: c.env, contact_id: c.contact_id, message_id: id, ticket_id: t.id, support_message_id: o.supportMessageId || null, direction: "out", sender: "business", kind: o.kind || "message" }, { onConflict: "env,message_id" }).then(() => {}, () => {});
  if (o.supportMessageId) await admin.from("bel_support_messages").update({ tingeli_message_id: id }).eq("id", o.supportMessageId).is("tingeli_message_id", null).then(() => {}, () => {});
  return id;
}

// Put the ticket tag on a message the customer or a staff member sent in Tingeli.
export async function tagMessage(admin: SupabaseClient, env: TEnv, contactId: string, messageId: string, t: any, sender: "contact" | "staff", supportMessageId?: string | null): Promise<void> {
  await tApi(env, "PATCH", `/contacts/${encodeURIComponent(contactId)}/messages/${encodeURIComponent(messageId)}`, { ref: ticketRef(t) });
  await admin.from("bel_tingeli_messages").upsert({ env, contact_id: contactId, message_id: messageId, ticket_id: t.id, support_message_id: supportMessageId || null, direction: "in", sender, kind: "message" }, { onConflict: "env,message_id" }).then(() => {}, () => {});
}

// After a status change: update the status shown in the tags of this ticket's earlier messages (latest 25).
export async function retagTicket(admin: SupabaseClient, t: any): Promise<void> {
  const { data } = await admin.from("bel_tingeli_messages").select("env, contact_id, message_id").eq("ticket_id", t.id).order("created_at", { ascending: false }).limit(25);
  const ref = ticketRef(t);
  for (const m of data || []) await tApi(m.env as TEnv, "PATCH", `/contacts/${encodeURIComponent(m.contact_id)}/messages/${encodeURIComponent(m.message_id)}`, { ref });
}

const STATUS_TEXT: Record<string, Record<Lang, string>> = {
  open: { nl: "Uw vraag {n} is opnieuw geopend.", fr: "Votre demande {n} est rouverte.", en: "Your request {n} has been reopened." },
  answered: { nl: "Uw vraag {n} is beantwoord.", fr: "Votre demande {n} a reçu une réponse.", en: "Your request {n} has been answered." },
  closed: { nl: "Uw vraag {n} is afgesloten.", fr: "Votre demande {n} est clôturée.", en: "Your request {n} has been closed." },
};
// A status change made on the desk or in the portal: a short message with the ticket tag, then the older tags.
// `t` is the ticket as it is after the change.
export async function tingeliStatus(admin: SupabaseClient, t: any, lang: Lang): Promise<void> {
  const st = custStatus(t.status);
  const c = await contactOf(admin, t.user_id);
  if (!c || !STATUS_TEXT[st]) return;
  await sendTicketMessage(admin, t, STATUS_TEXT[st][lang].replace("{n}", ticketLabel(t)), { key: `ticket-${t.id}-status-${st}-${String(t.updated_at || "").slice(0, 19)}`, kind: "status", contact: c });
  await retagTicket(admin, t);
}

// A staff answer written on the desk: the same text as a direct message, tagged with the ticket.
export async function tingeliAnswer(admin: SupabaseClient, t: any, text: string, supportMessageId: string, staffName?: string | null): Promise<void> {
  const c = await contactOf(admin, t.user_id);
  if (!c) return;
  await sendTicketMessage(admin, t, text, { key: `ticket-${t.id}-msg-${supportMessageId}`, supportMessageId, staffName: staffName || null, contact: c });
  await retagTicket(admin, t);
}
