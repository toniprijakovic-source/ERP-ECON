// Otpremnice kupcu — pravila vlasnika (14.12.2026):
//  1) izdana otpremnica smije se mijenjati sve dok nije fakturirana: čim je (i djelomično) u podlozi za fakturu ili je ručno označena
//     "Već fakturirano", stavke (naziv, JM, količina, veza na narudžbu) se više ne mijenjaju — težina i oznaka fakturiranja smiju;
//  2) po stavci narudžbe kupca zbroj na svim otpremnicama ne smije premašiti naručeno. Stari višak (izdan prije ovog pravila) se ne
//     dira: odbija se samo izmjena koja zbroj iznad naručenog POVEĆA.
// Kooperantske otpremnice (dorada) i stavke bez veze na narudžbu (slobodne, tipski projekti po normativu) ovdje se ne provjeravaju.
// Provjera radi na trenutnim zaključanim podacima u PUT /api/otpremnice/patch (server.js); greška → 409 s porukom za korisnika.

const greska = (poruka) => Object.assign(new Error(poruka), { httpStatus: 409 });
const kolicina = (v) => Number(String(v ?? "").replace(",", ".")) || 0;
// Ono što kupac vidi kao sadržaj otpremnice (bez težine, opisa i oznaka fakturiranja).
const sadrzaj = (o) => JSON.stringify({
  projektId: o?.projektId || "", narudzbaId: o?.narudzbaId || "", vrsta: o?.vrsta || "",
  stavke: (o?.stavke || []).map((s) => [s.narudzbaStavkaId || "", String(s.naziv || ""), String(s.jm || ""), kolicina(s.kolicina), (s.isporukaIds || []).length]),
});
const podlogeOtpremnice = (o, podloge) => (podloge || []).filter((p) => (p?.otpremniceIds || []).includes(o.id));

// Zbroj otpremljenog po stavci narudžbe (bez kooperantskih otpremnica).
function otpremljenoPoStavci(otpremnice) {
  const m = new Map();
  for (const o of otpremnice || []) {
    if (!o || o.vrsta === "kooperant") continue;
    for (const s of o.stavke || []) if (s?.narudzbaStavkaId) m.set(s.narudzbaStavkaId, (m.get(s.narudzbaStavkaId) || 0) + kolicina(s.kolicina));
  }
  return m;
}

function provjeriIzmjeneOtpremnica({ upsert = [], trenutno = [], obrisaniIds = new Set(), podloge = [], narudzbe = [] }) {
  const poId = new Map(trenutno.map((o) => [o.id, o]));
  const promijenjene = upsert.filter((o) => { const staro = poId.get(o.id); return !staro || sadrzaj(staro) !== sadrzaj(o); });
  // 1) Fakturirana otpremnica se ne mijenja.
  for (const o of promijenjene) {
    const staro = poId.get(o.id);
    if (!staro || staro.vrsta === "kooperant") continue;
    const pod = podlogeOtpremnice(staro, podloge);
    if (pod.length || staro.fakturiranoRucno) {
      throw greska(`Otpremnica ${staro.broj} je već fakturirana (${pod.length ? `podloga ${pod.map((p) => p.broj).filter(Boolean).join(", ")}` : "označeno „Već fakturirano”"}) — stavke se više ne mogu mijenjati.`);
    }
  }
  // 2) Ne više od naručenog (samo stavke narudžbe koje ova izmjena dira; stari višak smije ostati, ali ne smije rasti).
  const dotaknute = new Set();
  for (const o of promijenjene) {
    for (const s of o.stavke || []) if (s?.narudzbaStavkaId) dotaknute.add(s.narudzbaStavkaId);
    for (const s of poId.get(o.id)?.stavke || []) if (s?.narudzbaStavkaId) dotaknute.add(s.narudzbaStavkaId);
  }
  if (!dotaknute.size) return;
  const upsertIds = new Set(upsert.map((o) => o.id));
  const prije = otpremljenoPoStavci(trenutno);
  const poslije = otpremljenoPoStavci([...trenutno.filter((o) => !obrisaniIds.has(o.id) && !upsertIds.has(o.id)), ...upsert]);
  const stavkeNarudzbi = new Map();
  for (const n of narudzbe || []) for (const s of n?.stavke || []) if (s?.id) stavkeNarudzbi.set(s.id, { s, n });
  for (const id of dotaknute) {
    const x = stavkeNarudzbi.get(id);
    const naruceno = kolicina(x?.s?.kolicina);
    if (!x || !(naruceno > 0)) continue;
    const p = poslije.get(id) || 0, r = prije.get(id) || 0;
    if (p > naruceno && p > r) {
      throw greska(`${x.s.naziv || "Stavka"} (narudžba ${x.n.broj || ""}): naručeno ${naruceno}, na otpremnicama bi bilo ${p}. Ne može se otpremiti više od naručenog.`);
    }
  }
}

module.exports = { provjeriIzmjeneOtpremnica, otpremljenoPoStavci, sadrzaj };
