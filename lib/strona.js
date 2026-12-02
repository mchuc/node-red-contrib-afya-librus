'use strict';
/**
 * Strona z ocenami serwowana przez węzeł (np. http://node-red:1880/afya/jas).
 *
 * Dostęp: hasło (formularz → ciasteczko HttpOnly z HMAC hasła, więc zmiana hasła
 * wylogowuje wszystkich) i/lub osobny token w linku ?token=… (bez logowania, np. na
 * lustrze lub tablecie). Bez hasła i tokenu strona się nie otwiera. Każda ścieżka
 * może należeć tylko do jednego węzła.
 *
 * Na tej stronie jest też sejf węzła: tu się go tworzy (imię dziecka, login i hasło do Librusa),
 * otwiera po restarcie Node-RED (hasło do sejfu loguje też na stronę), zamyka, zmienia i usuwa.
 */

const crypto = require('crypto');
const { maskaLoginu } = require('./sejf');

const SCIEZKA = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/i;
const DNI_SESJI = 30;
const zajete = new Map(); // ścieżka → id węzła

// ------------------------------------------------------------------ pomocnicze

const esc = (v) =>
  String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, (z) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[z]);

const liczba = (v) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : '');

function dataPl(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/** Krótka data pod oceną – miesiąc.dzień, bez roku (rok szkolny wiadomo jaki). */
function dataKrotka(iso) {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[1]}.${m[2]}` : '';
}

/** Sam dzień miesiąca pod oceną (miesiąc jest w nagłówku kolumny). */
function dzienMiesiaca(iso) {
  const m = /^\d{4}-\d{2}-(\d{2})/.exec(String(iso || ''));
  return m ? String(Number(m[1])) : '';
}

const MIESIACE = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
const MIESIACE_KROTKO = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

/** Kolejne miesiące 'RRRR-MM' od pierwszego do ostatniego (bez dziur – puste miesiące też mają kolumnę). */
function zakresMiesiecy(klucze) {
  const posortowane = [...new Set(klucze)].sort();
  if (!posortowane.length) return [];
  let [r, m] = posortowane[0].split('-').map(Number);
  const [rk, mk] = posortowane.at(-1).split('-').map(Number);
  const wynik = [];
  while (r < rk || (r === rk && m <= mk)) {
    wynik.push(`${r}-${String(m).padStart(2, '0')}`);
    if (++m > 12) {
      m = 1;
      r++;
    }
  }
  return wynik;
}

function czasPl(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Normalizuje ścieżkę z konfiguracji: „/afya/jas/” → „/afya/jas”; null, gdy niepoprawna. */
function normalizujSciezke(tekst) {
  const s = String(tekst || '').trim().replace(/^\/+|\/+$/g, '');
  return SCIEZKA.test(s) ? `/${s}` : null;
}

function tokenSesji(haslo, id) {
  return crypto.createHmac('sha256', String(haslo)).update(`afya-librus:${id}`).digest('base64url');
}

function rowne(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function ciasteczka(req) {
  const wynik = {};
  for (const para of String(req.headers.cookie || '').split(';')) {
    const i = para.indexOf('=');
    if (i > 0) wynik[para.slice(0, i).trim()] = decodeURIComponent(para.slice(i + 1).trim());
  }
  return wynik;
}

function czytajFormularz(req, limit = 4096) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    let dane = '';
    req.on('data', (c) => {
      dane += c;
      if (dane.length > limit) req.destroy();
    });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(dane))));
    req.on('error', () => resolve({}));
  });
}

/** Kolor oceny / średniej: 5–6 zielony, 4 niebieski, 3 żółty, 1–2 czerwony, reszta szara. */
function klasaWartosci(w) {
  if (typeof w !== 'number') return 'x';
  if (w >= 4.5) return 'a';
  if (w >= 3.5) return 'b';
  if (w >= 2.5) return 'c';
  return 'd';
}

// ------------------------------------------------------------------ HTML

const STYL = `
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--tx:#1d2125;--tx2:#5f6870;--ln:#e3e6ea;--pop:#1d2125;--popt:#fff;
--a:#e3f4ea;--at:#17663a;--b:#e4effb;--bt:#174f86;--c:#fbf1d9;--ct:#7a5300;--d:#fbe5e4;--dt:#9b2420;--x:#eef0f2;--xt:#4b5560;--acc:#3e9c86}
@media (prefers-color-scheme:dark){:root{--bg:#121416;--card:#1b1e21;--tx:#e9ecef;--tx2:#9aa4ad;--ln:#2c3136;--pop:#e9ecef;--popt:#121416;
--a:#163525;--at:#8fdcae;--b:#152c44;--bt:#9cc8f5;--c:#3a2f12;--ct:#f2cf7e;--d:#3d1918;--dt:#f4a19d;--x:#262a2e;--xt:#b8c0c7}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:920px;margin:0 auto;padding:20px 16px 40px}
.card{background:var(--card);border:1px solid var(--ln);border-radius:14px;padding:18px 20px}
header{display:flex;align-items:center;gap:14px;margin-bottom:14px}
.av{width:46px;height:46px;border-radius:50%;background:var(--b);color:var(--bt);display:flex;align-items:center;justify-content:center;font-weight:600}
h1{font-size:19px;margin:0;font-weight:600}.sub{color:var(--tx2);font-size:13px}
header nav{margin-left:auto;display:flex;gap:12px;font-size:13px}a{color:var(--acc)}
.warn{background:var(--c);color:var(--ct);border-radius:10px;padding:9px 12px;font-size:13px;margin-bottom:12px}
.tabs{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 4px}.tabs label{padding:6px 14px;border-radius:999px;border:1px solid var(--ln);cursor:pointer;font-size:14px;color:var(--tx2)}
input[name=okres]{position:absolute;opacity:0;pointer-events:none}
#o1:checked~.tabs label[for=o1],#o2:checked~.tabs label[for=o2],#oR:checked~.tabs label[for=oR],#oU:checked~.tabs label[for=oU],#oS:checked~.tabs label[for=oS]{background:var(--tx);color:var(--card);border-color:var(--tx)}
#o1:focus-visible~.tabs label[for=o1],#o2:focus-visible~.tabs label[for=o2],#oR:focus-visible~.tabs label[for=oR],#oU:focus-visible~.tabs label[for=oU],#oS:focus-visible~.tabs label[for=oS]{outline:2px solid var(--acc)}
.okres{display:none}#o1:checked~.k1,#o2:checked~.k2,#oR:checked~.kR,#oU:checked~.kU,#oS:checked~.kS{display:block}
.tabs .ile{font-size:12px;opacity:.75;margin-left:3px}
.u{display:grid;grid-template-columns:4px minmax(0,1fr);gap:0 12px;padding:10px 0;border-top:1px solid var(--ln)}
.u::before{content:"";border-radius:2px;background:var(--xt)}.u.u-p::before{background:var(--at)}.u.u-n::before{background:var(--dt)}.u.u-k::before{background:var(--ct)}
.u-g .za{font-size:11.5px}
.u-g{font-size:12.5px;color:var(--tx2);display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline}.u-g b{color:var(--tx);font-weight:600;font-variant-numeric:tabular-nums}
.u-r{font-size:11.5px;font-weight:600;padding:1px 8px;border-radius:6px}.u-t{margin-top:3px;white-space:pre-line;overflow-wrap:anywhere}
.tw{margin-top:4px}.dz{width:100%;border-collapse:collapse}
.dz th,.dz td{border-top:1px solid var(--ln);padding:8px 6px;vertical-align:middle;text-align:left}
.dz thead th{border-top:0;padding:4px 6px 6px;font-size:12px;font-weight:600;color:var(--tx2);text-transform:uppercase;letter-spacing:.04em;white-space:nowrap}
.dz td,.dz thead th:not(.p){border-left:1px dashed var(--ln)}.dz thead th.o2,.dz td.o2{border-left:2px solid var(--tx2)}.dz thead th.kon,.dz td.kon{border-left:2px solid var(--ln)}
.dz th.p{width:210px;font-weight:400;text-transform:none;letter-spacing:0;color:var(--tx)}.dz thead th.p .nz{font-size:12px;color:var(--tx2);text-transform:uppercase;letter-spacing:.04em;font-weight:600}
.dz tr.pusty th.p{color:var(--tx2)}
.p b{font-weight:500;margin-right:8px}.p .sr{white-space:nowrap}
.sr{font-size:12px;font-weight:600;padding:2px 8px;border-radius:6px}
.oc{display:flex;flex-wrap:wrap;gap:6px;align-items:flex-start}
.g{position:relative;display:inline-flex;align-items:baseline;padding:3px 9px;border:1.5px solid transparent;border-radius:7px;font-weight:600;cursor:default;outline:none}
.g sub{font-size:11px;font-weight:400;margin-left:1px}.g s{font-weight:400;opacity:.8;margin-left:1px;text-decoration:none}
.g.nl{background:transparent!important;border:1.5px dashed currentColor}.g.k{background:transparent!important;border:1.5px solid currentColor}
.g .t{display:none;position:absolute;bottom:calc(100% + 7px);left:50%;transform:translateX(-50%);z-index:5;width:max-content;max-width:260px;
background:var(--pop);color:var(--popt);border-radius:8px;padding:7px 10px;font-size:12px;font-weight:400;line-height:1.45;white-space:normal;text-align:left}
.g:hover .t,.g:focus .t{display:block}.t i{opacity:.75;font-style:normal}
.gw{display:inline-flex;flex-direction:column;align-items:center;gap:1px}
.gw small{font-size:10px;line-height:1;color:var(--tx2);font-variant-numeric:tabular-nums}
.sep{width:1px;align-self:stretch;background:var(--ln);margin:0 4px}.empty{color:var(--tx2);font-size:13px}
.v-a{background:var(--a);color:var(--at)}.v-b{background:var(--b);color:var(--bt)}.v-c{background:var(--c);color:var(--ct)}.v-d{background:var(--d);color:var(--dt)}.v-x{background:var(--x);color:var(--xt)}
footer{color:var(--tx2);font-size:12px;margin-top:12px;line-height:1.6}
.login{max-width:360px;margin:12vh auto 0}.login input{width:100%;padding:10px 12px;border:1px solid var(--ln);border-radius:9px;background:var(--bg);color:var(--tx);font-size:15px}
.login button{margin-top:12px;width:100%;padding:10px;border:0;border-radius:9px;background:var(--acc);color:#fff;font-size:15px;cursor:pointer}
.err{color:var(--dt);font-size:13px;margin-top:8px}.ok{color:var(--at);font-size:13.5px;margin-top:8px}
.sejf{max-width:560px;margin:8vh auto 0}.sejf h1{margin:0 0 6px}.sejf label{display:block;font-size:13px;color:var(--tx2);margin:12px 0 4px}
.sejf input[type=password],.sejf input[type=text]{width:100%;padding:9px 11px;border:1px solid var(--ln);border-radius:9px;background:var(--bg);color:var(--tx);font-size:15px}
.sejf button{margin-top:16px;padding:10px 18px;border:0;border-radius:9px;background:var(--acc);color:#fff;font-size:15px;cursor:pointer}
.sejf button.uw{background:var(--d);color:var(--dt)}.op{background:var(--x);color:var(--tx);border-radius:10px;padding:10px 12px;font-size:13.5px;margin:12px 0}
.sejf .rada{font-size:13px;color:var(--tx2);margin:8px 0 0}.sejf fieldset{border:1px solid var(--ln);border-radius:12px;padding:6px 14px 14px;margin:16px 0 0}
.sejf legend{font-weight:600;padding:0 6px}.sejf .ch{display:flex;gap:8px;align-items:flex-start;color:var(--tx);font-size:14px;margin-top:10px}.sejf .ch input{margin-top:3px}
form:has(#s-ust:checked) .z-reki{display:none}
.sejf details.sek{border:1px solid var(--ln);border-radius:12px;margin:12px 0 0;padding:0 14px}.sejf details.sek[open]{padding-bottom:14px}
.sejf details.sek>summary{cursor:pointer;list-style:none;font-weight:600;padding:12px 0;display:flex;align-items:center;gap:8px}
.sejf details.sek>summary::-webkit-details-marker{display:none}.sejf details.sek>summary::before{content:"▸";font-size:12px;color:var(--acc);transition:transform .2s}
.sejf details[open]>summary::before{transform:rotate(90deg)}.sejf details.sek-uw>summary{color:var(--dt)}
.sejf form.zam{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}.sejf form.zam button{margin-top:6px}.sejf form.zam .rada{margin:6px 0 0}
.rodzina{font-size:12.5px;color:var(--tx2);margin:14px 0 0}
@media (max-width:600px){.tw{overflow-x:auto}.dz{width:max-content;min-width:100%}
.dz th.p{position:sticky;left:0;z-index:1;background:var(--card);box-shadow:1px 0 0 var(--ln);width:auto;min-width:130px;max-width:150px}.dz td{min-width:56px}.dz td .oc{max-width:118px}
.g .t{bottom:auto;top:calc(100% + 7px)}header{flex-wrap:wrap}header>div:nth-child(2){flex:1 1 0;min-width:0}header nav{margin-left:0;width:100%;padding-left:60px}}
`;

function szkielet(tytul, tresc, { odswiez = 0 } = {}) {
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
${odswiez ? `<meta http-equiv="refresh" content="${odswiez}">` : ''}<title>${esc(tytul)}</title><style>${STYL}</style></head>
<body><main>${tresc}</main></body></html>`;
}

function stronaLogowania({ tytul, blad = '' } = {}) {
  return szkielet(
    tytul,
    `<form class="card login" method="post">
<h1>${esc(tytul)}</h1><p class="sub">Podaj hasło do strony z ocenami.</p>
<input type="password" name="haslo" autocomplete="current-password" autofocus required aria-label="Hasło">
${blad ? `<p class="err">${esc(blad)}</p>` : ''}<button type="submit">Pokaż oceny</button></form>`,
  );
}

function komunikat(tytul, tresc) {
  return szkielet(tytul, `<div class="card login"><h1>${esc(tytul)}</h1><p class="sub">${esc(tresc)}</p></div>`);
}

// ------------------------------------------------------------------ sejf (imię dziecka, login i hasło do Librusa)

/** Co jest w sejfie – imię tylko przy otwartym sejfie (w pliku go nie ma jawnie), login zawsze w masce. */
function opisSejfu(opis, imie = '') {
  if (!opis || !opis.login) return '';
  return `<div class="op">W sejfie: ${imie ? `<b>${esc(imie)}</b> · ` : ''}login do Librusa <b>${esc(opis.login)}</b>, hasło do Librusa</div>`;
}

const RODZINA = '<p class="rodzina">🛡️ Nie ma nic ważniejszego niż rodzina – dlatego login, hasło i oceny dziecka są w sejfie.</p>';

/** Pola: imię dziecka, login i hasło do Librusa (tworzenie sejfu i zmiana danych). */
function polaDziecka({ zUstawien = null, imie = '', zmiana = false } = {}) {
  const wymagane = !zUstawien && !zmiana ? ' required' : '';
  const ust = zUstawien
    ? `<label class="ch"><input type="checkbox" id="s-ust" name="zUstawien" value="1" checked> Użyj loginu i hasła z ustawień węzła (login ${esc(zUstawien.login)})</label>
<p class="rada">Leżały w ustawieniach Node-RED (<code>flows_cred.json</code>) – <b>przeniesiemy je do sejfu jednorazowo</b> i usuniemy stamtąd przy najbliższym wdrożeniu. Odznacz, żeby wpisać inne.</p>`
    : '';
  return `<label for="s-imie">Imię dziecka</label><input type="text" id="s-imie" name="imie" value="${esc(imie)}" maxlength="40" autocomplete="off" required placeholder="np. Jaś">
${ust}<div class="z-reki"><label for="s-login">Login do Librusa${zmiana ? ' (puste – bez zmian)' : ''}</label><input type="text" id="s-login" name="login" autocomplete="off" spellcheck="false"${wymagane} placeholder="login rodzica lub ucznia">
<label for="s-haslo">Hasło do Librusa${zmiana ? ' (puste – bez zmian)' : ''}</label><input type="password" id="s-haslo" name="haslo" autocomplete="off"${wymagane}></div>`;
}

/**
 * Strony sejfu: 'zamkniety' – hasło do sejfu (po restarcie Node-RED), 'brak' – utworzenie sejfu,
 * 'zarzadzaj' – zamknij / dane dziecka / zmień hasło / usuń.
 */
function stronaSejfu(rodzaj, { tytul, opis = null, imie = '', blad = '', ok = '', powrot = '', zUstawien = null, otworz = '' } = {}) {
  const komunikaty = `${blad ? `<p class="err">${esc(blad)}</p>` : ''}${ok ? `<p class="ok">${esc(ok)}</p>` : ''}`;
  if (rodzaj === 'zamkniety') {
    return szkielet(
      tytul,
      `<form class="card login" method="post"><input type="hidden" name="akcja" value="sejf-otworz">
<h1>🔒 Sejf zamknięty</h1><p class="sub">Po restarcie Node-RED login, hasło do Librusa i zapisane oceny są zaszyfrowane. Podaj hasło do sejfu – do tego czasu oceny nie są sprawdzane ani pokazywane.</p>
${opisSejfu(opis)}<input type="password" name="hasloSejfu" autocomplete="current-password" autofocus required aria-label="Hasło do sejfu" placeholder="Hasło do sejfu">
${komunikaty}<button type="submit">Otwórz sejf</button></form>`,
    );
  }
  if (rodzaj === 'brak') {
    return szkielet(
      tytul,
      `<form class="card sejf" method="post" autocomplete="off"><input type="hidden" name="akcja" value="sejf-utworz">
<h1>Utwórz sejf</h1>
<p class="sub">Imię dziecka, login i hasło do Librusa trafiają tylko do pliku zaszyfrowanego Twoim hasłem. W sejfie jest też klucz, którym szyfrujemy oceny zapisane na dysku. Hasła do sejfu nie zapisujemy nigdzie – po każdym restarcie Node-RED strona poprosi o nie, a do tego czasu węzeł nie łączy się z Librusem.</p>
<fieldset><legend>Dziecko i konto Librus</legend>${polaDziecka({ zUstawien })}</fieldset>
<fieldset><legend>Hasło do sejfu</legend><label for="s-h1">Hasło (co najmniej 10 znaków)</label><input type="password" id="s-h1" name="hasloSejfu" autocomplete="new-password" required minlength="10">
<label for="s-h2">Powtórz hasło</label><input type="password" id="s-h2" name="hasloSejfu2" autocomplete="new-password" required minlength="10">
<p class="rada">Zapisz je w menedżerze haseł. Bez niego sejfu nie da się otworzyć – trzeba go usunąć i utworzyć od nowa (oceny pobierzemy z Librusa jeszcze raz).</p></fieldset>
${komunikaty}<button type="submit">Zaszyfruj i zapisz w sejfie</button>${RODZINA}</form>`,
    );
  }
  // zarządzanie otwartym sejfem – po jednej rozwijanej sekcji; komunikat trafia do sekcji, której dotyczy
  const sek = (klucz, tytulSekcji, tresc, klasa = '') =>
    `<details class="sek${klasa}"${otworz === klucz ? ' open' : ''}><summary>${tytulSekcji}</summary>${otworz === klucz ? komunikaty : ''}${tresc}</details>`;
  const hasloSejfu = (id) => `<label for="${id}">Hasło do sejfu</label><input type="password" id="${id}" name="hasloSejfu" autocomplete="current-password" required>`;
  return szkielet(
    tytul,
    `<div class="card sejf"><h1>🔓 Sejf otwarty</h1><p class="sub">Login, hasło do Librusa i klucz do zapisanych ocen są w pamięci Node-RED do restartu albo do zamknięcia sejfu.</p>${opisSejfu(opis, imie)}
${otworz ? '' : komunikaty}
<form method="post" class="zam"><input type="hidden" name="akcja" value="sejf-zamknij"><button type="submit">🔒 Zamknij sejf teraz</button>
<span class="rada">węzeł przestanie łączyć się z Librusem, aż ktoś poda hasło</span></form>
${sek(
  'dane',
  'Dziecko i konto Librus',
  `<form method="post" autocomplete="off"><input type="hidden" name="akcja" value="sejf-dane">
<p class="rada">Np. nowe hasło do Librusa po jego zmianie. Puste pole loginu albo hasła zostawia to, co jest w sejfie.</p>${polaDziecka({ imie, zmiana: true })}
${hasloSejfu('d-h')}<button type="submit">Zapisz w sejfie</button></form>`,
)}
${sek(
  'haslo',
  'Zmień hasło do sejfu',
  `<form method="post" autocomplete="off"><input type="hidden" name="akcja" value="sejf-zmien">
<label for="z-s">Obecne hasło</label><input type="password" id="z-s" name="hasloSejfu" autocomplete="current-password" required>
<label for="z-n1">Nowe hasło (co najmniej 10 znaków)</label><input type="password" id="z-n1" name="noweHaslo" autocomplete="new-password" required minlength="10">
<label for="z-n2">Powtórz nowe hasło</label><input type="password" id="z-n2" name="noweHaslo2" autocomplete="new-password" required minlength="10">
<button type="submit">Zmień hasło</button></form>`,
)}
${sek(
  'usun',
  'Usuń sejf',
  `<form method="post" autocomplete="off"><input type="hidden" name="akcja" value="sejf-usun">
<p class="rada">Usuwa zaszyfrowany plik z imieniem, loginem i hasłem <b>i zaszyfrowane oceny</b> – bez klucza z sejfu nie da się ich już otworzyć. Potem można utworzyć sejf od nowa; oceny pobierzemy z Librusa jeszcze raz (pierwsze sprawdzenie bez SMS).</p>
${hasloSejfu('u-h')}<label class="ch"><input type="checkbox" name="potwierdz" value="1" required> Tak, usuń sejf</label><button type="submit" class="uw">Usuń sejf</button></form>`,
  ' sek-uw',
)}
${powrot ? `<p class="rada"><a href="${esc(powrot)}">← wróć do ocen</a></p>` : ''}${RODZINA}</div>`,
  );
}

function chip(o, { dzien = false } = {}) {
  const nl = o.typ === 'biezaca' && !o.liczy;
  const klasa = `g v-${klasaWartosci(o.wartosc)}${o.typ !== 'biezaca' ? ' k' : nl ? ' nl' : ''}`;
  const szczegoly = [
    `<b>${esc(dataPl(o.data) || 'bez daty')}</b>`,
    esc(o.kategoria),
    o.waga !== null && o.waga !== undefined ? `waga ${esc(o.waga)}` : '',
    o.przed ? `poprawa z ${esc(o.przed)}` : '',
    o.nauczyciel ? `<i>${esc(o.nauczyciel)}</i>` : '',
    o.komentarz ? `„${esc(o.komentarz)}”` : '',
    nl ? '<i>nie liczy się do średniej</i>' : '',
  ].filter(Boolean);
  // w kolumnie miesiąca wystarczy dzień; poza nią miesiąc.dzień
  const krotka = dzien ? dzienMiesiaca(o.data) : dataKrotka(o.data);
  return `<span class="gw"><span class="${klasa}" tabindex="0">${esc(o.ocena)}${o.przed ? `<s>[${esc(o.przed)}]</s>` : ''}${
    o.waga !== null && o.waga !== undefined && o.typ === 'biezaca' ? `<sub>${esc(o.waga)}</sub>` : ''
  }<span class="t">${szczegoly.join('<br>')}</span></span>${krotka ? `<small>${krotka}</small>` : ''}</span>`;
}

function srednia(wartosc, zLibrusa) {
  if (typeof wartosc !== 'number') return '';
  const opis = zLibrusa ? 'średnia ważona z Librusa' : 'średnia ważona wyliczona z wag (Librus jej nie pokazuje)';
  return `<span class="sr v-${klasaWartosci(wartosc)}" title="${opis}">${liczba(wartosc)}${zLibrusa ? '' : '*'}</span>`;
}

/** Wystawiona ocena śródroczna (nie przewidywana) – okres 1 jest już zamknięty. */
const srodrocznaWystawiona = (o) => o.typ !== 'biezaca' && /śr[oó]droczn/i.test(o.kategoria || '') && !/przewidyw/i.test(o.kategoria || '');

/** Ocena końcowa roczna (przewidywana roczna / roczna) – ale nie „śródroczna”. */
const roczna = (kategoria) => /roczn/i.test(kategoria || '') && !/śr[oó]droczn/i.test(kategoria || '');

/**
 * Jeden widok (okres 1, okres 2 albo cały rok 'R') jak w dzienniku: przedmioty w wierszach (A–Z, średnia zaraz po
 * nazwie), na górze kolumny miesięcy – każda ocena w kolumnie swojego miesiąca, oceny końcowe w ostatniej kolumnie.
 */
function widok(dane, klucz) {
  const przedmioty = [...new Set((dane.oceny || []).map((o) => o.przedmiot))].sort((a, b) => a.localeCompare(b, 'pl'));
  if (!przedmioty.length) return '<p class="empty">Brak ocen.</p>';
  const zLibrusa = dane.srednieLibrus || {};
  const wOkresie = (o) => (klucz === 'R' ? true : o.semestr === klucz);
  const miesiac = (o) => (/^\d{4}-\d{2}/.test(String(o.data || '')) ? String(o.data).slice(0, 7) : '');
  const wiersze = przedmioty.map((p) => {
    const wszystkie = dane.oceny.filter((o) => o.przedmiot === p && !o.zastapiona);
    const biezace = wszystkie
      .filter((o) => o.typ === 'biezaca' && wOkresie(o))
      .sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')));
    const koncowe = wszystkie.filter((o) =>
      o.typ !== 'biezaca' && (klucz === 'R' ? roczna(o.kategoria) : o.semestr === klucz && !roczna(o.kategoria)),
    );
    const sr = (dane.srednie && dane.srednie[p] && dane.srednie[p][klucz]) ?? null;
    const lib = zLibrusa[p] && zLibrusa[p][klucz] !== undefined;
    return { p, biezace, koncowe, sr, lib };
  });

  // kolumny: miesiące od pierwszej do ostatniej oceny, ewentualnie „bez daty”, oceny końcowe
  const wszystkieBiezace = wiersze.flatMap((w) => w.biezace);
  const miesiace = zakresMiesiecy(wszystkieBiezace.map(miesiac).filter(Boolean));
  const bezDaty = wszystkieBiezace.some((o) => !miesiac(o));
  const zKoncowymi = wiersze.some((w) => w.koncowe.length);
  // cały rok: od tego miesiąca zaczyna się okres 2 (pionowa kreska)
  const poczatekOkresu2 = klucz === 'R' ? wszystkieBiezace.filter((o) => o.semestr === 2).map(miesiac).filter(Boolean).sort()[0] || '' : '';
  const klasaKolumny = (m) => (m && m === poczatekOkresu2 && m !== miesiace[0] ? ' class="o2"' : '');

  const naglowek = miesiace
    .map((m) => {
      const [r, mm] = m.split('-').map(Number);
      const opis = `${MIESIACE[mm - 1]} ${r}${m === poczatekOkresu2 && m !== miesiace[0] ? ' – od tego miesiąca okres 2' : ''}`;
      return `<th scope="col"${klasaKolumny(m)} title="${esc(opis)}">${MIESIACE_KROTKO[mm - 1]}</th>`;
    })
    .join('');
  const komorka = (oceny, dodatek = '') =>
    `<td${dodatek}>${oceny.length ? `<div class="oc">${oceny.map((o) => chip(o, { dzien: true })).join('')}</div>` : ''}</td>`;

  const tbody = wiersze
    .map(({ p, biezace, koncowe, sr, lib }) => {
      const kolumny = miesiace.map((m) => komorka(biezace.filter((o) => miesiac(o) === m), klasaKolumny(m))).join('');
      const bez = bezDaty ? komorka(biezace.filter((o) => !miesiac(o))) : '';
      const kon = zKoncowymi ? `<td class="kon">${koncowe.length ? `<div class="oc">${koncowe.map((o) => chip(o)).join('')}</div>` : ''}</td>` : '';
      const pusto = !biezace.length && !koncowe.length;
      return `<tr${pusto ? ' class="pusty"' : ''}><th scope="row" class="p"><b>${esc(p)}</b>${srednia(sr, lib)}</th>${kolumny}${bez}${kon}</tr>`;
    })
    .join('');
  const kolumn = miesiace.length + (bezDaty ? 1 : 0) + (zKoncowymi ? 1 : 0);
  return `<div class="tw"><table class="dz" style="--kol:${kolumn}"><thead><tr><th scope="col" class="p"><span class="nz">Przedmiot</span></th>${naglowek}${
    bezDaty ? '<th scope="col" title="oceny bez daty">bez daty</th>' : ''
  }${zKoncowymi ? `<th scope="col" class="kon" title="${klucz === 'R' ? 'przewidywana roczna / roczna' : 'przewidywana śródroczna / śródroczna'}">końcowe</th>` : ''}</tr></thead><tbody>${tbody}</tbody></table></div>`;
}

/** Rodzaj uwagi → klasa koloru: pozytywna zielona, negatywna czerwona, reszta szara. */
function rodzajUwagi(rodzaj) {
  const r = String(rodzaj || '').toLowerCase();
  if (r.startsWith('poz')) return 'p';
  if (r.startsWith('neg')) return 'n';
  return 'x';
}

/** Uwagi nauczycieli – najnowsze na górze; data zawsze RRRR-MM-DD. */
function widokUwag(uwagi) {
  const lista = [...uwagi].sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
  if (!lista.length) return '<p class="empty">Brak uwag.</p>';
  return lista
    .map((u) => {
      const k = rodzajUwagi(u.rodzaj);
      const kolor = k === 'p' ? 'v-a' : k === 'n' ? 'v-d' : 'v-x';
      return `<div class="u u-${k}"><div><div class="u-g"><b>${esc(u.data || 'bez daty')}</b>${
        u.rodzaj ? `<span class="u-r ${kolor}">${esc(u.rodzaj)}</span>` : ''
      }${u.kategoria ? `<span>${esc(u.kategoria)}</span>` : ''}${u.nauczyciel ? `<i>${esc(u.nauczyciel)}</i>` : ''}</div><div class="u-t">${esc(u.tresc)}</div></div></div>`;
    })
    .join('');
}

/** Typ wpisu terminarza → kolor: sprawdzian czerwony, kartkówka żółty, reszta szara. */
const KOLOR_TERMINU = { sprawdzian: ['n', 'v-d'], kartkowka: ['k', 'v-c'] };

/** Za ile dni (od dziś według czasu serwera): „dziś”, „jutro”, „za 3 dni”. */
function zaIle(data, dzis = new Date()) {
  const [r, m, d] = String(data).split('-').map(Number);
  const dni = Math.round((new Date(r, m - 1, d) - new Date(dzis.getFullYear(), dzis.getMonth(), dzis.getDate())) / 864e5);
  return dni <= 0 ? 'dziś' : dni === 1 ? 'jutro' : `za ${dni} dni`;
}

/** Zapowiedziane kartkówki i sprawdziany – od dziś, najbliższe na górze. */
function widokTerminarza(wpisy, dzis = new Date()) {
  const od = `${dzis.getFullYear()}-${String(dzis.getMonth() + 1).padStart(2, '0')}-${String(dzis.getDate()).padStart(2, '0')}`;
  const lista = wpisy.filter((w) => String(w.data || '') >= od);
  if (!lista.length) return '<p class="empty">Brak zapowiedzianych kartkówek i sprawdzianów.</p>';
  return lista
    .map((w) => {
      const [k, kolor] = KOLOR_TERMINU[w.typ] || ['x', 'v-x'];
      const kiedy = String(w.kiedy || w.data || '').split(',')[0];
      const pora = w.lekcja ? `lekcja ${w.lekcja}` : w.godzina || '';
      return `<div class="u u-${k}"><div><div class="u-g"><b>${esc(kiedy)}</b><span class="za">${esc(zaIle(w.data, dzis))}</span>${
        pora ? `<span>${esc(pora)}</span>` : ''
      }${w.rodzaj ? `<span class="u-r ${kolor}">${esc(w.rodzaj)}</span>` : ''}${w.nauczyciel ? `<i>${esc(w.nauczyciel)}</i>` : ''}</div><div class="u-t"><b>${esc(
        w.przedmiot,
      )}</b>${w.opis ? ` – ${esc(w.opis)}` : ''}</div></div></div>`;
    })
    .join('');
}

/** Cała strona z ocenami. stan = { dane, czas, blad, czasBledu, imie } (imie – z sejfu); dane.uwagi – gdy czytane */
function stronaOcen(stan, { tytul = '', nazwa = '', wyloguj = true, adresSejfu = '' } = {}) {
  const d = stan.dane;
  tytul = tytul || stan.imie || '';
  if (!d) {
    return komunikat(tytul || nazwa || 'Librus – oceny', stan.blad ? `Nie udało się jeszcze odczytać ocen: ${stan.blad}` : 'Oceny pojawią się po pierwszym sprawdzeniu Librusa.');
  }
  // otwiera się okres 2, gdy jest już ocena z okresu 2 albo wystawiona (nie przewidywana) ocena śródroczna –
  // granica okresów zależy od szkoły, więc decydują oceny, nie miesiąc
  const okresy = (d.oceny || []).filter((o) => o.typ === 'biezaca').map((o) => o.semestr);
  const biezacy = okresy.includes(2) || (d.oceny || []).some(srodrocznaWystawiona) ? 2 : 1;
  const inicjaly = String(d.uczen || '?').split(/\s+/).map((s) => s[0] || '').join('').slice(0, 2).toUpperCase();
  const blad =
    stan.blad && (!stan.czas || stan.czasBledu > stan.czas)
      ? `<div class="warn">Ostatnie sprawdzenie (${esc(czasPl(stan.czasBledu))}) nie udało się: ${esc(stan.blad)}. Poniżej oceny z ${esc(czasPl(stan.czas))}.</div>`
      : '';
  const zaznacz = (k) => (k === biezacy ? ' checked' : '');
  const zUwagami = Array.isArray(d.uwagi); // uwagi są na stronie tylko, gdy węzeł je czyta
  const zTerminarzem = Array.isArray(d.terminarz); // tak samo zapowiedziane sprawdziany (terminarz)
  const sprawdziany = zTerminarzem ? widokTerminarza(d.terminarz) : '';
  const ileSprawdzianow = zTerminarzem ? (sprawdziany.match(/class="u u-/g) || []).length : 0;
  return szkielet(
    tytul || `${d.uczen || 'Librus'} – oceny`,
    `<div class="card">
<header><div class="av" aria-hidden="true">${esc(inicjaly)}</div>
<div><h1>${esc(tytul || d.uczen || 'Uczeń')}</h1><div class="sub">${tytul && d.uczen ? `${esc(d.uczen)} · ` : ''}Klasa ${esc(d.klasa || '–')} · stan na ${esc(czasPl(stan.czas))}</div></div>
<nav>${adresSejfu ? `<a href="${esc(adresSejfu)}" title="Login i hasło do Librusa są w sejfie – zamknij, zmień, usuń">🔓 Sejf</a>` : ''}<a href="https://synergia.librus.pl/przegladaj_oceny/uczen" target="_blank" rel="noopener noreferrer">Librus</a>${
      wyloguj ? '<a href="?wyloguj=1">Wyloguj</a>' : ''
    }</nav></header>
${blad}
<input type="radio" name="okres" id="o1"${zaznacz(1)}><input type="radio" name="okres" id="o2"${zaznacz(2)}><input type="radio" name="okres" id="oR"${zaznacz('R')}>${
      zUwagami ? '<input type="radio" name="okres" id="oU">' : ''
    }${zTerminarzem ? '<input type="radio" name="okres" id="oS">' : ''}
<div class="tabs" role="tablist"><label for="o1">Okres 1</label><label for="o2">Okres 2</label><label for="oR">Cały rok</label>${
      zUwagami ? `<label for="oU">Uwagi<span class="ile">${d.uwagi.length}</span></label>` : ''
    }${zTerminarzem ? `<label for="oS">Sprawdziany<span class="ile">${ileSprawdzianow}</span></label>` : ''}</div>
<section class="okres k1">${widok(d, 1)}</section><section class="okres k2">${widok(d, 2)}</section><section class="okres kR">${widok(d, 'R')}</section>${
      zUwagami ? `<section class="okres kU">${widokUwag(d.uwagi)}</section>` : ''
    }${zTerminarzem ? `<section class="okres kS">${sprawdziany}</section>` : ''}
<footer>Oceny w kolumnach miesięcy (jak w dzienniku), pod oceną dzień; najedź na ocenę (albo dotknij), żeby zobaczyć szczegóły. Mała liczba przy ocenie to waga.
Ramka przerywana – ocena nie liczy się do średniej; pełna ramka – ocena przewidywana, śródroczna lub roczna (kolumna „końcowe”). W „Cały rok” gruba kreska – początek okresu 2.
Średnia ważona jest z Librusa; * – Librus jej nie pokazuje, więc wyliczona z wag.</footer></div>`,
    { odswiez: 900 },
  );
}

// ------------------------------------------------------------------ trasy HTTP

function wyslij(res, status, html, naglowki = {}) {
  res.status(status);
  res.set({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    ...naglowki,
  });
  res.send(html);
}

function usunTrasy(router, sciezka) {
  if (!router || !Array.isArray(router.stack)) return;
  for (let i = router.stack.length - 1; i >= 0; i--) {
    const warstwa = router.stack[i];
    if (warstwa.route && warstwa.route.path === sciezka && warstwa.route._afyaLibrus) router.stack.splice(i, 1);
  }
}

/**
 * Rejestruje stronę węzła. Zwraca funkcję sprzątającą (na node.on('close')).
 * opcje: { sciezka, haslo, token, tytul, nazwa, stan: () => ({ dane, czas, blad, czasBledu, imie }),
 *          sejf, naSejf: (co) => …, zUstawien: () => ({ login, haslo }) | null }
 *   haslo – formularz logowania + ciasteczko sesji na 30 dni,
 *   token – wejście bez logowania z linku ?token=… (np. lustro / tablet na ścianie),
 *   sejf  – sejf węzła (lib/sejf.js): bez niego tylko oceny, z nim także tworzenie / otwieranie sejfu,
 *   naSejf – węzeł dowiaduje się o otwarciu ('otwarty'), zamknięciu ('zamkniety') i usunięciu ('usuniety'),
 *   zUstawien – login i hasło z ustawień starszej wersji (do przeniesienia do sejfu).
 * Bez hasła i bez tokenu strona jest wyłączona.
 */
function zarejestrujStrone(RED, node, { sciezka, haslo = '', token = '', tytul = '', nazwa = '', stan, sejf = null, naSejf = () => {}, zUstawien = () => null }) {
  if (!RED.httpNode) throw new Error('no Node-RED HTTP server (is httpNodeRoot disabled?)');
  const wlasciciel = zajete.get(sciezka);
  if (wlasciciel && wlasciciel !== node.id) throw new Error(`path ${sciezka} is already used by another node`);
  zajete.set(sciezka, node.id);

  const naglowek = tytul || nazwa || 'Librus – oceny';
  const ciastko = `afya_librus_${String(node.id).replace(/[^a-z0-9]/gi, '')}`;
  const sesja = haslo ? tokenSesji(haslo, node.id) : '';
  const nieudane = new Map(); // ip → { ile, od }
  const OKNO = 15 * 60 * 1000;
  const loguj = (tekst) => (typeof node.log === 'function' ? node.log(tekst) : undefined);

  const zablokowany = (ip) => {
    const n = nieudane.get(ip);
    return !!n && Date.now() - n.od < OKNO && n.ile >= 10;
  };
  const porazka = (ip, co) => {
    const n = nieudane.get(ip);
    const teraz = Date.now();
    nieudane.set(ip, n && teraz - n.od < OKNO ? { ile: n.ile + 1, od: n.od } : { ile: 1, od: teraz });
    node.warn(`Page ${sciezka}: wrong ${co} (${ip})`);
    return new Promise((r) => setTimeout(r, 800));
  };
  const zalogowany = (req) => !!sesja && rowne(ciasteczka(req)[ciastko] || '', sesja);
  const ciasteczko = (req, wartosc, wiek) => {
    const https = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
    return `${ciastko}=${wartosc}; Path=/; Max-Age=${wiek}; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`;
  };
  const wylaczona = (res) =>
    wyslij(res, 503, komunikat(naglowek, 'Strona jest wyłączona: ustaw hasło strony albo token w konfiguracji węzła.'));
  const tylkoLink = (res, status = 401) =>
    wyslij(res, status, komunikat(naglowek, 'Ta strona otwiera się tylko z linku z tokenem.'));
  /** Adres strony (z tokenem, gdy weszliśmy linkiem) + opcjonalne parametry. */
  const adres = (req, kto, parametry = {}) => {
    const q = new URLSearchParams(parametry);
    if (kto && kto.token) q.set('token', kto.token);
    const t = q.toString();
    return `${req.baseUrl || ''}${req.path}${t ? `?${t}` : ''}`;
  };
  /** Login z ustawień węzła (starsza wersja) – tylko maska, bez hasła. */
  const opisZUstawien = () => {
    const d = zUstawien();
    return d ? { login: maskaLoginu(d.login) } : null;
  };

  /** POST z innej strony (CSRF) – nagłówek Origin inny niż nasz host. */
  const zInnejStrony = (req) => {
    const pochodzenie = req.headers.origin;
    if (!pochodzenie || pochodzenie === 'null') return false;
    try {
      return new URL(pochodzenie).host !== req.headers.host;
    } catch (_) {
      return true;
    }
  };

  /** Dostęp: token z linku (bez logowania) albo ciasteczko sesji. null = brak; 'blokada' / 'zly-token'. */
  async function dostep(req, tokenZ) {
    if (tokenZ !== undefined) {
      const ip = req.ip || '?';
      if (zablokowany(ip)) return 'blokada';
      if (token && rowne(String(tokenZ), token)) {
        nieudane.delete(ip);
        return { token: String(tokenZ) };
      }
      await porazka(ip, 'token');
      return 'zly-token';
    }
    return zalogowany(req) ? { token: '' } : null;
  }

  /** Strona „Sejf” (zarządzanie) dla zalogowanego. */
  const stronaZarzadzania = (req, kto, o = {}) =>
    stronaSejfu('zarzadzaj', { tytul: naglowek, opis: sejf.opis(), imie: (sejf.dane() || {}).imie || '', powrot: adres(req, kto), ...o });

  const get = async (req, res) => {
    if (!haslo && !token) return wylaczona(res);
    const q = req.query || {};
    if (q.wyloguj !== undefined) {
      return wyslij(res, 303, '', { Location: req.baseUrl + req.path, 'Set-Cookie': ciasteczko(req, '', 0) });
    }
    const kto = await dostep(req, q.token);
    if (kto === 'blokada') return wyslij(res, 429, komunikat(naglowek, 'Za dużo prób. Spróbuj za kilkanaście minut.'));
    if (kto === 'zly-token') {
      return haslo
        ? wyslij(res, 401, stronaLogowania({ tytul: naglowek, blad: 'Nieprawidłowy token w linku.' }))
        : tylkoLink(res);
    }
    const stanSejfu = sejf ? sejf.stan() : '';
    if (!kto) {
      // po restarcie: hasło do sejfu wystarcza też do zalogowania na stronę
      if (stanSejfu === 'zamkniety' && haslo) return wyslij(res, 200, stronaSejfu('zamkniety', { tytul: naglowek, opis: sejf.opis() }));
      return haslo ? wyslij(res, 200, stronaLogowania({ tytul: naglowek })) : tylkoLink(res);
    }
    if (stanSejfu === 'zamkniety') return wyslij(res, 200, stronaSejfu('zamkniety', { tytul: naglowek, opis: sejf.opis() }));
    if (stanSejfu === 'brak') return wyslij(res, 200, stronaSejfu('brak', { tytul: naglowek, zUstawien: opisZUstawien() }));
    if (stanSejfu && q.sejf !== undefined) return wyslij(res, 200, stronaZarzadzania(req, kto, { otworz: ['dane', 'haslo', 'usun'].includes(q.s) ? q.s : '' }));
    return wyslij(
      res,
      200,
      stronaOcen(stan(), { tytul, nazwa, wyloguj: !kto.token, adresSejfu: stanSejfu === 'otwarty' ? adres(req, kto, { sejf: '1' }) : '' }),
    );
  };

  const post = async (req, res) => {
    if (!haslo && !token) return wylaczona(res);
    const ip = req.ip || '?';
    if (zablokowany(ip)) {
      return wyslij(res, 429, stronaLogowania({ tytul: naglowek, blad: 'Za dużo prób. Spróbuj za kilkanaście minut.' }));
    }
    const formularz = await czytajFormularz(req);
    if (String(formularz.akcja || '').startsWith('sejf-')) return postSejf(req, res, req.query || {}, formularz);
    if (!haslo) return tylkoLink(res, 403);
    if (rowne(formularz.haslo || '', haslo)) {
      nieudane.delete(ip);
      return wyslij(res, 303, '', {
        Location: req.baseUrl + req.path,
        'Set-Cookie': ciasteczko(req, sesja, DNI_SESJI * 24 * 3600),
      });
    }
    await porazka(ip, 'password');
    return wyslij(res, 401, stronaLogowania({ tytul: naglowek, blad: 'Nieprawidłowe hasło.' }));
  };

  /** Sejf: otwórz (też jako logowanie), utwórz, zamknij, dane dziecka, zmień hasło, usuń. */
  async function postSejf(req, res, q, formularz) {
    if (!sejf) return wyslij(res, 404, komunikat(naglowek, 'Ten węzeł nie używa sejfu.'));
    if (zInnejStrony(req)) return wyslij(res, 403, komunikat(naglowek, 'Niedozwolone żądanie z innej strony.'));
    const ip = req.ip || '?';
    const akcja = formularz.akcja;
    const kto = await dostep(req, q.token);
    if (kto === 'blokada') return wyslij(res, 429, komunikat(naglowek, 'Za dużo prób. Spróbuj za kilkanaście minut.'));
    if (kto === 'zly-token') return haslo ? wyslij(res, 401, stronaLogowania({ tytul: naglowek, blad: 'Nieprawidłowy token w linku.' })) : tylkoLink(res);
    const naStrone = (naglowki = {}) => wyslij(res, 303, '', { Location: adres(req, kto), ...naglowki });
    const stanSejfu = sejf.stan();

    if (akcja === 'sejf-otworz') {
      if (!kto && !haslo) return tylkoLink(res, 403);
      if (stanSejfu !== 'zamkniety') return naStrone();
      try {
        await sejf.otworz(String(formularz.hasloSejfu || ''));
      } catch (err) {
        if (err.kod !== 'HASLO') return wyslij(res, 500, stronaSejfu('zamkniety', { tytul: naglowek, opis: sejf.opis(), blad: err.message }));
        await porazka(ip, 'vault password');
        return wyslij(res, 401, stronaSejfu('zamkniety', { tytul: naglowek, opis: sejf.opis(), blad: 'Nieprawidłowe hasło do sejfu.' }));
      }
      nieudane.delete(ip);
      loguj(`Page ${sciezka}: vault opened (${ip})`);
      naSejf('otwarty');
      // hasło do sejfu loguje też na stronę (gdy strona ma hasło i nie weszliśmy linkiem z tokenem)
      return naStrone(sesja && !(kto && kto.token) ? { 'Set-Cookie': ciasteczko(req, sesja, DNI_SESJI * 24 * 3600) } : {});
    }

    if (!kto) return haslo ? wyslij(res, 401, stronaLogowania({ tytul: naglowek })) : tylkoLink(res, 403);

    if (akcja === 'sejf-utworz') {
      if (stanSejfu !== 'brak') return naStrone();
      const zle = (tekst, status = 400) => wyslij(res, status, stronaSejfu('brak', { tytul: naglowek, blad: tekst, zUstawien: opisZUstawien() }));
      if (String(formularz.hasloSejfu || '') !== String(formularz.hasloSejfu2 || '')) return zle('Hasła do sejfu nie są takie same.');
      // jednorazowo: login i hasło z ustawień węzła (starsza wersja) → sejf
      const stare = formularz.zUstawien === '1' ? zUstawien() : null;
      if (formularz.zUstawien === '1' && !stare) return zle('W ustawieniach węzła nie ma już loginu i hasła – wpisz je.');
      try {
        await sejf.utworz({ imie: formularz.imie, ...(stare || { login: formularz.login, haslo: formularz.haslo }) }, String(formularz.hasloSejfu || ''));
      } catch (err) {
        return zle(err.kod ? err.message : `Nie udało się utworzyć sejfu: ${err.message}`, err.kod ? 400 : 500);
      }
      loguj(`Page ${sciezka}: vault created${stare ? ' from the node settings' : ''} (${ip})`);
      naSejf('otwarty');
      return naStrone();
    }

    if (stanSejfu !== 'otwarty') return naStrone();
    const zarzadzaj = (status, o) => wyslij(res, status, stronaZarzadzania(req, kto, o));

    if (akcja === 'sejf-zamknij') {
      sejf.zamknij();
      loguj(`Page ${sciezka}: vault closed (${ip})`);
      naSejf('zamkniety');
      return naStrone();
    }
    if (akcja === 'sejf-dane') {
      try {
        await sejf.zastap(String(formularz.hasloSejfu || ''), { imie: formularz.imie, login: formularz.login, haslo: formularz.haslo });
      } catch (err) {
        if (err.kod === 'HASLO') await porazka(ip, 'vault password');
        return zarzadzaj(err.kod === 'HASLO' ? 401 : err.kod ? 400 : 500, { blad: err.message, otworz: 'dane' });
      }
      loguj(`Page ${sciezka}: vault contents replaced (${ip})`);
      naSejf('otwarty');
      return zarzadzaj(200, { ok: 'Zapisane w sejfie – sprawdzam Librusa.', otworz: 'dane' });
    }
    if (akcja === 'sejf-zmien') {
      if (String(formularz.noweHaslo || '') !== String(formularz.noweHaslo2 || '')) return zarzadzaj(400, { blad: 'Nowe hasła nie są takie same.', otworz: 'haslo' });
      try {
        await sejf.zmienHaslo(String(formularz.hasloSejfu || ''), String(formularz.noweHaslo || ''));
      } catch (err) {
        if (err.kod === 'HASLO' && /Nieprawidłowe/.test(err.message)) await porazka(ip, 'vault password');
        return zarzadzaj(err.kod ? 400 : 500, { blad: err.message, otworz: 'haslo' });
      }
      loguj(`Page ${sciezka}: vault password changed (${ip})`);
      return zarzadzaj(200, { ok: 'Hasło do sejfu zmienione.', otworz: 'haslo' });
    }
    if (akcja === 'sejf-usun') {
      if (formularz.potwierdz !== '1') return zarzadzaj(400, { blad: 'Zaznacz „Tak, usuń sejf”.', otworz: 'usun' });
      try {
        await sejf.usun(String(formularz.hasloSejfu || ''));
      } catch (err) {
        if (err.kod === 'HASLO') await porazka(ip, 'vault password');
        return zarzadzaj(err.kod ? 400 : 500, { blad: err.message, otworz: 'usun' });
      }
      node.warn(`Page ${sciezka}: vault deleted (${ip})`);
      naSejf('usuniety');
      return naStrone();
    }
    return wyslij(res, 400, komunikat(naglowek, 'Nieznana akcja.'));
  }

  RED.httpNode.get(sciezka, get);
  RED.httpNode.post(sciezka, post);
  const router = RED.httpNode._router || RED.httpNode.router;
  if (router && Array.isArray(router.stack)) {
    router.stack.forEach((w) => {
      if (w.route && w.route.path === sciezka && (w.route.stack || []).some((s) => s.handle === get || s.handle === post)) {
        w.route._afyaLibrus = true;
      }
    });
  }

  return () => {
    usunTrasy(RED.httpNode._router || RED.httpNode.router, sciezka);
    if (zajete.get(sciezka) === node.id) zajete.delete(sciezka);
  };
}

module.exports = { zarejestrujStrone, normalizujSciezke, stronaOcen, stronaLogowania, stronaSejfu, tokenSesji, esc };
