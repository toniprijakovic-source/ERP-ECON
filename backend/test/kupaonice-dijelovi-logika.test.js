// Logika gotovosti dijelova kupaonica (kupaonice-dijelovi-logika.js) — izmišljeni podaci.
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../kupaonice-dijelovi-logika");

const projekt = () => ({
  id: "p1", koristiNormativ: true,
  stavkePod: [{ id: "pod1", oznaka: "A" }],
  stavkeKomplet: [{ id: "k4", oznaka: "A" }, { id: "k5", oznaka: "B", brojStranica: 5 }],
  proizvodniBrojevi: [{ id: "pb1", broj: "101", podId: "pod1", stranicaId: "k4" }, { id: "pb2", broj: "102", podId: "pod1", stranicaId: "k5" }, { id: "pb3", broj: "103", podId: "", stranicaId: "k4" }],
  isporuke: [
    { id: "i1", grupa: "stavkePod", proizvodniBrojId: "pb1", isporuceno: false },
    { id: "i2", grupa: "stavkeKomplet", proizvodniBrojId: "pb1", isporuceno: false },
    { id: "i3", grupa: "stavkePod", proizvodniBrojId: "pb2", isporuceno: false, uOtpremniciId: "o1" },
    { id: "i4", grupa: "stavkeKomplet", proizvodniBrojId: "pb2", isporuceno: false },
  ],
});
const gotovo = (pbId, dio, ime = "Ana", upisano = "2026-12-18T08:00:00.000Z") => ({ pbId, dio, vrsta: "gotovo", operaterIme: ime, upisao: "Stanica", upisano });

test("dijelovi PB-a: pod, stranice prema tipu kompleta (zadano 4), krov", () => {
  const p = projekt();
  assert.deepEqual(L.dijeloviPB(p, p.proizvodniBrojevi[0]), ["pod", "s1", "s2", "s3", "s4", "krov"]);
  assert.deepEqual(L.dijeloviPB(p, p.proizvodniBrojevi[1]), ["pod", "s1", "s2", "s3", "s4", "s5", "krov"]);
  assert.deepEqual(L.dijeloviPB(p, p.proizvodniBrojevi[2]), ["s1", "s2", "s3", "s4", "krov"]);
  assert.equal(L.brojStranica({ brojStranica: 0 }), 4);
  assert.equal(L.brojStranica({ brojStranica: 12 }), 4);
  assert.equal(L.brojStranica({ brojStranica: "7" }), 7);
});

test("provjera zapisa", () => {
  const p = projekt();
  assert.equal(L.provjeriZapis(p, { pbId: "pb1", dio: "s4", vrsta: "gotovo" }), "");
  assert.match(L.provjeriZapis(p, { pbId: "pb1", dio: "s5", vrsta: "gotovo" }), /4 stranica/);
  assert.equal(L.provjeriZapis(p, { pbId: "pb2", dio: "s5", vrsta: "gotovo" }), "");
  assert.match(L.provjeriZapis(p, { pbId: "pb3", dio: "pod", vrsta: "gotovo" }), /ne postoji/);
  assert.match(L.provjeriZapis(p, { pbId: "pbX", dio: "pod", vrsta: "gotovo" }), /nije pronađen/);
  assert.match(L.provjeriZapis(p, { pbId: "pb1", dio: "s1", vrsta: "isporuceno" }), /samo za krov/);
  assert.equal(L.provjeriZapis(p, { pbId: "pb1", dio: "krov", vrsta: "isporuceno" }), "");
  assert.match(L.provjeriZapis({ ...p, koristiNormativ: false }, { pbId: "pb1", dio: "pod", vrsta: "gotovo" }), /tipski/);
  assert.match(L.provjeriZapis(null, {}), /Projekt/);
});

