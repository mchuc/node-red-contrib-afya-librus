'use strict';
// Sejf na imię dziecka, login i hasło do Librusa + zaszyfrowany plik z ocenami.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { utworzSejf, sprawdzDane, maskaLoginu, _otwarte } = require('../lib/sejf');

const HASLO = 'bardzo tajne hasło';
const katalog = () => fs.mkdtempSync(path.join(os.tmpdir(), 'afya-librus-sejf-'));
const restart = () => _otwarte.clear(); // restart Node-RED: pamięć procesu znika
const DANE = { imie: 'Jaś', login: 'jk4410u', haslo: 'haslo-librusa-1' };

test('sejf: tylko szyfrogram na dysku (0600), zamknięty po restarcie, złe hasło, deploy go nie zamyka', async () => {
  const plik = path.join(katalog(), 'n1-sejf.json');
  const s = utworzSejf(plik);
  assert.equal(s.stan(), 'brak');
  await assert.rejects(s.utworz(DANE, 'krótkie'), /co najmniej 10 znaków/);
  await assert.rejects(s.utworz({ ...DANE, imie: '' }, HASLO), /Wpisz imię dziecka/);
  await assert.rejects(s.utworz({ ...DANE, login: 'a b' }, HASLO), /login do Librusa/);
  await assert.rejects(s.utworz({ ...DANE, haslo: '' }, HASLO), /hasło do Librusa/);
  await assert.rejects(s.utworz({ ...DANE, imie: '<b>' }, HASLO), /bez < i >/);
  const opis = await s.utworz({ ...DANE, imie: '  Jaś   Kowalski ' }, HASLO);
  assert.deepEqual(opis, { login: 'jk•••u' });
  assert.equal(s.stan(), 'otwarty');
  assert.deepEqual([s.dane().imie, s.dane().login, s.dane().haslo], ['Jaś Kowalski', 'jk4410u', 'haslo-librusa-1']);

  const naDysku = fs.readFileSync(plik, 'utf8');
  for (const jawne of ['Jaś', 'jk4410u', 'haslo-librusa-1', HASLO]) assert.ok(!naDysku.includes(jawne), `„${jawne}” jawnie na dysku`);
  const z = JSON.parse(naDysku);
  assert.equal(z.sejf, 'afya-librus');
  assert.equal(z.szyfr, 'aes-256-gcm');
  assert.deepEqual([z.kdf.alg, z.kdf.N, z.kdf.r, z.kdf.p], ['scrypt', 32768, 8, 1]);
  if (process.platform !== 'win32') assert.equal(fs.statSync(plik).mode & 0o777, 0o600);

  // deploy: nowy obiekt sejfu tego samego węzła – dalej otwarty
  assert.equal(utworzSejf(plik).stan(), 'otwarty');
  // restart Node-RED: zamknięty, dane tylko po haśle; jawnie tylko maska loginu
  restart();
  const po = utworzSejf(plik);
  assert.equal(po.stan(), 'zamkniety');
  assert.equal(po.dane(), null);
  assert.equal(po.opis().login, 'jk•••u');
  await assert.rejects(po.otworz('złe hasło 12345'), (e) => e.kod === 'HASLO');
  await po.otworz(HASLO);
  assert.equal(po.dane().haslo, 'haslo-librusa-1');

  // zmiana danych: puste pola zostają, klucz danych ten sam
  const klucz = po.dane().kluczDanych;
  await assert.rejects(po.zastap('złe hasło 12345', { imie: 'Jasiek' }), (e) => e.kod === 'HASLO');
  await po.zastap(HASLO, { imie: 'Jasiek', login: '', haslo: '' });
  assert.deepEqual([po.dane().imie, po.dane().login, po.dane().haslo, po.dane().kluczDanych], ['Jasiek', 'jk4410u', 'haslo-librusa-1', klucz]);
  await po.zastap(HASLO, { haslo: 'nowe-haslo-librusa' });
  assert.equal(po.dane().haslo, 'nowe-haslo-librusa');

  // zmiana hasła, zamknięcie, usunięcie tylko z hasłem
  await po.zmienHaslo(HASLO, 'nowe hasło 67890');
  po.zamknij();
  await assert.rejects(po.otworz(HASLO), (e) => e.kod === 'HASLO');
  await po.otworz('nowe hasło 67890');
  assert.equal(po.dane().kluczDanych, klucz, 'zmiana hasła nie zmienia klucza danych');
  await assert.rejects(po.usun(HASLO), (e) => e.kod === 'HASLO');
  await po.usun('nowe hasło 67890');
  assert.equal(po.stan(), 'brak');
});

test('sejf: plik z ocenami zaszyfrowany kluczem z sejfu – zamknięty sejf, obcy sejf, podmieniona nazwa', async () => {
  const k = katalog();
  const s = utworzSejf(path.join(k, 'n1-sejf.json'));
  await s.utworz(DANE, HASLO);
  const plik = path.join(k, 'n1-stan.enc');
  assert.equal(s.czytajZaszyfrowany(plik), null);
  s.zapiszZaszyfrowany(plik, JSON.stringify({ ostatni: { dane: { uczen: 'Kowalski Jaś', oceny: [{ przedmiot: 'Matematyka' }] } } }));
  const b = fs.readFileSync(plik);
  assert.ok(b.subarray(0, 18).equals(Buffer.from('AFYA-LIBRUS-DANE1\n')));
  assert.ok(!b.includes('Matematyka') && !b.includes('Kowalski'));
  assert.equal(JSON.parse(s.czytajZaszyfrowany(plik)).ostatni.dane.uczen, 'Kowalski Jaś');

  // inna nazwa pliku (AAD) – nie przechodzi
  fs.copyFileSync(plik, path.join(k, 'n2-stan.enc'));
  assert.throws(() => s.czytajZaszyfrowany(path.join(k, 'n2-stan.enc')), (e) => e.kod === 'PLIK');
  // inny sejf – nie przechodzi
  const obcy = utworzSejf(path.join(k, 'n3-sejf.json'));
  await obcy.utworz(DANE, HASLO);
  assert.throws(() => obcy.czytajZaszyfrowany(plik), (e) => e.kod === 'PLIK');
  // zamknięty sejf – ani odczytu, ani zapisu
  s.zamknij();
  assert.throws(() => s.czytajZaszyfrowany(plik), (e) => e.kod === 'ZAMKNIETY');
  assert.throws(() => s.zapiszZaszyfrowany(plik, 'x'), (e) => e.kod === 'ZAMKNIETY');
  // podmieniony plik sejfu zamyka sejf (GCM)
  await s.otworz(HASLO);
  const z = JSON.parse(fs.readFileSync(s.plik, 'utf8'));
  z.dane = Buffer.from('x'.repeat(40)).toString('base64');
  fs.writeFileSync(s.plik, JSON.stringify(z));
  assert.equal(s.stan(), 'zamkniety');
  await assert.rejects(s.otworz(HASLO), (e) => e.kod === 'HASLO');
});

test('sejf: maska loginu i sprawdzanie danych', () => {
  assert.equal(maskaLoginu('jk4410u'), 'jk•••u');
  assert.equal(maskaLoginu('abc'), 'a•••');
  assert.equal(maskaLoginu(''), '');
  assert.deepEqual(sprawdzDane({ imie: 'Zosia', login: ' 7788u ', haslo: ' z spacją ' }), { imie: 'Zosia', login: '7788u', haslo: ' z spacją ', opis: { login: '77•••u' } });
});

test.after(() => restart());
