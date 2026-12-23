// Wocheneinkauf: Oberfläche und Abgleich mit der Datenbank.
// Jede Änderung wird sofort angezeigt, in eine Warteschlange gelegt und der Reihe nach gesendet.
// Ohne Empfang bleibt die Schlange auf dem Handy liegen und geht später raus.
'use strict';
(() => {
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CONFIG = window.EK_CONFIG || {};
const TAKT_MS = 12000;

const lesen = (k, sonst) => { try { return JSON.parse(localStorage.getItem('einkauf.' + k)) ?? sonst; } catch { return sonst; } };
const merken = (k, v) => { try { localStorage.setItem('einkauf.' + k, JSON.stringify(v)); } catch { /* Speicher voll oder gesperrt */ } };

let konto = lesen('konto', null);        // { code, familie, ich }
let wochen = lesen('wochen', {});        // Montag → Artikel
let rest = lesen('rest', { mitglieder: [], standard: [], oft: [] });
let schlange = lesen('schlange', []);    // noch nicht gesendete Aufrufe
let versatz = 0;                         // 0 = diese Woche, 1 = nächste …
let sendet = false, offline = false, stand = 0, einladung = null, bearbeitet = null;

const woche = () => Kern.montag(versatz);
const artikel = () => wochen[woche()];
const neueId = () => crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

// ---------- Datenbank ----------
async function rpc(fn, args) {
  const headers = { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey };
  if (!CONFIG.supabaseKey.startsWith('sb_')) headers.Authorization = 'Bearer ' + CONFIG.supabaseKey;
  const abbruch = new AbortController(), uhr = setTimeout(() => abbruch.abort(), 10000);
  try {
    const res = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args), signal: abbruch.signal });
    if (!res.ok) throw Object.assign(new Error(`${fn}: ${res.status}`), { status: res.status });
    return await res.json();
  } finally { clearTimeout(uhr); }
}

function sichern() {
  const ab = Kern.montag(-1);
  for (const w of Object.keys(wochen)) if (w < ab && w !== woche()) delete wochen[w];
  merken('wochen', wochen); merken('rest', rest); merken('schlange', schlange);
}

function auftrag(fn, args) {
  schlange.push({ fn, args }); stand++;
  sichern(); zeigen(); abgleich();
}

async function abgleich() {
  if (sendet || !konto) return;
  sendet = true;
  const fuer = konto;
  let nochmal = false;
  try {
    while (schlange.length) {
      const { fn, args } = schlange[0];
      let ok = true;
      try { ok = await rpc(fn, { p_code: fuer.code, ...args }); }
      // Vom Server abgelehnt (4xx): verwerfen, sonst hinge alles Weitere fest. Der neue Stand folgt gleich.
      catch (e) { if (!(e.status >= 400 && e.status < 500 && ![401, 403, 404, 408, 429].includes(e.status))) throw e; console.error(e); }
      if (konto !== fuer) return;
      if (ok === null) return abmelden('Dieser Familien-Code gilt nicht mehr.');
      schlange.shift(); sichern();
    }
    const w = woche(), vorher = stand;
    const s = await rpc('ek_stand', { p_code: fuer.code, p_woche: w });
    if (konto !== fuer) return;
    if (!s) return abmelden('Dieser Familien-Code gilt nicht mehr.');
    offline = false;
    // Wurde inzwischen etwas geändert oder geblättert, ist die Antwort veraltet
    if (stand !== vorher || w !== woche()) nochmal = true;
    else {
      wochen[w] = s.artikel;
      rest = { mitglieder: s.mitglieder, standard: s.standard, oft: s.oft };
      konto.familie = s.familie; merken('konto', konto);
      sichern();
    }
  } catch (e) { offline = true; console.warn(e); }
  finally { sendet = false; }
  zeigen();
  if (nochmal) abgleich();
}

// ---------- Anzeige ----------
// Nur bei echter Änderung neu zeichnen, sonst ginge ein Tippen während des Abgleichs verloren
function html(id, inhalt) { const el = $(id); if (el._html !== inhalt) { el._html = inhalt; el.innerHTML = inhalt; } }

function zeile(a) {
  const an = !!a.erledigt_am, neben = [];
  if (an) neben.push(`Besorgt von ${a.erledigt_von}`);
  else {
    if (a.wer) neben.push(a.wer === konto.ich ? 'Besorgst du' : `Besorgt ${a.wer}`);
    if (versatz === 0 && a.woche < woche()) neben.push('Von einer früheren Woche übrig');
  }
  return `<li class="${an ? 'an' : ''}" data-id="${esc(a.id)}">
    <button type="button" class="hak" role="checkbox" aria-checked="${an}" aria-label="${esc(a.name)} besorgt"><span><svg><use href="#i-haken"/></svg></span></button>
    <button type="button" class="eintrag"><span><span class="name">${esc(a.name)}</span>${neben.length ? `<small>${esc(neben.join(', '))}</small>` : ''}</span>${a.menge ? `<span class="menge">${esc(a.menge)}</span>` : ''}</button></li>`;
}

