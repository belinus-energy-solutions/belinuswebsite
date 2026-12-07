// One-off end-to-end test of the recall flow on the demo customer: agreement PDF -> signature certificate -> Belinus seal ->
// stored in bel-docs -> confirmed Odoo order -> order PDF from the PDF service. Guarded; replaced by a stub afterwards.
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRecallOrder, docPdf, orderPdf } from "../_shared/recall-order.ts";
import { appendSignatureCertificate, buildAgreement, fmtDate } from "../_shared/recall-agreement.ts";
import { loadSeal, sealPdf } from "../_shared/seal.ts";
const GUARD = "t5Yh8Nj2Mk6Lo9Pq3Rs7Uv1W";
const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
Deno.serve(async (req) => {
  if (req.headers.get("x-setup-key") !== GUARD) return new Response("gone", { status: 410 });
  const out: Record<string, unknown> = {};
  try {
    const b = await req.json().catch(() => ({}));
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const store = admin.storage.from("bel-docs");
    if (b.cleanup) { const r = await store.remove(["contracts/e2e-test/signed.pdf", "contracts/e2e-test/order.pdf"]); return Response.json({ ok: !r.error, removed: r.data?.length ?? 0 }); }
    if (b.invoice) { const p = await docPdf("invoice", Number(b.invoice)); return Response.json({ ok: !!p, invoice_pdf_bytes: p?.length ?? null }); }
    const choice = b.choice === "sodium" ? "sodium" : "lfp", ref = String(b.ref || "E2ETEST1");
    const kase = b.hv ? { odoo_partner_id: 173, product: "Belinus Energywall HV", modules: 5, capacity_kwh: 17.8, inverter: "Solis hybride omvormer 3-fase 10 kW", invoice_number: "TEST", disconnected_at: "2026-11-02" }
                      : { odoo_partner_id: 173, product: "Belinus Energywall LV", modules: 2, capacity_kwh: 10.24, inverter: "Solis hybride omvormer 1-fase 5 kW", invoice_number: "TEST", disconnected_at: "2026-11-02" };
    // 1) the personal agreement, built with the live terms, then the signature certificate (1x1 px test signature)
    const { data: r } = await admin.from("bel_recalls").select("code, terms").eq("code", "EW-2026-01").maybeSingle();
    if (!r?.terms) throw new Error("terms-missing");
    const now = new Date().toISOString();
    const agreement = await buildAgreement({ lang: "nl", code: r.code, choice, terms: r.terms, ref, date: fmtDate(now, "nl"),
      customer: { name: "Demo klant 1", company: null, street: "Teststraat 1", postal_code: "2000", city: "Antwerpen", email: "demo" + "\u0040example.org" },
      system: { product: kase.product, model: null, modules: kase.modules, capacity_kwh: kase.capacity_kwh, installed_at: "2025-03-01", invoice: "TEST", disconnected_at: kase.disconnected_at, hv: !!b.hv } } as any);
    out.agreement_bytes = agreement.length; const origSha = await hex(agreement);
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const original = await appendSignatureCertificate(agreement, { lang: "nl", code: r.code, ref, name: "Demo klant 1", email: "demo" + "\u0040example.org", signedAt: now, ip: "203.0.113.1", ua: "e2e-test", sentTo: "d***\u0040example.org", sentAt: now, originalSha: origSha, png, termsVersion: (r.terms as any).version || "", termsAcceptedAt: now,
      events: [{ at: now, what: "Keuze gemaakt, algemene voorwaarden aanvaard, akkoord opgemaakt", detail: "" }, { at: now, what: "Code correct ingevoerd en akkoord ondertekend", detail: "203.0.113.1" }] } as any);
    out.with_certificate_bytes = original.length;
    const seal = await loadSeal(admin);
    if (!seal) throw new Error("seal-missing");
    const sealed = await sealPdf(original, "E2E-test - elektronisch ondertekend door Demo klant 1", seal);
    out.sealed_bytes = sealed.length; out.sealed_sha256 = await hex(sealed);
    const up = await store.upload("contracts/e2e-test/signed.pdf", sealed, { contentType: "application/pdf", upsert: true });
    if (up.error) throw new Error("store " + up.error.message);
    // 2) the order in Odoo
    const so = await createRecallOrder({ kase, choice, code: "EW-2026-01", ref, partnerId: 173 });
    out.order = so;
    // 3) the order confirmation from the PDF service
    const t0 = Date.now(), pdf = await orderPdf(so.id, 45000);
    out.order_pdf_bytes = pdf?.length ?? null; out.order_pdf_ms = Date.now() - t0;
    if (pdf) await store.upload("contracts/e2e-test/order.pdf", pdf, { contentType: "application/pdf", upsert: true });
    const link = async (p: string) => (await store.createSignedUrl(p, 1800)).data?.signedUrl || null;
    out.signed_url = await link("contracts/e2e-test/signed.pdf"); out.order_url = pdf ? await link("contracts/e2e-test/order.pdf") : null;
    return Response.json({ ok: true, ...out });
  } catch (e) { return Response.json({ ok: false, error: (e as Error).message, ...out }, { status: 500 }); }
});
