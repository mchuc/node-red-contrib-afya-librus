'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { HTML_OCENY, HTML_UWAGI, atrapaLibrusa } = require('./fixtures/atrapa');

const { utworzSejf, _otwarte } = require('../lib/sejf');

const HASLO_SEJFU = 'haslo-sejfu-123';

/**
 * Minimalny „RED” wystarczający do uruchomienia węzła bez Node-RED.
 * Imię, login i hasło trafiają do sejfu (otwartego – jak po podaniu hasła na stronie); w ustawieniach węzła
 * zostaje tylko hasło strony. sejf: false – bez sejfu (jak przed jego utworzeniem na stronie).
 */
function uruchomWezel({ login = 'rodzic', haslo = 'tajne', imie = 'Jaś', config = {}, sejf = true } = {}) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afya-librus-'));
  const s = utworzSejf(path.join(userDir, 'afya-librus', 'n1-sejf.json'));
  const gotowy = sejf ? s.utworz({ imie, login, haslo }, HASLO_SEJFU) : Promise.resolve();
  let Konstruktor;
  const kontekst = { global: new Map(), flow: new Map() };
  const sklep = (m) => ({
    get: (k, s) => m.get(`${s || 'default'}::${k}`),
    set: (k, v, s) => m.set(`${s || 'default'}::${k}`, v),
  });
  const stack = [];
  const dodaj = (method) => (sciezka, handle) => stack.push({ route: { path: sciezka, methods: { [method]: true }, stack: [{ handle }] } });
  const RED = {
    settings: { userDir },
    httpNode: { _router: { stack }, get: dodaj('get'), post: dodaj('post') },
    kontekst,
    util: {
      parseContextStore(key) {
        const m = /^#:\((\S+?)\)::(.*)$/.exec(key);
        return m ? { store: m[1], key: m[2] } : { key };
      },
      cloneMessage: (v) => (v === undefined ? v : structuredClone(v)),
    },
    nodes: {
      createNode(node, cfg) {
        node.id = cfg.id;
        node.credentials = { hasloStrony: 'haslo-strony' };
        node.handlers = {};
        node.statusy = [];
        node.ostrzezenia = [];
        node.on = (zdarzenie, fn) => (node.handlers[zdarzenie] = fn);
        node.status = (s) => node.statusy.push(s);
        node.warn = (w) => node.ostrzezenia.push(w);
        node.error = (e) => node.ostrzezenia.push(e);
        node.context = () => ({ global: sklep(kontekst.global), flow: sklep(kontekst.flow) });
      },
      registerType(nazwa, ctor, opcje) {
        assert.equal(nazwa, 'afya-librus');
        assert.deepEqual(Object.keys(opcje.credentials), ['login', 'haslo', 'hasloStrony', 'tokenStrony']);
        Konstruktor = ctor;
      },
    },
  };
  require('../afya-librus.js')(RED);
  let node;
  const start = gotowy.then(() => {
    node = new Konstruktor({ id: 'n1', ...config });
    node.wyslij = (msg) =>
      new Promise((resolve, reject) => node.handlers.input(msg, resolve, (err) => err && reject(err)));
  });
  // wynik do „await”: { node, userDir, RED, sejf }
  return start.then(() => ({ node, userDir, RED, sejf: s }));
}

