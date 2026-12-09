// Belinus document seal: a PAdES-style digital signature (adbe.pkcs7.detached, SHA-256) over the whole PDF with the
// Belinus Energy BV seal certificate. Any change to the PDF after sealing makes the seal invalid in Adobe/pdfsig.
// Key: secrets BELINUS_SEAL_P12 (base64 PKCS#12) and BELINUS_SEAL_PASS, else table bel_private_config (seal_p12, seal_pass).
import { PDFDocument } from "npm:pdf-lib@1.17.1";
import { pdflibAddPlaceholder } from "npm:@signpdf/placeholder-pdf-lib@3.4.0";
import { P12Signer } from "npm:@signpdf/signer-p12@3.4.0";
import { SignPdf } from "npm:@signpdf/signpdf@3.4.0";
import { Buffer } from "node:buffer";
import forge from "npm:node-forge@1.3.1";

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

// The seal certificate as it is named on the signature certificate page: who it was issued to and by, its serial
// number, validity and SHA-256 fingerprint, so a reader can match it with the seal a PDF reader shows.
export type SealCert = { subject: string; issuer: string; serial: string; from: string; to: string; sha256: string; selfSigned: boolean };
export function sealCert(seal: Seal): SealCert | null {
  try {
    const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(forge.util.binary.raw.encode(seal.p12))), seal.pass);
    const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
    const certs = bags.map((b: any) => b.cert).filter(Boolean);
    if (!certs.length) return null;
    // the signing certificate is the one that did not issue any other certificate in the file
    const leaf = certs.find((c: any) => !certs.some((o: any) => o !== c && o.issuer.hash === c.subject.hash)) || certs[0];
    const dn = (n: any) => n.attributes.map((a: any) => `${a.shortName || a.name}=${a.value}`).join(", ");
    const der = forge.asn1.toDer(forge.pki.certificateToAsn1(leaf)).getBytes();
    const fp = forge.md.sha256.create(); fp.update(der);
    return { subject: dn(leaf.subject), issuer: dn(leaf.issuer), serial: String(leaf.serialNumber).toUpperCase(), from: leaf.validity.notBefore.toISOString(), to: leaf.validity.notAfter.toISOString(), sha256: fp.digest().toHex(), selfSigned: leaf.issuer.hash === leaf.subject.hash };
  } catch (_e) { return null; }
}
