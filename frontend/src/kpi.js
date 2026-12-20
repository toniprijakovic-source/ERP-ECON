// KPI (Pregled poslovanja → KPI): osam mjesečnih pokazatelja s ciljem, kretanjem po mjesecima i popisom iza brojke.
// Čiste funkcije, bez Reacta (testovi: kpi.test.js). Karticu vide samo direktor i glavni administrator (backend/kpi.js to provjerava).
// Pravilo za sve: ono što se ne može pouzdano izmjeriti NE ulazi u brojku, nego se u popisu vidi zajedno s razlogom.
import { isporukePoProjektu, danaIzmedu } from "./rokoviProjekata.js";
import { fakturiraSeOtpremnica } from "./podlogeZaFakturu.js";

// Sati se po nalozima vode u ERP-u od 1.10.2026. (za 8. i 9. mjesec uvezen je samo dio), pa projekti koji su počeli prije nemaju sve sate.
export const SATI_OD = "2026-10-01";
export const PRVI_MJESEC = "2026-10";
const NAJMANJE_PLANIRANO = 8; // h; ispod toga usporedba s planom nema smisla
const NAJMANJE_FAKTURIRANO = 95; // % vrijednosti; ispod toga marža još nije konačna
const NAJVISE_FAKTURIRANO = 110; // %; iznad toga račun ili vrijednost projekta treba provjeriti
const ZAVRSENI = ["Završen", "Arhiviran"];
const POGRESAN_ROK = "Rok je bio pogrešno upisan";

// Cilj fakturiranja je poslovni podatak: upisuje se u aplikaciji (gumb Ciljevi → baza), u kodu ga nema.
// smjer: "min" = što više to bolje, "max" = što manje to bolje. rub = koliko iza cilja je još žuto (u jedinici pokazatelja; rubPosto = % cilja).
export const POKAZATELJI = [
  { key: "rokovi", naziv: "Projekti isporučeni u roku", jedinica: "%", smjer: "min", cilj: 85, rub: 10, opis: "Projekti u statusu Završen ili Arhiviran (bez usluga lasera RN 40-04): zadnja otpremnica ili CMR najkasnije na dan roka. Mjesec = zadnja isporuka." },
  { key: "sati", naziv: "Utrošeni sati prema planu", jedinica: "%", smjer: "max", cilj: 100, rub: 10, opis: "Projekti završeni u mjesecu: sati upisani na radne naloge ÷ prvotno planirani sati tih naloga (bez utovara i drugih stalnih poslova). Samo projekti kojima su svi sati u ERP-u." },
  { key: "prekovremeni", naziv: "Prekovremeni sati u radioni", jedinica: "%", smjer: "max", cilj: 5, rub: 1, opis: "Udio prekovremenih u zbroju redovnih i prekovremenih sati radnika radione (bez kooperanata i praktikanata), kako su obračunati u Obračunu plaća — dakle nakon prebijanja manjka i dopune fonda." },
  { key: "reklamacije", naziv: "Reklamacije kupaca", jedinica: "", smjer: "max", cilj: 0, rub: 1, opis: "Nesukladnosti s izvorom „reklamacija kupca”, po datumu nesukladnosti (bez poništenih)." },
  { key: "ponude", naziv: "Prihvaćene ponude", jedinica: "%", smjer: "min", cilj: 60, rub: 10, opis: "Prihvaćene od svih odlučenih ponuda (prihvaćene + odbijene) u zadnja 3 mjeseca, bez ponuda za laser. Mjesec = datum odluke, a za starije ponude datum ponude." },
  { key: "fakturirano", naziv: "Fakturirano bez PDV-a", jedinica: "€", smjer: "min", cilj: null, rubPosto: 10, opis: "Svi izlazni računi iz Konplasta umanjeni za odobrenja, po datumu računa." },
  { key: "marza", naziv: "Marža po projektu", jedinica: "%", smjer: "min", cilj: 15, rub: 5, opis: "Projekti završeni u mjesecu: (fakturirano − materijal − vanjski troškovi − rad − kooperanti) ÷ fakturirano. Ulaze samo projekti sa svim satima, upisanim materijalom i fakturiranih 95–110 % vrijednosti. Opći troškovi i cinčanje nisu uključeni." },
  { key: "kupaonice", naziv: "Sati po kupaonici", jedinica: "h", smjer: "max", cilj: 22, rubPosto: 10, opis: "Projekti kupaonica završeni u mjesecu: svi upisani sati ÷ broj kupaonica." },
];
export const CILJEVI_ZADANO = Object.fromEntries(POKAZATELJI.map((p) => [p.key, p.cilj]));