test('węzeł: pierwszy odczyt cichy, potem tylko nowe oceny; msg.test; zapis stanu', async (t) => {
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  globalThis.fetch = atrapaLibrusa().fetch;

  const { node, userDir } = await uruchomWezel({ config: { bezPl: true } });

  // 1) pierwszy odczyt – tylko zapamiętanie
  let msg = await node.wyslij({ topic: 'x' });
  assert.equal(msg.topic, 'x');
  assert.equal(msg.payload.ok, true);
  assert.equal(msg.payload.pierwszyOdczyt, true);
  assert.deepEqual(msg.payload.nowe, []);
  assert.equal(msg.payload.tekst, '');
  assert.equal(msg.payload.oceny.length, 8);
  // oceny na dysku tylko zaszyfrowane (bez jawnego pliku z poprzednich wersji)
  const plik = path.join(userDir, 'afya-librus', 'n1-stan.enc');
  assert.ok(fs.existsSync(plik) && !fs.existsSync(path.join(userDir, 'afya-librus', 'n1.json')));
  const naDysku = fs.readFileSync(plik);
  assert.ok(!naDysku.includes('Matematyka') && !naDysku.includes('Kowalski') && !naDysku.includes('5007'), 'oceny nie leżą jawnie');

  // 2) bez zmian – nic nowego
  msg = await node.wyslij({});
  assert.equal(msg.payload.pierwszyOdczyt, false);
  assert.equal(msg.payload.nowe.length, 0);

  // 3) msg.test – najnowsza ocena udaje nową
  msg = await node.wyslij({ test: true });
  assert.equal(msg.payload.nowe.length, 1);
  assert.equal(msg.payload.tekst, 'Kowalski Jas: 6(2) z Jezyk polski (Wypracowanie) Rozprawka: „Lalka” – bardzo dobra argumentacja');

  // 4) w Librusie pojawia się nowa ocena
  const nowaOcena =
    '<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5200" title="Kategoria: Kartkówka&lt;br&gt;Data: 2027-03-10 (śr.)&lt;br&gt;Nauczyciel: Testowa Anna&lt;br&gt;Licz do średniej: tak&lt;br&gt;Waga: 2&lt;br&gt;Dodał: Testowa Anna&lt;br/&gt;&lt;br/&gt;Komentarz: Ułamki">2</a></span>';
  const html = HTML_OCENY.replace('<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5007"', nowaOcena + '<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5007"');
  const atrapa = atrapaLibrusa().fetch;
  globalThis.fetch = async (url, o) =>
    new URL(url).pathname === '/przegladaj_oceny/uczen' ? new Response(html) : atrapa(url, o);

  msg = await node.wyslij({});
  assert.equal(msg.payload.nowe.length, 1);
  const nowa = msg.payload.nowe[0];
  assert.equal(nowa.ocena, '2');
  assert.equal(nowa.semestr, 2);
  assert.equal(nowa.srednia, 2.83); // (4.5*1 + 2*2) / 3
  assert.equal(msg.payload.tekst, 'Kowalski Jas: 2(2) z Matematyka (Kartkowka) Ulamki');
  assert.equal(node.statusy.at(-1).fill, 'yellow');

  // 5) to samo jeszcze raz – już nie jest nowe
  msg = await node.wyslij({});
  assert.equal(msg.payload.nowe.length, 0);
});

test('węzeł: błąd logowania → ok:false z opisem, bez wyjątku', async (t) => {
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  globalThis.fetch = atrapaLibrusa().fetch;

  const { node } = await uruchomWezel({ haslo: 'zle' });
  const msg = await node.wyslij({});
  assert.equal(msg.payload.ok, false);
  assert.match(msg.payload.blad, /Nieprawidłowy login lub hasło/);
  assert.equal(node.statusy.at(-1).fill, 'red');

  // bez sejfu – Librus nie jest pytany, tekst SMS mówi, co zrobić (raz)
  let pytania = 0;
  globalThis.fetch = async () => {
    pytania++;
    throw new Error('nie powinno pytać Librusa');
  };
  const bezSejfu = (await uruchomWezel({ sejf: false, config: { sciezka: 'afya/jas', bezPl: true } })).node;
  assert.match(bezSejfu.statusy.at(-1).text, /vault: create it on the page \/afya\/jas/);
  const m1 = await bezSejfu.wyslij({});
  assert.deepEqual([m1.payload.ok, m1.payload.sejf, m1.payload.tekst, m1.payload.tekstOceny, m1.payload.tekstUwagi], [false, 'brak', '', '', '']);
  assert.equal(m1.payload.tekstSejf, 'Librus: sejf nie jest utworzony – otworz strone /afya/jas i wpisz w nim imie dziecka, login i haslo do Librusa.');
  assert.equal((await bezSejfu.wyslij({})).payload.tekstSejf, '', 'SMS tylko raz');
  assert.equal(pytania, 0);
});