function zeigen() {
  $('start').hidden = !!konto; $('app').hidden = !konto;
  if (!konto) return;
  const seite = ['jede', 'familie'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'liste';
  for (const s of ['liste', 'jede', 'familie']) $('s-' + s).hidden = s !== seite;
  document.querySelectorAll('nav a').forEach((a) => a.hash === '#' + seite ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('plus').hidden = seite === 'familie';
  $('offline').hidden = !offline;
  $('offline').textContent = schlange.length ? 'Kein Empfang. Deine Änderungen werden später gesendet.' : 'Kein Empfang. Du siehst den letzten Stand.';

  const w = woche(), kw = `KW ${Kern.kalenderwoche(w)}`;
  $('wTitel').textContent = { '-1': 'Letzte Woche', 0: 'Diese Woche', 1: 'Nächste Woche' }[versatz] || kw;
  $('wDaten').textContent = Math.abs(versatz) <= 1 ? `${kw}, ${Kern.spanne(w)}` : Kern.spanne(w);
  $('wVor').disabled = versatz >= 8;

  const alle = artikel(), offen = (alle || []).filter((a) => !a.erledigt_am), fertig = (alle || []).filter((a) => a.erledigt_am);
  $('standText').textContent = !alle ? (offline ? 'Diese Woche ist ohne Empfang nicht verfügbar.' : 'Wird geladen …')
    : offen.length ? (offen.length === 1 ? 'Noch 1 Sache zu besorgen' : `Noch ${offen.length} Sachen zu besorgen`)
    : fertig.length ? 'Alles besorgt' : 'Noch nichts auf der Liste';
  $('balken').style.width = alle?.length ? `${fertig.length / alle.length * 100}%` : '0';
  const bekannt = new Set(Kern.KATEGORIEN.map(([k]) => k));
  html('offen', Kern.KATEGORIEN.map(([k, titel]) => {
    const teil = offen.filter((a) => (bekannt.has(a.kategorie) ? a.kategorie : 'sonstiges') === k);
    return teil.length ? `<h3>${esc(titel)}</h3><ul class="karte">${teil.map(zeile).join('')}</ul>` : '';
  }).join('') || (alle && !fertig.length ? '<p class="leer"><b>Was braucht ihr?</b>Tippt auf „Hinzufügen“ und schreibt zum Beispiel „2 l Milch“.</p>' : ''));
  $('fertigBox').hidden = !fertig.length;
  $('fertigTitel').textContent = `Schon besorgt (${fertig.length})`;
  html('fertig', fertig.sort((a, b) => b.erledigt_am.localeCompare(a.erledigt_am)).map(zeile).join(''));

  html('jedeListe', rest.standard.map((s) => `<li><span class="zeile">${esc(s.name)}${s.menge ? `<small>${esc(s.menge)}</small>` : ''}</span><button type="button" class="leise" data-std="${esc(s.id)}" aria-label="${esc(s.name)} entfernen">Entfernen</button></li>`).join('')
    || '<li><span class="zeile leer"><b>Noch nichts eingetragen</b>Setzt beim Hinzufügen den Haken bei „Jede Woche auf die Liste“.</span></li>');

  $('famName').textContent = konto.familie;
  $('famCode').textContent = konto.code.match(/.{4}/g).join('-');
  html('famListe', rest.mitglieder.map((m) => `<li><span class="zeile">${esc(m)}${m === konto.ich ? '<small>Das bist du</small>' : ''}</span></li>`).join(''));
}

// ---------- Liste ----------
function blaettern(n) { versatz = Math.min(8, versatz + n); stand++; zeigen(); abgleich(); }
$('wZurueck').onclick = () => blaettern(-1);
$('wVor').onclick = () => blaettern(1);

$('s-liste').addEventListener('click', (e) => {
  const id = e.target.closest('li')?.dataset.id, a = id && artikel()?.find((x) => x.id === id);
  if (!a) return;
  if (!e.target.closest('.hak')) return oeffnen(a);
  const an = !a.erledigt_am;
  a.erledigt_am = an ? new Date().toISOString() : null;
  a.erledigt_von = an ? konto.ich : null;
  auftrag('ek_abhaken', { p_ich: konto.ich, p_id: id, p_woche: woche(), p_erledigt: an });
});

// ---------- Artikel hinzufügen und ändern ----------
function speichern(a) {
  const liste = wochen[woche()] ||= [], i = liste.findIndex((x) => x.id === a.id);
  if (i < 0) liste.push(a); else liste[i] = a;
  auftrag('ek_speichern', { p_ich: konto.ich, p_id: a.id, p_woche: woche(), p_name: a.name, p_menge: a.menge, p_kategorie: a.kategorie, p_wer: a.wer, p_jede: a.jede });
}
const gleich = (x, y) => x.trim().toLowerCase() === y.trim().toLowerCase();
const schonDa = (name, ausser) => (artikel() || []).find((x) => !x.erledigt_am && x.id !== ausser && gleich(x.name, name));

function vorschlaege() {
  const t = Kern.zerlegen($('aName').value).name.toLowerCase();
  const passend = bearbeitet ? [] : rest.oft.filter((o) => !schonDa(o.name) && o.name.toLowerCase().includes(t) && o.name.toLowerCase() !== t).slice(0, 6);
  $('aOft').innerHTML = passend.map((o) => `<button type="button" data-oft="${esc(o.name)}">${esc(o.name)}</button>`).join('');
}
function oeffnen(a) {
  bearbeitet = a || null;
  $('aTitel').textContent = a ? 'Ändern' : versatz ? `Für ${$('wTitel').textContent}` : 'Hinzufügen';
  $('aOk').textContent = a ? 'Speichern' : 'Auf die Liste';
  $('aWeg').hidden = !a;
  $('aName').value = a?.name || ''; $('aMenge').value = a?.menge || ''; $('aMeldung').textContent = '';
  $('aKat').innerHTML = (a ? '' : '<option value="">Automatisch</option>') + Kern.KATEGORIEN.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
  $('aKat').value = a?.kategorie || '';
  $('aWer').innerHTML = '<option value="">Egal</option>' + [...new Set([...rest.mitglieder, a?.wer].filter(Boolean))].map((m) => `<option>${esc(m)}</option>`).join('');
  $('aWer').value = a?.wer || '';
  $('aJede').checked = a ? a.jede : location.hash === '#jede';
  vorschlaege();
  $('dArtikel').showModal();
  if (a) $('aOk').focus(); else $('aName').focus();
}
$('plus').onclick = () => oeffnen();
$('aName').oninput = () => { $('aMeldung').textContent = ''; vorschlaege(); };
$('aOft').onclick = (e) => {
  const o = rest.oft.find((x) => x.name === e.target.dataset.oft);
  if (!o) return;
  const menge = $('aMenge').value || Kern.zerlegen($('aName').value).menge || o.menge;
  $('aName').value = o.name; $('aMenge').value = menge; $('aKat').value = o.kategorie;
  $('fArtikel').requestSubmit();
};
$('fArtikel').onsubmit = (e) => {
  e.preventDefault();
  const roh = $('aName').value.trim();
  const teil = bearbeitet || $('aMenge').value.trim() ? { name: roh, menge: $('aMenge').value.trim() } : Kern.zerlegen(roh);
  if (!teil.name) return;
  const da = schonDa(teil.name, bearbeitet?.id);
  if (da) { $('aMeldung').textContent = `${da.name} steht schon auf der Liste.`; return; }
  const frueher = rest.oft.find((o) => gleich(o.name, teil.name));
  speichern({
    ...(bearbeitet || { id: neueId(), woche: woche(), von: konto.ich, erledigt_am: null, erledigt_von: null }), ...teil,
    kategorie: $('aKat').value || frueher?.kategorie || Kern.kategorieFuer(teil.name),
    wer: $('aWer').value, jede: $('aJede').checked,
  });
  if (bearbeitet) return $('dArtikel').close();
  // Offen lassen, damit man mehrere Sachen hintereinander eintippen kann
  const jede = $('aJede').checked;
  oeffnenNeu(jede); $('aMeldung').textContent = `${teil.name} ist auf der Liste.`;
};
function oeffnenNeu(jede) {
  $('aName').value = $('aMenge').value = $('aKat').value = '';
  $('aJede').checked = jede; vorschlaege(); $('aName').focus();
}
$('aWeg').onclick = () => {
  const id = bearbeitet.id;
  wochen[woche()] = (artikel() || []).filter((x) => x.id !== id);
  $('dArtikel').close(); auftrag('ek_loeschen', { p_id: id });
};
$('dArtikel').onclick = (e) => { if (e.target === $('dArtikel') || e.target.closest('.zu')) $('dArtikel').close(); };

function frage(titel, text, ja) {
  $('qTitel').textContent = titel; $('qText').textContent = text; $('qJa').textContent = ja;
  const d = $('dFrage'); d.returnValue = ''; d.showModal();
  return new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'ja'), { once: true }));
}
$('jedeListe').onclick = async (e) => {
  const id = e.target.dataset.std, s = rest.standard.find((x) => x.id === id);
  if (!s || !await frage(`${s.name} nicht mehr jede Woche?`, 'In dieser Woche bleibt der Eintrag auf der Liste, ab nächster Woche kommt er nicht mehr.', 'Entfernen')) return;
  rest.standard = rest.standard.filter((x) => x.id !== id);
  auftrag('ek_standard_loeschen', { p_id: id });
};

