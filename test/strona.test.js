'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { czytajTabeleOcen, scalSrednie } = require('../lib/librus');
const { zarejestrujStrone, normalizujSciezke, stronaOcen } = require('../lib/strona');
const { HTML_OCENY, atrapaLibrusa } = require('./fixtures/atrapa');
const { _otwarte } = require('../lib/sejf');

/** Atrapa serwera HTTP Node-RED (express): trasy w _router.stack. */
function serwer() {
  const stack = [];
  const dodaj = (method) => (sciezka, handle) =>
    stack.push({ route: { path: sciezka, methods: { [method]: true }, stack: [{ handle }] } });
  return { _router: { stack }, get: dodaj('get'), post: dodaj('post') };
}

/** Wywołuje trasę jak przeglądarka; zwraca { status, naglowki, body }. */
function zadanie(app, method, sciezka, { cookie = '', body, query = {}, origin } = {}) {
  const warstwa = app._router.stack.find((w) => w.route.path === sciezka && w.route.methods[method]);
  if (!warstwa) return Promise.resolve({ status: 404, naglowki: {}, body: '' });
  return new Promise((resolve) => {
    const res = {
      kod: 200,
      naglowki: {},
      status(k) { this.kod = k; return this; },
      set(n) { Object.assign(this.naglowki, n); return this; },
      send(b) { resolve({ status: this.kod, naglowki: this.naglowki, body: String(b) }); },
    };
    const headers = { cookie, host: 'nr.local:1880' };
    if (origin) headers.origin = origin;
    const req = { headers, query, body, baseUrl: '', path: sciezka, ip: '10.0.0.1', secure: false };
    warstwa.route.stack[0].handle(req, res);
  });
}

function dane() {
  const { oceny, srednieLibrus } = czytajTabeleOcen(HTML_OCENY);
  return { uczen: 'Kowalski Jaś', klasa: '7 b', oceny, srednie: scalSrednie(oceny, srednieLibrus), srednieLibrus };
}

const wezel = (id = 'n1') => ({ id, warn() {} });
const ciastko = (odp) => odp.naglowki['Set-Cookie'].split(';')[0];

test('ścieżka strony: normalizacja i walidacja', () => {
  assert.equal(normalizujSciezke('librus/jas/'), '/librus/jas');
  assert.equal(normalizujSciezke('/Librus-Zosia_2'), '/Librus-Zosia_2');
  for (const zla of ['', '/', '../x', 'a b', 'a//b', 'oceny?x=1']) assert.equal(normalizujSciezke(zla), null, zla);
});

test('strona: bez hasła wyłączona, z hasłem – logowanie, ciasteczko, wylogowanie', async () => {
  const RED = { httpNode: serwer() };
  const stan = { dane: dane(), czas: '2026-11-25T09:45:00.000Z' };

  let zamknij = zarejestrujStrone(RED, wezel(), { sciezka: '/librus/jas', haslo: '', tytul: 'Jaś', stan: () => stan });
  assert.equal((await zadanie(RED.httpNode, 'get', '/librus/jas')).status, 503);
  zamknij();
  assert.equal(RED.httpNode._router.stack.length, 0);

  zamknij = zarejestrujStrone(RED, wezel(), { sciezka: '/librus/jas', haslo: 'tajne-123', tytul: 'Jaś', stan: () => stan });
  let odp = await zadanie(RED.httpNode, 'get', '/librus/jas');
  assert.equal(odp.status, 200);
  assert.match(odp.body, /type="password"/);
  assert.doesNotMatch(odp.body, /Matematyka/); // bez hasła nie widać ocen
  assert.equal(odp.naglowki['Cache-Control'], 'no-store');

  odp = await zadanie(RED.httpNode, 'post', '/librus/jas', { body: { haslo: 'zle' } });
  assert.equal(odp.status, 401);
  assert.match(odp.body, /Nieprawidłowe hasło/);

  odp = await zadanie(RED.httpNode, 'post', '/librus/jas', { body: { haslo: 'tajne-123' } });
  assert.equal(odp.status, 303);
  assert.equal(odp.naglowki.Location, '/librus/jas');
  assert.match(odp.naglowki['Set-Cookie'], /HttpOnly; SameSite=Strict/);
  const cookie = ciastko(odp);

  odp = await zadanie(RED.httpNode, 'get', '/librus/jas', { cookie: 'inne=1; ' + cookie });
  assert.equal(odp.status, 200);
  assert.match(odp.body, /Kowalski Jaś/);
  assert.match(odp.body, /Klasa 7 b/);

  odp = await zadanie(RED.httpNode, 'get', '/librus/jas', { cookie: cookie.replace(/=.*/, '=podrobione') });
  assert.match(odp.body, /type="password"/);

  odp = await zadanie(RED.httpNode, 'get', '/librus/jas', { cookie, query: { wyloguj: '1' } });
  assert.equal(odp.status, 303);
  assert.match(odp.naglowki['Set-Cookie'], /Max-Age=0/);
  zamknij();
});