test('węzeł: zestawienie ocen przedmiotu i uwagi nauczyciela', async (t) => {
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  globalThis.fetch = atrapaLibrusa().fetch;

  const { node, userDir, sejf } = await uruchomWezel({ config: { zTablica: true, uwagi: true } });

  let msg = await node.wyslij({});
  assert.equal(msg.payload.tablica.Matematyka[1], '5(3), 3-(2), +, 4[1](2)');
  assert.equal(msg.payload.uwagi.length, 2);
  // uwagi są też w zaszyfrowanym pliku (dla strony), nie jawnie
  const zapis = JSON.parse(sejf.czytajZaszyfrowany(path.join(userDir, 'afya-librus', 'n1-stan.enc')));
  assert.equal(zapis.ostatni.dane.uwagi.length, 2);
  assert.ok(!fs.readFileSync(path.join(userDir, 'afya-librus', 'n1-stan.enc')).includes('apelu'));
  assert.deepEqual(msg.payload.noweUwagi, []); // pierwszy odczyt uwag – cicho

  // nowa uwaga i poprawa oceny z matematyki (2 → 5) w drugim semestrze
  const html = HTML_OCENY.replace(
    '<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5007"',
    '<span>[ <span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5300" title="Kategoria: Kartkówka&lt;br&gt;Data: 2027-03-01 (pon.)&lt;br&gt;Nauczyciel: Testowa Anna&lt;br&gt;Dodał: Testowa Anna&lt;br/&gt;">2</a></span>' +
      '<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5301" title="Kategoria: Kartkówka&lt;br&gt;Data: 2027-03-08 (pon.)&lt;br&gt;Nauczyciel: Testowa Anna&lt;br&gt;Licz do średniej: tak&lt;br&gt;Waga: 2&lt;br&gt;Dodał: Testowa Anna&lt;br/&gt;">5</a></span> ]</span>' +
      '<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5007"',
  );
  const uwagi = HTML_UWAGI.replace(
    '</tbody>',
    '<tr class="line1"><td>Brak zadania domowego</td><td class="small">2027-03-09</td><td>Testowa Anna</td><td>negatywna</td><td>Obowiązki</td></tr></tbody>',
  );
  const atrapa = atrapaLibrusa().fetch;
  globalThis.fetch = async (url, o) => {
    const sciezka = new URL(url).pathname;
    if (sciezka === '/przegladaj_oceny/uczen') return new Response(html);
    if (sciezka === '/uwagi') return new Response(uwagi);
    return atrapa(url, o);
  };

  msg = await node.wyslij({});
  // „2” i jej poprawa pojawiły się między sprawdzeniami – SMS tylko o „5[2](2)”
  assert.deepEqual(
    msg.payload.nowe.map((o) => o.zapis),
    ['5[2](2)'],
  );
  assert.equal(msg.payload.noweUwagi.length, 1);
  assert.equal(
    msg.payload.tekst.split('\n').at(-2),
    'Kowalski Jaś: 5[2](2) z Matematyka (Kartkówka) | oceny: 5[2](2), 4+(1)',
  );
  assert.equal(msg.payload.tekst.split('\n').at(-1), 'Kowalski Jaś: uwaga negatywna – Brak zadania domowego (Testowa Anna)');
  // osobno: tekst ocen i tekst uwag
  assert.equal(msg.payload.tekstOceny, 'Kowalski Jaś: 5[2](2) z Matematyka (Kartkówka) | oceny: 5[2](2), 4+(1)');
  assert.equal(msg.payload.tekstUwagi, 'Kowalski Jaś: uwaga negatywna – Brak zadania domowego (Testowa Anna)');
  assert.equal(msg.payload.tekst, msg.payload.tekstOceny + '\n' + msg.payload.tekstUwagi);
});

