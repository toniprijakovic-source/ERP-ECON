# ECON most (XRechnung)

Mali program koji radi na uredskom računalu s pristupom disku Z: i povezuje ERP s mapom `Fakture` projekta.
ERP je na internetu pa Z: ne vidi — zato most **sam svakih 5 sekundi pita ERP** ima li zadataka (izlazna veza,
ništa se ne otvara prema vani). Zadatak nastaje klikom na **Financije → XRechnung → Kreiraj XRechnung**.

Što most radi za zadatak:
1. nađe mapu projekta na Z: (ime mape počinje šifrom projekta, npr. `RN 170-208_...`, ili polje "Mapa projekta" u ERP-u),
2. u mapama računa projekta (nazivi u `postavke.json` → `mapeRacuna`: `Fakture`, `Rechnungen`, `Rechnung`; prihvaća se i naziv
   koji počinje njima, npr. `Fakture 2026`; "Računi plaćeni preko B&O" se ne gleda) nađe **najnoviji Konplastov XML** računa
   po datumu računa, bez obzira u kojoj je od tih mapa. `kumulativ.json` traži u mapi u kojoj je račun pronađen, pa u ostalima,
3. napravi XRechnung 3.0 (UBL); ako uz račune postoji `Fakture\kumulativ.json`, računa kumulativ (avans, prijašnji računi)
   i dodaje tablicu "Zahlungsspezifikation" kao PDF prilog,
4. službeno ga provjeri (KoSIT validator + XRechnung konfiguracija, Java u `alati\java`),
5. spremi `XRechnung_<broj>.xml`, `XRechnung_<broj>_Ansicht.pdf` (čitljiv PDF prikaz XRechnunga), `Zahlungsspezifikation_<broj>.pdf`
   i `Pruefbericht_<broj>.html` u podmapu `XRechnung`
   uz račun i javi rezultat ERP-u. Račun se NE šalje kupcu (slanje mailom dolazi u drugoj fazi).

## Pokretanje
1. `most\.env` (vidi `.env.example`): `ERP_API_URL`, `MOST_TOKEN` (ista vrijednost mora biti u Renderu kao `MOST_TOKEN`),
   `KORIJEN_PROJEKTI` (s kosim crtama!), `MOST_PROBNO`. `KORIJEN_PROJEKTI=Z:/ECON_{godina}/ECON_{godina}/Econ_{godina}_Projekti`:
   `{godina}` je tekuća godina i dvije prethodne (2027, 2026, 2025), pa projekti iz 2026. rade i u 2027., a novi 2027. čim mapa
   postoji; više putanja odvoji s `;`; ista šifra u više godina = pobjeđuje novija godina. Prazno = ova zadana vrijednost.
2. Dvoklik na `pokreni-most.bat` (ili `node most.js`).
3. U ERP-u kartica XRechnung pokazuje "Most je povezan".

## Automatsko pokretanje
Zadatak u Windows Planeru zadataka **"ERP Econ - XRechnung most"** pokreće most 30 s nakon prijave korisnika Econ (skriveno,
bez prozora; Z: mora biti spojen u toj prijavi). Ispis mosta je u `most\most-zapisnik.log` (UTF-8; `most.log` je sirovi ispis planera
u UTF-16 i može se zanemariti). Ručno pokretanje/zaustavljanje:
Planer zadataka → desni klik na zadatak → Run / End. Nakon promjene `.env` ili koda most treba zaustaviti i ponovno pokrenuti.

`MOST_PROBNO=1` = probni način: rezultat ide u `most\proba-izlaz`, na Z: se ništa ne piše i `kumulativ.json` se ne mijenja.
Za pravi rad postavi `MOST_PROBNO=0`.

