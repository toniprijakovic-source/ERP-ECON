import test from "node:test";
import assert from "node:assert/strict";
import { razlikaGodisnjeg, primijeniRazlikuGodisnjeg } from "./godisnjiPatch.js";

const staro = { godine: { "2026": { osnovniDani: 20, evidencijaOd: "2026-01-01", zaposlenici: { a: { preneseno: 3 }, b: { preneseno: 1 } } } } };

test("bez promjene → prazan popis", () => {
  assert.deepEqual(razlikaGodisnjeg(staro, JSON.parse(JSON.stringify(staro))), []);
});

test("zamjena kod jednog zaposlenika → samo njegov zapis", () => {
  const novo = { godine: { "2026": { ...staro.godine["2026"], zaposlenici: { ...staro.godine["2026"].zaposlenici, a: { preneseno: 3, zamjene: [{ datum: "2026-11-20", sati: 8 }] } } } } };
  assert.deepEqual(razlikaGodisnjeg(staro, novo), [{ put: ["godine", "2026", "zaposlenici", "a"], vrijednost: { preneseno: 3, zamjene: [{ datum: "2026-11-20", sati: 8 }] } }]);
});

test("polje godine, nova godina, uklonjen zaposlenik", () => {
  const novo = { godine: { "2026": { osnovniDani: 21, evidencijaOd: "2026-01-01", zaposlenici: { a: { preneseno: 3 } } }, "2027": { osnovniDani: 20 } } };
  assert.deepEqual(razlikaGodisnjeg(staro, novo), [
    { put: ["godine", "2026", "osnovniDani"], vrijednost: 21 },
    { put: ["godine", "2026", "zaposlenici", "b"], vrijednost: null },
    { put: ["godine", "2027", "osnovniDani"], vrijednost: 20 },
  ]);
});

test("godina koje nema u novom stanju se ne briše; prazno staro stanje", () => {
  assert.deepEqual(razlikaGodisnjeg(staro, { godine: {} }), []);
  assert.deepEqual(razlikaGodisnjeg(undefined, { godine: { "2026": { osnovniDani: 20 } } }), [{ put: ["godine", "2026", "osnovniDani"], vrijednost: 20 }]);
});

test("primjena razlike daje novo stanje i ne mijenja ulaz", () => {
  const novo = { godine: { "2026": { osnovniDani: 22, evidencijaOd: "2026-01-01", zaposlenici: { a: { preneseno: 4 } } } } };
  const kopija = JSON.stringify(staro);
  assert.deepEqual(primijeniRazlikuGodisnjeg(staro, razlikaGodisnjeg(staro, novo)), novo);
  assert.equal(JSON.stringify(staro), kopija);
});
