'use strict';
// File unico generato: contiene tutte le funzioni del negozio. Rotte: /api/<nome>
const __defs = {}, __cache = {};
function __req(n) { if (__cache[n]) return __cache[n].exports; const m = (__cache[n] = { exports: {} }); __defs[n](m, m.exports); return m.exports; }
__defs['config'] = function (module, exports) {
'use strict';
// Catalogo prodotti. Gli ID dei prezzi Stripe si impostano come variabili d'ambiente su Netlify.
const PRODUCTS = {
  ARF:             { name: 'ARF',             plans: { month: 'STRIPE_PRICE_ARF_MONTH', year: 'STRIPE_PRICE_ARF_YEAR' } },
  MONITORAGGIO:    { name: 'MONITORAGGIO',    plans: { year: 'STRIPE_PRICE_MONITORAGGIO_YEAR' } },
  ESISTENZA_VITA:  { name: 'ESISTENZA_VITA',  plans: { year: 'STRIPE_PRICE_ESISTENZA_VITA_YEAR' } }
};
const MAX_OPERATORS = 200;
const TERMS_VERSION = '1.0', TERMS_DATE = '30 novembre 2026';
const CLIENT_TYPES = { societa: 'Società o ente (persona giuridica)', persona: 'Professionista o imprenditore individuale (persona fisica con partita IVA)' };
const MODULE_VERSION = '1.1';
const vatRate = (env) => { const v = Number(env.VAT_RATE); return v >= 0 && v < 100 ? v : 22; };
function priceId(env, sku, plan) {
  const p = PRODUCTS[sku]; if (!p || !p.plans[plan]) return null;
  return env[p.plans[plan]] || null;
}
module.exports = { PRODUCTS, MAX_OPERATORS, priceId, TERMS_VERSION, TERMS_DATE, CLIENT_TYPES, MODULE_VERSION, vatRate };

};
__defs['dates'] = function (module, exports) {
'use strict';
// Date contrattuali (art. 8-9). Tutti i calcoli sono in ora di Roma.
function romeStart(y, m, d) { // m: 0-11 ; ritorna secondi UNIX della mezzanotte di Roma
  for (const off of [1, 2]) {
    const t = Date.UTC(y, m, d, 0 - off, 0, 0);
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t));
    if (h === '00') return Math.floor(t / 1000);
  }
  return Math.floor(Date.UTC(y, m, d, -1) / 1000);
}
function romeParts(date) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date);
  const g = (t) => +f.find((x) => x.type === t).value;
  return { y: g('year'), m: g('month') - 1, d: g('day') };
}
// Prima data di addebito successiva all'Ordine.
// Annuale (art. 9.7): rinnovo addebitato il 20 dicembre; gli acquisti dal 1° al 31 dicembre non si rinnovano (art. 10.2): la data coincide con la fine della licenza (1° gennaio) e la sottoscrizione viene chiusa a fine periodo.
// Mensile ARF (art. 9.8): 1° del mese successivo.
function isDecember(now) { return romeParts(now).m === 11; }
function renewalAnchor(plan, now) {
  const p = romeParts(now);
  if (plan === 'year') return p.m === 11 ? romeStart(p.y + 1, 0, 1) : romeStart(p.y, 11, 20);
  return romeStart(p.y, p.m + 1, 1);
}
// Fine della licenza annuale in corso (mezzanotte di Roma del 1° gennaio successivo = 31 dicembre compreso)
function yearEnd(now) { return romeStart(romeParts(now).y + 1, 0, 1); }
// Parametri Stripe per la disdetta. Annuale: se la disdetta arriva dal 1° al 19 dicembre il rinnovo del 20 dicembre è già dovuto, quindi si chiude un anno dopo; altrimenti a fine periodo.
function stripeCancel(plan, now) {
  if (plan === 'year') {
    const p = romeParts(now);
    return p.m === 11 && p.d < 20 ? { cancel_at: romeStart(p.y + 1, 11, 19) } : { cancel_at_period_end: 'true' };
  }
  return { cancel_at: cancelEffective(plan, now) };
}
// Data di cessazione a seguito di disdetta (secondi UNIX, mezzanotte del giorno successivo all'ultimo giorno di validità)
function cancelEffective(plan, now) {
  const p = romeParts(now);
  if (plan === 'year') {
    const beforeDeadline = p.m < 10 || (p.m === 10 && p.d <= 30); // entro il 30 novembre
    return romeStart(p.y + (beforeDeadline ? 1 : 2), 0, 1);
  }
  return romeStart(p.y, p.m + (p.d <= 15 ? 1 : 2), 1); // entro il 15 del mese
}
function toIso(sec) { return new Date(sec * 1000).toISOString(); }
module.exports = { isDecember, yearEnd, stripeCancel, renewalAnchor, cancelEffective, romeStart, romeParts, toIso };

};
__defs['tokens'] = function (module, exports) {
'use strict';
const crypto = require('crypto');
const b64 = (b) => Buffer.from(b).toString('base64url');
function sign(payload, secret, ttlSec, now) {
  const body = b64(JSON.stringify(Object.assign({}, payload, { exp: Math.floor((now || Date.now()) / 1000) + ttlSec })));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + sig;
}
function verify(token, secret, now) {
  if (!token || typeof token !== 'string' || !secret) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const exp = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(exp);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.exp || p.exp < Math.floor((now || Date.now()) / 1000)) return null;
    return p;
  } catch (e) { return null; }
}
module.exports = { sign, verify };

};
__defs['validate'] = function (module, exports) {
'use strict';
// Codice fiscale italiano: persone fisiche (16 car.) e soggetti giuridici (11 cifre, controllo come P.IVA)
const ODD = { 0:1,1:0,2:5,3:7,4:9,5:13,6:15,7:17,8:19,9:21,A:1,B:0,C:5,D:7,E:9,F:13,G:15,H:17,I:19,J:21,K:2,L:4,M:18,N:20,O:11,P:3,Q:6,R:8,S:12,T:14,U:16,V:10,W:22,X:25,Y:24,Z:23 };
function cfPersona(cf) {
  if (!/^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/.test(cf)) return false;
  let s = 0;
  for (let i = 0; i < 15; i++) { const c = cf[i]; s += i % 2 === 0 ? ODD[c] : (/\d/.test(c) ? +c : c.charCodeAt(0) - 65); }
  return String.fromCharCode(65 + (s % 26)) === cf[15];
}
function luhn11(v) {
  if (!/^\d{11}$/.test(v)) return false;
  let s = 0;
  for (let i = 0; i < 11; i++) { let n = +v[i]; if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; } s += n; }
  return s % 10 === 0;
}
function codiceFiscale(v) {
  v = String(v || '').toUpperCase().replace(/\s+/g, '');
  return cfPersona(v) || luhn11(v);
}
function email(v) { return typeof v === 'string' && v.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }
module.exports = { codiceFiscale, email, luhn11, cfPersona };

};
__defs['stripe'] = function (module, exports) {
'use strict';
const crypto = require('crypto');
// Client Stripe minimale via REST (nessuna dipendenza). `fetchImpl` iniettabile per i test.
function encode(obj, prefix, out) {
  out = out || [];
  Object.keys(obj).forEach((k) => {
    const v = obj[k]; if (v === undefined || v === null) return;
    const key = prefix ? prefix + '[' + k + ']' : k;
    if (Array.isArray(v)) v.forEach((x, i) => (x && typeof x === 'object') ? encode(x, key + '[' + i + ']', out) : out.push([key + '[' + i + ']', x]));
    else if (typeof v === 'object') encode(v, key, out);
    else out.push([key, v]);
  });
  return out;
}
function client(secretKey, fetchImpl) {
  const f = fetchImpl || fetch;
  async function call(method, path, params, idem) {
    const pairs = params ? encode(params) : [];
    const body = pairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
    const url = 'https://api.stripe.com/v1' + path + (method === 'GET' && body ? '?' + body : '');
    const res = await f(url, { method, headers: Object.assign({ Authorization: 'Bearer ' + secretKey, 'Content-Type': 'application/x-www-form-urlencoded' }, idem ? { 'Idempotency-Key': idem } : {}), body: method === 'GET' ? undefined : body });
    const json = await res.json();
    if (!res.ok) { const e = new Error((json.error && json.error.message) || 'Stripe error'); e.status = res.status; throw e; }
    return json;
  }
  return { get: (p, q) => call('GET', p, q), post: (p, b, idem) => call('POST', p, b, idem), del: (p) => call('DELETE', p) };
}
// Verifica firma webhook (header Stripe-Signature), tolleranza 5 minuti
function verifyWebhook(rawBody, header, secret, now) {
  if (!header || !secret) return false;
  const parts = {}; header.split(',').forEach((p) => { const [k, v] = p.split('='); (parts[k] = parts[k] || []).push(v); });
  const t = parts.t && parts.t[0]; if (!t || !parts.v1) return false;
  if (Math.abs((now || Date.now()) / 1000 - +t) > 300) return false;
  const exp = crypto.createHmac('sha256', secret).update(t + '.' + rawBody).digest('hex');
  return parts.v1.some((s) => s.length === exp.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(exp)));
}
module.exports = { client, verifyWebhook, encode };

};
__defs['store'] = function (module, exports) {
'use strict';
// Archivio chiave/valore. In produzione usa Netlify Blobs; nei test si inietta una Map.
function memory() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), set: async (k, v) => { m.set(k, JSON.stringify(v)); }, list: async (prefix) => [...m.keys()].filter((k) => k.startsWith(prefix)), _m: m };
}
function blobs() {
  let s = null; // connessione creata solo al primo uso
  const st = () => (s = s || require('@netlify/blobs').getStore('gm-shop'));
  return { get: async (k) => st().get(k, { type: 'json' }), set: async (k, v) => { await st().setJSON(k, v); },
    list: async (prefix) => { const r = await st().list({ prefix }); return (r.blobs || []).map((b) => b.key); } };
}
module.exports = { memory, blobs };

};
__defs['email'] = function (module, exports) {
'use strict';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Invio via Resend REST. Se manca la chiave, non invia (ritorna false) e il sito continua a funzionare.
async function send(env, fetchImpl, { to, subject, html, replyTo }) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM) return false;
  const res = await (fetchImpl || fetch)('https://api.resend.com/emails', { method: 'POST',
    headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.RESEND_FROM, to: Array.isArray(to) ? to : [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }) });
  return res.ok;
}
module.exports = { send, esc };

};
__defs['mails'] = function (module, exports) {
'use strict';
// Testi delle e-mail transazionali (italiano). Tutte le date in ora di Roma.
const { esc } = __req('email');
const { CLIENT_TYPES, MODULE_VERSION, TERMS_VERSION, TERMS_DATE } = __req('config');
const eur = (cents, cur) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: (cur || 'eur').toUpperCase(), useGrouping: 'always' }).format(cents / 100);
const dateIt = (iso) => new Date(iso).toLocaleDateString('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'long', year: 'numeric' });
const lastDay = (iso) => dateIt(new Date(new Date(iso).getTime() - 12 * 3600 * 1000).toISOString()); // giorno prima della mezzanotte di Roma
const wrap = (inner) => '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:640px">' + inner + '<hr style="border:0;border-top:1px solid #ddd;margin:24px 0"><p style="font-size:12px;color:#777">GM S.r.l.s. – Via Nazionale 196, 00184 Roma – P.IVA 15841801002 – PEC gmgt@legalmail.it</p></div>';
const row = (a, b) => '<tr><td style="padding:4px 12px 4px 0;color:#555;vertical-align:top">' + a + '</td><td style="padding:4px 0">' + b + '</td></tr>';

// Conferma d'Ordine (art. 2.2.d e 5.3): ricezione del pagamento, accettazione dell'Ordine, riepilogo di Moduli, Operatori, modalità e corrispettivi
function confermaOrdine({ lic, amounts, site, whenIso, validUntilIso, nextChargeIso, noRenew }) {
  const annual = lic.plan === 'year', c = lic.company;
  const ops = lic.operators.map((o, i) => '<tr><td style="padding:2px 12px 2px 0">' + (i + 1) + '.</td><td style="padding:2px 12px 2px 0">' + esc(o.name) + '</td><td style="padding:2px 0">' + esc(o.cf) + '</td></tr>').join('');
  const periodo = annual
    ? 'Licenza annuale, valida fino al <b>31 dicembre ' + new Date(validUntilIso).getUTCFullYear() + '</b> (il corrispettivo annuale è dovuto per l\'intero anno solare, art. 9.3–9.4).'
    : 'Licenza mensile, per mese di calendario (il mese iniziato è dovuto per intero, art. 9.8).';
  const rinnovo = annual
    ? (noRenew ? 'Acquisto effettuato dal 1° al 31 dicembre: la licenza scade il 31 dicembre e <b>non si rinnova automaticamente</b> (art. 10.2).'
      : 'Rinnovo automatico: il corrispettivo annuale dell\'anno successivo sarà addebitato il <b>20 dicembre</b> sul mezzo di pagamento salvato (art. 9.7). Per non rinnovare, invia la disdetta entro il <b>30 novembre</b> (art. 10.4).')
    : 'Addebito ricorrente: il Corrispettivo Mensile ARF è addebitato in via anticipata il primo giorno di ogni mese (prossimo addebito: <b>' + dateIt(nextChargeIso) + '</b>, art. 9.8). Disdetta ricevuta entro il giorno 15: efficace dall\'ultimo giorno del mese; dopo il 15: dall\'ultimo giorno del mese successivo (art. 10.9).';
  return wrap('<h2 style="margin:0 0 8px">Conferma d\'Ordine</h2>' +
    '<p>Gentile ' + esc(c.ref) + ',<br>confermiamo la <b>ricezione del pagamento</b> e l\'<b>accettazione dell\'Ordine</b> del ' + dateIt(whenIso) + '. Il Contratto è concluso ai sensi dell\'art. 5.3 delle Condizioni Generali di Licenza d\'Uso Software, versione ' + TERMS_VERSION + ' del ' + TERMS_DATE + '.</p>' +
    '<table style="border-collapse:collapse;margin:12px 0">' +
    row('Cliente', esc(c.name) + '<br><span style="color:#666">' + esc(CLIENT_TYPES[c.type] || '') + '</span>') + row('C.F. / P.IVA', esc(c.cf) + ' / ' + esc(c.vat)) + row('Sede', esc(c.address)) +
    row('Modulo Software', '<b>' + esc(lic.sku) + '</b> – versione ' + MODULE_VERSION) + row('Modalità', annual ? 'Annuale' : 'Mensile') +
    row('Operatori Finanziari', '<b>' + lic.operators.length + '</b>') + '</table>' +
    '<table style="border-collapse:collapse;font-size:14px;margin-bottom:12px">' + ops + '</table>' +
    '<table style="border-collapse:collapse;margin:12px 0">' +
    row('Corrispettivo per Operatore', eur(amounts.unit, amounts.currency) + (annual ? ' / anno' : ' / mese') + ' (IVA esclusa)') +
    row('Imponibile (' + lic.operators.length + ' × ' + eur(amounts.unit, amounts.currency) + ')', eur(amounts.net, amounts.currency)) +
    row('IVA ' + amounts.vatRate + '%', eur(amounts.vat, amounts.currency)) +
    row('<b>Totale pagato</b>', '<b>' + eur(amounts.total, amounts.currency) + '</b>') + '</table>' +
    '<p>' + periodo + '</p><p>' + rinnovo + '</p>' +
    '<p style="background:#f4f0e6;padding:14px 16px;border-radius:6px"><b>Chiave di licenza ' + esc(lic.sku) + '</b><br><span style="font-size:18px;letter-spacing:1px;font-family:monospace">' + esc(lic.key) + '</span></p>' +
    '<p><b>Come installare.</b> Scarica il programma dall\'area clienti: <a href="' + site + '/#/account">' + site + '/#/account</a> (accesso con link ricevuto via e-mail), installalo sui tuoi computer e inserisci la chiave di licenza. Il programma è concesso in modalità locale (On-Premise).</p>' +
    '<p><b>Fattura.</b> Dopo il pagamento emettiamo fattura elettronica sulla base dei dati indicati nell\'Ordine' + (c.sdi || c.pec ? ' (' + (c.sdi ? 'codice destinatario ' + esc(c.sdi) : '') + (c.sdi && c.pec ? ', ' : '') + (c.pec ? 'PEC ' + esc(c.pec) : '') + ')' : '') + '. Se i dati non sono corretti, scrivici subito.</p>' +
    '<p>Condizioni Generali (versione ' + TERMS_VERSION + '): <a href="' + site + '/#/condizioni">' + site + '/#/condizioni</a> – PDF: <a href="' + site + '/condizioni-generali-licenza-v1.0.pdf">scarica</a>. Conserva questa e-mail come Conferma d\'Ordine.</p>' +
    '<p>Accettazioni registrate: dichiarazione di attività professionale e poteri, Dichiarazione Operatori, Condizioni Generali e informativa privacy, approvazione specifica artt. 1341-1342 c.c. (art. 23.6), autorizzazione agli addebiti ricorrenti (artt. 9.7 e 9.8).</p>');
}
function rinnovoPagato({ lic, amountCents, currency, site, validUntilIso }) {
  return wrap('<h2 style="margin:0 0 8px">Rinnovo pagato</h2><p>Abbiamo ricevuto il pagamento di <b>' + eur(amountCents, currency) + '</b> (IVA inclusa) per il rinnovo della licenza <b>' + esc(lic.sku) + '</b> (' + lic.operators.length + ' Operatori Finanziari). La licenza è valida fino al <b>31 dicembre ' + new Date(validUntilIso).getUTCFullYear() + '</b>. La fattura elettronica sarà emessa secondo la normativa applicabile.</p><p>Area clienti: <a href="' + site + '/#/account">' + site + '/#/account</a></p>');
}
function pagamentoFallito({ lic, plan, url, site }) {
  const body = plan === 'year'
    ? '<p>L\'addebito del rinnovo annuale della licenza <b>' + esc(lic.sku) + '</b> non è andato a buon fine. Puoi pagare il rinnovo con il link qui sotto <b>entro il 31 dicembre</b> (art. 9.7). Se il pagamento non è effettuato entro il 31 dicembre, il rinnovo non si perfeziona e la licenza cessa il 31 dicembre, senza responsabilità del Licenziante.</p>'
    : '<p>L\'addebito mensile della licenza <b>' + esc(lic.sku) + '</b> non è andato a buon fine. Puoi pagare con il link qui sotto. Decorsi 7 giorni di calendario da questa comunicazione senza pagamento, la licenza può essere sospesa (art. 9.9).</p>';
  return wrap('<h2 style="margin:0 0 8px">Pagamento non riuscito</h2>' + body + (url ? '<p><a href="' + esc(url) + '" style="display:inline-block;background:#3b2a1d;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Paga ora</a></p>' : '') + '<p>Per aggiornare la carta: area clienti <a href="' + site + '/#/account">' + site + '/#/account</a>.</p>');
}
function promemoriaDisdetta({ lic, amountCents, currency, site }) {
  return wrap('<h2 style="margin:0 0 8px">Promemoria: rinnovo automatico della licenza ' + esc(lic.sku) + '</h2><p>La licenza si rinnoverà automaticamente per l\'anno successivo, con addebito il <b>20 dicembre</b>' + (amountCents ? ' (circa ' + eur(amountCents, currency) + ' IVA esclusa per ' + lic.operators.length + ' Operatori)' : '') + '.</p><p>Se non vuoi rinnovare, la disdetta va inviata <b>entro il 30 novembre</b> dall\'area clienti (<a href="' + site + '/#/account">' + site + '/#/account</a>) oppure via e-mail o PEC (art. 10.4).</p>');
}
function promemoriaOperatori({ lic, amountCents, currency, site }) {
  return wrap('<h2 style="margin:0 0 8px">Promemoria: Dichiarazione Operatori ' + esc(lic.sku) + '</h2><p>Entro il <b>15 dicembre</b> puoi confermare o aggiornare la Dichiarazione Operatori per l\'anno successivo (art. 4.6). In mancanza si intende confermata quella in vigore: oggi <b>' + lic.operators.length + ' Operatori Finanziari</b>' + (amountCents ? ', per un addebito di circa ' + eur(amountCents, currency) + ' (IVA esclusa) il <b>20 dicembre</b>' : '') + '.</p><p>Per <b>aggiungere</b> Operatori effettua un nuovo Ordine sul Sito: <a href="' + site + '/#/software">' + site + '/#/software</a>. Per <b>ridurre</b> Operatori o Moduli serviva la disdetta entro il 30 novembre (art. 10.4).</p><ul>' + lic.operators.map((o) => '<li>' + esc(o.name) + ' – ' + esc(o.cf) + '</li>').join('') + '</ul>');
}
module.exports = { confermaOrdine, rinnovoPagato, pagamentoFallito, promemoriaDisdetta, promemoriaOperatori, eur, dateIt, lastDay };

};
__defs['ctx'] = function (module, exports) {
'use strict';
// Dipendenze condivise; i test sostituiscono `ctx.override`.
const stripeLib = __req('stripe');
const storeLib = __req('store');
const ctx = { override: null };
function deps() {
  if (ctx.override) return ctx.override;
  const env = process.env;
  return { env, stripe: stripeLib.client(env.STRIPE_SECRET_KEY), store: storeLib.blobs(), fetch, now: () => Date.now() };
}
function json(status, obj) { return { statusCode: status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) }; }
function siteUrl(env) { return (env.SITE_URL || '').replace(/\/+$/, ''); }
module.exports = { ctx, deps, json, siteUrl };

};
__defs['auth'] = function (module, exports) {
'use strict';
const tokens = __req('tokens');
function who(event, d) {
  const h = event.headers || {};
  const t = h['x-token'] || h['X-Token'];
  const p = tokens.verify(t, d.env.AUTH_SECRET, d.now());
  return p && p.k === 'acct' ? p.email : null;
}
async function ownLicence(d, email, id) {
  const l = id && await d.store.get('licences/' + id);
  return l && l.email === email ? l : null;
}
// Le licenze con rinnovo hanno una sottoscrizione Stripe (id sub_...); gli acquisti annuali di dicembre sono pagamenti singoli senza sottoscrizione.
const hasSub = (l) => /^sub_/.test(l.id);
module.exports = { who, ownLicence, hasSub };

};
__defs['catalogo'] = function (module, exports) {
'use strict';
const { deps, json } = __req('ctx');
const { PRODUCTS, priceId, TERMS_VERSION, vatRate } = __req('config');
// GET /api/catalogo -> prezzi unitari (per Operatore Finanziario, IVA esclusa) letti da Stripe
exports.handler = async () => {
  const d = deps(); const out = {};
  try {
    for (const sku of Object.keys(PRODUCTS)) {
      out[sku] = {};
      for (const plan of Object.keys(PRODUCTS[sku].plans)) {
        const id = priceId(d.env, sku, plan);
        if (!id) continue;
        const p = await d.stripe.get('/prices/' + id);
        out[sku][plan] = { amount: p.unit_amount, currency: p.currency };
      }
    }
    return json(200, { products: out, publishableKey: d.env.STRIPE_PUBLISHABLE_KEY || null, termsVersion: TERMS_VERSION, vatRate: vatRate(d.env) });
  } catch (e) { return json(502, { error: 'catalogo_non_disponibile' }); }
};

};
__defs['checkout'] = function (module, exports) {
'use strict';
const { deps, json, siteUrl } = __req('ctx');
const { PRODUCTS, MAX_OPERATORS, priceId, TERMS_VERSION, CLIENT_TYPES, vatRate } = __req('config');
const V = __req('validate');
const D = __req('dates');
const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n || 200);
// POST /api/checkout -> crea la sessione Stripe Checkout (incorporata) e salva la Dichiarazione Operatori
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'metodo' });
  const d = deps(); let b;
  try { b = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { error: 'json' }); }
  const sku = b.sku, plan = b.plan, c = b.company || {}, ops = Array.isArray(b.operators) ? b.operators : [];
  if (!PRODUCTS[sku] || !PRODUCTS[sku].plans[plan]) return json(400, { error: 'prodotto' });
  // Dichiarazioni obbligatorie (Allegato B, punto 4): selezioni separate, tutte necessarie (art. 5.2)
  const a = b.accept || {};
  if (!['poteri', 'operatori', 'condizioni', 'clausole', 'addebito'].every((k) => a[k] === true)) return json(400, { error: 'accettazione' });
  if (b.termsVersion !== TERMS_VERSION) return json(400, { error: 'versione_condizioni' });
  const company = { type: CLIENT_TYPES[c.type] ? c.type : '', name: clean(c.name), cf: clean(c.cf, 16).toUpperCase().replace(/\s/g, ''), vat: clean(c.vat, 11).replace(/\s/g, ''), address: clean(c.address, 300),
    pec: clean(c.pec), sdi: clean(c.sdi, 7).toUpperCase(), email: clean(c.email), ref: clean(c.ref), role: clean(c.role, 100) };
  if (!company.type) return json(400, { error: 'tipo_cliente' });
  if (!company.name || !company.address || !company.ref) return json(400, { error: 'dati_cliente' });
  if (!V.email(company.email)) return json(400, { error: 'email' });
  if (!V.codiceFiscale(company.cf)) return json(400, { error: 'cf_cliente' });
  if (!V.luhn11(company.vat)) return json(400, { error: 'piva_cliente' });
  if (company.pec && !V.email(company.pec)) return json(400, { error: 'pec' });
  if (company.sdi && !/^[A-Z0-9]{7}$/.test(company.sdi)) return json(400, { error: 'sdi' });
  if (!ops.length || ops.length > MAX_OPERATORS) return json(400, { error: 'operatori' });
  const seen = new Set(); const operators = [];
  for (const o of ops) {
    const cf = clean(o.cf, 16).toUpperCase().replace(/\s/g, ''), name = clean(o.name);
    if (!name || !V.codiceFiscale(cf)) return json(400, { error: 'cf_operatore', detail: name || cf });
    if (seen.has(cf)) return json(400, { error: 'cf_duplicato', detail: cf });
    seen.add(cf); operators.push({ name, cf });
  }
  const id = priceId(d.env, sku, plan);
  if (!id || !siteUrl(d.env)) return json(503, { error: 'non_configurato' });
  try {
    const price = await d.stripe.get('/prices/' + id);
    if (!price.recurring || price.recurring.interval !== plan) return json(500, { error: 'prezzo_non_valido' });
    const n = operators.length, now = new Date(d.now());
    const anchor = D.renewalAnchor(plan, now), noRenew = plan === 'year' && D.isDecember(now);
    const tax = d.env.STRIPE_AUTOMATIC_TAX === '1', taxRate = d.env.STRIPE_TAX_RATE_ID ? [d.env.STRIPE_TAX_RATE_ID] : undefined;
    const net = price.unit_amount * n, rate = vatRate(d.env), vat = Math.round(net * rate / 100);
    // Pagamento unico del primo periodo (nessuna "prova gratuita" mostrata al cliente). La carta viene salvata e, dopo il pagamento, il webhook crea la sottoscrizione per i rinnovi (esclusi gli acquisti annuali di dicembre, art. 10.2).
    const session = await d.stripe.post('/checkout/sessions', {
      ui_mode: d.env.STRIPE_UI_MODE || 'embedded_page', mode: 'payment', customer_email: company.email, customer_creation: 'always',
      allowed_payment_method_types: ['card'],
      line_items: [{ price_data: { currency: price.currency, product: price.product, unit_amount: price.unit_amount, tax_behavior: 'exclusive' }, quantity: n, tax_rates: taxRate }],
      payment_intent_data: noRenew ? undefined : { setup_future_usage: 'off_session' },
      billing_address_collection: 'required', tax_id_collection: { enabled: true },
      automatic_tax: tax ? { enabled: true } : undefined,
      metadata: { sku, plan, operators: String(n), azienda: company.name.slice(0, 100) },
      return_url: siteUrl(d.env) + '/?session_id={CHECKOUT_SESSION_ID}#/grazie'
    });
    const ip = ((event.headers && (event.headers['x-nf-client-connection-ip'] || event.headers['x-forwarded-for'])) || '').split(',')[0].trim();
    await d.store.set('pending/' + session.id, { sku, plan, company, operators, createdAt: now.toISOString(), unit: price.unit_amount, net, vatRate: rate, vat, total: net + vat, currency: price.currency, price: id, taxRate: taxRate ? taxRate[0] : null, noRenew,
      accepted: { at: now.toISOString(), version: TERMS_VERSION, items: a, ip, ua: String((event.headers && event.headers['user-agent']) || '').slice(0, 200) } });
    return json(200, { clientSecret: session.client_secret, sessionId: session.id, firstPeriodEndsAt: D.toIso(anchor), net, vat, total: net + vat, vatRate: rate });
  } catch (e) { return json(502, { error: 'stripe', message: e.message }); }
};

};
__defs['stripe-webhook'] = function (module, exports) {
'use strict';
const crypto = require('crypto');
const { deps, json, siteUrl } = __req('ctx');
const { verifyWebhook } = __req('stripe');
const mail = __req('email');
function newKey(sku) {
  const g = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return 'GM-' + sku.slice(0, 3) + '-' + g() + g() + '-' + g() + g() + '-' + g() + g();
}
const D = __req('dates');
const M = __req('mails');
const { CLIENT_TYPES } = __req('config');
const now = (d) => new Date(d.now());
const subOf = (o) => (typeof o.subscription === 'string' ? o.subscription : o.subscription && o.subscription.id) ||
  (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription) || null;
async function onCompleted(d, s) {
  if (!['payment', 'subscription'].includes(s.mode) || s.payment_status !== 'paid') return;
  const pending = await d.store.get('pending/' + s.id);
  if (!pending) return;
  const at = now(d), annual = pending.plan === 'year', noRenew = annual && D.isDecember(at);
  const pi = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent && s.payment_intent.id;
  let subId = typeof s.subscription === 'string' ? s.subscription : s.subscription && s.subscription.id; // flusso precedente (sottoscrizione con prova)
  const known = await d.store.get('bysession/' + s.id);
  if (known) return; // idempotente
  if (subId) {
    // Flusso precedente: acquisti annuali di dicembre senza rinnovo (art. 10.2)
    if (noRenew) await d.stripe.post('/subscriptions/' + subId, { cancel_at_period_end: 'true' });
  } else if (!noRenew) {
    // Pagamento unico già incassato: si salva la carta come predefinita e si crea la sottoscrizione che parte dal primo rinnovo (stessa chiave di idempotenza per i tentativi di Stripe).
    if (!s.customer || !pi) throw new Error('dati_pagamento_mancanti');
    const p = await d.stripe.get('/payment_intents/' + pi);
    const pm = typeof p.payment_method === 'string' ? p.payment_method : p.payment_method && p.payment_method.id;
    if (!pm) throw new Error('carta_mancante');
    await d.stripe.post('/customers/' + s.customer, { invoice_settings: { default_payment_method: pm } });
    const sub = await d.stripe.post('/subscriptions', {
      customer: s.customer, items: [{ price: pending.price, quantity: pending.operators.length }], trial_end: D.renewalAnchor(pending.plan, at),
      default_tax_rates: pending.taxRate ? [pending.taxRate] : undefined,
      metadata: { sku: pending.sku, plan: pending.plan, operators: String(pending.operators.length), azienda: pending.company.name.slice(0, 100) }
    }, 'gm-sub-' + s.id);
    subId = sub.id;
  }
  const licId = subId || pi || s.id;
  if (await d.store.get('licences/' + licId)) return;
  const email = (pending.company.email || '').toLowerCase();
  const validUntil = annual ? D.toIso(D.yearEnd(at)) : null;
  const lic = { id: licId, sku: pending.sku, plan: pending.plan, key: newKey(pending.sku), customer: s.customer, sessionId: s.id, email,
    company: pending.company, operators: pending.operators, accepted: pending.accepted, status: 'active', createdAt: at.toISOString(), validUntil, noRenew };
  await d.store.set('licences/' + licId, lic);
  await d.store.set('bysession/' + s.id, { licence: licId });
  const idx = (await d.store.get('customers/' + email)) || { subs: [] };
  if (!idx.subs.includes(licId)) idx.subs.push(licId);
  await d.store.set('customers/' + email, idx);
  const td = s.total_details || {};
  const amounts = { unit: pending.unit, net: s.amount_subtotal != null ? s.amount_subtotal : pending.net, vat: td.amount_tax != null ? td.amount_tax : pending.vat,
    total: s.amount_total != null ? s.amount_total : pending.total, vatRate: pending.vatRate, currency: pending.currency };
  const site = siteUrl(d.env);
  const nextCharge = annual ? null : D.toIso(D.renewalAnchor('month', at));
  await mail.send(d.env, d.fetch, { to: email, subject: 'Conferma d\'Ordine – GM – Licenza ' + lic.sku,
    html: M.confermaOrdine({ lic, amounts, site, whenIso: at.toISOString(), validUntilIso: validUntil, nextChargeIso: nextCharge, noRenew }) });
  if (d.env.ADMIN_EMAIL) await mail.send(d.env, d.fetch, { to: d.env.ADMIN_EMAIL, subject: 'Nuovo acquisto ' + lic.sku + ' – ' + pending.company.name,
    html: '<p><b>' + mail.esc(pending.company.name) + '</b><br>' + mail.esc(CLIENT_TYPES[pending.company.type] || '') + '<br>C.F. ' + mail.esc(pending.company.cf) + ' – P.IVA ' + mail.esc(pending.company.vat) + '<br>' + mail.esc(pending.company.address) +
      '<br>PEC: ' + mail.esc(pending.company.pec || 'non indicata') + '<br>Codice destinatario: ' + mail.esc(pending.company.sdi || 'non indicato') + '<br>Email: ' + mail.esc(email) + '</p><p>' + mail.esc(lic.sku) + ' – licenza ' + (lic.plan === 'year' ? 'annuale' : 'mensile') + (noRenew ? ' (acquisto di dicembre: scade il 31 dicembre, nessun rinnovo)' : '') + ' – ' + lic.operators.length + ' operatori<br>Imponibile ' + M.eur(amounts.net, amounts.currency) + ' + IVA ' + M.eur(amounts.vat, amounts.currency) + ' = ' + M.eur(amounts.total, amounts.currency) + '<br>Id: ' + licId + '<br>Chiave: ' + lic.key + '<br>Da fatturare (fattura elettronica).</p><ul>' +
      lic.operators.map((o) => '<li>' + mail.esc(o.name) + ' – ' + mail.esc(o.cf) + '</li>').join('') + '</ul>' });
}
async function setStatus(d, subId, status) {
  const l = await d.store.get('licences/' + subId); if (!l) return;
  l.status = status; l.updatedAt = now(d).toISOString(); await d.store.set('licences/' + subId, l);
}
// Rinnovo annuale pagato (invoice.paid con billing_reason=subscription_cycle): la licenza vale un altro anno; se era in recupero (link di pagamento) si toglie la scadenza anticipata.
async function onInvoicePaid(d, o) {
  const subId = subOf(o); if (!subId || o.billing_reason !== 'subscription_cycle') return;
  const l = await d.store.get('licences/' + subId); if (!l || l.plan !== 'year') return;
  const prev = l.validUntil ? new Date(l.validUntil) : now(d);
  l.validUntil = D.toIso(D.romeStart(D.romeParts(new Date(prev.getTime() - 12 * 3600 * 1000)).y + 2, 0, 1));
  if (l.dunning) { await d.stripe.post('/subscriptions/' + subId, { cancel_at: '' }); l.dunning = false; l.status = 'active'; }
  await d.store.set('licences/' + subId, l);
  await mail.send(d.env, d.fetch, { to: l.email, subject: 'GM – Rinnovo licenza ' + l.sku + ' pagato', html: M.rinnovoPagato({ lic: l, amountCents: o.amount_paid, currency: o.currency, site: siteUrl(d.env), validUntilIso: l.validUntil }) });
}
// Addebito fallito: e-mail al cliente con link di pagamento (annuale: entro il 31 dicembre, altrimenti la licenza cessa il 31 dicembre; art. 9.7) e avviso all'amministratore.
async function onPaymentFailed(d, o) {
  const subId = subOf(o); const l = subId && await d.store.get('licences/' + subId);
  const flag = 'notices/failed/' + o.id;
  if (!await d.store.get(flag)) {
    await d.store.set(flag, { at: now(d).toISOString() });
    if (l) {
      if (l.plan === 'year' && o.billing_reason === 'subscription_cycle') {
        await d.stripe.post('/subscriptions/' + subId, { cancel_at: D.yearEnd(now(d)) }); l.dunning = true; await d.store.set('licences/' + subId, l);
      }
      await mail.send(d.env, d.fetch, { to: l.email, subject: 'GM – Pagamento non riuscito (licenza ' + l.sku + ')', html: M.pagamentoFallito({ lic: l, plan: l.plan, url: o.hosted_invoice_url, site: siteUrl(d.env) }) });
    }
    if (d.env.ADMIN_EMAIL) await mail.send(d.env, d.fetch, { to: d.env.ADMIN_EMAIL, subject: 'Pagamento non riuscito', html: '<p>Fattura ' + mail.esc(o.id) + ' – cliente ' + mail.esc(o.customer_email || o.customer) + (l ? ' – ' + mail.esc(l.sku) + ' / ' + l.plan : '') + '</p>' });
  }
}
exports.handler = async (event) => {
  const d = deps();
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body || '';
  const sig = event.headers && (event.headers['stripe-signature'] || event.headers['Stripe-Signature']);
  if (!verifyWebhook(raw, sig, d.env.STRIPE_WEBHOOK_SECRET, d.now())) return json(400, { error: 'firma' });
  let ev; try { ev = JSON.parse(raw); } catch (e) { return json(400, { error: 'json' }); }
  try {
    const o = ev.data.object;
    if (ev.type === 'checkout.session.completed') await onCompleted(d, o);
    else if (ev.type === 'customer.subscription.deleted') await setStatus(d, o.id, 'ended');
    else if (ev.type === 'customer.subscription.updated') await setStatus(d, o.id, o.status === 'canceled' ? 'ended' : o.status === 'past_due' || o.status === 'unpaid' ? 'suspended' : 'active');
    else if (ev.type === 'invoice.paid') await onInvoicePaid(d, o);
    else if (ev.type === 'invoice.payment_failed') await onPaymentFailed(d, o);
    return json(200, { received: true });
  } catch (e) { return json(500, { error: 'elaborazione' }); }
};

};
__defs['account-link'] = function (module, exports) {
'use strict';
const { deps, json, siteUrl } = __req('ctx');
const tokens = __req('tokens');
const mail = __req('email');
const V = __req('validate');
// POST /api/account-link {email} -> invia un link di accesso (risposta sempre uguale, per non rivelare chi è cliente)
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'metodo' });
  const d = deps(); let email;
  try { email = String(JSON.parse(event.body || '{}').email || '').trim().toLowerCase(); } catch (e) { return json(400, { error: 'json' }); }
  if (!V.email(email)) return json(400, { error: 'email' });
  try {
    const idx = await d.store.get('customers/' + email);
    if (idx && d.env.AUTH_SECRET) {
      const t = tokens.sign({ email, k: 'acct' }, d.env.AUTH_SECRET, 2 * 3600, d.now());
      const link = siteUrl(d.env) + '/#/account?t=' + t;
      await mail.send(d.env, d.fetch, { to: email, subject: 'GM – Accesso all\'area clienti', html: '<p>Per accedere alla tua area clienti usa questo link (valido 2 ore):</p><p><a href="' + link + '">Accedi</a></p><p>Se non hai richiesto l\'accesso, ignora questo messaggio.</p>' });
    }
  } catch (e) { /* risposta neutra */ }
  return json(200, { ok: true });
};

};
__defs['account'] = function (module, exports) {
'use strict';
const { deps, json } = __req('ctx');
const { who, hasSub } = __req('auth');
const D = __req('dates');
// GET /api/account (header x-token) -> licenze del cliente
exports.handler = async (event) => {
  const d = deps(); const email = who(event, d);
  if (!email) return json(401, { error: 'accesso' });
  const idx = (await d.store.get('customers/' + email)) || { subs: [] };
  const out = [];
  for (const id of idx.subs) {
    const l = await d.store.get('licences/' + id); if (!l) continue;
    let sub = null; if (hasSub(l)) { try { sub = await d.stripe.get('/subscriptions/' + id); } catch (e) {} }
    const item = sub && sub.items && sub.items.data && sub.items.data[0];
    const next = sub ? (sub.trial_end && sub.status === 'trialing' ? sub.trial_end : (item && item.current_period_end) || sub.current_period_end) : null;
    out.push({ id, sku: l.sku, plan: l.plan, key: l.key, operators: l.operators, company: l.company.name, status: sub ? sub.status : l.status,
      nextRenewal: next && !l.noRenew && !l.cancelAt ? D.toIso(next) : null, validUntil: l.validUntil || null, noRenew: !!l.noRenew,
      endsAt: l.cancelAt || (l.noRenew && l.validUntil) || (sub && sub.cancel_at ? D.toIso(sub.cancel_at) : null),
      cancelIfNow: D.toIso(D.cancelEffective(l.plan, new Date(d.now()))) });
  }
  return json(200, { email, licences: out });
};

};
__defs['download'] = function (module, exports) {
'use strict';
const { deps, json } = __req('ctx');
const { who, ownLicence, hasSub } = __req('auth');
// GET /api/download?licence=sub_... (header x-token) -> URL firmato (5 min) dell'installer, solo a pagamento avvenuto (art. 8.8)
exports.handler = async (event) => {
  const d = deps(); const email = who(event, d);
  if (!email) return json(401, { error: 'accesso' });
  const l = await ownLicence(d, email, event.queryStringParameters && event.queryStringParameters.licence);
  if (!l) return json(404, { error: 'licenza' });
  let status = l.status;
  if (hasSub(l)) { try { status = (await d.stripe.get('/subscriptions/' + l.id)).status; } catch (e) {} }
  // Annuale: la licenza vale fino al 31 dicembre anche se la sottoscrizione Stripe è già chiusa (disdetta) o in recupero pagamento (art. 9.7, 10.1)
  const yearOk = l.plan === 'year' && l.validUntil && d.now() < Date.parse(l.validUntil) && status !== 'incomplete_expired';
  if (!['active', 'trialing'].includes(status) && !yearOk) return json(403, { error: 'licenza_non_attiva' });
  const path = d.env['DOWNLOAD_PATH_' + l.sku], base = d.env.SUPABASE_URL, bucket = d.env.SUPABASE_BUCKET || 'installers';
  if (!path || !base || !d.env.SUPABASE_SERVICE_KEY) return json(503, { error: 'file_non_disponibile' });
  const res = await d.fetch(base + '/storage/v1/object/sign/' + bucket + '/' + path, { method: 'POST',
    headers: { Authorization: 'Bearer ' + d.env.SUPABASE_SERVICE_KEY, apikey: d.env.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 300 }) });
  if (!res.ok) return json(502, { error: 'file_non_disponibile' });
  const j = await res.json();
  return json(200, { url: base + '/storage/v1' + j.signedURL });
};

};
__defs['cancel'] = function (module, exports) {
'use strict';
const { deps, json } = __req('ctx');
const { who, ownLicence, hasSub } = __req('auth');
const D = __req('dates');
const mail = __req('email');
// POST /api/cancel {licence, action:'cancel'|'resume'} -> disdetta secondo artt. 9: annuale entro 30/11 (effetto 1/1); ARF mensile entro il 15 (effetto fine mese, altrimenti fine mese successivo)
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'metodo' });
  const d = deps(); const email = who(event, d);
  if (!email) return json(401, { error: 'accesso' });
  let b; try { b = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { error: 'json' }); }
  const l = await ownLicence(d, email, b.licence);
  if (!l) return json(404, { error: 'licenza' });
  try {
    if (b.action === 'resume') {
      if (l.noRenew) return json(400, { error: 'nessun_rinnovo' }); // acquisto annuale di dicembre: la licenza non si rinnova (art. 10.2)
      await d.stripe.post('/subscriptions/' + l.id, { cancel_at: '', cancel_at_period_end: 'false' });
      l.cancelAt = null; await d.store.set('licences/' + l.id, l);
      return json(200, { endsAt: null });
    }
    const nowD = new Date(d.now());
    const at = D.cancelEffective(l.plan, nowD); // data contrattuale di cessazione (mezzanotte di Roma)
    if (!l.noRenew && hasSub(l)) await d.stripe.post('/subscriptions/' + l.id, D.stripeCancel(l.plan, nowD));
    const iso = D.toIso(at);
    l.cancelAt = iso; await d.store.set('licences/' + l.id, l);
    await mail.send(d.env, d.fetch, { to: email, subject: 'GM – Disdetta registrata', html: '<p>La disdetta della licenza ' + mail.esc(l.sku) + ' è stata registrata. La licenza resterà valida fino al ' + iso.slice(0, 10) + ' compreso.</p>' });
    if (d.env.ADMIN_EMAIL) await mail.send(d.env, d.fetch, { to: d.env.ADMIN_EMAIL, subject: 'Disdetta ' + l.sku + ' – ' + l.company.name, html: '<p>Sub ' + l.id + ' valida fino al ' + iso.slice(0, 10) + ' compreso (cessa ' + iso + ')</p>' });
    return json(200, { endsAt: iso });
  } catch (e) { return json(502, { error: 'stripe', message: e.message }); }
};

};
__defs['portal'] = function (module, exports) {
'use strict';
const { deps, json, siteUrl } = __req('ctx');
const { who, ownLicence } = __req('auth');
// POST /api/portal {licence} -> Customer Portal Stripe (solo carta e fatture)
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'metodo' });
  const d = deps(); const email = who(event, d);
  if (!email) return json(401, { error: 'accesso' });
  let b; try { b = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { error: 'json' }); }
  const l = await ownLicence(d, email, b.licence);
  if (!l || !l.customer) return json(404, { error: 'licenza' });
  try {
    const s = await d.stripe.post('/billing_portal/sessions', { customer: l.customer, return_url: siteUrl(d.env) + '/#/account' });
    return json(200, { url: s.url });
  } catch (e) { return json(502, { error: 'stripe', message: e.message }); }
};

};
__defs['contatto'] = function (module, exports) {
'use strict';
const { deps, json } = __req('ctx');
const mail = __req('email');
const V = __req('validate');
// POST /api/contatto -> inoltra la richiesta del modulo contatti all'indirizzo ADMIN_EMAIL (via Resend)
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'metodo' });
  let b; try { b = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { error: 'json' }); }
  if (b.website) return json(200, { ok: true }); // honeypot anti-spam: finge successo
  const nome = String(b.nome || '').trim().slice(0, 120), email = String(b.email || '').trim().slice(0, 160);
  const area = ['Musica', 'Software', 'Altro'].includes(b.area) ? b.area : 'Altro';
  const msg = String(b.messaggio || '').trim().slice(0, 4000);
  if (!nome || !msg) return json(400, { error: 'campi' });
  if (!V.email(email)) return json(400, { error: 'email' });
  if (b.privacy !== true) return json(400, { error: 'privacy' });
  const d = deps();
  if (!d.env.ADMIN_EMAIL) return json(503, { error: 'non_configurato' });
  const ok = await mail.send(d.env, d.fetch, { to: d.env.ADMIN_EMAIL, replyTo: email, subject: 'Contatti sito [' + area + '] – ' + nome,
    html: '<p><b>Nome:</b> ' + mail.esc(nome) + '<br><b>Email:</b> ' + mail.esc(email) + '<br><b>Area:</b> ' + mail.esc(area) + '</p><p>' + mail.esc(msg).replace(/\n/g, '<br>') + '</p><p style="color:#888">Privacy accettata dal modulo del sito. Rispondi a questa email per scrivere al mittente.</p>' });
  return ok ? json(200, { ok: true }) : json(502, { error: 'invio' });
};

};
__defs['reminders'] = function (module, exports) {
'use strict';
const crypto = require('crypto');
const { deps, json, siteUrl } = __req('ctx');
const mail = __req('email');
const M = __req('mails');
const D = __req('dates');
const cronToken = (env) => crypto.createHmac('sha256', env.AUTH_SECRET || '').update('cron').digest('hex');
// GET /api/reminders (header x-cron) -> chiamata ogni giorno dalla funzione pianificata `cron`.
// 15-30 novembre: promemoria disdetta (termine 30/11, art. 10.4). 1-14 dicembre: promemoria Dichiarazione Operatori (termine 15/12, art. 4.6). Un solo invio per licenza e anno.
exports.handler = async (event) => {
  const d = deps(); const h = event.headers || {};
  if (!d.env.AUTH_SECRET || (h['x-cron'] || h['X-Cron']) !== cronToken(d.env)) return json(401, { error: 'accesso' });
  const p = D.romeParts(new Date(d.now()));
  const type = p.m === 10 && p.d >= 15 ? 'disdetta' : p.m === 11 && p.d <= 14 ? 'operatori' : null;
  if (!type) return json(200, { sent: 0, type: null });
  let sent = 0;
  for (const key of await d.store.list('licences/')) {
    const l = await d.store.get(key); if (!l || l.plan !== 'year' || l.noRenew || l.cancelAt || ['ended', 'suspended'].includes(l.status)) continue;
    const flag = 'notices/' + p.y + '/' + type + '/' + l.id;
    if (await d.store.get(flag)) continue;
    let amountCents = null, currency = 'eur';
    try { const s = await d.stripe.get('/subscriptions/' + l.id); const it = s.items.data[0]; amountCents = it.price.unit_amount * it.quantity; currency = it.price.currency; } catch (e) {}
    const f = type === 'disdetta' ? M.promemoriaDisdetta : M.promemoriaOperatori;
    const ok = await mail.send(d.env, d.fetch, { to: l.email, subject: type === 'disdetta' ? 'GM – Promemoria: disdetta entro il 30 novembre' : 'GM – Promemoria: Dichiarazione Operatori entro il 15 dicembre', html: f({ lic: l, amountCents, currency, site: siteUrl(d.env) }) });
    if (ok) { await d.store.set(flag, { at: new Date(d.now()).toISOString() }); sent++; }
  }
  return json(200, { sent, type });
};
exports.cronToken = cronToken;

};
const NAMES = ["catalogo","checkout","stripe-webhook","account-link","account","download","cancel","portal","contatto","reminders"];
exports.__req = __req;
exports.handler = async (event, context) => {
  const src = (event.rawUrl || '') + ' ' + (event.path || '');
  const m = /\/(catalogo|checkout|stripe-webhook|account-link|account|download|cancel|portal|contatto|reminders)(?=[/?\s]|$)/.exec(src);
  if (!m) return { statusCode: 404, body: '{"error":"rotta"}' };
  try { require('@netlify/blobs').connectLambda(event); } catch (e) { /* senza Blobs: solo le rotte che non lo usano */ }
  return __req(m[1]).handler(event, context);
};
