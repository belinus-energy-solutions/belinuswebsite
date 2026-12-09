// The recall agreement that a recall customer signs for the option chosen, in the Belinus document style (the house
// style of the Belinus Odoo documents): black header band with the original belinus® logo (drawn from the vector
// logo), the blue accent line, Arial Nova text, Space Grotesk labels and the "Unlock the power of nature." signature.
// Built from bel_recalls.terms, so the portal page and the signed PDF always say the same thing.
// Fonts are loaded from belinus.com; if that fails the PDF falls back to Helvetica (same content).
import { PDFDocument, StandardFonts, rgb, setCharacterSpacing, type PDFFont, type PDFPage } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

export type Lang = "nl" | "fr" | "en";
export type AgreementInput = {
  lang: Lang; code: string; choice: "lfp" | "sodium"; terms: any; ref: string; date: string;
  customer: { name: string; company?: string | null; street?: string | null; postal_code?: string | null; city?: string | null; email: string };
  system: { product: string; model?: string | null; modules?: number | null; capacity_kwh?: number | null; installed_at?: string | null; invoice?: string | null; disconnected_at?: string | null; hv: boolean };
  // An addendum to a signed agreement (same document style): replaces the choice, the common terms and the general terms.
  addendum?: { docTitle: string; sub: string; partyLabel: string; party: string; basisTitle: string; basis: string; title: string; clauses: string[]; closing: string; signFirst: string; signFirstName: string; signSecond: string };
};

