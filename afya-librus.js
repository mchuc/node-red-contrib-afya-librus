/**
 * AFYA Librus – new grades and teacher notes from Librus Synergia, ready-made SMS text.
 * Imię dziecka, login i hasło do Librusa – tylko w sejfie (strona WWW węzła); oceny na dysku zaszyfrowane.
 * (C) 2026 Marcin Chuć · MIT
 */
'use strict';
const fs = require('fs');
const path = require('path');
const {
  pobierzOceny,
  tekstSms,
  bezPolskichZnakow,
  DOMYSLNY_SZABLON,
  DOMYSLNY_SZABLON_UWAGI,
  DOMYSLNY_SZABLON_TERMINARZA,
  poleSmsTerminu,
} = require('./lib/librus');
const { zarejestrujStrone, normalizujSciezke } = require('./lib/strona');
const { utworzSejf } = require('./lib/sejf');

/** Najnowszy element wg daty (do msg.test – sprawdzenie SMS bez czekania na nowość). */
function najnowszy(lista) {
  return lista.reduce((a, b) => (b.data >= a.data ? b : a));
}

module.exports = function (RED) {
  function AfyaLibrusNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const bezPl = !!config.bezPl;
    // „Send info about a new grade” – starsze węzły nie mają tego pola, więc domyślnie włączone
    const wysylajOceny = config.oceny !== false;
    // „Send info about a new note” – uwagi czytamy tylko wtedy, gdy trzeba o nich informować
    const czytajUwagi = !!config.uwagi;
    // „dopisz oceny z przedmiotu” → do każdej linii SMS: „| oceny: 5(3), 3-(2), 4[1](2)”
    const szablon = (config.szablon || DOMYSLNY_SZABLON) + (config.zTablica ? ' | oceny: %tablica%' : '');
    const szablonUwagi = config.szablonUwagi || DOMYSLNY_SZABLON_UWAGI;
    // „Send info about a new planned test” – terminarz (kartkówki, sprawdziany …); domyślnie włączony,
    // także w węzłach sprzed 1.6 (bez tego pola) – pierwszy odczyt i tak jest cichy
    const czytajTerminarz = config.terminarz !== false;
    const szablonTerminarza = config.szablonTerminarza || DOMYSLNY_SZABLON_TERMINARZA;
    const zakres = config.scope === 'flow' ? 'flow' : 'global';
    const { key: zmienna, store: magazyn } = RED.util.parseContextStore(String(config.variableName || '').trim());
    let trwa = false;

    // Sejf: imię dziecka, login i hasło do Librusa zaszyfrowane hasłem, które podaje się na stronie po każdym
    // restarcie Node-RED. Innej drogi nie ma – danych logowania nie trzymamy w ustawieniach węzła.
    const katalog = path.join(RED.settings.userDir || process.cwd(), 'afya-librus');
    const sejf = utworzSejf(path.join(katalog, `${node.id}-sejf.json`));
    // Oceny na dysku – zaszyfrowane kluczem danych z sejfu: widziane oceny i uwagi (bez duplikatów SMS po restarcie)
    // i ostatni odczyt dla strony. Jawny plik z wersji sprzed sejfu – przy pierwszym otwarciu szyfrujemy go i kasujemy.
    const plikStanu = path.join(katalog, `${node.id}-stan.enc`);
    const plikJawny = path.join(katalog, `${node.id}.json`);
    const przypominajZawsze = config.przypomnienieSejfu === 'zawsze';
    let przypomniano = false; // SMS o zamkniętym sejfie – raz po starcie (albo przy każdym sprawdzeniu)

    /** Stan z zaszyfrowanego pliku (null, gdy go nie ma albo nie da się odczytać). */
    function wczytajStan() {
      try {
        const tekst = sejf.czytajZaszyfrowany(plikStanu);
        return tekst ? JSON.parse(tekst) : null;
      } catch (err) {
        if (err.kod !== 'ZAMKNIETY') node.warn(`Cannot read ${path.basename(plikStanu)}: ${err.message}`);
        return null;
      }
    }
    const zapiszStan = (stan) => sejf.zapiszZaszyfrowany(plikStanu, JSON.stringify(stan));

    // Strona z ocenami (np. /afya/jas) – ostatni udany odczyt + ewentualny błąd; w pamięci tylko przy otwartym sejfie
    const ostatni = { dane: null, czas: null, blad: null, czasBledu: null, imie: '' };
    function wczytajOstatni() {
      const zapisany = (wczytajStan() || {}).ostatni;
      Object.assign(ostatni, { dane: null, czas: null, blad: null, czasBledu: null });
      if (zapisany && zapisany.dane) Object.assign(ostatni, { dane: zapisany.dane, czas: zapisany.czas });
      ostatni.imie = (sejf.dane() || {}).imie || '';
    }
    function zapomnijOstatni() {
      Object.assign(ostatni, { dane: null, czas: null, blad: null, czasBledu: null, imie: '' });
    }

    /** Login i hasło z ustawień węzła (wersje sprzed sejfu) – tylko do przeniesienia do sejfu. */
    function daneZUstawien() {
      const { login, haslo } = node.credentials || {};
      return login && haslo ? { login: String(login), haslo: String(haslo) } : null;
    }
    /** Login i hasło są już w sejfie – usuwamy je z Node-RED (zostaje hasło / token strony). */
    function usunDaneZUstawien() {
      const c = node.credentials || {};
      if (!(c.login || c.haslo)) return;
      delete c.login;
      delete c.haslo;
      const zostaje = {};
      if (c.hasloStrony) zostaje.hasloStrony = c.hasloStrony;
      if (c.tokenStrony) zostaje.tokenStrony = c.tokenStrony;
      try {
        if (RED.nodes && typeof RED.nodes.addCredentials === 'function') Promise.resolve(RED.nodes.addCredentials(node.id, zostaje)).catch(() => {});
      } catch (_) {
        /* starszy Node-RED – zostaje ręczne wyczyszczenie */
      }
      node.warn('Librus login and password removed from the node settings – they are in the vault now (flows_cred.json is rewritten at the next deploy)');
    }
    /** Jednorazowo: jawny plik z ocenami z poprzednich wersji → zaszyfrowany kluczem z sejfu, jawny kasujemy. */
    function przeniesDoSejfu() {
      usunDaneZUstawien();
      try {
        if (!fs.existsSync(plikJawny)) return;
        if (!fs.existsSync(plikStanu)) sejf.zapiszZaszyfrowany(plikStanu, fs.readFileSync(plikJawny));
        fs.rmSync(plikJawny, { force: true });
        if (typeof node.log === 'function') node.log('Librus: plaintext grades file encrypted with the vault key, plaintext removed');
      } catch (err) {
        node.warn(`Cannot move ${path.basename(plikJawny)} into the vault: ${err.message}`);
      }
    }

    // Strona WWW jest zawsze: tylko na niej tworzy się i otwiera sejf
    let zamknijStrone = null;
    let stronaDziala = false;
    const sciezka = normalizujSciezke(config.sciezka || 'afya/oceny');
    const { hasloStrony = '', tokenStrony = '' } = node.credentials || {};
    try {
      if (!sciezka) throw new Error(`invalid page path "${config.sciezka}"`);
      zamknijStrone = zarejestrujStrone(RED, node, {
        sciezka,
        haslo: hasloStrony,
        token: String(tokenStrony).trim(),
        tytul: String(config.tytulStrony || '').trim(),
        nazwa: config.name || '',
        stan: () => ostatni,
        sejf,
        naSejf: zmianaSejfu,
        zUstawien: daneZUstawien,
      });
      stronaDziala = !!(hasloStrony || tokenStrony);
      if (!stronaDziala) node.warn(`Page ${sciezka} is off until a page password or token is set – the vault is created and opened there`);
    } catch (err) {
      node.error(`Librus page: ${err.message}`);
      node.status({ fill: 'red', shape: 'ring', text: `page: ${err.message}`.slice(0, 60) });
    }

    /** Stan sejfu w statusie węzła. */
    function statusSejfu() {
      if (!zamknijStrone) return;
      if (!stronaDziala) return node.status({ fill: 'red', shape: 'ring', text: 'set a page password or token (the vault lives on the page)' });
      const st = sejf.stan();
      if (st === 'otwarty') return node.status({ fill: 'green', shape: 'ring', text: `vault open · page ${sciezka}` });
      node.status({
        fill: 'yellow',
        shape: 'ring',
        text: st === 'brak' ? `vault: create it on the page ${sciezka}` : `🔒 vault locked – enter the password on ${sciezka}`,
      });
    }

    /** Sejf otwarty / zamknięty / usunięty na stronie. */
    function zmianaSejfu(co) {
      przypomniano = false;
      if (co === 'otwarty') {
        przeniesDoSejfu();
        wczytajOstatni();
      } else {
        zapomnijOstatni();
        if (co === 'usuniety') fs.rmSync(plikStanu, { force: true }); // bez klucza z sejfu i tak nieczytelny
      }
      statusSejfu();
      if (co === 'otwarty') setImmediate(() => node.receive({ topic: 'sejf', sejf: 'otwarty' })); // od razu sprawdź Librusa
    }

    // deploy nie zamyka sejfu – wtedy od razu oceny z zaszyfrowanego pliku
    if (sejf.stan() === 'otwarty') {
      przeniesDoSejfu();
      wczytajOstatni();
    }
    statusSejfu();

    node.on('close', (removed, done) => {
      if (zamknijStrone) zamknijStrone();
      // usunięty węzeł zapomina otwarty sejf; zwykły deploy go nie zamyka (to nie restart maszyny)
      if (removed) sejf.zamknij();
      done();
    });

    /** Zmienna kontekstu z ostatnim wynikiem (opcjonalnie). */
    function doZmiennej(msg) {
      if (!zmienna) return;
      try {
        node.context()[zakres].set(zmienna, RED.util.cloneMessage(msg.payload), magazyn);
      } catch (err) {
        node.warn(`Cannot store ${zakres}.${zmienna}: ${err.message}`);
      }
    }

    /** Sejf zamknięty (albo jeszcze nie utworzony): bez Librusa, tylko informacja na wyjściu (SMS raz albo za każdym razem). */
    function wiadomoscZamknietegoSejfu(msg, czas) {
      const st = sejf.stan();
      const adres = sciezka || '/afya/oceny';
      const tekst =
        st === 'brak'
          ? `Librus: sejf nie jest utworzony – otwórz stronę ${adres} i wpisz w nim imię dziecka, login i hasło do Librusa.`
          : `Librus: sejf zamknięty po restarcie Node-RED – oceny nie są sprawdzane. Otwórz stronę ${adres} i podaj hasło do sejfu.`;
      const wyslijSms = przypominajZawsze || !przypomniano;
      przypomniano = true;
      msg.payload = {
        ok: false,
        czas,
        sejf: st === 'brak' ? 'brak' : 'zamkniety',
        blad: st === 'brak' ? 'sejf nie jest utworzony' : 'sejf zamknięty – podaj hasło na stronie',
        tekst: '',
        tekstOceny: '',
        tekstUwagi: '',
        tekstTerminarza: '',
        tekstSejf: wyslijSms ? (bezPl ? bezPolskichZnakow(tekst) : tekst) : '',
      };
      statusSejfu();
    }

    node.on('input', async (msg, send, done) => {
      if (trwa) {
        node.warn('Previous Librus check is still running – skipped');
        return done();
      }
      const czas = new Date().toISOString();
      if (sejf.stan() !== 'otwarty') {
        wiadomoscZamknietegoSejfu(msg, czas);
        doZmiennej(msg);
        send(msg);
        return done();
      }
      trwa = true;
      node.status({ fill: 'blue', shape: 'dot', text: 'checking…' });

      try {
        const { imie = '', login, haslo } = sejf.dane() || {};
        if (!login || !haslo) throw Object.assign(new Error('sejf zamknięty'), { kod: 'ZAMKNIETY' });

        const dane = await pobierzOceny(login, haslo, { uwagi: czytajUwagi, terminarz: czytajTerminarz });

        const stan = wczytajStan() || {};
        const pierwszyOdczyt = !stan.widziane;
        // Pierwszy odczyt tylko zapamiętuje stan – bez zasypania SMS-ami całym rokiem ocen
        const widziane = new Set(stan.widziane || dane.oceny.map((o) => o.id));
        // ocena już zastąpiona poprawą nie idzie osobno – widać ją w nawiasie nowej, np. 5[2](2)
        let nowe = dane.oceny.filter((o) => !widziane.has(o.id) && !o.zastapiona);
        const biezace = dane.oceny.filter((o) => o.typ === 'biezaca' && !o.zastapiona);
        if (msg.test && wysylajOceny && !nowe.length && biezace.length) nowe = [najnowszy(biezace)];
        dane.oceny.forEach((o) => widziane.add(o.id));

        // Uwagi – osobna pamięć; włączenie opcji później też zaczyna od cichego odczytu
        let noweUwagi = [];
        let widzianeUwagi = stan.widzianeUwagi;
        if (dane.uwagi) {
          const znane = new Set(widzianeUwagi || dane.uwagi.map((u) => u.id));
          noweUwagi = dane.uwagi.filter((u) => !znane.has(u.id));
          if (msg.test && !noweUwagi.length && dane.uwagi.length) noweUwagi = [najnowszy(dane.uwagi)];
          dane.uwagi.forEach((u) => znane.add(u.id));
          widzianeUwagi = [...znane];
        }

        // Terminarz – zapowiedziane kartkówki i sprawdziany; tak samo: osobna pamięć, pierwszy odczyt cicho.
        // Pamiętamy tylko wpisy, które jeszcze są w terminarzu (minione wypadają same).
        let noweTerminy = [];
        let widzianeTerminy = stan.widzianeTerminy;
        if (dane.terminarz) {
          const znane = new Set(widzianeTerminy || dane.terminarz.map((w) => w.id));
          noweTerminy = dane.terminarz.filter((w) => !znane.has(w.id));
          if (msg.test && !noweTerminy.length && dane.terminarz.length) noweTerminy = [dane.terminarz[0]];
          widzianeTerminy = dane.terminarz.map((w) => w.id);
        }

        if (dane.bladTerminarza) node.warn(`Librus calendar (terminarz): ${dane.bladTerminarza}`);

        // ostatni odczyt dla strony (oceny i uwagi) – razem z widzianymi ocenami, w jednym zaszyfrowanym pliku
        const poprzedni = ostatni.dane;
        ostatni.dane = {
          uczen: dane.uczen,
          klasa: dane.klasa,
          oceny: dane.oceny,
          srednie: dane.srednie,
          srednieLibrus: dane.srednieLibrus,
          uwagi: dane.uwagi || null, // uwagi nauczycieli – tylko gdy czytane (też zaszyfrowane)
          // zapowiedziane sprawdziany – tylko gdy czytane; gdy terminarz chwilowo nie działa, zostaje poprzedni
          terminarz: dane.terminarz || (dane.bladTerminarza && poprzedni ? poprzedni.terminarz || null : null),
        };
        ostatni.czas = czas;
        ostatni.imie = imie;
        zapiszStan({
          widziane: [...widziane],
          widzianeUwagi,
          widzianeTerminy,
          aktualizacja: czas,
          ostatni: { dane: ostatni.dane, czas },
        });

        nowe = nowe.map((o) => {
          const sr = dane.srednie[o.przedmiot] && dane.srednie[o.przedmiot][o.semestr];
          const tab = dane.tablica[o.przedmiot] && dane.tablica[o.przedmiot][o.semestr];
          return { ...o, srednia: sr === undefined ? null : sr, tablica: tab || '' };
        });

        // osobne teksty ocen, uwag i terminarza (każdy z własnym szablonem) + wszystkie razem w „tekst”
        const tekstOceny = wysylajOceny ? nowe.map((o) => tekstSms(szablon, o, dane.uczen, bezPl, imie)).join('\n') : '';
        const tekstUwagi = noweUwagi.map((u) => tekstSms(szablonUwagi, u, dane.uczen, bezPl, imie)).join('\n');
        const tekstTerminarza = noweTerminy
          .map((w) => tekstSms(szablonTerminarza, poleSmsTerminu(w), dane.uczen, bezPl, imie))
          .join('\n');

        msg.payload = {
          ok: true,
          czas,
          imie,
          uczen: dane.uczen,
          klasa: dane.klasa,
          nowe,
          tekst: [tekstOceny, tekstUwagi, tekstTerminarza].filter(Boolean).join('\n'),
          tekstOceny,
          tekstUwagi,
          tekstTerminarza,
          pierwszyOdczyt,
          oceny: dane.oceny,
          srednie: dane.srednie,
          srednieLibrus: dane.srednieLibrus,
          tablica: dane.tablica,
          sejf: 'otwarty',
        };
        if (dane.uwagi) {
          msg.payload.noweUwagi = noweUwagi;
          msg.payload.uwagi = dane.uwagi;
        }
        if (dane.terminarz) {
          msg.payload.noweTerminy = noweTerminy;
          msg.payload.terminarz = dane.terminarz;
        }
        if (dane.bladTerminarza) msg.payload.bladTerminarza = dane.bladTerminarza;

        const godz = new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
        const ile = nowe.length + noweUwagi.length + noweTerminy.length;
        node.status(
          ile
            ? {
                fill: 'yellow',
                shape: 'dot',
                text: `new grades: ${nowe.length}${czytajUwagi ? `, notes: ${noweUwagi.length}` : ''}${
                  czytajTerminarz ? `, tests: ${noweTerminy.length}` : ''
                } · ${godz}`,
              }
            : { fill: 'green', shape: 'dot', text: `ok, nothing new · ${godz}` },
        );
      } catch (err) {
        if (err.kod === 'ZAMKNIETY') {
          // sejf zamknięty w trakcie sprawdzenia
          wiadomoscZamknietegoSejfu(msg, czas);
        } else {
          msg.payload = { ok: false, czas, blad: err.message, sejf: sejf.stan() === 'otwarty' ? 'otwarty' : 'zamkniety' };
          ostatni.blad = err.message;
          ostatni.czasBledu = czas;
          node.status({ fill: 'red', shape: 'ring', text: err.message.slice(0, 60) });
          node.warn(err.message);
        }
      } finally {
        trwa = false;
      }

      doZmiennej(msg);
      send(msg);
      done();
    });
  }

  RED.nodes.registerType('afya-librus', AfyaLibrusNode, {
    credentials: {
      // login / haslo – tylko z wersji sprzed sejfu: przenoszone do sejfu i usuwane
      login: { type: 'text' },
      haslo: { type: 'password' },
      hasloStrony: { type: 'password' },
      tokenStrony: { type: 'text' },
    },
  });
};