## kumulativ.json (samo za projekte s avansom / Abschlagsrechnungama)
**Postavlja se iz ERP-a** (za bilo koji projekt): Financije → XRechnung → odabir projekta → odjeljak "Kumulativ" → "Postavi / uredi".
"Učitaj iz mape projekta" pokazuje postojeće podatke, "Spremi u mapu projekta" ih zapisuje (stara datoteka se sačuva kao
`kumulativ.json.bak-<vrijeme>`). Datoteka ide u mapu računa u kojoj je najnoviji XML račun (ili gdje već postoji).
Datoteka u mapi `Fakture` projekta: `gesamtauftrag`, `vorauszahlung`, popis `racuni` (prvi je A-Konto račun, zatim
redovni računi s `iznos` = što je kupac platio i `kumulativ` = "Summe Netto" tog računa) i neobavezno `isporuka`.
Most nakon svakog valjanog XRechnunga sam upiše taj račun u niz. Primjer: `primjeri\kumulativ-RN-170-208.json`.
Bez te datoteke račun se pretvara kao običan (bez kumulativa). **Zaštita:** račun čija stavka sadrži "nach Abrechnungsblatt"
(Abschlagsrechnung) bez `kumulativ.json` se u pravom načinu ODBIJA (iznos za platiti ne bi odgovarao PDF-u kupcu); u probnom je to samo upozorenje.

## Fotografije utovara (mobitel → ERP → Z:)
Radnik skenira QR kod na otpremnici, slika utovar mobitelom, a slike dolaze u ERP. Most ih svakih nekoliko sekundi preuzme i
spremi u `<mapa projekta>\Fotografije - Utovar\<datum utovara, npr. 2026-11-24>\utovar_<datum>_<otpremnica>_<nn>.jpg`
(naziv mape je u `postavke.json` → `mapaUtovara`). Mapa projekta se traži kao i za račune (polje "Mapa projekta" u ERP-u ili mapa
čije ime počinje šifrom `RN …`); **mapa projekta se nikad ne stvara sama** — ako je nema (ili ih ima više), ERP u kartici
"Fotografije utovara" pokazuje grešku i most pokuša ponovno nakon 10 minuta. Postojeća datoteka se nikad ne prepisuje (ista slika =
već spremljeno, drukčija = `_v2`), prihvaćaju se samo JPEG slike i samo dogovoreni oblik naziva. U probnom načinu (`MOST_PROBNO=1`)
slike idu u `proba-izlaz\foto`, a ERP ih ne označava kao spremljene. Nakon objave nove verzije mosta treba ga ponovno pokrenuti.

## Nesukladnosti (ISO 9001)
ERP (Kontrola kvalitete → Nesukladnosti) izrađuje PDF obrasca "Nesukladnosti i popravne radnje", a most ga sa slikama sprema u
`<mapa nesukladnosti>\<godina>\<NN-GG RN …>\` (postavke.json → `mapaNesukladnosti`, ili `KORIJEN_NESUKLADNOSTI` u .env). Ta mapa mora postojati;
most stvara samo podmape godine i nesukladnosti. PDF se zamjenjuje novijom verzijom istog zapisa (ako je otvoren u pregledniku PDF-a, most pokuša ponovno za
10 minuta), slike se nikad ne prepisuju (`_v2`). Nesukladnosti uvezene iz starog Worda ne idu na Z: dok se u ERP-u ne klikne "Spremi na Z:".

## Na serveru (servisni račun)
ERP i postavke čuvaju putanje s pogonom `Z:` (polje "Mapa projekta", `mapaNesukladnosti`). Servisni račun na serveru nema spojen Z:,
zato u `.env` ide `MAPIRAJ_POGONE=Z:=//ECON-R550/econ` (dijeljena mapa → `net use … /persistent:no`) ili `Z:=D:/econ` (lokalna mapa → `subst`).
Most spoji pogon samo za svoju sesiju, provjerava ga svake minute i u zapisnik upiše samo promjenu stanja; postojeći pogon ne dira.
Prije preseljenja pokrenuti `node provjera-prava.js` POD RAČUNOM MOSTA (instaliraj-zadatke-na-serveru.ps1 `-Sto provjera`): spoji pogone,
čita korijene, u jednoj projektnoj mapi i u mapi nesukladnosti stvori pa obriše privremenu mapu, postojeću tuđu datoteku samo otvori za
pisanje (ništa ne upisuje), pokrene Javu i provjeri vezu s ERP-om (`/api/vrijeme`, bez preuzimanja zadataka). Izvještaj: `provjera-prava.txt`.