test('strona: przedmioty alfabetycznie, średnia zaraz po nazwie, data w podpowiedzi', () => {
  const html = stronaOcen({ dane: dane(), czas: '2026-11-25T09:45:00.000Z' }, { tytul: 'Jaś' });
  const okres1 = html.slice(html.indexOf('class="okres k1"'), html.indexOf('class="okres k2"'));
  const okres2 = html.slice(html.indexOf('class="okres k2"'), html.indexOf('class="okres kR"'));
  // alfabetycznie: Język polski przed Matematyką
  assert.ok(okres2.indexOf('Język polski') < okres2.indexOf('Matematyka'));
  // Matematyka okres 1: Librus nie pokazuje średniej → wyliczona z wag (4,07*), zaraz po nazwie
  assert.match(okres1, /<b>Matematyka<\/b><span class="sr v-b" title="[^"]*wyliczona[^"]*">4,07\*<\/span>/);
  // ocena z wagą, poprawa w nawiasie, data w podpowiedzi
  assert.match(okres1, />4<s>\[1\]<\/s><sub>2<\/sub><span class="t"><b>17\.11\.2026<\/b>/);
  // pod oceną dzień (miesiąc jest w nagłówku kolumny) – widoczny bez najeżdżania
  assert.match(okres1, />4<s>\[1\]<\/s><sub>2<\/sub><span class="t">.*?<\/span><\/span><small>17<\/small><\/span>/);
  // „+” nie liczy się do średniej, ocena przewidywana osobno (pełna ramka)
  assert.match(okres1, /class="g v-x nl"[^>]*>\+/);
  assert.match(okres1, /class="g v-b k"[^>]*>4<span class="t"><b>08\.01\.2027<\/b><br>przewidywana śródroczna/);
  // aktywny jest okres 2 (są już oceny z II okresu)
  assert.match(html, /id="o2" checked/);
});

test('strona: średnia z Librusa ma pierwszeństwo, dane są escapowane', () => {
  const d = dane();
  d.srednieLibrus = { Matematyka: { 1: 4.25 } };
  d.srednie.Matematyka[1] = 4.25;
  d.oceny[0].komentarz = '<script>alert(1)</script>';
  d.uczen = 'Jaś <b>X</b>';
  const html = stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' }, { tytul: 'Jaś' });
  assert.match(html, /title="średnia ważona z Librusa">4,25<\/span>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Jaś &lt;b&gt;X&lt;\/b&gt;/);
});

