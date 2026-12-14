// Novi zadatak na projektu (radnom nalogu) dodan s nadzorne ploče: poslužitelj DODAJE jedan zadatak na zaključani,
// aktualni zapis projekta (ne zamjenjuje cijeli popis zadataka kopijom iz preglednika), sam postavlja tko je zadao i kada.
// Isti oblik zadatka kao kad se dodaje u detalju projekta (kartica Zadaci).
const ZATVORENI_STATUSI = ["Završen", "Arhiviran", "Otkazan"];
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (x, najvise) => String(x ?? "").trim().slice(0, najvise);

function noviZadatakProjekta(projekt, tijelo, { zaposlenikId, id, sada = new Date() } = {}) {
  if (!projekt) throw greska(404, "Projekt nije pronađen.");
  if (ZATVORENI_STATUSI.includes(projekt.status)) throw greska(409, `Projekt ${projekt.sifra || ""} je ${String(projekt.status).toLowerCase()} — zadatak se može dodati samo aktivnom projektu.`);
  const t = tijelo && typeof tijelo === "object" ? tijelo : {};
  const naziv = tekst(t.naziv, 500);
  if (!naziv) throw greska(400, "Upišite naziv zadatka.");
  const datum = t.planiraniDatum ? String(t.planiraniDatum) : "";
  if (datum && !/^\d{4}-\d{2}-\d{2}$/.test(datum)) throw greska(400, "Neispravan rok izvršenja.");
  const kome = tekst(t.dodijeljenoId, 100) || zaposlenikId;
  const napomena = tekst(t.napomena, 2000);
  const danas = sada.toISOString().slice(0, 10);
  return {
    id,
    naziv,
    izvrseno: false,
    izvrsioId: null,
    datumIzvrsenja: null,
    planiraniDatum: datum || null,
    dodijeljenoId: kome,
    zadaoId: zaposlenikId,
    zadanoDatum: sada.toISOString(),
    dodjelaVidjena: kome === zaposlenikId,
    kreiraoId: zaposlenikId,
    ...(napomena ? { napomena, napomenaAutorId: zaposlenikId, napomenaDatum: danas } : {}),
  };
}

module.exports = { noviZadatakProjekta };
