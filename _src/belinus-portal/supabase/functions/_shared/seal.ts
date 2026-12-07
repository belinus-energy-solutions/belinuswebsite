// Belinus document seal: a PAdES-style digital signature (adbe.pkcs7.detached, SHA-256) over the whole PDF with the
// Belinus Energy BV seal certificate. Any change to the PDF after sealing makes the seal invalid in Adobe/pdfsig.
// Key: secrets BELINUS_SEAL_P12 (base64 PKCS#12) and BELINUS_SEAL_PASS, else table bel_private_config (seal_p12, seal_pass).
import { PDFDocument } from "npm:pdf-lib@1.17.1";
import { pdflibAddPlaceholder } from "npm:@signpdf/placeholder-pdf-lib@3.4.0";
import { P12Signer } from "npm:@signpdf/signer-p12@3.4.0";
import { SignPdf } from "npm:@signpdf/signpdf@3.4.0";
import { Buffer } from "node:buffer";

export type Seal = { p12: Uint8Array; pass: string };
// The seal key comes from the function secrets or, if those are not set, from the service-role-only table bel_private_config.
export async function loadSeal(admin: any): Promise<Seal | null> {
  let b64 = Deno.env.get("BELINUS_SEAL_P12") || "", pass = Deno.env.get("BELINUS_SEAL_PASS") || "";
  if (!b64 || !pass) {
    const { data } = await admin.from("bel_private_config").select("key, value").in("key", ["seal_p12", "seal_pass"]);
    for (const r of data || []) { if (r.key === "seal_p12") b64 = r.value; if (r.key === "seal_pass") pass = r.value; }
  }
  if (!b64 || !pass) return null;
  return { p12: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), pass };
}

export async function sealPdf(doc: PDFDocument, reason: string, seal: Seal): Promise<Uint8Array> {
  pdflibAddPlaceholder({ pdfDoc: doc, reason, contactInfo: "belinus.com", name: "Belinus Energy BV", location: "Antwerpen, BE", signatureLength: 8192 });
  const bytes = await doc.save({ useObjectStreams: false });
  const signer = new P12Signer(Buffer.from(seal.p12), { passphrase: seal.pass });
  const out = await new SignPdf().sign(Buffer.from(bytes), signer);
  return new Uint8Array(out);
}