test('dwoje dzieci: osobne strony; ta sama ścieżka w dwóch węzłach jest odrzucana', async () => {
  const RED = { httpNode: serwer() };
  const jas = zarejestrujStrone(RED, wezel('a'), { sciezka: '/librus/jas', haslo: 'h1', tytul: 'Jaś', stan: () => ({}) });
  const zosia = zarejestrujStrone(RED, wezel('b'), { sciezka: '/librus/zosia', haslo: 'h2', tytul: 'Zosia', stan: () => ({}) });
  assert.throws(
    () => zarejestrujStrone(RED, wezel('c'), { sciezka: '/librus/jas', haslo: 'h3', tytul: 'X', stan: () => ({}) }),
    /already used/,
  );
  // hasło Zosi nie otwiera strony Jasia
  const odp = await zadanie(RED.httpNode, 'post', '/librus/zosia', { body: { haslo: 'h2' } });
  const jasZCiastkiemZosi = await zadanie(RED.httpNode, 'get', '/librus/jas', { cookie: ciastko(odp) });
  assert.match(jasZCiastkiemZosi.body, /type="password"/);
  jas();
  zosia();
  assert.equal(RED.httpNode._router.stack.length, 0);
  // po zamknięciu ścieżka znów wolna (redeploy)
  zarejestrujStrone(RED, wezel('c'), { sciezka: '/librus/jas', haslo: 'h3', tytul: 'X', stan: () => ({}) })();
});

