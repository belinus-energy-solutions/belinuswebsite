// Belinus customer portal (portal.belinus.com). React 18 UMD + supabase-js UMD; hash routing.
// Reads go straight to the bel_* tables (row-level security: own rows, after the second factor);
// actions go through the bel-* edge functions.
const { useState, useEffect, useRef, useCallback } = React;
const CFG = window.BELINUS_PORTAL;
const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });

// ---------- language ----------
const LANGS = ['nl', 'fr', 'en'];
function initialLang() {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const l = (q.get('lang') || safeGet('bel_lang') || (navigator.language || 'nl')).slice(0, 2).toLowerCase();
  return LANGS.includes(l) ? l : 'nl';
}
function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
const LangCtx = React.createContext({ t: T.nl, lang: 'nl' });
const useT = () => React.useContext(LangCtx);
const fmt = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] != null ? v[k] : ''));
const locale = (l) => (l === 'en' ? 'en-GB' : l + '-BE');
const day = (d, l) => (d ? new Date(d).toLocaleDateString(locale(l), { day: 'numeric', month: 'long', year: 'numeric' }) : '—');
const when = (d, l) => (d ? new Date(d).toLocaleString(locale(l), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const eur = (n, l) => (n == null ? '—' : new Intl.NumberFormat(locale(l), { style: 'currency', currency: 'EUR' }).format(Number(n)));

// ---------- routing ----------
function useRoute() {
  const parse = () => { const h = location.hash.replace(/^#\/?/, ''); const [path, qs] = h.split('?'); return { parts: path.split('/').filter(Boolean), q: new URLSearchParams(qs || '') }; };
  const [r, setR] = useState(parse);
  useEffect(() => { const f = () => { setR(parse()); window.scrollTo(0, 0); }; window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return r;
}
const go = (p) => { location.hash = '#/' + p; };

// ---------- API ----------
// Super admin "view as customer": read-only preview, kept for this tab only.
const asView = () => { try { return JSON.parse(sessionStorage.getItem('bel_as') || 'null'); } catch (e) { return null; } };
const startAs = (c, page) => { try { sessionStorage.setItem('bel_as', JSON.stringify(c)); } catch (e) {} location.hash = '#/' + page; location.reload(); };
const stopAs = () => { try { sessionStorage.removeItem('bel_as'); } catch (e) {} location.hash = '#/customers'; location.reload(); };
const AS_ALLOWED = { 'bel-odoo': ['orders', 'invoices'], 'bel-services': ['list', 'products', 'documents', 'attachment'], 'bel-view-as': ['recall'], 'bel-clavoris': ['mine'], 'bel-hub': ['recall_info'], 'bel-switch': ['targets'], 'bel-mfa': ['status'] };
const AS_EMPTY = { 'bel-hub': { messages: { ok: true, messages: [] } }, 'bel-support': { list: { ok: true, tickets: [] } } };
async function fn(name, bodyIn) {
  const as = asView();
  let body = bodyIn;
  if (as) {
    const act = (body || {}).action || 'list';
    if (AS_EMPTY[name]?.[act]) return AS_EMPTY[name][act];
    if (!(AS_ALLOWED[name] || []).includes(act)) throw new Error('preview-readonly');
    if (name !== 'bel-mfa' && name !== 'bel-switch') body = { ...body, as_partner: as.partner_id };
  }
  const { data: s } = await sb.auth.getSession();
  const token = s?.session?.access_token;
  const res = await fetch(`${CFG.url}/functions/v1/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: CFG.key, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) { const e = new Error(j.error || 'generic'); e.data = j; e.status = res.status; throw e; }
  return j;
}
function errText(t, e) { const k = (e && (e.message || e)) || 'generic'; return t.errors[k] || t.errors.generic; }

// ---------- small UI ----------
function Logo({ light }) { return <img className="logo" src={light ? 'assets/logo-belinus-white.png' : 'assets/logo-belinus.png'} alt="belinus" />; }
function Field({ label, children, hint }) { return <label className="field"><span className="field-l">{label}</span>{children}{hint && <span className="field-h">{hint}</span>}</label>; }
function Btn({ kind = 'primary', busy, children, ...p }) { return <button className={'btn' + (kind === 'primary' ? '' : ' ' + kind)} disabled={busy || p.disabled} {...p}>{busy ? <span className="spin" /> : children}</button>; }
function Note({ kind = 'info', children }) { return children ? <div className={'note' + (kind === 'info' ? '' : ' ' + kind)} role={kind === 'error' ? 'alert' : 'status'}>{children}</div> : null; }
function Badge({ tone = 'grey', children }) { return <span className={'chip ' + ({ green: 'ok', amber: 'warn', red: 'bad', blue: 'info' }[tone] || '')}>{children}</span>; }
function Empty({ children }) { return <div className="empty">{children}</div>; }
function PageHead({ title, lead, action }) { return <div className="page-head"><div><h1 className="page-title">{title}</h1>{lead && <p className="page-sub">{lead}</p>}</div>{action}</div>; }
const TONE = { repay_pending: 'amber', repay_partial: 'amber', repaid: 'green', pending: 'amber', active: 'green', delivered: 'green', installed: 'green', paid: 'green', signed: 'green', replaced: 'green', answered: 'blue', open: 'amber', opened: 'amber', sent: 'red', recalled: 'red', overdue: 'red', service: 'amber', closed: 'grey', cancelled: 'grey' };

// ---------- Tingeli: sign-in button, "soon available" pop-up, QR sign-in ----------
// While the setting tingeli_signin_live is off, every Tingeli button opens the pop-up (with a waitlist) instead.
const TG = {
  nl: { btn: 'Aanmelden met Tingeli', or: 'of', soonT: 'Binnenkort beschikbaar', soonP: 'Aanmelden met Tingeli komt binnenkort naar het Belinus-portaal.', discover: 'Ontdek Tingeli', mailMe: 'Mail mij wanneer beschikbaar', close: 'Sluiten', consent: 'We gebruiken uw e-mailadres alleen om u één keer te verwittigen wanneer aanmelden met Tingeli beschikbaar is.', thanks: 'Dank u, we laten het u weten.', send: 'Versturen',
    qrT: 'Aanmelden met Tingeli', qrP: 'Open de Tingeli-app, kies "QR-code scannen" en scan deze code. Controleer dat de app hetzelfde getal toont en bevestig.', number: 'Getal op uw scherm', left: 'Nog {s} seconden geldig', again: 'Nieuwe code', openApp: 'Open de Tingeli-app', phoneP: 'Tik op de knop: de Tingeli-app opent. Controleer het getal, bevestig en kom terug naar deze pagina.', waiting: 'We wachten op uw bevestiging in de Tingeli-app…',
    expired: 'De code is verlopen. Vraag een nieuwe code.', denied: 'De aanmelding is geweigerd in de Tingeli-app.', noAccount: 'Er is geen portaalaccount voor dit Tingeli-account. Meld u aan met uw e-mailadres, of vraag Belinus om een uitnodiging.', failed: 'Aanmelden met Tingeli lukt nu niet. Probeer het opnieuw of meld u aan met uw e-mailadres.', badEmail: 'Vul een geldig e-mailadres in.' },
  fr: { btn: 'Se connecter avec Tingeli', or: 'ou', soonT: 'Bientôt disponible', soonP: 'La connexion avec Tingeli arrive bientôt sur le portail Belinus.', discover: 'Découvrir Tingeli', mailMe: 'Prévenez-moi par e-mail', close: 'Fermer', consent: 'Nous utilisons votre adresse e-mail uniquement pour vous prévenir une seule fois lorsque la connexion avec Tingeli sera disponible.', thanks: 'Merci, nous vous préviendrons.', send: 'Envoyer',
    qrT: 'Se connecter avec Tingeli', qrP: 'Ouvrez l\'application Tingeli, choisissez « Scanner un code QR » et scannez ce code. Vérifiez que l\'application affiche le même nombre et confirmez.', number: 'Nombre à l\'écran', left: 'Encore valable {s} secondes', again: 'Nouveau code', openApp: 'Ouvrir l\'application Tingeli', phoneP: 'Appuyez sur le bouton : l\'application Tingeli s\'ouvre. Vérifiez le nombre, confirmez et revenez sur cette page.', waiting: 'Nous attendons votre confirmation dans l\'application Tingeli…',
    expired: 'Le code a expiré. Demandez un nouveau code.', denied: 'La connexion a été refusée dans l\'application Tingeli.', noAccount: 'Il n\'existe pas de compte du portail pour ce compte Tingeli. Connectez-vous avec votre adresse e-mail ou demandez une invitation à Belinus.', failed: 'La connexion avec Tingeli ne fonctionne pas pour le moment. Réessayez ou connectez-vous avec votre adresse e-mail.', badEmail: 'Saisissez une adresse e-mail valide.' },
  en: { btn: 'Sign in with Tingeli', or: 'or', soonT: 'Soon available', soonP: 'Signing in with Tingeli is coming soon to the Belinus portal.', discover: 'Discover Tingeli', mailMe: 'Mail me when available', close: 'Close', consent: 'We use your e-mail address only to tell you once when Tingeli sign-in is available.', thanks: 'Thank you, we\'ll let you know.', send: 'Send',
    qrT: 'Sign in with Tingeli', qrP: 'Open the Tingeli app, choose "Scan QR code" and scan this code. Check that the app shows the same number and confirm.', number: 'Number on your screen', left: 'Valid for {s} more seconds', again: 'New code', openApp: 'Open the Tingeli app', phoneP: 'Tap the button: the Tingeli app opens. Check the number, confirm and come back to this page.', waiting: 'Waiting for your confirmation in the Tingeli app…',
    expired: 'The code has expired. Ask for a new code.', denied: 'The sign-in was refused in the Tingeli app.', noAccount: 'There is no portal account for this Tingeli account. Sign in with your e-mail address, or ask Belinus for an invitation.', failed: 'Signing in with Tingeli is not working right now. Try again or sign in with your e-mail address.', badEmail: 'Enter a valid e-mail address.' },
};
function TingeliMark({ size = 20 }) {
  return <svg width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true" style={{ flex: 'none' }}><rect width="1024" height="1024" rx="230.4" fill="#151515" /><g transform="translate(298.80 752.23) scale(0.61440)"><path fill="#FFFFFF" d="M318 6Q219 6 164.5 -47.5Q110 -101 110 -197V-416H18V-546H23Q65 -546 87.5 -567.0Q110 -588 110 -630V-670H260V-546H388V-416H260V-207Q260 -179 270.0 -160.5Q280 -142 301.0 -133.0Q322 -124 353 -124Q360 -124 369.0 -125.0Q378 -126 388 -127V0Q373 2 354.0 4.0Q335 6 318 6Z M455.0 0V-546H605.0V0Z" /><circle cx="530" cy="-778" r="100" fill="#14E0C8" /></g></svg>;
}
function Modal({ title, onClose, children }) {
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return (
    <div className="modal-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-h"><h2>{title}</h2><button type="button" className="modal-x" aria-label="×" onClick={onClose}>×</button></div>
        {children}
      </div>
    </div>
  );
}
function TingeliSoon({ email, onClose }) {
  const { lang } = useT();
  const g = TG[lang] || TG.nl;
  const [ask, setAsk] = useState(false), [mail, setMail] = useState(email || ''), [trap, setTrap] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState(false);
  async function send(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try { await fn('bel-tingeli', { action: 'waitlist', email: mail, lang, website: trap }); setDone(true); }
    catch (x) { setErr(x.message === 'bad-email' ? g.badEmail : g.failed); }
    setBusy(false);
  }
  return (
    <Modal title={g.soonT} onClose={onClose}>
      <p>{g.soonP}</p>
      <p><a href="https://www.tingeli.com" target="_blank" rel="noopener">{g.discover} ↗</a></p>
      {done ? <Note kind="ok">{g.thanks}</Note> : ask ? (
        <form className="stack" onSubmit={send}>
          <Field label="E-mail" hint={g.consent}><input type="email" required autoComplete="email" value={mail} onChange={(e) => setMail(e.target.value)} /></Field>
          <input className="trap" tabIndex="-1" autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} aria-hidden="true" />
          <Note kind="error">{err}</Note>
          <div className="acts"><Btn busy={busy} type="submit">{g.send}</Btn><Btn kind="ghost" type="button" onClick={onClose}>{g.close}</Btn></div>
        </form>
      ) : <div className="acts"><Btn onClick={() => setAsk(true)}>{g.mailMe}</Btn><Btn kind="ghost" onClick={onClose}>{g.close}</Btn></div>}
      {done && <div className="acts"><Btn kind="ghost" onClick={onClose}>{g.close}</Btn></div>}
    </Modal>
  );
}
const TG_KEY = 'bel_tingeli_signin';
// The QR panel. The browser holds only a poll handle; the portal's server talks to Tingeli and signs the person in
// once they confirmed in the app. `resume` continues a sign-in started before the phone opened the app.
function TingeliQr({ onClose, onSignedIn, resume }) {
  const { lang } = useT();
  const g = TG[lang] || TG.nl;
  const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const [s, setS] = useState(resume || null), [left, setLeft] = useState(0), [state, setState] = useState(resume ? 'wait' : 'load');
  const start = useCallback(async () => {
    setState('load'); setS(null);
    try {
      const r = await fn('bel-tingeli', { action: 'signin_start', phone });
      const v = { handle: r.handle, qr: r.qr, link: r.link, match: r.match_number, until: Date.now() + r.expires_in * 1000, interval: r.interval || 2 };
      safeSet(TG_KEY, JSON.stringify({ handle: v.handle, match: v.match, until: v.until, interval: v.interval }));
      setS(v); setState('wait');
    } catch (x) { setState('failed'); }
  }, []);
  useEffect(() => { if (!resume) start(); }, []);
  useEffect(() => {
    if (state !== 'wait' || !s) return undefined;
    let stop = false;
    const tick = setInterval(() => setLeft(Math.max(0, Math.ceil((s.until - Date.now()) / 1000))), 500);
    const poll = setInterval(async () => {
      if (stop) return;
      try {
        const r = await fn('bel-tingeli', { action: 'signin_poll', handle: s.handle });
        if (stop || r.status === 'pending') return;
        stop = true; safeSet(TG_KEY, '');
        if (r.status === 'ok' && r.session) { const { error } = await sb.auth.setSession(r.session); if (error) { setState('failed'); return; } onSignedIn(); return; }
        setState(r.status === 'denied' ? 'denied' : r.status === 'expired' ? 'expired' : r.status === 'no_account' ? 'noAccount' : 'failed');
      } catch (x) { /* a failed poll is tried again */ }
    }, Math.max(2, s.interval) * 1000 + 100);
    return () => { stop = true; clearInterval(tick); clearInterval(poll); };
  }, [state, s]);
  const msg = { expired: g.expired, denied: g.denied, noAccount: g.noAccount, failed: g.failed }[state];
  return (
    <Modal title={g.qrT} onClose={() => { safeSet(TG_KEY, ''); onClose(); }}>
      {state === 'load' && <p className="muted"><span className="spin" /></p>}
      {state === 'wait' && s && <>
        {s.qr && !phone ? <><p>{g.qrP}</p><div className="tg-qr" dangerouslySetInnerHTML={{ __html: s.qr }} /></>
          : s.link ? <><p>{g.phoneP}</p><p><a className="btn" href={s.link}><TingeliMark size={18} /> {g.openApp}</a></p></> : <p>{g.waiting}</p>}
        {s.match && <div className="tg-match"><span>{g.number}</span><b>{s.match}</b></div>}
        <p className="muted small">{left > 0 ? fmt(g.left, { s: left }) : g.waiting}</p>
      </>}
      {msg && <Note kind="error">{msg}</Note>}
      <div className="acts">{state !== 'load' && state !== 'noAccount' && <Btn kind={state === 'wait' ? 'ghost' : 'primary'} onClick={start}>{g.again}</Btn>}<Btn kind="ghost" onClick={() => { safeSet(TG_KEY, ''); onClose(); }}>{g.close}</Btn></div>
    </Modal>
  );
}
function TingeliSignIn({ email, onSignedIn }) {
  const { lang } = useT();
  const g = TG[lang] || TG.nl;
  const [live, setLive] = useState(false), [open, setOpen] = useState(''), [resume, setResume] = useState(null);
  useEffect(() => {
    fn('bel-tingeli', { action: 'config' }).then((r) => {
      setLive(!!r.live);
      // back from the Tingeli app on a phone: carry on with the sign-in that was started
      try { const k = JSON.parse(safeGet(TG_KEY) || 'null'); if (r.live && k && k.handle && k.until > Date.now() - 60000) { setResume({ handle: k.handle, match: k.match, until: k.until, interval: k.interval, qr: null, link: null }); setOpen('qr'); } } catch (e) {}
    }).catch(() => {});
  }, []);
  return (
    <>
      <div className="tg-or"><span>{g.or}</span></div>
      <button type="button" className="btn ghost tg-btn" onClick={() => { setResume(null); setOpen(live ? 'qr' : 'soon'); }}><TingeliMark /> {g.btn}</button>
      {open === 'soon' && <TingeliSoon email={email} onClose={() => setOpen('')} />}
      {open === 'qr' && <TingeliQr resume={resume} onSignedIn={onSignedIn} onClose={() => setOpen('')} />}
    </>
  );
}


// ---------- auth screens ----------
function AuthFrame({ children }) {
  const { t } = useT();
  return (
    <div className="auth">
      <div className="auth-panel"><div><img className="auth-belinus" src="assets/logo-belinus-blue.png" alt="belinus" /></div><div><h1>{t.portal}</h1><p>{t.portalTag}</p></div><div /></div>
      <div className="auth-form"><div><div className="tools"><LangSwitch /><ThemeToggle /></div><div className="auth-box">{children}</div></div></div>
    </div>
  );
}
function PwInput(props) {
  const { t } = useT();
  const [show, setShow] = useState(false);
  const label = show ? t.hidePw : t.showPw;
  return <div className="pw-wrap"><input {...props} type={show ? 'text' : 'password'} /><button type="button" className="pw-eye" aria-label={label} title={label} aria-pressed={show} onClick={() => setShow(!show)}><svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" />{show && <path d="M4 4l16 16" />}</svg></button></div>;
}
function LangSwitch() {
  const { lang, setLang } = useT();
  return <div className="lang-switch" role="group" aria-label="Language">{LANGS.map((l) => <button key={l} type="button" className={l === lang ? 'on' : ''} onClick={() => setLang(l)}>{l.toUpperCase()}</button>)}</div>;
}
function ThemeToggle() {
  const { t } = useT();
  const [theme, set] = useState(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  const next = theme === 'light' ? 'dark' : 'light';
  const flip = () => { if (next === 'light') document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme; safeSet('inv_theme', next); set(next); };
  const label = next === 'light' ? t.themeLight : t.themeDark;
  return <button type="button" className="theme-btn" onClick={flip} aria-label={label} title={label}><svg className="ic" viewBox="0 0 24 24" aria-hidden="true">{next === 'light' ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></> : <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />}</svg></button>;
}

function Login({ onSignedIn, route }) {
  const { t } = useT();
  const [email, setEmail] = useState(route.q.get('email') || '');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: pw });
    setBusy(false);
    if (error) { setErr(t.errors['invalid-credentials']); return; }
    onSignedIn();
  }
  return (
    <AuthFrame>
      <h1>{t.signIn}</h1>
      <form onSubmit={submit} className="stack">
        <Field label={t.email}><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label={t.password}><PwInput autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Note kind="error">{err}</Note>
        <Btn busy={busy} type="submit">{t.signIn}</Btn>
      </form>
      <TingeliSignIn email={email} onSignedIn={onSignedIn} />
      <div className="auth-links"><a href="#/forgot">{t.forgot}</a><span>{t.noAccount} <a href="#/signup">{t.createAccount}</a></span></div>
    </AuthFrame>
  );
}

function PwRules({ pw }) {
  const { t } = useT();
  const ok = pw.length >= 12 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /[0-9]/.test(pw) && /[^A-Za-z0-9]/.test(pw);
  return <span className={'field-h' + (pw ? (ok ? ' ok' : ' bad') : '')}>{t.pwRules}</span>;
}

function Signup() {
  const { t, lang } = useT();
  const [f, setF] = useState({ first_name: '', last_name: '', email: '', password: '', accept: false, website: '' });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  async function submit(e) {
    e.preventDefault(); setErr('');
    if (!f.accept) { setErr(t.errors['terms-required']); return; }
    setBusy(true);
    try { await fn('bel-auth', { action: 'signup', email: f.email, password: f.password, first_name: f.first_name, last_name: f.last_name, lang, accept_terms: true, website: f.website }); setDone(true); }
    catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  return (
    <AuthFrame>
      <h1>{t.createAccount}</h1>
      {done ? <><Note kind="ok">{t.signupDone}</Note><a className="btn" href={'#/login?email=' + encodeURIComponent(f.email)}>{t.signIn}</a></> : (
        <form onSubmit={submit} className="stack">
          <div className="row2">
            <Field label={t.firstName}><input required autoComplete="given-name" value={f.first_name} onChange={set('first_name')} /></Field>
            <Field label={t.lastName}><input required autoComplete="family-name" value={f.last_name} onChange={set('last_name')} /></Field>
          </div>
          <Field label={t.email}><input type="email" required autoComplete="email" value={f.email} onChange={set('email')} /></Field>
          <label className="field"><span className="field-l">{t.password}</span><PwInput required autoComplete="new-password" value={f.password} onChange={set('password')} /><PwRules pw={f.password} /></label>
          <input className="trap" tabIndex="-1" autoComplete="off" value={f.website} onChange={set('website')} aria-hidden="true" />
          <label className="check"><input type="checkbox" checked={f.accept} onChange={set('accept')} /> <span>{t.acceptTerms} <a href="https://belinus.com/#/legal" target="_blank" rel="noopener">↗</a></span></label>
          <Note kind="error">{err}</Note>
          <Btn busy={busy} type="submit">{t.createAccount}</Btn>
        </form>
      )}
      {!done && <TingeliSignIn email={f.email} onSignedIn={() => location.reload()} />}
      <div className="auth-links"><span>{t.haveAccount} <a href="#/login">{t.signIn}</a></span></div>
    </AuthFrame>
  );
}

function Forgot() {
  const { t } = useT();
  const [email, setEmail] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(false), [err, setErr] = useState('');
  async function submit(e) { e.preventDefault(); setBusy(true); setErr(''); try { await fn('bel-auth', { action: 'recovery', email }); setDone(true); } catch (x) { setErr(errText(t, x)); } setBusy(false); }
  return (
    <AuthFrame>
      <h1>{t.forgot.replace('?', '')}</h1>
      {done ? <Note kind="ok">{t.resetSent}</Note> : (
        <form onSubmit={submit} className="stack">
          <Field label={t.email}><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Note kind="error">{err}</Note>
          <Btn busy={busy} type="submit">{t.sendReset}</Btn>
        </form>
      )}
      <div className="auth-links"><a href="#/login">{t.back}</a></div>
    </AuthFrame>
  );
}

function Reset({ route, onSignedIn }) {
  const { t } = useT();
  const [stage, setStage] = useState(route.q.get('code') ? 'ready' : 'form');
  const [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  async function redeem() {
    setBusy(true); setErr('');
    try { const r = await fn('bel-auth', { action: 'redeem', code: route.q.get('code') }); await sb.auth.setSession(r.session); setStage('form'); }
    catch (x) { setErr(t.linkExpired); setStage('expired'); }
    setBusy(false);
  }
  async function submit(e) {
    e.preventDefault(); setErr('');
    if (pw !== pw2) { setErr(t.errors.mismatch); return; }
    setBusy(true);
    try { const r = await fn('bel-mfa', { action: 'change_password', password: pw }); if (r.session) await sb.auth.setSession(r.session); onSignedIn(); go('products'); }
    catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  return (
    <AuthFrame>
      <h1>{t.newPassword}</h1>
      {stage === 'ready' && <><p>{t.resetContinue}</p><Btn busy={busy} onClick={redeem}>{t.continue}</Btn></>}
      {stage === 'expired' && <><Note kind="error">{err}</Note><a className="btn" href="#/forgot">{t.sendReset}</a></>}
      {stage === 'form' && (
        <form onSubmit={submit} className="stack">
          <label className="field"><span className="field-l">{t.newPassword}</span><PwInput required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /><PwRules pw={pw} /></label>
          <Field label={t.repeatPassword}><PwInput required autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          <Note kind="error">{err}</Note>
          <Btn busy={busy} type="submit">{t.setPassword}</Btn>
        </form>
      )}
    </AuthFrame>
  );
}

// Second factor after the password: authenticator app (aal2) or a code by e-mail.
function SecondFactor({ status, onDone }) {
  const { t } = useT();
  const [mode, setMode] = useState(status.totp ? 'app' : 'email');
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [sent, setSent] = useState(false), [info, setInfo] = useState('');
  const sentOnce = useRef(false);
  const send = useCallback(async () => {
    setErr(''); setInfo('');
    try { await fn('bel-mfa', { action: 'send' }); setSent(true); } catch (x) { setErr(errText(t, x)); }
  }, [t]);
  useEffect(() => { if (mode === 'email' && !sentOnce.current) { sentOnce.current = true; send(); } }, [mode, send]);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      if (mode === 'app') {
        const { data: f } = await sb.auth.mfa.listFactors();
        const factor = (f?.totp || [])[0];
        const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
        if (error) throw new Error('wrong-code');
        await sb.auth.refreshSession();
        const r = await fn('bel-mfa', { action: 'totp_done' });
        onDone(r);
      } else {
        const r = await fn('bel-mfa', { action: 'verify', code });
        onDone(r);
      }
    } catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  return (
    <AuthFrame>
      <h1>{t.codeTitle}</h1>
      <p>{mode === 'app' ? t.appCode : fmt(t.codeSent, { email: status.email })}</p>
      <form onSubmit={submit} className="stack">
        <Field label={t.code}><OtpBoxes value={code} onChange={setCode} autoFocus autoSubmit label={t.code} /></Field>
        <Note kind="error">{err}</Note><Note>{info}</Note>
        <Btn busy={busy} type="submit">{t.verify}</Btn>
      </form>
      <div className="auth-links">
        {mode === 'email' && <button className="link" onClick={send}>{t.resend}</button>}
        {status.totp && <button className="link" onClick={() => { setMode(mode === 'app' ? 'email' : 'app'); setCode(''); setErr(''); }}>{mode === 'app' ? t.useEmail : t.useApp}</button>}
        <button className="link" onClick={() => sb.auth.signOut({ scope: 'local' }).then(() => location.reload())}>{t.signOut}</button>
      </div>
    </AuthFrame>
  );
}

// Arrival from the other portal: one-time code -> session, no second sign-in.
function SwitchIn({ route }) {
  const { t } = useT();
  const [err, setErr] = useState(false), once = useRef(false);
  useEffect(() => {
    if (once.current) return; once.current = true;
    const code = route.q.get('code');
    history.replaceState(null, '', location.pathname + '#/switch');
    (async () => {
      try {
        const r = await fn('bel-switch', { action: 'redeem', code });
        if (!r.session) throw new Error('expired');
        const { error: sErr } = await sb.auth.setSession(r.session); if (sErr) throw sErr;
        history.replaceState(null, '', location.pathname + '#/');
        location.reload();
      } catch (e) { setErr(true); }
    })();
  }, []);
  return <AuthFrame>{err ? <><Note kind="error">{t.switchFail}</Note><a className="btn" href="#/login" onClick={() => setTimeout(() => location.reload(), 0)}>{t.signIn}</a></> : <p className="muted">{t.loading}</p>}</AuthFrame>;
}

// ---------- signed-in shell ----------
const MENU = ['products', 'library', 'recall', 'orders', 'invoices', 'support', 'assistant'];
const ICON = {
  products: 'M4 7h16v12H4zM8 7V5h8v2M9 12h6', library: 'M5 4h4v16H5zM10 4h4v16h-4zM15.5 5l3.8-1 3.2 15.5-3.8 1z', recall: 'M12 3l9 16H3zM12 10v4M12 17h.01', orders: 'M3 7h11v10H3zM14 10h4l3 3v4h-7M7 20a2 2 0 1 0 0-.01M17 20a2 2 0 1 0 0-.01',
  contracts: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h4',
  desk: 'M3 5h18v14H3zM3 10h18M8 15h3', haas: 'M7 3h7v18H7zM14 8h3l2 2v6a1.5 1.5 0 0 1-3 0v-3h-2M9.5 7h2M10 12l-1.5 3h3L10 18', services: 'M12 3l2.5 5.5L20 9.3l-4 4 1 5.7-5-2.8L7 19l1-5.7-4-4 5.5-.8z', messages: 'M3 6h18v12H3zM3 7l9 6 9-6', dashboard: 'M4 20V10M10 20V4M16 20v-7M22 20H2', customers: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8', invest: 'M22 7l-8.5 8.5-5-5L2 17M16 7h6v6', menu: 'M4 7h16M4 12h16M4 17h16', search: 'M21 21l-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16', invoices: 'M6 3h9l3 3v15H6zM9 10h6M9 14h6M9 18h4', support: 'M4 12a8 8 0 1 1 16 0v5h-4v-5h4M4 12v5h4v-5H4', assistant: 'M4 5h16v11H9l-5 4zM9 10h.01M12 10h.01M15 10h.01', account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
};
const Icon = ({ n }) => <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d={ICON[n]} /></svg>;

// Collapsible menu sections; the choice is remembered in this browser (same behaviour in both portals).
function useNavFold() {
  const read = () => { try { return JSON.parse(localStorage.getItem('nav_closed')) || []; } catch (e) { return []; } };
  const [closed, set] = useState(read);
  const toggle = (id) => set((c) => { const n = c.includes(id) ? c.filter((x) => x !== id) : [...c, id]; try { localStorage.setItem('nav_closed', JSON.stringify(n)); } catch (e) {} return n; });
  return { closed, toggle };
}
function SbSec({ id, label, on, force, fold, children }) {
  const shut = !force && fold.closed.includes(id);
  return <div className={'sb-sec' + (shut ? ' shut' : '')}><button type="button" className={'sb-h sb-fold' + (shut && on ? ' on' : '')} aria-expanded={!shut} onClick={(e) => { e.preventDefault(); e.stopPropagation(); fold.toggle(id); }}><span>{label}</span><svg className="sb-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button><div className="sb-rows">{children}</div></div>;
}
function Shell({ me, route, children, counts }) {
  const fold = useNavFold();
  const { t } = useT();
  const [menu, setMenu] = useState(false), [q, setQ] = useState(''), [investor, setInvestor] = useState(false), [switching, setSwitching] = useState(false);
  useEffect(() => { fn('bel-switch', { action: 'targets' }).then((r) => setInvestor(!!r.investor)).catch(() => {}); }, []);
  useEffect(() => { if (safeGet('inv_rail')) document.documentElement.classList.add('rail'); }, []);
  useEffect(() => { if (!menu) return; const f = (e) => { if (!e.target.closest('.sb-foot')) setMenu(false); }; addEventListener('click', f); return () => removeEventListener('click', f); }, [menu]);
  async function toInvestor(e) { e.preventDefault(); if (switching) return; setSwitching(true); try { const r = await fn('bel-switch', { action: 'create', to: 'investor' }); location.href = r.url; } catch (x) { setSwitching(false); } }
  const cur = route.parts[0] || 'products';
  const staff = isStaffUser(me);
  const name = me.full_name || [me.first_name, me.last_name].filter(Boolean).join(' ') || me.email;
  const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
  const secs = [];
  if (staff) secs.push([t.secManage, me.role === 'super' ? ['dashboard', 'desk', 'customers', 'haas'] : ['desk'], 'manage']);
  secs.push([t.secInstall, ['products', 'services', 'library', 'recall'], 'install'], [t.secOrders, ['orders', 'invoices', 'contracts'], 'orders'], [t.secHelp, ['messages', 'support', 'assistant'], 'help']);
  const filt = (m) => !q || t.menu[m].toLowerCase().includes(q.toLowerCase());
  const tabs = staff ? ['desk', 'products', 'support'] : ['products', 'support', 'assistant'];
  const toggleRail = () => { const on = document.documentElement.classList.toggle('rail'); safeSet('inv_rail', on ? '1' : ''); };
  const closeDrawer = () => document.documentElement.classList.remove('drawer');
  const out = () => sb.auth.signOut({ scope: 'local' }).then(() => { go('login'); location.reload(); });
  return (
    <div>
      <aside className="sb-side">
        <a className="sb-brand" href="#/products"><img src="assets/logo-belinus-blue.png" alt="belinus" /><img className="sb-b" src="assets/favicon-180.png" alt="belinus" /><span className="sb-lbl">{t.portal}</span></a>
        <label className="sb-search"><span className="sr">{t.search}</span><Icon n="search" /><input type="search" placeholder={t.search} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <nav className="sb-nav" onClick={closeDrawer}>
          {secs.map(([h, rows, id]) => { const vis = rows.filter(filt); return vis.length ? <SbSec key={id} id={id} label={h} on={rows.includes(cur)} force={!!q} fold={fold}>{vis.map((m) => (
            <a key={m} href={'#/' + m} title={t.menu[m]} className={'nav-row' + (cur === m ? ' on' : '') + (m === 'recall' && counts.recall ? ' alert' : '')}><Icon n={m} /><span>{t.menu[m]}</span>{counts[m] ? <b className="count">{counts[m]}</b> : null}</a>
          ))}</SbSec> : null; })}
          {investor && <SbSec id="other" label={t.secOther} on={false} force={!!q} fold={fold}><a className="nav-row" href="#/" onClick={toInvestor} title={t.switchInvestor}><Icon n="invest" /><span>{t.switchInvestor}</span></a></SbSec>}
        </nav>
        <div className="sb-foot">
          {menu && <div className="sb-menu"><a href="#/account" onClick={() => { setMenu(false); closeDrawer(); }}>{t.menu.account}</a><button onClick={out}>{t.signOut}</button></div>}
          <button className="sb-acct" onClick={() => setMenu(!menu)}><span className="av">{initials}</span><div><b>{name}</b><small>{staff ? t.roleStaff : t.roleCustomer}</small></div></button>
          <ThemeToggle />
        </div>
        <button className="sb-edge" onClick={toggleRail} aria-label={t.foldMenu}><svg viewBox="0 0 24 24"><path d="M14 7l-5 5 5 5" /></svg></button>
      </aside>
      <div className="sb-scrim" onClick={closeDrawer} />
      <header className="sb-top"><div className="logos"><img src="assets/logo-belinus-blue.png" alt="belinus" /></div><div className="acts"><ThemeToggle /><a className="av" href="#/account" aria-label={t.menu.account}>{initials}</a></div></header>
      <main className="main"><div className="main-in">{asView() && <div className="as-banner"><span>{rcT(lang0()).viewing} <b>{asView().name}</b>. {rcT(lang0()).readOnly}</span><button className="btn ghost sm" onClick={stopAs}>{rcT(lang0()).stop}</button></div>}<p className="eyebrow">{t.portal}</p>{children}<p className="foot">Belinus Energy BV · a belinus group company · <a href="https://belinus.com/#/privacy" target="_blank" rel="noopener">{t.privacy}</a></p></div></main>
      <nav className="sb-tabs">{tabs.map((m) => <a key={m} className={'sb-tab' + (cur === m ? ' on' : '')} href={'#/' + m}><Icon n={m} /><span>{t.menu[m]}</span></a>)}<button className="sb-tab" onClick={() => document.documentElement.classList.add('drawer')}><Icon n="menu" /><span>{t.more}</span></button></nav>
    </div>
  );
}

// ---------- My products ----------
function Products({ me, route }) {
  if (route && route.parts[1] === 'register') return <RegisterSystem key={location.hash} route={route} />;
  return <ProductsList me={me} />;
}
async function odooFile(id, name, t) {
  try {
    const { data: x } = await sb.auth.getSession();
    const res = await fetch(`${CFG.url}/functions/v1/bel-services`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: CFG.key, authorization: 'Bearer ' + x?.session?.access_token }, body: JSON.stringify({ action: 'attachment', id }) });
    if (!res.ok) throw new Error('pdf-unavailable');
    const url = URL.createObjectURL(await res.blob());
    const l = document.createElement('a'); l.href = url; l.download = name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) { alert(errText(t, e)); }
}
function OdooProducts({ hasSystems }) {
  const { t, lang } = useT();
  const [p, setP] = useState(null), [d, setD] = useState(null), [err, setErr] = useState('');
  useEffect(() => {
    fn('bel-services', { action: 'products' }).then((r) => setP(r.products)).catch((e) => { setErr(errText(t, e)); setP([]); });
    fn('bel-services', { action: 'documents' }).then(setD).catch(() => setD({ orders: [], invoices: [], files: [] }));
  }, []);
  if (!p) return <p className="muted">{t.loading}</p>;
  const docs = d ? d.orders.length + d.invoices.length + d.files.length : 0;
  return (
    <>
      <Note kind="error">{err}</Note>
      {!p.length && !hasSystems && !err && <Empty>{t.productsEmpty} <a href="#/products/register">{t.registerBtn} →</a> · <a href="#/library">{t.menu.library} →</a></Empty>}
      {p.length ? <section className="block" style={{ marginTop: 0 }}><h2 className="site-h">{t.boughtTitle}</h2><div className="cards">{p.map((x) => <article key={x.id} className="card sys"><h3>{x.product}{x.quantity > 1 ? ' × ' + x.quantity : ''}</h3><dl className="kv"><dt>{t.order}</dt><dd className="mono">{x.order}</dd><dt>{t.ordered}</dt><dd>{day(x.ordered_at, lang)}</dd></dl><a className="btn ghost sm" href="#/support/new">{t.askSupport}</a></article>)}</div></section> : null}
      {docs ? <section className="block"><h2>{t.documents}</h2><ul className="doc-rows card">
        {d.orders.map((o) => <li key={'o' + o.id} className="doc-row"><span className="grow">{o.state === 'sent' ? t.oStatus.quote : t.order} <span className="mono">{o.number}</span> · {day(o.date, lang)}</span><button className="link" onClick={() => odooPdf('order', o.id, o.number, t)}>PDF</button></li>)}
        {d.invoices.map((i) => <li key={'i' + i.id} className="doc-row"><span className="grow">{i.credit ? t.creditNote : t.invoice} <span className="mono">{i.number}</span> · {day(i.date, lang)}</span><button className="link" onClick={() => odooPdf('invoice', i.id, i.number, t)}>PDF</button></li>)}
        {d.files.map((f) => <li key={'f' + f.id} className="doc-row"><span className="grow">{f.name}{f.ref ? <small className="muted"> · {f.ref}</small> : null} · {day(f.date, lang)}</span><button className="link" onClick={() => odooFile(f.id, f.name, t)}>{t.download}</button></li>)}
      </ul></section> : null}
    </>
  );
}
function ProductsList({ me }) {
  const { t, lang } = useT();
  const [data, setData] = useState(null);
  useEffect(() => { (async () => {
    const [{ data: sites }, { data: systems }, { data: docs }] = await Promise.all([
      sb.from('bel_sites').select('*').order('created_at'),
      sb.from('bel_systems').select('*').order('installed_at', { ascending: false }),
      sb.from('bel_documents').select('id, title, category, system_id, site_id, created_at').order('created_at', { ascending: false }),
    ]);
    setData({ sites: sites || [], systems: systems || [], docs: docs || [] });
  })(); }, []);
  if (!data) return <p className="muted">{t.loading}</p>;
  return (
    <>
      <PageHead title={t.menu.products} lead={t.productsLead} action={<a className="btn ghost sm" href="#/products/register">{t.registerBtn}</a>} />
      <OdooProducts hasSystems={!!data.systems.length} />
      {data.sites.map((s) => {
        const sys = data.systems.filter((y) => y.site_id === s.id);
        if (!sys.length) return null;
        return (
          <section key={s.id} className="block">
            <p className="eyebrow">{t.site}</p>
            <h2 className="site-h">{[s.street, [s.postal_code, s.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || s.label}</h2>
            <div className="cards">
              {sys.map((y) => (
                <article key={y.id} className={'card sys sys-' + y.kind}>
                  <div className="card-top"><span className="kind">{t.kind[y.kind] || y.kind}</span><Badge tone={TONE[y.status]}>{t.sysStatus[y.status]}</Badge></div>
                  <h3>{y.product}{y.model ? ' · ' + y.model : ''}{y.quantity > 1 ? ' × ' + y.quantity : ''}</h3>
                  <dl className="kv">
                    {y.capacity_kwh ? <><dt>kWh</dt><dd>{y.capacity_kwh}</dd></> : null}
                    {y.power_kw ? <><dt>kW</dt><dd>{y.power_kw}</dd></> : null}
                    <dt>{t.serial}</dt><dd className="mono">{y.serial || '—'}</dd>
                    <dt>{t.installed}</dt><dd>{day(y.installed_at, lang)}</dd>
                    <dt>{t.warrantyUntil}</dt><dd>{day(y.warranty_until, lang)}</dd>
                  </dl>
                  {y.warranty_product_years ? <p className="warr">{t.warranty}: {y.warranty_product_years} {t.years} {t.product}{y.warranty_performance_years ? ` · ${y.warranty_performance_years} ${t.years} ${t.performance}` : ''}</p> : null}
                  <DocList docs={data.docs.filter((d) => d.system_id === y.id)} />
                  <a className="btn ghost sm" href={'#/support/new?system=' + y.id + '&cat=' + y.kind}>{t.askSupport}</a>
                </article>
              ))}
            </div>
          </section>
        );
      })}
      {data.docs.filter((d) => !d.system_id).length ? <section className="block"><h2>{t.documents}</h2><DocList docs={data.docs.filter((d) => !d.system_id)} wide /></section> : null}
    </>
  );
}

// ---------- Product library (current + discontinued) ----------
const SITE_URL = 'https://www.belinus.com/';
function discList(lang) { return CATALOG.discontinued[lang] || CATALOG.discontinued.nl; }
function Library() {
  const { t, lang } = useT();
  const kinds = ['solar', 'inverter', 'battery', 'ev_charger', 'ems'];
  return (
    <>
      <PageHead title={t.menu.library} lead={t.libraryLead} action={<a className="btn ghost sm" href="#/products/register">{t.registerBtn}</a>} />
      <section className="block">
        <h2>{t.libCurrent}</h2>
        <div className="card">
          {kinds.map((k) => {
            const items = CATALOG.current.filter((x) => x.kind === k);
            if (!items.length) return null;
            return (
              <div key={k} className="lib-group">
                <p className="eyebrow">{t.kind[k]}</p>
                <ul className="lib-list">
                  {items.map((x) => (
                    <li key={x.id}>
                      <span className="lib-name">{x.name}</span>
                      {x.sheet ? <a href={SITE_URL + x.sheet} target="_blank" rel="noopener">{t.libSheet} ↓</a> : <span className="muted">{t.libOnRequest}</span>}
                      <a href={'#/products/register?p=' + x.id}>{t.registerThis} →</a>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>
      <section className="block">
        <h2>{t.libDiscontinued}</h2>
        <div className="cards">
          {discList(lang).map((x) => (
            <article key={x.id} className="card lib-card">
              <div className="card-top"><span className="kind">{t.kind[x.cat]}</span><span className="muted small">{t.libSold} {x.years}</span></div>
              <h3>{x.name}</h3>
              <p className="muted small">{x.desc}</p>
              <dl className="kv">{x.specs.slice(1, 6).map((s) => <React.Fragment key={s[0]}><dt>{s[0]}</dt><dd>{s[1]}</dd></React.Fragment>)}</dl>
              <div className="lib-actions">
                <a href={SITE_URL + x.sheet} target="_blank" rel="noopener">{t.libSheet} ↓</a>
                <a href={'#/products/register?p=' + x.id}>{t.registerThis} →</a>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

// ---------- Register an existing system ----------
function RegisterSystem({ route }) {
  const { t, lang } = useT();
  const disc = discList(lang).map((x) => ({ id: x.id, kind: x.cat, name: x.name }));
  const all = [...CATALOG.current, ...disc, ...CATALOG.other];
  const blank = (id) => ({ pid: id && all.some((p) => p.id === id) ? id : '', other: '', model: '', serial: '', quantity: 1, installed_at: '' });
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('new');
  const [site, setSite] = useState({ street: '', postal_code: '', city: '', country: 'BE' });
  const [items, setItems] = useState([blank(route.q.get('p'))]);
  const [installer, setInstaller] = useState(''), [note, setNote] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState(false);
  useEffect(() => { sb.from('bel_sites').select('*').order('created_at').then(({ data }) => { setSites(data || []); if ((data || []).length) setSiteId(data[0].id); }); }, []);
  const upd = (i, k, v) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const payload = items.filter((x) => x.pid).map((x) => {
        if (x.pid === '__other') return { kind: 'other', product: x.other, model: x.model, serial: x.serial, quantity: x.quantity, installed_at: x.installed_at };
        const p = all.find((y) => y.id === x.pid);
        return { kind: p.kind, product: p.name, model: x.model, serial: x.serial, quantity: x.quantity, installed_at: x.installed_at };
      });
      await fn('bel-portal', { action: 'register_system', site_id: siteId !== 'new' ? siteId : null, site: siteId === 'new' ? site : null, items: payload, installer, note });
      setDone(true); window.scrollTo(0, 0);
    } catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  if (done) return (<><PageHead title={t.registerTitle} /><div className="card stack"><p>{t.regDone}</p><a className="btn" href="#/products">{t.menu.products} →</a></div></>);
  const groups = [['cur', t.libCurrent, CATALOG.current], ['disc', t.libDiscontinued, disc], ['oth', t.regEarlier, CATALOG.other]];
  return (
    <>
      <a href="#/products" className="back">‹ {t.back}</a>
      <PageHead title={t.registerTitle} lead={t.registerLead} />
      <form className="card stack" onSubmit={submit}>
        <h3>{t.site}</h3>
        {sites.length ? <Field label={t.site}><select value={siteId} onChange={(e) => setSiteId(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{[s.street, [s.postal_code, s.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || s.label}</option>)}<option value="new">{t.regNewSite}</option></select></Field> : null}
        {siteId === 'new' && (
          <>
            <Field label={t.street}><input required maxLength="160" value={site.street} onChange={(e) => setSite({ ...site, street: e.target.value })} /></Field>
            <div className="row2">
              <Field label={t.postal}><input required maxLength="20" value={site.postal_code} onChange={(e) => setSite({ ...site, postal_code: e.target.value })} /></Field>
              <Field label={t.city}><input required maxLength="100" value={site.city} onChange={(e) => setSite({ ...site, city: e.target.value })} /></Field>
            </div>
            <Field label={t.country}><select value={site.country} onChange={(e) => setSite({ ...site, country: e.target.value })}>{['BE', 'NL', 'FR', 'LU', 'DE'].map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
          </>
        )}
        <h3>{t.regItems}</h3>
        {items.map((x, i) => (
          <div key={i} className="reg-item">
            <Field label={t.regProduct}>
              <select required value={x.pid} onChange={(e) => upd(i, 'pid', e.target.value)}>
                <option value="">{t.regChoose}</option>
                {groups.map(([g, label, list]) => <optgroup key={g} label={label}>{list.map((p) => <option key={p.id} value={p.id}>{t.kind[p.kind]} · {p.name}</option>)}</optgroup>)}
                <option value="__other">{t.regOther}</option>
              </select>
            </Field>
            {x.pid === '__other' && <Field label={t.regOtherName}><input required maxLength="120" value={x.other} onChange={(e) => upd(i, 'other', e.target.value)} /></Field>}
            <div className="row2">
              <Field label={t.regModel}><input maxLength="120" value={x.model} onChange={(e) => upd(i, 'model', e.target.value)} /></Field>
              <Field label={t.serial}><input maxLength="120" value={x.serial} onChange={(e) => upd(i, 'serial', e.target.value)} /></Field>
            </div>
            <div className="row2">
              <Field label={t.regQty}><input type="number" min="1" max="500" value={x.quantity} onChange={(e) => upd(i, 'quantity', e.target.value)} /></Field>
              <Field label={t.regInstalledOn}><input type="date" value={x.installed_at} onChange={(e) => upd(i, 'installed_at', e.target.value)} /></Field>
            </div>
            {items.length > 1 && <button type="button" className="link" onClick={() => setItems(items.filter((_, j) => j !== i))}>{t.regRemove}</button>}
          </div>
        ))}
        {items.length < 12 && <button type="button" className="btn ghost sm" onClick={() => setItems([...items, blank()])}>+ {t.regAddItem}</button>}
        <Field label={t.regInstaller}><input maxLength="160" value={installer} onChange={(e) => setInstaller(e.target.value)} /></Field>
        <Field label={t.regNote}><textarea rows="3" maxLength="1000" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <p className="muted small">{t.regPendingInfo}</p>
        <Note kind="error">{err}</Note>
        <Btn kind="primary" busy={busy} type="submit">{t.regSubmit}</Btn>
      </form>
    </>
  );
}

function DocList({ docs, wide }) {
  const { t, lang } = useT();
  if (!docs.length) return null;
  const open = async (d, download) => { try { const r = await fn('bel-portal', { action: 'doc_url', id: d.id, download }); window.open(r.url, '_blank', 'noopener'); } catch (e) { alert(errText(t, e)); } };
  return (
    <ul className={'docs' + (wide ? ' wide' : '')}>
      {docs.map((d) => <li key={d.id}><span className="doc-ic">PDF</span><span className="doc-t">{d.title}<small>{day(d.created_at, lang)}</small></span><button className="link" onClick={() => open(d, false)}>{t.open}</button><button className="link" onClick={() => open(d, true)}>{t.download}</button></li>)}
    </ul>
  );
}

// ---------- Recall ----------
function Recall({ route, me, refresh }) {
  const { t, lang } = useT();
  const id = route.parts[1];
  const [list, setList] = useState(null);
  useEffect(() => { if (!id) sb.from('bel_recall_notices').select('id, status, signed_at, created_at, system_id, bel_recalls(code, title, risk)').order('created_at', { ascending: false }).then(({ data }) => {
    // a customer with a single recall goes straight to it (to choose and sign), without the list in between
    if (me.role !== 'super' && !asView() && data && data.length === 1) { window.location.replace('#/recall/' + data[0].id); return; }
    setList(data || []); }); }, [id]);
  if (asView()) return <RecallNotice id="preview" me={me} refresh={refresh} />;
  if (id) return <RecallNotice id={id} me={me} refresh={refresh} />;
  if (me.role === 'super') return <><RecallAdmin /><RecallFollowUp me={me} /></>;
  if (isStaffUser(me)) return <><PageHead title={t.menu.recall} /><RecallFollowUp me={me} /></>;
  if (!list) return <p className="muted">{t.loading}</p>;
  return (
    <>
      <PageHead title={t.menu.recall} lead={t.recallLead} />
      {!list.length ? <><RecallBanner /><Empty>{t.recallEmpty}</Empty></> : (
        <div className="list">
          {list.map((n) => (
            <a key={n.id} href={'#/recall/' + n.id} className={'row-link' + (!n.signed_at ? ' urgent' : '')}>
              <span className="mono">{n.bel_recalls?.code}</span>
              <span className="grow">{(n.bel_recalls?.title || {})[lang] || (n.bel_recalls?.title || {}).nl}</span>
              <Badge tone={TONE[n.status]}>{t.rStatus[n.status]}</Badge>
              <span className="chev">›</span>
            </a>
          ))}
        </div>
      )}
    </>
  );
}
function RecallAdmin() {
  const { t, lang } = useT();
  const A = t.adm;
  const [d, setD] = useState(null);
  useEffect(() => { (async () => {
    const [{ data: recalls }, { data: notices }] = await Promise.all([sb.from('bel_recalls').select('*').neq('status', 'draft').order('starts_at', { ascending: false }), sb.from('bel_recall_notices').select('*').order('created_at')]);
    const owners = [...new Set((notices || []).map((n) => n.owner_id))], sysIds = (notices || []).map((n) => n.system_id).filter(Boolean);
    const [{ data: people }, { data: systems }] = await Promise.all([owners.length ? sb.from('bel_profiles').select('id, full_name, first_name, last_name, email, mobile, city').in('id', owners) : { data: [] }, sysIds.length ? sb.from('bel_systems').select('id, product, model, serial').in('id', sysIds) : { data: [] }]);
    setD({ recalls: recalls || [], notices: notices || [], people: people || [], systems: systems || [] });
  })(); }, []);
  if (!d) return <p className="muted">{t.loading}</p>;
  const pick = (o) => (o && (o[lang] || o.nl)) || '';
  return (
    <>
      <PageHead title={t.menu.recall} lead={A.recallAdminLead} action={<a className="btn ghost sm" href="#/customers">{A.assignFrom}</a>} />
      {d.recalls.map((r) => {
        const list = d.notices.filter((n) => n.recall_id === r.id);
        const by = (...s) => list.filter((n) => s.includes(n.status)).length;
        return (
          <section key={r.id}>
            <article className="card stack">
              <div className="card-top"><h2 style={{ margin: 0 }}>{pick(r.title)}</h2><Badge tone={r.status === 'active' ? 'red' : 'green'}>{r.status === 'active' ? A.recallActive : A.recallClosed}</Badge></div>
              <dl className="kv"><dt>{A.code}</dt><dd className="mono">{r.code}</dd><dt>{A.recallStart}</dt><dd>{day(r.starts_at, lang)}</dd><dt>{t.recallDoc}</dt><dd>{r.document_path ? A.yes : A.noDoc}</dd></dl>
              <p style={{ margin: 0 }}>{pick(r.summary)}</p>
              <p style={{ margin: 0 }}><b>{t.recallInstructions}:</b> {pick(r.instructions)}</p>
            </article>
            <RecallCases />
            <div className="tiles"><div className="tile"><b>{list.length}</b><span>{A.recallTotal}</span></div><div className="tile"><b>{by('sent')}</b><span>{A.recallWaiting}</span></div><div className="tile"><b>{by('opened')}</b><span>{A.recallOpened}</span></div><div className="tile"><b>{by('signed', 'appointment', 'replaced', 'closed')}</b><span>{A.recallSigned}</span></div></div>
            {!list.length ? <Empty>{A.recallNone} <a href="#/customers">{t.menu.customers} →</a></Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>{A.name}</th><th>{t.menu.products}</th><th>{A.statusL}</th><th>{A.openedOn}</th><th>{A.signedOn}</th><th>{A.choiceL}</th><th>{A.datesL}</th></tr></thead><tbody>
              {list.map((n) => { const p = d.people.find((x) => x.id === n.owner_id) || {}, y = d.systems.find((x) => x.id === n.system_id); return (
                <tr key={n.id} className="click" onClick={() => go('customers/' + n.owner_id)}><td>{p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || p.email}<small className="ref">{p.email}{p.mobile ? ' · ' + p.mobile : ''}</small></td><td data-l={t.menu.products}>{y ? `${y.product}${y.serial ? ' · ' + y.serial : ''}` : '—'}</td><td><Badge tone={TONE[n.status] || 'red'}>{t.rStatus[n.status]}</Badge></td><td data-l={A.openedOn}>{n.opened_at ? when(n.opened_at, lang) : '—'}</td><td data-l={A.signedOn}>{n.signed_at ? `${when(n.signed_at, lang)} · ${n.signed_name || ''}` : '—'}</td><td data-l={A.choiceL}>{n.choice ? t.choice[n.choice] : '—'}</td><td data-l={A.datesL}>{n.appointment_at ? when(n.appointment_at, lang) : Array.isArray(n.preferred_dates) && n.preferred_dates.length ? n.preferred_dates.join(', ') : '—'}</td></tr>
              ); })}
            </tbody></table></div>}
          </section>
        );
      })}
    </>
  );
}
const RC = {
  nl: { dossiers: 'Dossiers', customer: 'Klant', sys: 'Systeem', inst: 'In gebruik', inv: 'Factuur', disc: 'Loskoppeling', portal: 'Portaal', confirmed: 'Losgekoppeld', pending: 'Nog niet bevestigd', notInv: 'Niet uitgenodigd', invited: 'Uitgenodigd', active: 'Actief', invite: 'Uitnodigen', reinvite: 'Opnieuw', mark: 'Markeer losgekoppeld', undo: 'Terugzetten', letter: 'Brief', ask: 'Een account aanmaken en de uitnodiging per e-mail sturen naar {e}?', orders: 'Bestellingen', invoiced: 'Gefactureerd', sync: 'Nu ophalen uit Odoo', noMail: 'Geen e-mail in Odoo', lead: '{n} klanten uit Odoo Belinus Energy BV. Een klant krijgt pas toegang en een e-mail wanneer u op Uitnodigen klikt.', viewAs: 'Bekijk als', viewing: 'U bekijkt het portaal als', readOnly: 'Alleen lezen: niets wordt opgeslagen of verstuurd.', stop: 'Stoppen', sent: 'Uitnodiging verstuurd.', syncErr: 'Odoo kon niet gelezen worden.', activating: 'Uw toegang wordt geactiveerd…', badInvite: 'Deze uitnodiging is niet meer geldig. Kies Wachtwoord vergeten op de aanmeldpagina of mail service@belinus.com.' },
  en: { dossiers: 'Case files', customer: 'Customer', sys: 'System', inst: 'In use', inv: 'Invoice', disc: 'Disconnection', portal: 'Portal', confirmed: 'Disconnected', pending: 'Not confirmed', notInv: 'Not invited', invited: 'Invited', active: 'Active', invite: 'Invite', reinvite: 'Again', mark: 'Mark disconnected', undo: 'Undo', letter: 'Letter', ask: 'Create an account and send the invitation by e-mail to {e}?', orders: 'Orders', invoiced: 'Invoiced', sync: 'Fetch from Odoo now', noMail: 'No e-mail in Odoo', lead: '{n} customers from Odoo Belinus Energy BV. A customer only gets access and an e-mail when you click Invite.', viewAs: 'View as', viewing: 'You are viewing the portal as', readOnly: 'Read-only: nothing is saved or sent.', stop: 'Stop', sent: 'Invitation sent.', syncErr: 'Odoo could not be read.', activating: 'Activating your access…', badInvite: 'This invitation is no longer valid. Choose Forgot password on the sign-in page or email service@belinus.com.' },
};
const rcT = (lang) => RC[lang === 'en' ? 'en' : 'nl'];
const lang0 = () => (safeGet('bel_lang') === 'en' ? 'en' : 'nl');
const portalState = (c, R) => c.profile_id && c.bel_profiles?.last_login_at ? ['green', R.active] : c.invited_at ? ['blue', R.invited] : ['amber', R.notInv];
function Activate({ route }) {
  const { lang } = useT();
  const R = rcT(lang);
  const [err, setErr] = useState('');
  useEffect(() => { fn('bel-customers', { action: 'activate', code: route.q.get('code') }).then((r) => { location.replace('#/reset?code=' + encodeURIComponent(r.code)); }).catch(() => setErr(R.badInvite)); }, []);
  return <div className="boot">{err ? <Note kind="error">{err}</Note> : <p className="muted">{R.activating}</p>}</div>;
}
function RecallCases() {
  const { t, lang } = useT();
  const R = rcT(lang);
  const [d, setD] = useState(null), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('');
  const load = useCallback(() => fn('bel-customers', { action: 'list' }).then(setD).catch((e) => setErr(errText(t, e))), []);
  useEffect(() => { load(); }, [load]);
  async function run(key, body, done) { setBusy(key); setErr(''); setNote(''); try { await fn('bel-customers', body); await load(); if (done) setNote(done); } catch (x) { setErr(errText(t, x)); } setBusy(''); }
  if (!d) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const done = d.cases.filter((c) => c.disconnect_status === 'confirmed');
  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>{R.dossiers} · {R.confirmed} {done.length}/{d.cases.length} · {done.reduce((s, c) => s + c.modules, 0)}/{d.cases.reduce((s, c) => s + c.modules, 0)} modules</h2>
      <Note kind="error">{err}</Note><Note kind="ok">{note}</Note>
      <div className="rc-wrap"><table className="tbl rc-table"><thead><tr><th>{R.customer}</th><th>{R.sys}</th><th>{R.inst}</th><th>{R.disc}</th><th>{R.portal}</th><th></th></tr></thead><tbody>
        {d.cases.map((c) => { const cu = d.customers.find((x) => x.odoo_partner_id === c.odoo_partner_id) || {}, [tone, label] = portalState(cu, R), n = d.notices.find((x) => x.id === c.notice_id); return (
          <tr key={c.id}><td>{c.contact_name}<small className="ref">{c.portal_email} · {c.street}, {c.postal_code} {c.city}{c.company_name ? ' · ' + c.company_name : ''}</small></td>
            <td>{c.product} {String(c.capacity_kwh).replace('.', ',')} kWh<small className="ref">{c.modules} modules · {c.model} · {c.invoice_number}</small></td>
            <td>{day(c.installed_at, lang)}</td>
            <td><Badge tone={c.disconnect_status === 'confirmed' ? 'green' : 'red'}>{c.disconnect_status === 'confirmed' ? R.confirmed : R.pending}</Badge>{c.disconnected_at ? <small className="ref">{day(c.disconnected_at, lang)}</small> : null}<small className="ref">{c.disconnect_note}</small></td>
            <td><Badge tone={tone}>{label}</Badge>{n ? <small className="ref">{t.rStatus[n.status]}{n.choice ? ' · ' + t.choice[n.choice] : ''}</small> : null}</td>
            <td><span className="acts"><button className="link" onClick={() => recallLetter({ case_id: c.id }, t)}>{R.letter}</button>{' '}<button className="link" onClick={() => startAs({ partner_id: c.odoo_partner_id, name: c.contact_name, email: c.portal_email, recall: true }, 'recall')}>{R.viewAs}</button>{' '}{c.disconnect_status === 'confirmed' ? <button className="link" disabled={!!busy} onClick={() => run('c' + c.id, { action: 'case_update', id: c.id, disconnect_status: 'pending' })}>{R.undo}</button> : <button className="link" disabled={!!busy} onClick={() => run('c' + c.id, { action: 'case_update', id: c.id, disconnect_status: 'confirmed' })}>{R.mark}</button>}{' '}<Btn kind="ghost" busy={busy === 'i' + c.id} disabled={!!busy} onClick={() => { if (confirm(fmt(R.ask, { e: c.portal_email }))) run('i' + c.id, { action: 'invite', partner_id: c.odoo_partner_id }, R.sent); }}>{cu.invited_at ? R.reinvite : R.invite}</Btn></span></td></tr>
        ); })}
      </tbody></table></div>
    </div>
  );
}
function ImportedCustomers({ tab }) {
  const { t, lang } = useT();
  const A = t.adm, R = rcT(lang);
  const [d, setD] = useState(null), [find, setFind] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('');
  const load = useCallback((sync) => fn('bel-customers', { action: 'list', sync }).then((r) => { setD(r); if (r.sync_error) setErr(R.syncErr); }).catch((e) => setErr(errText(t, e))), []);
  useEffect(() => { load(false); }, [load]);
  async function invite(c) { if (!confirm(fmt(R.ask, { e: c.email }))) return; setBusy('i' + c.odoo_partner_id); setErr(''); setNote(''); try { await fn('bel-customers', { action: 'invite', partner_id: c.odoo_partner_id }); await load(false); setNote(R.sent); } catch (x) { setErr(errText(t, x)); } setBusy(''); }
  if (!d) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const n = find.trim().toLowerCase();
  const rows = d.customers.filter((c) => (tab !== 'recall' || d.cases.some((x) => x.odoo_partner_id === c.odoo_partner_id)) && (!n || `${c.name} ${c.email || ''} ${c.city || ''}`.toLowerCase().includes(n)));
  return (
    <>
      <PageHead title={t.menu.customers} lead={fmt(R.lead, { n: d.customers.length })} action={<Btn kind="ghost" busy={busy === 's'} disabled={!!busy} onClick={async () => { setBusy('s'); setErr(''); await load(true); setBusy(''); }}>{R.sync}</Btn>} />
      <Note kind="error">{err}</Note><Note kind="ok">{note}</Note>
      <div className="seg desk-seg" role="tablist">{CUST_F.map((k) => <a key={k} role="tab" aria-selected={k === tab} className={'seg-b' + (k === tab ? ' on' : '')} href={'#/customers?f=' + k}>{A.filter[k] || 'Tingeli'}</a>)}</div>
      <div className="desk-find"><input type="search" aria-label={A.search} placeholder={A.search} value={find} onChange={(e) => setFind(e.target.value)} /></div>
      <div className="table-wrap"><table className="tbl"><thead><tr><th>{A.name}</th><th>{A.city}</th><th className="num">{R.orders}</th><th className="num">{R.invoiced}</th><th>{t.menu.recall}</th><th>{R.portal}</th><th></th></tr></thead><tbody>
        {rows.map((c) => { const k = d.cases.find((x) => x.odoo_partner_id === c.odoo_partner_id), [tone, label] = portalState(c, R); return (
          <tr key={c.odoo_partner_id} className={c.profile_id ? 'click' : ''} onClick={() => { if (c.profile_id) go('customers/' + c.profile_id); }}><td>{c.name}<small className="ref">{c.email || R.noMail}{c.phone ? ' · ' + c.phone : ''}</small></td><td>{c.city || '—'}</td><td className="num">{c.orders}</td><td className="num">{eur(c.invoiced, lang)}</td>
            <td>{k ? <Badge tone={k.disconnect_status === 'confirmed' ? 'amber' : 'red'}>{k.disconnect_status === 'confirmed' ? R.confirmed : R.pending}</Badge> : '—'}</td><td><Badge tone={tone}>{label}</Badge></td>
            <td onClick={(e) => e.stopPropagation()}><span className="acts"><button className="link" onClick={() => startAs({ partner_id: c.odoo_partner_id, name: k ? k.contact_name : c.name, email: c.email, recall: !!k }, k ? 'recall' : 'orders')}>{R.viewAs}</button>{' '}<a className="link" href={'#/contracts?partner=' + c.odoo_partner_id + '&name=' + encodeURIComponent(c.name)}>{CT[lang === 'fr' ? 'fr' : lang === 'en' ? 'en' : 'nl'].menuAdm}</a>{' '}{c.email && !c.bel_profiles?.last_login_at ? <Btn kind="ghost" busy={busy === 'i' + c.odoo_partner_id} disabled={!!busy} onClick={() => invite(c)}>{c.invited_at ? R.reinvite : R.invite}</Btn> : null}</span></td></tr>
        ); })}
      </tbody></table></div>
    </>
  );
}
// ---------- Contracts (qualified signature through Clavoris) ----------
const CT = {
  nl: { lead: 'Uw overeenkomsten met Belinus. Bij elk document staat met welk type elektronische handtekening het ondertekend wordt.', leadAdm: 'Contracten voor {n}. Na het opladen ziet de klant het contract in zijn portaal; er wordt geen e-mail verstuurd.', menuAdm: 'Contract', empty: 'Er zijn geen contracten om te ondertekenen.', ready: 'Te ondertekenen', signing: 'Bezig', signed: 'Ondertekend', view: 'Bekijken', sign: 'Ondertekenen met itsme', resume: 'Verder ondertekenen', download: 'Ondertekend exemplaar', mobile: 'Gsm-nummer van uw itsme-account', start: 'Naar itsme', cancel: 'Annuleren', title: 'Titel van het contract', file: 'PDF-bestand', upload: 'Contract opladen', ask: 'Dit contract annuleren?', wait: 'Uw handtekening wordt verwerkt. Dit kan even duren.', signedOn: 'Ondertekend op {d} door {n}', mismatch: 'Naam wijkt af van het account', keys: 'Sleutels in Clavoris: {b} · {c} per handtekening', noConn: 'Clavoris is nog niet gekoppeld: de API-sleutel ontbreekt of is niet geldig. Contracten kunnen al opgeladen worden, ondertekenen kan nog niet.', err: { 'mobile-required': 'Vul een geldig gsm-nummer in, bijvoorbeeld +32 470 12 34 56.', 'signing-unavailable': 'Ondertekenen is op dit moment niet mogelijk. Probeer later opnieuw of mail service@belinus.com.', 'already-signed': 'Dit contract is al ondertekend.', 'not-pdf': 'Kies een PDF-bestand.', 'file-too-large': 'Het bestand is te groot (maximum 14 MB).', 'preview-readonly': 'Alleen lezen in deze weergave.', generic: 'Dit is niet gelukt. Probeer opnieuw.' } },
  fr: { lead: 'Vos contrats avec Belinus. Chaque document indique le type de signature électronique utilisé.', leadAdm: 'Contrats pour {n}. Après le chargement, le client voit le contrat dans son portail ; aucun e-mail n’est envoyé.', menuAdm: 'Contrat', empty: 'Aucun contrat à signer.', ready: 'À signer', signing: 'En cours', signed: 'Signé', view: 'Consulter', sign: 'Signer avec itsme', resume: 'Continuer la signature', download: 'Exemplaire signé', mobile: 'Numéro de GSM de votre compte itsme', start: 'Vers itsme', cancel: 'Annuler', title: 'Titre du contrat', file: 'Fichier PDF', upload: 'Charger le contrat', ask: 'Annuler ce contrat ?', wait: 'Votre signature est en cours de traitement. Cela peut prendre un instant.', signedOn: 'Signé le {d} par {n}', mismatch: 'Le nom diffère du compte', keys: 'Clés dans Clavoris : {b} · {c} par signature', noConn: 'Clavoris n’est pas encore connecté : la clé API manque ou n’est pas valable. Les contrats peuvent déjà être chargés, la signature n’est pas encore possible.', err: { 'mobile-required': 'Indiquez un numéro de GSM valable, par exemple +32 470 12 34 56.', 'signing-unavailable': 'La signature n’est pas possible pour le moment. Réessayez plus tard ou écrivez à service@belinus.com.', 'already-signed': 'Ce contrat est déjà signé.', 'not-pdf': 'Choisissez un fichier PDF.', 'file-too-large': 'Le fichier est trop volumineux (maximum 14 Mo).', 'preview-readonly': 'Lecture seule dans cette vue.', generic: 'Cela n’a pas abouti. Veuillez réessayer.' } },
  en: { lead: 'Your agreements with Belinus. Each document shows the type of electronic signature it is signed with.', leadAdm: 'Contracts for {n}. After upload the customer sees the contract in the portal; no e-mail is sent.', menuAdm: 'Contract', empty: 'There are no contracts to sign.', ready: 'To sign', signing: 'In progress', signed: 'Signed', view: 'View', sign: 'Sign with itsme', resume: 'Continue signing', download: 'Signed copy', mobile: 'Mobile number of your itsme account', start: 'Go to itsme', cancel: 'Cancel', title: 'Contract title', file: 'PDF file', upload: 'Upload contract', ask: 'Cancel this contract?', wait: 'Your signature is being processed. This can take a moment.', signedOn: 'Signed on {d} by {n}', mismatch: 'Name differs from the account', keys: 'Keys in Clavoris: {b} · {c} per signature', noConn: 'Clavoris is not connected yet: the API key is missing or not valid. Contracts can already be uploaded; signing is not possible yet.', err: { 'mobile-required': 'Enter a valid mobile number, for example +32 470 12 34 56.', 'signing-unavailable': 'Signing is not possible right now. Please try later or email service@belinus.com.', 'already-signed': 'This contract is already signed.', 'not-pdf': 'Choose a PDF file.', 'file-too-large': 'The file is too large (14 MB at most).', 'preview-readonly': 'Read-only in this view.', generic: 'That did not work. Please try again.' } },
};
function Contracts({ me, route }) {
  const { t, lang } = useT();
  const C = CT[lang] || CT.nl, partner = me.role === 'super' && !asView() ? route.q.get('partner') : null, pName = route.q.get('name') || '', focus = route.parts[1];
  const [d, setD] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(''), [open, setOpen] = useState(''), [mobile, setMobile] = useState(''), [acc, setAcc] = useState(null), [up, setUp] = useState({ title: '', file: null }), [waiting, setWaiting] = useState(false), [obs, setObs] = useState([]);
  const [pAdd, setPAdd] = useState([]);
  useEffect(() => { if (partner) fn('bel-addenda', { action: 'admin_list' }).then((r) => setPAdd((r.addenda || []).filter((a) => String(a.odoo_partner_id) === String(partner)))).catch(() => {}); }, [partner]);
  useEffect(() => { if (!partner) fn('bel-odoo', { action: 'orders' }).then((r) => setObs((r.orders || []).filter((o) => o.recall))).catch(() => {}); }, [partner]);
  const fail = (e) => setErr(C.err[e.message] || C.err.generic);
  const load = useCallback(() => fn('bel-clavoris', partner ? { action: 'mine', as_partner: Number(partner) } : { action: 'mine' }).then((r) => { setD(r); setMobile((m) => m || r.mobile || ''); return r; }).catch(fail), [partner]);
  useEffect(() => { load(); if (partner) fn('bel-clavoris', { action: 'account' }).then(setAcc).catch(() => setAcc({ connected: false })); }, [load]);
  useEffect(() => {
    if (!focus || asView()) return undefined;
    let stop = false, n = 0; setWaiting(true);
    const tick = async () => { if (stop) return; try { const r = await fn('bel-clavoris', { action: 'check', id: focus }); if (r.contract.status !== 'signing' || ++n > 24) { setWaiting(false); load(); return; } } catch (e) { setWaiting(false); return; } setTimeout(tick, 5000); };
    tick(); return () => { stop = true; };
  }, [focus]);
  async function file(c, which) { setErr(''); try { const r = await fn('bel-clavoris', { action: 'file', id: c.id, which }); location.href = r.url; } catch (e) { fail(e); } }
  async function sign(c) { setBusy(c.id); setErr(''); try { const r = await fn('bel-clavoris', { action: 'sign', id: c.id, mobile }); location.href = r.url; } catch (e) { fail(e); setBusy(''); } }
  async function cancel(c) { if (!confirm(C.ask)) return; try { await fn('bel-clavoris', { action: 'cancel', id: c.id }); load(); } catch (e) { fail(e); } }
  async function upload(e) {
    e.preventDefault(); setBusy('up'); setErr('');
    try {
      const file_b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(up.file); });
      await fn('bel-clavoris', { action: 'prepare', partner_id: Number(partner), title: up.title, file_name: up.file.name, file_b64 });
      setUp({ title: '', file: null }); e.target.reset(); await load();
    } catch (x) { fail(x); }
    setBusy('');
  }
  const tone = { ready: 'amber', signing: 'blue', signed: 'green' };
  if (!d) return <>{!partner && <AddendaList />}{err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>}</>;
  return (
    <>
      <PageHead title={t.menu.contracts} lead={partner ? fmt(C.leadAdm, { n: pName }) : C.lead} />
      {!partner && <AddendaList />}
      <Note kind="error">{err}</Note>{waiting && <Note>{C.wait}</Note>}
      {partner && acc && <Note kind={acc.connected ? 'info' : 'error'}>{acc.connected ? fmt(C.keys, { b: acc.account.keys_balance, c: acc.account.keys_per_signature }) : C.noConn}</Note>}
      {partner && <form className="card stack" onSubmit={upload}><Field label={C.title}><input required maxLength={200} value={up.title} onChange={(e) => setUp({ ...up, title: e.target.value })} /></Field><Field label={C.file}><input required type="file" accept="application/pdf" onChange={(e) => setUp({ ...up, file: e.target.files[0] })} /></Field><div><Btn busy={busy === 'up'}>{C.upload}</Btn></div></form>}
      {!d.contracts.length && !partner && !obs.length && <Empty>{C.empty}</Empty>}
      {d.contracts.map((c) => (
        <div key={c.id} className="card stack">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><b>{c.title}</b><span className="acts">{c.level && <SigBadge level={c.level} />}<Badge tone={tone[c.status]}>{C[c.status]}</Badge></span></div>
          {c.status === 'signed' && <small className="muted">{fmt(C.signedOn, { d: new Date(c.signed_at).toLocaleDateString(lang === 'en' ? 'en-GB' : lang + '-BE'), n: c.signer_name || '' })}{c.name_check === 'mismatch' ? ' · ' + C.mismatch : ''}</small>}
          <div className="acts" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <Btn kind="ghost" onClick={() => file(c, c.status === 'signed' ? 'signed' : 'original')}>{c.status === 'signed' ? C.download : C.view}</Btn>
            {c.status !== 'signed' && !partner && !asView() && <Btn onClick={() => setOpen(open === c.id ? '' : c.id)}>{c.status === 'signing' ? C.resume : C.sign}</Btn>}
            {c.status !== 'signed' && partner && <button className="link" onClick={() => cancel(c)}>{C.cancel}</button>}
          </div>
          {open === c.id && <div className="stack"><Field label={C.mobile}><input type="tel" autoComplete="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} /></Field><div><Btn busy={busy === c.id} onClick={() => sign(c)}>{C.start}</Btn></div></div>}
        </div>
      ))}
      {partner && pAdd.map((a) => (
        <div key={a.id} className="card stack">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><b>Addendum {a.number} · {a.title}</b><span className="acts"><SigBadge level="aes" /><Badge tone={ADX[a.status][1]}>{ADX[a.status][0]}</Badge></span></div>
          <small className="muted">Referentie {a.ref}{a.signer_name ? ' · ondertekenaar ' + a.signer_name : ''}</small>
          <div className="acts">{a.status !== 'draft' ? <Btn kind="ghost" onClick={() => go('addendum/' + a.id)}>Openen en downloaden</Btn> : <small className="muted">Nog een concept: beheer het onder Terugroeping, Opvolging.</small>}</div>
        </div>
      ))}
      {!partner && obs.map((o) => (
        <div key={o.id} className="card stack">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><b>{{ nl: 'Orderbevestiging', fr: 'Confirmation de commande', en: 'Order confirmation' }[lang] || 'Orderbevestiging'} <span className="mono">{o.number}</span></b><Badge tone="green">{t.oStatus[o.status] || o.status}</Badge></div>
          <small className="muted">{{ nl: 'Hoort bij uw akkoord terugroeping. De opvolging vindt u onder Bestellingen en leveringen.', fr: 'Fait partie de votre accord de rappel. Le suivi se trouve sous Commandes et livraisons.', en: 'Belongs to your recall agreement. Follow-up is under Orders and deliveries.' }[lang]}</small>
          <div className="acts"><Btn kind="ghost" onClick={() => odooPdf('order', o.odoo_id, o.number, t)}>{{ nl: 'Orderbevestiging (PDF) ↓', fr: 'Confirmation de commande (PDF) ↓', en: 'Order confirmation (PDF) ↓' }[lang]}</Btn></div>
        </div>
      ))}
    </>
  );
}
const RCX = {
  nl: { step1: '1. Kies uw optie', step2: '2. Onderteken uw akkoord', pick: 'Kies deze optie', picked: 'Gekozen', prepare: 'Mijn akkoord opmaken', change: 'Een andere optie kiezen', agreement: 'Uw akkoord lezen (PDF)', agreementSigned: 'Ondertekend akkoord (PDF)', mobile: 'Gsm-nummer voor itsme', signItsme: 'Ondertekenen met itsme', resume: 'Ondertekening hervatten', ready: 'Uw persoonlijk akkoord voor {o} staat klaar. Lees het en onderteken het daarna met itsme.', readyTyped: 'Uw persoonlijk akkoord voor {o} staat klaar. Lees het en onderteken het daarna hieronder.', signing: 'Uw ondertekening met itsme is gestart. Rond die af in de itsme-app; deze pagina werkt zich daarna vanzelf bij.', chooseFirst: 'Kies eerst een optie hierboven.', via: { qes: 'met itsme', typed: 'met getypte naam' }, mobileReq: 'Vul uw gsm-nummer in voor itsme.', busy: 'Er loopt al een ondertekening met itsme. Rond die af of probeer het later opnieuw.', unavailable: 'Ondertekenen met itsme is tijdelijk niet beschikbaar. Probeer het later opnieuw.' },
  fr: { step1: '1. Choisissez votre option', step2: '2. Signez votre accord', pick: 'Choisir cette option', picked: 'Choisie', prepare: 'Préparer mon accord', change: 'Choisir une autre option', agreement: 'Lire votre accord (PDF)', agreementSigned: 'Accord signé (PDF)', mobile: 'Numéro de GSM pour itsme', signItsme: 'Signer avec itsme', resume: 'Reprendre la signature', ready: 'Votre accord personnel pour {o} est prêt. Lisez-le, puis signez-le avec itsme.', readyTyped: 'Votre accord personnel pour {o} est prêt. Lisez-le, puis signez-le ci-dessous.', signing: 'Votre signature avec itsme a commencé. Terminez-la dans l’application itsme ; cette page se met ensuite à jour.', chooseFirst: 'Choisissez d’abord une option ci-dessus.', via: { qes: 'avec itsme', typed: 'avec nom tapé' }, mobileReq: 'Indiquez votre numéro de GSM pour itsme.', busy: 'Une signature itsme est en cours. Terminez-la ou réessayez plus tard.', unavailable: 'La signature avec itsme est temporairement indisponible. Réessayez plus tard.' },
  en: { step1: '1. Choose your option', step2: '2. Sign your agreement', pick: 'Choose this option', picked: 'Chosen', prepare: 'Prepare my agreement', change: 'Choose another option', agreement: 'Read your agreement (PDF)', agreementSigned: 'Signed agreement (PDF)', mobile: 'Mobile number for itsme', signItsme: 'Sign with itsme', resume: 'Resume signing', ready: 'Your personal agreement for {o} is ready. Read it, then sign it with itsme.', readyTyped: 'Your personal agreement for {o} is ready. Read it, then sign it below.', signing: 'Your itsme signature has started. Finish it in the itsme app; this page then updates by itself.', chooseFirst: 'Choose an option above first.', via: { qes: 'with itsme', typed: 'with typed name' }, mobileReq: 'Enter your mobile number for itsme.', busy: 'An itsme signature is already in progress. Finish it or try again later.', unavailable: 'Signing with itsme is temporarily unavailable. Try again later.' },
};
const fillTerm = (s, n, lang) => String(s).replace('{kwh}', n.kase?.kwh != null ? Number(n.kase.kwh).toLocaleString(locale(lang), { maximumFractionDigits: 2 }) : '—')
  .replace('{disc}', n.kase?.disconnected_at ? ' (' + new Date(n.kase.disconnected_at + 'T12:00:00Z').toLocaleDateString(locale(lang), { day: 'numeric', month: 'long', year: 'numeric' }) + ')' : '');
function RecallOption({ o, k, n, lang, R, on, pick, locked }) {
  const lv = k === 'lfp' && n.kase && !n.kase.hv;
  return (
    <section className={'card rc-opt' + (on ? ' on' : '')}>
      <header><span className="kind">{o.label}</span><h3>{o.title}</h3><p className="muted">{lv && o.lv_sub ? o.lv_sub : o.sub}</p></header>
      {lv && o.lv && <div className="hvbox"><b>{o.lv_title}</b><p>{o.lv}</p></div>}
      {k === 'sodium' && n.kase?.hv && o.hv && <div className="hvbox"><b>{o.hv_title}</b><p>{o.hv}</p></div>}
      <details className="rc-more"><summary>Wat houdt deze keuze in?</summary><ul className="ticks">{o.points.map((p, i) => <li key={i}>{fillTerm(p, n, lang)}</li>)}</ul></details>
      {k === 'sodium' && o.adv && <details className="rc-more"><summary>{o.adv_title}</summary><div className="rc-advs">{o.adv.map((a, i) => <div key={i} className="adv"><b>{a.title}</b><ul>{a.points.map((p, j) => <li key={j}>{p}</li>)}</ul></div>)}</div></details>}
      {k === 'sodium' && n.terms.sheets?.length > 0 && <details className="rc-more"><summary>{n.terms.sheets_title}</summary><ul className="docs">{n.terms.sheets.map((s) => <li key={s.url}><span className="doc-ic">PDF</span><span className="doc-t">{s.name}</span><a className="link" href={s.url} target="_blank" rel="noopener" download>↓</a></li>)}</ul></details>}
      {!locked && <Btn kind={on ? 'primary' : 'ghost'} type="button" onClick={pick} disabled={!!asView()}>{on ? '✓ ' + R.picked : R.pick}</Btn>}
    </section>
  );
}
// The full personal agreement on screen (same content as the PDF). The customer has to reach its end before accepting the terms.
function RecallContract({ n, T, lang, onEnd }) {
  const end = useRef(null);
  useEffect(() => {
    const el = end.current; if (!el) return undefined;
    if (!('IntersectionObserver' in window)) { onEnd(); return undefined; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { onEnd(); io.disconnect(); } }, { threshold: 1 });
    io.observe(el); return () => io.disconnect();
  }, []);
  const o = n.choice === 'lfp' ? T.opt1 : T.opt2, k = n.kase || {}, lv = n.choice === 'lfp' && !k.hv;
  const d = (x) => (x ? new Date(String(x).slice(0, 10) + 'T12:00:00Z').toLocaleDateString(locale(lang), { day: 'numeric', month: 'long', year: 'numeric' }) : '—');
  return (
    <article className="rc-doc">
      <h3>Akkoord terugroeping {n.code}</h3>
      <p className="muted">Referentie {String(n.contract.id).slice(0, 8).toUpperCase()}</p>
      <h4>Partijen</h4>
      <p><b>belinus energy B.V.</b>, Frankrijklei 5, 2000 Antwerpen, BTW BE 1020 081 989, hierna “Belinus”.</p>
      <p><b>{n.account_name}</b>{k.company ? ', ' + k.company : ''}{k.street ? ', ' + k.street + ', ' + (k.postal_code || '') + ' ' + (k.city || '') : ''}, hierna “de klant”.</p>
      <h4>Uw installatie</h4>
      <ul className="ticks">
        <li>{k.product} {k.model || ''}{k.modules ? ' · ' + k.modules + ' modules' : ''}{k.kwh ? ' · ' + Number(k.kwh).toLocaleString(locale(lang)) + ' kWh' : ''}</li>
        <li>Geïnstalleerd op {d(k.installed_at)}{k.invoice ? ' · factuur ' + k.invoice : ''}</li>
        {k.disconnected_at && <li>Batterij uitgeschakeld op {d(k.disconnected_at)}</li>}
      </ul>
      <h4>Uw keuze: {o.label} – {o.title}</h4>
      <p>{lv && o.lv_sub ? o.lv_sub : o.sub}</p>
      {lv && o.lv && <div className="hvbox"><b>{o.lv_title}</b><p>{o.lv}</p></div>}
      <ul className="ticks">{o.points.map((p, i) => <li key={i}>{fillTerm(p, n, lang)}</li>)}</ul>
      {n.choice === 'sodium' && k.hv && o.hv && <div className="hvbox"><b>{o.hv_title}</b><p>{o.hv}</p></div>}
      <h4>{T.common_title}</h4>
      <ul className="ticks">{T.common.map((p, i) => <li key={i}>{fillTerm(p, n, lang)}</li>)}</ul>
      <h4>{T.gtc_title}</h4>
      <ol className="rc-gtc">{T.gtc.map((a, i) => <li key={i}><b>{a.t}</b><p>{a.p}</p></li>)}</ol>
      <p ref={end} className="rc-end">— Einde van het akkoord —</p>
    </article>
  );
}
const AESX = {
  nl: { how: 'U ondertekent met een geavanceerde elektronische handtekening: wij sturen een eenmalige code naar {mail}, u tekent hieronder en typt uw naam. Het ondertekende akkoord wordt verzegeld door Belinus en u ontvangt het per e-mail.', send: 'Stuur mij de code', resend: 'Nieuwe code sturen', sent: 'Code verstuurd naar {to}. Ze is 10 minuten geldig.', code: 'Code uit de e-mail', draw: 'Teken hier uw handtekening', clear: 'Wissen', consent: 'Ik onderteken dit akkoord elektronisch. Ik weet dat deze handtekening mij bindt zoals een handgeschreven handtekening op dit akkoord.', sign: 'Akkoord ondertekenen', err: { 'consent-required': 'Bevestig eerst dat u elektronisch ondertekent.', 'signature-required': 'Teken eerst uw handtekening in het vak.', 'code-required': 'Vraag eerst een code aan.', 'signing-unavailable': 'Ondertekenen is tijdelijk niet mogelijk. Probeer het later opnieuw.' } },
  fr: { how: 'Vous signez avec une signature électronique avancée : nous envoyons un code unique à {mail}, vous signez ci-dessous et tapez votre nom. L’accord signé est scellé par Belinus et vous le recevez par e-mail.', send: 'M’envoyer le code', resend: 'Envoyer un nouveau code', sent: 'Code envoyé à {to}. Il est valable 10 minutes.', code: 'Code reçu par e-mail', draw: 'Dessinez votre signature ici', clear: 'Effacer', consent: 'Je signe cet accord électroniquement. Je sais que cette signature m’engage comme une signature manuscrite sur cet accord.', sign: 'Signer l’accord', err: { 'consent-required': 'Confirmez d’abord que vous signez électroniquement.', 'signature-required': 'Dessinez d’abord votre signature dans le cadre.', 'code-required': 'Demandez d’abord un code.', 'signing-unavailable': 'La signature est temporairement indisponible. Réessayez plus tard.' } },
  en: { how: 'You sign with an advanced electronic signature: we send a one-time code to {mail}, you sign below and type your name. The signed agreement is sealed by Belinus and e-mailed to you.', send: 'Send me the code', resend: 'Send a new code', sent: 'Code sent to {to}. It is valid for 10 minutes.', code: 'Code from the e-mail', draw: 'Draw your signature here', clear: 'Clear', consent: 'I sign this agreement electronically. I know this signature binds me like a handwritten signature on this agreement.', sign: 'Sign the agreement', err: { 'consent-required': 'First confirm that you sign electronically.', 'signature-required': 'First draw your signature in the box.', 'code-required': 'Ask for a code first.', 'signing-unavailable': 'Signing is temporarily unavailable. Try again later.' } },
};
function SignaturePad({ onChange, label, clearLabel }) {
  const ref = useRef(null), drawing = useRef(false), last = useRef(null), dirty = useRef(false);
  useEffect(() => {
    const c = ref.current, r = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    c.width = w * r; c.height = h * r; const g = c.getContext('2d'); g.scale(r, r); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0A0C0F';
  }, []);
  const pos = (e) => { const b = ref.current.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const down = (e) => { e.preventDefault(); ref.current.setPointerCapture(e.pointerId); drawing.current = true; last.current = pos(e); };
  const move = (e) => { if (!drawing.current) return; const g = ref.current.getContext('2d'), p = pos(e); g.beginPath(); g.moveTo(...last.current); g.lineTo(...p); g.stroke(); last.current = p; dirty.current = true; };
  const up = () => { if (!drawing.current) return; drawing.current = false; if (dirty.current) onChange(ref.current.toDataURL('image/png')); };
  const clear = () => { const c = ref.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(''); };
  return <div className="sigpad"><span className="field-l">{label}</span><canvas ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} /><button type="button" className="link" onClick={clear}>{clearLabel}</button></div>;
}
function AesSign({ n, me, t, lang, onDone }) {
  const A = AESX[lang] || AESX.nl;
  const [f, setF] = useState({ code: '', name: '', png: '', consent: false });
  const [sent, setSent] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const fail = (x) => setErr(A.err[x.message] || errText(t, x) );
  async function send() { setBusy('code'); setErr(''); try { const r = await fn('bel-customers', { action: 'sign_code', id: n.id }); setSent(r.sent_to); } catch (x) { fail(x); } setBusy(''); }
  async function sign(e) {
    e.preventDefault();
    if (!f.png) { setErr(A.err['signature-required']); return; }
    setBusy('sign'); setErr('');
    try { await fn('bel-customers', { action: 'recall_sign', id: n.id, code: f.code, typed_name: f.name, signature_png: f.png, consent: f.consent }); await onDone(); }
    catch (x) { setErr(x.message === 'name-mismatch' ? t.nameMismatch : A.err[x.message] || errText(t, x)); }
    setBusy('');
  }
  const mask = (e) => { const [u, d] = String(e || '').split('@'); return d ? u.slice(0, 2) + '•••@' + d : e; };
  return (
    <form className="rc-col" onSubmit={sign}>
      <p style={{ margin: 0 }} className="muted">{fmt(A.how, { mail: mask(me.email) })}</p>
      <div className="acts"><Btn kind="ghost" type="button" busy={busy === 'code'} disabled={!!asView()} onClick={send}>{sent ? A.resend : A.send}</Btn>{sent && <small className="muted">{fmt(A.sent, { to: sent })}</small>}</div>
      {sent && <>
        <div className="rc-col" style={{ gap: 6 }}><span className="field-l">{A.code}</span><OtpBoxes label={A.code} autoFocus value={f.code} onChange={(code) => setF((x) => ({ ...x, code }))} /></div>
        <SignaturePad label={A.draw} clearLabel={A.clear} onChange={(png) => setF((x) => ({ ...x, png }))} />
        <Field label={fmt(t.typeName, { name: n.account_name })}><input className="sig-in" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" /></Field>
        <label className="check"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /> <span>{A.consent}</span></label>
        <Note kind="error">{err}</Note>
        <div><Btn busy={busy === 'sign'} type="submit" disabled={!!asView() || !f.consent || f.code.length !== 6 || !f.name}>{A.sign}</Btn></div>
      </>}
      {!sent && <Note kind="error">{err}</Note>}
    </form>
  );
}
// The legal level of the electronic signature on a document, in the terms of the eIDAS Regulation (EU) 910/2014.
const SIGLVL = {
  aes: { nl: 'Geavanceerde elektronische handtekening', fr: 'Signature électronique avancée', en: 'Advanced electronic signature', ref: 'eIDAS art. 3(11), art. 26' },
  qes: { nl: 'Gekwalificeerde elektronische handtekening', fr: 'Signature électronique qualifiée', en: 'Qualified electronic signature', ref: 'eIDAS art. 3(12), art. 25(2)' },
};
function SigBadge({ level }) { const { lang } = useT(); const x = SIGLVL[level]; return <span title={x.ref}><Badge tone="grey">{x[lang] || x.nl}</Badge></span>; }
// ---- Addenda to a signed recall agreement (e.g. a personal guarantee): signed by the Belinus-side signer, then accepted by the customer ----
const ADX = { draft: ['Concept', 'grey'], guarantor_pending: ['Wacht op ondertekenaar', 'amber'], customer_pending: ['Wacht op aanvaarding klant', 'blue'], completed: ['Volledig ondertekend', 'green'], cancelled: ['Geannuleerd', 'grey'] };
const ADERR = { 'name-mismatch': 'De getypte naam komt niet overeen. Typ de naam exact zoals gevraagd.', 'amount-mismatch': 'Het bedrag in letters komt niet overeen. Typ het exact zoals gevraagd.', 'code-wrong': 'De code klopt niet.', 'code-required': 'Vraag eerst een (nieuwe) code aan.', 'code-locked': 'Te veel foute pogingen. Vraag een nieuwe code aan.', 'too-soon': 'Wacht even voor u een nieuwe code aanvraagt.', 'signature-required': 'Teken eerst uw handtekening in het vak.', 'consent-required': 'Bevestig eerst dat u elektronisch ondertekent.', 'read-required': 'Lees het addendum eerst tot het einde.', 'not-your-turn': 'Dit addendum wacht niet op uw handtekening.', 'signing-unavailable': 'Ondertekenen is tijdelijk niet mogelijk. Probeer het later opnieuw.', 'mail-failed': 'De code kon niet verstuurd worden. Probeer het opnieuw.' };
const adErr = (t, x) => ADERR[x.message] || errText(t, x);
function AddendaList() {
  const [list, setList] = useState(null);
  useEffect(() => { fn('bel-addenda', { action: 'mine' }).then((r) => setList(r.addenda || [])).catch(() => setList([])); }, []);
  if (!list || !list.length) return null;
  return (
    <section style={{ marginBottom: 20 }}>
      <h2 className="site-h">Addenda</h2>
      {list.map((a) => (
        <div key={a.id} className="card rc-col">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><b>Addendum {a.number} · {a.title}</b><span className="acts"><SigBadge level="aes" /><Badge tone={ADX[a.status][1]}>{ADX[a.status][0]}</Badge></span></div>
          <small className="muted">Referentie {a.ref}{a.signer_name ? ' · ondertekenaar ' + a.signer_name : ''}</small>
          <div className="acts"><Btn kind={a.my_turn ? 'primary' : 'ghost'} onClick={() => go('addendum/' + a.id)}>{a.my_turn ? (a.role === 'guarantor' ? 'Lezen en ondertekenen' : 'Lezen en aanvaarden') : 'Bekijken'}</Btn></div>
        </div>
      ))}
    </section>
  );
}
function Addendum({ me, route }) {
  const { t, lang } = useT();
  const id = route.parts[1];
  const [a, setA] = useState(null), [err, setErr] = useState(''), [end, setEnd] = useState(false), [sent, setSent] = useState(''), [busy, setBusy] = useState('');
  const [f, setF] = useState({ code: '', name: '', png: '', consent: false, words: '' });
  const endRef = useRef(null);
  const load = useCallback(() => fn('bel-addenda', { action: 'open', id }).then((r) => setA(r.addendum)).catch((x) => setErr(adErr(t, x))), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const el = endRef.current; if (!el || !a) return undefined;
    if (!('IntersectionObserver' in window)) { setEnd(true); return undefined; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setEnd(true); io.disconnect(); } }, { threshold: 1 });
    io.observe(el); return () => io.disconnect();
  }, [a && a.id]);
  async function pdf(which) { setErr(''); try { const r = await fn('bel-addenda', { action: 'file', id, which }); window.open(r.url, '_blank', 'noopener'); } catch (x) { setErr(adErr(t, x)); } }
  async function send() { setBusy('code'); setErr(''); try { const r = await fn('bel-addenda', { action: 'code', id }); setSent(r.sent_to); } catch (x) { setErr(adErr(t, x)); } setBusy(''); }
  async function sign(e) {
    e.preventDefault();
    if (!f.png) { setErr(ADERR['signature-required']); return; }
    setBusy('sign'); setErr('');
    try { await fn('bel-addenda', { action: 'sign', id, code: f.code, typed_name: f.name, signature_png: f.png, consent: f.consent, read_to_end: end, amount_words: f.words }); await load(); window.scrollTo(0, 0); } catch (x) { setErr(adErr(t, x)); }
    setBusy('');
  }
  if (!a) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const g = a.role === 'guarantor', dd = (x) => new Date(x).toLocaleString(locale(lang), { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      <p><a className="link" href="#/contracts">← {t.menu.contracts}</a></p>
      <PageHead title={'Addendum ' + a.number + ' · ' + a.title} lead={'Bij het akkoord terugroeping ' + a.code + ' · referentie ' + a.ref} />
      <div className="acts" style={{ marginBottom: 12 }}><Badge tone={ADX[a.status][1]}>{ADX[a.status][0]}</Badge><SigBadge level="aes" />
        {a.has_final ? <Btn kind="ghost" onClick={() => pdf('final')}>Definitief document (PDF) ↓</Btn> : a.has_signed ? <Btn kind="ghost" onClick={() => pdf('signed')}>Ondertekend exemplaar (PDF) ↓</Btn> : <Btn kind="ghost" onClick={() => pdf('original')}>Addendum (PDF) ↓</Btn>}</div>
      {a.g_signed_at && <Note>{a.party_label} {a.signer_name} ondertekende op {dd(a.g_signed_at)}.{a.c_signed_at ? ' ' + a.customer_name + ' aanvaardde op ' + dd(a.c_signed_at) + '.' : ''}</Note>}
      <article className="rc-doc">
        <h3>Addendum {a.number} bij het akkoord terugroeping {a.code}</h3>
        <p className="muted">Referentie {a.ref}</p>
        <h4>Partijen</h4>
        <p><b>belinus energy B.V.</b>, Frankrijklei 5, 2000 Antwerpen, BTW BE 1020 081 989, hierna “Belinus”.</p>
        <p><b>{a.customer_name}</b>, hierna “de klant”.</p>
        <h4>{a.party_label}</h4><p>{a.party}</p>
        {a.basis && <><h4>Voorwerp</h4><p>{a.basis}</p></>}
        <h4>{a.title}</h4>
        <ol className="rc-gtc" style={{ fontSize: 15 }}>{a.clauses.map((c, i) => <li key={i}><p style={{ color: 'inherit' }}>{c}</p></li>)}</ol>
        {a.closing && <div className="hvbox"><p>{a.closing}</p></div>}
        <p ref={endRef} className="rc-end">— Einde van het addendum —</p>
      </article>
      {a.my_turn ? (
        <form className="card sign rc-col" onSubmit={sign}>
          <h2 className="site-h" style={{ margin: 0 }}>{g ? 'Onderteken het addendum' : 'Aanvaard het addendum'}</h2>
          {!end && <Note>Scroll tot het einde van het addendum om verder te gaan.</Note>}
          <p style={{ margin: 0 }} className="muted">{g ? 'U ondertekent als ' + a.party_label.toLowerCase() + '.' : 'Met uw handtekening bevestigt u dat u dit addendum ontvangen hebt en ermee instemt.'} We sturen een eenmalige code naar uw e-mailadres; daarna tekent u en typt u uw naam.</p>
          <div className="acts"><Btn kind="ghost" type="button" busy={busy === 'code'} disabled={!end} onClick={send}>{sent ? 'Nieuwe code sturen' : 'Stuur mij de code'}</Btn>{sent && <small className="muted">Code verstuurd naar {sent}. Ze is 10 minuten geldig.</small>}</div>
          {sent && <>
            <div className="rc-col" style={{ gap: 6 }}><span className="field-l">Code uit de e-mail</span><OtpBoxes label="Code" autoFocus value={f.code} onChange={(code) => setF((x) => ({ ...x, code }))} /></div>
            <SignaturePad label="Teken hier uw handtekening" clearLabel="Wissen" onChange={(png) => setF((x) => ({ ...x, png }))} />
            <Field label={'Typ uw volledige naam: ' + a.type_name}><input className="sig-in" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" /></Field>
            {g && a.amount_words && <Field label={'Typ het gewaarborgde bedrag voluit: ' + a.amount_words} hint="Dit vervangt de handgeschreven vermelding van het bedrag."><input className="sig-in" required value={f.words} onChange={(e) => setF({ ...f, words: e.target.value })} autoComplete="off" /></Field>}
            <label className="check"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /> <span>{g ? 'Ik onderteken dit addendum elektronisch en verbind mij persoonlijk tot wat erin staat. Ik weet dat deze handtekening mij bindt zoals een handgeschreven handtekening.' : 'Ik heb dit addendum gelezen en aanvaard het. Ik onderteken elektronisch; deze handtekening bindt mij zoals een handgeschreven handtekening.'}</span></label>
            <Note kind="error">{err}</Note>
            <div><Btn busy={busy === 'sign'} type="submit" disabled={!end || !f.consent || f.code.length !== 6 || !f.name}>{g ? 'Addendum ondertekenen' : 'Addendum aanvaarden en ondertekenen'}</Btn></div>
          </>}
          {!sent && <Note kind="error">{err}</Note>}
        </form>
      ) : <Note kind={err ? 'error' : 'info'}>{err || (a.status === 'completed' ? 'Dit addendum is volledig ondertekend. Het definitieve document werd per e-mail verstuurd.' : a.status === 'customer_pending' ? 'Dit addendum wacht op de aanvaarding door de klant.' : a.status === 'guarantor_pending' ? 'Dit addendum wacht op de handtekening van ' + a.signer_name + '.' : '')}</Note>}
    </>
  );
}
// Admin part: the addenda of one signed recall, with drafting, preview and release for signature.
const AD_TEMPLATE = { title: 'Persoonlijke waarborg', party_label: 'Waarborggever', signer_name: '', party: 'De heer/mevrouw [naam], geboren op [datum], houder van identiteitskaart nr. [nummer], wonende te [adres] ("de waarborggever").', basis: 'Dit addendum hoort bij het akkoord terugroeping dat de klant ondertekende, en bij orderbevestiging [ordernummer].', clauses: 'De waarborggever verbindt zich persoonlijk tegenover de klant tot wat hierna volgt.\n\nIndien de vervanging van de batterij van de klant niet zou plaatsvinden, betaalt de waarborggever aan de klant de volledige aankoopprijs van de oorspronkelijke Belinus-batterij terug, namelijk € [bedrag] ([bedrag in letters]), btw inbegrepen, zoals gefactureerd met factuur [nummer].\n\nDeze waarborg eindigt van rechtswege zodra de vervangende installatie bij de klant is geïnstalleerd.\n\nAlle overige bepalingen van het akkoord blijven onverminderd van toepassing. Dit addendum wordt beheerst door het Belgisch recht; de rechtbanken van Antwerpen zijn bevoegd.', closing: 'Met zijn handtekening verbindt de waarborggever zich tot de persoonlijke waarborg hierboven. Met zijn of haar aanvaarding bevestigt de klant dit addendum te hebben ontvangen en ermee in te stemmen.', amount_words: '' };
function AddendaAdmin({ me, notice, addenda, reload }) {
  const { t } = useT();
  const [form, setForm] = useState(null), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [ok, setOk] = useState('');
  const isSuper = me.role === 'super';
  async function act(action, a, msg) {
    if (action === 'cancel' && !confirm('Dit addendum annuleren?')) return;
    setBusy(action + a.id); setErr(''); setOk('');
    try { const r = await fn('bel-addenda', { action, id: a.id }); if (action === 'preview') window.open(r.url, '_blank', 'noopener'); else if (action === 'release' && r.mine) { go('addendum/' + a.id); return; } else { setOk(msg); await reload(); } } catch (x) { setErr(adErr(t, x)); }
    setBusy('');
  }
  async function create(e) {
    e.preventDefault(); setBusy('create'); setErr(''); setOk('');
    try { await fn('bel-addenda', { action: 'create', notice_id: notice.id, ...form }); setForm(null); setOk('Concept opgeslagen. Bekijk de PDF en zet het daarna klaar ter ondertekening.'); await reload(); } catch (x) { setErr(x.message === 'fields-required' ? 'Vul titel, ondertekenaar, omschrijving en minstens één clausule in.' : adErr(t, x)); }
    setBusy('');
  }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="rc-col">
      <h4 style={{ margin: 0 }}>Addenda</h4>
      <Note kind="error">{err}</Note>{ok && <Note>{ok}</Note>}
      {!addenda.length && <small className="muted">Nog geen addendum voor deze klant.</small>}
      {addenda.map((a) => (
        <div key={a.id} className="rc-ad">
          <div><b>Addendum {a.number} · {a.title}</b> <Badge tone={ADX[a.status][1]}>{ADX[a.status][0]}</Badge> <SigBadge level="aes" /><br /><small className="muted">{a.ref} · ondertekenaar {a.signer_name}</small></div>
          <div className="acts">
            <Btn kind="ghost" busy={busy === 'preview' + a.id} onClick={() => act('preview', a)}>PDF bekijken</Btn>
            {isSuper && a.status === 'draft' && <Btn busy={busy === 'release' + a.id} onClick={() => act('release', a, 'Klaargezet. De ondertekenaar kreeg een e-mail met de link om te ondertekenen.')}>Definitief maken ter ondertekening</Btn>}
            {a.status !== 'draft' && <Btn kind="ghost" onClick={() => go('addendum/' + a.id)}>Openen</Btn>}
            {isSuper && a.status !== 'completed' && <button className="link" onClick={() => act('cancel', a, 'Addendum geannuleerd.')}>Annuleren</button>}
          </div>
        </div>
      ))}
      {isSuper && !form && <div><Btn kind="ghost" onClick={() => setForm({ ...AD_TEMPLATE })}>Addendum toevoegen</Btn></div>}
      {isSuper && form && (
        <form className="rc-col" onSubmit={create}>
          <div className="rc-form"><Field label="Titel"><input required maxLength={120} value={form.title} onChange={set('title')} /></Field><Field label="Rol van de ondertekenaar"><input required maxLength={40} value={form.party_label} onChange={set('party_label')} /></Field><Field label="Naam van de ondertekenaar" hint="Wordt bij het ondertekenen exact zo getypt."><input required maxLength={120} value={form.signer_name} onChange={set('signer_name')} /></Field></div>
          <Field label="Omschrijving van de ondertekenaar (identiteit)"><textarea rows={2} required maxLength={600} value={form.party} onChange={set('party')} /></Field>
          <Field label="Voorwerp"><textarea rows={2} maxLength={800} value={form.basis} onChange={set('basis')} /></Field>
          <Field label="Clausules" hint="Eén clausule per alinea (lege regel ertussen). Ze worden automatisch genummerd."><textarea rows={10} required value={form.clauses} onChange={set('clauses')} /></Field>
          <Field label="Slotbepaling"><textarea rows={2} maxLength={800} value={form.closing} onChange={set('closing')} /></Field>
          <Field label="Bedrag voluit (optioneel)" hint="Bij een waarborg voor een geldsom typt de ondertekenaar dit bedrag voluit bij het ondertekenen."><input maxLength={200} value={form.amount_words} onChange={set('amount_words')} /></Field>
          <small className="muted">U bent zelf de ondertekenaar: na het klaarzetten krijgt u een e-mail met de link. Daarna krijgt de klant het addendum ter aanvaarding.</small>
          <div className="acts"><Btn busy={busy === 'create'} type="submit">Concept opslaan</Btn><button type="button" className="link" onClick={() => setForm(null)}>{t.back}</button></div>
        </form>
      )}
    </div>
  );
}
function RecallGtc({ T, open }) {
  return <details className="gtc" open={!!open}><summary>{T.gtc_title}</summary><ol>{T.gtc.map((a, i) => <li key={i}><b>{a.t}</b><p>{a.p}</p></li>)}</ol></details>;
}
function RecallNotice({ id, me, refresh }) {
  const { t, lang } = useT();
  const R = RCX[lang] || RCX.nl;
  const [n, setN] = useState(null), [err, setErr] = useState('');
  const [f, setF] = useState({ read: false, gtc: false, choice: '', name: '', dates: '', phone: me.mobile || '' });
  const [busy, setBusy] = useState(''), [edit, setEdit] = useState(false), [waiting, setWaiting] = useState(false), [end, setEnd] = useState(false);
  const load = useCallback(() => (asView() ? fn('bel-view-as', { action: 'recall' }) : fn('bel-customers', { action: 'recall_open', id })).then((r) => { setN(r.notice || { none: true }); refresh(); return r.notice; }).catch((e) => setErr(errText(t, e))), [id]);
  useEffect(() => { load(); }, [load]);
  // Back from itsme (or a signature still running): ask Clavoris for the outcome until it is known.
  useEffect(() => {
    if (!n || asView() || !n.contract || n.contract.status !== 'signing' || n.signed_at) return undefined;
    let stop = false, k = 0; setWaiting(true);
    const tick = async () => { if (stop) return; try { const r = await fn('bel-clavoris', { action: 'check', id: n.contract.id }); if (r.contract.status !== 'signing' || ++k > 36) { setWaiting(false); load(); return; } } catch (e) { setWaiting(false); return; } setTimeout(tick, 5000); };
    tick(); return () => { stop = true; };
  }, [n && n.contract && n.contract.status]);
  const fail = (x) => setErr(x.message === 'name-mismatch' ? t.nameMismatch : x.message === 'mobile-required' ? R.mobileReq : x.message === 'signing-busy' ? R.busy : x.message === 'signing-unavailable' ? R.unavailable : errText(t, x));
  async function choose() {
    if (!f.choice) { setErr(R.chooseFirst); return; }
    setBusy('choose'); setErr('');
    try { await fn('bel-customers', { action: 'recall_choose', id, choice: f.choice }); setEdit(false); setEnd(false); setF((x) => ({ ...x, read: false, gtc: false })); await load(); window.scrollTo(0, 0); } catch (x) { fail(x); }
    setBusy('');
  }
  async function accept() {
    setBusy('accept'); setErr('');
    try { await fn('bel-customers', { action: 'recall_accept', id, read_to_end: end, read_confirmed: f.read, terms_accepted: f.gtc }); await load(); window.scrollTo(0, 0); } catch (x) { fail(x); }
    setBusy('');
  }
  async function itsme() {
    setBusy('sign'); setErr('');
    try { const r = await fn('bel-clavoris', { action: 'sign', id: n.contract.id, mobile: f.phone, back: 'recall', notice: n.id }); location.href = r.url; } catch (x) { fail(x); setBusy(''); }
  }
  async function typed(e) {
    e.preventDefault(); setBusy('sign'); setErr('');
    try { await fn('bel-customers', { action: 'recall_sign', id, typed_name: f.name, phone: f.phone, preferred_dates: f.dates ? f.dates.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean) : [] }); await load(); } catch (x) { fail(x); }
    setBusy('');
  }
  async function pdf(which) { setErr(''); try { const r = await fn('bel-clavoris', { action: 'file', id: n.contract.id, which }); location.href = r.url; } catch (x) { fail(x); } }
  if (!n) return <>{err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>}</>;
  if (n.none) return <><PageHead title={t.menu.recall} lead={t.recallLead} /><RecallBanner /><Empty>{t.recallEmpty}</Empty></>;
  const T = n.terms, signed = !!n.signed_at, hasDeal = !!(n.contract && n.choice) && !edit, optName = (k) => T ? (k === 'lfp' ? T.opt1 : T.opt2).label + ' – ' + (k === 'lfp' ? T.opt1 : T.opt2).title : t.choice[k];
  const step = !hasDeal ? 0 : n.terms_accepted || n.contract.status === 'signing' ? 2 : 1;
  return (
    <>
      <a href="#/recall" className="back">‹ {t.back}</a>
      <PageHead title={n.title} lead={<><span className="mono">{n.code}</span> · <Badge tone={n.risk === 'low' ? 'amber' : 'red'}>{t.risk[n.risk]}</Badge></>} />
      {n.system && <p className="muted">{t.kind[n.system.kind]} · {n.system.product} {n.system.model || ''}{n.kase?.kwh ? ' · ' + n.kase.kwh + ' kWh' : ''}</p>}
      {n.instructions && !signed && <div className="alertbox"><h3>{t.recallInstructions}</h3><p className="pre">{n.instructions}</p></div>}
      {n.summary && <p className="pre">{n.summary}</p>}
      <p><button className="btn ghost sm" onClick={() => recallLetter(asView() ? { case_id: n.case_id } : { notice_id: n.id }, t)}>{t.recallDoc} ↓</button></p>
      <Note kind="error">{err}</Note>
      {signed && (
        <div className="signed rc-col">
          <div><Badge tone="green">{t.rStatus[n.status]}</Badge> {fmt(t.signedOn, { date: when(n.signed_at, lang), name: n.signed_name })}{n.sign_method ? ' ' + R.via[n.sign_method] : ''}</div>
          {n.choice && <b>{optName(n.choice)}</b>}
          {n.order && <div>Orderbevestiging <b>{n.order}</b> · <a href="#/orders">Volg uw levering onder Bestellingen en leveringen</a></div>}
          {n.contract && !asView() && <div><Btn kind="ghost" onClick={() => pdf('signed')}>{R.agreementSigned} ↓</Btn></div>}
        </div>
      )}
      {!signed && !T && n.offer && <div className="card stack"><h3 style={{ margin: 0 }}>{t.recallOffer}</h3><p className="pre" style={{ margin: 0 }}>{n.offer}</p></div>}
      {T && !signed && (
        <ol className="rc-steps">{['Kies', 'Lees', 'Onderteken'].map((x, i) => <li key={x} className={i === step ? 'on' : i < step ? 'done' : ''}><span>{i < step ? '✓' : i + 1}</span>{x}</li>)}</ol>
      )}
      {T && !signed && step === 0 && (
        <>
          <h2 className="site-h">1. Kies hoe wij uw batterij vervangen</h2>
          <p>{T.intro}</p>
          <div className="rc-opts">
            <RecallOption o={T.opt1} k="lfp" n={n} lang={lang} R={R} on={f.choice === 'lfp'} pick={() => setF({ ...f, choice: 'lfp' })} />
            <RecallOption o={T.opt2} k="sodium" n={n} lang={lang} R={R} on={f.choice === 'sodium'} pick={() => setF({ ...f, choice: 'sodium' })} />
          </div>
          <details className="rc-more card" open><summary>{T.common_title}</summary><ul className="ticks">{T.common.map((p, i) => <li key={i}>{fillTerm(p, n, lang)}</li>)}</ul></details>
          <div className="card rc-next">
            <p>{f.choice ? <>Uw keuze: <b>{optName(f.choice)}</b></> : <span className="muted">{R.chooseFirst}</span>}</p>
            <p className="muted">In de volgende stap leest u uw volledige persoonlijke akkoord. U ondertekent pas daarna.</p>
            <div className="acts"><Btn busy={busy === 'choose'} disabled={!!asView() || !f.choice} onClick={choose}>Verder: mijn akkoord lezen</Btn>{edit && <button className="link" onClick={() => setEdit(false)}>{t.back}</button>}</div>
          </div>
        </>
      )}
      {T && !signed && step === 1 && (
        <>
          <h2 className="site-h">2. Lees uw akkoord</h2>
          <p>Dit is uw volledige persoonlijke akkoord voor <b>{optName(n.choice)}</b>. Lees het tot het einde. Daarna aanvaardt u de voorwaarden en gaat u naar de ondertekening.</p>
          <div className="acts"><Btn kind="ghost" onClick={() => pdf('original')} disabled={!!asView()}>{R.agreement} ↓</Btn><button className="link" onClick={() => { setEdit(true); setF({ ...f, choice: n.choice, read: false, gtc: false }); setEnd(false); }} disabled={!!asView()}>{R.change}</button></div>
          <RecallContract n={n} T={T} lang={lang} onEnd={() => setEnd(true)} />
          <div className="card rc-next">
            {!end && <Note>Scroll tot het einde van het akkoord om verder te gaan.</Note>}
            <label className="check"><input type="checkbox" disabled={!end} checked={f.read} onChange={(e) => setF({ ...f, read: e.target.checked })} /> <span>{t.readConfirm}</span></label>
            <label className="check"><input type="checkbox" disabled={!end} checked={f.gtc} onChange={(e) => setF({ ...f, gtc: e.target.checked })} /> <span><b>{T.gtc_ack}</b></span></label>
            <div className="acts"><Btn busy={busy === 'accept'} disabled={!!asView() || !end || !f.read || !f.gtc} onClick={accept}>Bevestigen en naar ondertekening</Btn></div>
          </div>
        </>
      )}
      {T && !signed && step === 2 && (
        <div className="card sign">
          <h2 className="site-h" style={{ margin: 0 }}>3. Onderteken uw akkoord</h2>
          <p style={{ margin: 0 }}>Uw keuze: <b>{optName(n.choice)}</b>. U hebt het akkoord gelezen en de voorwaarden aanvaard.</p>
          <div className="acts"><Btn kind="ghost" onClick={() => pdf('original')} disabled={!!asView()}>{R.agreement} ↓</Btn>{n.contract.status !== 'signing' && <button className="link" onClick={() => { setEdit(true); setF({ ...f, choice: n.choice, read: false, gtc: false }); setEnd(false); }} disabled={!!asView()}>{R.change}</button>}</div>
          {waiting && <Note>{R.signing}</Note>}
          {n.qes ? (
            <div className="row-code"><Field label={R.mobile}><input type="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field><Btn busy={busy === 'sign'} disabled={!!asView()} onClick={itsme}>{n.contract.status === 'signing' ? R.resume : R.signItsme}</Btn></div>
          ) : <AesSign n={n} me={me} t={t} lang={lang} onDone={load} />}
          {T.sign_note && <small className="muted">{T.sign_note}</small>}
        </div>
      )}
      {T && signed && (
        <details className="rc-more card"><summary>Uw keuze en de voorwaarden bekijken</summary>
          <RecallOption o={n.choice === 'lfp' ? T.opt1 : T.opt2} k={n.choice} n={n} lang={lang} R={R} on locked />
          <h4>{T.common_title}</h4><ul className="ticks">{T.common.map((p, i) => <li key={i}>{fillTerm(p, n, lang)}</li>)}</ul>
          {T.gtc && <RecallGtc T={T} />}
        </details>
      )}
    </>
  );
}

// ---------- Orders and deliveries ----------
const ORDER_STEPS = ['confirmed', 'in_production', 'ready', 'delivered', 'installed'];
// Follow-up of a recall replacement: seven steps, each with its own status (Dutch only, as the whole recall).
const RC_TRACK = { confirmed: 'Order bevestigd', stock: 'Product in voorraad', install_date: 'Installatiedatum', delivery: 'Levering van de hardware bij u ter plaatse', install: 'Installatie', inspection: 'Technische keuring', active: 'Systeem actief en verbonden' };
const RC_STATE = { done: ['Uitgevoerd', 'green'], busy: ['Bezig', 'blue'], pending: ['In afwachting', 'amber'] };
const RC_EV = { done: 'uitgevoerd', busy: 'bezig', info: '' };
function RecallTrack({ r, lang }) {
  const dd = (x) => new Date(String(x).slice(0, 10) + 'T12:00:00Z').toLocaleDateString(locale(lang), { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <>
      <ol className="rc-track">{r.steps.map((s) => {
        let note = s.date && s.key !== 'install_date' ? dd(s.date) : '';
        if (s.key === 'install_date') note = s.date ? dd(s.date) + (s.state === 'done' ? ' · bevestigd' : ' · voorstel, nog te bevestigen')
          : (s.window === 'q3-2027' ? 'Vanaf het derde kwartaal van 2027' : 'Binnen 30 werkdagen na ondertekening, uiterlijk ' + dd(s.deadline)) + ' · in afwachting van de definitieve afspraak';
        const [label, tone] = RC_STATE[s.state] || RC_STATE.pending;
        return <li key={s.key} className={s.state}><span className="dot">{s.state === 'done' ? '✓' : ''}</span><div><b>{RC_TRACK[s.key]}</b>{note && <small>{note}</small>}</div><Badge tone={tone}>{label}</Badge></li>;
      })}</ol>
      {(r.events || []).length > 0 && <>
        <h4>Gebeurtenissen</h4>
        <ul className="rc-events">{r.events.map((e) => <li key={e.id}><time>{dd(e.date)}</time><div><b>{RC_TRACK[e.step] || 'Bericht van Belinus'}{e.step === 'install_date' ? (e.state === 'done' ? ' · bevestigd' : ' · voorstel') : RC_EV[e.state] && e.step !== 'confirmed' ? ' · ' + RC_EV[e.state] : ''}</b>{e.note && <p>{e.note}</p>}</div></li>)}</ul>
      </>}
    </>
  );
}
// Belinus staff: record what happened in the replacement of each signed recall. Every event is mailed to the customer
// (unless marked internal) and to the service desk, and moves the timeline the customer sees.
function RecallFollowUp({ me }) {
  const { t, lang } = useT();
  const [ads, setAds] = useState([]);
  const loadAds = () => fn('bel-addenda', { action: 'admin_list' }).then((r) => setAds(r.addenda || [])).catch(() => {});
  useEffect(() => { loadAds(); }, []);
  const [list, setList] = useState(null), [open, setOpen] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [ok, setOk] = useState('');
  const blank = { step: 'stock', state: 'done', on_date: new Date().toISOString().slice(0, 10), note: '', internal: false };
  const [f, setF] = useState(blank);
  const load = () => fn('bel-customers', { action: 'recall_track_list' }).then((r) => setList(r.notices || [])).catch((e) => setErr(errText(t, e)));
  useEffect(() => { load(); }, []);
  const dd = (x) => new Date(String(x).slice(0, 10) + 'T12:00:00Z').toLocaleDateString(locale(lang), { day: 'numeric', month: 'short', year: 'numeric' });
  async function add(e, n) {
    e.preventDefault(); setBusy(true); setErr(''); setOk('');
    try { await fn('bel-customers', { action: 'recall_event_add', notice_id: n.id, ...f }); setOk(f.internal ? 'Interne gebeurtenis opgeslagen.' : 'Gebeurtenis opgeslagen en naar de klant gemaild.'); setF(blank); await load(); } catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  if (!list) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  return (
    <section className="rc-follow">
      <h2 className="site-h">Opvolging van de vervangingen</h2>
      <p className="muted">Registreer per klant wat er gebeurt. Elke gebeurtenis verschijnt bij de klant onder Bestellingen en leveringen en wordt gemaild naar de klant en naar de servicedesk. Een interne gebeurtenis ziet de klant niet.</p>
      <Note kind="error">{err}</Note>{ok && <Note>{ok}</Note>}
      {!list.length ? <Empty>Nog geen ondertekende akkoorden.</Empty> : list.map((n) => (
        <details key={n.id} className="rc-more card" open={open === n.id} onToggle={(e) => { if (e.target.open) { setOpen(n.id); setF(blank); setOk(''); } else if (open === n.id) setOpen(''); }}>
          <summary>{n.name} · {t.choice[n.choice] || n.choice}{n.order ? ' · ' + n.order : ''} <small className="muted">· {n.events.length} gebeurtenissen</small></summary>
          {open === n.id && <>
            <form className="rc-col" onSubmit={(e) => add(e, n)}>
              <div className="rc-form">
                <Field label="Stap"><select value={f.step} onChange={(e) => setF({ ...f, step: e.target.value })}>{['stock', 'install_date', 'delivery', 'install', 'inspection', 'active', 'note'].map((k) => <option key={k} value={k}>{RC_TRACK[k] || 'Bericht (geen stap)'}</option>)}</select></Field>
                {f.step !== 'note' && <Field label="Status"><select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>{f.step === 'install_date' ? <><option value="done">Bevestigd</option><option value="busy">Voorstel, nog te bevestigen</option></> : <><option value="done">Uitgevoerd</option><option value="busy">Bezig</option></>}</select></Field>}
                <Field label={f.step === 'install_date' ? 'Installatiedatum' : 'Datum'}><input type="date" required value={f.on_date} onChange={(e) => setF({ ...f, on_date: e.target.value })} /></Field>
              </div>
              <Field label="Toelichting voor de klant"><textarea rows={3} maxLength={1000} required={f.step === 'note'} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
              <label className="check"><input type="checkbox" checked={f.internal} onChange={(e) => setF({ ...f, internal: e.target.checked })} /> <span>Intern: niet tonen aan de klant en niet mailen naar de klant</span></label>
              <div className="acts"><Btn busy={busy} type="submit">{f.internal ? 'Intern opslaan' : 'Opslaan en klant mailen'}</Btn></div>
            </form>
            <AddendaAdmin me={me} notice={n} addenda={ads.filter((x) => x.notice_id === n.id)} reload={loadAds} />
            {n.events.length > 0 && <ul className="rc-events">{n.events.map((e) => <li key={e.id}><time>{dd(e.on_date || e.created_at)}</time><div><b>{RC_TRACK[e.step] || 'Bericht'}{e.step === 'install_date' ? (e.state === 'done' ? ' · bevestigd' : ' · voorstel') : RC_EV[e.state] ? ' · ' + RC_EV[e.state] : ''}{e.internal ? ' · intern' : ''}</b>{e.note && <p>{e.note}</p>}<small className="muted">{e.created_by_name || ''}</small></div></li>)}</ul>}
          </>}
        </details>
      ))}
    </section>
  );
}
async function recallLetter(body, t) {
  try {
    const { data: x } = await sb.auth.getSession();
    const res = await fetch(`${CFG.url}/functions/v1/bel-recall-letter`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: CFG.key, authorization: 'Bearer ' + x?.session?.access_token }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error('pdf-unavailable');
    const url = URL.createObjectURL(await res.blob());
    const l = document.createElement('a'); l.href = url; l.download = 'Terugroepingsbericht-Belinus.pdf'; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) { alert(errText(t, e)); }
}
async function odooPdf(kind, id, name, t) {
  try {
    const { data: x } = await sb.auth.getSession();
    const res = await fetch(`${CFG.url}/functions/v1/bel-pdf`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: CFG.key, authorization: 'Bearer ' + x?.session?.access_token }, body: JSON.stringify({ kind, id, as_partner: asView()?.partner_id }) });
    if (!res.ok) throw new Error('pdf-unavailable');
    const url = URL.createObjectURL(await res.blob());
    const l = document.createElement('a'); l.href = url; l.download = String(name).replace(/[^\w.-]+/g, '_') + '.pdf'; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) { alert(errText(t, e)); }
}
function DocRow({ d }) {
  const { t, lang } = useT();
  return <li className="doc-row"><span className="grow">{d.kind === 'credit' ? t.creditNote : t.invoice} <span className="mono">{d.number}</span> · {day(d.issued_at, lang)}</span><b>{eur(d.total_incl, lang)}</b><Badge tone={TONE[d.status] || 'amber'}>{t.iStatus[d.status]}</Badge><button className="link" onClick={() => odooPdf('invoice', d.odoo_id, d.number, t)}>PDF</button></li>;
}
const CANCEL_STEPS = ['cancelled', 'credit', 'repay_pending', 'repaid'];
function Orders() {
  const { t, lang } = useT();
  const [orders, setOrders] = useState(null), [err, setErr] = useState('');
  useEffect(() => { fn('bel-odoo', { action: 'orders' }).then((r) => setOrders(r.orders)).catch((e) => { setErr(errText(t, e)); setOrders([]); }); }, []);
  if (!orders) return <p className="muted">{t.loading}</p>;
  return (
    <>
      <PageHead title={t.menu.orders} lead={t.ordersLead} />
      <Note kind="error">{err}</Note>
      {!orders.length ? (err ? null : <Empty>{t.ordersEmpty}</Empty>) : orders.map((o) => {
        const idx = ORDER_STEPS.indexOf(o.status === 'partly_delivered' ? 'ready' : o.status);
        const cancelled = o.status === 'cancelled';
        const cIdx = !o.repayment ? 0 : o.repayment === 'repaid' ? 3 : 2;
        const pending = (o.docs || []).filter((d) => d.kind === 'credit' && ['repay_pending', 'repay_partial'].includes(d.status)).reduce((x, d) => x + Number(d.residual), 0);
        return (
          <article key={o.id} className="card order">
            <div className="card-top"><h3>{o.status === 'quote' ? t.oStatus.quote : t.order} <span className="mono">{o.number}</span></h3><Badge tone={TONE[o.status] || 'blue'}>{t.oStatus[o.status]}</Badge></div>
            {cancelled ? <ol className="steps" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>{CANCEL_STEPS.map((k, i) => <li key={k} className={i <= cIdx ? 'done' : ''}><span />{k === 'cancelled' ? t.oStatus.cancelled : k === 'credit' ? t.creditIssued : t.iStatus[k]}</li>)}</ol>
              : o.recall ? <RecallTrack r={o.recall} lang={lang} />
              : o.status !== 'quote' && <ol className="steps">{ORDER_STEPS.map((k, i) => <li key={k} className={i <= idx ? 'done' : ''}><span />{t.oStatus[k]}</li>)}</ol>}
            {pending > 0 && <Note>{fmt(t.repayNote, { amount: eur(pending, lang) })}</Note>}
            <dl className="kv">
              <dt>{t.ordered}</dt><dd>{day(o.ordered_at, lang)}</dd>
              {!cancelled && <><dt>{t.expected}</dt><dd>{o.recall ? (o.recall.window === 'q3-2027' ? 'Vanaf het derde kwartaal van 2027' : 'Binnen 30 werkdagen na ondertekening, uiterlijk ' + day(o.recall.deadline, lang)) : day(o.expected_delivery, lang)}</dd></>}
              {o.total_incl != null && <><dt>{t.total}</dt><dd>{eur(o.total_incl, lang)}</dd></>}
            </dl>
            {(o.bel_order_lines || []).length ? <ul className="lines">{o.bel_order_lines.map((l) => <li key={l.id}><span>{l.quantity} ×</span> {String(l.product).replace(/^\[[^\]]*\]\s*/, '')}{l.description ? <small> — {l.description}</small> : null}</li>)}</ul> : null}
            {(o.bel_deliveries || []).length ? <><h4>{t.deliveries}</h4><ul className="lines">{o.bel_deliveries.map((d) => <li key={d.id}><Badge tone={TONE[d.status] || 'blue'}>{t.dStatus[d.status]}</Badge> {d.carrier || ''} {d.delivered_at ? day(d.delivered_at, lang) : d.planned_at ? day(d.planned_at, lang) : ''} {d.tracking_url ? <a href={d.tracking_url} target="_blank" rel="noopener">{t.track} ↗</a> : d.tracking_number || ''}</li>)}</ul></> : null}
            {(o.docs || []).length ? <><h4>{t.documents}</h4><ul className="doc-rows">{o.docs.map((d) => <DocRow key={d.id} d={d} />)}</ul></> : null}
            <button className="btn ghost sm" onClick={() => odooPdf('order', o.odoo_id, o.number, t)}>{o.status === 'quote' ? t.oStatus.quote : t.order} PDF</button>
          </article>
        );
      })}
    </>
  );
}

// ---------- Invoices and payments ----------
function Invoices() {
  const { t, lang } = useT();
  const [d, setD] = useState(null), [err, setErr] = useState('');
  useEffect(() => { fn('bel-odoo', { action: 'invoices' }).then((r) => setD({ inv: r.invoices, pay: r.payments })).catch((e) => { setErr(errText(t, e)); setD({ inv: [], pay: [] }); }); }, []);
  if (!d) return <p className="muted">{t.loading}</p>;
  const openSum = d.inv.filter((i) => i.kind === 'invoice' && ['open', 'partly_paid', 'overdue'].includes(i.status)).reduce((x, i) => x + Number(i.residual), 0);
  const credits = d.inv.filter((i) => i.kind === 'credit' && i.status !== 'cancelled'), invoicesOnly = d.inv.filter((i) => i.kind !== 'credit');
  const repaySum = credits.reduce((x, i) => x + Number(i.residual), 0);
  return (
    <>
      <PageHead title={t.menu.invoices} lead={t.invoicesLead} action={openSum > 0 || repaySum > 0 ? <div className="acts">{openSum > 0 ? <div className="kpi"><small>{t.toPay}</small><b>{eur(openSum, lang)}</b></div> : null}{repaySum > 0 ? <div className="kpi"><small>{t.toRepay}</small><b>{eur(repaySum, lang)}</b></div> : null}</div> : null} />
      <Note kind="error">{err}</Note>
      {!d.inv.length ? (err ? null : <Empty>{t.invoicesEmpty}</Empty>) : (
        <div className="table-wrap"><table className="tbl">
          <thead><tr><th>{t.invoice}</th><th>{t.issued}</th><th>{t.due}</th><th className="num">{t.amount}</th><th className="num">{t.paid}</th><th></th><th></th></tr></thead>
          <tbody>{invoicesOnly.map((i) => (
            <tr key={i.id}>
              <td className="mono">{i.number}{i.kind === 'credit' ? <small className="ref">{t.creditNote}</small> : i.status !== 'paid' && i.structured_ref ? <small className="ref">{t.payRef}: {i.structured_ref}</small> : null}</td>
              <td data-l={t.issued}>{day(i.issued_at, lang)}</td><td data-l={t.due}>{day(i.due_at, lang)}</td>
              <td className="num" data-l={t.amount}>{eur(i.total_incl, lang)}</td><td className="num" data-l={t.paid}>{eur(i.amount_paid, lang)}</td>
              <td><Badge tone={TONE[i.status] || 'amber'}>{t.iStatus[i.status]}</Badge></td>
              <td><button className="link" onClick={() => odooPdf('invoice', i.odoo_id, i.number, t)}>PDF</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {credits.length ? <section className="block"><h2>{t.creditNotes}</h2><div className="table-wrap"><table className="tbl"><thead><tr><th>{t.creditNote}</th><th>{t.issued}</th><th className="num">{t.amount}</th><th className="num">{t.repaid}</th><th className="num">{t.toRepay}</th><th></th><th></th></tr></thead><tbody>{credits.map((i) => <tr key={i.id}><td className="mono">{i.number}</td><td data-l={t.issued}>{day(i.issued_at, lang)}</td><td className="num" data-l={t.amount}>{eur(Math.abs(i.total_incl), lang)}</td><td className="num" data-l={t.repaid}>{eur(Math.abs(i.amount_paid), lang)}</td><td className="num" data-l={t.toRepay}><b>{eur(i.residual, lang)}</b></td><td><Badge tone={TONE[i.status] || 'amber'}>{t.iStatus[i.status]}</Badge></td><td><button className="link" onClick={() => odooPdf('invoice', i.odoo_id, i.number, t)}>PDF</button></td></tr>)}</tbody></table></div></section> : null}
      {d.pay.length ? <section className="block"><h2>{t.payments}</h2><div className="table-wrap"><table className="tbl"><tbody>{d.pay.map((p) => <tr key={p.id}><td>{day(p.paid_at, lang)}</td><td>{p.reference || ''}</td><td className="num">{eur(p.amount, lang)}</td></tr>)}</tbody></table></div></section> : null}
    </>
  );
}

// ---------- My services ----------
function Services() {
  const { t, lang } = useT();
  const [list, setList] = useState(null), [err, setErr] = useState('');
  useEffect(() => { fn('bel-services', { action: 'list' }).then((r) => setList(r.services)).catch((e) => { setErr(errText(t, e)); setList([]); }); }, []);
  if (!list) return <p className="muted">{t.loading}</p>;
  return (
    <>
      <PageHead title={t.menu.services} lead={t.svcLead} />
      <Note kind="error">{err}</Note>
      {list.map((x) => (
        <article key={x.service} className="card stack">
          <div className="card-top"><h3>Themis</h3><span className="acts"><Badge tone="green">{t.svcActive}</Badge>{x.promo && <Badge tone="blue">{t.svcPromo}</Badge>}</span></div>
          <p style={{ margin: 0 }}>{t.svcThemis}</p>
          <dl className="kv">
            <dt>{t.svcFee}</dt><dd>{x.promo ? t.svcFree : x.pending ? '—' : fmt(t.svcPrice, { excl: eur(x.price_excl, lang), incl: eur(Number(x.price_excl) * (1 + Number(x.vat_rate) / 100), lang) })}</dd>
            {x.started_at && <><dt>{t.svcStart}</dt><dd>{day(x.started_at, lang)}</dd></>}
            {!x.promo && !x.pending && <><dt>{t.svcTerm}</dt><dd>{fmt(t.svcTermText, { date: day(x.min_until, lang) })}</dd></>}
          </dl>
        </article>
      ))}
    </>
  );
}

// ---------- Messages ----------
function Thread({ msgs, mine }) {
  const { t, lang } = useT();
  return <div className="thread">{msgs.map((m) => { const isOut = m.direction === 'out'; return <div key={m.id} className={'msg' + (isOut === mine ? ' staff' : ' customer')}><div className="msg-h"><b>{isOut ? (mine ? (m.author_email || 'Belinus').split('@')[0] : 'Belinus') : (mine ? t.adm.customer : t.you)}</b><span>{when(m.created_at, lang)}{mine && isOut ? ' · ' + (m.mail_status === 'sent' ? t.adm.mailed : t.adm.mailFailed) : ''}</span></div><p className="pre">{m.body}</p></div>; })}</div>;
}
function Messages({ refresh }) {
  const { t } = useT();
  const [list, setList] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const load = useCallback(() => fn('bel-hub', { action: 'messages' }).then((r) => setList(r.messages)), []);
  useEffect(() => { load().then(() => fn('bel-hub', { action: 'messages_read' })).then(refresh).catch((e) => { setErr(errText(t, e)); setList((l) => l || []); }); }, [load]);
  async function send(e) { e.preventDefault(); setBusy(true); setErr(''); try { await fn('bel-hub', { action: 'message_reply', body: msg }); setMsg(''); await load(); } catch (x) { setErr(errText(t, x)); } setBusy(false); }
  if (!list) return <p className="muted">{t.loading}</p>;
  return (
    <>
      <PageHead title={t.menu.messages} lead={t.msgLead} />
      {!list.length ? <Empty>{t.msgEmpty}</Empty> : <Thread msgs={list} mine={false} />}
      <form className="card stack" onSubmit={send}><Field label={t.reply}><textarea required rows="4" value={msg} onChange={(e) => setMsg(e.target.value)} /></Field><Note kind="error">{err}</Note><Btn busy={busy} type="submit">{t.send}</Btn></form>
    </>
  );
}

// ---------- Recall notice for everyone ----------
function RecallBanner() {
  const { t, lang } = useT();
  const [list, setList] = useState([]);
  useEffect(() => { fn('bel-hub', { action: 'recall_info' }).then((r) => setList(r.recalls)).catch(() => {}); }, []);
  return list.map((r) => <div key={r.code} className="alertbox"><h3>{r.title[lang] || r.title.nl}</h3><p>{r.summary[lang] || r.summary.nl}</p><p style={{ margin: 0 }}>{r.instructions[lang] || r.instructions.nl} <a href="#/recall">{t.menu.recall} →</a></p></div>);
}

// ---------- Super admin ----------
function SuperOnly({ me, children }) { const { t } = useT(); return me.role === 'super' ? children : <Note kind="error">{t.errors.forbidden}</Note>; }
function Dashboard({ me }) {
  const { t, lang } = useT();
  const A = t.adm;
  const [d, setD] = useState(null), [o, setO] = useState(null), [err, setErr] = useState('');
  useEffect(() => { if (me.role !== 'super') return; fn('bel-hub', { action: 'dashboard' }).then(setD).catch((e) => setErr(errText(t, e))); fn('bel-odoo', { action: 'summary' }).then(setO).catch(() => setO(false)); }, []);
  if (me.role !== 'super') return <Note kind="error">{t.errors.forbidden}</Note>;
  if (!d) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const Tile = ({ v, l, to, bad }) => <a className="tile dash-tile" href={to}><b style={bad ? { color: 'var(--bad)' } : null}>{v}</b><span>{l}</span></a>;
  return (
    <>
      <PageHead title={t.menu.dashboard} lead={A.dashLead} />
      <h2>{A.secCustomers}</h2>
      <div className="tiles"><Tile v={d.customers.total} l={A.registered} to="#/customers" /><Tile v={d.customers.new7} l={A.new7} to="#/customers" /><Tile v={d.customers.active30} l={A.active30} to="#/customers" /><Tile v={d.customers.unread} l={A.unread} to="#/customers?f=unread" bad={d.customers.unread > 0} /></div>
      <h2>{A.secSupport}</h2>
      <div className="tiles"><Tile v={d.tickets.open} l={A.openTickets} to="#/desk" /><Tile v={d.tickets.safety} l={A.safety} to="#/desk?q=safety" bad={d.tickets.safety > 0} /><Tile v={d.tickets.overdue} l={A.overdue} to="#/desk" bad={d.tickets.overdue > 0} /><Tile v={d.tickets.unassigned} l={A.unassigned} to="#/desk?q=unassigned" /></div>
      <h2>{t.menu.recall}</h2>
      <div className="tiles"><Tile v={d.recall.total} l={A.recallTotal} to="#/customers?f=recall" /><Tile v={d.recall.waiting} l={A.recallWaiting} to="#/customers?f=recall" bad={d.recall.waiting > 0} /><Tile v={d.recall.opened} l={A.recallOpened} to="#/customers?f=recall" /><Tile v={d.recall.signed + d.recall.done} l={A.recallSigned} to="#/customers?f=recall" /></div>
      {o ? <><h2>Odoo · Belinus Energy BV</h2><div className="tiles"><Tile v={eur(o.open_amount, lang)} l={fmt(A.openInv, { n: o.open_invoices })} to="#/dashboard" /><Tile v={eur(o.repay_amount, lang)} l={fmt(A.repay, { n: o.repay_count })} to="#/dashboard" bad={o.repay_count > 0} /><Tile v={o.orders_to_deliver} l={A.toDeliver} to="#/dashboard" /></div>{o.repayments?.length ? <section className="block"><h2>{t.creditNotes}</h2><div className="table-wrap"><table className="tbl"><thead><tr><th>{t.creditNote}</th><th>{A.name}</th><th>{t.issued}</th><th className="num">{t.amount}</th><th className="num">{t.toRepay}</th></tr></thead><tbody>{o.repayments.map((r) => <tr key={r.number}><td className="mono">{r.number}</td><td>{r.customer}</td><td>{day(r.date, lang)}</td><td className="num">{eur(r.total, lang)}</td><td className="num"><b>{eur(r.outstanding, lang)}</b></td></tr>)}</tbody></table></div></section> : null}</> : o === false ? <Note>{t.errors['odoo-unavailable']}</Note> : null}
      <h2>{A.latest}</h2>
      {!d.latest.length ? <Empty>{A.noCustomers}</Empty> : <div className="list">{d.latest.map((p) => <a key={p.id} className="row-link" href={'#/customers/' + p.id}><span className="grow">{p.name}<small>{p.email} · {day(p.created_at, lang)}</small></span>{p.recall && <Badge tone="red">{t.rStatus[p.recall]}</Badge>}<span className="chev">›</span></a>)}</div>}
    </>
  );
}
const CUST_F = ['imported', 'all', 'recall', 'unread', 'tingeli'];
// ---------- Tingeli: admin (Klanten > Tingeli) ----------
const TG_ST = { invited: ['Uitgenodigd', 'amber'], connected: ['Verbonden', 'green'], declined: ['Geweigerd', 'red'], expired: ['Uitnodiging verlopen', 'grey'], disconnected: ['Verbroken', 'grey'] };
function TingeliAdmin() {
  const { t, lang } = useT();
  const A = t.adm;
  const [st, setSt] = useState(null), [wl, setWl] = useState([]), [team, setTeam] = useState({ team: [], staff: [] }), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [ok, setOk] = useState('');
  const load = useCallback(async () => {
    try { const [a, b, c] = await Promise.all([fn('bel-tingeli', { action: 'status' }), fn('bel-tingeli', { action: 'waitlist_list' }), fn('bel-tingeli', { action: 'staff_map' })]); setSt(a); setWl(b.waitlist || []); setTeam(c); }
    catch (x) { setErr(errText(t, x)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  async function setLive(on) {
    if (on && !confirm(`Aanmelden met Tingeli inschakelen? De knop op de aanmeldpagina start dan de QR-aanmelding${wl.length ? `, en ${wl.length} ${wl.length === 1 ? 'persoon' : 'personen'} op de wachtlijst krijgen één e-mail` : ''}.`)) return;
    setBusy('live'); setErr(''); setOk('');
    try { const r = await fn('bel-tingeli', { action: 'set_live', on }); setOk(on ? `Ingeschakeld. ${r.mailed} e-mail${r.mailed === 1 ? '' : 's'} naar de wachtlijst verstuurd.` : 'Uitgeschakeld: de knop toont opnieuw "Binnenkort beschikbaar".'); await load(); }
    catch (x) { setErr(x.message === 'tingeli-not-configured' ? 'Zet eerst TINGELI_OIDC_CLIENT_ID en TINGELI_OIDC_CLIENT_SECRET in Supabase.' : errText(t, x)); }
    setBusy('');
  }
  async function map(staffId, profileId) { setErr(''); try { await fn('bel-tingeli', { action: 'staff_map_set', staff_id: staffId, profile_id: profileId || null }); await load(); } catch (x) { setErr(errText(t, x)); } }
  const yes = (b) => <Badge tone={b ? 'green' : 'amber'}>{b ? 'Ingesteld' : 'Ontbreekt'}</Badge>;
  return (
    <>
      <PageHead title={t.menu.customers} lead="Belinus Energy als bedrijf op Tingeli: aanmelden met de Tingeli-app, berichten bij supportvragen en uitnodigingen." />
      <div className="seg desk-seg" role="tablist">{CUST_F.map((k) => <a key={k} role="tab" aria-selected={k === 'tingeli'} className={'seg-b' + (k === 'tingeli' ? ' on' : '')} href={'#/customers?f=' + k}>{A.filter[k] || 'Tingeli'}</a>)}</div>
      <Note kind="error">{err}</Note><Note kind="ok">{ok}</Note>
      {!st ? <p className="muted">{t.loading}</p> : <>
        <section className="card stack">
          <div className="card-top"><h3>Aanmelden met Tingeli</h3><Badge tone={st.live ? 'green' : 'grey'}>{st.live ? 'Ingeschakeld' : 'Uit: "Binnenkort beschikbaar"'}</Badge></div>
          <p className="muted small">Schakel dit pas in wanneer de nieuwe versie van de Tingeli-app uit is. Klanten die zich met Tingeli aanmelden, krijgen geen e-mailcode meer.</p>
          <div>{st.live ? <Btn kind="ghost" busy={busy === 'live'} onClick={() => setLive(false)}>Uitschakelen</Btn> : <Btn busy={busy === 'live'} disabled={!st.configured.signin} onClick={() => setLive(true)}>Inschakelen</Btn>}</div>
        </section>
        <section className="card stack">
          <h3>Koppeling</h3>
          <dl className="kv">
            <dt>API-sleutel (TINGELI_API_KEY)</dt><dd>{yes(st.configured.api)}</dd>
            <dt>Webhookgeheim (TINGELI_WEBHOOK_SECRET)</dt><dd>{yes(st.configured.webhook)}</dd>
            <dt>Aanmelding (TINGELI_OIDC_CLIENT_ID en _SECRET)</dt><dd>{yes(st.configured.signin)}</dd>
            <dt>Sandbox voor tests (TINGELI_SANDBOX_KEY en _WEBHOOK_SECRET)</dt><dd>{yes(st.configured.sandbox && st.configured.sandbox_webhook)}</dd>
            <dt>Webhookadres voor Tingeli</dt><dd className="mono" style={{ wordBreak: 'break-all' }}>{st.webhook_url}</dd>
            <dt>Verbonden klanten</dt><dd>{st.counts.connected}</dd>
            <dt>Openstaande uitnodigingen</dt><dd>{st.counts.invited}</dd>
            <dt>Wachtende keuzes (afgesloten vraag)</dt><dd>{st.counts.pending}</dd>
          </dl>
          <p className="muted small">De sleutels staan alleen in Supabase (Edge Functions, Secrets). Klanten uitnodigen doet u in de lijst "Alle klanten".</p>
        </section>
        <section className="card stack">
          <h3>Wachtlijst ({wl.length})</h3>
          {!wl.length ? <p className="muted">Niemand vroeg nog om verwittigd te worden.</p> : <ul className="lines">{wl.map((w) => <li key={w.email}>{w.email} <small className="muted">· {w.lang} · {day(w.created_at, lang)}</small></li>)}</ul>}
        </section>
        <section className="card stack">
          <h3>Tingeli-team</h3>
          <p className="muted small">Wie als Belinus Energy in de Tingeli-app antwoordt, verschijnt hier na het eerste antwoord. Koppel elk teamlid één keer aan een portaalgebruiker; zo staat het antwoord op de juiste naam.</p>
          {!team.team.length ? <p className="muted">Nog geen antwoorden vanuit de Tingeli-app.</p> : team.team.map((m) => (
            <div key={m.staff_id} className="desk-assign"><span><b>{m.staff_name || m.staff_id}</b></span>
              <select value={m.profile_id || ''} onChange={(e) => map(m.staff_id, e.target.value)}><option value="">Niet gekoppeld</option>{team.staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            </div>
          ))}
        </section>
      </>}
    </>
  );
}

function Customers({ route, me }) {
  if (me.role !== 'super') return <SuperOnly me={me} />;
  if (!route.parts[1] && route.q.get('f') === 'tingeli') return <TingeliAdmin />;
  if (!route.parts[1] && ['imported', 'recall', null].includes(route.q.get('f'))) return <ImportedCustomers tab={route.q.get('f') || 'imported'} />;
  return route.parts[1] ? <CustomerDetail key={route.parts[1]} id={route.parts[1]} /> : <CustomerList route={route} />;
}
function CustomerList({ route }) {
  const { t, lang } = useT();
  const A = t.adm;
  const f = CUST_F.includes(route.q.get('f')) ? route.q.get('f') : 'all';
  const [list, setList] = useState(null), [find, setFind] = useState(''), [open, setOpen] = useState(false), [aud, setAud] = useState('all'), [body, setBody] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [err, setErr] = useState('');
  useEffect(() => { fn('bel-hub', { action: 'customers' }).then((r) => setList(r.customers)).catch((e) => { setErr(errText(t, e)); setList([]); }); }, []);
  // Tingeli: who is invited or connected, and inviting a selection by e-mail
  const [tg, setTg] = useState({}), [tgOn, setTgOn] = useState(false), [sel, setSel] = useState([]);
  const loadTg = useCallback((refresh) => fn('bel-tingeli', { action: 'contacts', refresh: !!refresh }).then((r) => setTg(Object.fromEntries((r.contacts || []).map((c) => [c.profile_id, c.status])))).catch(() => {}), []);
  useEffect(() => { loadTg(true); fn('bel-tingeli', { action: 'status' }).then((r) => setTgOn(!!r.configured.api)).catch(() => {}); }, []);
  async function inviteTg() {
    if (!confirm(`${sel.length} ${sel.length === 1 ? 'klant' : 'klanten'} uitnodigen voor Tingeli? Tingeli stuurt elk van hen een e-mail namens Belinus Energy.`)) return;
    setBusy(true); setErr(''); setNote('');
    try { const r = await fn('bel-tingeli', { action: 'invite', user_ids: sel }); const v = Object.values(r.result || {}); setNote(`${v.filter((x) => x === 'invited').length} uitgenodigd${v.some((x) => x === 'connected') ? `, ${v.filter((x) => x === 'connected').length} al verbonden` : ''}${v.some((x) => x === 'failed' || x === 'limit') ? `, ${v.filter((x) => x === 'failed' || x === 'limit').length} mislukt` : ''}.`); setSel([]); await loadTg(false); }
    catch (x) { setErr(x.message === 'tingeli-not-configured' ? 'Tingeli is nog niet gekoppeld (Klanten, Tingeli).' : errText(t, x)); }
    setBusy(false);
  }
  async function broadcast(e) { e.preventDefault(); setBusy(true); setErr(''); setNote(''); try { const r = await fn('bel-hub', { action: 'broadcast', audience: aud, body }); setNote(fmt(A.sentCount, { sent: r.sent, failed: r.failed })); setBody(''); } catch (x) { setErr(errText(t, x)); } setBusy(false); }
  if (!list) return <p className="muted">{t.loading}</p>;
  const n = find.trim().toLowerCase();
  const rows = list.filter((p) => (f === 'all' || (f === 'recall' ? p.recall : p.unread > 0)) && (!n || `${p.name} ${p.email} ${p.company_name || ''} ${p.city || ''}`.toLowerCase().includes(n)));
  return (
    <>
      <PageHead title={t.menu.customers} lead={fmt(A.custLead, { n: list.length })} action={<button className="btn ghost" onClick={() => setOpen(!open)}>{A.toAll}</button>} />
      {open && <form className="card stack" onSubmit={broadcast}><Field label={A.audience}><select value={aud} onChange={(e) => setAud(e.target.value)}><option value="all">{A.audAll}</option><option value="recall">{A.audRecall}</option></select></Field><Field label={A.message} hint={A.mailHint}><textarea required rows="5" value={body} onChange={(e) => setBody(e.target.value)} /></Field><Btn busy={busy} type="submit">{t.send}</Btn></form>}
      <Note kind="error">{err}</Note><Note kind="ok">{note}</Note>
      <div className="seg desk-seg" role="tablist">{CUST_F.map((k) => <a key={k} role="tab" aria-selected={k === f} className={'seg-b' + (k === f ? ' on' : '')} href={'#/customers?f=' + k}>{A.filter[k] || 'Tingeli'}</a>)}</div>
      <div className="desk-find"><input type="search" aria-label={A.search} placeholder={A.search} value={find} onChange={(e) => setFind(e.target.value)} /></div>
      {sel.length > 0 && <div className="acts" style={{ margin: '0 0 12px' }}><Btn busy={busy} onClick={inviteTg}>Uitnodigen voor Tingeli ({sel.length})</Btn><Btn kind="ghost" onClick={() => setSel([])}>Selectie wissen</Btn></div>}
      {!rows.length ? <Empty>{A.noCustomers}</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>{A.name}</th><th>{A.city}</th><th>{A.lastLogin}</th><th className="num">{t.menu.products}</th><th className="num">{A.openTickets}</th><th>{t.menu.recall}</th><th>Tingeli</th></tr></thead>
        <tbody>{rows.map((p) => <tr key={p.id} className="click" onClick={() => go('customers/' + p.id)}><td>{p.name}{p.unread ? <> <Badge tone="blue">{p.unread}</Badge></> : null}<small className="ref">{p.email}{p.company_name ? ' · ' + p.company_name : ''}</small></td><td data-l={A.city}>{p.city || '—'}</td><td data-l={A.lastLogin}>{p.last_login_at ? when(p.last_login_at, lang) : '—'}</td><td className="num" data-l={t.menu.products}>{p.systems}</td><td className="num" data-l={A.openTickets}>{p.open_tickets}</td><td>{p.recall ? <Badge tone={TONE[p.recall] || 'red'}>{t.rStatus[p.recall]}</Badge> : <span className="muted">{A.noRecall}</span>}</td><td data-l="Tingeli" onClick={(e) => e.stopPropagation()}>{tg[p.id] === 'connected' ? <Badge tone="green">Verbonden</Badge> : <label className="check" style={{ margin: 0 }}><input type="checkbox" disabled={!tgOn} checked={sel.includes(p.id)} onChange={(e) => setSel(e.target.checked ? [...sel, p.id] : sel.filter((x) => x !== p.id))} /> <span>{tg[p.id] ? TG_ST[tg[p.id]][0] : 'Uitnodigen'}</span></label>}</td></tr>)}</tbody></table></div>}
    </>
  );
}
function CustomerDetail({ id }) {
  const { t, lang } = useT();
  const A = t.adm;
  const [d, setD] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('');
  const load = useCallback(() => fn('bel-hub', { action: 'customer', id }).then(setD).catch((e) => setErr(errText(t, e))), [id]);
  useEffect(() => { load(); }, [load]);
  async function act(key, body, done) { setBusy(key); setErr(''); setNote(''); try { await fn('bel-hub', { id, ...body }); await load(); if (done) done(); } catch (x) { setErr(errText(t, x)); } setBusy(''); }
  if (!d) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const c = d.customer;
  return (
    <>
      <a href="#/customers" className="back">‹ {t.back}</a>
      <PageHead title={c.name} lead={c.email} />
      <Note kind="error">{err}</Note><Note kind="ok">{note}</Note>
      <div className="desk-grid">
        <div>
          <div className="card stack"><h2 style={{ margin: 0 }}>{t.menu.messages}</h2>{d.messages.length ? <Thread msgs={d.messages} mine={true} /> : <p className="muted" style={{ margin: 0 }}>{A.noMessages}</p>}
            <Field label={A.message} hint={A.mailHint}><textarea rows="4" value={msg} onChange={(e) => setMsg(e.target.value)} /></Field>
            <Btn busy={busy === 'msg'} disabled={!msg.trim() || !!busy} onClick={() => act('msg', { action: 'message_send', body: msg }, () => setMsg(''))}>{t.send}</Btn></div>
          <div className="card stack"><h2 style={{ margin: 0 }}>{t.menu.support}</h2>{d.tickets.length ? <div className="list">{d.tickets.map((x) => <a key={x.id} className={'row-link' + (x.safety && x.status !== 'closed' ? ' urgent' : '')} href={'#/desk/' + x.id}><span className="mono">#{x.number}</span><span className="grow">{x.subject}<small>{when(x.last_message_at, lang)}</small></span><Badge tone={STATUS_TONE[x.status]}>{t.desk.status[x.status]}</Badge></a>)}</div> : <p className="muted" style={{ margin: 0 }}>{A.noTickets}</p>}</div>
        </div>
        <aside className="desk-side">
          <div className="card stack"><h3>{t.desk.customer}</h3><dl className="kv"><dt>{t.desk.phone}</dt><dd>{c.mobile ? <a href={'tel:' + c.mobile}>{c.mobile}</a> : '—'}</dd><dt>{t.desk.city}</dt><dd>{c.city || '—'}</dd><dt>{t.desk.language}</dt><dd>{String(c.lang).toUpperCase()}</dd><dt>{A.registeredOn}</dt><dd>{day(c.created_at, lang)}</dd><dt>{A.lastLogin}</dt><dd>{c.last_login_at ? when(c.last_login_at, lang) : '—'}</dd></dl></div>
          <div className="card stack"><h3>{t.menu.recall}</h3>
            {d.notices.map((n) => <div key={n.id} className="desk-assign"><span>{n.bel_recalls?.code}</span><span className="acts"><Badge tone={TONE[n.status] || 'red'}>{t.rStatus[n.status]}</Badge>{['sent', 'opened'].includes(n.status) ? <button className="link" onClick={() => { if (confirm(A.removeAsk)) act('rm', { action: 'recall_remove', notice_id: n.id }); }}>{A.remove}</button> : null}</span></div>)}
            {!d.notices.length && <><p className="muted" style={{ margin: 0 }}>{A.noRecall}</p>{d.recalls.length ? <Btn kind="ghost" busy={busy === 'rec'} disabled={!!busy} onClick={() => { if (confirm(A.assignAsk)) act('rec', { action: 'recall_assign' }, () => setNote(A.assigned)); }}>{A.assign}</Btn> : null}</>}
          </div>
          <div className="card stack"><h3>{t.menu.products}</h3>{d.systems.length ? <ul className="lines">{d.systems.map((y) => <li key={y.id}>{y.product}{y.serial ? <small> — {y.serial}</small> : null}</li>)}</ul> : <p className="muted" style={{ margin: 0 }}>{t.none}</p>}</div>
        </aside>
      </div>
    </>
  );
}

// ---------- Vibe HaaS: expressions of interest from belinus.com (super admin) ----------
const HAAS_ST = ['new', 'contacted', 'qualified', 'won', 'lost', 'waitlist'];
const HAAS_TONE = { new: 'amber', contacted: 'blue', qualified: 'blue', won: 'green', lost: 'grey', waitlist: 'grey' };
const HAAS_F = ['open', 'be', 'waitlist', 'all'];
function Haas({ route, me }) {
  if (me.role !== 'super') return <SuperOnly me={me} />;
  return route.parts[1] ? <HaasDetail key={route.parts[1]} id={route.parts[1]} /> : <HaasList route={route} />;
}
const haasQty = (x) => [x.qty_wall ? x.qty_wall + '× Wall' : '', x.qty_single ? x.qty_single + '× Pole S' : '', x.qty_double ? x.qty_double + '× Pole D' : ''].filter(Boolean).join(' · ');
function HaasList({ route }) {
  const { t, lang } = useT();
  const H = t.haas;
  const f = HAAS_F.includes(route.q.get('f')) ? route.q.get('f') : 'open';
  const [rows, setRows] = useState(null), [err, setErr] = useState(''), [find, setFind] = useState('');
  useEffect(() => { fn('bel-haas', { action: 'list' }).then((r) => setRows(r.rows)).catch((e) => { setErr(errText(t, e)); setRows([]); }); }, []);
  if (!rows) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const n = find.trim().toLowerCase();
  const list = rows.filter((x) => (f === 'all' || (f === 'be' ? x.available : f === 'waitlist' ? !x.available : !['won', 'lost', 'waitlist'].includes(x.status))) && (!n || `${x.company} ${x.contact_name} ${x.email} ${x.city || ''} ${x.vat || ''}`.toLowerCase().includes(n)));
  const byCountry = rows.filter((x) => !x.available).reduce((m, x) => { m[x.country] = (m[x.country] || 0) + 1; return m; }, {});
  const units = (x) => (x.qty_wall || 0) + (x.qty_single || 0) + 2 * (x.qty_double || 0);
  const open = rows.filter((x) => x.available && !['won', 'lost'].includes(x.status));
  return (
    <>
      <PageHead title={t.menu.haas} lead={H.lead} />
      <div className="tiles">
        <a className="tile dash-tile" href="#/haas?f=open"><b style={rows.some((x) => x.status === 'new') ? { color: 'var(--bad)' } : null}>{rows.filter((x) => x.status === 'new').length}</b><span>{H.st.new}</span></a>
        <a className="tile dash-tile" href="#/haas?f=be"><b>{open.length}</b><span>{H.openBe}</span></a>
        <a className="tile dash-tile" href="#/haas?f=be"><b>{open.reduce((s, x) => s + units(x), 0)}</b><span>{H.points}</span></a>
        <a className="tile dash-tile" href="#/haas?f=waitlist"><b>{rows.filter((x) => !x.available).length}</b><span>{H.waitlist}</span></a>
      </div>
      {Object.keys(byCountry).length ? <p className="muted">{H.byCountry}: {Object.entries(byCountry).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v).join(' · ')}</p> : null}
      <div className="seg desk-seg" role="tablist">{HAAS_F.map((k) => <a key={k} role="tab" aria-selected={k === f} className={'seg-b' + (k === f ? ' on' : '')} href={'#/haas?f=' + k}>{H.filter[k]}</a>)}</div>
      <div className="desk-find"><input type="search" aria-label={H.search} placeholder={H.search} value={find} onChange={(e) => setFind(e.target.value)} /></div>
      {!list.length ? <Empty>{H.none}</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>#</th><th>{H.company}</th><th>{H.country}</th><th>{H.chargers}</th><th>{H.term}</th><th>{H.received}</th><th>{H.status}</th></tr></thead>
        <tbody>{list.map((x) => <tr key={x.id} className="click" onClick={() => go('haas/' + x.id)}><td className="mono">{x.number}</td><td>{x.company}<small className="ref">{x.contact_name} · {x.email}</small></td><td data-l={H.country}>{x.country}</td><td data-l={H.chargers}>{haasQty(x) || '—'}</td><td data-l={H.term}>{x.term_months ? x.term_months + ' ' + H.months : '—'}</td><td data-l={H.received}>{when(x.created_at, lang)}</td><td><Badge tone={HAAS_TONE[x.status]}>{H.st[x.status]}</Badge></td></tr>)}</tbody></table></div>}
    </>
  );
}
function HaasDetail({ id }) {
  const { t, lang } = useT();
  const H = t.haas;
  const [x, setX] = useState(null), [note, setNote] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [ok, setOk] = useState('');
  useEffect(() => { fn('bel-haas', { action: 'list' }).then((r) => { const row = r.rows.find((y) => y.id === id); if (!row) setErr(t.errors.generic); else { setX(row); setNote(row.admin_note || ''); } }).catch((e) => setErr(errText(t, e))); }, [id]);
  async function save(patch, key) { setBusy(key); setErr(''); setOk(''); try { const r = await fn('bel-haas', { action: 'update', id, ...patch }); setX(r.row); setOk(H.saved); } catch (e) { setErr(errText(t, e)); } setBusy(''); }
  if (!x) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const addr = [x.street, [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return (
    <>
      <a href="#/haas" className="back">‹ {t.back}</a>
      <PageHead title={x.company} lead={<><span className="mono">HaaS-{x.number}</span> · {when(x.created_at, lang)} · <Badge tone={HAAS_TONE[x.status]}>{H.st[x.status]}</Badge>{x.available ? null : <> · {H.waitlist} {x.country}</>}</>} />
      <Note kind="error">{err}</Note><Note kind="ok">{ok}</Note>
      <div className="desk-grid">
        <div>
          <div className="card stack"><h2 style={{ margin: 0 }}>{H.request}</h2>
            <dl className="kv"><dt>{H.chargers}</dt><dd>{haasQty(x) || '—'}</dd><dt>{H.term}</dt><dd>{x.term_months ? x.term_months + ' ' + H.months : '—'}</dd><dt>{H.use}</dt><dd>{x.use_case || '—'}</dd><dt>{H.start}</dt><dd>{x.start_wish || '—'}</dd><dt>{H.langL}</dt><dd>{String(x.lang).toUpperCase()}</dd></dl>
            {x.message ? <p className="pre" style={{ margin: 0 }}>{x.message}</p> : null}
          </div>
          <div className="card stack"><h2 style={{ margin: 0 }}>{H.notes}</h2>
            <Field label={H.note}><textarea rows="5" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <Btn busy={busy === 'n'} disabled={!!busy} onClick={() => save({ admin_note: note }, 'n')}>{H.save}</Btn>
            {x.handled_by ? <p className="muted" style={{ margin: 0 }}>{H.lastBy} {x.handled_by} · {when(x.updated_at, lang)}</p> : null}
          </div>
        </div>
        <aside className="desk-side">
          <div className="card stack"><h3>{H.contact}</h3><dl className="kv"><dt>{H.name}</dt><dd>{x.contact_name}{x.job_title ? ' · ' + x.job_title : ''}</dd><dt>{H.email}</dt><dd><a href={'mailto:' + x.email}>{x.email}</a></dd><dt>{H.phone}</dt><dd>{x.phone ? <a href={'tel:' + x.phone}>{x.phone}</a> : '—'}</dd><dt>{H.vat}</dt><dd>{x.vat || '—'}</dd><dt>{H.address}</dt><dd>{addr || '—'}</dd><dt>{H.country}</dt><dd>{x.country}</dd></dl></div>
          <div className="card stack"><h3>{H.status}</h3><div className="acts" style={{ flexWrap: 'wrap' }}>{HAAS_ST.map((s) => <button key={s} className={'btn sm' + (x.status === s ? '' : ' ghost')} disabled={!!busy || x.status === s} onClick={() => save({ status: s }, s)}>{H.st[s]}</button>)}</div></div>
        </aside>
      </div>
    </>
  );
}

// ---------- Support ----------
function Support({ route, me }) {
  const id = route.parts[1];
  if (id === 'new') return <NewRequest route={route} />;
  if (id) return <Ticket id={id} />;
  return <TicketList />;
}
function TicketList() {
  const { t, lang } = useT();
  const [list, setList] = useState(null);
  useEffect(() => { fn('bel-support', { action: 'list' }).then((r) => setList(r.tickets)).catch(() => setList([])); }, []);
  return (
    <>
      <RecallBanner /><PageHead title={t.menu.support} lead={t.supportLead} action={<div className="acts"><a className="btn danger" href="#/support/new?safety=1">{t.safetyReport}</a><a className="btn" href="#/support/new">{t.newRequest}</a></div>} />
      {!list ? <p className="muted">{t.loading}</p> : !list.length ? <Empty>{t.none}</Empty> : (
        <div className="list">{list.map((x) => (
          <a key={x.id} href={'#/support/' + x.id} className={'row-link' + (x.safety && x.status !== 'closed' ? ' urgent' : '')}>
            <span className="mono">#{x.number}</span><span className="grow">{x.subject}<small>{t.cat[x.category]} · {when(x.last_message_at, lang)}</small></span>
            <Badge tone={TONE[x.status]}>{t.tStatus[x.status]}</Badge><span className="chev">›</span>
          </a>
        ))}</div>
      )}
    </>
  );
}
async function uploadFiles(files) {
  const out = [];
  for (const file of Array.from(files || []).slice(0, 5)) {
    const u = await fn('bel-support', { action: 'upload_url', name: file.name, size: file.size, type: file.type });
    const { error } = await sb.storage.from(u.bucket).uploadToSignedUrl(u.path, u.token, file, { contentType: file.type });
    if (error) throw new Error('generic');
    out.push({ path: u.path, name: file.name, size: file.size, type: file.type });
  }
  return out;
}
function NewRequest({ route }) {
  const { t } = useT();
  const safety = route.q.get('safety') === '1';
  const [systems, setSystems] = useState([]);
  const [f, setF] = useState({ subject: '', category: route.q.get('cat') || (safety ? 'battery' : 'other'), system_id: route.q.get('system') || '', body: '' });
  const [files, setFiles] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { sb.from('bel_systems').select('id, kind, product, model, serial').then(({ data }) => setSystems(data || [])); }, []);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const attachments = await uploadFiles(files);
      const r = await fn('bel-support', { action: 'create', ...f, system_id: f.system_id || null, safety, attachments, context: { page: location.hash, screen: innerWidth + 'x' + innerHeight } });
      go('support/' + r.id);
    } catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  return (
    <>
      <a href="#/support" className="back">‹ {t.back}</a>
      <PageHead title={safety ? t.safetyReport : t.newRequest} />
      {safety && <div className="alertbox">{t.safetyHint}</div>}
      <form className="card stack" onSubmit={submit}>
        <div className="row2">
          <Field label={t.category}><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.keys(t.cat).map((k) => <option key={k} value={k}>{t.cat[k]}</option>)}</select></Field>
          <Field label={t.aboutSystem}><select value={f.system_id} onChange={(e) => setF({ ...f, system_id: e.target.value })}><option value="">{t.noSystem}</option>{systems.map((y) => <option key={y.id} value={y.id}>{t.kind[y.kind]} · {y.product}{y.serial ? ' · ' + y.serial : ''}</option>)}</select></Field>
        </div>
        <Field label={t.subject}><input required maxLength="160" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
        <Field label={t.message}><textarea required rows="7" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <Field label={t.attach}><input type="file" multiple accept="image/png,image/jpeg,application/pdf,text/plain,video/mp4" onChange={(e) => setFiles(e.target.files)} /></Field>
        <Note kind="error">{err}</Note>
        <Btn kind={safety ? 'danger' : 'primary'} busy={busy} type="submit">{t.send}</Btn>
      </form>
    </>
  );
}
function Ticket({ id }) {
  const { t, lang } = useT();
  const [d, setD] = useState(null), [msg, setMsg] = useState(''), [files, setFiles] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const fileRef = useRef();
  const load = useCallback(() => fn('bel-support', { action: 'get', id }).then(setD).catch((e) => setErr(errText(t, e))), [id]);
  useEffect(() => { load(); }, [load]);
  async function reply(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try { const attachments = await uploadFiles(files); await fn('bel-support', { action: 'reply', id, body: msg, attachments }); setMsg(''); setFiles(null); if (fileRef.current) fileRef.current.value = ''; await load(); }
    catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  if (!d) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const k = d.ticket;
  return (
    <>
      <a href="#/support" className="back">‹ {t.back}</a>
      <PageHead title={k.subject} lead={<><span className="mono">#{k.number}</span> · {t.cat[k.category]}{k.system ? ` · ${k.system.product}${k.system.serial ? ' ' + k.system.serial : ''}` : ''} · <Badge tone={TONE[k.status]}>{t.tStatus[k.status]}</Badge></>}
        action={k.status === 'closed' ? <button className="btn ghost" onClick={() => fn('bel-support', { action: 'reopen', id }).then(load)}>{t.reopen}</button> : <button className="btn ghost" onClick={() => fn('bel-support', { action: 'close', id }).then(load)}>{t.close}</button>} />
      <div className="thread">{d.messages.map((m) => (
        <div key={m.id} className={'msg' + (m.staff ? ' staff' : ' mine')}>
          <div className="msg-h"><b>{m.author}</b><span>{when(m.created_at, lang)}</span></div>
          <p className="pre">{m.body}</p>
          {(m.attachments || []).length ? <ul className="atts">{m.attachments.map((a, i) => <li key={i}><a href={a.url} target="_blank" rel="noopener">📎 {a.name}</a></li>)}</ul> : null}
        </div>
      ))}</div>
      <form className="card stack" onSubmit={reply}>
        <Field label={t.reply}><textarea required rows="4" value={msg} onChange={(e) => setMsg(e.target.value)} /></Field>
        <input ref={fileRef} type="file" multiple accept="image/png,image/jpeg,application/pdf,text/plain,video/mp4" onChange={(e) => setFiles(e.target.files)} />
        <Note kind="error">{err}</Note>
        <Btn busy={busy} type="submit">{t.send}</Btn>
      </form>
    </>
  );
}

// ---------- Support desk (Belinus staff) ----------
const isStaffUser = (me) => !!me && (me.role === 'staff' || me.role === 'super');
const QUEUES = ['open', 'safety', 'unassigned', 'mine', 'answered', 'closed', 'all'];
const PRIO_TONE = { low: 'grey', normal: 'grey', high: 'amber', urgent: 'red' };
const DESK_STATUS = ['open', 'on_hold', 'answered', 'closed'];
const DESK_PRIO = ['low', 'normal', 'high', 'urgent'];
const STATUS_TONE = { open: 'amber', on_hold: 'grey', answered: 'blue', closed: 'green' };
const isLate = (due) => !!due && new Date(due).getTime() < Date.now();

function Desk({ route, me }) {
  const { t } = useT();
  if (!isStaffUser(me)) return <Note kind="error">{t.errors.forbidden || t.errors.generic}</Note>;
  return route.parts[1] ? <DeskTicket key={route.parts[1]} id={route.parts[1]} route={route} /> : <DeskList route={route} />;
}
function DeskList({ route }) {
  const { t, lang } = useT();
  const d = t.desk;
  const queue = QUEUES.includes(route.q.get('q')) ? route.q.get('q') : 'open';
  const [list, setList] = useState(null), [err, setErr] = useState(''), [find, setFind] = useState(''), [newOpen, setNewOpen] = useState(false);
  const load = useCallback(() => fn('bel-support', { action: 'admin_list', queue }).then((r) => { setList(r.tickets); setErr(''); }).catch((e) => { setErr(errText(t, e)); setList((l) => l || []); }), [queue]);
  useEffect(() => { setList(null); load(); const iv = setInterval(load, 60000); return () => clearInterval(iv); }, [load]);
  const needle = find.trim().toLowerCase();
  const rows = (list || []).filter((x) => !needle || (`#${x.number} ${x.subject} ${x.customer} ${x.assignee}`).toLowerCase().includes(needle))
    .sort((a, b) => Number(b.safety && b.status !== 'closed') - Number(a.safety && a.status !== 'closed'));
  return (
    <>
      <PageHead title={d.title} lead={d.lead} action={<button className="btn ghost" onClick={() => setNewOpen((v) => !v)}>{newOpen ? t.back : 'Nieuwe supportvraag'}</button>} />
      {newOpen && <DeskNew onDone={(id) => go('desk/' + id)} />}
      <div className="seg desk-seg" role="tablist">{QUEUES.map((q) => <a key={q} role="tab" aria-selected={q === queue} className={'seg-b' + (q === queue ? ' on' : '')} href={'#/desk?q=' + q}>{d.queue[q]}</a>)}</div>
      <div className="desk-find"><input type="search" aria-label={d.search} placeholder={d.search} value={find} onChange={(e) => setFind(e.target.value)} /></div>
      <Note kind="error">{err}</Note>
      {!list ? <p className="muted">{t.loading}</p> : !rows.length ? <Empty>{d.empty}</Empty> : (
        <div className="list">{rows.map((x) => {
          const late = x.status !== 'closed' && (isLate(x.response_due) || !!x.response_breached_at);
          return (
            <a key={x.id} href={'#/desk/' + x.id} className={'row-link desk-row' + (x.safety && x.status !== 'closed' ? ' urgent' : '')}>
              <span className="mono">#{x.number}</span>
              <span className="grow">{x.subject}<small>{x.customer || '—'} · {t.cat[x.category]} · {when(x.last_message_at, lang)}{x.assignee ? ' · ' + x.assignee : ' · ' + d.nobody}</small></span>
              <span className="desk-badges">
                {x.safety && <Badge tone="red">{d.safety}</Badge>}
                {late && <Badge tone="red">{d.late}</Badge>}
                {x.priority !== 'normal' && <Badge tone={PRIO_TONE[x.priority]}>{d.prio[x.priority]}</Badge>}
                <Badge tone={STATUS_TONE[x.status]}>{d.status[x.status]}</Badge>
              </span>
              <span className="chev">›</span>
            </a>
          );
        })}</div>
      )}
    </>
  );
}
// Staff open a request for a customer: either a message the customer gets by mail, or an internal note only.
const CHAN = { portal: 'Portaal', email: 'E-mail', tingeli: 'Tingeli', assistant: 'Assistent', phone: 'Telefoon' };
const DESK_EV = { created_by_staff: 'Geopend door Belinus', transferred: 'Overgedragen', assigned: 'Toegewezen' };
function DeskNew({ onDone }) {
  const { t } = useT();
  const d = t.desk;
  const [q, setQ] = useState(''), [found, setFound] = useState([]), [who, setWho] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [f, setF] = useState({ subject: '', category: 'other', priority: 'normal', body: '', internal: false });
  useEffect(() => {
    if (who || q.trim().length < 2) { setFound([]); return undefined; }
    const h = setTimeout(() => fn('bel-support', { action: 'customer_search', q }).then((r) => setFound(r.customers || [])).catch(() => setFound([])), 250);
    return () => clearTimeout(h);
  }, [q, who]);
  async function save(e) {
    e.preventDefault();
    if (!who) { setErr('Kies eerst de klant.'); return; }
    setBusy(true); setErr('');
    try { const r = await fn('bel-support', { action: 'create_for', user_id: who.id, ...f }); onDone(r.id); }
    catch (x) { setErr({ 'subject-required': 'Vul een onderwerp in.', 'body-required': 'Schrijf een bericht van minstens enkele woorden.', 'customer-required': 'Kies eerst de klant.' }[x.message] || errText(t, x)); }
    setBusy(false);
  }
  return (
    <form className="card rc-col" onSubmit={save} style={{ marginBottom: 16 }}>
      <h3 style={{ margin: 0 }}>Nieuwe supportvraag voor een klant</h3>
      {who ? <div className="desk-assign"><span><b>{who.name}</b> · {who.email}</span><button type="button" className="link" onClick={() => { setWho(null); setQ(''); }}>Andere klant</button></div> : (
        <Field label="Klant" hint="Zoek op naam of e-mailadres.">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        </Field>
      )}
      {!who && found.length > 0 && <div className="list">{found.map((c) => <button type="button" key={c.id} className="row-link" style={{ textAlign: 'left', width: '100%' }} onClick={() => setWho(c)}><span className="grow">{c.name}<small>{c.email}{c.city ? ' · ' + c.city : ''}</small></span><span className="chev">›</span></button>)}</div>}
      <Field label="Onderwerp"><input required maxLength={160} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
      <div className="acts">
        <Field label={t.category}><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.keys(t.cat).map((v) => <option key={v} value={v}>{t.cat[v]}</option>)}</select></Field>
        <Field label={d.priorityL}><select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{DESK_PRIO.map((v) => <option key={v} value={v}>{d.prio[v]}</option>)}</select></Field>
      </div>
      <Field label={f.internal ? 'Interne notitie' : 'Bericht aan de klant'}><textarea rows="5" required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
      <label className="check"><input type="checkbox" checked={f.internal} onChange={(e) => setF({ ...f, internal: e.target.checked })} /> <span>Alleen intern: de klant krijgt geen bericht en ziet deze notitie niet.</span></label>
      <Note kind="error">{err}</Note>
      <div><Btn busy={busy} type="submit">{f.internal ? 'Supportvraag openen' : 'Openen en naar de klant sturen'}</Btn></div>
    </form>
  );
}
function DeskTicket({ id }) {
  const { t, lang } = useT();
  const d = t.desk;
  const [x, setX] = useState(null), [msg, setMsg] = useState(''), [files, setFiles] = useState(null), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [info, setInfo] = useState('');
  const fileRef = useRef();
  const [team, setTeam] = useState([]), [toId, setToId] = useState(''), [toNote, setToNote] = useState('');
  useEffect(() => { fn('bel-support', { action: 'staff_list' }).then((r) => setTeam(r.staff || [])).catch(() => {}); }, []);
  const load = useCallback(() => fn('bel-support', { action: 'get', id }).then((r) => { setX(r); setErr(''); }).catch((e) => setErr(errText(t, e))), [id]);
  useEffect(() => { load(); }, [load]);
  async function act(body) { setErr(''); setInfo(''); try { await fn('bel-support', { id, ...body }); await load(); setInfo(d.saved); } catch (e) { setErr(errText(t, e)); } }
  async function send(mode) {
    if (!msg.trim()) { setErr(d.writeFirst); return; }
    setBusy(mode); setErr(''); setInfo('');
    try {
      const attachments = await uploadFiles(files);
      await fn('bel-support', { action: 'reply', id, body: msg, attachments, internal: mode === 'note', close: mode === 'close' });
      setMsg(''); setFiles(null); if (fileRef.current) fileRef.current.value = '';
      await load();
      setInfo(mode === 'note' ? d.noteSaved : d.sent);
    } catch (e) { setErr(errText(t, e)); }
    setBusy('');
  }
  if (!x) return err ? <Note kind="error">{err}</Note> : <p className="muted">{t.loading}</p>;
  const k = x.ticket, c = x.customer || {}, sla = k.sla || {};
  const sel = (name, value, opts, label) => <Field label={label}><select value={value} onChange={(e) => act({ action: 'set', [name]: name === 'level' ? Number(e.target.value) : e.target.value })}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;
  return (
    <>
      <a href="#/desk" className="back">‹ {t.back}</a>
      <PageHead title={k.subject} lead={<><span className="mono">#{k.number}</span> · {t.cat[k.category]} · <Badge tone={STATUS_TONE[k.status]}>{d.status[k.status]}</Badge>{k.safety ? <> <Badge tone="red">{d.safety}</Badge></> : null}</>} />
      {k.safety && k.status !== 'closed' && <div className="alertbox">{d.safetyNote}</div>}
      <div className="desk-grid">
        <div>
          <div className="thread">{x.messages.map((m) => (
            <div key={m.id} className={'msg' + (m.internal ? ' internal' : m.staff ? ' staff' : ' customer')}>
              <div className="msg-h"><b>{m.author || '—'}{m.internal ? ' · ' + d.internal : ''}</b><span>{!m.internal && <Badge tone={m.channel === 'portal' ? 'grey' : 'blue'}>via {CHAN[m.channel] || m.channel}</Badge>} {when(m.created_at, lang)}</span></div>
              <p className="pre">{m.body}</p>
              {(m.attachments || []).length ? <ul className="atts">{m.attachments.map((a, i) => <li key={i}><a href={a.url} target="_blank" rel="noopener">📎 {a.name}</a></li>)}</ul> : null}
            </div>
          ))}</div>
          <div className="card stack">
            <Field label={d.answer} hint={c.lang ? fmt(d.writeIn, { lang: String(c.lang).toUpperCase() }) : null}><textarea rows="6" value={msg} onChange={(e) => setMsg(e.target.value)} /></Field>
            <input ref={fileRef} type="file" multiple aria-label={t.attach} accept="image/png,image/jpeg,application/pdf,text/plain,video/mp4" onChange={(e) => setFiles(e.target.files)} />
            <Note kind="error">{err}</Note><Note kind="ok">{info}</Note>
            <div className="acts">
              <Btn busy={busy === 'send'} disabled={!!busy} onClick={() => send('send')}>{d.send}</Btn>
              <Btn kind="ghost" busy={busy === 'close'} disabled={!!busy} onClick={() => send('close')}>{d.sendClose}</Btn>
              <Btn kind="ghost" busy={busy === 'note'} disabled={!!busy} onClick={() => send('note')}>{d.saveNote}</Btn>
            </div>
          </div>
        </div>
        <aside className="desk-side">
          <div className="card stack">
            <h3>{d.customer}</h3>
            <dl className="kv">
              <dt>{d.name}</dt><dd>{c.full_name || '—'}</dd>
              <dt>{t.email}</dt><dd>{c.email ? <a href={'mailto:' + c.email}>{c.email}</a> : '—'}</dd>
              <dt>{d.phone}</dt><dd>{c.mobile ? <a href={'tel:' + c.mobile}>{c.mobile}</a> : '—'}</dd>
              <dt>{d.city}</dt><dd>{c.city || '—'}</dd>
              <dt>{d.language}</dt><dd>{c.lang ? String(c.lang).toUpperCase() : '—'}</dd>
              {k.system ? <><dt>{d.system}</dt><dd>{k.system.product}{k.system.serial ? ' · ' + k.system.serial : ''}</dd></> : null}
            </dl>
          </div>
          <div className="card stack">
            <h3>{d.handling}</h3>
            <div className="desk-assign"><span>{k.assignee || d.nobody}</span><span className="acts">
              <button className="link" onClick={() => act({ action: 'assign', to: 'me' })}>{d.takeIt}</button>
              {k.assigned_to ? <button className="link" onClick={() => act({ action: 'assign', to: null })}>{d.release}</button> : null}
            </span></div>
            {team.filter((p) => p.id !== k.assigned_to).length > 0 && <>
              <Field label="Overdragen aan"><select value={toId} onChange={(e) => setToId(e.target.value)}><option value="">Kies een collega</option>{team.filter((p) => p.id !== k.assigned_to).map((p) => <option key={p.id} value={p.id}>{p.name}{p.me ? ' (ik)' : ''}</option>)}</select></Field>
              {toId && <><Field label="Notitie voor de collega" hint="Blijft intern; de klant ziet dit niet."><textarea rows="2" value={toNote} onChange={(e) => setToNote(e.target.value)} /></Field>
                <div><Btn kind="ghost" onClick={async () => { await act({ action: 'assign', to: toId, note: toNote }); setToId(''); setToNote(''); }}>Overdragen</Btn></div></>}
            </>}
            {sel('status', k.status, DESK_STATUS.map((v) => [v, d.status[v]]), d.statusL)}
            {sel('priority', k.priority, DESK_PRIO.map((v) => [v, d.prio[v]]), d.priorityL)}
            {sel('category', k.category, Object.keys(t.cat).map((v) => [v, t.cat[v]]), t.category)}
            {sel('level', k.level, [1, 2, 3].map((v) => [v, d.level + ' ' + v]), d.levelL)}
            <dl className="kv">
              <dt>{d.respDue}</dt><dd className={!sla.first_response_at && isLate(sla.response_due) ? 'late' : ''}>{sla.first_response_at ? d.answered : when(sla.response_due, lang)}</dd>
              <dt>{d.resoDue}</dt><dd className={k.status !== 'closed' && isLate(sla.resolution_due) ? 'late' : ''}>{when(sla.resolution_due, lang)}</dd>
            </dl>
          </div>
          <div className="card stack">
            <h3>{d.history}</h3>
            <ul className="desk-hist">{(x.history || []).map((h, i) => <li key={i}><span>{d.ev[h.kind] || DESK_EV[h.kind] || h.kind}</span><small>{when(h.created_at, lang)}</small></li>)}</ul>
          </div>
        </aside>
      </div>
    </>
  );
}

// ---------- Assistant ----------
function Assistant() {
  const { t, lang } = useT();
  const [chats, setChats] = useState([]), [cur, setCur] = useState(null), [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [info, setInfo] = useState('');
  const end = useRef();
  const loadList = () => fn('bel-assistant', { action: 'list' }).then((r) => setChats(r.chats)).catch(() => {});
  useEffect(() => { loadList(); }, []);
  useEffect(() => { end.current && end.current.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs, busy]);
  async function open(id) { setErr(''); setInfo(''); const r = await fn('bel-assistant', { action: 'get', id }); setCur(id); setMsgs(r.chat.messages); }
  async function send(e) {
    e.preventDefault(); const text = q.trim(); if (!text) return;
    setBusy(true); setErr(''); setInfo(''); setMsgs((m) => [...m, { role: 'user', content: text }]); setQ('');
    try { const r = await fn('bel-assistant', { action: 'send', id: cur, message: text }); setCur(r.id); setMsgs((m) => [...m, { role: 'assistant', content: r.answer }]); if (!cur) loadList(); }
    catch (x) { setErr(errText(t, x)); }
    setBusy(false);
  }
  async function toSupport() { try { const r = await fn('bel-assistant', { action: 'to_support', id: cur }); setInfo(fmt(t.sentToSupport, { n: r.number || '' })); } catch (x) { setErr(errText(t, x)); } }
  const starters = lang === 'fr' ? ['Comment fonctionne la garantie de 35 ans sur Gaia ?', 'Pourquoi le sodium-ion est-il plus sûr que le lithium ?', 'Que dois-je faire si ma batterie affiche une alarme ?']
    : lang === 'en' ? ['How does the 35-year Gaia warranty work?', 'Why is sodium-ion safer than lithium?', 'What should I do if my battery shows an alarm?']
    : ['Hoe werkt de garantie van 35 jaar op Gaia?', 'Waarom is natrium-ion veiliger dan lithium?', 'Wat doe ik als mijn batterij een alarm geeft?'];
  return (
    <>
      <PageHead title={t.menu.assistant} lead={t.assistantLead} action={<button className="btn ghost" onClick={() => { setCur(null); setMsgs([]); setInfo(''); }}>{t.newChat}</button>} />
      <div className="chat-wrap">
        {chats.length ? <aside className="chat-list">{chats.map((c) => <button key={c.id} className={c.id === cur ? 'on' : ''} onClick={() => open(c.id)}>{c.title}<small>{when(c.updated_at, lang)}</small></button>)}</aside> : null}
        <section className="chat">
          <div className="chat-msgs">
            {!msgs.length && <div className="starters">{starters.map((s) => <button key={s} onClick={() => setQ(s)}>{s}</button>)}</div>}
            {msgs.map((m, i) => <div key={i} className={'bubble ' + m.role}><p className="pre">{m.content}</p></div>)}
            {busy && <div className="bubble assistant typing"><span /><span /><span /></div>}
            <div ref={end} />
          </div>
          <Note kind="error">{err}</Note><Note kind="ok">{info}</Note>
          <form className="chat-in" onSubmit={send}>
            <textarea rows="2" placeholder={t.ask} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} maxLength="4000" />
            <Btn busy={busy} type="submit">{t.send}</Btn>
          </form>
          <p className="fine">{t.assistantNote} {cur && <button className="link" onClick={toSupport}>{t.toSupport}</button>}</p>
        </section>
      </div>
    </>
  );
}

// ---------- Account ----------
function Account({ me, reloadMe }) {
  const { t, lang, setLang } = useT();
  const [p, setP] = useState({ salutation: me.salutation || '', first_name: me.first_name || '', last_name: me.last_name || '', mobile: me.mobile || '', street: me.street || '', postal_code: me.postal_code || '', city: me.city || '', country: me.country || 'BE', lang: me.lang || lang });
  const [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault(); setBusy(true); setErr(''); setMsg('');
    const full_name = [p.first_name, p.last_name].filter(Boolean).join(' ');
    const { error } = await sb.from('bel_profiles').update({ ...p, salutation: p.salutation || null, full_name, updated_at: new Date().toISOString() }).eq('id', me.id);
    setBusy(false);
    if (error) setErr(t.errors.generic); else { setMsg(t.saved); setLang(p.lang); reloadMe(); }
  }
  const set = (k) => (e) => setP({ ...p, [k]: e.target.value });
  return (
    <>
      <PageHead title={t.menu.account} lead={t.accountLead} />
      <form className="card stack" onSubmit={save}>
        <h2>{t.profile}</h2>
        <p className="muted">{me.email}</p>
        <div className="row3">
          <Field label={t.salutation}><select value={p.salutation} onChange={set('salutation')}><option value="">—</option><option value="mr">{t.mr}</option><option value="mrs">{t.mrs}</option></select></Field>
          <Field label={t.firstName}><input value={p.first_name} onChange={set('first_name')} required /></Field>
          <Field label={t.lastName}><input value={p.last_name} onChange={set('last_name')} required /></Field>
        </div>
        <div className="row3">
          <Field label={t.mobile}><input type="tel" value={p.mobile} onChange={set('mobile')} /></Field>
          <Field label={t.language}><select value={p.lang} onChange={set('lang')}><option value="nl">Nederlands</option><option value="fr">Français</option><option value="en">English</option></select></Field>
          <Field label={t.country}><select value={p.country} onChange={set('country')}><option value="BE">België / Belgique</option><option value="NL">Nederland</option><option value="LU">Luxembourg</option></select></Field>
        </div>
        <div className="row3">
          <Field label={t.street}><input value={p.street} onChange={set('street')} /></Field>
          <Field label={t.postal}><input value={p.postal_code} onChange={set('postal_code')} /></Field>
          <Field label={t.city}><input value={p.city} onChange={set('city')} /></Field>
        </div>
        <Note kind="error">{err}</Note><Note kind="ok">{msg}</Note>
        <Btn busy={busy} type="submit">{t.save}</Btn>
      </form>
      <Security me={me} />
    </>
  );
}
function Security({ me }) {
  const { t } = useT();
  const [factor, setFactor] = useState(undefined), [enroll, setEnroll] = useState(null), [code, setCode] = useState('');
  const [pw, setPw] = useState({ cur: '', n1: '', n2: '', code: '' }), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [msg, setMsg] = useState('');
  const loadF = () => sb.auth.mfa.listFactors().then(({ data }) => setFactor((data?.totp || []).find((f) => f.status === 'verified') || null));
  useEffect(() => { loadF().then(() => { if (/[?&]totp=1/.test(location.hash)) { history.replaceState(null, '', '#/account'); sb.auth.mfa.listFactors().then(({ data }) => { if (!(data?.totp || []).some((f) => f.status === 'verified')) startEnroll(); }); } }); }, []);
  async function startEnroll() {
    setErr(''); setBusy('totp');
    const { data: all } = await sb.auth.mfa.listFactors();
    for (const f of (all?.all || []).filter((f) => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Belinus ' + new Date().toISOString().slice(0, 10) });
    setBusy(''); if (error) { setErr(t.errors.generic); return; }
    setEnroll(data);
  }
  async function confirmEnroll(e) {
    e.preventDefault(); setBusy('totp'); setErr('');
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: enroll.id, code: code.trim() });
    setBusy(''); if (error) { setErr(t.errors['wrong-code']); return; }
    await sb.auth.refreshSession(); setEnroll(null); setCode(''); loadF();
  }
  async function removeTotp() { if (!factor) return; setBusy('totp'); const { error } = await sb.auth.mfa.unenroll({ factorId: factor.id }); setBusy(''); if (error) setErr(t.errors.generic); else loadF(); }
  async function sendCode() { setErr(''); try { await fn('bel-mfa', { action: 'send', purpose: 'password' }); setMsg(fmt(t.codeSent, { email: me.email })); } catch (x) { setErr(errText(t, x)); } }
  async function changePw(e) {
    e.preventDefault(); setErr(''); setMsg('');
    if (pw.n1 !== pw.n2) { setErr(t.errors.mismatch); return; }
    setBusy('pw');
    try { const r = await fn('bel-mfa', { action: 'change_password', password: pw.n1, current_password: pw.cur, code: pw.code || undefined }); if (r.session) await sb.auth.setSession(r.session); setMsg(t.passwordChanged); setPw({ cur: '', n1: '', n2: '', code: '' }); }
    catch (x) { setErr(errText(t, x)); }
    setBusy('');
  }
  return (
    <section className="card stack">
      <h2>{t.security}</h2>
      <div className="sec-row">
        <p>{factor ? t.totpOn : t.totpOff}</p>
        {factor === undefined ? null : factor ? <button className="btn ghost sm" onClick={removeTotp} disabled={busy === 'totp'}>{t.totpRemove}</button> : !enroll && <Btn busy={busy === 'totp'} onClick={startEnroll}>{t.totpActivate}</Btn>}
      </div>
      {enroll && (
        <form className="enroll" onSubmit={confirmEnroll}>
          <img src={enroll.totp.qr_code} alt="QR" width="180" height="180" />
          <div className="stack"><p>{t.totpScan}</p><p className="mono small">{enroll.totp.secret}</p>
            <Field label={t.code}><OtpBoxes value={code} onChange={setCode} label={t.code} /></Field>
            <div className="acts"><Btn busy={busy === 'totp'} type="submit">{t.verify}</Btn><button type="button" className="btn ghost" onClick={() => setEnroll(null)}>{t.cancel}</button></div></div>
        </form>
      )}
      <form className="stack" onSubmit={changePw}>
        <h3>{t.changePassword}</h3>
        <div className="row3">
          <Field label={t.currentPassword}><PwInput autoComplete="current-password" value={pw.cur} onChange={(e) => setPw({ ...pw, cur: e.target.value })} required /></Field>
          <label className="field"><span className="field-l">{t.newPassword}</span><PwInput autoComplete="new-password" value={pw.n1} onChange={(e) => setPw({ ...pw, n1: e.target.value })} required /><PwRules pw={pw.n1} /></label>
          <Field label={t.repeatPassword}><PwInput autoComplete="new-password" value={pw.n2} onChange={(e) => setPw({ ...pw, n2: e.target.value })} required /></Field>
        </div>
        {!factor && <div className="row-code"><Field label={t.code}><OtpBoxes value={pw.code} onChange={(x) => setPw({ ...pw, code: x })} label={t.code} /></Field><button type="button" className="btn ghost" onClick={sendCode}>{t.sendCode}</button></div>}
        <Note kind="error">{err}</Note><Note kind="ok">{msg}</Note>
        <Btn busy={busy === 'pw'} type="submit">{t.changePassword}</Btn>
      </form>
    </section>
  );
}

// Authenticator suggestion, same design as the investor portal (Steve, 8 November 2026). The 6-month choice is kept on the
// shared sign-in account (user_metadata.bel_totp_snooze_until), so it counts for both portals.
const TOTP_SNOOZE_DAYS = 182;
function Remind({ onClose }) {
  const { t } = useT();
  const [show, setShow] = useState(false), [later, setLater] = useState(false);
  useEffect(() => { (async () => {
    const { data: f } = await sb.auth.mfa.listFactors(); if ((f?.totp || []).some((x) => x.status === 'verified')) { onClose(); return; }
    const { data: u } = await sb.auth.getUser(); const until = u?.user?.user_metadata?.bel_totp_snooze_until;
    if (until && new Date(until) > new Date()) { onClose(); return; }
    setShow(true);
  })().catch(() => onClose()); }, []);
  if (!show) return null;
  async function close(setup) {
    if (later) await sb.auth.updateUser({ data: { bel_totp_snooze_until: new Date(Date.now() + TOTP_SNOOZE_DAYS * 86400000).toISOString() } }).catch(() => {});
    fn('bel-mfa', { action: 'remind', never: false }).catch(() => {});
    onClose(); if (setup) location.hash = '#/account?totp=1';
  }
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-labelledby="totp-h"><div className="modal totp-nudge">
      <svg className="totp-phone" viewBox="0 0 120 170" aria-hidden="true"><rect x="22" y="6" width="76" height="158" rx="14" className="ph-body" /><rect x="29" y="22" width="62" height="118" rx="4" className="ph-screen" /><rect x="50" y="12" width="20" height="4" rx="2" className="ph-dot" /><circle cx="60" cy="152" r="5" className="ph-dot" /><path d="M60 40l16 6v12c0 10-7 18-16 21-9-3-16-11-16-21V46z" className="ph-shield" /><path d="M53 58l5 5 9-10" className="ph-check" /><text x="60" y="108" textAnchor="middle" className="ph-code">482 913</text><rect x="38" y="118" width="44" height="4" rx="2" className="ph-bar" /></svg>
      <h3 id="totp-h">{t.remindTitle}</h3><p>{t.remindText}</p>
      <label className="check"><input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} /><span>{t.remindSnooze}</span></label>
      <div className="acts"><button className="btn" onClick={() => close(true)}>{t.activateNow}</button><button className="btn ghost" onClick={() => close(false)}>{t.close || t.cancel}</button></div>
    </div></div>
  );
}

// ---------- App ----------
function App() {
  const [lang, setLangS] = useState(initialLang);
  const setLang = (l) => { setLangS(l); safeSet('bel_lang', l); document.documentElement.lang = l; };
  const route = useRoute();
  const [state, setState] = useState({ phase: 'boot' });
  const [counts, setCounts] = useState({});
  const [remind, setRemind] = useState(false);
  const t = T[lang];

  const loadMe = useCallback(async () => {
    const { data: s } = await sb.auth.getSession();
    if (!s?.session) { setState({ phase: 'out' }); return; }
    let st;
    try { st = await fn('bel-mfa', { action: 'status' }); } catch (e) { await sb.auth.signOut({ scope: 'local' }); setState({ phase: 'out' }); return; }
    if (st.remind) setRemind(true);
    if (!st.verified) { setState({ phase: 'mfa', status: st }); return; }
    const { data: me } = await sb.from('bel_profiles').select('*').eq('id', s.session.user.id).maybeSingle();
    if (!me) { await sb.auth.signOut({ scope: 'local' }); setState({ phase: 'out' }); return; }
    if (me.lang && LANGS.includes(me.lang) && !safeGet('bel_lang')) setLangS(me.lang);
    const as = me.role === 'super' ? asView() : null;
    setState({ phase: 'in', me: as ? { ...me, role: 'customer', full_name: as.name, first_name: null, last_name: null, email: as.email || me.email, company_name: null, mobile: null } : me });
  }, []);
  const loadCounts = useCallback(async () => {
    const [{ count: rc }, inv, msg] = await Promise.all([
      asView() ? Promise.resolve({ count: asView().recall ? 1 : 0 }) : sb.from('bel_recall_notices').select('id', { count: 'exact', head: true }).is('signed_at', null),
      fn('bel-odoo', { action: 'invoices' }).catch(() => ({ invoices: [] })),
      fn('bel-hub', { action: 'messages' }).catch(() => ({ messages: [] })),
    ]);
    let desk = 0, customers = 0, haas = 0;
    if (isStaffUser(state.me)) { try { desk = (await fn('bel-support', { action: 'admin_list', queue: 'open' })).tickets.length; } catch (e) {} }
    if (state.me && state.me.role === 'super') { try { customers = (await fn('bel-hub', { action: 'customers' })).customers.reduce((x, p) => x + p.unread, 0); } catch (e) {} try { haas = (await fn('bel-haas', { action: 'list' })).rows.filter((x) => x.status === 'new').length; } catch (e) {} }
    setCounts({ recall: rc || 0, invoices: inv.invoices.filter((i) => i.kind === 'invoice' && ['open', 'partly_paid', 'overdue'].includes(i.status)).length, desk, customers, haas, messages: msg.messages.filter((m) => m.direction === 'out' && !m.read_at).length });
  }, [state.me]);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => { if (state.phase === 'in') loadCounts(); }, [state.phase, loadCounts]);
  // Signed in, no activity for 30 minutes: sign out.
  useEffect(() => {
    if (state.phase !== 'in') return;
    let last = Date.now();
    const bump = () => { last = Date.now(); };
    ['click', 'keydown', 'scroll', 'touchstart'].forEach((e) => addEventListener(e, bump, { passive: true }));
    const iv = setInterval(() => { if (Date.now() - last > 30 * 60 * 1000) sb.auth.signOut({ scope: 'local' }).then(() => location.reload()); }, 60000);
    return () => { clearInterval(iv); ['click', 'keydown', 'scroll', 'touchstart'].forEach((e) => removeEventListener(e, bump)); };
  }, [state.phase]);

  const page = route.parts[0] || '';
  let body;
  if (page === 'switch') body = <SwitchIn route={route} />;
  else if (page === 'reset') body = <Reset route={route} onSignedIn={loadMe} />;
  else if (page === 'activate') body = <Activate route={route} />;
  else if (state.phase === 'boot') body = <div className="boot"><Logo /></div>;
  else if (state.phase === 'out') body = page === 'signup' ? <Signup /> : page === 'forgot' ? <Forgot /> : <Login route={route} onSignedIn={loadMe} />;
  else if (state.phase === 'mfa') body = <SecondFactor status={state.status} onDone={(r) => { if (r.remind) setRemind(true); loadMe(); }} />;
  else {
    const me = state.me;
    if (['login', 'signup', 'forgot', ''].includes(page)) { go(me.role === 'super' ? 'dashboard' : isStaffUser(me) ? 'desk' : counts.recall ? 'recall' : 'products'); }
    const P = { contracts: Contracts, addendum: Addendum, products: Products, library: Library, recall: Recall, orders: Orders, invoices: Invoices, support: Support, desk: Desk, assistant: Assistant, account: Account, services: Services, messages: Messages, dashboard: Dashboard, customers: Customers, haas: Haas }[page] || Products;
    body = <Shell me={me} route={route} counts={counts}><P me={me} route={route} refresh={loadCounts} reloadMe={loadMe} /></Shell>;
  }
  return <LangCtx.Provider value={{ t, lang, setLang }}>{body}{remind && state.phase === 'in' && <Remind onClose={() => setRemind(false)} />}</LangCtx.Provider>;
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);

// Six separate boxes for a 6-digit code (as in Clavoris): typing moves to the next box, Backspace goes back, arrows move,
// pasting or SMS/mail autofill of the whole code fills all boxes. With autoSubmit the form is sent once all 6 are in.
function OtpBoxes({ value, onChange, autoFocus, autoSubmit, label }) {
  const refs = useRef([]), v = (value || '').replace(/\D/g, '').slice(0, 6), cells = Array.from({ length: 6 }, (_, i) => v[i] || '');
  useEffect(() => { if (autoFocus) refs.current[Math.min(v.length, 5)]?.focus(); }, []);
  const set = (next, focusAt, form) => { const s = next.replace(/\D/g, '').slice(0, 6); onChange(s); if (focusAt != null) setTimeout(() => refs.current[Math.max(0, Math.min(5, focusAt))]?.focus(), 0); if (autoSubmit && s.length === 6 && form) setTimeout(() => form.requestSubmit ? form.requestSubmit() : form.submit(), 60); };
  const onInput = (i, e) => { const d = e.target.value.replace(/\D/g, ''); if (!d) return; if (d.length > 1) { set((v.slice(0, i) + d).slice(0, 6), i + d.length, e.target.form); return; } const arr = cells.slice(); arr[i] = d; set(arr.join(''), i + 1, e.target.form); };
  const onKey = (i, e) => {
    if (e.key === 'Backspace') { e.preventDefault(); const arr = cells.slice(); if (arr[i]) { arr[i] = ''; set(arr.join(''), i); } else if (i > 0) { arr[i - 1] = ''; set(arr.join(''), i - 1); } }
    else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); refs.current[i - 1]?.focus(); }
    else if (e.key === 'ArrowRight' && i < 5) { e.preventDefault(); refs.current[i + 1]?.focus(); }
  };
  const onPaste = (i, e) => { const d = (e.clipboardData?.getData('text') || '').replace(/\D/g, ''); if (!d) return; e.preventDefault(); set((v.slice(0, i) + d).slice(0, 6), i + d.length, e.target.form); };
  return <div className="otp" role="group" aria-label={label || 'Code'}>{cells.map((c, i) => <input key={i} ref={(el) => (refs.current[i] = el)} className={'otp-box' + (c ? ' on' : '')} inputMode="numeric" pattern="[0-9]*" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={i === 0 ? 6 : 1} aria-label={(label || 'Code') + ' ' + (i + 1)} value={c} onChange={(e) => onInput(i, e)} onKeyDown={(e) => onKey(i, e)} onPaste={(e) => onPaste(i, e)} onFocus={(e) => e.target.select()} required={i === 0} />)}</div>;
}
