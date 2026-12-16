// Narudžba kupca iz PDF-a (tipske kupaonice, samo B&O Prelog — odluka korisnika 15.12.2026.).
//
//  • Most šalje svaki PDF iz podmape "…Narudžb…" (npr. "01 Narudžba", "Narudžbenica") mape aktivnog tipskog projekta (kupaonice/datoteka,
//    vrsta "narudzba"). PDF koji nije narudžbenica B&O Prelog (Gosoft ispis "Narudžbenica br. …") samo se preskače.
//  • Iz PDF-a se čita: broj narudžbenice, datum ("Prelog, 9.12.2026."), datum isporuke, rok plaćanja, i stavke (šifra, naziv, količina,
//    neto cijena, neto iznos). PROVJERE: količina × cijena = iznos za svaku stavku, redni brojevi 1..n bez rupa, zbroj stavki = "Ukupno: EUR".
//    Ako bilo što ne prođe, narudžba se NE upisuje (greška se vidi u projektu).
//  • MASA (odluka 15.12.): masa po komadu = cijena stavke ÷ €/kg iz normativa projekta ("Pod Typ …" → grupa pod, "Stranica/Str Typ …" →
//    grupa komplet; projekt bez vlastitog normativa → zadani). Cijena ostaje točno ona iz PDF-a (ručna cijena), masa na 2 decimale.
//  • Narudžba s istim brojem (usporedba samo znamenki, "NA1 1052600343" = "1052600343") u ERP-u već postoji → ništa se ne mijenja.
//  • Kod projekta "(500-78)" u nazivima stavki mora odgovarati projektu; kupac projekta mora biti B&O Prelog.
//  • SPOJNI PROFILI (odluka 16.12.): narudžba s jednom stavkom "Spojni profili …" (npr. "Spojni profili - dodatno (500-72)", 1 KOM) je
//    narudžba za VIŠAK spojnih profila iznad 5 % mase stranica → upisuje se kao narudžba viška (spojniVisak, paušal: jm kom, cijena iz PDF-a,
//    masa = "182,25 kg" iz PDF-a, inače cijena ÷ €/kg stranica normativa). Mješavina spojnih i podova/stranica se ne upisuje.

const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, " ").trim().slice(0, max);
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
// Broj narudžbe za usporedbu: najdulji niz od 6+ znamenki ("NA1 1052600343" = "1052600343"; "1" iz "NA1" se ne broji), inače sve znamenke.
const samoZnamenke = (b) => { const t = String(b ?? ""); const nizovi = t.match(/\d{6,}/g); return nizovi ? nizovi.sort((x, y) => y.length - x.length)[0] : t.replace(/\D/g, ""); };
// "2.805,60" → 2805.6; "4" → 4; inače NaN
const broj = (s) => {
  const t = String(s ?? "").trim();
  if (!/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(t)) return NaN;
  return Number(t.replace(/\./g, "").replace(",", "."));
};
// "9.12.2026." / "14.01.2027" → ISO
const datumHr = (s) => {
  const m = String(s ?? "").match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  if (!m) return "";
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? d.toISOString().slice(0, 10) : "";
};

// Grupiranje stavki stranice u retke (y raste prema dolje), unutar retka po x.
function retciStranice(stavke, tol = 2) {
  const out = [];
  [...stavke].sort((a, b) => a.y - b.y || a.x - b.x).forEach((s) => {
    const r = out.find((x) => Math.abs(x.y - s.y) <= tol);
    if (r) r.stavke.push(s); else out.push({ y: s.y, stavke: [s] });
  });
  out.forEach((r) => r.stavke.sort((a, b) => a.x - b.x));
  return out;
}