test('węzeł + sejf: przeniesienie z ustawień, oceny zaszyfrowane, restart = sejf zamknięty, hasło sejfu otwiera i loguje', async (t) => {
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  let pytania = 0;
  const atrapa = atrapaLibrusa().fetch;
  globalThis.fetch = (url, o) => {
    pytania++;
    return atrapa(url, o);
  };
  _otwarte.clear();

  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afya-librus-strona-'));
  const k = path.join(userDir, 'afya-librus');
  // jawny plik z wersji 1.4.x: widziane oceny i ostatni odczyt
  fs.mkdirSync(k, { recursive: true });
  const { oceny } = czytajTabeleOcen(HTML_OCENY);
  fs.writeFileSync(path.join(k, 'n1.json'), JSON.stringify({ widziane: oceny.map((o) => o.id), aktualizacja: '2026-11-30T10:00:00.000Z', ostatni: { dane: dane(), czas: '2026-11-30T10:00:00.000Z' } }));

  const httpNode = serwer();
  const uruchom = (credentials, config = {}) => {
    let Ctor;
    const w = { handlers: {}, statusy: [], wyslane: [], zapisaneDane: [] };
    const RED = {
      settings: { userDir },
      httpNode,
      util: { parseContextStore: (key) => ({ key }), cloneMessage: (v) => structuredClone(v) },
      nodes: {
        createNode(node, cfg) {
          node.id = cfg.id;
          node.credentials = credentials;
          node.on = (e, fn) => (w.handlers[e] = fn);
          node.status = (st) => w.statusy.push(st);
          node.warn = () => {};
          node.log = () => {};
          node.error = (e) => assert.fail(String(e));
          node.receive = (msg) => w.handlers.input(msg, (m) => w.wyslane.push(m), () => {});
          node.context = () => ({ global: { set() {} }, flow: { set() {} } });
          w.node = node;
        },
        registerType(_, c) { Ctor = c; },
        addCredentials: (id, c) => w.zapisaneDane.push([id, c]),
      },
    };
    require('../afya-librus.js')(RED);
    new Ctor({ id: 'n1', name: 'Librus – 1', sciezka: 'librus/jas', przypomnienieSejfu: 'raz', ...config });
    w.wyslij = (msg = {}) => new Promise((resolve) => w.handlers.input(msg, resolve, () => {}));
    w.zamknij = (usuniety = false) => new Promise((resolve) => w.handlers.close(usuniety, resolve));
    return w;
  };
  const czekajNa = async (warunek) => {
    for (let i = 0; i < 300 && !warunek(); i++) await new Promise((r) => setTimeout(r, 10));
  };
  const sejfu = (body, opcje = {}) => zadanie(httpNode, 'post', '/librus/jas', { ...opcje, body });
  const HASLO = 'bardzo tajne hasło';

  // 1) starsza wersja: login i hasło w ustawieniach węzła – nie są używane, dopóki nie ma sejfu
  let w = uruchom({ login: 'jk4410u', haslo: 'tajne', hasloStrony: 'strona-1' });
  assert.match(w.statusy.at(-1).text, /vault: create it on the page \/librus\/jas/);
  const m0 = await w.wyslij();
  assert.deepEqual([m0.payload.ok, m0.payload.sejf], [false, 'brak']);
  assert.match(m0.payload.tekstSejf, /sejf nie jest utworzony – otwórz stronę \/librus\/jas/);
  assert.equal(pytania, 0, 'bez sejfu – zero zapytań do Librusa');

  // 2) logowanie na stronę → „Utwórz sejf” z propozycją przeniesienia loginu z ustawień (tylko maska)
  const c = ciastko(await sejfu({ haslo: 'strona-1' }));
  const formularz = (await zadanie(httpNode, 'get', '/librus/jas', { cookie: c })).body;
  assert.match(formularz, /<h1>Utwórz sejf<\/h1>/);
  assert.match(formularz, /Imię dziecka[\s\S]*name="imie"[\s\S]*required/);
  assert.match(formularz, /<input type="checkbox" id="s-ust" name="zUstawien" value="1" checked> Użyj loginu i hasła z ustawień węzła \(login jk•••u\)/);
  assert.match(formularz, /Nie ma nic ważniejszego niż rodzina/);
  assert.ok(!formularz.includes('tajne') && !formularz.includes('jk4410u'), 'ani login, ani hasło nie trafiają na stronę');
  // CSRF, różne hasła, bez imienia
  const dobre = { akcja: 'sejf-utworz', imie: 'Jaś', zUstawien: '1', hasloSejfu: HASLO, hasloSejfu2: HASLO };
  assert.equal((await zadanie(httpNode, 'post', '/librus/jas', { cookie: c, body: dobre, origin: 'https://zla.example' })).status, 403);
  assert.match((await sejfu({ ...dobre, hasloSejfu2: 'inne hasło 123' }, { cookie: c })).body, /nie są takie same/);
  assert.match((await sejfu({ ...dobre, imie: ' ' }, { cookie: c })).body, /Wpisz imię dziecka/);
  assert.match((await sejfu({ ...dobre, hasloSejfu: 'krótkie', hasloSejfu2: 'krótkie' }, { cookie: c })).body, /co najmniej 10 znaków/);
  assert.ok(!fs.existsSync(path.join(k, 'n1-sejf.json')));

  // 3) utworzenie: login i hasło z ustawień → sejf; od razu sprawdzenie Librusa
  assert.equal((await sejfu(dobre, { cookie: c })).status, 303);
  await czekajNa(() => w.wyslane.length > 0);
  const m1 = w.wyslane[0].payload;
  assert.equal(m1.ok, true);
  assert.equal(m1.imie, 'Jaś');
  assert.equal(m1.pierwszyOdczyt, false, 'widziane oceny z jawnego pliku przeniesione – bez SMS-ów całym rokiem');
  assert.deepEqual(m1.nowe, []);
  assert.deepEqual(w.zapisaneDane, [['n1', { hasloStrony: 'strona-1' }]], 'login i hasło usunięte z ustawień węzła');
  assert.equal(w.node.credentials.login, undefined);
  assert.ok(!fs.existsSync(path.join(k, 'n1.json')), 'jawny plik skasowany');
  for (const f of fs.readdirSync(k)) {
    const tresc = fs.readFileSync(path.join(k, f));
    for (const jawne of ['tajne', 'jk4410u', 'Jaś', 'Kowalski', 'Matematyka']) assert.ok(!tresc.includes(jawne), `„${jawne}” jawnie w ${f}`);
  }
  let strona = (await zadanie(httpNode, 'get', '/librus/jas', { cookie: c })).body;
  assert.match(strona, /<b>Matematyka<\/b>/);
  assert.match(strona, /🔓 Sejf/);
  assert.match(w.statusy.at(-1).text, /ok|new grades|vault open/);

  // 4) restart Node-RED: sejf zamknięty – Librus nie jest pytany, SMS raz, strona prosi o hasło do sejfu
  await w.zamknij();
  _otwarte.clear();
  w = uruchom({ hasloStrony: 'strona-1' });
  assert.match(w.statusy.at(-1).text, /vault locked/);
  const przed = pytania;
  const z1 = await w.wyslij();
  const z2 = await w.wyslij();
  assert.equal(pytania, przed);
  assert.match(z1.payload.tekstSejf, /sejf zamknięty po restarcie Node-RED – oceny nie są sprawdzane. Otwórz stronę \/librus\/jas/);
  assert.equal(z2.payload.tekstSejf, '');
  const zamkniety = await zadanie(httpNode, 'get', '/librus/jas');
  assert.match(zamkniety.body, /🔒 Sejf zamknięty/);
  assert.match(zamkniety.body, /W sejfie: login do Librusa <b>jk•••u<\/b>/);
  assert.ok(!zamkniety.body.includes('Jaś'), 'przy zamkniętym sejfie imienia nie widać');
  const zle = await sejfu({ akcja: 'sejf-otworz', hasloSejfu: 'złe hasło 12345' });
  assert.equal(zle.status, 401);
  assert.match(zle.body, /Nieprawidłowe hasło do sejfu/);
  const otw = await sejfu({ akcja: 'sejf-otworz', hasloSejfu: HASLO });
  assert.equal(otw.status, 303);
  const c2 = ciastko(otw);
  await czekajNa(() => w.wyslane.length > 0);
  assert.equal(w.wyslane[0].payload.ok, true);
  strona = (await zadanie(httpNode, 'get', '/librus/jas', { cookie: c2 })).body;
  assert.match(strona, /<b>Matematyka<\/b>/);

  // 5) zarządzanie: sekcje zwinięte; zmiana imienia (login i hasło bez zmian); zła para haseł
  const zarz = (await zadanie(httpNode, 'get', '/librus/jas', { cookie: c2, query: { sejf: '1' } })).body;
  assert.match(zarz, /🔓 Sejf otwarty[\s\S]*W sejfie: <b>Jaś<\/b> · login do Librusa <b>jk•••u<\/b>[\s\S]*Dziecko i konto Librus[\s\S]*Zmień hasło do sejfu[\s\S]*Usuń sejf/);
  assert.doesNotMatch(zarz, /<details[^>]* open>/);
  const zleD = await sejfu({ akcja: 'sejf-dane', imie: 'Jasiek', hasloSejfu: 'złe hasło 12345' }, { cookie: c2 });
  assert.equal(zleD.status, 401);
  assert.match(zleD.body, /<details class="sek" open><summary>Dziecko i konto Librus<\/summary><p class="err">Nieprawidłowe hasło do sejfu/);
  w.wyslane.length = 0;
  const dane2 = await sejfu({ akcja: 'sejf-dane', imie: 'Jasiek', login: '', haslo: '', hasloSejfu: HASLO }, { cookie: c2 });
  assert.match(dane2.body, /<p class="ok">Zapisane w sejfie – sprawdzam Librusa/);
  await czekajNa(() => w.wyslane.length > 0);
  assert.equal(w.wyslane[0].payload.ok, true, 'login i hasło zostały');
  assert.equal(w.wyslane[0].payload.imie, 'Jasiek');
  assert.match((await zadanie(httpNode, 'get', '/librus/jas', { cookie: c2 })).body, /<h1>Jasiek<\/h1>/);

  // 6) zamknij → strona znowu pyta o hasło; usuń → zaszyfrowane oceny też znikają
  assert.equal((await sejfu({ akcja: 'sejf-zamknij' }, { cookie: c2 })).status, 303);
  assert.match((await zadanie(httpNode, 'get', '/librus/jas', { cookie: c2 })).body, /🔒 Sejf zamknięty/);
  await sejfu({ akcja: 'sejf-otworz', hasloSejfu: HASLO }, { cookie: c2 });
  assert.match((await sejfu({ akcja: 'sejf-usun', hasloSejfu: HASLO }, { cookie: c2 })).body, /Zaznacz „Tak, usuń sejf”/);
  assert.equal((await sejfu({ akcja: 'sejf-usun', hasloSejfu: HASLO, potwierdz: '1' }, { cookie: c2 })).status, 303);
  assert.deepEqual(fs.readdirSync(k), []);
  assert.match((await zadanie(httpNode, 'get', '/librus/jas', { cookie: c2 })).body, /<h1>Utwórz sejf<\/h1>/);
  await w.zamknij(true);

  // bez hasła i tokenu strony – nie ma gdzie utworzyć sejfu
  const bez = uruchom({}, { sciezka: 'librus/bez' });
  assert.match(bez.statusy.at(-1).text, /set a page password or token/);
  await bez.zamknij(true);
});