test('węzeł: checkboxy – tylko oceny, tylko uwagi; starszy węzeł bez pola „oceny”', async (t) => {
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  globalThis.fetch = atrapaLibrusa().fetch;

  // starszy węzeł (brak pola „oceny”) – informacja o ocenach jak dotąd włączona, uwag nie czyta
  let { node } = await uruchomWezel();
  await node.wyslij({});
  let msg = await node.wyslij({ test: true });
  assert.equal(msg.payload.nowe.length, 1);
  assert.match(msg.payload.tekstOceny, /^Kowalski Jaś: 6\(2\) z Język polski/);
  assert.equal(msg.payload.tekstUwagi, '');
  assert.equal(msg.payload.tekst, msg.payload.tekstOceny);
  assert.equal(msg.payload.uwagi, undefined);

  // tylko uwagi: test SMS podaje najnowszą uwagę, bez oceny
  ({ node } = await uruchomWezel({ config: { oceny: false, uwagi: true } }));
  await node.wyslij({});
  msg = await node.wyslij({ test: true });
  assert.equal(msg.payload.tekstOceny, '');
  assert.equal(msg.payload.noweUwagi.length, 1);
  assert.match(msg.payload.tekstUwagi, /^Kowalski Jaś: uwaga /);
  assert.equal(msg.payload.tekst, msg.payload.tekstUwagi);

  // tylko uwagi, a w Librusie pojawia się nowa ocena: jest w „nowe”, ale bez tekstu
  const nowaOcena =
    '<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5200" title="Kategoria: Kartkówka&lt;br&gt;Data: 2027-03-10 (śr.)&lt;br&gt;Nauczyciel: Testowa Anna&lt;br&gt;Licz do średniej: tak&lt;br&gt;Waga: 2&lt;br&gt;Dodał: Testowa Anna&lt;br/&gt;&lt;br/&gt;Komentarz: Ułamki">2</a></span>';
  const html = HTML_OCENY.replace('<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5007"', nowaOcena + '<span class="grade-box"><a class="ocena" href="/przegladaj_oceny/szczegoly/5007"');
  const atrapa = atrapaLibrusa().fetch;
  globalThis.fetch = async (url, o) =>
    new URL(url).pathname === '/przegladaj_oceny/uczen' ? new Response(html) : atrapa(url, o);
  msg = await node.wyslij({});
  assert.equal(msg.payload.nowe.length, 1);
  assert.equal(msg.payload.tekstOceny, '');
  assert.equal(msg.payload.tekstUwagi, '');
  assert.equal(msg.payload.tekst, '');

  // oba wyłączone – nigdy żadnego tekstu
  globalThis.fetch = atrapaLibrusa().fetch;
  ({ node } = await uruchomWezel({ config: { oceny: false, uwagi: false } }));
  await node.wyslij({});
  msg = await node.wyslij({ test: true });
  assert.equal(msg.payload.tekst, '');
  assert.equal(msg.payload.tekstOceny + msg.payload.tekstUwagi, '');
});

test('węzeł: ostatni wynik w zmiennej kontekstu (global / flow / magazyn)', async (t) => {
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  globalThis.fetch = atrapaLibrusa().fetch;

  // domyślnie global
  let { node, RED } = await uruchomWezel({ config: { variableName: 'librus_jas' } });
  let msg = await node.wyslij({});
  const zapisane = RED.kontekst.global.get('default::librus_jas');
  assert.equal(zapisane.ok, true);
  assert.equal(zapisane.oceny.length, msg.payload.oceny.length);
  assert.notEqual(zapisane, msg.payload); // kopia, nie ta sama referencja

  // flow + wybrany magazyn kontekstu
  ({ node, RED } = await uruchomWezel({ config: { variableName: '#:(plik)::librus', scope: 'flow' } }));
  await node.wyslij({});
  assert.equal(RED.kontekst.flow.get('plik::librus').ok, true);

  // błąd też trafia do zmiennej (ok:false)
  ({ node, RED } = await uruchomWezel({ haslo: 'zle', config: { variableName: 'librus_blad' } }));
  await node.wyslij({});
  assert.equal(RED.kontekst.global.get('default::librus_blad').ok, false);

  // bez nazwy zmiennej nic nie jest zapisywane
  ({ node, RED } = await uruchomWezel());
  await node.wyslij({});
  assert.equal(RED.kontekst.global.size + RED.kontekst.flow.size, 0);
});