// ---------- Familie ----------
$('teilen').onclick = async () => {
  const url = `${location.origin}${location.pathname}#code=${konto.code}`;
  const text = `Unser Einkaufsplan (${konto.familie}). Falls die App nach einem Code fragt: ${$('famCode').textContent}`;
  try {
    if (navigator.share) return await navigator.share({ title: 'Wocheneinkauf', text, url });
    await navigator.clipboard.writeText(`${text}\n${url}`);
    $('teilen').textContent = 'Kopiert';
    setTimeout(() => { $('teilen').textContent = 'Einladung verschicken'; }, 2500);
  } catch (e) { if (e.name !== 'AbortError') prompt('Einladung kopieren:', url); }
};
function abmelden(grund = '') {
  konto = null; wochen = {}; schlange = []; rest = { mitglieder: [], standard: [], oft: [] };
  offline = false; versatz = 0; stand++;
  for (const k of ['konto', 'wochen', 'schlange', 'rest']) { try { localStorage.removeItem('einkauf.' + k); } catch { /* egal */ } }
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  history.replaceState(null, '', location.pathname);
  zeigen(); $('startFehler').textContent = grund;
}
$('abmelden').onclick = async () => {
  const text = schlange.length ? 'Achtung: Einige Änderungen sind noch nicht gesendet und gehen verloren.' : 'Zum Anmelden brauchst du wieder den Familien-Code.';
  if (await frage('Abmelden?', text, 'Abmelden')) abmelden();
};

