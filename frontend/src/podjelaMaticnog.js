// Podjela matičnog broja po šaržama (Kontrola kvalitete → Matična knjiga → Matični broj).
// Kad je roba zaprimljena kao jedna šarža, a stvarno ih je više: dio količine koja je još na stanju prelazi na nove
// matične brojeve, svaki sa svojom šaržom. Ono što je već izdano ostaje na izvornom broju (izdatnice ga i dalje vode).
// Novi zapisi nemaju broj — dodjeljuje ga poslužitelj (dodijeliMaticneBrojeve), kao kod zaprimanja.
// Izvor "podjela", ne "zaprimanje": procjena dimenzija po redoslijedu lotova narudžbenice (dimenzijeMaticnog) i broj
// zaprimanja u izvještaju skladišta broje samo zapise iz zaprimanja.

export const brojKolicine = (v) => {
  const t = String(v ?? "").replace(",", ".").trim();
  return t === "" ? NaN : Number(t);
};
const zaokruzi = (v) => Math.round((Number(v) || 0) * 1000) / 1000;

// Atest koji već postoji za istu šaržu i kvalitetu (prenosi se na novi broj, kao kod zaprimanja).
export const atestIsteSarze = (knjiga, sarza, kvaliteta) => {
  const s = String(sarza || "").trim();
  if (!s) return null;
  return (knjiga || []).find((z) => String(z.sarza || "").trim() === s && (z.kvaliteta || "") === (kvaliteta || "") && z.atestBroj) || null;
};

// ukupno: primljena količina izvornog broja (iz obrasca); izdano: koliko je s njega izdano po izdatnicama.
// dijelovi: [{ kolicina, sarza }] — nove šarže. Vraća { greska, ukupnoNovih, ostaje, naStanju }.
export function provjeriPodjelu({ ukupno, izdano = 0, sarzaIzvornog = "", dijelovi = [] }) {
  const naStanju = zaokruzi(ukupno - izdano);
  const kolicine = dijelovi.map((d) => brojKolicine(d.kolicina));
  const ukupnoNovih = zaokruzi(kolicine.reduce((a, k) => a + (Number.isFinite(k) && k > 0 ? k : 0), 0));
  const ostaje = zaokruzi(ukupno - ukupnoNovih);
  const rez = (greska) => ({ greska, ukupnoNovih, ostaje, naStanju });
  if (!dijelovi.length) return rez("");
  for (let i = 0; i < dijelovi.length; i++) {
    const k = kolicine[i];
    if (!Number.isFinite(k) || k <= 0) return rez(`Upiši količinu ${i + 1}. nove šarže.`);
    if (!String(dijelovi[i].sarza || "").trim()) return rez(`Upiši oznaku ${i + 1}. nove šarže.`);
  }
  const oznake = dijelovi.map((d) => String(d.sarza).trim());
  const izvorna = String(sarzaIzvornog || "").trim();
  const ista = oznake.find((s) => izvorna && s === izvorna);
  if (ista) return rez(`Šarža ${ista} već je na ovom matičnom broju — nova šarža mora imati drugu oznaku.`);
  const dupla = oznake.find((s, i) => oznake.indexOf(s) !== i);
  if (dupla) return rez(`Šarža ${dupla} upisana je dvaput.`);
  if (ukupnoNovih > naStanju + 0.0005) {
    return rez(izdano > 0.0005
      ? `Na nove šarže može ići najviše ${naStanju} (toliko je još na stanju; izdano ${zaokruzi(izdano)} ostaje na ovom broju).`
      : `Na nove šarže može ići najviše ${naStanju}.`);
  }
  if (ostaje <= 0.0005) return rez("Na ovom matičnom broju mora ostati barem dio količine. Ako je cijela količina druga šarža, samo promijeni šaržu.");
  return rez("");
}

// izvorni: spremljeni zapis; polja: izmjene iz obrasca (kvaliteta, šarža, atest, datum, otpremnica, dimenzije, napomena…).
// Vraća { izvorni, novi } za jedno slanje na /api/maticnaKnjiga/patch (izvorni zadržava broj, novi dobivaju nove).
export function napraviPodjelu({ izvorni, polja = {}, ukupno, dijelovi, knjiga, noviId }) {
  const spojeno = { ...izvorni, ...polja };
  const ukupnoNovih = zaokruzi(dijelovi.reduce((a, d) => a + brojKolicine(d.kolicina), 0));
  // atest se traži među zapisima kakvi će biti nakon spremanja (izvorni s izmjenama iz obrasca)
  const knjigaNakon = (knjiga || []).map((z) => (z.id === izvorni.id ? spojeno : z));
  const novi = dijelovi.map((d) => {
    const sarza = String(d.sarza).trim();
    const atest = atestIsteSarze(knjigaNakon, sarza, spojeno.kvaliteta);
    return {
      id: noviId(), materijalId: spojeno.materijalId || "", sifra: spojeno.sifra || "", naziv: spojeno.naziv || "", jm: spojeno.jm || "",
      kvaliteta: spojeno.kvaliteta || "", sarza, atestBroj: atest?.atestBroj || "", atestVrsta: atest?.atestVrsta || "",
      datum: spojeno.datum || "", dobavljacId: spojeno.dobavljacId || "", narudzbenicaId: spojeno.narudzbenicaId || "", narudzbenicaBroj: spojeno.narudzbenicaBroj || "",
      otpremnicaDobavljaca: spojeno.otpremnicaDobavljaca || "", dimenzije: spojeno.dimenzije || "",
      kolicinaPrimljeno: zaokruzi(brojKolicine(d.kolicina)),
      napomena: `Podijeljeno iz matičnog broja ${izvorni.broj}`, izvor: "podjela", podijeljenoIz: izvorni.id,
    };
  });
  return { izvorni: { ...spojeno, kolicinaPrimljeno: zaokruzi(ukupno - ukupnoNovih) }, novi };
}