// stranice: [{ stavke: [{ s, x, y, w }] }] (tekstPdfa). Vraća { jeNarudzba, broj, datum, datumIsporuke, rokPlacanja, danaPlacanja, opis,
// stavke: [{ rb, sifra, naziv, kolicina, cijena, iznos }], ukupno, greske, upozorenja }.
function procitajNarudzbuBO(stranice) {
  const greske = [], upozorenja = [];
  const sviRetci = (stranice || []).flatMap((st) => retciStranice(st.stavke || []));
  const redakTekst = (r) => r.stavke.map((x) => x.s).join(" ");
  const cijeli = sviRetci.map(redakTekst).join("\n");
  const mBroj = cijeli.match(/Narud\S*nica\s+br\.?\s*:?\s*(\d{6,})/i);
  const jeBO = /boprelog|B\s*&\s*O\s+Prelog|00780302003/i.test(cijeli);
  const rez = { jeNarudzba: !!(mBroj && jeBO), broj: mBroj ? mBroj[1] : "", datum: "", datumIsporuke: "", rokPlacanja: "", danaPlacanja: null, opis: "", masaKg: null, stavke: [], ukupno: null, greske, upozorenja };
  if (!rez.jeNarudzba) return rez;

  const vrijednost = (re) => { const m = cijeli.match(re); return m ? m[1].trim() : ""; };
  rez.datum = datumHr(vrijednost(/Prelog,\s*(\d{1,2}\.\s*\d{1,2}\.\s*\d{4})/i));
  // masa navedena u PDF-u ("182,25 kg" — kod narudžbe viška spojnih profila), inače null
  // (broj ne smije biti nastavak drugog broja: "1234,56 kg" ili "182.25 kg" se ne čitaju krivo kao 234,56 / 25 — tada se masa računa iz cijene)
  const kg = broj(vrijednost(/(?<![\d.,x×])(\d{1,3}(?:\.\d{3})*,\d+|\d+(?:,\d+)?)\s*kg\b(?!\s*\/)/i));
  rez.masaKg = Number.isFinite(kg) && kg > 0 ? kg : null;
  rez.datumIsporuke = datumHr(vrijednost(/Datum isporuke:\s*(\d{1,2}\.\s*\d{1,2}\.\s*\d{4})/i));
  rez.rokPlacanja = datumHr(vrijednost(/Rok pla\S*:\s*(\d{1,2}\.\s*\d{1,2}\.\s*\d{4})/i));
  const dana = Number(vrijednost(/Dana za pla\S*\s*:?\s*(\d{1,3})/i));
  rez.danaPlacanja = Number.isFinite(dana) && dana > 0 ? dana : null;
  // redak ispod "Datum isporuke" u desnom stupcu (npr. "Narudžba za 4", "Grafing 500-080") — opis kupca
  const iDat = sviRetci.findIndex((r) => /Datum isporuke/i.test(redakTekst(r)));
  if (iDat >= 0 && sviRetci[iDat + 1]) {
    const desno = sviRetci[iDat + 1].stavke.filter((x) => x.x > 280).map((x) => x.s).join(" ");
    if (desno && !/Uvjeti|Transport/i.test(desno)) rez.opis = tekst(desno, 120);
  }
  if (!rez.datum) greske.push("Datum narudžbe (\"Prelog, d.m.gggg.\") nije pročitan.");

  // Granica naziva i brojčanih stupaca: zaglavlje "JM" (ili "Količina"), inače 255 pt.
  const zaglavljeJM = sviRetci.flatMap((r) => r.stavke).find((x) => /^JM$/i.test(x.s));
  const granica = zaglavljeJM ? zaglavljeJM.x - 8 : 255;
  for (const redak of sviRetci) {
    // pdf.js ponekad spoji redni broj, šifru (i naziv) u jedan komad teksta ("1. 3101078001") — rastavi ga
    const r = { ...redak, stavke: redak.stavke.flatMap((x, i) => {
      const m = i === 0 ? String(x.s).match(/^(\d{1,3}\.)\s+(\d{6,})(?:\s+(.+))?$/) : null;
      return m ? [{ ...x, s: m[1] }, { ...x, s: m[2], x: x.x + 0.1 }, ...(m[3] ? [{ ...x, s: m[3], x: x.x + 0.2 }] : [])] : [x];
    }) };
    const [a, b] = r.stavke;
    if (!a || !b || !/^\d{1,3}\.$/.test(a.s) || !/^\d{6,}$/.test(b.s) || a.x > 40) continue;
    const naziv = r.stavke.filter((x) => x.x > b.x && x.x < granica).map((x) => x.s).join(" ").replace(/\s+/g, " ").trim();
    const brojevi = r.stavke.filter((x) => x.x >= granica).map((x) => x.s);
    const rb = Number(a.s.replace(".", ""));
    if (brojevi.length < 5) { greske.push(`Stavka ${rb}. (${b.s}): stupci nisu pročitani (${brojevi.join(" ")}).`); continue; }
    const [kol, cij, neto, pdv, izn] = brojevi;
    const kolicina = broj(kol), cijena = broj(neto), iznos = broj(izn), cijenaPrije = broj(cij);
    if (![kolicina, cijena, iznos].every(Number.isFinite) || !/%$/.test(pdv)) { greske.push(`Stavka ${rb}. (${b.s}): brojevi nisu pročitani (${brojevi.join(" ")}).`); continue; }
    if (!(kolicina > 0)) greske.push(`Stavka ${rb}. (${b.s}): količina ${kol}.`);
    if (Math.abs(r2(kolicina * cijena) - iznos) > 0.011) greske.push(`Stavka ${rb}. (${b.s}): ${kol} × ${neto} ≠ ${izn}.`);
    if (Number.isFinite(cijenaPrije) && Math.abs(cijenaPrije - cijena) > 0.001) upozorenja.push(`Stavka ${rb}. (${b.s}): cijena ${cij}, neto cijena ${neto} (rabat) — upisana neto cijena.`);
    if (!naziv) greske.push(`Stavka ${rb}. (${b.s}): naziv nije pročitan.`);
    rez.stavke.push({ rb, sifra: b.s, naziv: tekst(naziv, 200), kolicina, cijena, iznos });
  }
  if (!rez.stavke.length) greske.push("U PDF-u nije pročitana nijedna stavka.");
  // B&O ponekad preskoči redni broj (npr. 11. pa 13.) — samo upozorenje; pravu provjeru radi zbroj stavki = "Ukupno: EUR"
  const preskoceni = [];
  rez.stavke.forEach((s, i) => { const prije = i ? rez.stavke[i - 1].rb : 0; for (let k = prije + 1; k < s.rb; k++) preskoceni.push(k); });
  if (preskoceni.length) upozorenja.push(`U PDF-u nema rednog broja ${preskoceni.map((k) => `${k}.`).join(", ")} (zbroj stavki se slaže s ukupnim iznosom).`);
  if (new Set(rez.stavke.map((s) => s.rb)).size !== rez.stavke.length) greske.push("Isti redni broj stavke pojavljuje se dvaput.");
  const iUk = sviRetci.find((r) => /Ukupno:\s*EUR/i.test(redakTekst(r)));
  const uk = iUk ? broj(iUk.stavke[iUk.stavke.length - 1].s) : NaN;
  if (!Number.isFinite(uk)) greske.push("Iznos \"Ukupno: EUR\" nije pročitan.");
  else {
    rez.ukupno = uk;
    const zbroj = r2(rez.stavke.reduce((a, s) => a + s.iznos, 0));
    if (Math.abs(zbroj - uk) > 0.011) greske.push(`Zbroj stavki ${zbroj.toFixed(2)} € ≠ "Ukupno: EUR" ${uk.toFixed(2)} € — možda nije pročitana neka stavka.`);
  }
  rez.greske = [...new Set(greske)].slice(0, 20);
  return rez;
}

