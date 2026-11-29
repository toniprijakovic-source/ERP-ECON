# Termostat

Aplikacija za upravljanje Saswell termostatom **T19WHB-7-RF-APP** (bežični termostat s WiFi prijemnikom kod bojlera)
s mobitela, umjesto Saswellove aplikacije "Thermostat".

Mali program (server) radi na računalu i pokazuje aplikaciju u pregledniku mobitela. Na iPhoneu se doda na početni
zaslon pa se otvara kao prava aplikacija. Server s termostatom razgovara na jedan od dva načina:

| | **Oblak** (zadano) | **Kućna mreža** |
|---|---|---|
| Kako | preko Saswellovog poslužitelja, istim računom kao aplikacija Thermostat | izravno na prijemnik (TCP port 2000) |
| Server može biti | bilo gdje s internetom | samo u kućnoj mreži |
| Promjene s termostata vidi | unutar 1 minute | odmah |
| Treba internet | da | ne |

Saswellova aplikacija i dalje radi uz ovu.

## Prvo pokretanje (Windows)

1. Treba Node.js 18 ili noviji (isti kao za ECON most).
2. Kopiraj `postavke.primjer.json` u `postavke.json` i upiši:
   - `oblak.email` i `oblak.lozinka`: isti podaci kao za prijavu u aplikaciju Thermostat,
   - `pin`: PIN koji će aplikacija tražiti (bez njega svatko tko otvori adresu upravlja grijanjem).
   `postavke.json` se ne sprema u git.
3. **Dvoklik na `dijagnostika.bat`** (ili `node dijagnostika.js`). Program se prijavi i ispiše što termostat javlja.
   **Ništa ne mijenja na termostatu.** Rezultat je u `dijagnostika.txt`. Pošalji tu datoteku (lozinka, token i e-mail
   su u njoj sakriveni) da potvrdim da aplikacija dobro čita baš tvoj termostat (vidi "Što još nije provjereno").
4. **Dvoklik na `pokreni.bat`** (ili `npm start`). Prozor ispiše adresu, npr. `http://192.168.1.20:8080`.
5. Na iPhoneu otvori tu adresu u Safariju, upiši PIN, pa **Dijeli → Dodaj na početni zaslon**.

Za isprobavanje bez termostata stavi `"veza": "demo"` (izmišljeni termostat).

## Što aplikacija radi

- prikazuje trenutnu temperaturu u sobi i željenu temperaturu, te grije li termostat (procjena: trenutna < željena;
  termostat sam to ne javlja),
- mijenja željenu temperaturu tipkama − / + (koraci od 0,5 °C; šalje se kad prestaneš tipkati),
- načini rada: **Ručno** (drži zadanu temperaturu), **Raspored** (tjedni raspored spremljen u termostatu),
  **Odsutan** (zaštita od smrzavanja, 5 °C) i **Isključeno**. Ako termostat ne prihvati gašenje na daljinu,
  "Isključeno" uključi Odsutan i aplikacija to javi,
- više termostata na računu: prebacivanje na vrhu zaslona; ime sobe se postavlja u `postavke.json` → `nazivi`
  (ID uređaja piše u dijagnostici i pod "Detalji"),
- svijetla i tamna tema prema postavci mobitela.

## Kućna mreža umjesto oblaka

1. U routeru nađi IP adresu WiFi prijemnika i postavi da mu se ne mijenja (DHCP rezervacija).
2. Provjera: `node dijagnostika.js 192.168.1.50` (tvoja adresa) ili `dijagnostika.bat`.
3. U `postavke.json`: `"veza": "lokalno"` i `"lokalno": { "ip": "192.168.1.50" }`.

Na portu 2000 prijemnik nema lozinku ni šifriranje, pa njime može upravljati svatko u kućnoj mreži (tako je
napravio proizvođač, ne ova aplikacija).

## Pristup izvan kuće

Server u načinu **Oblak** može raditi na bilo kojem računalu koje je stalno upaljeno, ili na hostingu (kao ERP).
Postavke se tada zadaju varijablama okruženja: `SASWELL_EMAIL`, `SASWELL_LOZINKA`, `TERMOSTAT_PIN`,
`TERMOSTAT_VEZA`, `PORT`, `TERMOSTAT_TAJNA` (dugi slučajni niz). Na internetu aplikacija mora biti iza HTTPS-a
(Render to daje sam).

Za server kod kuće najjednostavnije je [Tailscale](https://tailscale.com) na računalu i mobitelu. **Ne otvaraj port
u routeru.**

## Postavke (`postavke.json`)

| Ključ | Značenje |
|---|---|
| `veza` | `oblak`, `lokalno` ili `demo` |
| `oblak.email`, `oblak.lozinka` | račun iz aplikacije Thermostat |
| `oblak.intervalSekundi` | koliko često se pita oblak (zadano 60, najmanje 30) |
| `lokalno.ip`, `lokalno.port` | adresa prijemnika (port je zadano 2000) |
| `pin` | PIN za ulaz u aplikaciju |
| `port` | port aplikacije (zadano 8080) |
| `nazivi` | `{ "ID uređaja": "Dnevna soba" }` |

## Što još nije provjereno

Protokol je preuzet iz otvorenog projekta [hass-scinan-thermostat](https://github.com/Skarbo/hass-scinan-thermostat)
(pyscinan, MIT licenca), provjerenog na Saswellovim WiFi termostatima. Tvoj termostat je **bežični (868 MHz) s WiFi
prijemnikom**, pa je moguće da prijemnik javlja status u malo drugačijem obliku. Dijagnostika (korak 3) to pokaže, a
ako aplikacija nešto ne razumije, napiše to na zaslonu umjesto da pogađa.

Tjedni raspored spremljen u termostatu ne može se mijenjati iz aplikacije, jer taj dio protokola nije poznat.
Raspored se uključuje i isključuje, a mijenja se na samom termostatu.

Saswellov poslužitelj radi samo preko običnog HTTP-a, bez šifriranja. Tako radi i njihova aplikacija; ova ne šalje
ništa što ona već ne šalje.

## Za razvoj

- `npm test`: testovi s lažnim Saswell oblakom i lažnim termostatom (bez pravog uređaja).
- `lib/oblak.js`: Saswell API v2.0. `lib/lokalno.js`: TCP protokol. `lib/demo.js`: izmišljeni termostat.
- `lib/naredbe.js`: načini rada → naredbe termostata. `lib/server.js`: HTTP, PIN prijava, API.
- `public/`: aplikacija (bez biblioteka i bez izgradnje).
- Nema vanjskih paketa (`npm install` nije potreban).