// belinus® logo, from assets/press/belinus-logo-white.svg (viewBox 90 195 653 171).
const LOGO: string[] = ["M 124.84375 201.671875 L 124.84375 303.457031 C 124.84375 319.265625 135.3125 330.398438 150.234375 330.398438 C 163.816406 330.398438 174.285156 319.265625 174.285156 303.457031 C 174.285156 287.640625 163.816406 276.503906 149.339844 276.503906 C 143.101562 276.503906 138.429688 277.839844 133.972656 279.847656 L 133.972656 249.777344 C 139.542969 248.21875 145.332031 246.660156 151.121094 246.660156 C 181.636719 246.660156 202.792969 274.054688 202.792969 303.230469 C 202.792969 334.859375 180.96875 360.25 149.785156 360.25 C 118.160156 360.25 96.335938 334.859375 96.335938 303.230469 L 96.335938 201.671875 Z M 124.84375 201.671875 ", "M 328.410156 311.695312 C 323.0625 340.871094 300.570312 360.246094 270.054688 360.246094 C 236.425781 360.246094 215.265625 334.410156 215.265625 303.453125 C 215.265625 272.496094 236.425781 246.65625 270.054688 246.65625 C 299.011719 246.65625 315.492188 262.25 322.617188 278.730469 L 267.605469 319.9375 L 253.796875 301.890625 L 282.082031 280.066406 C 279.1875 276.726562 274.066406 275.164062 268.050781 275.164062 C 254.019531 275.164062 243.773438 287.859375 243.773438 303.453125 C 243.773438 316.816406 254.246094 331.738281 271.167969 331.738281 C 285.425781 331.738281 297.230469 323.050781 299.679688 308.574219 Z M 328.410156 311.695312 ", "M 344.222656 201.667969 L 372.730469 201.667969 L 372.730469 357.578125 L 344.222656 357.578125 Z M 344.222656 201.667969 ", "M 393.660156 249.332031 L 422.167969 249.332031 L 422.167969 357.578125 L 393.660156 357.578125 Z M 393.660156 249.332031 ", "M 443.546875 357.574219 L 443.546875 282.738281 C 443.546875 259.132812 461.8125 246.660156 488.316406 246.660156 C 514.820312 246.660156 533.082031 259.132812 533.082031 282.738281 L 533.082031 357.574219 L 504.574219 357.574219 L 504.574219 292.535156 C 504.574219 281.40625 498.785156 275.167969 488.316406 275.167969 C 477.851562 275.167969 472.054688 281.40625 472.054688 292.535156 L 472.054688 357.574219 Z M 443.546875 357.574219 ", "M 583.417969 249.332031 L 583.417969 314.371094 C 583.417969 325.503906 589.214844 331.738281 599.679688 331.738281 C 610.148438 331.738281 615.9375 325.503906 615.9375 314.371094 L 615.9375 249.332031 L 644.445312 249.332031 L 644.445312 324.167969 C 644.445312 347.773438 626.183594 360.246094 599.679688 360.246094 C 573.175781 360.246094 554.914062 347.773438 554.914062 324.167969 L 554.914062 249.332031 Z M 583.417969 249.332031 ", "M 660.480469 330.847656 L 697.230469 330.847656 C 702.574219 330.847656 705.25 328.175781 705.25 324.832031 C 705.25 311.25 661.59375 308.128906 661.59375 281.179688 C 661.59375 257.792969 678.074219 249.332031 696.785156 249.332031 L 731.082031 249.332031 L 731.082031 276.0625 L 698.117188 276.0625 C 694.558594 276.0625 690.996094 276.503906 690.996094 280.957031 C 690.996094 290.753906 736.875 296.101562 736.875 324.613281 C 736.875 346.210938 720.839844 357.578125 700.347656 357.578125 L 660.480469 357.578125 Z M 660.480469 330.847656 ", "M 407.914062 230.945312 C 400.671875 230.945312 394.796875 225.335938 394.796875 218.410156 C 394.796875 211.488281 400.671875 205.878906 407.914062 205.878906 C 415.164062 205.878906 421.035156 211.488281 421.035156 218.410156 C 421.035156 225.335938 415.164062 230.945312 407.914062 230.945312 M 407.914062 201.671875 C 398.238281 201.671875 390.394531 209.167969 390.394531 218.410156 C 390.394531 227.660156 398.238281 235.152344 407.914062 235.152344 C 417.597656 235.152344 425.441406 227.660156 425.441406 218.410156 C 425.441406 209.167969 417.597656 201.671875 407.914062 201.671875 ", "M 404.433594 217.800781 L 407.589844 217.800781 C 408.574219 217.800781 409.335938 217.550781 409.875 217.070312 C 410.414062 216.585938 410.683594 215.914062 410.683594 215.058594 C 410.683594 214.1875 410.429688 213.5 409.921875 213 C 409.414062 212.5 408.628906 212.25 407.578125 212.25 L 404.433594 212.25 Z M 407.554688 220.890625 L 404.433594 220.890625 L 404.433594 227.660156 L 400.519531 227.660156 L 400.519531 209.164062 L 407.578125 209.164062 C 409.824219 209.164062 411.554688 209.648438 412.769531 210.625 C 413.992188 211.597656 414.597656 212.972656 414.597656 214.753906 C 414.597656 216.011719 414.320312 217.0625 413.757812 217.90625 C 413.199219 218.753906 412.347656 219.417969 411.207031 219.917969 L 415.316406 227.476562 L 415.316406 227.660156 L 411.113281 227.660156 Z M 407.554688 220.890625 "];
const LOGO_BOX = { x: 90, y: 195, w: 653, h: 171 };
const FONT_BASE = "https://belinus.com";
const FONT_URLS = { light: "/portal/fonts/pdf/ArialNova-Light.ttf", reg: "/portal/fonts/pdf/ArialNova.ttf", bold: "/portal/fonts/pdf/ArialNova-Bold.ttf", label: "/portal/fonts/pdf/SpaceGrotesk-Medium.ttf" };
let fontCache: Record<string, Uint8Array> | null = null;
export async function loadBrandFonts(fetcher: (path: string) => Promise<Uint8Array | null> = async (p) => {
  const r = await fetch(FONT_BASE + p, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  return r && r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
}) {
  if (fontCache) return fontCache;
  const out: Record<string, Uint8Array> = {};
  for (const [k, p] of Object.entries(FONT_URLS)) { const b = await fetcher(p); if (!b) return null; out[k] = b; }
  fontCache = out; return out;
}

const L = {
  nl: { title: "Akkoord", sub: "Terugroeping en vervanging", ref: "Referentie", date: "Datum", recall: "Terugroeping", parties: "Partijen", belinusL: "Belinus", customerL: "Klant", belinus: "Belinus Energy BV, Frankrijklei 5, 2000 Antwerpen, ondernemingsnummer 1020.081.989, vertegenwoordigd door haar bestuurder Van Beirs Consult BV, vast vertegenwoordigd door Stephan Van Beirs (\"Belinus\").", customer: "(\"de klant\")", system: "Betrokken installatie", product: "Product", modules: "modules", capacity: "Aangekochte capaciteit", installed: "Geïnstalleerd op", invoice: "Factuur", disconnected: "Losgekoppeld op", notYet: "nog niet bevestigd", choice: "Keuze van de klant", common: "Voorwaarden voor beide keuzes", warranty: "Garantie", sheets: "Technische fiches", closing: "Met zijn of haar handtekening bevestigt de klant dat hij of zij de terugroepingsmelding {code} van 2 november 2026 heeft gelezen en kiest hij of zij voor de keuze hierboven. Dit akkoord geldt als aanvaarding van het aanbod van Belinus in het kader van deze terugroeping.", sign: "Handtekening van de klant", signHint: "Elektronisch ondertekend via het Belinus-klantenportaal", disc: " ({d})", conf: "Vertrouwelijk" },
  fr: { title: "Accord", sub: "Rappel et remplacement", ref: "Référence", date: "Date", recall: "Rappel", parties: "Parties", belinusL: "Belinus", customerL: "Client", belinus: "Belinus Energy BV, Frankrijklei 5, 2000 Anvers, numéro d'entreprise 1020.081.989, représentée par son administrateur Van Beirs Consult BV, représentée de manière permanente par Stephan Van Beirs (« Belinus »).", customer: "(« le client »)", system: "Installation concernée", product: "Produit", modules: "modules", capacity: "Capacité achetée", installed: "Installée le", invoice: "Facture", disconnected: "Déconnectée le", notYet: "pas encore confirmé", choice: "Choix du client", common: "Conditions pour les deux choix", warranty: "Garantie", sheets: "Fiches techniques", closing: "Par sa signature, le client confirme avoir lu l'avis de rappel {code} du 2 novembre 2026 et opte pour le choix ci-dessus. Le présent accord vaut acceptation de l'offre de Belinus dans le cadre de ce rappel.", sign: "Signature du client", signHint: "Signé électroniquement via le portail client Belinus", disc: " ({d})", conf: "Confidentiel" },
  en: { title: "Agreement", sub: "Recall and replacement", ref: "Reference", date: "Date", recall: "Recall", parties: "Parties", belinusL: "Belinus", customerL: "Customer", belinus: "Belinus Energy BV, Frankrijklei 5, 2000 Antwerp, company number 1020.081.989, represented by its director Van Beirs Consult BV, permanently represented by Stephan Van Beirs (\"Belinus\").", customer: "(\"the customer\")", system: "Installation concerned", product: "Product", modules: "modules", capacity: "Capacity bought", installed: "Installed on", invoice: "Invoice", disconnected: "Disconnected on", notYet: "not yet confirmed", choice: "Customer's choice", common: "Terms for both choices", warranty: "Warranty", sheets: "Spec sheets", closing: "By signing, the customer confirms having read recall notice {code} of 2 November 2026 and opts for the choice above. This agreement is the acceptance of Belinus's offer under this recall.", sign: "Customer's signature", signHint: "Signed electronically through the Belinus customer portal", disc: " ({d})", conf: "Confidential" },
};

export const fmtDate = (iso: string | null | undefined, l: Lang) => !iso ? "" : new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso).toLocaleDateString(l === "en" ? "en-GB" : `${l}-BE`, { timeZone: "Europe/Brussels", day: "numeric", month: "long", year: "numeric" });
const num = (n: number | null | undefined, l: Lang) => n == null ? "—" : Number(n).toLocaleString(l === "en" ? "en-GB" : `${l}-BE`, { maximumFractionDigits: 2 });
export function fillTerms(s: string, kwh: number | null | undefined, disc: string | null | undefined, l: Lang) {
  return s.replace("{kwh}", num(kwh, l)).replace("{disc}", disc ? L[l].disc.replace("{d}", fmtDate(disc, l)) : "");
}

