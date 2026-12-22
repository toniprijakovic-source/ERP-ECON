// Financije → Banka: sažetak računa iz bankovnih izvoda (backend/izvodi.js) — zadnje stanje, koliko je star zadnji izvod, izvodi koji se ne slažu,
// stanje mosta (vidi li mapu izvoda). Samo računanje, bez prikaza; danas/sada se predaju (testovi).

const DAN = 86400000;
// Izvod postoji samo za dane s prometom i stiže idući radni dan — zato upozorenje tek od 5 dana (petak → srijeda), a nedostajući izvod
// između dva postojeća pouzdano pokazuje prekid niza (početno ≠ prethodno završno).
export const DANA_DO_UPOZORENJA = 5;
export const MINUTA_MOST_TIHO = 15; // most javlja stanje svake 2 minute

export const danaIzmedju = (odISO, doISO) => {
  if (!odISO || !doISO) return null;
  return Math.round((Date.parse(`${doISO}T00:00:00Z`) - Date.parse(`${odISO}T00:00:00Z`)) / DAN);
};

// racun = { kljuc, naziv, izvodi: [{ datumDo, broj, zavrsno, raspolozivo, uskladjeno, razlika, … }] (redom po datumu), most }
export function sazetakRacuna(racun, danas, sada = Date.now()) {
  const izvodi = racun?.izvodi || [];
  const zadnji = izvodi.length ? izvodi[izvodi.length - 1] : null;
  const danaOdZadnjeg = zadnji ? danaIzmedju(zadnji.datumDo, danas) : null;
  const neuskladjeni = izvodi.filter((i) => i.uskladjeno === false);
  // Prekid niza: početno stanje izvoda ≠ završno prethodnog (nedostaje izvod između njih).
  const prekidi = [];
  for (let k = 1; k < izvodi.length; k++) {
    const a = izvodi[k - 1], b = izvodi[k];
    if (a.zavrsno != null && b.pocetno != null && Math.abs(a.zavrsno - b.pocetno) > 0.005) prekidi.push({ izmedju: [a.datumDo, b.datumDo], razlika: Math.round((b.pocetno - a.zavrsno) * 100) / 100 });
  }
  const most = racun?.most || null;
  const minutaOdMosta = most?.vrijeme ? Math.round((sada - Date.parse(most.vrijeme)) / 60000) : null;
  const upozorenja = [];
  if (!zadnji) upozorenja.push("Još nema nijednog izvoda.");
  else if (danaOdZadnjeg >= DANA_DO_UPOZORENJA) upozorenja.push(`Zadnji izvod je od prije ${danaOdZadnjeg} dana. Ako je nakon toga bilo uplata ili isplata, noviji izvodi nisu spremljeni u mapu.`);
  if (neuskladjeni.length) upozorenja.push(`${neuskladjeni.length} ${neuskladjeni.length === 1 ? "izvod se ne slaže" : "izvoda se ne slažu"} (početno + stavke ≠ završno).`);
  if (prekidi.length) upozorenja.push(`Nedostaje izvod: stanje se ne nastavlja ${prekidi.length === 1 ? "na jednom mjestu" : `na ${prekidi.length} mjesta`}.`);
  if (!most) upozorenja.push("Most se za ovaj račun još nije javio.");
  else if (most.dostupno === false) upozorenja.push(`Most ne može čitati mapu izvoda${most.mapa ? ` (${most.mapa})` : ""}.${most.poruka ? ` ${most.poruka}` : ""}`);
  else if (minutaOdMosta != null && minutaOdMosta > MINUTA_MOST_TIHO) upozorenja.push(`Most se nije javio ${minutaOdMosta >= 120 ? `${Math.round(minutaOdMosta / 60)} h` : `${minutaOdMosta} min`} — radi li na serveru?`);
  if (most?.greske > 0) upozorenja.push(`${brojDatoteka(most.greske)} — ${most.greske % 10 === 1 && most.greske % 100 !== 11 ? "nije pročitana" : [2, 3, 4].includes(most.greske % 10) && ![12, 13, 14].includes(most.greske % 100) ? "nisu pročitane" : "nije pročitano"} (vidi zapisnik mosta).`);
  return { zadnji, danaOdZadnjeg, neuskladjeni, prekidi, most, minutaOdMosta, upozorenja };
}

// "1 datoteka", "2 datoteke", "5 datoteka", "11 datoteka", "22 datoteke".
export const brojDatoteka = (n) => `${n} ${[2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "datoteke" : "datoteka"}`;

// Stavke izvoda za prikaz: plaće, isplate radnicima i prijenosi označeni, ostalo po iznosu.
export const oznakaStavke = (s) => (s?.vrsta === "placa" ? "Plaće" : s?.vrsta === "radnici" ? "Radnici" : s?.vrsta === "prijenos" ? "Prijenos" : s?.iznos > 0 ? "Uplata" : "Isplata");
