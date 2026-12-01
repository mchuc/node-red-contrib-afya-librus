/**
 * Sejf na imię dziecka, login i hasło do Librusa (jak w node-red-contrib-afya-ksef).
 *
 * Plik `<userDir>/afya-librus/<id-węzła>-sejf.json` (prawa 0600) zawiera tylko szyfrogram:
 * klucz z hasła przez scrypt (N=2^15, r=8, p=1, sól 16 B), szyfrowanie AES-256-GCM (IV 12 B, znacznik 16 B).
 * Hasła sejfu nie zapisujemy nigdzie – po starcie Node-RED sejf jest zamknięty, aż ktoś poda hasło
 * (strona WWW węzła). Otwarty sejf trzyma dane tylko w pamięci procesu; przeżywa ponowne wdrożenie
 * przepływu (deploy), ale nie restart Node-RED ani komputera.
 *
 * W sejfie jest też losowy klucz danych (32 B). Nim – przez HKDF-SHA256 – szyfrujemy plik z ocenami
 * (widziane oceny i uwagi, ostatni odczyt dla strony): AES-256-GCM, IV 12 B, AAD = nazwa pliku.
 * Zamknięty sejf = nieczytelne oceny. Zmiana hasła nie zmienia klucza danych.
 * (C) 2026 Marcin Chuć · MIT
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const WERSJA = 1;
const KDF = { N: 1 << 15, r: 8, p: 1 };
const MAXMEM = 64 * 1024 * 1024;
const AAD = Buffer.from('afya-librus-sejf:v1');
const MIN_HASLO = 10;
const MAGIA = Buffer.from('AFYA-LIBRUS-DANE1\n'); // nagłówek zaszyfrowanego pliku danych
const AAD_DANYCH = 'afya-librus-dane:v1:';
const INFO_HKDF = Buffer.from('afya-librus-pliki:v1');

/** Otwarte sejfy w tym procesie: plik → { odcisk, dane } (żeby deploy nie zamykał sejfu). */
const otwarte = new Map();

const blad = (tekst, kod) => Object.assign(new Error(tekst), { kod });

function wyprowadzKlucz(haslo, sol, kdf = KDF) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(Buffer.from(String(haslo), 'utf8'), sol, 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: MAXMEM }, (err, klucz) =>
      err ? reject(err) : resolve(klucz),
    ),
  );
}

/** Sprawdza hasło sejfu: co najmniej 10 znaków. */
function sprawdzHaslo(haslo) {
  if (typeof haslo !== 'string' || [...haslo].length < MIN_HASLO) throw blad(`Hasło do sejfu musi mieć co najmniej ${MIN_HASLO} znaków.`, 'HASLO');
}

/** Login do pokazania bez ujawniania: „12•••u” (2 pierwsze i ostatni znak). */
function maskaLoginu(login) {
  const z = [...String(login || '')];
  if (!z.length) return '';
  if (z.length <= 3) return `${z[0]}•••`;
  return `${z.slice(0, 2).join('')}•••${z.at(-1)}`;
}

/** Jawny opis zawartości (bez sekretów) – do strony przy zamkniętym sejfie. */
const opisDanych = (dane) => ({ login: maskaLoginu(dane.login) });

/**
 * Sprawdza, co idzie do sejfu: imię dziecka, login i hasło do Librusa Synergia.
 * Imię jest tylko w sejfie (nie w ustawieniach węzła ani w jawnym opisie pliku).
 * @returns {{ imie, login, haslo, opis }}
 */
function sprawdzDane(dane = {}) {
  const imie = String(dane.imie || '').trim().replace(/\s+/g, ' ');
  const login = String(dane.login || '').trim();
  const haslo = String(dane.haslo || '');
  if (!imie) throw blad('Wpisz imię dziecka.', 'DANE');
  if ([...imie].length > 40 || /[<>]/.test(imie)) throw blad('Imię dziecka: do 40 znaków, bez < i >.', 'DANE');
  if (!login || /\s/.test(login)) throw blad('Wpisz login do Librusa (bez spacji).', 'DANE');
  if (!haslo) throw blad('Wpisz hasło do Librusa.', 'DANE');
  const wynik = { imie, login, haslo };
  return { ...wynik, opis: opisDanych(wynik) };
}

async function zaszyfruj(dane, haslo, opis) {
  const sol = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const klucz = await wyprowadzKlucz(haslo, sol);
  const szyfr = crypto.createCipheriv('aes-256-gcm', klucz, iv);
  szyfr.setAAD(AAD);
  const jawne = Buffer.from(JSON.stringify(dane), 'utf8');
  const szyfrogram = Buffer.concat([szyfr.update(jawne), szyfr.final()]);
  jawne.fill(0);
  klucz.fill(0);
  return {
    sejf: 'afya-librus',
    wersja: WERSJA,
    kdf: { alg: 'scrypt', ...KDF, sol: sol.toString('base64') },
    szyfr: 'aes-256-gcm',
    iv: iv.toString('base64'),
    znacznik: szyfr.getAuthTag().toString('base64'),
    dane: szyfrogram.toString('base64'),
    opis, // jawne: login w masce (12•••u) – do strony przy zamkniętym sejfie
    utworzono: new Date().toISOString(),
  };
}

