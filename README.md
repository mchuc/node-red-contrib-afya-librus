# node-red-contrib-afya-librus

[![npm](https://img.shields.io/npm/v/node-red-contrib-afya-librus)](https://www.npmjs.com/package/node-red-contrib-afya-librus)
[![license: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

Node-RED node for the Polish school register **Librus Synergia**: it reads the grades (optionally also
teacher notes and **planned tests and quizzes** from the Librus calendar) and tells you **what is new and what it
is for** – category, teacher's comment, weight, average and all grades of the subject. The result is ready for an SMS gateway. No Home Assistant, no Python.

**[English](#english) · [Polski](#polski)** · Example flow / przykładowy flow: [Librus → MQTT / SMS](https://flows.nodered.org/flow/09832a281a27aff8fee4d1ec3690ebd8)

---

## English

```
[inject] → [librus grades] ─┬─► [switch: payload.tekstOceny not empty]      → [SMS: new grade]
                            ├─► [switch: payload.tekstUwagi not empty]      → [SMS: new note]
                            └─► [switch: payload.tekstTerminarza not empty] → [SMS: new planned test]
```

Example SMS (the text is Polish, as it goes to Polish parents):

```
Kowalski Jaś: 4[1](2) z Matematyka (Kartkówka) | oceny: 5(3), 3-(2), +, 4[1](2)
Kowalski Jaś: uwaga negatywna – Brak zadania domowego (Testowa Anna)
Jaś: zapowiedziana kartkówka – Matematyka, pt 5.12, lekcja 3 (Ułamki zwykłe)
```

Grades are written as in the register: `grade(weight)`. An improved grade looks like `new[old]`,
e.g. `4[1](2)` = 4 after improving 1, weight 2.

### Install

Requires Node.js ≥ 18.17 and Node-RED ≥ 3.

```bash
cd ~/.node-red
npm install node-red-contrib-afya-librus
# or straight from GitHub:
npm install github:mchuc/node-red-contrib-afya-librus
```

Restart Node-RED. The node **librus grades** appears in the **AFYA** palette group.

### Vault – child's name, Librus login and password

*Nothing is more important than family – so the child's login, password and grades get the same protection as
company invoices in [node-red-contrib-afya-ksef](https://github.com/mchuc/node-red-contrib-afya-ksef). Learning new
things, we arm the system to the max.*

The Librus login and password are **never typed into the node settings**. They live only in the node's vault:

1. In the node set the **page path** and a **page password** (or an access token), deploy.
2. Open the page (e.g. `http://<node-red>:1880/afya/john`) and **create the vault**: the child's name, the Librus
   login and password, and a vault password (at least 10 characters).
3. The vault is encrypted with that password (scrypt + AES-256-GCM, file `~/.node-red/afya-librus/<node-id>-sejf.json`,
   mode 0600); the password is stored nowhere. The vault also holds a random data key – the grades saved on disk
   (seen grades and notes, the last read for the page) are encrypted with it (`<node-id>-stan.enc`).
4. After **every Node-RED restart** the vault is locked: the node does not ask Librus and gives an SMS text in
   `payload.tekstSejf` (once after the restart, or at every check – *Vault locked*), until someone enters the vault
   password on the page. The vault password also logs in to the page. A redeploy does not lock the vault.
5. **🔓 Sejf** on the page: change the child's name, the Librus login or password (an empty field keeps what is in the
   vault), change the vault password, close the vault, delete it (with the encrypted grades – the next check starts
   silent again).

Upgrading from 1.4.x: the login and password from the node settings are moved into the vault **once** (the page
offers it, just type the child's name and a vault password) and removed from Node-RED (`flows_cred.json` is rewritten
at the next deploy); the plaintext `<node-id>.json` is encrypted and deleted, so no SMS storm after the upgrade.
Each child has its own node, page and vault.

### Configuration

| Field | Description |
|---|---|
| Labels | Language of the descriptions in the edit dialog: *system language* (Polish for a Polish system, English for all others), *English* or *Polski*. Only the descriptions change – fields and values stay the same. |
| Vault locked | What `payload.tekstSejf` says while the vault is locked: *SMS text once after a restart* (default) or *at every check until unlocked*. The child's name, Librus login and password are in the vault (see above), not here. |
| Send info about a new grade | On (default): new grades get a text in `payload.tekstOceny`. Off: no grade text (the grades are still in `payload.nowe`). |
| New grade · Text | SMS line template for a new grade. Default: `%uczen%: %zapis% z %przedmiot% (%kategoria%) %komentarz%` |
| Append all grades of the subject | Adds `\| oceny: 5(3), 3-(2), 4[1](2)` (current semester of the subject) to each grade line. |
| Send info about a new note | Reads the “Uwagi” page; new notes get a text in `payload.tekstUwagi`. |
| New note · Text | SMS line template for a new note. Default: `%uczen%: uwaga %rodzaj% – %tresc% (%nauczyciel%)` |
| Send info about a new planned test | On by default (also for nodes from before 1.6). Reads the Librus calendar (*Terminarz*), this and next month; a new *kartkówka*, *sprawdzian*, *praca klasowa* … gets a text in `payload.tekstTerminarza` (see *Planned tests* below). |
| Planned test · Text | SMS line template for a new planned test. Default: `%imie%: %zapowiedziany% %rodzaj% – %przedmiot%, %kiedy% (%zakres%)` |
| Without Polish letters | Replaces ą→a, ł→l … in all texts, so one SMS holds 160 instead of 70 characters. |
| Variable | Optional: the last `msg.payload` is also stored in a **global** (readable from any flow) or **flow** context variable, e.g. `global.get("librus_john")`. |
| Page path | Address of the page (and the vault), e.g. `afya/john` → `http://<node-red>:1880/afya/john`. One path per child. Default: `afya/oceny`. The page is always on. |
| Page title | Shown in the page header and the browser tab, e.g. `John's grades`. Empty = the child's name from the vault. |
| Page password | Password for the page (login form, 30-day session). Stored as credentials. |
| Access token | Optional. The link `…/afya/john?token=…` opens the page **without logging in** – for a smart mirror or a wall tablet. *Generate* creates a random token, *Copy* copies the whole link. |

Grade placeholders: `%zapis%` `%ocena%` `%przedmiot%` `%kategoria%` `%komentarz%` `%waga%` `%data%`
`%nauczyciel%` `%srednia%` `%tablica%` `%semestr%` `%uczen%` `%imie%`.
Note placeholders: `%tresc%` `%rodzaj%` `%kategoria%` `%nauczyciel%` `%data%` `%uczen%` `%imie%`.
Planned-test placeholders: `%zapowiedziany%` (*zapowiedziany / zapowiedziana / zapowiedziane* – agrees with
`%rodzaj%`, e.g. *zapowiedziana kartkówka*, *zapowiedziany sprawdzian*) `%rodzaj%` `%przedmiot%` `%kiedy%`
(e.g. `pt 5.12, lekcja 3`) `%zakres%` (what the test covers – the teacher's description) `%data%` `%dzien%`
`%lekcja%` `%godzina%` `%opis%` (same as `%zakres%`) `%nauczyciel%` `%uczen%` `%imie%`.
`%uczen%` is the student as Librus shows it, `%imie%` the child's name from the vault.

### Usage

Every incoming message starts one check. Ready flows: **Menu → Import → Examples → node-red-contrib-afya-librus**:

* **librus-sms** – two children, schedule (Mon–Fri 7–16 every 30 min, 17–21 hourly), new grades, new notes and
  new planned tests as **separate SMS** (switches **nowa ocena?**, **nowa uwaga?** and **nowy sprawdzian?** on
  `payload.tekstOceny`, `payload.tekstUwagi` and `payload.tekstTerminarza`), one function per phone number,
  an HTTP SMS gateway with a token header and the full result per child to MQTT,
* **librus-kalendarz** – the same as librus-sms, but the schedule comes from two AFYA week calendars
  (node-red-contrib-afya-week-calendar ≥ 0.3.1) with a tick: every 45 min Mon–Fri 8–16, every 2 h in the evening and at
  the weekend – paint the hours on the week instead of writing cron; the button on a calendar checks Librus at once,
* **librus-mqtt** – schedule (7:00–15:00 every 45 min, 15:00–21:00 hourly, no checks at night) and MQTT topics
  `afya/dane` (retained, full result), `afya/sms/json` and `afya/sms/tekst` (new grade, new note and new planned
  test separately).

After the import: set the page password in the Librus nodes, the phone numbers and the gateway address in the
functions, the token and the MQTT broker, deploy, create the vault on the page and click **test SMS**.

In every example a **vault locked?** switch passes a non-empty `payload.tekstSejf` to the SMS path – after a restart
the parents get one SMS saying which page to open and unlock.

**librus-sms**

![librus-sms example flow](https://raw.githubusercontent.com/mchuc/node-red-contrib-afya-librus/main/docs/librus-sms.png)

**librus-kalendarz** – two children with their own Librus nodes and grades pages; the parents get the SMS of both,
each child only their own

![librus-kalendarz example flow](https://raw.githubusercontent.com/mchuc/node-red-contrib-afya-librus/main/docs/librus-kalendarz.png)

**librus-mqtt**

![librus-mqtt example flow](https://raw.githubusercontent.com/mchuc/node-red-contrib-afya-librus/main/docs/librus-mqtt.png)

The **librus-mqtt** flow is also in the Node-RED library: [Librus Synergia: new school grades & notes → MQTT / SMS](https://flows.nodered.org/flow/09832a281a27aff8fee4d1ec3690ebd8).

Pass only a non-empty text to the SMS gateway – `msg.payload.tekstOceny` for grades, `msg.payload.tekstUwagi`
for notes and `msg.payload.tekstTerminarza` for planned tests (a *switch* node, rule “is not empty”, for each),
otherwise an SMS would go out after every check. `msg.payload.tekst` holds all of them together, if one SMS is
enough. Set `TZ=Europe/Warsaw` for the schedule.

### Planned tests and quizzes

With *Send info about a new planned test* (on by default) the node also reads the Librus calendar (*Terminarz*) – this month and
the next one – and keeps every entry **with a subject from today on**: *kartkówka*, *sprawdzian*, *praca klasowa*,
test … (days off, teacher absences, substitutions and cancelled lessons are left out). A new entry – or one moved to
another day – gets a line in `payload.tekstTerminarza`; with the default template:

```
Jaś: zapowiedziana kartkówka – Matematyka, pt 5.12, lekcja 3 (Ułamki zwykłe)
```

All upcoming entries are in `payload.terminarz` (nearest first) and on the grades page in the tab **Sprawdziany**.
Schools differ: some teachers announce quizzes in the calendar, some don't – the node can only tell what is there.
When the calendar cannot be read (e.g. Librus changed the page), the grades and notes still go on and
`payload.bladTerminarza` says why.

### Grades page

Each node serves its own web page with the grades (and the vault) – one node, path and password per child
(e.g. `/afya/john` and `/afya/anna`):

* student and class at the top, tabs **Term 1 / Term 2 / Whole year** (term 2 opens by itself once there is a term-2 grade or the mid-year grade – *śródroczna*, not the predicted one – is given; the school's own term dates decide, not the month),
* subjects in alphabetical order, the **weighted average right after the subject name**,
* laid out like the register: **a column per month** (month names on top, empty months too), every grade in its
  month's column, coloured by value, with the weight as a small number and **the day under it** – **hover or tap a
  grade** to see the full date, category, weight, teacher and comment; predicted / term / final grades in the last
  column *końcowe*; in *Whole year* a solid line marks where term 2 starts; on a phone the table scrolls sideways,
* dashed frame – the grade does not count to the average; solid frame – predicted / term / final grade,
* tab **Uwagi** – the teacher notes, newest first (green positive, red negative), when *Send info about a new note*
  is on; they are stored encrypted together with the grades,
* tab **Sprawdziany** – planned tests and quizzes from today on (red *sprawdzian*, yellow *kartkówka*), with
  “jutro / za 3 dni”, lesson number, teacher and description, when *Send info about a new planned test* is on,
* the child's name from the vault in the header (unless a page title is set), **🔓 Sejf** link to manage the vault,
* works on a phone and in dark mode, refreshes itself every 15 minutes.

The **average is taken from Librus** (columns Śr.I / Śr.II / Śr.R, so the school's own weights and
settings apply). If the school hides the averages, it is calculated from the Librus weights (`+` = +0.5,
`-` = −0.25, only grades with “Licz do średniej: tak”) and marked with `*`.

Access – set a password, a token, or both (without either the page stays off – and so do the vault and Librus):

* **password** – a login form, then a session cookie (`HttpOnly`, `SameSite=Strict`) for 30 days; changing the
  password logs everyone out,
* **token** – the link `http://<node-red>:1880/afya/john?token=…` shows the page straight away, without logging
  in, e.g. on a smart mirror or a tablet on the wall. Anyone with the link sees the grades, so keep it like a
  password; to revoke it, generate a new token and deploy. The link ends up in the browser history and in proxy
  logs – use a long, generated token.

10 wrong passwords or tokens in 15 minutes block the address for a while.
The page is served by Node-RED itself (under `httpNodeRoot`), so it is reachable wherever Node-RED is – put it
behind HTTPS / VPN when you open it to the internet. The last result is stored encrypted in
`~/.node-red/afya-librus/<node-id>-stan.enc`, so the page shows the grades as soon as the vault is opened.

### Output (`msg.payload`)

Field names are Polish (unchanged since 1.0):

| Field | Meaning |
|---|---|
| `ok` | `true` – read successfully; on error `{ ok: false, czas, blad }` (`blad` = error text) |
| `nowe` | grades that were not there at the previous check (with subject average `srednia` and `tablica`) |
| `tekstOceny` | ready SMS text about new grades (template *New grade*), one line each; empty when nothing is new or *Send info about a new grade* is off |
| `tekstUwagi` | ready SMS text about new notes (template *New note*), one line each; empty when nothing is new or *Send info about a new note* is off |
| `tekstTerminarza` | ready SMS text about new planned tests (template *Planned test*), one line each; empty when nothing is new or *Send info about a new planned test* is off |
| `tekst` | all texts together (grades, notes, planned tests); empty when nothing is new |
| `oceny` | all grades: `przedmiot` (subject), `ocena` (grade), `zapis` (as in the register), `przed` (before improvement), `wartosc` (numeric value), `kategoria`, `komentarz`, `data`, `nauczyciel` (teacher), `waga` (weight), `liczy` (counts to average), `semestr`, `typ` (`biezaca` regular / `koncowa` predicted, semester or final), `zastapiona` (old, improved grade), `link`, `id` |
| `srednie` | weighted averages per term and year: `{ "Matematyka": { "1": 4.07, "2": 4.5, "R": 4.13 } }` – from Librus (Śr.I / Śr.II / Śr.R) or calculated from the Librus weights where the school hides them |
| `srednieLibrus` | only the averages Librus itself shows |
| `tablica` | all regular grades of a subject in one string, per semester |
| `uwagi`, `noweUwagi` | teacher notes (only with *Send info about a new note*): `tresc`, `data`, `nauczyciel`, `rodzaj`, `kategoria`, `id` |
| `terminarz`, `noweTerminy` | planned tests from today to the end of next month, nearest first (only with *Send info about a new planned test*): `data`, `dzien` (weekday), `kiedy` (e.g. `pt 5.12, lekcja 3`), `przedmiot`, `rodzaj` (as written in Librus), `typ` (`kartkowka` / `sprawdzian` – also *praca klasowa*, test – / `inne`), `lekcja`, `godzina`, `opis`, `nauczyciel`, `dodano`, `link`, `id` |
| `bladTerminarza` | only when the calendar could not be read – the grades and notes are still there |
| `uczen`, `klasa` | student (as in Librus) and class |
| `imie` | the child's name from the vault |
| `sejf`, `tekstSejf` | `otwarty` / `zamkniety` / `brak`; while locked `ok: false`, no Librus query, `tekstSejf` = SMS text (once or at every check) |
| `pierwszyOdczyt` | `true` on the very first check – grades are only remembered |
| `czas` | time of the check (ISO) |

### SMS test

Send `msg.test = true`. When nothing is new, the latest grade (and note, and the nearest planned test) is reported
as new – only the kinds that are switched on – so you can check the whole SMS path at once. The example flows have a separate *inject* for it.

### How new grades are detected

Seen grades and notes are saved (encrypted with the vault key) in `~/.node-red/afya-librus/<node-id>-stan.enc`,
so a restart does not cause duplicates. The first check only remembers the state (`pierwszyOdczyt: true`) – no SMS with the whole year of
grades. Turning on notes or planned tests later works the same way. A grade is recognised by its Librus number and
value, so a changed value is reported too; a planned test by its Librus number and date, so a test moved to another
day is reported again.

### Limitations

* Descriptive grades in the new layout (classes 1–3) are not read.
* Accounts with two-factor login confirmation are not supported.
* The node reads the Synergia web pages – when Librus changes the login or the page layout, it may stop
  working; you then get `ok: false` with a description.

### Tests

```bash
npm install
npm test
```

Tests do not connect to Librus – they use a fake server and synthetic pages with fictional data.

### Credits

Inspired by [LibrusSynergiaHA](https://github.com/LukMaverick/LibrusSynergiaHA) for Home Assistant (LukMaverick).
This node works differently: it connects to Synergia itself, runs in Node-RED and is written from scratch in
JavaScript. Unofficial project, not affiliated with Librus.

---

## Polski

Węzeł Node-RED, który loguje się do dziennika **Librus Synergia**, czyta oceny
(opcjonalnie też uwagi i **zapowiedziane kartkówki i sprawdziany** z terminarza) i mówi, **co jest nowego i za co**: kategoria, komentarz
nauczyciela, waga, średnia i wszystkie oceny z przedmiotu. Wynik od razu nadaje się
do bramki SMS. Nie potrzebuje Home Assistanta ani Pythona.

```
[inject] → [librus grades] ─┬─► [switch: payload.tekstOceny niepusty]      → [SMS: nowa ocena]
                            ├─► [switch: payload.tekstUwagi niepusty]      → [SMS: nowa uwaga]
                            └─► [switch: payload.tekstTerminarza niepusty] → [SMS: nowy sprawdzian]
```

Przykładowy SMS:

```
Kowalski Jaś: 4[1](2) z Matematyka (Kartkówka) | oceny: 5(3), 3-(2), +, 4[1](2)
Kowalski Jaś: uwaga negatywna – Brak zadania domowego (Testowa Anna)
Jaś: zapowiedziana kartkówka – Matematyka, pt 5.12, lekcja 3 (Ułamki zwykłe)
```

Oceny są zapisane jak w dzienniku: `ocena(waga)`. Poprawiona ocena ma postać `po[przed]`,
np. `4[1](2)` oznacza 4 po poprawie z 1, z wagą 2.

### Instalacja

Wymagania: Node.js ≥ 18.17, Node-RED ≥ 3.

```bash
cd ~/.node-red
npm install /ścieżka/do/node-red-contrib-afya-librus
# albo prosto z GitHuba:
npm install github:mchuc/node-red-contrib-afya-librus
```

Potem zrestartuj Node-RED. Węzeł **librus grades** pojawi się w palecie, w grupie **AFYA**.

### Sejf – imię dziecka, login i hasło do Librusa

*Nie ma nic ważniejszego niż rodzina – dlatego login, hasło i oceny dziecka chronimy tak samo jak faktury firmy
w [node-red-contrib-afya-ksef](https://github.com/mchuc/node-red-contrib-afya-ksef). Poznając nowe zagadnienia,
uzbrajamy system na maxa.*

Loginu i hasła do Librusa **nie wpisuje się w ustawieniach węzła**. Są tylko w sejfie węzła:

1. W węźle ustaw **ścieżkę strony** i **hasło strony** (albo token dostępu), wdróż.
2. Otwórz stronę (np. `http://<node-red>:1880/afya/jas`) i **utwórz sejf**: imię dziecka, login i hasło do
   Librusa oraz hasło do sejfu (co najmniej 10 znaków).
3. Sejf jest szyfrowany tym hasłem (scrypt + AES-256-GCM, plik `~/.node-red/afya-librus/<id-węzła>-sejf.json`,
   prawa 0600); hasła nie zapisujemy nigdzie. W sejfie jest też losowy klucz danych – nim szyfrujemy oceny zapisane
   na dysku (widziane oceny i uwagi, ostatni odczyt dla strony – `<id-węzła>-stan.enc`).
4. Po **każdym restarcie Node-RED** sejf jest zamknięty: węzeł nie pyta Librusa, a w `payload.tekstSejf` daje tekst
   SMS (raz po restarcie albo przy każdym sprawdzeniu – *Vault locked*), aż ktoś poda hasło do sejfu na stronie.
   Hasło do sejfu loguje też na stronę. Ponowne wdrożenie (deploy) nie zamyka sejfu.
5. **🔓 Sejf** na stronie: zmiana imienia, loginu albo hasła do Librusa (puste pole zostawia to, co jest w sejfie),
   zmiana hasła do sejfu, zamknięcie, usunięcie (razem z zaszyfrowanymi ocenami – następne sprawdzenie znowu cichy
   pierwszy odczyt).

Aktualizacja z 1.4.x: login i hasło z ustawień węzła przenosimy do sejfu **jednorazowo** (strona to proponuje –
wpisujesz tylko imię dziecka i hasło do sejfu) i usuwamy z Node-RED (`flows_cred.json` przy najbliższym wdrożeniu);
jawny `<id-węzła>.json` szyfrujemy i kasujemy, więc po aktualizacji nie ma lawiny SMS-ów. Każde dziecko ma własny
węzeł, stronę i sejf.

### Konfiguracja węzła

| Pole | Opis |
|---|---|
| Labels (Etykiety) | Język opisów w oknie konfiguracji: *język systemu* (polski dla polskiego systemu, angielski dla każdego innego), *English* albo *Polski*. Zmieniają się tylko opisy – pola i wartości zostają takie same. |
| Vault locked (Sejf zamknięty) | Co mówi `payload.tekstSejf` przy zamkniętym sejfie: *tekst SMS raz po restarcie* (domyślnie) albo *przy każdym sprawdzeniu, aż do podania hasła*. Imię dziecka, login i hasło do Librusa są w sejfie (wyżej), nie tutaj. |
| Send info about a new grade | Włączone (domyślnie): nowe oceny dostają tekst w `payload.tekstOceny`. Wyłączone: bez tekstu o ocenach (oceny nadal są w `payload.nowe`). |
| New grade · Text | Szablon linii SMS o nowej ocenie. Domyślnie: `%uczen%: %zapis% z %przedmiot% (%kategoria%) %komentarz%` |
| Append all grades of the subject | Do każdej linii o ocenie dopisuje `\| oceny: 5(3), 3-(2), 4[1](2)` (bieżący semestr tego przedmiotu). |
| Send info about a new note | Czyta stronę „Uwagi”; nowe uwagi dostają tekst w `payload.tekstUwagi`. |
| New note · Text | Szablon linii SMS o nowej uwadze. Domyślnie: `%uczen%: uwaga %rodzaj% – %tresc% (%nauczyciel%)` |
| Send info about a new planned test (Zapowiedziany sprawdzian) | Domyślnie włączone (także w węzłach sprzed 1.6). Czyta terminarz Librusa – ten i następny miesiąc; nowa *kartkówka*, *sprawdzian*, *praca klasowa* … dostaje tekst w `payload.tekstTerminarza` (opis niżej). |
| Planned test · Text | Szablon linii SMS o nowym wpisie z terminarza. Domyślnie: `%imie%: %zapowiedziany% %rodzaj% – %przedmiot%, %kiedy% (%zakres%)` |
| Without Polish letters | Zamienia ą→a, ł→l itd. we wszystkich tekstach, więc SMS mieści 160 znaków zamiast 70. |
| Variable | Opcjonalnie: ostatni `msg.payload` trafia też do zmiennej **global** (dostępna z każdego flow) lub **flow**, np. `global.get("librus_jas")`. |
| Page path | Adres strony (i sejfu), np. `afya/jas` → `http://<node-red>:1880/afya/jas`. Każde dziecko – osobna ścieżka. Domyślnie: `afya/oceny`. Strona jest zawsze włączona. |
| Page title | Tytuł w nagłówku strony i na karcie przeglądarki, np. `Oceny Jasia`. Puste = imię dziecka z sejfu. |
| Page password | Hasło do strony (formularz logowania, sesja na 30 dni). Zapisywane jako *credentials*. |
| Access token | Opcjonalnie. Link `…/afya/jas?token=…` otwiera stronę **bez logowania** – na lustro albo tablet na ścianie. *Generate* tworzy losowy token, *Copy* kopiuje cały link. |

Pola w szablonie oceny: `%zapis%` `%ocena%` `%przedmiot%` `%kategoria%` `%komentarz%` `%waga%`
`%data%` `%nauczyciel%` `%srednia%` `%tablica%` `%semestr%` `%uczen%` `%imie%`.

Pola w szablonie uwagi: `%tresc%` `%rodzaj%` `%kategoria%` `%nauczyciel%` `%data%` `%uczen%` `%imie%`.

Pola w szablonie sprawdzianu: `%zapowiedziany%` (*zapowiedziany / zapowiedziana / zapowiedziane* – w rodzaju
pasującym do `%rodzaj%`, np. *zapowiedziana kartkówka*, *zapowiedziany sprawdzian*) `%rodzaj%` `%przedmiot%`
`%kiedy%` (np. `pt 5.12, lekcja 3`) `%zakres%` (z czego – opis nauczyciela) `%data%` `%dzien%` `%lekcja%`
`%godzina%` `%opis%` (to samo co `%zakres%`) `%nauczyciel%` `%uczen%` `%imie%`.

`%uczen%` to uczeń tak, jak pokazuje go Librus, `%imie%` – imię dziecka z sejfu.

### Użycie

Każda wiadomość na wejściu uruchamia jedno sprawdzenie. Gotowe flow znajdziesz w
**Menu → Import → Przykłady → node-red-contrib-afya-librus**:

* **librus-sms**: dwoje dzieci, oceny, uwagi i sprawdziany osobnymi SMS-ami przez bramkę HTTP (opis niżej),
* **librus-kalendarz**: to samo co librus-sms, ale harmonogram dają dwa kalendarze AFYA (node-red-contrib-afya-week-calendar
  ≥ 0.3.1) z tikiem: co 45 min pn–pt 8–16, co 2 h wieczorem i w weekend – godziny malujesz na tygodniu zamiast pisać crona,
  przycisk na kalendarzu sprawdza Librusa od razu,
* **librus-mqtt**: harmonogram i MQTT (opis niżej).

Flow **librus-mqtt** jest też w bibliotece Node-RED: [Librus Synergia: new school grades & notes → MQTT / SMS](https://flows.nodered.org/flow/09832a281a27aff8fee4d1ec3690ebd8).

Do bramki SMS przepuszczaj tylko niepusty tekst – `msg.payload.tekstOceny` dla ocen, `msg.payload.tekstUwagi`
dla uwag i `msg.payload.tekstTerminarza` dla zapowiedzianych sprawdzianów (dla każdego węzeł *switch* z regułą
„is not empty”). Inaczej SMS wychodziłby przy każdym sprawdzeniu. `msg.payload.tekst` ma wszystkie teksty razem,
jeśli wystarczy jeden SMS.

#### Zapowiedziane kartkówki i sprawdziany

Z opcją *Send info about a new planned test* (domyślnie włączona) węzeł czyta też **terminarz** Librusa – bieżący i następny miesiąc –
i bierze każdy wpis **z przedmiotem od dziś**: *kartkówka*, *sprawdzian*, *praca klasowa*, test … (dni wolne,
nieobecności nauczycieli, zastępstwa i odwołane lekcje pomija). Nowy wpis – albo przesunięty na inny dzień – dostaje
linię w `payload.tekstTerminarza`; z domyślnym szablonem:

```
Jaś: zapowiedziana kartkówka – Matematyka, pt 5.12, lekcja 3 (Ułamki zwykłe)
```

Wszystkie nadchodzące wpisy są w `payload.terminarz` (najbliższe na początku) i na stronie z ocenami w zakładce
**Sprawdziany**. Szkoły się różnią: jedni nauczyciele wpisują kartkówki do terminarza, inni nie – węzeł widzi
tylko to, co jest w Librusie. Gdy terminarza nie da się odczytać (np. Librus zmienił stronę), oceny i uwagi idą
dalej, a `payload.bladTerminarza` mówi dlaczego.

#### Przykład „librus-sms”: oceny, uwagi i sprawdziany osobno

![przykładowy flow librus-sms](https://raw.githubusercontent.com/mchuc/node-red-contrib-afya-librus/main/docs/librus-sms.png)

* Każde dziecko ma własny węzeł Librus, a w nim własne szablony oceny, uwagi i sprawdzianu.
* **nowa ocena?** / **nowa uwaga?** / **nowy sprawdzian?** przepuszczają tylko niepusty `payload.tekstOceny` /
  `payload.tekstUwagi` / `payload.tekstTerminarza`, więc ocena, uwaga i zapowiedziany sprawdzian przychodzą
  osobnymi SMS-ami.
* Jedna funkcja = jeden numer telefonu. Podłącz, kto ma dostawać SMS-y którego dziecka.
* **bramka SMS** to zwykłe zapytanie HTTP z tokenem w nagłówku `X-SMS-Token` – zmień adres i nagłówki na
  takie, jakich wymaga Twoja bramka.
* Do ustawienia: hasło strony w węzłach dzieci (login i hasło do Librusa – w sejfie na stronie), numery i adres
  bramki w funkcjach, token, broker MQTT.

#### Przykład „librus-kalendarz”: harmonogram z kalendarzy AFYA

![przykładowy flow librus-kalendarz](https://raw.githubusercontent.com/mchuc/node-red-contrib-afya-librus/main/docs/librus-kalendarz.png)

* **pn–pt 8–16 · co 45 min** i **wieczory i weekend · co 2 h** – dwa kalendarze z pakietu
  [node-red-contrib-afya-week-calendar](https://www.npmjs.com/package/node-red-contrib-afya-week-calendar) (≥ 0.3.1)
  z *Ustawienia → Tik*: 2. wyjście uruchamia sprawdzenie w zaznaczonych godzinach, liczone od początku okresu
  (pon–pt 8:00, 8:45, 9:30 …; pon–pt 16:15, 18:15, 20:15; sob–ndz 8:30, 10:30 … 18:30), w nocy cisza.
  Godziny malujesz na tygodniu, a przycisk po lewej stronie kalendarza sprawdza Librusa od razu.
* **Jaś**, **Zosia** – każde dziecko ma własny węzeł Librus, własne szablony SMS i stronę z ocenami
  (`afya/jas`, `afya/zosia`).
* Rodzice – **Kasia** i **Tomek** – dostają SMS-y obojga dzieci, **Jaś** i **Zosia** – tylko swoje.
* Reszta jak w **librus-sms**: osobne SMS-y o ocenie, uwadze i sprawdzianie, bramka HTTP z tokenem w nagłówku,
  cały wynik każdego dziecka do MQTT (`afya/jas/dane`, `afya/zosia/dane`).

#### Przykład „librus-mqtt”: harmonogram i MQTT

![przykładowy flow librus-mqtt](https://raw.githubusercontent.com/mchuc/node-red-contrib-afya-librus/main/docs/librus-mqtt.png)

* **7:00–15:00**: sprawdzenie co 45 minut. Interwał 45 min jest ustawiony w zwykłym *inject*.
  Filtr godzin to krótka funkcja, w której godziny `OD`/`DO` zmienisz na górze kodu.
* **15:00–21:00**: sprawdzenie co godzinę (ostatnie o 21:00).
* **22:00–7:00**: brak sprawdzeń.
* Godziny są liczone wg strefy czasowej serwera Node-RED, więc ustaw `TZ=Europe/Warsaw`.

Tematy MQTT:

| Temat | Kiedy | Treść |
|---|---|---|
| `afya/dane` (retain) | po każdym sprawdzeniu | cały `msg.payload` (`ok`, `nowe`, `oceny`, `tablica`, `uwagi`…) albo `ok:false` z `blad` |
| `afya/sms/json` | osobno: nowa ocena, nowa uwaga, nowy sprawdzian | wariant A: obiekt JSON dla bramki SMS |
| `afya/sms/tekst` | osobno: nowa ocena, nowa uwaga, nowy sprawdzian | wariant B: zwykły tekst SMS |

Wariant A ma postać:

```json
{ "do": "48600000000", "tresc": "Kowalski Jaś: 6(2) z Język polski (Wypracowanie)", "od": "DZIENNIK", "flash": false }
```

`do` to numer odbiorcy; kilka numerów oddziel przecinkami. `od` to nazwa nadawcy. Oba ustawisz
w węźle **SMS jako JSON**. Zostaw wariant, którego używa Twoja bramka SMS, a drugi usuń.
Po imporcie ustaw jeszcze hasło strony i adres brokera, wdróż, utwórz sejf na stronie (imię dziecka, login i hasło
do Librusa), a potem kliknij **test SMS**.

W każdym przykładzie przełącznik **sejf zamknięty?** przepuszcza niepusty `payload.tekstSejf` do SMS-a – po restarcie
rodzice dostają jeden SMS, którą stronę otworzyć i odblokować.

#### Strona z ocenami

Każdy węzeł pokazuje własną stronę z ocenami (i sejfem) – osobny węzeł, ścieżka i hasło dla każdego dziecka
(np. `/afya/jas` i `/afya/zosia`):

* na górze uczeń i klasa, zakładki **Okres 1 / Okres 2 / Cały rok** (okres 2 otwiera się sam, gdy jest już ocena z okresu 2 albo wystawiona – nie przewidywana – ocena śródroczna; decydują daty okresów w szkole, nie miesiąc),
* przedmioty alfabetycznie, **średnia ważona zaraz po nazwie przedmiotu**,
* układ jak w dzienniku: **kolumna na każdy miesiąc** (na górze nazwy miesięcy, puste miesiące też), każda ocena
  w kolumnie swojego miesiąca, w kolorze wg wartości, waga jako mała liczba, a **pod oceną dzień** – **po najechaniu
  albo dotknięciu** widać pełną datę, kategorię, wagę, nauczyciela i komentarz; oceny przewidywane, śródroczne
  i roczne w ostatniej kolumnie *końcowe*; w *Cały rok* gruba kreska tam, gdzie zaczyna się okres 2; na telefonie
  tabelę przewija się w bok,
* ramka przerywana – ocena nie liczy się do średniej; pełna ramka – ocena przewidywana, śródroczna lub roczna,
* zakładka **Uwagi** – uwagi nauczycieli, najnowsze na górze (pozytywne na zielono, negatywne na czerwono), gdy
  włączone jest *Send info about a new note*; zapisane zaszyfrowane razem z ocenami,
* zakładka **Sprawdziany** – zapowiedziane kartkówki i sprawdziany od dziś (sprawdzian na czerwono, kartkówka na
  żółto), z „jutro / za 3 dni”, numerem lekcji, nauczycielem i opisem, gdy włączone jest *Send info about a new planned test*,
* w nagłówku imię dziecka z sejfu (chyba że ustawisz tytuł strony), link **🔓 Sejf** do zarządzania sejfem,
* działa na telefonie i w trybie ciemnym, sama odświeża się co 15 minut.

**Średnia jest brana z Librusa** (kolumny Śr.I / Śr.II / Śr.R, więc obowiązują wagi i ustawienia szkoły).
Gdy szkoła ukrywa średnie, jest wyliczana z wag Librusa (`+` = +0,5, `-` = −0,25, tylko oceny z „Licz do
średniej: tak”) i oznaczona `*`.

Dostęp – ustaw hasło, token albo oba (bez żadnego strona jest wyłączona, a z nią sejf i Librus):

* **hasło** – formularz logowania, potem ciasteczko sesji (`HttpOnly`, `SameSite=Strict`) na 30 dni; zmiana hasła
  wylogowuje wszystkich,
* **token** – link `http://<node-red>:1880/afya/jas?token=…` pokazuje stronę od razu, bez logowania, np. na
  lustrze albo tablecie na ścianie. Kto ma link, widzi oceny – traktuj go jak hasło; żeby go unieważnić,
  wygeneruj nowy token i wdróż. Link zostaje w historii przeglądarki i w logach pośredników – używaj długiego,
  wygenerowanego tokenu.

10 błędnych haseł albo tokenów w 15 minut blokuje adres na chwilę. Stronę
serwuje sam Node-RED, więc jest dostępna tam, gdzie Node-RED – wystawiając ją do internetu, użyj HTTPS / VPN.
Ostatni wynik leży zaszyfrowany w `~/.node-red/afya-librus/<id-węzła>-stan.enc`, więc strona pokazuje oceny,
gdy tylko sejf zostanie otwarty.

#### Wyjście (`msg.payload`)

```json
{
  "ok": true,
  "czas": "2026-11-25T07:00:03.120Z",
  "imie": "Jaś",
  "uczen": "Kowalski Jaś",
  "klasa": "7 b",
  "nowe": [
    {
      "przedmiot": "Matematyka",
      "ocena": "4",
      "zapis": "4[1](2)",
      "przed": "1",
      "wartosc": 4,
      "kategoria": "Kartkówka",
      "komentarz": "",
      "data": "2026-11-17",
      "nauczyciel": "Testowa Anna",
      "waga": 2,
      "liczy": true,
      "semestr": 1,
      "typ": "biezaca",
      "zastapiona": false,
      "link": "https://synergia.librus.pl/przegladaj_oceny/szczegoly/5005",
      "id": "5005:4",
      "srednia": 4.07,
      "tablica": "5(3), 3-(2), +, 4[1](2)"
    }
  ],
  "tekst": "Kowalski Jaś: 4[1](2) z Matematyka (Kartkówka) | oceny: 5(3), 3-(2), +, 4[1](2)",
  "tekstOceny": "Kowalski Jaś: 4[1](2) z Matematyka (Kartkówka) | oceny: 5(3), 3-(2), +, 4[1](2)",
  "tekstUwagi": "",
  "tekstTerminarza": "",
  "sejf": "otwarty",
  "pierwszyOdczyt": false,
  "oceny": [ "… wszystkie oceny w tym samym formacie …" ],
  "srednie": { "Matematyka": { "1": 4.07, "2": 4.5 } },
  "tablica": { "Matematyka": { "1": "5(3), 3-(2), +, 4[1](2)", "2": "4+(1)" } },
  "noweUwagi": [],
  "uwagi": [
    {
      "id": "3f1c9a0b7d2e",
      "tresc": "Pomoc przy organizacji apelu",
      "data": "2026-11-05",
      "nauczyciel": "Przykładowy Jan",
      "rodzaj": "pozytywna",
      "kategoria": "Aktywność"
    }
  ],
  "noweTerminy": [],
  "terminarz": [
    {
      "id": "9001:2026-12-05",
      "data": "2026-12-05",
      "dzien": "pt",
      "kiedy": "pt 5.12, lekcja 3",
      "przedmiot": "Matematyka",
      "rodzaj": "kartkówka",
      "typ": "kartkowka",
      "lekcja": 3,
      "godzina": "",
      "opis": "Ułamki zwykłe",
      "nauczyciel": "Testowa Anna",
      "dodano": "2026-11-25 14:02:11",
      "link": "https://synergia.librus.pl/terminarz/szczegoly/9001"
    }
  ]
}
```

* `ok`: `true`, gdy odczyt się udał. Przy błędzie dostajesz `{ "ok": false, "czas": "…", "blad": "opis" }`.
* `nowe`: oceny, których nie było przy poprzednim sprawdzeniu.
* `tekstOceny`: gotowy SMS o nowych ocenach (szablon *New grade*), jedna linia na ocenę. Pusty, gdy nic nowego
  albo gdy *Send info about a new grade* jest wyłączone.
* `tekstUwagi`: gotowy SMS o nowych uwagach (szablon *New note*), jedna linia na uwagę. Pusty, gdy nic nowego
  albo gdy *Send info about a new note* jest wyłączone.
* `tekstTerminarza`: gotowy SMS o nowych zapowiedzianych kartkówkach i sprawdzianach (szablon *Planned test*), jedna
  linia na wpis. Pusty, gdy nic nowego albo gdy *Send info about a new planned test* jest wyłączone.
* `tekst`: wszystkie teksty razem (oceny, uwagi, sprawdziany). Pusty, gdy nic nowego. Każdy rodzaj możesz też
  wysyłać osobno, np. do różnych osób – wtedy użyj `tekstOceny`, `tekstUwagi` i `tekstTerminarza`.
* `zapis`: ocena jak w dzienniku, np. `5(3)`, `4[1](2)` albo `+`.
* `przed`: ocena sprzed poprawy. `zastapiona: true` oznacza starą ocenę, którą uczeń poprawił.
  Taka ocena nie trafia do `nowe` ani do `tablica`, widać ją tylko w nawiasie.
* `typ`: `biezaca` (zwykła ocena) albo `koncowa` (przewidywana, śródroczna lub roczna, szczegóły w `kategoria`).
* `srednie`: średnie ważone dla okresów i roku (`1`, `2`, `R`) – z Librusa (Śr.I / Śr.II / Śr.R), a gdy szkoła
  je ukrywa, wyliczone z wag Librusa. `srednieLibrus` – tylko te, które pokazuje sam Librus.
* `tablica`: wszystkie oceny bieżące przedmiotu w jednym napisie, osobno dla każdego semestru.
* `uwagi`, `noweUwagi`: pojawiają się tylko wtedy, gdy włączona jest opcja „Send info about a new note”.
* `terminarz`, `noweTerminy`: tylko z opcją „Send info about a new planned test” – wpisy z przedmiotem od dziś do końca
  następnego miesiąca. `rodzaj` tak, jak wpisał nauczyciel; `typ`: `kartkowka`, `sprawdzian` (też praca klasowa,
  test) albo `inne`; `kiedy` – gotowe „pt 5.12, lekcja 3”. `bladTerminarza` – tylko gdy terminarza nie dało się
  odczytać.
* `imie`: imię dziecka z sejfu (też `%imie%` w szablonach SMS).
* `sejf`, `tekstSejf`: `otwarty` / `zamkniety` / `brak`. Przy zamkniętym sejfie `ok: false`, Librus nie jest pytany,
  a `tekstSejf` to tekst SMS („otwórz stronę … i podaj hasło do sejfu”) – raz albo przy każdym sprawdzeniu.

#### Test SMS

Wyślij do węzła `msg.test = true`. Jeśli nie ma nowości, najnowsza ocena (i uwaga oraz najbliższy
sprawdzian, jeśli są włączone) zostanie podana jako nowa, więc od razu zobaczysz, czy SMS dochodzi. W przykładowym
flow jest do tego osobny *inject*.

#### Jak wykrywane są nowości

Lista już widzianych ocen i uwag leży (zaszyfrowana kluczem z sejfu) w pliku
`~/.node-red/afya-librus/<id-węzła>-stan.enc`, więc restart Node-RED nie powoduje duplikatów. Pierwsze uruchomienie tylko zapamiętuje stan
(`pierwszyOdczyt: true`), żeby nie wysłać SMS-a z całym rokiem ocen. Tak samo działa pierwsze
włączenie opcji uwag i sprawdzianów. Ocena jest rozpoznawana po numerze w Librusie i wartości, więc zmiana
wartości przez nauczyciela też zostanie zgłoszona; wpis z terminarza – po numerze i dacie, więc kartkówka
przesunięta na inny dzień przyjdzie jeszcze raz.

### Ograniczenia

* Oceny opisowe w nowym układzie Librusa (klasy 1–3) nie są odczytywane.
* Konta z dodatkowym potwierdzeniem logowania (2FA) nie są obsługiwane.
* Węzeł czyta stronę WWW Synergii. Gdy Librus zmieni logowanie albo wygląd strony, może przestać
  działać. Dostaniesz wtedy `ok: false` z opisem błędu.

### Testy

```bash
npm install
npm test
```

Testy nie łączą się z Librusem. Używają atrapy serwera i syntetycznych stron z fikcyjnymi danymi.

### Skąd pomysł

Inspiracją była integracja [LibrusSynergiaHA](https://github.com/LukMaverick/LibrusSynergiaHA)
dla Home Assistanta (LukMaverick). Ten węzeł działa na innej zasadzie: sam łączy się z Synergią,
działa w Node-RED i jest napisany od zera w JavaScripcie.

Projekt nieoficjalny, niezwiązany z firmą Librus.

---

Marcin Chuć · [MIT](LICENSE)