test("pod spreman nakon skeniranja poda; komplet tek kad su sve stranice (krov nije uvjet)", () => {
  const p = projekt();
  let r = L.primijeniGotovost(p, [gotovo("pb1", "pod"), gotovo("pb1", "s1"), gotovo("pb1", "s2"), gotovo("pb1", "s3"), gotovo("pb1", "krov")], ["pb1"], { vrijeme: "T1", tko: "Stanica" });
  assert.deepEqual(r.promjene.map((c) => [c.isporukaId, c.isporuceno]), [["i1", true]]);
  const i1 = r.projekt.isporuke.find((i) => i.id === "i1");
  assert.deepEqual([i1.spremnoVrijeme, i1.spremnoTko, i1.spremnoIzvor], ["T1", "Ana", "sken"]);
  r = L.primijeniGotovost(r.projekt, [gotovo("pb1", "pod"), gotovo("pb1", "s1"), gotovo("pb1", "s2"), gotovo("pb1", "s3"), gotovo("pb1", "s4", "Ivo", "2026-12-18T09:00:00.000Z")], ["pb1"], { vrijeme: "T2" });
  assert.deepEqual(r.promjene.map((c) => [c.isporukaId, c.isporuceno]), [["i2", true]]);
  assert.equal(r.projekt.isporuke.find((i) => i.id === "i2").spremnoTko, "Ivo", "komplet dobiva ime onoga tko je skenirao zadnju stranicu");
});

test("otpremnica i zatvoreni retci se ne diraju; tip s 5 stranica treba MK-5", () => {
  const p = projekt();
  const r = L.primijeniGotovost(p, ["pod", "s1", "s2", "s3", "s4"].map((d) => gotovo("pb2", d)), ["pb2"], { vrijeme: "T" });
  assert.deepEqual(r.promjene, []);
  const r2 = L.primijeniGotovost(p, ["s1", "s2", "s3", "s4", "s5"].map((d) => gotovo("pb2", d)), ["pb2"], { vrijeme: "T" });
  assert.deepEqual(r2.promjene.map((c) => c.isporukaId), ["i4"]);
});

test("poništenje skeniranja skida samo kvačicu koju je postavilo skeniranje", () => {
  const p = projekt();
  p.isporuke[0] = { ...p.isporuke[0], isporuceno: true, spremnoIzvor: "sken", spremnoVrijeme: "T0" };
  p.isporuke[1] = { ...p.isporuke[1], isporuceno: true, spremnoIzvor: "rucno", spremnoVrijeme: "T0" };
  const r = L.primijeniGotovost(p, [], ["pb1"], { vrijeme: "T3", tko: "Voditelj" });
  assert.deepEqual(r.promjene.map((c) => [c.isporukaId, c.isporuceno]), [["i1", false]]);
  assert.equal(r.projekt.isporuke[1].isporuceno, true);
});

test("zaštita od starog prozora: stariji pečat ne vraća kvačicu; svjež prozor mijenja i dobiva pečat", () => {
  const stari = { isporuke: [{ id: "i1", isporuceno: true, spremnoVrijeme: "2026-12-18T08:00:00.000Z", spremnoTko: "Ana", spremnoIzvor: "sken" }, { id: "i2", isporuceno: false }] };
  // stari prozor: nije vidio skeniranje (nema pečata) i šalje isporuceno false
  let n = L.zadrziSpremno(stari, { isporuke: [{ id: "i1", isporuceno: false }, { id: "i2", isporuceno: false }] }, { vrijeme: "2026-12-18T10:00:00.000Z", tko: "Ivo" });
  assert.deepEqual([n.isporuke[0].isporuceno, n.isporuke[0].spremnoTko], [true, "Ana"]);
  // svjež prozor (vidio isti pečat) ručno skida kvačicu → novi pečat
  n = L.zadrziSpremno(stari, { isporuke: [{ ...stari.isporuke[0], isporuceno: false }, { id: "i2", isporuceno: false }] }, { vrijeme: "2026-12-18T10:00:00.000Z", tko: "Ivo" });
  assert.deepEqual([n.isporuke[0].isporuceno, n.isporuke[0].spremnoTko, n.isporuke[0].spremnoIzvor, n.isporuke[0].spremnoVrijeme], [false, "Ivo", "rucno", "2026-12-18T10:00:00.000Z"]);
  // ručna kvačica na retku bez pečata
  n = L.zadrziSpremno(stari, { isporuke: [stari.isporuke[0], { id: "i2", isporuceno: true }] }, { vrijeme: "V", tko: "Ivo" });
  assert.deepEqual([n.isporuke[1].isporuceno, n.isporuke[1].spremnoTko, n.isporuke[1].spremnoIzvor], [true, "Ivo", "rucno"]);
  // bez promjene → isti objekt
  const isti = { isporuke: [stari.isporuke[0], { id: "i2", isporuceno: false }] };
  assert.equal(L.zadrziSpremno(stari, isti, { vrijeme: "V" }), isti);
  // novi projekt (nema starog) s označenim retkom dobiva pečat
  n = L.zadrziSpremno(null, { isporuke: [{ id: "x", isporuceno: true }] }, { vrijeme: "V", tko: "Ivo" });
  assert.equal(n.isporuke[0].spremnoIzvor, "rucno");
  assert.equal(L.zadrziSpremno(stari, { naziv: "bez isporuka" }, {}).naziv, "bez isporuka");
});