const kodIzNaziva = (naziv) => { const m = String(naziv || "").match(/\(\s*500\s*-\s*0*(\d{1,3})\s*\)/); return m ? String(Number(m[1])) : ""; };
const grupaStavke = (naziv) => (/^pod\b/i.test(naziv) ? "pod" : /^(stranic[ae]|str\.?)\s/i.test(naziv) ? "komplet" : /^spojni\s+profil/i.test(naziv) ? "spojni" : "");
const jeBOPrelog = (kupac) => /b\s*&\s*o\s+prelog/i.test(String(kupac?.naziv || ""));

// Od pročitanog PDF-a do zapisa narudžbe. Vraća { stanje: "upisana" | "postoji" | "greska", poruka, narudzba?, upozorenja }.
function izradiNarudzbu({ procitano, projekt, kupac, normativi, narudzbe, kodProjekta, nazivDatoteke, vrijeme, uid }) {
  const upozorenja = [...(procitano.upozorenja || [])];
  if (!projekt) return { stanje: "greska", poruka: "Projekt nije pronađen.", upozorenja };
  if (!jeBOPrelog(kupac)) return { stanje: "greska", poruka: `Kupac projekta ${projekt.sifra} nije B&O Prelog (${kupac?.naziv || "nema kupca"}) — narudžba iz PDF-a se ne upisuje.`, upozorenja };
  if (procitano.greske?.length) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana — provjera nije prošla: ${procitano.greske.join(" ")}`, upozorenja };
  const postojeca = (narudzbe || []).find((n) => samoZnamenke(n.broj) && samoZnamenke(n.broj) === samoZnamenke(procitano.broj));
  if (postojeca) {
    const tudja = postojeca.projektId !== projekt.id;
    return { stanje: "postoji", poruka: `Narudžba ${procitano.broj} već postoji u ERP-u${tudja ? " (na drugom projektu)" : ""} — ništa nije promijenjeno.`, upozorenja };
  }
  const kod = kodProjekta;
  const tudjiKod = kod ? procitano.stavke.filter((s) => kodIzNaziva(s.naziv) && kodIzNaziva(s.naziv) !== kod) : [];
  if (tudjiKod.length) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana: stavke su za 500-${kodIzNaziva(tudjiKod[0].naziv)}, a projekt ${projekt.sifra} je 500-${kod}.`, upozorenja };
  const normativ = (projekt.id && normativi?.poProjektima?.[projekt.id]) || normativi;
  const cijenaKg = (g) => Number((normativ?.grupe || []).find((x) => x.kljuc === g)?.cijenaKg) || 0;
  const nepoznate = procitano.stavke.filter((s) => !grupaStavke(s.naziv));
  const spojne = procitano.stavke.filter((s) => grupaStavke(s.naziv) === "spojni");
  if (spojne.length && !nepoznate.length) return narudzbaViskaSpojnih({ procitano, projekt, spojne, cijenaKgStranica: cijenaKg("komplet"), narudzbe, nazivDatoteke, vrijeme, uid, upozorenja });
  if (nepoznate.length) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana: stavka ${nepoznate.map((s) => `"${s.naziv}"`).join(", ")} nije ni pod ni stranica — upišite narudžbu ručno.`, upozorenja };
  const bezCijeneKg = [...new Set(procitano.stavke.map((s) => grupaStavke(s.naziv)).filter((g) => !(cijenaKg(g) > 0)))];
  if (bezCijeneKg.length) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana: normativ projekta nema €/kg za ${bezCijeneKg.map((g) => (g === "pod" ? "pod" : "stranice (komplet)")).join(" i ")}.`, upozorenja };

  const stavke = procitano.stavke.map((s) => {
    const g = grupaStavke(s.naziv);
    return { id: uid("nst"), sifra: s.sifra, naziv: s.naziv, jm: "Stk", kolicina: s.kolicina, masaJed: r2(s.cijena / cijenaKg(g)), nacinCijene: "rucno", cijenaKg: 0, cijena: s.cijena, bezMase: false };
  });
  const dijelovi = dijeloviNapomene(procitano);
  const narudzba = {
    id: uid("nar"), projektId: projekt.id, kupacId: projekt.kupacId, broj: procitano.broj, datum: procitano.datum,
    napomena: tekst(dijelovi.join(" · "), 300), bv: "", lieferanschrift: "",
    stavke,
    izPdfa: { datoteka: tekst(nazivDatoteke, 200), vrijeme, ukupno: procitano.ukupno, datumIsporuke: procitano.datumIsporuke || "", rokPlacanja: procitano.rokPlacanja || "", masaIzCijene: { pod: cijenaKg("pod"), komplet: cijenaKg("komplet") } },
  };
  const kom = stavke.reduce((a, s) => a + s.kolicina, 0);
  const kg = r2(stavke.reduce((a, s) => a + s.kolicina * s.masaJed, 0));
  return {
    stanje: "upisana",
    poruka: `Narudžba ${procitano.broj} upisana: ${stavke.length} stavki, ${kom} kom, ${procitano.ukupno.toLocaleString("hr-HR", { minimumFractionDigits: 2 })} €, ≈${kg.toLocaleString("hr-HR")} kg (masa = cijena ÷ €/kg normativa).`,
    narudzba, upozorenja,
  };
}

