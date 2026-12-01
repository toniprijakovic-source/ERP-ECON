// Izlazni računi (iz Konplasta, preko mosta) → fakturirano i zarada po projektu. Čiste funkcije, bez Reacta (testovi: izlazniRacuni.test.js).
// Vidi backend/izlazni-racuni.js. Račun nosi šifre RN-a iz napomene zaglavlja (racun.rnovi); projekt se traži po šifri ("RN 170-298" →
// "170-298"), pa račun nađe projekt i kad je projekt upisan nakon računa. Ručna dodjela (racun.rucno) ima prednost: { projektId: "<id>" }
// = taj projekt, { projektId: "" } = nije projekt (ne ulazi u zaradu).

// "RN 170-298" / "rn170-298" / " 170-298 " → "170-298"
export const kodRn = (s) => String(s || "").replace(/^\s*RN\s*[-:.]?\s*/i, "").replace(/\s+/g, "").trim();

// "1 izlazni račun", "3 izlazna računa", "12 izlaznih računa"
export const izlazniRacuniTekst = (n) => (n % 10 === 1 && n % 100 !== 11 ? `${n} izlazni račun` : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? `${n} izlazna računa` : `${n} izlaznih računa`);

export function projektiPoKodu(projekti) {
  const m = new Map();
  (projekti || []).forEach((p) => { const k = kodRn(p.sifra); if (k && !m.has(k)) m.set(k, p); });
  return m;
}

// Kojem projektu pripada račun: { projektId, nacin: "ručno" | "RN" | "", razlog (kad nema projekta), viseRn }
export function projektRacuna(racun, poKodu) {
  const rnovi = racun.rnovi || [];
  const viseRn = rnovi.length > 1;
  if (racun.rucno && typeof racun.rucno.projektId === "string") {
    return racun.rucno.projektId
      ? { projektId: racun.rucno.projektId, nacin: "ručno", razlog: "", viseRn }
      : { projektId: "", nacin: "ručno", razlog: "označeno: nije projekt", viseRn };
  }
  const nadjen = rnovi.map((k) => poKodu.get(kodRn(k))).find(Boolean);
  if (nadjen) return { projektId: nadjen.id, nacin: "RN", razlog: "", viseRn };
  return { projektId: "", nacin: "", razlog: rnovi.length ? `RN ${rnovi.join(", ")} nije u ERP-u` : "račun nema RN", viseRn };
}

// Svi računi po projektima. bezProjekta = računi koje treba pogledati (nema RN, RN nije u ERP-u); iskljuceni = ručno "nije projekt".
export function rasporediIzlazne(racuni, projekti) {
  const poKodu = projektiPoKodu(projekti);
  const postoji = new Set((projekti || []).map((p) => p.id));
  const poProjektu = new Map();
  const bezProjekta = [];
  const iskljuceni = [];
  const viseRn = [];
  let ukupno = 0, naProjektima = 0;
  (racuni || []).forEach((r) => {
    const neto = Number(r.iznosi?.neto) || 0;
    ukupno += neto;
    const d = projektRacuna(r, poKodu);
    if (d.viseRn && d.nacin !== "ručno") viseRn.push({ racun: r, ...d });
    if (d.projektId && postoji.has(d.projektId)) {
      const e = poProjektu.get(d.projektId) || { neto: 0, racuni: [] };
      e.neto += neto;
      e.racuni.push({ ...r, nacin: d.nacin, viseRn: d.viseRn });
      poProjektu.set(d.projektId, e);
      naProjektima += neto;
    } else if (d.nacin === "ručno" && !d.projektId) iskljuceni.push({ racun: r, razlog: d.razlog });
    else bezProjekta.push({ racun: r, razlog: d.projektId ? "dodijeljeni projekt više ne postoji" : d.razlog });
  });
  poProjektu.forEach((e) => { e.neto = Math.round(e.neto * 100) / 100; e.racuni.sort((a, b) => String(a.datum).localeCompare(String(b.datum))); });
  const r2 = (n) => Math.round(n * 100) / 100;
  return { poProjektu, bezProjekta, iskljuceni, viseRn, ukupno: r2(ukupno), naProjektima: r2(naProjektima) };
}

// Zarada projekta = fakturirano − materijal − vanjski troškovi (transport, usluge, ovjereni ulazni računi) − rad vlastitih radnika
// (sati bez kooperanata × trošak sata) − kooperanti (njihovi sati × satnica iz obračuna plaće). Marža = zarada / fakturirano.
export function zaradaProjekta({ fakturirano = 0, materijal = 0, vanjski = 0, sati = 0, satiKooperanata = 0, trosakKooperanata = 0, trosakSata = 0 }) {
  const satiVlastiti = Math.max(0, (Number(sati) || 0) - (Number(satiKooperanata) || 0));
  const rad = satiVlastiti * (Number(trosakSata) || 0);
  const kooperanti = Number(trosakKooperanata) || 0;
  const troskovi = (Number(materijal) || 0) + (Number(vanjski) || 0) + rad + kooperanti;
  const zarada = (Number(fakturirano) || 0) - troskovi;
  return { satiVlastiti, rad, kooperanti, troskovi, zarada, marza: fakturirano > 0 ? (zarada / fakturirano) * 100 : null };
}
