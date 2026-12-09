// The HTML of every Belinus portal mail, in the style of the Belinus documents (order confirmation, invoice): black header
// band with the blue logo, the kind of mail and a reference on the right, a blue line, plain body, black blocks with a blue
// left edge for codes and buttons, mono footer. Table layout and inline styles only, so mail programs keep it intact.
// The body is plain text; its paragraphs are recognised:
//   a line of exactly 6 digits            -> the code block
//   lines "1. …", "2. …"                  -> numbered steps
//   lines "Label: value" (each line)      -> a two-column summary
//   the greeting (first paragraph)        -> bold
//   the button address on a line of its own, or cta with ctaAtEnd -> the button
export type MailCta = { url: string; label: string };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const SANS = "'Arial Nova','Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'JetBrains Mono',Menlo,Consolas,'Courier New',monospace";
const LABEL = "'Space Grotesk','Arial Nova',Arial,sans-serif";
const LOGO = "https://belinus.com/assets/press/belinus-logo-blue.png"; // 1600 x 417, shown at 130 x 34
const TITLES: Record<string, Record<string, string>> = {
  invite: { nl: "Uitnodiging", fr: "Invitation", en: "Invitation" }, "invite-recall": { nl: "Uitnodiging", fr: "Invitation", en: "Invitation" },
  mfa: { nl: "Aanmeldcode", fr: "Code de connexion", en: "Sign-in code" }, "sign-code": { nl: "Ondertekening", fr: "Signature", en: "Signing" },
  "recall-signed": { nl: "Bevestiging", fr: "Confirmation", en: "Confirmation" }, recall: { nl: "Bevestiging", fr: "Confirmation", en: "Confirmation" },
  "recall-event": { nl: "Opvolging", fr: "Suivi", en: "Follow-up" }, "recall-desk": { nl: "Servicedesk", fr: "Service desk", en: "Service desk" },
  support: { nl: "Support", fr: "Support", en: "Support" }, addendum: { nl: "Addendum", fr: "Avenant", en: "Addendum" },
};
const FALLBACK: Record<string, string> = { nl: "Werkt de knop niet? Kopieer dan dit adres in uw browser:", fr: "Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :", en: "If the button does not work, copy this address into your browser:" };
const GREET = /^(Beste|Geachte|Hallo|Bonjour|Cher|Chère|Dear|Hello)\b/;
const linkify = (s: string) => s.replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" style="color:#1B8FBE">${u}</a>`);