const broj = (v) => Number(v) || 0;
const mjesecOd = (d) => String(d || "").slice(0, 7);
export const jeUslugaLasera = (p) => /^\s*RN\s*40-04\b/i.test(String(p?.sifra || ""));

// "2026-12", -1 → "2026-11"
export function pomakniMjesec(mjesec, n) {
  const [g, m] = mjesec.split("-").map(Number);
  const d = new Date(Date.UTC(g, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
// Mjeseci do zadanog (uključivo), najviše n, ali ne prije početka mjerenja.
export function mjeseciZaPrikaz(doMjeseca, n = 6) {
  return Array.from({ length: n }, (_, i) => pomakniMjesec(doMjeseca, i - n + 1)).filter((m) => m >= PRVI_MJESEC);
}

// Prvi dogovoreni rok: rok prije prvog stvarnog pomaka (ispravak pogrešno upisanog roka nije pomak).
export function prviRok(projekt) {
  const pomak = (projekt?.promjeneRoka || []).find((x) => x?.stariRok && x.razlog !== POGRESAN_ROK);
  return pomak ? pomak.stariRok : projekt?.rokZavrsetka || "";
}

// zeleno | zuto | crveno | null (nema podatka)
export function ocjena(pokazatelj, vrijednost, cilj) {
  if (vrijednost == null || cilj == null || !Number.isFinite(vrijednost) || !Number.isFinite(Number(cilj))) return null;
  const c = Number(cilj);
  const v = Math.round(vrijednost * 10) / 10; // kako se i prikazuje: 84,96 % je na ekranu 85 %
  const iza = pokazatelj.smjer === "min" ? c - v : v - c;
  if (iza <= 1e-9) return "zeleno";
  const rub = pokazatelj.rubPosto != null ? (Math.abs(c) * pokazatelj.rubPosto) / 100 : pokazatelj.rub;
  return iza <= rub + 1e-9 ? "zuto" : "crveno";
}

// Cilj kako ga upisuje korisnik: "250.000", "250 000,50", "4,5", "1.5", "85 %". Dvosmisleno ("250,000", "0.125") i predugo → null.
export function procitajCilj(tekst, jedinica = "") {
  const t = String(tekst ?? "").replace(/[\s€%h]/g, "");
  const v = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t) && !/^0/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : /^\d+([.,]\d{1,2})?$/.test(t) ? Number(t.replace(",", ".")) : null;
  return v == null || v > (jedinica === "€" ? 1e8 : 1000) ? null : v;
}

const postotak = (dio, cjelina) => (cjelina > 0 ? (dio / cjelina) * 100 : null);

// ulaz: { projekti, radniNalozi, otpremnice, cmr, ponude,
//   sati: { projektId: { sati, naNalozima, prvi } }, nesukladnosti: [{ oznaka, datum, izvor, status, projektId, opis }]   ← GET /api/kpi
//   racuni: [{ datum, broj, kupac, iznosi }], zarada: [{ projekt, fakturirano, materijalUpisan, marza, zarada, postoFakturirano, ... }]  ← izlazni računi
//   prekovremeni: (mjesec) => ({ redovni, prekovremeni, osoba }) | null }
// Vraća { [key]: { [mjesec]: { vrijednost, dio, cjelina, dodatak, stavke: [{ projektId?, naziv, rezultat, uRedu, razlog }] } } }
// uRedu: true/false = ušlo u brojku, null = nije uračunato (razlog kaže zašto).
export function izracunajKpi(ulaz, mjeseci) {
  const { projekti = [], radniNalozi = [], otpremnice = [], cmr = [], ponude = [], sati = {}, nesukladnosti = [], racuni = null, zarada = null, prekovremeni = null } = ulaz;
  const isporuke = isporukePoProjektu(projekti, otpremnice.filter(fakturiraSeOtpremnica), cmr); // evidencijska otpremnica (npr. povrat ostatka) nije isporuka
  const plan = new Map();
  radniNalozi.forEach((n) => plan.set(n.projektId, (plan.get(n.projektId) || 0) + broj(n.planiranoSatiPrvo ?? n.planiranoSati)));
  const zavrseni = projekti.filter((p) => ZAVRSENI.includes(p.status));
  const zaradaProjekata = new Map((zarada || []).map((r) => [r.projekt.id, r]));
  const naziv = (p) => [p.sifra, p.naziv].filter(Boolean).join(" ");
  const sviSati = (p) => {
    const s = sati[p.id];
    if (!s || !(broj(s.sati) > 0)) return "nema upisanih sati";
    if ((p.rokPocetka || s.prvi || "") < SATI_OD || (s.prvi || "") < SATI_OD) return "počeo prije 1.10.2026., pa nisu svi sati u ERP-u";
    // Stari projekt upisan u ERP tek u listopadu: račun od prije znači da je dio posla (i sati) napravljen ranije.
    return (zaradaProjekata.get(p.id)?.racuni || []).some((r) => r.datum && r.datum < SATI_OD) ? "ima račun od prije 1.10.2026., pa nisu svi sati u ERP-u" : "";
  };
  const brojKupaonica = (p) => (p.proizvodniBrojevi || []).length;
  const out = Object.fromEntries(POKAZATELJI.map((p) => [p.key, {}]));

  for (const m of mjeseci) {
    const gotoviUMjesecu = zavrseni.filter((p) => mjesecOd(p.zavrsenDatum || isporuke.get(p.id)?.zadnja) === m && !jeUslugaLasera(p));

    // 1) Rokovi
    const rokovi = zavrseni.filter((p) => !jeUslugaLasera(p) && mjesecOd(isporuke.get(p.id)?.zadnja || p.zavrsenDatum) === m).map((p) => {
      const zadnja = isporuke.get(p.id)?.zadnja;
      const osnova = { projektId: p.id, naziv: naziv(p) };
      if (!p.rokZavrsetka) return { ...osnova, uRedu: null, razlog: "nema upisan rok" };
      if (!zadnja) return { ...osnova, uRedu: null, razlog: "nema otpremnice ni CMR-a" };
      const kasni = danaIzmedu(p.rokZavrsetka, zadnja);
      const prvi = prviRok(p);
      return { ...osnova, dana: kasni, danaPrvi: danaIzmedu(prvi, zadnja), pomaknut: prvi !== p.rokZavrsetka, uRedu: kasni <= 0, razlog: "" };
    });
    const ocijenjeni = rokovi.filter((x) => x.uRedu !== null);
    const uRoku = ocijenjeni.filter((x) => x.uRedu).length;
    out.rokovi[m] = { vrijednost: postotak(uRoku, ocijenjeni.length), dio: uRoku, cjelina: ocijenjeni.length, uPrvomRoku: ocijenjeni.filter((x) => x.danaPrvi <= 0).length, stavke: rokovi };

    // 2) Sati prema planu
    const redSati = gotoviUMjesecu.map((p) => {
      const s = broj(sati[p.id]?.naNalozima), pl = plan.get(p.id) || 0;
      const osnova = { projektId: p.id, naziv: naziv(p), sati: s, plan: pl };
      const razlog = sviSati(p) || (pl < NAJMANJE_PLANIRANO ? "nema plana sati" : "");
      return razlog ? { ...osnova, uRedu: null, razlog } : { ...osnova, posto: (s / pl) * 100, uRedu: s <= pl, razlog: "" };
    });
    const mjerljivi = redSati.filter((x) => x.uRedu !== null);
    const S = mjerljivi.reduce((a, x) => a + x.sati, 0), P = mjerljivi.reduce((a, x) => a + x.plan, 0);
    out.sati[m] = { vrijednost: postotak(S, P), dio: S, cjelina: P, stavke: redSati };

    // 3) Prekovremeni
    const pr = prekovremeni ? prekovremeni(m) : null;
    const svi = pr ? broj(pr.redovni) + broj(pr.prekovremeni) : 0;
    out.prekovremeni[m] = { vrijednost: postotak(broj(pr?.prekovremeni), svi), dio: broj(pr?.prekovremeni), cjelina: svi, osoba: pr?.osoba || 0, stavke: [] };

    // 4) Reklamacije kupaca
    const rekl = nesukladnosti.filter((n) => n.izvor === "reklamacija kupca" && n.status !== "Poništena" && mjesecOd(n.datum) === m);
    out.reklamacije[m] = { vrijednost: rekl.length, dio: rekl.length, cjelina: null, stavke: rekl.map((n) => ({ projektId: n.projektId || "", naziv: `Nesukladnost ${n.oznaka}`, opis: n.opis || "", stanje: n.status, uRedu: false, razlog: "" })) };

    // 5) Ponude: zadnja 3 mjeseca, jer ih je u jednom mjesecu premalo za postotak
    const od = pomakniMjesec(m, -2);
    const odlucene = ponude.filter((p) => ["Prihvaćena", "Odbijena"].includes(p.status)).map((p) => ({ p, kad: p.datumStatusa || p.datum || "" })).filter((x) => mjesecOd(x.kad) >= od && mjesecOd(x.kad) <= m)
      .sort((a, b) => b.kad.localeCompare(a.kad));
    const prihvacene = odlucene.filter((x) => x.p.status === "Prihvaćena").length;
    out.ponude[m] = { vrijednost: postotak(prihvacene, odlucene.length), dio: prihvacene, cjelina: odlucene.length, stavke: odlucene.map(({ p, kad }) => ({ naziv: [p.broj, p.naziv].filter(Boolean).join(" "), datum: kad, stanje: p.status, uRedu: p.status === "Prihvaćena", razlog: "" })) };

    // 6) Fakturirano
    const rac = (racuni || []).filter((r) => mjesecOd(r.datum) === m);
    out.fakturirano[m] = { vrijednost: racuni ? rac.reduce((a, r) => a + broj(r.iznosi?.neto), 0) : null, dio: rac.length, cjelina: null,
      stavke: [...rac.reduce((mapa, r) => { const k = r.kupac?.naziv || "Bez kupca"; const e = mapa.get(k) || { naziv: k, iznos: 0, racuna: 0, uRedu: true, razlog: "" }; e.iznos += broj(r.iznosi?.neto); e.racuna += 1; return mapa.set(k, e); }, new Map()).values()].sort((a, b) => b.iznos - a.iznos) };

    // 7) Marža
    const redMarza = (zarada ? gotoviUMjesecu : []).map((p) => {
      const z = zaradaProjekata.get(p.id);
      const osnova = { projektId: p.id, naziv: naziv(p), fakturirano: broj(z?.fakturirano), zarada: broj(z?.zarada), marza: z?.marza ?? null };
      const razlog = !(broj(z?.fakturirano) > 0) ? "nije fakturiran" : z.postoFakturirano == null ? "nema upisanu vrijednost" : z.postoFakturirano < NAJMANJE_FAKTURIRANO ? `fakturirano ${Math.floor(z.postoFakturirano)} %` : sviSati(p) || (z.postoFakturirano > NAJVISE_FAKTURIRANO ? `fakturirano ${Math.round(z.postoFakturirano)} % upisane vrijednosti — provjeriti` : "") || (!z.materijalUpisan ? "nema upisanog materijala" : "");
      return { ...osnova, uRedu: razlog ? null : true, razlog };
    });
    const konacni = redMarza.filter((x) => x.uRedu !== null);
    const F = konacni.reduce((a, x) => a + x.fakturirano, 0), Z = konacni.reduce((a, x) => a + x.zarada, 0);
    out.marza[m] = { vrijednost: postotak(Z, F), dio: Z, cjelina: F, projekata: konacni.length, stavke: redMarza };

    // 8) Sati po kupaonici
    const redKup = gotoviUMjesecu.filter((p) => p.koristiNormativ || brojKupaonica(p) > 0).map((p) => {
      const s = broj(sati[p.id]?.sati), n = brojKupaonica(p), pl = plan.get(p.id) || 0;
      const razlog = sviSati(p) || (n ? "" : "nema upisanih proizvodnih brojeva");
      return { projektId: p.id, naziv: naziv(p), sati: s, kupaonica: n, poKupaonici: n ? s / n : null, planPoKupaonici: n && pl > 0 ? pl / n : null, uRedu: razlog ? null : true, razlog };
    });
    const kup = redKup.filter((x) => x.uRedu !== null);
    const kS = kup.reduce((a, x) => a + x.sati, 0), kN = kup.reduce((a, x) => a + x.kupaonica, 0);
    out.kupaonice[m] = { vrijednost: kN > 0 ? kS / kN : null, dio: kS, cjelina: kN, stavke: redKup };
  }
  return out;
}