test('węzeł: imię dziecka z sejfu – %imie% w SMS, payload.imie, nagłówek strony', async (t) => {
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  globalThis.fetch = atrapaLibrusa().fetch;

  const { node, RED } = await uruchomWezel({ imie: 'Jaś', config: { szablon: '%imie%: %zapis% z %przedmiot%', sciezka: 'afya/imie' } });
  await node.wyslij({});
  const msg = await node.wyslij({ test: true });
  assert.equal(msg.payload.imie, 'Jaś');
  assert.equal(msg.payload.tekstOceny, 'Jaś: 6(2) z Język polski');
  assert.equal(msg.payload.sejf, 'otwarty');

  // strona: bez dostępu – ani ocen, ani imienia; po zalogowaniu imię z sejfu w nagłówku (bez własnego tytułu) i link do sejfu
  const zadanie = (method, { cookie = '', body, query = {} } = {}) => {
    const w = RED.httpNode._router.stack.find((x) => x.route.path === '/afya/imie' && x.route.methods[method]);
    return new Promise((resolve) => {
      const res = {
        kod: 200,
        naglowki: {},
        status(k) { this.kod = k; return this; },
        set(n) { Object.assign(this.naglowki, n); return this; },
        send(b) { resolve({ status: this.kod, naglowki: this.naglowki, body: String(b) }); },
      };
      w.route.stack[0].handle({ headers: { cookie, host: 'nr.local' }, query, body, baseUrl: '', path: '/afya/imie', ip: '10.0.0.7' }, res);
    });
  };
  const obcy = await zadanie('get');
  assert.match(obcy.body, /Podaj hasło do strony/);
  assert.ok(!obcy.body.includes('Jaś'));
  const c = (await zadanie('post', { body: { haslo: 'haslo-strony' } })).naglowki['Set-Cookie'].split(';')[0];
  const strona = (await zadanie('get', { cookie: c })).body;
  assert.match(strona, /<title>Jaś<\/title>/);
  assert.match(strona, /<h1>Jaś<\/h1><div class="sub">Kowalski Jaś · Klasa/);
  assert.match(strona, /<a href="\/afya\/imie\?sejf=1"[^>]*>🔓 Sejf<\/a>/);
});

test.after(() => _otwarte.clear());

test('węzeł: zapowiedziane kartkówki i sprawdziany z terminarza – cichy pierwszy odczyt, potem nowe, przesunięte, msg.test', async (t) => {
  const { KOMORKI, trasaTerminarza } = require('./fixtures/terminarz');
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  const ustaw = (wpisy, opcje = {}) => (globalThis.fetch = atrapaLibrusa({ terminarz: trasaTerminarza(wpisy), ...opcje }).fetch);

  ustaw([[1, KOMORKI.kartkowka(9201)], [8, KOMORKI.sprawdzian(9202)]]);
  const { node, userDir, sejf } = await uruchomWezel({ config: { terminarz: true, oceny: false } });

  // 1) pierwszy odczyt – wszystko zapamiętane, bez SMS-a
  let msg = await node.wyslij({});
  assert.deepEqual(msg.payload.terminarz.map((w) => w.przedmiot), ['Matematyka', 'Fizyka']);
  assert.deepEqual(msg.payload.noweTerminy, []);
  assert.equal(msg.payload.tekstTerminarza, '');
  // terminarz jest w zaszyfrowanym stanie (dla strony)
  const zapis = JSON.parse(sejf.czytajZaszyfrowany(path.join(userDir, 'afya-librus', 'n1-stan.enc')));
  assert.equal(zapis.ostatni.dane.terminarz.length, 2);
  assert.equal(zapis.widzianeTerminy.length, 2);

  // 2) nowa praca klasowa za 3 dni
  ustaw([[1, KOMORKI.kartkowka(9201)], [3, KOMORKI.praca(9203)], [8, KOMORKI.sprawdzian(9202)]]);
  msg = await node.wyslij({});
  assert.equal(msg.payload.noweTerminy.length, 1);
  const praca = msg.payload.noweTerminy[0];
  assert.equal(praca.rodzaj, 'praca klasowa');
  // domyślny tekst: %imie%: %zapowiedziany% %rodzaj% – %przedmiot%, %kiedy% (%zakres%) – bez opisu nawias znika
  assert.equal(msg.payload.tekstTerminarza, `Jaś: zapowiedziana praca klasowa – Język polski, ${praca.kiedy}`);
  assert.equal(msg.payload.tekst, msg.payload.tekstTerminarza);
  assert.match(node.statusy.at(-1).text, /tests: 1/);

  // 3) kartkówka przesunięta na inny dzień – to też nowa informacja
  ustaw([[2, KOMORKI.kartkowka(9201)], [3, KOMORKI.praca(9203)], [8, KOMORKI.sprawdzian(9202)]]);
  msg = await node.wyslij({});
  assert.deepEqual(msg.payload.noweTerminy.map((w) => w.przedmiot), ['Matematyka']);

  // 4) nic nowego; msg.test podaje najbliższy wpis
  msg = await node.wyslij({});
  assert.deepEqual(msg.payload.noweTerminy, []);
  msg = await node.wyslij({ test: true });
  assert.equal(msg.payload.noweTerminy[0].przedmiot, 'Matematyka');
  assert.match(msg.payload.tekstTerminarza, /^Jaś: zapowiedziana kartkówka – Matematyka, .+, lekcja 3 \(Ułamki zwykłe\)$/);
  assert.equal(msg.payload.noweTerminy[0].zakres, undefined, 'pola tylko do SMS-a nie trafiają do payload');

  // 5) terminarz chwilowo nie działa – oceny idą dalej, pamięć terminarza zostaje, na stronie poprzedni terminarz
  const atrapa = atrapaLibrusa().fetch;
  globalThis.fetch = async (url, o) => (new URL(url).pathname === '/terminarz/' ? new Response('<html>przerwa</html>') : atrapa(url, o));
  msg = await node.wyslij({});
  assert.equal(msg.payload.ok, true);
  assert.match(msg.payload.bladTerminarza, /nie znaleziono terminarza/);
  assert.equal(msg.payload.terminarz, undefined);
  assert.ok(node.ostrzezenia.some((w) => /terminarz/.test(w)));
  const poBledzie = JSON.parse(sejf.czytajZaszyfrowany(path.join(userDir, 'afya-librus', 'n1-stan.enc')));
  assert.equal(poBledzie.widzianeTerminy.length, 3);
  assert.equal(poBledzie.ostatni.dane.terminarz.length, 3);
});