export function mailHtml(o: { text: string; lang?: string; kind?: string; subject?: string; cta?: MailCta; ctaAtEnd?: boolean; contact?: string; footer?: string }): string {
  const L = o.lang === "fr" || o.lang === "en" ? o.lang : "nl";
  const title = TITLES[o.kind || ""]?.[L] || "belinus";
  const ref = (o.subject || "").match(/\b(OB-\d{3,}|EW-\d{4}-\d{2}|#\d+)\b/)?.[1] || "";
  const contact = o.contact || "service" + "@belinus.com";
  const p = (html: string, style = "") => `<p style="margin:0 0 16px;font-family:${SANS};font-size:15px;line-height:1.6;color:#222830;${style}">${html}</p>`;
  const button = (c: MailCta) =>
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px"><tr><td bgcolor="#0A0C0F" style="background:#0A0C0F;border-left:3px solid #2EB9EA;padding:14px 22px">`
    + `<a href="${esc(c.url)}" target="_blank" style="display:inline-block;font-family:${LABEL};font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#FFFFFF;text-decoration:none">${esc(c.label)} &rarr;</a></td></tr></table>`
    + `<p style="margin:0 0 18px;font-family:${SANS};font-size:12px;line-height:1.6;color:#5A6370">${esc(FALLBACK[L])}<br><a href="${esc(c.url)}" style="color:#1B8FBE;word-break:break-all">${esc(c.url)}</a></p>`;
  const blocks: string[] = [];
  let usedCta = false, first = true;
  for (const para of o.text.replace(/\r/g, "").split(/\n{2,}/)) {
    let lines = para.split("\n").map((x) => x.trim()).filter(Boolean);
    if (!lines.length) continue;
    // an introducing line followed by numbered steps ("Zo werkt het:" + 1. 2. 3.)
    if (lines.length > 2 && !/^\d{1,2}\.\s/.test(lines[0]) && lines.slice(1).every((x) => /^\d{1,2}\.\s+\S/.test(x))) { blocks.push(p(esc(lines[0]), "margin-bottom:8px;font-weight:700;")); lines = lines.slice(1); first = false; }
    if (o.cta && lines.length === 1 && lines[0] === o.cta.url) { blocks.push(button(o.cta)); usedCta = true; continue; }
    if (lines.length === 1 && /^\d{6}$/.test(lines[0])) {
      blocks.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:2px 0 18px"><tr>`
        + `<td bgcolor="#0A0C0F" style="background:#0A0C0F;border-left:3px solid #2EB9EA;padding:18px 0 18px 22px;font-family:${LABEL};font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#D5D9DE">Code</td>`
        + `<td bgcolor="#0A0C0F" align="right" style="background:#0A0C0F;padding:18px 22px;font-family:${MONO};font-size:34px;line-height:40px;font-weight:700;letter-spacing:8px;color:#FFFFFF">${lines[0]}</td></tr></table>`);
      first = false; continue;
    }
    if (lines.length > 1 && lines.every((x) => /^\d{1,2}\.\s+\S/.test(x))) {
      blocks.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-top:2px solid #0A0C0F">`
        + lines.map((x) => { const m = x.match(/^(\d{1,2})\.\s+(.*)$/)!; return `<tr><td valign="top" width="34" style="padding:11px 0;border-bottom:1px solid #E7EAEE;font-family:${MONO};font-size:12px;line-height:22px;color:#1B8FBE">${m[1].padStart(2, "0")}</td><td style="padding:11px 0;border-bottom:1px solid #E7EAEE;font-family:${SANS};font-size:14px;line-height:22px;color:#222830">${linkify(esc(m[2]))}</td></tr>`; }).join("") + `</table>`);
      first = false; continue;
    }
    if (lines.every((x) => /^[^:.!?]{2,34}:\s+\S/.test(x))) {
      blocks.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-top:2px solid #0A0C0F">`
        + lines.map((x) => { const i = x.indexOf(":"); return `<tr><td valign="top" style="padding:10px 12px 10px 0;border-bottom:1px solid #E7EAEE;font-family:${SANS};font-size:14px;line-height:21px;color:#5A6370">${esc(x.slice(0, i))}</td><td valign="top" align="right" style="padding:10px 0;border-bottom:1px solid #E7EAEE;font-family:${SANS};font-size:14px;line-height:21px;font-weight:700;color:#222830">${linkify(esc(x.slice(i + 1).trim()))}</td></tr>`; }).join("") + `</table>`);
      first = false; continue;
    }
    const html = lines.map((x) => linkify(esc(x))).join("<br>");
    blocks.push(first && lines.length === 1 && GREET.test(lines[0]) ? p(html, "font-size:17px;font-weight:700;color:#0A0C0F;") : p(html));
    first = false;
  }
  if (o.cta && !usedCta && o.ctaAtEnd) blocks.push(button(o.cta));
  const foot = `font-family:${MONO};font-size:10px;letter-spacing:.4px;color:#5A6370`;
  return `<!doctype html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
    + `<body style="margin:0;padding:0;background:#F5F6F7"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F5F6F7"><tr><td align="center" style="padding:24px 10px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#FFFFFF">`
    + `<tr><td bgcolor="#0A0C0F" style="background:#0A0C0F;padding:28px 32px 22px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td valign="bottom"><img src="${LOGO}" width="130" height="34" alt="belinus" style="display:block;width:130px;height:34px;border:0">`
    + `<div style="margin-top:14px;font-family:${MONO};font-size:10px;line-height:17px;letter-spacing:.5px;color:#8F96A0"><span style="color:#D5D9DE">belinus energy B.V.</span><br>Frankrijklei 5 &middot; 2000 Antwerpen</div></td>`
    + `<td valign="bottom" align="right"><div style="font-family:${SANS};font-weight:300;font-size:28px;line-height:30px;letter-spacing:-.5px;color:#FFFFFF">${esc(title)}</div>`
    + (ref ? `<div style="margin-top:8px;font-family:${MONO};font-size:12px;letter-spacing:.5px;color:#B4BAC2">${esc(ref)}</div>` : "") + `</td></tr></table></td></tr>`
    + `<tr><td bgcolor="#2EB9EA" style="height:2px;line-height:2px;font-size:0;background:#2EB9EA;background:linear-gradient(90deg,#0A0C0F 0%,#2EB9EA 50%,#0A0C0F 100%)">&nbsp;</td></tr>`
    + `<tr><td style="padding:28px 32px 10px">${blocks.join("")}</td></tr>`
    + `<tr><td style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #E7EAEE"><tr>`
    + `<td style="padding:14px 0 6px;${foot}">www.belinus.com</td><td align="center" style="padding:14px 0 6px;${foot}">BTW BE 1020 081 989</td><td align="right" style="padding:14px 0 6px;${foot}">${esc(contact)}</td></tr></table></td></tr>`
    + `<tr><td style="padding:6px 32px 24px;font-family:${SANS};font-size:11px;line-height:1.6;color:#5A6370">${o.footer || ""}</td></tr>`
    + `</table></td></tr></table></body></html>`;
}
