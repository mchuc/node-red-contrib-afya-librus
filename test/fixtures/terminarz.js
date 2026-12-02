'use strict';
// Syntetyczny „Terminarz” w układzie jak w Librusie (dane fikcyjne): miesiąc w siatce dni, wpisy w komórkach.

const KOMORKI = {
  // klasa w osobnej linii, rodzaj po przecinku za przedmiotem
  kartkowka: (id = 9001) =>
    `<td onclick="location.href='/terminarz/szczegoly/${id}'" title="Nauczyciel: Testowa Anna&lt;br /&gt;Opis: Ułamki zwykłe&lt;br /&gt;Data dodania: 2026-11-25 14:02:11">` +
    'Nr lekcji: 3<br />7b<br /><span class="przedmiot">Matematyka</span>, kartkówka</td>',
  // rodzaj w osobnej linii, opis w dwóch liniach, separator „<br>”
  sprawdzian: (id = 9002) =>
    `<td onclick="location.href='/terminarz/szczegoly/${id}'" title="Nauczyciel: Przykładowy Jan&lt;br&gt;Opis: Dział 2 – ruch&lt;br&gt;Przynieść kalkulator&lt;br&gt;Data dodania: 2026-11-26 08:00:00">` +
    'Nr lekcji: 2<br /><span>Fizyka</span><br />sprawdzian</td>',
  // z godziną zamiast numeru lekcji
  praca: (id = 9003) =>
    `<td onclick="location.href='/terminarz/szczegoly/${id}'" title="Nauczyciel: Testowa Anna">` +
    'Czas: 10:00&nbsp;-&nbsp;11:30<br /><span>Język polski</span>, praca klasowa</td>',
  // spotkanie online bez przedmiotu – pomijane
  online: () =>
    `<td onclick="location.href='/terminarz/szczegoly/9004'" title="Nauczyciel: Testowa Anna&lt;br&gt;Opis: Spotkanie z ekspertem">` +
    'Czas: 08:55&nbsp;-&nbsp;10:35<a href="https://liblink.pl/abc" target="_blank"><span class="right">Dołącz</span></a><br>Spotkanie / lekcja online<br>7b</td>',
  // zastępstwo, dzień wolny, nieobecność nauczyciela – pomijane
  zastepstwo: () => '<td>Zastępstwo z Nowak Jan na lekcji nr: 4 (wychowanie fizyczne)</td>',
  wolne: () => `<td onclick="location.href='/terminarz/szczegoly_wolne/77'" title="Nauczyciel: unknown&lt;br /&gt;Opis: unknown"><span>Dzień wolny</span>: SP</td>`,
  nieobecnosc: () =>
    `<td onclick="location.href='/terminarz/szczegoly_wolne/78'">Nieobecność:<br />Nauczyciel: Nowak Jan<br />Godziny: 08:00 do 09:35</td>`,
};

const MIESIACE = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];

/** Strona terminarza: rok, miesiąc (1–12), dni = { 5: [komórka, …], … } */
function htmlMiesiaca(rok, miesiac, dni = {}) {
  const ileDni = new Date(rok, miesiac, 0).getDate();
  const pierwszy = (new Date(rok, miesiac - 1, 1).getDay() + 6) % 7; // pon = 0
  const komorki = Array.from({ length: pierwszy }, () => '<td class="center"></td>');
  for (let d = 1; d <= ileDni; d++) {
    const wiersze = (dni[d] || []).map((td) => `<tr>${td}</tr>`).join('');
    komorki.push(
      `<td class="center"><div class="kalendarz-dzien"><div class="kalendarz-numer-dnia">${d}</div><table><tbody>${wiersze}</tbody></table></div></td>`,
    );
  }
  const tygodnie = [];
  for (let i = 0; i < komorki.length; i += 7) tygodnie.push(`<tr>${komorki.slice(i, i + 7).join('')}</tr>`);
  const opcje = MIESIACE.map((n, i) => `<option value="${i + 1}"${i + 1 === miesiac ? ' selected="selected"' : ''}>${n}</option>`).join('');
  return `<html><body><h2 class="inside">Terminarz</h2>
<form method="post" action="/terminarz/"><select name="miesiac">${opcje}</select>
<select name="rok"><option value="${rok - 1}">${rok - 1}</option><option value="${rok}" selected="selected">${rok}</option></select></form>
<table class="kalendarz decorated center"><thead><tr><td>Poniedziałek</td><td>Wtorek</td><td>Środa</td><td>Czwartek</td><td>Piątek</td><td>Sobota</td><td>Niedziela</td></tr></thead>
<tbody>${tygodnie.join('\n')}</tbody></table></body></html>`;
}

/**
 * Atrapa trasy POST /terminarz/: wpisy w dniach względem „dziś” (przesuniecie w dniach → komórka),
 * strona dla miesiąca z formularza.
 */
function trasaTerminarza(wpisy, dzis = new Date()) {
  return (body) => {
    const q = new URLSearchParams(body);
    const rok = Number(q.get('rok'));
    const miesiac = Number(q.get('miesiac'));
    const dni = {};
    for (const [przesuniecie, td] of wpisy) {
      const d = new Date(dzis.getFullYear(), dzis.getMonth(), dzis.getDate() + przesuniecie, 12);
      if (d.getFullYear() === rok && d.getMonth() + 1 === miesiac) (dni[d.getDate()] = dni[d.getDate()] || []).push(td);
    }
    return htmlMiesiaca(rok, miesiac, dni);
  };
}

module.exports = { KOMORKI, htmlMiesiaca, trasaTerminarza };