test('węzeł: terminarz włączony później (oceny już zapamiętane) – pierwszy odczyt terminarza też cichy', async (t) => {
  const { KOMORKI, trasaTerminarza } = require('./fixtures/terminarz');
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  globalThis.fetch = atrapaLibrusa({ terminarz: trasaTerminarza([[1, KOMORKI.kartkowka()], [4, KOMORKI.sprawdzian()]]) }).fetch;
  const { node, userDir, sejf } = await uruchomWezel({ config: { terminarz: true } });
  await node.wyslij({});
  // stan jak z wersji bez terminarza: są widziane oceny, nie ma widzianych wpisów terminarza
  const plik = path.join(userDir, 'afya-librus', 'n1-stan.enc');
  const stan = JSON.parse(sejf.czytajZaszyfrowany(plik));
  delete stan.widzianeTerminy;
  sejf.zapiszZaszyfrowany(plik, JSON.stringify(stan));

  const msg = await node.wyslij({});
  assert.equal(msg.payload.pierwszyOdczyt, false);
  assert.equal(msg.payload.terminarz.length, 2);
  assert.deepEqual(msg.payload.noweTerminy, []);
  assert.equal(msg.payload.tekstTerminarza, '');
});

test('węzeł: sprawdziany domyślnie włączone – także w węźle sprzed 1.6 (bez pola „terminarz”); wyłączone = nie czyta', async (t) => {
  const { KOMORKI, trasaTerminarza } = require('./fixtures/terminarz');
  const prawdziwyFetch = globalThis.fetch;
  t.after(() => (globalThis.fetch = prawdziwyFetch));
  let zapytan = 0;
  const trasa = trasaTerminarza([[2, KOMORKI.sprawdzian()]]);
  globalThis.fetch = atrapaLibrusa({ terminarz: (body) => (zapytan++, trasa(body)) }).fetch;

  const stary = (await uruchomWezel({ config: { uwagi: true } })).node; // jak z 1.5: brak pola „terminarz”
  const msg = await stary.wyslij({ test: true });
  assert.equal(msg.payload.terminarz.length, 1);
  assert.match(msg.payload.tekstTerminarza, /^Jaś: zapowiedziany sprawdzian – Fizyka, .+, lekcja 2 \(Dział 2 – ruch Przynieść kalkulator\)$/);
  assert.ok(zapytan > 0);

  zapytan = 0;
  const bez = (await uruchomWezel({ config: { terminarz: false } })).node;
  const m2 = await bez.wyslij({ test: true });
  assert.equal(m2.payload.terminarz, undefined);
  assert.equal(m2.payload.tekstTerminarza, '');
  assert.equal(zapytan, 0);
});