// ---------- Start: gründen oder beitreten ----------
function schritt(name) { $('fName').hidden = !name; $('fBeitreten').hidden = $('fGruenden').hidden = name; }
async function versuch(form, tun) {
  const knopf = form.querySelector('.haupt'); knopf.disabled = true; $('startFehler').textContent = '';
  try { await tun(); } catch (e) { console.warn(e); $('startFehler').textContent = 'Keine Verbindung. Bitte nochmal versuchen.'; }
  knopf.disabled = false;
}
function drin(k) {
  einladung = null; konto = k; merken('konto', k); schritt(false);
  history.replaceState(null, '', location.pathname); zeigen(); abgleich(); scrollTo(0, 0);
}
async function codePruefen(code) {
  const r = await rpc('ek_einladung', { p_code: code });
  if (!r) { $('startFehler').textContent = 'Diesen Code gibt es nicht. Bitte nochmal prüfen.'; return; }
  einladung = r.code;
  $('nTitel').textContent = `Willkommen bei ${r.familie}`;
  $('nBekannt').innerHTML = r.mitglieder.map((m) => `<button type="button">${esc(m)}</button>`).join('');
  schritt(true);
}
const beitreten = (name) => versuch($('fName'), async () => {
  const k = await rpc('ek_beitreten', { p_code: einladung, p_name: name });
  if (k) drin(k); else $('startFehler').textContent = 'Beitreten hat nicht geklappt.';
});
$('fBeitreten').onsubmit = (e) => { e.preventDefault(); versuch(e.target, () => codePruefen($('bCode').value)); };
$('fName').onsubmit = (e) => { e.preventDefault(); if ($('bName').value.trim()) beitreten($('bName').value); };
$('nBekannt').onclick = (e) => { if (e.target.tagName === 'BUTTON') beitreten(e.target.textContent); };
$('nZurueck').onclick = () => { einladung = null; schritt(false); };
$('fGruenden').onsubmit = (e) => {
  e.preventDefault();
  versuch(e.target, async () => {
    const k = await rpc('ek_gruenden', { p_familie: $('gFamilie').value, p_name: $('gName').value });
    if (k) { drin(k); location.hash = 'familie'; } else $('startFehler').textContent = 'Anlegen hat nicht geklappt. Bitte morgen nochmal versuchen.';
  });
};
function einladungAusLink() {
  const m = location.hash.match(/^#code=([0-9A-Za-z-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  if (!konto) { $('bCode').value = m[1]; versuch($('fBeitreten'), () => codePruefen(m[1])); }
}

// ---------- Los ----------
addEventListener('hashchange', () => { einladungAusLink(); zeigen(); scrollTo(0, 0); });
addEventListener('online', abgleich);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { zeigen(); abgleich(); } });
setInterval(() => { if (!document.hidden) abgleich(); }, TAKT_MS);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.warn);

zeigen();
if (!CONFIG.supabaseUrl) $('startFehler').textContent = 'Die Datenbank ist noch nicht verbunden (config.js).';
else { einladungAusLink(); abgleich(); }
})();