test('token w linku: strona bez logowania, zły token odrzucony, „tylko link” bez hasła', async () => {
  const RED = { httpNode: serwer() };
  const stan = { dane: dane(), czas: '2026-11-25T09:45:00.000Z' };
  const TOKEN = 'Abc_123-xyz';

  // hasło + token
  let zamknij = zarejestrujStrone(RED, wezel(), { sciezka: '/lustro', haslo: 'h', token: TOKEN, tytul: '', stan: () => stan });
  let odp = await zadanie(RED.httpNode, 'get', '/lustro', { query: { token: TOKEN } });
  assert.equal(odp.status, 200);
  assert.match(odp.body, /<b>Matematyka<\/b>/);
  assert.equal(odp.naglowki['Set-Cookie'], undefined); // token nie zakłada sesji
  assert.doesNotMatch(odp.body, /Wyloguj/); // na lustrze nie ma się z czego wylogować
  odp = await zadanie(RED.httpNode, 'get', '/lustro', { query: { token: 'zly' } });
  assert.equal(odp.status, 401);
  assert.match(odp.body, /Nieprawidłowy token/);
  assert.match((await zadanie(RED.httpNode, 'get', '/lustro')).body, /type="password"/); // bez tokenu – logowanie
  zamknij();

  // tylko token (bez hasła): bez linku nie da się wejść, formularz nie działa
  zamknij = zarejestrujStrone(RED, wezel(), { sciezka: '/lustro', token: TOKEN, stan: () => stan });
  odp = await zadanie(RED.httpNode, 'get', '/lustro');
  assert.equal(odp.status, 401);
  assert.match(odp.body, /tylko z linku z tokenem/);
  assert.equal((await zadanie(RED.httpNode, 'post', '/lustro', { body: { haslo: '' } })).status, 403);
  assert.equal((await zadanie(RED.httpNode, 'get', '/lustro', { query: { token: TOKEN } })).status, 200);
  zamknij();
});