async function odszyfruj(plik, haslo) {
  if (!plik || plik.sejf !== 'afya-librus' || plik.wersja !== WERSJA || plik.szyfr !== 'aes-256-gcm' || !plik.kdf || plik.kdf.alg !== 'scrypt') {
    throw blad('Nieznany format pliku sejfu.', 'PLIK');
  }
  const kdf = { N: Number(plik.kdf.N), r: Number(plik.kdf.r), p: Number(plik.kdf.p) };
  if (!(kdf.N >= 1 << 14 && kdf.N <= 1 << 20 && kdf.r >= 8 && kdf.r <= 16 && kdf.p >= 1 && kdf.p <= 4)) throw blad('Nieznany format pliku sejfu.', 'PLIK');
  const klucz = await wyprowadzKlucz(haslo, Buffer.from(plik.kdf.sol, 'base64'), kdf);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', klucz, Buffer.from(plik.iv, 'base64'));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(plik.znacznik, 'base64'));
    const jawne = Buffer.concat([d.update(Buffer.from(plik.dane, 'base64')), d.final()]);
    const dane = JSON.parse(jawne.toString('utf8'));
    jawne.fill(0);
    return dane;
  } catch (_) {
    throw blad('Nieprawidłowe hasło do sejfu.', 'HASLO');
  } finally {
    klucz.fill(0);
  }
}

