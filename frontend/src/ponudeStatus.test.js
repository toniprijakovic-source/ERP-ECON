import test from "node:test";
import assert from "node:assert/strict";
import { poslanoOd, danaCekanja, cekajuOdgovor, sNovimStatusom, zadnjiBrojUsluge } from "./ponudeStatus.js";

test("od kada čeka: datumPoslano, pa e-mail, pa datum ponude", () => {
  assert.equal(poslanoOd({ datum: "2026-10-01", emailPripremljen: "2026-10-03", datumPoslano: "2026-10-05" }), "2026-10-05");
  assert.equal(poslanoOd({ datum: "2026-10-01", emailPripremljen: "2026-10-03" }), "2026-10-03");
  assert.equal(poslanoOd({ datum: "2026-10-01" }), "2026-10-01");
});

test("dana čekanja samo za Poslana", () => {
  assert.equal(danaCekanja({ status: "Poslana", datum: "2026-10-04" }, "2026-11-30"), 57);
  assert.equal(danaCekanja({ status: "Prihvaćena", datum: "2026-10-04" }, "2026-11-30"), null);
  assert.equal(danaCekanja({ status: "Poslana", datum: "" }, "2026-11-30"), null);
});

test("čekaju odgovor: granica 14 dana, najdulje prvo", () => {
  const ponude = [
    { broj: "A", status: "Poslana", datum: "2026-11-20" },
    { broj: "B", status: "Poslana", datum: "2026-10-04" },
    { broj: "C", status: "Poslana", datum: "2026-11-16" },
    { broj: "D", status: "Revizija", datum: "2026-09-01" },
  ];
  assert.deepEqual(cekajuOdgovor(ponude, "2026-11-30").map((x) => `${x.ponuda.broj}:${x.dana}`), ["B:57", "C:14"]);
});

test("novi status: datumPoslano pri prelasku u Poslana, razlog samo uz Odbijena", () => {
  const p = { id: "p1", status: "U izradi", datum: "2026-11-01" };
  const poslana = sNovimStatusom(p, "Poslana", "2026-11-30");
  assert.equal(poslana.datumPoslano, "2026-11-30");
  assert.equal(poslana.datumStatusa, "2026-11-30");
  assert.equal(sNovimStatusom({ ...poslana, datumPoslano: "2026-11-02" }, "Poslana", "2026-11-30").datumPoslano, "2026-11-02");
  const odbijena = sNovimStatusom(poslana, "Odbijena", "2026-12-01", { razlog: "Cijena", napomena: "skuplji 12 %" });
  assert.equal(odbijena.razlogOdbijanja, "Cijena");
  assert.equal(odbijena.razlogOdbijanjaNapomena, "skuplji 12 %");
  const vracena = sNovimStatusom(odbijena, "Prihvaćena", "2026-12-02");
  assert.equal(vracena.razlogOdbijanja, undefined);
  assert.equal(vracena.datumPoslano, "2026-11-30");
});

test("zadnji broj usluge RN 40-04-NN", () => {
  assert.equal(zadnjiBrojUsluge([{ sifra: "RN 40-04-46" }, { sifra: "RN 40-04-51" }, { sifra: "RN 170-300" }, { sifra: "RN 40-04-9" }]), 51);
  assert.equal(zadnjiBrojUsluge([]), 0);
});