test("ručno skinuta kvačica ne vraća se sama; novi sken te grupe je vraća; krov i druga grupa ne diraju", () => {
  const p = projekt();
  p.isporuke[1] = { ...p.isporuke[1], isporuceno: false, spremnoIzvor: "rucno", spremnoVrijeme: "2026-12-18T10:00:00.000Z" };
  const stare = ["s1", "s2", "s3", "s4"].map((d) => gotovo("pb1", d, "Ana", "2026-12-18T08:00:00.000Z"));
  let r = L.primijeniGotovost(p, stare, ["pb1"], { vrijeme: "T" });
  assert.equal(r.projekt.isporuke[1].isporuceno, false, "stari skenovi ne poništavaju ručnu odluku");
  r = L.primijeniGotovost(p, [...stare.slice(0, 3), gotovo("pb1", "s4", "Ivo", "2026-12-18T11:00:00.000Z")], [{ pbId: "pb1", grupa: "stavkeKomplet" }], { vrijeme: "T" });
  assert.equal(r.projekt.isporuke[1].isporuceno, true, "ponovni sken nakon ručne promjene");
  r = L.primijeniGotovost(p, [...stare, gotovo("pb1", "pod")], [{ pbId: "pb1", grupa: "stavkePod" }], { vrijeme: "T" });
  assert.deepEqual(r.promjene.map((c) => c.isporukaId), ["i1"], "sken poda preračunava samo pod");
  assert.equal(L.grupaDijela("krov"), "");
  assert.equal(L.grupaDijela("s3"), "stavkeKomplet");
});

test("brzi ispravak iste osobe nije 'stari prozor'", () => {
  const stari = { isporuke: [{ id: "i1", isporuceno: true, spremnoVrijeme: "2026-12-18T10:00:00.000Z", spremnoTko: "Ivo", spremnoTkoId: "z-ivo", spremnoIzvor: "rucno" }] };
  const novi = { isporuke: [{ id: "i1", isporuceno: false }] };
  let n = L.zadrziSpremno(stari, novi, { vrijeme: "2026-12-18T10:00:30.000Z", tko: "Ivo", tkoId: "z-ivo" });
  assert.equal(n.isporuke[0].isporuceno, false);
  n = L.zadrziSpremno(stari, novi, { vrijeme: "2026-12-18T10:00:30.000Z", tko: "Ana", tkoId: "z-ana" });
  assert.equal(n.isporuke[0].isporuceno, true, "druga osoba sa starim prozorom ne skida");
  n = L.zadrziSpremno(stari, novi, { vrijeme: "2026-12-18T10:05:00.000Z", tko: "Ivo", tkoId: "z-ivo" });
  assert.equal(n.isporuke[0].isporuceno, true, "nakon 2 min vrijedi zaštita");
});