/** Zapis atomowy z prawami 0600 (tylko właściciel procesu Node-RED). */
function zapiszPlik(plik, zawartosc) {
  fs.mkdirSync(path.dirname(plik), { recursive: true });
  const tymczasowy = `${plik}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tymczasowy, Buffer.isBuffer(zawartosc) ? zawartosc : JSON.stringify(zawartosc, null, 1), { mode: 0o600 });
  fs.renameSync(tymczasowy, plik);
  try {
    fs.chmodSync(plik, 0o600);
  } catch (_) {
    /* system bez chmod – trudno */
  }
}

function czytajPlik(plik) {
  try {
    return JSON.parse(fs.readFileSync(plik, 'utf8'));
  } catch (_) {
    return null;
  }
}

const odcisk = (zawartosc) => crypto.createHash('sha256').update(JSON.stringify(zawartosc)).digest('hex');

/** Losowy klucz danych – trzymany tylko w sejfie. */
const nowyKluczDanych = () => crypto.randomBytes(32).toString('base64');

/** Klucz do pliku z ocenami: HKDF-SHA256 z klucza danych z sejfu. */
function kluczPlikow(kluczDanych) {
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(kluczDanych), 'base64'), Buffer.alloc(0), INFO_HKDF, 32));
}
const aadPliku = (plik) => Buffer.from(AAD_DANYCH + path.basename(plik), 'utf8');

/**
 * Sejf jednego węzła.
 *   stan()  → 'brak' | 'zamkniety' | 'otwarty'
 *   opis()  → jawne dane z pliku ({ login: '12•••u', utworzono }) albo null
 *   dane()  → { imie, login, haslo, kluczDanych } gdy otwarty, inaczej null
 */
function utworzSejf(plik) {
  const pamiec = () => {
    const o = otwarte.get(plik);
    const z = czytajPlik(plik);
    // plik zmieniony albo usunięty poza sejfem – zapominamy otwarte dane
    if (o && (!z || odcisk(z) !== o.odcisk)) {
      otwarte.delete(plik);
      return null;
    }
    return o || null;
  };
  /** Zapis nowej zawartości tym samym (albo nowym) hasłem; data utworzenia zostaje. */
  async function zapisz(dane, haslo, z, zmiana = true) {
    const zawartosc = await zaszyfruj(dane, haslo, opisDanych(dane));
    if (z) zawartosc.utworzono = z.utworzono || zawartosc.utworzono;
    if (z && zmiana) zawartosc.zmieniono = new Date().toISOString();
    zapiszPlik(plik, zawartosc);
    otwarte.set(plik, { odcisk: odcisk(zawartosc), dane });
    return zawartosc.opis;
  }
  return {
    plik,
    stan() {
      if (!fs.existsSync(plik)) return 'brak';
      return pamiec() ? 'otwarty' : 'zamkniety';
    },
    opis() {
      const z = czytajPlik(plik);
      return z ? { ...(z.opis || {}), utworzono: z.utworzono || null } : null;
    },
    dane() {
      const o = pamiec();
      return o ? o.dane : null;
    },
    /** Nowy sejf (tylko gdy go nie ma). Od razu otwarty. */
    async utworz(daneWejsciowe, haslo) {
      if (fs.existsSync(plik)) throw blad('Sejf już istnieje.', 'ISTNIEJE');
      sprawdzHaslo(haslo);
      const { opis: _o, ...dane } = sprawdzDane(daneWejsciowe);
      dane.kluczDanych = nowyKluczDanych();
      return zapisz(dane, haslo, null);
    },
    async otworz(haslo) {
      const z = czytajPlik(plik);
      if (!z) throw blad('Nie ma sejfu.', 'BRAK');
      const dane = await odszyfruj(z, haslo);
      if (!dane.kluczDanych) {
        dane.kluczDanych = nowyKluczDanych();
        await zapisz(dane, haslo, z, false);
        return dane;
      }
      otwarte.set(plik, { odcisk: odcisk(z), dane });
      return dane;
    },
    zamknij() {
      otwarte.delete(plik);
    },
    async zmienHaslo(stare, nowe) {
      sprawdzHaslo(nowe);
      const z = czytajPlik(plik);
      if (!z) throw blad('Nie ma sejfu.', 'BRAK');
      const dane = await odszyfruj(z, stare);
      await zapisz(dane, nowe, z);
    },
    /**
     * Nowe imię / login / hasło do Librusa – puste pole zostawia to, co jest w sejfie. Zaszyfrowane tym samym hasłem;
     * klucz danych zostaje (oceny dalej się otwierają).
     */
    async zastap(haslo, noweDane) {
      const z = czytajPlik(plik);
      if (!z) throw blad('Nie ma sejfu.', 'BRAK');
      const stare = await odszyfruj(z, haslo);
      const pole = (k) => (String(noweDane[k] || '').trim() ? noweDane[k] : stare[k]);
      const { opis: _o, ...dane } = sprawdzDane({ imie: pole('imie'), login: pole('login'), haslo: pole('haslo') });
      dane.kluczDanych = stare.kluczDanych || nowyKluczDanych();
      return zapisz(dane, haslo, z);
    },
    /** Usuwa sejf – tylko z poprawnym hasłem. */
    async usun(haslo) {
      const z = czytajPlik(plik);
      if (!z) throw blad('Nie ma sejfu.', 'BRAK');
      await odszyfruj(z, haslo);
      otwarte.delete(plik);
      fs.rmSync(plik, { force: true });
    },
    /**
     * Plik z ocenami zaszyfrowany kluczem danych z sejfu (atomowo, 0600). Sejf musi być otwarty.
     * @param {string} plikDanych
     * @param {string|Buffer} tresc
     */
    zapiszZaszyfrowany(plikDanych, tresc) {
      const o = pamiec();
      if (!o || !o.dane.kluczDanych) throw blad('Sejf jest zamknięty.', 'ZAMKNIETY');
      const klucz = kluczPlikow(o.dane.kluczDanych);
      const iv = crypto.randomBytes(12);
      const szyfr = crypto.createCipheriv('aes-256-gcm', klucz, iv);
      szyfr.setAAD(aadPliku(plikDanych));
      const jawne = Buffer.isBuffer(tresc) ? tresc : Buffer.from(String(tresc), 'utf8');
      const szyfrogram = Buffer.concat([szyfr.update(jawne), szyfr.final()]);
      klucz.fill(0);
      zapiszPlik(plikDanych, Buffer.concat([MAGIA, iv, szyfr.getAuthTag(), szyfrogram]));
    },
    /** Odszyfrowany plik (tekst) albo null, gdy go nie ma. Błąd, gdy sejf zamknięty albo plik obcy / uszkodzony. */
    czytajZaszyfrowany(plikDanych) {
      const o = pamiec();
      if (!o || !o.dane.kluczDanych) throw blad('Sejf jest zamknięty.', 'ZAMKNIETY');
      let b;
      try {
        b = fs.readFileSync(plikDanych);
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
      const n = MAGIA.length;
      if (b.length < n + 28 || !b.subarray(0, n).equals(MAGIA)) throw blad(`Nieznany format pliku ${path.basename(plikDanych)}.`, 'PLIK');
      const klucz = kluczPlikow(o.dane.kluczDanych);
      try {
        const d = crypto.createDecipheriv('aes-256-gcm', klucz, b.subarray(n, n + 12));
        d.setAAD(aadPliku(plikDanych));
        d.setAuthTag(b.subarray(n + 12, n + 28));
        return Buffer.concat([d.update(b.subarray(n + 28)), d.final()]).toString('utf8');
      } catch (_) {
        throw blad(`Plik ${path.basename(plikDanych)} nie pasuje do sejfu (inny sejf albo uszkodzony).`, 'PLIK');
      } finally {
        klucz.fill(0);
      }
    },
  };
}

module.exports = { utworzSejf, sprawdzDane, sprawdzHaslo, maskaLoginu, MIN_HASLO, _otwarte: otwarte };