## Stanje servera (ERP → Direktorski pregled → Stanje servera)
Most svake minute pošalje ERP-u izvještaj (`lib/stanje.js`): spojeni pogoni, korijeni projekata, slobodan prostor, sat servera i stanje
sigurnosnih kopija iz mape `MAPA_KOPIJA` (.env, ista mapa kao `BACKUP_MAPA` programa za kopije): `zadnja-kopija.json`, zadnja greška iz
`zapisnik.log` i `probna-obnova.json` (mjesečna probna obnova, backend/probna-obnova.js). Most te datoteke samo čita. ERP iz izvještaja i
zadnjeg javljanja mosta javlja upozorenja kao zadatak u zvoncu odabrane osobe (most šuti > 15 min, kopija starija od 2 h, probna obnova
neuspjela ili starija od 35 dana, pogon nije spojen, malo prostora).

## Mapa projekta (automatski)
Svakih 10 minuta most uzme iz ERP-a projekte bez upisane "Mape projekta" (osim arhiviranih), potraži mapu po šifri u korijenima projekata
(isto pravilo kao za XRechnung, `lib/mapa.js`) i javi je ERP-u (`lib/mape-projekata.js`). ERP je upiše samo ako je polje i dalje prazno;
ručno upisana mapa se nikad ne mijenja. Na Z: se ništa ne stvara ni ne mijenja. U probnom načinu (`MOST_PROBNO=1`) ništa se ne upisuje.