test('własny tytuł strony: zakładka, nagłówek, logowanie', async () => {
  const html = stronaOcen({ dane: dane(), czas: '2026-11-25T09:45:00.000Z' }, { tytul: 'Oceny Jasia' });
  assert.match(html, /<title>Oceny Jasia<\/title>/);
  assert.match(html, /<h1>Oceny Jasia<\/h1><div class="sub">Kowalski Jaś · Klasa 7 b/);
  const bezTytulu = stronaOcen({ dane: dane(), czas: '2026-11-25T09:45:00.000Z' }, {});
  assert.match(bezTytulu, /<h1>Kowalski Jaś<\/h1><div class="sub">Klasa 7 b/);

  const RED = { httpNode: serwer() };
  const zamknij = zarejestrujStrone(RED, wezel(), { sciezka: '/x', haslo: 'h', tytul: 'Oceny Jasia', stan: () => ({}) });
  assert.match((await zadanie(RED.httpNode, 'get', '/x')).body, /<h1>Oceny Jasia<\/h1>/);
  zamknij();
});

test('po 10 błędnych tokenach adres jest blokowany', async () => {
  const RED = { httpNode: serwer() };
  const zamknij = zarejestrujStrone(RED, wezel(), { sciezka: '/x', token: 'dobry', stan: () => ({ dane: dane() }) });
  const proby = [];
  for (let i = 0; i < 10; i++) proby.push(zadanie(RED.httpNode, 'get', '/x', { query: { token: 'zly' + i } }));
  await Promise.all(proby);
  assert.equal((await zadanie(RED.httpNode, 'get', '/x', { query: { token: 'dobry' } })).status, 429);
  zamknij();
});