// Brand colours (Belinus document templates).
const INK = rgb(0x22 / 255, 0x28 / 255, 0x30 / 255), BLACK = rgb(0x0A / 255, 0x0C / 255, 0x0F / 255), BLUE = rgb(0x2E / 255, 0xB9 / 255, 0xEA / 255);
const LOGO_BLUE = rgb(0.2762, 0.6962, 0.912), GREY = rgb(0x7A / 255, 0x82 / 255, 0x8C / 255), FAINT = rgb(0xAF / 255, 0xB6 / 255, 0xBF / 255);
const LINE = rgb(0xE7 / 255, 0xEA / 255, 0xEE / 255), TINT = rgb(0xF5 / 255, 0xF6 / 255, 0xF7 / 255), WHITE = rgb(1, 1, 1), WHITE70 = rgb(0.7, 0.71, 0.73), WHITE50 = rgb(0.5, 0.51, 0.53);

export async function buildAgreement(x: AgreementInput, fonts?: Record<string, Uint8Array> | null): Promise<Uint8Array> {
  const T = (x.terms || {})[x.lang] || (x.terms || {}).nl || {}, opt = x.choice === "lfp" ? T.opt1 : T.opt2;
  const t = x.addendum ? { ...L[x.lang], title: x.addendum.docTitle, sub: x.addendum.sub } : L[x.lang];
  const doc = await PDFDocument.create();
  doc.setTitle(`${t.title} ${x.code} – ${x.customer.name}`); doc.setAuthor("Belinus Energy BV"); doc.setCreator("portal.belinus.com"); doc.setSubject(`${t.sub} ${x.code}`);
  const fb = fonts === undefined ? await loadBrandFonts() : fonts;
  let light: PDFFont, reg: PDFFont, bold: PDFFont, label: PDFFont;
  if (fb) {
    doc.registerFontkit(fontkit);
    [light, reg, bold, label] = await Promise.all([fb.light, fb.reg, fb.bold, fb.label].map((b) => doc.embedFont(b, { subset: true })));
  } else {
    reg = light = await doc.embedFont(StandardFonts.Helvetica); bold = label = await doc.embedFont(StandardFonts.HelveticaBold);
  }
  const W = 595.28, H = 841.89, M = 45.35 /* 16 mm */, CW = W - 2 * M, FOOT = 58;
  let page: PDFPage = doc.addPage([W, H]), y = 0;

  const clean = (s: string, f: PDFFont) => { let o = ""; for (const ch of String(s).replace(/ | /g, " ")) { try { f.encodeText(ch); o += ch; } catch { const alt = ({ "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "€": "EUR" } as any)[ch]; o += alt ?? "?"; } } return o; };
  const width = (s: string, f: PDFFont, size: number, cs = 0) => f.widthOfTextAtSize(clean(s, f), size) + cs * Math.max(0, clean(s, f).length - 1);
  const draw = (s: string, x0: number, y0: number, f: PDFFont, size: number, color: any, cs = 0) => {
    if (cs) page.pushOperators(setCharacterSpacing(cs));
    page.drawText(clean(s, f), { x: x0, y: y0, size, font: f, color });
    if (cs) page.pushOperators(setCharacterSpacing(0));
  };
  const caps = (s: string, x0: number, y0: number, color = GREY, size = 7) => draw(s.toUpperCase(), x0, y0, label, size, color, size * 0.16);
  const logo = (x0: number, yTop: number, h: number, color: any) => {
    const sc = h / LOGO_BOX.h;
    for (const d of LOGO) page.drawSvgPath(d, { x: x0 - LOGO_BOX.x * sc, y: yTop + LOGO_BOX.y * sc, scale: sc, color, borderWidth: 0 });
  };
  const wrap = (s: string, f: PDFFont, size: number, w: number) => {
    const out: string[] = [];
    for (const para of clean(s, f).split("\n")) {
      let line = "";
      for (const wd of para.split(/\s+/)) { const tr = line ? line + " " + wd : wd; if (f.widthOfTextAtSize(tr, size) > w && line) { out.push(line); line = wd; } else line = tr; }
      out.push(line);
    }
    return out;
  };
  const glowLine = (yy: number) => { const n = 40; for (let i = 0; i < n; i++) { const a = 1 - Math.abs((i + 0.5) / n - 0.5) * 2; page.drawRectangle({ x: (W / n) * i, y: yy, width: W / n + 0.5, height: 2, color: BLUE, opacity: Math.max(0, a) }); } };

  // Continuation pages: slim header with the blue original logo.
  const contHeader = () => {
    logo(M, H - 30, 16, LOGO_BLUE);
    const s = `${t.title} ${x.code}`;
    draw(s, M + CW - width(s, reg, 9), H - 42, reg, 9, GREY);
    page.drawLine({ start: { x: M, y: H - 52 }, end: { x: M + CW, y: H - 52 }, thickness: 0.6, color: LINE });
    y = H - 70;
  };
  const newPage = () => { page = doc.addPage([W, H]); contHeader(); };
  const need = (h: number) => { if (y - h < FOOT + 16) newPage(); };
  const text = (s: string, o: { f?: PDFFont; size?: number; color?: any; x?: number; w?: number; gap?: number; lead?: number } = {}) => {
    const f = o.f || reg, size = o.size || 10, lead = o.lead || size * 1.45, x0 = o.x ?? M, w = o.w ?? CW;
    for (const line of wrap(s, f, size, w)) { need(lead); draw(line, x0, y - size, f, size, o.color || INK); y -= lead; }
    y -= o.gap ?? 4;
  };
  const section = (s: string) => {
    need(46); y -= 10;
    caps(s, M, y - 8, BLUE, 7.5); y -= 14;
    page.drawLine({ start: { x: M, y }, end: { x: M + CW, y }, thickness: 0.6, color: LINE }); y -= 9;
  };
  const bullet = (s: string, x0 = M, w = CW) => { need(15); page.drawRectangle({ x: x0 + 1, y: y - 7.2, width: 3.2, height: 3.2, color: BLUE }); text(s, { x: x0 + 12, w: w - 12, gap: 3 }); };
  // A tinted card with the blue left rule, as in the Belinus document templates. Body is laid out first, then boxed.
  const card = (fill: () => void) => {
    need(60);
    const top = y, pi = page; y -= 12;
    fill();
    y -= 6;
    if (page === pi) {
      const h = top - y;
      // draw behind: re-order by inserting the rectangle at the start of the page content is not possible; draw a frame instead
      pi.drawRectangle({ x: M, y, width: CW, height: h, borderColor: LINE, borderWidth: 0.8, color: TINT, opacity: 0, borderOpacity: 1 });
      pi.drawRectangle({ x: M, y, width: 2.5, height: h, color: BLUE });
    }
    y -= 6;
  };

  // ---------- page 1: header band ----------
  const band = 128;
  page.drawRectangle({ x: 0, y: H - band, width: W, height: band, color: BLACK });
  logo(M, H - 40, 31, LOGO_BLUE);
  ["belinus energy B.V.", "Frankrijklei 5", "2000 Antwerpen · België", "BTW BE 1020 081 989"].forEach((s, i) => draw(s, M, H - 92 - i * 9.5, label, 6.8, i ? WHITE50 : WHITE70, 0.4));
  draw(t.title, W - M - width(t.title, light, 34), H - 74, light, 34, WHITE);
  draw(t.sub, W - M - width(t.sub, reg, 10.5), H - 93, reg, 10.5, WHITE70);
  draw(x.code, W - M - width(x.code, label, 10, 0.4), H - 110, label, 10, WHITE70, 0.4);
  glowLine(H - band);

  // meta strip
  y = H - band - 14;
  const cols = [[t.ref, x.ref], [t.date, x.date], [t.recall, x.code]];
  cols.forEach(([k, v], i) => {
    const cx = M + (CW / 3) * i + (i ? 14 : 0);
    if (i) page.drawLine({ start: { x: M + (CW / 3) * i, y: y + 2 }, end: { x: M + (CW / 3) * i, y: y - 30 }, thickness: 0.6, color: LINE });
    caps(k, cx, y - 8);
    draw(v, cx, y - 24, label, 10.5, INK, 0.2);
  });
  y -= 40;
  page.drawLine({ start: { x: 0, y }, end: { x: W, y }, thickness: 0.6, color: LINE });
  y -= 4;

  // parties
  section(t.parties);
  const colW = (CW - 24) / 2, py = y;
  caps(t.belinusL, M, y - 7, GREY, 6.5); y -= 16;
  text(t.belinus, { x: M, w: colW, size: 9.5 });
  const yL = y; y = py;
  caps(t.customerL, M + colW + 24, y - 7, GREY, 6.5); y -= 16;
  text(x.customer.name, { x: M + colW + 24, w: colW, f: bold, size: 12, gap: 2 });
  if (x.customer.company) text(x.customer.company, { x: M + colW + 24, w: colW, size: 9.5, gap: 1 });
  const addr = [x.customer.street, [x.customer.postal_code, x.customer.city].filter(Boolean).join(" ")].filter(Boolean);
  for (const a of addr) text(a, { x: M + colW + 24, w: colW, size: 9.5, gap: 1 });
  text(`${x.customer.email} ${t.customer}`, { x: M + colW + 24, w: colW, size: 9.5, color: GREY });
  y = Math.min(y, yL);

  // installation
  section(t.system);
  const sy = x.system;
  const kv: [string, string][] = [
    [t.product, `${sy.product}${sy.model ? " (" + sy.model + ")" : ""}${sy.modules ? ", " + sy.modules + " " + t.modules : ""}`],
    [t.capacity, `${num(sy.capacity_kwh, x.lang)} kWh`],
    [t.installed, sy.installed_at ? fmtDate(sy.installed_at, x.lang) : "—"],
    [t.invoice, sy.invoice || "—"],
    [t.disconnected, sy.disconnected_at ? fmtDate(sy.disconnected_at, x.lang) : t.notYet],
  ];
  for (const [k, v] of kv) { need(16); caps(k, M, y - 8, GREY, 6.5); text(v, { x: M + 140, w: CW - 140, size: 10, gap: 3 }); }

  if (x.addendum) {
    const a = x.addendum;
    section(a.partyLabel); text(a.party, { size: 10 });
    section(a.basisTitle); text(a.basis, { size: 10 });
    section(a.title);
    a.clauses.forEach((c, i) => { need(34); draw(`${i + 1}.`, M, y - 10, label, 10, BLUE); text(c, { x: M + 20, w: CW - 20, size: 10, gap: 8 }); });
    need(190); y -= 6;
    card(() => { text(a.closing, { x: M + 14, w: CW - 28, size: 9.5, gap: 0 }); });
    y -= 6;
    const half = (CW - 24) / 2, sy0 = y;
    caps(a.signFirst, M, y - 8, BLUE, 7.5); y -= 18;
    text(a.signFirstName, { f: bold, size: 12, gap: 1, w: half }); text(t.signHint, { size: 8.5, color: GREY, gap: 36, w: half });
    page.drawLine({ start: { x: M, y }, end: { x: M + half, y }, thickness: 0.6, color: FAINT });
    const yEnd = y; y = sy0;
    caps(a.signSecond, M + half + 24, y - 8, BLUE, 7.5); y -= 18;
    text(x.customer.name, { f: bold, size: 12, gap: 1, x: M + half + 24, w: half }); text(t.signHint, { size: 8.5, color: GREY, gap: 36, x: M + half + 24, w: half });
    page.drawLine({ start: { x: M + half + 24, y }, end: { x: M + CW, y }, thickness: 0.6, color: FAINT });
    y = Math.min(y, yEnd);
  } else {
  // choice
  section(t.choice);
  card(() => {
    caps(opt.label, M + 14, y - 7, BLUE, 7); y -= 14;
    text(opt.title, { x: M + 14, w: CW - 28, f: bold, size: 13, gap: 1 });
    const lvCase = x.choice === "lfp" && !sy.hv && !!opt.lv;
    text(lvCase && opt.lv_sub ? opt.lv_sub : opt.sub, { x: M + 14, w: CW - 28, size: 9.5, color: GREY, gap: 8 });
    if (lvCase) { text(opt.lv_title, { x: M + 14, w: CW - 28, f: bold, size: 10, gap: 1 }); text(opt.lv, { x: M + 14, w: CW - 28, size: 10, gap: 8 }); }
    for (const p of opt.points) bullet(fillTerms(p, sy.capacity_kwh, sy.disconnected_at, x.lang), M + 14, CW - 28);
    if (x.choice === "sodium" && sy.hv && opt.hv) { y -= 3; text(opt.hv_title, { x: M + 14, w: CW - 28, f: bold, size: 9.5, gap: 1 }); text(opt.hv, { x: M + 14, w: CW - 28, size: 9.5, gap: 2 }); }
  });
  if (x.choice === "sodium") {
    const w = (opt.adv || [])[2];
    if (w) { need(40); caps(t.warranty, M, y - 8, GREY, 6.5); y -= 16; for (const p of w.points) bullet(p); }
    need(40); y -= 4; caps(t.sheets, M, y - 8, GREY, 6.5); y -= 16;
    for (const s of x.terms.sheets || []) bullet(`${s.name}  ·  ${s.url}`);
  }

  section(t.common);
  for (const p of T.common) bullet(fillTerms(p, sy.capacity_kwh, sy.disconnected_at, x.lang));

  if (Array.isArray(T.gtc) && T.gtc.length) {
    section(T.gtc_title + (x.terms.version ? `  ·  ${x.terms.version}` : ""));
    // General terms in small print, two columns, flowing column 1 -> column 2 -> next page.
    const G = 16, colW = (CW - G) / 2, size = 7.4, lead = size * 1.4, bottom = FOOT + 16;
    let col = 0, top = y, low1 = y;
    const colX = () => M + col * (colW + G);
    const nextCol = () => { if (col === 0) { low1 = y; col = 1; y = top; } else { newPage(); col = 0; top = y; low1 = y; } };
    const line = (s: string, f: PDFFont, color: any, x0 = 0) => { if (y - lead < bottom) nextCol(); draw(s, colX() + x0, y - size, f, size, color); y -= lead; };
    T.gtc.forEach((a: any, i: number) => {
      if (y - lead * 3 < bottom) nextCol();
      const no = `${i + 1}.`;
      const hl = wrap(a.t, bold, size, colW - 12);
      hl.forEach((s, k) => { if (k === 0) { if (y - lead < bottom) nextCol(); draw(no, colX(), y - size, label, size, BLUE); } line(s, bold, INK, 12); });
      for (const s of wrap(a.p, reg, size, colW - 12)) line(s, reg, INK, 12);
      y -= 3;
    });
    if (col === 1) y = Math.min(y, low1);
    y -= 4;
  }

  // closing and signature
  need(170);
  y -= 6;
  card(() => { text(t.closing.replace("{code}", x.code) + (T.gtc_ack_pdf ? " " + T.gtc_ack_pdf : ""), { x: M + 14, w: CW - 28, size: 9.5, gap: 0 }); });
  y -= 6;
  caps(t.sign, M, y - 8, BLUE, 7.5); y -= 18;
  text(x.customer.name, { f: bold, size: 12, gap: 1 });
  text(t.signHint, { size: 8.5, color: GREY, gap: 36 });
  page.drawLine({ start: { x: M, y }, end: { x: M + 230, y }, thickness: 0.6, color: FAINT });
  }

  // footer on every page: slogan, site, document reference
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    p.drawLine({ start: { x: M, y: 40 }, end: { x: M + CW, y: 40 }, thickness: 0.6, color: LINE });
    const a = "Unlock the power ", b = "of nature.";
    draw(a, M, 26, light, 9, INK); draw(b, M + width(a, light, 9), 26, light, 9, LOGO_BLUE);
    const r = `www.belinus.com  ·  ${x.code}  ·  ${x.ref}  ·  ${i + 1}/${pages.length}`;
    draw(r, W - M - width(r, label, 6.8, 0.3), 27, label, 6.8, FAINT, 0.3);
    const c = `© 2026 Belinus Energy BV — ${t.conf}`;
    draw(c, M, 15, label, 6, FAINT, 0.3);
  });
  return await doc.save();
}

// ---------- signature certificate (appended to the agreement when the customer signs in the portal) ----------
export type SignInfo = {
  lang: Lang; code: string; ref: string; name: string; email: string; signedAt: string; ip: string; ua: string;
  sentTo: string; sentAt: string; originalSha: string; png: Uint8Array; termsVersion: string; termsAcceptedAt: string | null;
  events: { at: string; what: string; detail?: string }[];
  texts?: Record<string, string>; // wording overrides for another kind of signer (e.g. a guarantor on an addendum)
  sealCert?: { subject: string; issuer: string; serial: string; from: string; to: string; sha256: string; selfSigned?: boolean } | null;
};
const S = {
  nl: { title: "Ondertekeningscertificaat", sub: "Geavanceerde elektronische handtekening", intro: "Dit certificaat maakt deel uit van het akkoord hierboven. Het beschrijft hoe de klant geïdentificeerd werd en het akkoord ondertekende. Het volledige document is daarna verzegeld met het digitale zegel van Belinus Energy BV: elke wijziging na de ondertekening maakt dat zegel ongeldig.", signer: "Ondertekenaar", sig: "Handtekening", when: "Ondertekend op", ident: "Identificatie", identV: "Persoonlijk account op het Belinus-klantenportaal, aangemaakt op uitnodiging van Belinus naar het e-mailadres van de oorspronkelijke bestelling, met wachtwoord en tweede factor bij elke aanmelding.", otp: "Bevestiging bij ondertekening", otpV: "Eenmalige code verstuurd naar {to} op {at}, door de klant correct ingevoerd.", consent: "Toestemming", consentV: "De klant verklaarde elektronisch te ondertekenen, de algemene voorwaarden (versie {v}) te aanvaarden en typte zijn of haar volledige naam.", doc: "Vingerafdruk document", docV: "SHA-256 vóór ondertekening: ", device: "IP-adres en toestel", trail: "Auditspoor", seal: "Zegel", sealV: "Digitaal zegel Belinus Energy BV (SHA-256, PKCS#7) over het volledige document.", tz: "Tijden in Belgische tijd.", cert: "Zegelcertificaat", certV: "Uitgegeven aan: {s}. Uitgever: {i}. Serienummer: {n}. Geldig van {f} tot {t}.", certFp: "Vingerafdruk certificaat", certFpV: "SHA-256: ", verify: "Controle", verifyV: "Open dit PDF-bestand in een PDF-lezer met handtekeningenpaneel (bijvoorbeeld Adobe Acrobat Reader). Het paneel toont het zegel, het tijdstip en of het document sinds het verzegelen gewijzigd is. Belinus bewaart het originele document, deze gegevens en het auditspoor.", legal: "Juridisch kader", legalIntro: "Deze handtekening is opgezet als geavanceerde elektronische handtekening in de zin van artikel 3, punt 11, en artikel 26 van Verordening (EU) nr. 910/2014 (eIDAS). Ze is geen gekwalificeerde elektronische handtekening.", legalA: "a) Op unieke wijze aan de ondertekenaar verbonden: de handtekening is gezet vanuit het persoonlijke portaalaccount van de ondertekenaar en bevestigd met een eenmalige code die alleen voor dit document en deze ondertekenaar geldig was.", legalB: "b) Maakt het mogelijk de ondertekenaar te identificeren: naam, e-mailadres, account, tijdstip, IP-adres en toestel staan in dit certificaat.", legalC: "c) Aangemaakt met gegevens die de ondertekenaar onder zijn uitsluitende controle heeft: het wachtwoord en de tweede factor van het account en de eenmalige code die naar het eigen e-mailadres is gestuurd.", legalD: "d) Elke latere wijziging is opspoorbaar: de SHA-256-vingerafdruk van het document vóór ondertekening staat hierboven en het volledige document is verzegeld met het digitale zegel van Belinus Energy BV." },
  fr: { title: "Certificat de signature", sub: "Signature électronique avancée", intro: "Ce certificat fait partie de l'accord ci-dessus. Il décrit comment le client a été identifié et a signé l'accord. Le document complet est ensuite scellé avec le sceau numérique de Belinus Energy BV : toute modification après la signature invalide ce sceau.", signer: "Signataire", sig: "Signature", when: "Signé le", ident: "Identification", identV: "Compte personnel sur le portail client Belinus, créé sur invitation de Belinus à l'adresse e-mail de la commande d'origine, avec mot de passe et second facteur à chaque connexion.", otp: "Confirmation à la signature", otpV: "Code unique envoyé à {to} le {at}, saisi correctement par le client.", consent: "Consentement", consentV: "Le client a déclaré signer électroniquement, accepter les conditions générales (version {v}) et a tapé son nom complet.", doc: "Empreinte du document", docV: "SHA-256 avant signature : ", device: "Adresse IP et appareil", trail: "Piste d'audit", seal: "Sceau", sealV: "Sceau numérique Belinus Energy BV (SHA-256, PKCS#7) sur l'ensemble du document.", tz: "Heures en heure belge.", cert: "Certificat du sceau", certV: "Délivré à : {s}. Émetteur : {i}. Numéro de série : {n}. Valable du {f} au {t}.", certFp: "Empreinte du certificat", certFpV: "SHA-256 : ", verify: "Vérification", verifyV: "Ouvrez ce fichier PDF dans un lecteur PDF doté d'un panneau de signatures (par exemple Adobe Acrobat Reader). Le panneau montre le sceau, l'heure et si le document a été modifié depuis le scellement. Belinus conserve le document original, ces données et la piste d'audit.", legal: "Cadre juridique", legalIntro: "Cette signature est conçue comme une signature électronique avancée au sens de l'article 3, point 11, et de l'article 26 du règlement (UE) n° 910/2014 (eIDAS). Ce n'est pas une signature électronique qualifiée.", legalA: "a) Liée au signataire de manière univoque : la signature a été apposée depuis le compte personnel du signataire sur le portail et confirmée par un code unique valable uniquement pour ce document et ce signataire.", legalB: "b) Permet d'identifier le signataire : le nom, l'adresse e-mail, le compte, l'heure, l'adresse IP et l'appareil figurent dans ce certificat.", legalC: "c) Créée à l'aide de données que le signataire garde sous son contrôle exclusif : le mot de passe et le second facteur du compte et le code unique envoyé à sa propre adresse e-mail.", legalD: "d) Toute modification ultérieure est détectable : l'empreinte SHA-256 du document avant signature figure ci-dessus et le document complet est scellé avec le sceau numérique de Belinus Energy BV." },
  en: { title: "Signature certificate", sub: "Advanced electronic signature", intro: "This certificate is part of the agreement above. It describes how the customer was identified and signed the agreement. The complete document is then sealed with the digital seal of Belinus Energy BV: any change after signing invalidates that seal.", signer: "Signatory", sig: "Signature", when: "Signed on", ident: "Identification", identV: "Personal account on the Belinus customer portal, created on Belinus's invitation to the e-mail address of the original order, with password and second factor at every sign-in.", otp: "Confirmation at signing", otpV: "One-time code sent to {to} on {at}, entered correctly by the customer.", consent: "Consent", consentV: "The customer declared to sign electronically, accepted the general terms (version {v}) and typed their full name.", doc: "Document fingerprint", docV: "SHA-256 before signing: ", device: "IP address and device", trail: "Audit trail", seal: "Seal", sealV: "Digital seal of Belinus Energy BV (SHA-256, PKCS#7) over the complete document.", tz: "Times in Belgian time.", cert: "Seal certificate", certV: "Issued to: {s}. Issuer: {i}. Serial number: {n}. Valid from {f} to {t}.", certFp: "Certificate fingerprint", certFpV: "SHA-256: ", verify: "Verification", verifyV: "Open this PDF file in a PDF reader with a signature panel (for example Adobe Acrobat Reader). The panel shows the seal, the time and whether the document has been changed since it was sealed. Belinus keeps the original document, these data and the audit trail.", legal: "Legal framework", legalIntro: "This signature is set up as an advanced electronic signature within the meaning of Article 3(11) and Article 26 of Regulation (EU) No 910/2014 (eIDAS). It is not a qualified electronic signature.", legalA: "a) Uniquely linked to the signatory: the signature was placed from the signatory's personal portal account and confirmed with a one-time code valid only for this document and this signatory.", legalB: "b) Capable of identifying the signatory: name, e-mail address, account, time, IP address and device are stated in this certificate.", legalC: "c) Created using data the signatory keeps under their sole control: the account's password and second factor and the one-time code sent to their own e-mail address.", legalD: "d) Any later change is detectable: the SHA-256 fingerprint of the document before signing is stated above and the complete document is sealed with the digital seal of Belinus Energy BV." },
};
export const stamp = (iso: string, l: Lang) => new Date(iso).toLocaleString(l === "en" ? "en-GB" : `${l}-BE`, { timeZone: "Europe/Brussels", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export async function appendSignatureCertificate(original: Uint8Array, s: SignInfo, fonts?: Record<string, Uint8Array> | null): Promise<PDFDocument> {
  const doc = await PDFDocument.load(original);
  const origPages = doc.getPageCount();
  const fb = fonts === undefined ? await loadBrandFonts() : fonts;
  let light: PDFFont, reg: PDFFont, bold: PDFFont, label: PDFFont;
  if (fb) { doc.registerFontkit(fontkit); [light, reg, bold, label] = await Promise.all([fb.light, fb.reg, fb.bold, fb.label].map((b) => doc.embedFont(b, { subset: true }))); }
  else { reg = light = await doc.embedFont(StandardFonts.Helvetica); bold = label = await doc.embedFont(StandardFonts.HelveticaBold); }
  const t = { ...S[s.lang], ...(s.texts || {}) }, W = 595.28, H = 841.89, M = 45.35, CW = W - 2 * M;
  let page = doc.addPage([W, H]), y = 0;
  const clean = (v: string, f: PDFFont) => { let o = ""; for (const ch of String(v).replace(/ | /g, " ")) { try { f.encodeText(ch); o += ch; } catch { o += "?"; } } return o; };
  const draw = (v: string, x0: number, y0: number, f: PDFFont, size: number, color: any, cs = 0) => { if (cs) page.pushOperators(setCharacterSpacing(cs)); page.drawText(clean(v, f), { x: x0, y: y0, size, font: f, color }); if (cs) page.pushOperators(setCharacterSpacing(0)); };
  const width = (v: string, f: PDFFont, size: number) => f.widthOfTextAtSize(clean(v, f), size);
  const caps = (v: string, x0: number, y0: number, color = GREY, size = 6.8) => draw(v.toUpperCase(), x0, y0, label, size, color, size * 0.16);
  const wrap = (v: string, f: PDFFont, size: number, w: number) => { const out: string[] = []; let line = ""; for (const wd of clean(v, f).split(/\s+/)) { const tr = line ? line + " " + wd : wd; if (f.widthOfTextAtSize(tr, size) > w && line) { out.push(line); line = wd; } else line = tr; } out.push(line); return out; };
  const header = () => {
    const sc = 16 / LOGO_BOX.h;
    for (const d of LOGO) page.drawSvgPath(d, { x: M - LOGO_BOX.x * sc, y: H - 30 + LOGO_BOX.y * sc, scale: sc, color: LOGO_BLUE, borderWidth: 0 });
    const r = `${t.title}  ·  ${s.code}  ·  ${s.ref}`; draw(r, M + CW - width(r, reg, 9), H - 42, reg, 9, GREY);
    page.drawLine({ start: { x: M, y: H - 52 }, end: { x: M + CW, y: H - 52 }, thickness: 0.6, color: LINE }); y = H - 74;
  };
  const text = (v: string, o: { f?: PDFFont; size?: number; color?: any; x?: number; w?: number; gap?: number } = {}) => {
    const f = o.f || reg, size = o.size || 9.5, lead = size * 1.45, x0 = o.x ?? M, w = o.w ?? CW;
    for (const line of wrap(v, f, size, w)) { if (y - lead < 70) { page = doc.addPage([W, H]); header(); } draw(line, x0, y - size, f, size, o.color || INK); y -= lead; }
    y -= o.gap ?? 4;
  };
  const row = (k: string, v: string) => { if (y < 110) { page = doc.addPage([W, H]); header(); } caps(k, M, y - 8); text(v, { x: M + 150, w: CW - 150, gap: 5 }); };
  header();
  draw(t.title, M, y - 26, light, 26, INK); y -= 36;
  caps(t.sub, M, y - 8, BLUE, 7.5); y -= 20;
  text(t.intro, { size: 9.5, color: GREY, gap: 12 });
  // signature box
  const boxH = 120; page.drawRectangle({ x: M, y: y - boxH, width: CW, height: boxH, borderColor: LINE, borderWidth: 0.8, color: TINT });
  page.drawRectangle({ x: M, y: y - boxH, width: 2.5, height: boxH, color: BLUE });
  caps(t.sig, M + 14, y - 16, BLUE, 7);
  try { const img = await doc.embedPng(s.png); const k = Math.min(260 / img.width, 80 / img.height); page.drawImage(img, { x: M + 14, y: y - boxH + 14, width: img.width * k, height: img.height * k }); } catch { /* checked before */ }
  caps(t.signer, M + CW / 2 + 10, y - 16, GREY, 6.8);
  draw(s.name, M + CW / 2 + 10, y - 36, bold, 13, INK);
  draw(s.email, M + CW / 2 + 10, y - 52, reg, 9.5, GREY);
  caps(t.when, M + CW / 2 + 10, y - 76, GREY, 6.8);
  draw(stamp(s.signedAt, s.lang), M + CW / 2 + 10, y - 92, label, 10.5, INK, 0.2);
  y -= boxH + 16;
  row(t.ident, t.identV);
  row(t.otp, t.otpV.replace("{to}", s.sentTo).replace("{at}", stamp(s.sentAt, s.lang)));
  row(t.consent, t.consentV.replace("{v}", s.termsVersion || "—"));
  row(t.doc, t.docV + s.originalSha);
  row(t.device, `${s.ip || "—"}  ·  ${s.ua.slice(0, 160) || "—"}`);
  row(t.seal, t.sealV);
  if (s.sealCert) {
    const d = (iso: string) => stamp(iso, s.lang).slice(0, 10);
    row(t.cert, t.certV.replace("{s}", s.sealCert.subject).replace("{i}", s.sealCert.issuer).replace("{n}", s.sealCert.serial).replace("{f}", d(s.sealCert.from)).replace("{t}", d(s.sealCert.to)));
    row(t.certFp, t.certFpV + s.sealCert.sha256);
  }
  row(t.verify, t.verifyV);
  y -= 6; caps(t.trail, M, y - 8, BLUE, 7.5); y -= 14;
  page.drawLine({ start: { x: M, y }, end: { x: M + CW, y }, thickness: 0.6, color: LINE }); y -= 8;
  for (const e of s.events) {
    if (y < 90) { page = doc.addPage([W, H]); header(); }
    draw(stamp(e.at, s.lang), M, y - 9, label, 8, GREY, 0.2);
    text(e.what + (e.detail ? `  ·  ${e.detail}` : ""), { x: M + 118, w: CW - 118, size: 8.5, gap: 3 });
  }
  y -= 4; text(t.tz, { size: 7.5, color: FAINT });
  if (y < 230) { page = doc.addPage([W, H]); header(); }
  y -= 10; caps(t.legal, M, y - 8, BLUE, 7.5); y -= 14;
  page.drawLine({ start: { x: M, y }, end: { x: M + CW, y }, thickness: 0.6, color: LINE }); y -= 8;
  text(t.legalIntro, { size: 8.5, gap: 5 });
  for (const k of ["legalA", "legalB", "legalC", "legalD"]) text((t as any)[k], { size: 8.5, color: GREY, gap: 4 });
  // footer like the agreement pages
  const all = doc.getPages(), n = all.length;
  all.forEach((p, i) => {
    page = p;
    p.drawRectangle({ x: W / 2, y: 22, width: W / 2 - M, height: 14, color: WHITE });
    const r = `www.belinus.com  ·  ${s.code}  ·  ${s.ref}  ·  ${i + 1}/${n}`;
    draw(r, W - M - width(r, label, 6.8) - 0.3 * (r.length - 1), 27, label, 6.8, FAINT, 0.3);
    if (i >= n - (n - origPages)) { /* certificate pages get the slogan footer too */
      p.drawLine({ start: { x: M, y: 40 }, end: { x: M + CW, y: 40 }, thickness: 0.6, color: LINE });
      const a = "Unlock the power ", b = "of nature."; draw(a, M, 26, light, 9, INK); draw(b, M + width(a, light, 9), 26, light, 9, LOGO_BLUE);
      draw(`© 2026 Belinus Energy BV`, M, 15, label, 6, FAINT, 0.3);
    }
  });
  return doc;
}