## Mape novih projekata i praćenje mapa (`lib/dokumenti.js`)
**Struktura:** za projekt otvoren u ERP-u nakon uvođenja ove funkcije (postojeći projekti se ne diraju) most svake minute napravi mapu
`<šifra>_<naziv>` u korijenu projekata tekuće godine (ili dopuni ručno otvorenu mapu) s podmapama `01 Narudžba`, `02 Nacrti` (Od kupca,
Za odobrenje, Za proizvodnju + Stare revizije, Za montažu, Laser za limove, Laser za profile), `03 Nabava` … `09 Slike`. RN 180 (kupaonice)
ima nacrte po dijelovima (Podovi, Stranice, Krovovi, Profili, Spojni profili, Šablone), bez `06 Montaža`. Usluge `RN 40-04-NN` dobivaju
podmapu `NN-Kupac-opis` u zbirnoj mapi `RN 40-04_Usluge radione` (Narudžba, Laser za limove, Laser za profile, Fotografije - Utovar).
U mapu ide i prečac `Otvori u ERP-u.url` (`ERP_APP_URL`, zadano https://erp-econ.vercel.app). Ništa se ne briše ni ne preimenuje.
Fotografije utovara/montaže u novoj strukturi idu u `05 Isporuka` / `06 Montaža`; računi se traže i u `07 Fakture`.

**Praćenje:** svakih 5 minuta most pregleda mape aktivnih projekata (samo nazive, veličine i vremena — sadržaj se ne čita) i ERP-u javi
sažetak (kartica Dokumenti u projektu) i promjene: `Laser za limove/profile` (zadatak osobi odabranoj u Stanju servera), `Od kupca` i
`Za proizvodnju` (nove revizije: zadatak voditelju projekta i voditelju proizvodnje, potvrda u projektu) te nove mape odobravanja s datumom
(`Poslano 14.01.2025`, `Odgovor …`, `Freigabe …`). Datoteka se javlja tek kad se 2 minute ne mijenja; prvi pregled projekta samo zapamti stanje.
Stanje je u `dokumenti-stanje.json` (može se obrisati — sljedeći pregled ponovno samo zapamti stanje, bez obavijesti).

## Arhiva mapa projekata (`lib/arhiva.js`)
Svakih 5 minuta (prije pregleda mapa): projekt koji je u ERP-u **Arhiviran** ili **Otkazan** seli se u `Arhiva` korijena svoje godine
(`Econ_2026_Projekti\Arhiva`; usluge radione u `RN 40-04_Usluge radione\Arhiva`), projekt vraćen u aktivne (ili u Završen) natrag. Mape bez
projekta u ERP-u s nastavkom `_ZAVRŠEN` / `_ZAVRŠENO` sele se za godine odabrane u ERP-u. Samo preimenovanje na istom disku (ništa se ne kopira ni
briše, ime ostaje); ne dira ugniježđene mape, mape čije ime ne počinje šifrom, mapu u kojoj je mapa aktivnog projekta ni mapu kojoj na
odredištu već postoji isto ime (sve se javlja s razlogom). "Mapa projekta" u ERP-u se sama ispravi. Dok arhiva nije uključena u ERP-u
(Direktorski pregled → Stanje servera → Arhiva mapa projekata), most samo javlja popis. Otvorena datoteka u mapi (EPERM/EBUSY) → mapa čeka
i most pokušava ponovno. Servisni račun treba pravo **Modify** na korijenu godine (inače mapa čeka s porukom o pravima).
**Zatvorene godine** (prije `PRVA_GODINA_ARHIVE` = 2026, tj. 2024 i 2025) se ne diraju: ništa u arhivu, ništa iz arhive, ni mape bez ERP-a,
ni kad je godina odabrana u ERP-u. Arhivirani projekt čija je mapa u zatvorenoj godini javlja se pod "Ne premješta se".

## Ograničenja prve verzije
Samo isporuke u EU bez PDV-a (kategorija K), valuta EUR, bez popusta na stavkama; domaće račune šalje Konplast.

## Testovi
`npm test` (traži `primjeri\` i `alati\` — lokalne mape koje nisu u gitu).

## Plan proizvodnje kupaonica i Typenaufstellung (Z: → ERP)
Svake 2 minute most pogleda mapu `RN 180 - termini isporuke` u projektima tekuće i dvije prethodne godine (naziv mape: `postavke.json` →
`mapaTerminaKupaonica`) i svaki novi ili izmijenjeni PDF `Plan Proizvodnje …` iz njezina korijena pošalje ERP-u (`lib/kupaonice.js`).
Podmape (npr. `=OUT=`) i obrađene kopije (`_A3`, `tablice`, `svjetlije`, `ZA PRINT`) se ne šalju. ERP plan pročita, provjeri zbroj naloga po
tjednu i odmah upiše datume isporuka (backend/kupaonice-plan.js). Isto tako se iz korijena mape svakog aktivnog tipskog projekta šalju
Typenaufstellung datoteke (Excel/PDF; naziv sadrži „Typenaufstellung”, „Badtypen…” ili „Specifikacija … Fertigbäder”). Most na Z: ništa ne
piše; što je poslano pamti u `kupaonice-stanje.json` (greška se ponavlja nakon 30 min). U probnom načinu ništa se ne šalje.

**Aktualni plan u korijenu, stariji u `=OUT=` (od 10.12.2026.):** A3 iz ERP-a („A3 na Z:”) sprema se u korijen mape `RN 180 - termini isporuke`.
Nakon svakog kruga most u korijenu ostavlja samo planske datoteke („Plan Proizvodnje …” / „Plan_Proizvodnje_…”) s najnovijim datumom u nazivu,
a starije premješta u `=OUT=`. Ništa se ne prepisuje: ako u `=OUT=` već postoji ista datoteka (isti sadržaj), kopija iz korijena se uklanja;
ako je sadržaj drukčiji, sprema se kao `_v2`, `_v3` … Ostale datoteke (Excel, poruke, Thumbs.db) i podmape se ne diraju. U probnom načinu ništa se ne premješta.

## Primke i odobrenja kupcima iz Konplasta (Konplast → ERP, od 10.12.2026.)
Svake 2 minute most (`lib/konplast-primke.js`) SAMO ČITA Konplastovu mapu `Kipos_dokumenti\1\<god>` (isti korijen kao ulazni računi,
`KORIJEN_KONPLASTA`) i šalje ERP-u:
- **primke** — PDF-ove `PRIMKA ….pdf` iz mapa ulaznih računa (`Dokumenti_UFA\UFA` i `\UFF\<n>`). ERP iz njih pročita RN („Projekat/Mj.troš.”),
  dobavljača, datum i stavke (backend/konplast-primke.js). Primka je materijal projekta u „Zaradi po projektima” za račune koji nisu ovjereni u
  ERP-u i koji su prije početka ovjere u ERP-u; pri ovjeri predlaže raspodjelu i upozori ako se RN razlikuje.
- **obavijesti o knjiženju (OKI)** — iz `Dokumenti_IFA\OKI\<n>` samo zadnji ispis (Konplast pri svakom ispisu doda novi PDF). ERP ga spremi kao
  odobrenje (minus) uz račun na koji se poziva, pa umanjuje fakturirano tog RN-a (zarada i razduženje).

Svaka datoteka se šalje jednom, ponovno samo kad se promijeni; što je poslano pamti `konplast-primke-stanje.json`. Prvi krug nakon pokretanja
šalje sve primke 2026. (oko 300 datoteka, 40 po krugu — oko 15 minuta).