test('strona: uwagi nauczycieli w osobnej zakładce (najnowsze na górze, kolor wg rodzaju); bez czytania uwag – bez zakładki', () => {
  const d = dane();
  assert.doesNotMatch(stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' }), /for="oU"/);
  d.uwagi = [
    { id: 'a', tresc: 'Rozmawiał na lekcji', data: '2026-10-14', nauczyciel: 'Testowa Anna', rodzaj: 'negatywna', kategoria: 'Zachowanie' },
    { id: 'b', tresc: 'Pomoc przy <apelu>', data: '2026-11-05', nauczyciel: 'Przykładowy Jan', rodzaj: 'pozytywna', kategoria: 'Aktywność' },
  ];
  const html = stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' });
  assert.match(html, /<label for="oU">Uwagi<span class="ile">2<\/span><\/label>/);
  const uw = html.slice(html.indexOf('<section class="okres kU">'));
  assert.ok(uw.indexOf('2026-11-05') < uw.indexOf('2026-10-14'), 'najnowsza na górze');
  assert.match(uw, /<div class="u u-p"><div><div class="u-g"><b>2026-11-05<\/b><span class="u-r v-a">pozytywna<\/span><span>Aktywność<\/span><i>Przykładowy Jan<\/i><\/div><div class="u-t">Pomoc przy &lt;apelu&gt;<\/div>/);
  assert.match(uw, /<div class="u u-n">[\s\S]*<span class="u-r v-d">negatywna<\/span>/);
  d.uwagi = [];
  assert.match(stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' }), /Brak uwag\./);
});

test('strona: oceny w kolumnach miesięcy jak w dzienniku – nagłówek z miesiącami, puste miesiące, końcowe na końcu, początek okresu 2', () => {
  const d = dane();
  const html = stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' }, { tytul: 'Jaś' });
  const widokOkresu = (k) => html.slice(html.indexOf(`class="okres ${k}"`), html.indexOf('</section>', html.indexOf(`class="okres ${k}"`)));
  /** Nagłówki kolumn i komórki wiersza przedmiotu (tekst ocen w kolejnych kolumnach). */
  const tabela = (k) => {
    const w = widokOkresu(k);
    const naglowki = [...w.slice(w.indexOf('<thead>'), w.indexOf('</thead>')).matchAll(/<th[^>]*>(.*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
    const wiersz = (p) => {
      const t = w.slice(w.indexOf(`<b>${p}</b>`));
      return t.slice(0, t.indexOf('</tr>')).split('<td').slice(1).map((c) => [...c.matchAll(/tabindex="0">([^<]*)/g)].map((m) => m[1]).join(' '));
    };
    return { naglowki, wiersz };
  };
  const zakres = (o) => o.filter((x) => x.typ === 'biezaca' && !x.zastapiona);
  const miesiace = (sem) => [...new Set(zakres(d.oceny).filter((o) => sem === 'R' || o.semestr === sem).map((o) => o.data.slice(0, 7)))].sort();
  assert.ok(miesiace(1).length >= 1);

  const k1 = tabela('k1');
  assert.equal(k1.naglowki[0], 'Przedmiot');
  // każda ocena w kolumnie swojego miesiąca: Matematyka 4[1] z 2026-11-17 → kolumna „lis”
  const iLis = k1.naglowki.indexOf('lis') - 1;
  assert.ok(iLis >= 0, 'jest kolumna listopada');
  assert.match(k1.wiersz('Matematyka')[iLis], /\b4\b/);
  // ocena przewidywana w ostatniej kolumnie „końcowe”
  assert.equal(k1.naglowki.at(-1), 'końcowe');
  assert.match(k1.wiersz('Matematyka').at(-1), /^4$/);
  // miesiące bez przerw (puste też mają kolumnę), wg kalendarza
  const KROTKO = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
  const kolumnyMiesiecy = k1.naglowki.filter((n) => KROTKO.includes(n));
  for (let i = 1; i < kolumnyMiesiecy.length; i++) {
    assert.equal(KROTKO[(KROTKO.indexOf(kolumnyMiesiecy[i - 1]) + 1) % 12], kolumnyMiesiecy[i]);
  }
  // cały rok: gruba kreska tam, gdzie zaczyna się okres 2
  const R = widokOkresu('kR');
  assert.match(R, /<th scope="col" class="o2" title="[^"]*od tego miesiąca okres 2">/);
  assert.match(html, /<table class="dz"/);
});

test('strona: który okres otwiera się sam – okres 2 po pierwszej ocenie z okresu 2 albo po wystawionej ocenie śródrocznej', () => {
  const czas = '2026-11-25T09:45:00.000Z';
  const d = dane();
  const tylkoOkres1 = { ...d, oceny: d.oceny.filter((o) => o.semestr === 1) };
  assert.match(stronaOcen({ dane: tylkoOkres1, czas }), /id="o1" checked/);
  // przewidywana śródroczna jeszcze nie zamyka okresu 1
  assert.ok(tylkoOkres1.oceny.some((o) => /przewidywana śródroczna/.test(o.kategoria)));
  assert.doesNotMatch(stronaOcen({ dane: tylkoOkres1, czas }), /id="o2" checked/);
  // wystawiona śródroczna (okres 2 jeszcze bez ocen) – od razu okres 2
  const poKlasyfikacji = {
    ...tylkoOkres1,
    oceny: [...tylkoOkres1.oceny, { ...tylkoOkres1.oceny.find((o) => o.typ !== 'biezaca'), id: 'srodroczna', kategoria: 'śródroczna', data: '2027-01-27' }],
  };
  assert.match(stronaOcen({ dane: poKlasyfikacji, czas }), /id="o2" checked/);
  // są oceny z okresu 2 – okres 2
  assert.match(stronaOcen({ dane: d, czas }), /id="o2" checked/);
});

test('strona: zapowiedziane kartkówki i sprawdziany w zakładce „Sprawdziany” – od dziś, kolor wg typu; bez terminarza – bez zakładki', () => {
  const d = dane();
  assert.doesNotMatch(stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' }), /for="oS"/);
  const dzien = (przesuniecie) => {
    const t = new Date();
    t.setDate(t.getDate() + przesuniecie);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  };
  d.terminarz = [
    { id: 'x', data: dzien(-1), kiedy: 'wczoraj', przedmiot: 'Historia', rodzaj: 'sprawdzian', typ: 'sprawdzian', lekcja: 1 },
    { id: 'a', data: dzien(1), kiedy: 'pt 5.12, lekcja 3', przedmiot: 'Matematyka', rodzaj: 'kartkówka', typ: 'kartkowka', lekcja: 3, opis: 'Ułamki <zwykłe>', nauczyciel: 'Testowa Anna' },
    { id: 'b', data: dzien(4), kiedy: 'pn 8.12', przedmiot: 'Fizyka', rodzaj: 'sprawdzian', typ: 'sprawdzian', lekcja: null, godzina: '10:00' },
    { id: 'c', data: dzien(9), kiedy: 'sb 13.12', przedmiot: 'Biologia', rodzaj: 'projekt', typ: 'inne', lekcja: null },
  ];
  const html = stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' });
  assert.match(html, /<label for="oS">Sprawdziany<span class="ile">3<\/span><\/label>/);
  const sp = html.slice(html.indexOf('<section class="okres kS">'));
  assert.doesNotMatch(sp, /Historia/, 'miniony wpis znika');
  assert.match(
    sp,
    /<div class="u u-k"><div><div class="u-g"><b>pt 5\.12<\/b><span class="za">jutro<\/span><span>lekcja 3<\/span><span class="u-r v-c">kartkówka<\/span><i>Testowa Anna<\/i><\/div><div class="u-t"><b>Matematyka<\/b> – Ułamki &lt;zwykłe&gt;<\/div>/,
  );
  assert.match(sp, /<div class="u u-n">[\s\S]*za 4 dni[\s\S]*<span>10:00<\/span><span class="u-r v-d">sprawdzian<\/span>/);
  assert.match(sp, /<div class="u u-x">[\s\S]*Biologia/);
  d.terminarz = [];
  assert.match(stronaOcen({ dane: d, czas: '2026-11-25T09:45:00.000Z' }), /Brak zapowiedzianych kartkówek i sprawdzianów\./);
});