// "Datum isporuke … · Rok plaćanja … (60 dana) · Kupac: …" — dijelovi napomene narudžbe iz PDF-a.
function dijeloviNapomene(procitano) {
  return [
    procitano.datumIsporuke ? `Datum isporuke ${procitano.datumIsporuke.split("-").reverse().join(".")}.` : "",
    procitano.rokPlacanja ? `Rok plaćanja ${procitano.rokPlacanja.split("-").reverse().join(".")}.${procitano.danaPlacanja ? ` (${procitano.danaPlacanja} dana)` : ""}` : "",
    procitano.opis ? `Kupac: ${procitano.opis}` : "",
  ].filter(Boolean);
}

// Narudžba viška spojnih profila (paušal, vidi zaglavlje): točno jedna stavka "Spojni profili …", samo uz podove/stranice ne.
function narudzbaViskaSpojnih({ procitano, projekt, spojne, cijenaKgStranica, narudzbe, nazivDatoteke, vrijeme, uid, upozorenja }) {
  if (spojne.length !== procitano.stavke.length) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana: spojni profili su u istoj narudžbi s podovima/stranicama — upišite narudžbu ručno.`, upozorenja };
  if (spojne.length !== 1) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana: ${spojne.length} stavke spojnih profila (očekuje se jedna, paušal za višak) — upišite narudžbu ručno.`, upozorenja };
  const s = spojne[0];
  // Ručno upisana narudžba viška bez broja → most ne zna je li to ista narudžba; ne upisuje drugu (da se višak ne fakturira dvaput).
  const bezBroja = (narudzbe || []).find((n) => n.projektId === projekt.id && n.spojniVisak && !samoZnamenke(n.broj));
  if (bezBroja) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana: projekt već ima narudžbu za višak spojnih profila bez broja — upišite joj broj ${procitano.broj} (ako je to ista narudžba).`, upozorenja };
  if (s.kolicina !== 1) upozorenja.push(`Količina viška spojnih profila je ${s.kolicina} (očekuje se 1 kom paušal) — provjerite narudžbu.`);
  const izCijene = cijenaKgStranica > 0 ? r2((s.kolicina * s.cijena) / cijenaKgStranica) : 0;
  const kg = procitano.masaKg > 0 ? procitano.masaKg : izCijene;
  if (procitano.masaKg > 0 && izCijene > 0 && Math.abs(procitano.masaKg - izCijene) > 0.1 * izCijene) upozorenja.push(`Masa iz PDF-a (${procitano.masaKg.toLocaleString("hr-HR")} kg) jako se razlikuje od mase iz cijene i €/kg stranica (${izCijene.toLocaleString("hr-HR")} kg) — provjerite narudžbu.`);
  if (!(kg > 0)) return { stanje: "greska", poruka: `Narudžba ${procitano.broj} nije upisana: masa viška spojnih profila (kg) nije navedena u PDF-u, a normativ projekta nema €/kg stranica.`, upozorenja };
  if (!(procitano.masaKg > 0)) upozorenja.push(`Masa viška nije navedena u PDF-u — izračunata iz cijene i €/kg stranica normativa (${kg.toLocaleString("hr-HR")} kg).`);
  const narudzba = {
    id: uid("nar"), projektId: projekt.id, kupacId: projekt.kupacId, broj: procitano.broj, datum: procitano.datum, spojniVisak: true,
    napomena: tekst([`Višak spojnih profila iznad 5 % mase stranica — ${kg.toLocaleString("hr-HR")} kg.`, ...dijeloviNapomene(procitano)].join(" · "), 300), bv: "", lieferanschrift: "",
    stavke: [{ id: uid("nst"), sifra: s.sifra, naziv: s.naziv, jm: "kom", kolicina: s.kolicina, masaJed: r2(kg / s.kolicina), nacinCijene: "rucno", cijenaKg: 0, cijena: s.cijena, bezMase: false }],
    izPdfa: { datoteka: tekst(nazivDatoteke, 200), vrijeme, ukupno: procitano.ukupno, datumIsporuke: procitano.datumIsporuke || "", rokPlacanja: procitano.rokPlacanja || "", masaKg: kg },
  };
  return {
    stanje: "upisana",
    poruka: `Narudžba ${procitano.broj} upisana kao narudžba za višak spojnih profila: ${s.kolicina} kom, ${procitano.ukupno.toLocaleString("hr-HR", { minimumFractionDigits: 2 })} €, ${kg.toLocaleString("hr-HR")} kg (otpremnica i fakturiranje: kartica Spojni → Otpremnica za višak).`,
    narudzba, upozorenja,
  };
}

module.exports = { procitajNarudzbuBO, izradiNarudzbu, grupaStavke, kodIzNaziva, samoZnamenke, datumHr, broj };
