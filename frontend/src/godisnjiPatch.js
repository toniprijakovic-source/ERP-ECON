// Godišnji odmor ({ godine: { [godina]: { osnovniDani, …, zaposlenici: { [id]: {…} } } } }) sprema se kao popis promjena za
// PUT /api/godisnjiOdmor/patch, a ne kao cijeli objekt — prozor otvoren odavno inače briše tuđe izmjene (npr. zamjenu prekovremenih
// upisanu u Obračunu plaća). Testirano u godisnjiPatch.test.js.
//   promjena = { put: [...], vrijednost }; vrijednost null = brisanje
//   putanje: [polje] (osim "godine"), ["godine", g, polje] (osim "zaposlenici"), ["godine", g, "zaposlenici", zaposlenikId]
const jeObjekt = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isto = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function razlikaGodisnjeg(staro, novo) {
  const s = jeObjekt(staro) ? staro : {};
  const n = jeObjekt(novo) ? novo : {};
  const promjene = [];
  const usporedi = (put, a, b) => { if (!isto(a, b)) promjene.push({ put, vrijednost: b === undefined ? null : b }); };
  for (const polje of new Set([...Object.keys(s), ...Object.keys(n)])) {
    if (polje !== "godine") usporedi([polje], s[polje], n[polje]);
  }
  const sg = jeObjekt(s.godine) ? s.godine : {};
  const ng = jeObjekt(n.godine) ? n.godine : {};
  // Godina koje u novom stanju nema ne briše se (aplikacija godine ne briše; tako stari prozor ne može obrisati godinu koju nije vidio).
  for (const g of Object.keys(ng)) {
    const a = jeObjekt(sg[g]) ? sg[g] : {};
    const b = jeObjekt(ng[g]) ? ng[g] : {};
    for (const polje of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (polje !== "zaposlenici") usporedi(["godine", g, polje], a[polje], b[polje]);
    }
    const az = jeObjekt(a.zaposlenici) ? a.zaposlenici : {};
    const bz = jeObjekt(b.zaposlenici) ? b.zaposlenici : {};
    for (const id of new Set([...Object.keys(az), ...Object.keys(bz)])) usporedi(["godine", g, "zaposlenici", id], az[id], bz[id]);
  }
  return promjene;
}

// Ista pravila kao na poslužitelju — za optimistični prikaz prije odgovora.
export function primijeniRazlikuGodisnjeg(trenutno, promjene) {
  const rezultat = jeObjekt(trenutno) ? JSON.parse(JSON.stringify(trenutno)) : {};
  for (const { put, vrijednost } of promjene) {
    let cilj = rezultat;
    for (const dio of put.slice(0, -1)) { if (!jeObjekt(cilj[dio])) cilj[dio] = {}; cilj = cilj[dio]; }
    if (vrijednost === null || vrijednost === undefined) delete cilj[put[put.length - 1]];
    else cilj[put[put.length - 1]] = vrijednost;
  }
  return rezultat;
}
