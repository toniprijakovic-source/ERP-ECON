// Provjere analize DXF crteža za lasersko rezanje. Pokretanje: `node --test src/dxfRez.test.js` u mapi frontend.
// Svi podaci su izmišljeni: DXF tekst se generira u samom testu.
import test from "node:test";
import assert from "node:assert/strict";
import { analizirajDxf } from "./dxfRez.js";

// ---------- pomoćnici za sintetički DXF ----------

const zapis = (tip, grupe) => ["0", tip, ...grupe.flatMap(([k, v]) => [String(k), String(v)])].join("\n");
const linija = (x1, y1, x2, y2, sloj = "REZ") => zapis("LINE", [[8, sloj], [10, x1], [20, y1], [11, x2], [21, y2]]);
const krug = (cx, cy, r, sloj = "REZ", dodatno = []) => zapis("CIRCLE", [[8, sloj], [10, cx], [20, cy], [40, r], ...dodatno]);
const luk = (cx, cy, r, a1, a2, sloj = "REZ") => zapis("ARC", [[8, sloj], [10, cx], [20, cy], [40, r], [50, a1], [51, a2]]);
const lwpoly = (vrhovi, zatvorena, sloj = "REZ") =>
  zapis("LWPOLYLINE", [
    [8, sloj],
    [90, vrhovi.length],
    [70, zatvorena ? 1 : 0],
    ...vrhovi.flatMap(([x, y, b]) => (b ? [[10, x], [20, y], [42, b]] : [[10, x], [20, y]])),
  ]);
const pravokutnik = (x, y, w, h, sloj = "REZ") => [
  linija(x, y, x + w, y, sloj),
  linija(x + w, y, x + w, y + h, sloj),
  linija(x + w, y + h, x, y + h, sloj),
  linija(x, y + h, x, y, sloj),
];

function dxf(entiteti, { insunits = null, blokovi = [], eol = "\n" } = {}) {
  const dijelovi = [];
  if (insunits != null) dijelovi.push(["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", String(insunits), "0", "ENDSEC"].join("\n"));
  if (blokovi.length) dijelovi.push(["0", "SECTION", "2", "BLOCKS", ...blokovi, "0", "ENDSEC"].join("\n"));
  dijelovi.push(["0", "SECTION", "2", "ENTITIES", ...entiteti, "0", "ENDSEC"].join("\n"));
  dijelovi.push("0\nEOF\n");
  return dijelovi.join("\n").replace(/\n/g, eol);
}

const blok = (ime, bx, by, entiteti) =>
  [zapis("BLOCK", [[8, "0"], [2, ime], [70, 0], [10, bx], [20, by]]), ...entiteti, zapis("ENDBLK", [[8, "0"]])].join("\n");

const priblizno = (stvarno, ocekivano, tol = 0.1, poruka = "") =>
  assert.ok(Math.abs(stvarno - ocekivano) <= tol, `${poruka} ${stvarno} ≠ ${ocekivano} (±${tol})`);

// ---------- testovi ----------

test("pravokutnik 200×100 od 4 LINE + 2 rupe Ø10", () => {
  const r = analizirajDxf(dxf([...pravokutnik(0, 0, 200, 100), krug(50, 50, 5), krug(150, 50, 5)]));
  priblizno(r.rezMm, 600 + 2 * Math.PI * 10);
  assert.equal(r.probijanja, 3);
  assert.equal(r.otvoreneKonture, 0);
  assert.equal(r.duzinaMM, 200);
  assert.equal(r.sirinaMM, 100);
  priblizno(r.povrsinaMM2, 20000 - 2 * Math.PI * 25);
  assert.deepEqual(r.rupe, [10, 10]);
  assert.equal(r.jedinica, "mm");
  assert.equal(r.entiteta, 6);
  assert.deepEqual(r.upozorenja, []);
});

test("zatvorena LWPOLYLINE s bulge = 1 (polukrug) daje točnu duljinu i površinu", () => {
  // 100 ravno, polukrug R30 prema van, 100 natrag, 60 zatvaranje
  const r = analizirajDxf(dxf([lwpoly([[0, 0], [100, 0, 1], [100, 60], [0, 60]], true)]));
  priblizno(r.rezMm, 100 + 30 * Math.PI + 100 + 60);
  assert.equal(r.probijanja, 1);
  assert.equal(r.duzinaMM, 130);
  assert.equal(r.sirinaMM, 60);
  priblizno(r.povrsinaMM2, 100 * 60 + (Math.PI * 900) / 2);
});

test("LWPOLYLINE s dva polukruga je puni krug", () => {
  const r = analizirajDxf(dxf([lwpoly([[0, 0, 1], [100, 0, 1]], true)]));
  priblizno(r.rezMm, Math.PI * 100);
  priblizno(r.povrsinaMM2, Math.PI * 2500);
  assert.equal(r.duzinaMM, 100);
  assert.equal(r.sirinaMM, 100);
});

test("POLYLINE + VERTEX + SEQEND (zatvorena, s jednim lukom)", () => {
  const v = (x, y, b = 0) => zapis("VERTEX", [[8, "REZ"], [10, x], [20, y], ...(b ? [[42, b]] : [])]);
  const r = analizirajDxf(
    dxf([zapis("POLYLINE", [[8, "REZ"], [66, 1], [70, 1]]), v(0, 0), v(50, 0, 1), v(50, 50), v(0, 50), zapis("SEQEND", [[8, "REZ"]])]),
  );
  priblizno(r.rezMm, 50 + 25 * Math.PI + 50 + 50);
  assert.equal(r.probijanja, 1);
  priblizno(r.povrsinaMM2, 2500 + (Math.PI * 625) / 2);
  assert.equal(r.entiteta, 1);
});

test("ARC + LINE lanac: pravokutnik 200×100 sa zaobljenim kutovima R10", () => {
  const R = 10, W = 200, H = 100;
  const e = [
    linija(R, 0, W - R, 0),
    luk(W - R, R, R, 270, 360),
    linija(W, R, W, H - R),
    luk(W - R, H - R, R, 0, 90),
    linija(W - R, H, R, H),
    luk(R, H - R, R, 90, 180),
    linija(0, H - R, 0, R),
    luk(R, R, R, 180, 270),
  ];
  const r = analizirajDxf(dxf(e));
  priblizno(r.rezMm, 2 * (W - 2 * R) + 2 * (H - 2 * R) + 2 * Math.PI * R);
  assert.equal(r.probijanja, 1);
  assert.equal(r.otvoreneKonture, 0);
  assert.equal(r.duzinaMM, 200);
  assert.equal(r.sirinaMM, 100);
  priblizno(r.povrsinaMM2, W * H - (4 - Math.PI) * R * R);
});

test("otvoreni lanac: i on traži probijanje, uz upozorenje", () => {
  const r = analizirajDxf(dxf([linija(0, 0, 100, 0), linija(100, 0, 100, 50), linija(100, 50, 0, 50)]));
  assert.equal(r.otvoreneKonture, 1);
  assert.equal(r.probijanja, 1);
  assert.equal(r.rezMm, 250);
  assert.equal(r.povrsinaMM2, null);
  assert.ok(r.upozorenja.some((u) => /1 otvoreni lanac/.test(u)), r.upozorenja.join(" | "));
});

test("dva otvorena lanca + zatvoreni obris: hrvatska množina u upozorenju", () => {
  const r = analizirajDxf(dxf([...pravokutnik(0, 0, 100, 100), linija(10, 10, 20, 10), linija(30, 30, 40, 40)]));
  assert.equal(r.otvoreneKonture, 2);
  assert.equal(r.probijanja, 3);
  assert.ok(r.upozorenja.some((u) => /^2 otvorena lanca — provjerite crtež/.test(u)));
});

test("sloj BEND (linija savijanja) se preskače", () => {
  const r = analizirajDxf(dxf([...pravokutnik(0, 0, 200, 100), linija(0, 50, 200, 50, "BEND")]));
  assert.equal(r.rezMm, 600);
  assert.equal(r.probijanja, 1);
  assert.equal(r.entiteta, 4);
  assert.ok(r.upozorenja.some((u) => /Preskočeno 1 entitet na slojevima/.test(u)));
});

test("vlastiti uzorak slojeva za preskakanje", () => {
  const e = [...pravokutnik(0, 0, 200, 100), linija(0, 50, 200, 50, "BEND")];
  const r = analizirajDxf(dxf(e), { preskociSlojeve: /^NISTA$/ });
  assert.equal(r.rezMm, 800);
  assert.equal(r.otvoreneKonture, 1);
});

test("$INSUNITS = 1 (inch): sva mjerenja × 25,4", () => {
  const r = analizirajDxf(dxf([...pravokutnik(0, 0, 2, 1), krug(1, 0.5, 0.125)], { insunits: 1 }));
  assert.equal(r.jedinica, "inch");
  priblizno(r.rezMm, 6 * 25.4 + Math.PI * 0.25 * 25.4);
  assert.equal(r.duzinaMM, 50.8);
  assert.equal(r.sirinaMM, 25.4);
  priblizno(r.povrsinaMM2, 2 * 25.4 * 25.4 - Math.PI * (0.125 * 25.4) ** 2, 0.5);
  assert.deepEqual(r.rupe, [6.35]);
});

test("$INSUNITS = 5 (cm) i 6 (m)", () => {
  const cm = analizirajDxf(dxf(pravokutnik(0, 0, 20, 10), { insunits: 5 }));
  assert.equal(cm.jedinica, "cm");
  assert.equal(cm.rezMm, 600);
  const m = analizirajDxf(dxf(pravokutnik(0, 0, 0.2, 0.1), { insunits: 6 }));
  assert.equal(m.jedinica, "m");
  assert.equal(m.duzinaMM, 200);
});

test("INSERT bloka s pomakom, rotacijom 90° i mjerilom 2", () => {
  // blok: ploča 50×20 od (10,10) i rupa R2 u (20,20); bazna točka bloka (10,10)
  const b = blok("PLOCA", 10, 10, [...pravokutnik(10, 10, 50, 20, "0"), krug(20, 20, 2, "0")]);
  const ins = zapis("INSERT", [[8, "REZ"], [2, "PLOCA"], [10, 100], [20, 100], [41, 2], [42, 2], [50, 90]]);
  const r = analizirajDxf(dxf([ins], { blokovi: [b] }));
  priblizno(r.rezMm, 2 * (100 + 40) + 2 * Math.PI * 4);
  assert.equal(r.duzinaMM, 100);
  assert.equal(r.sirinaMM, 40);
  assert.equal(r.probijanja, 2);
  assert.deepEqual(r.rupe, [8]);
  priblizno(r.povrsinaMM2, 4000 - Math.PI * 16);
  assert.equal(r.entiteta, 5);
});

test("ugnježđeni INSERT i niz 2 × 1 (stupci)", () => {
  const unutarnji = blok("RUPA", 0, 0, [krug(0, 0, 3, "0")]);
  const vanjski = blok("DIO", 0, 0, [
    ...pravokutnik(0, 0, 100, 50, "0"),
    zapis("INSERT", [[8, "0"], [2, "RUPA"], [10, 25], [20, 25]]),
    zapis("INSERT", [[8, "0"], [2, "RUPA"], [10, 75], [20, 25]]),
  ]);
  const ins = zapis("INSERT", [[8, "REZ"], [2, "DIO"], [10, 0], [20, 0], [70, 2], [44, 150]]);
  const r = analizirajDxf(dxf([ins], { blokovi: [unutarnji, vanjski] }));
  assert.equal(r.probijanja, 6);
  priblizno(r.rezMm, 2 * (300 + 4 * Math.PI * 3));
  assert.equal(r.duzinaMM, 250);
  assert.ok(r.upozorenja.some((u) => /izvan glavnog obrisa/.test(u)));
});

test("INSERT s različitim mjerilom X/Y: krug postaje elipsa, upozorenje", () => {
  const b = blok("K", 0, 0, [krug(0, 0, 10, "0")]);
  const r = analizirajDxf(dxf([zapis("INSERT", [[8, "REZ"], [2, "K"], [10, 0], [20, 0], [41, 2], [42, 1]])], { blokovi: [b] }));
  assert.equal(r.duzinaMM, 40);
  assert.equal(r.sirinaMM, 20);
  // opseg elipse a=20, b=10 (Ramanujan)
  const a = 20, bb = 10, h = ((a - bb) / (a + bb)) ** 2;
  priblizno(r.rezMm, Math.PI * (a + bb) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h))), 0.2);
  assert.ok(r.upozorenja.some((u) => /različitim mjerilom/.test(u)));
});

test("nepostojeći blok se preskače uz upozorenje", () => {
  const r = analizirajDxf(dxf([...pravokutnik(0, 0, 10, 10), zapis("INSERT", [[8, "REZ"], [2, "NEMA"], [10, 0], [20, 0]])]));
  assert.equal(r.rezMm, 40);
  assert.ok(r.upozorenja.some((u) => /NEMA/.test(u)));
});

test("ELLIPSE s omjerom 1 (puni krug) ≈ 2πr", () => {
  const r = analizirajDxf(dxf([zapis("ELLIPSE", [[8, "REZ"], [10, 0], [20, 0], [11, 25], [21, 0], [40, 1], [41, 0], [42, 2 * Math.PI]])]));
  priblizno(r.rezMm, 2 * Math.PI * 25);
  assert.equal(r.probijanja, 1);
  assert.equal(r.duzinaMM, 50);
  priblizno(r.povrsinaMM2, Math.PI * 625);
});

test("ELLIPSE s omjerom 0,5 i zaokrenutom osi", () => {
  const a = 40, b = 20;
  const c = Math.cos(Math.PI / 6) * a, s = Math.sin(Math.PI / 6) * a;
  const r = analizirajDxf(dxf([zapis("ELLIPSE", [[8, "REZ"], [10, 5], [20, 5], [11, c], [21, s], [40, 0.5], [41, 0], [42, 6.283185307179586]])]));
  const h = ((a - b) / (a + b)) ** 2;
  priblizno(r.rezMm, Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h))), 0.1);
  assert.equal(r.probijanja, 1);
  priblizno(r.povrsinaMM2, Math.PI * a * b, 0.5);
});

test("binarni DXF i tekst bez sekcije ENTITIES bacaju grešku", () => {
  assert.throws(() => analizirajDxf("AutoCAD Binary DXF\r\n\u001a\u0000..."), /Binarni DXF/);
  assert.throws(() => analizirajDxf("0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n"), /ENTITIES/);
  assert.throws(() => analizirajDxf("ovo nije crtež"), /ENTITIES/);
  assert.throws(() => analizirajDxf(null), /tekst/);
});

test("crtež samo s tekstom/kotama (bez reznih entiteta) baca grešku", () => {
  const txt = zapis("TEXT", [[8, "REZ"], [10, 0], [20, 0], [40, 5], [1, "POZ 1"]]);
  assert.throws(() => analizirajDxf(dxf([txt])), /nema nijednog reznog entiteta/);
  assert.throws(() => analizirajDxf(dxf([linija(0, 0, 10, 0, "KOTA")])), /nema nijednog reznog entiteta/);
});

test("obrnuto spojeni segmenti lanca, izmiješan redoslijed i CRLF s razmacima", () => {
  const e = [linija(200, 100, 200, 0), linija(0, 0, 200, 0), linija(0, 0, 0, 100), linija(200, 100, 0, 100)];
  let t = dxf(e, { eol: "\r\n" });
  t = t.replace(/\r\n(\d+)\r\n/g, "\r\n  $1  \r\n"); // razmaci oko kodova grupa
  const r = analizirajDxf(t);
  assert.equal(r.probijanja, 1);
  assert.equal(r.otvoreneKonture, 0);
  assert.equal(r.rezMm, 600);
  assert.equal(r.povrsinaMM2, 20000);
});

test("lanac s malim razmakom (0,005 mm) se zatvara", () => {
  const e = [linija(0, 0, 100, 0), linija(100.005, 0, 100, 50), linija(100, 50, 0, 50.004), linija(0, 50, 0, 0)];
  const r = analizirajDxf(dxf(e));
  assert.equal(r.probijanja, 1);
  assert.equal(r.otvoreneKonture, 0);
});

test("CIRCLE s normalom (0,0,-1) je zrcaljen po X (OCS)", () => {
  const e = [...pravokutnik(-100, -20, 100, 40), krug(50, 0, 5, "REZ", [[210, 0], [220, 0], [230, -1]])];
  const r = analizirajDxf(dxf(e));
  assert.deepEqual(r.rupe, [10]);
  assert.equal(r.duzinaMM, 100);
});

test("entiteti u papirnom prostoru (67 = 1) se zanemaruju", () => {
  const r = analizirajDxf(dxf([...pravokutnik(0, 0, 10, 10), zapis("LINE", [[67, 1], [8, "REZ"], [10, 0], [20, 0], [11, 500], [21, 0]])]));
  assert.equal(r.rezMm, 40);
  assert.ok(r.upozorenja.some((u) => /papirnom prostoru/.test(u)));
});

test("SPLINE: stupanj 1 je poligon, kvadratni se evaluira po krivulji", () => {
  const lin = zapis("SPLINE", [[8, "REZ"], [70, 8], [71, 1], [72, 4], [73, 2], [40, 0], [40, 0], [40, 1], [40, 1], [10, 0], [20, 0], [10, 30], [20, 40]]);
  const r1 = analizirajDxf(dxf([lin]));
  priblizno(r1.rezMm, 50, 0.01);
  assert.ok(r1.upozorenja.some((u) => /SPLINE/.test(u)));

  // kvadratna Bézierova krivulja (0,0)–(50,100)–(100,0): x = 100t, y = 200t(1−t)
  const kv = zapis("SPLINE", [[8, "REZ"], [70, 8], [71, 2], [72, 6], [73, 3], ...[0, 0, 0, 1, 1, 1].map((k) => [40, k]), [10, 0], [20, 0], [10, 50], [20, 100], [10, 100], [20, 0]]);
  const r2 = analizirajDxf(dxf([kv]));
  // točna duljina numerički (Simpson)
  const f = (t) => Math.hypot(100, 200 - 400 * t);
  let s = 0;
  const n = 2000;
  for (let i = 0; i <= n; i++) s += f(i / n) * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
  const tocno = s / (3 * n);
  priblizno(r2.rezMm, tocno, 0.2);
  assert.equal(r2.sirinaMM, 50);
  assert.equal(r2.duzinaMM, 100);
});

test("SPLINE bez čvorova koristi fit točke", () => {
  const sp = zapis("SPLINE", [[8, "REZ"], [70, 0], [71, 3], [74, 3], [11, 0], [21, 0], [11, 30], [21, 40], [11, 60], [21, 0]]);
  const r = analizirajDxf(dxf([sp]));
  assert.equal(r.rezMm, 100);
});

test("TEXT, MTEXT, DIMENSION i HATCH se zanemaruju", () => {
  const r = analizirajDxf(
    dxf([
      ...pravokutnik(0, 0, 10, 10),
      zapis("TEXT", [[8, "REZ"], [10, 0], [20, 0], [1, "x"]]),
      zapis("MTEXT", [[8, "REZ"], [10, 0], [20, 0], [1, "y"]]),
      zapis("DIMENSION", [[8, "REZ"], [2, "*D1"], [10, 0], [20, 0]]),
      zapis("HATCH", [[8, "REZ"], [10, 0], [20, 0]]),
    ]),
  );
  assert.equal(r.rezMm, 40);
  assert.equal(r.entiteta, 4);
});

test("performanse: 20 000 izmiješanih LINE segmenata jednog obrisa", () => {
  const n = 20000, R = 500;
  const e = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI, b = ((i + 1) / n) * 2 * Math.PI;
    const p = [R * Math.cos(a), R * Math.sin(a)], q = [R * Math.cos(b), R * Math.sin(b)];
    e.push(i % 2 ? linija(q[0], q[1], p[0], p[1]) : linija(p[0], p[1], q[0], q[1]));
  }
  // deterministički "izmiješaj"
  const izmj = e.map((x, i) => [(i * 7919) % n, x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const t0 = Date.now();
  const r = analizirajDxf(dxf(izmj));
  const ms = Date.now() - t0;
  assert.equal(r.probijanja, 1);
  assert.equal(r.otvoreneKonture, 0);
  priblizno(r.rezMm, 2 * Math.PI * R, 0.5);
  assert.ok(ms < 1000, `presporo: ${ms} ms`);
});

// ---------- dodatne provjere (neovisni pregled) ----------

test("ARC preko 0° (350° → 10°): duljina 20° luka i obuhvat kroz kut 0°", () => {
  const r = analizirajDxf(dxf([luk(0, 0, 100, 350, 10)]));
  priblizno(r.rezMm, (20 / 360) * 2 * Math.PI * 100, 0.05);
  // y od −100·sin10° do +100·sin10°, x od 100·cos10° do 100 (luk prolazi kroz kut 0°)
  priblizno(r.duzinaMM, 2 * 100 * Math.sin(Math.PI / 18), 0.05);
  priblizno(r.sirinaMM, 100 - 100 * Math.cos(Math.PI / 18), 0.05);
  assert.equal(r.otvoreneKonture, 1);
});

test("ARC preko 0° zatvoren tetivom: polukrug 270° → 90° + LINE", () => {
  const r = analizirajDxf(dxf([luk(0, 0, 10, 270, 90), linija(0, 10, 0, -10)]));
  priblizno(r.rezMm, 10 * Math.PI + 20);
  assert.equal(r.probijanja, 1);
  priblizno(r.povrsinaMM2, (Math.PI * 100) / 2);
  assert.equal(r.duzinaMM, 20);
  assert.equal(r.sirinaMM, 10);
});

test("bulge: negativan (luk prema unutra) i |bulge| > 1 (luk veći od polukruga)", () => {
  // θ = 4·atan(|b|), r = tetiva / (2·sin(θ/2)), duljina = θ·r
  const neg = analizirajDxf(dxf([lwpoly([[0, 0], [100, 0, -1], [100, 60], [0, 60]], true)]));
  priblizno(neg.rezMm, 100 + 30 * Math.PI + 100 + 60);
  priblizno(neg.povrsinaMM2, 6000 - (Math.PI * 900) / 2);
  assert.equal(neg.duzinaMM, 100);

  const b = 2, tetiva = 10;
  const theta = 4 * Math.atan(b);
  const rr = tetiva / (2 * Math.sin(theta / 2));
  const r = analizirajDxf(dxf([lwpoly([[0, 0, b], [10, 0]], true)]));
  priblizno(r.rezMm, theta * rr + tetiva, 0.05);
  // luk > 180° obuhvaća cijeli promjer (2r); visina = r + udaljenost središta od tetive (r=6,25 → 10)
  priblizno(r.duzinaMM, 2 * rr, 0.05);
  priblizno(r.sirinaMM, rr + rr * Math.cos(Math.PI - theta / 2), 0.05);
  assert.equal(r.probijanja, 1);
});

test("lanac s lukovima i obrnuto nacrtanim linijama, izmiješan redoslijed", () => {
  const R = 10, W = 200, H = 100;
  const e = [
    linija(W - R, 0, R, 0), // obrnuto
    luk(W - R, R, R, 270, 360),
    linija(W, H - R, W, R), // obrnuto
    luk(W - R, H - R, R, 0, 90),
    linija(R, H, W - R, H), // obrnuto
    luk(R, H - R, R, 90, 180),
    linija(0, R, 0, H - R), // obrnuto
    luk(R, R, R, 180, 270),
  ];
  const r = analizirajDxf(dxf([e[5], e[2], e[7], e[0], e[3], e[6], e[1], e[4]]));
  assert.equal(r.probijanja, 1);
  assert.equal(r.otvoreneKonture, 0);
  priblizno(r.rezMm, 2 * (W - 2 * R) + 2 * (H - 2 * R) + 2 * Math.PI * R);
  priblizno(r.povrsinaMM2, W * H - (4 - Math.PI) * R * R);
});

test("INSERT: zrcaljenje (mjerilo X = −1) i rotacija 30° s baznom točkom ne mijenjaju oblik", () => {
  const R = 10;
  const dio = [
    linija(R, 0, 100 - R, 0, "0"), luk(100 - R, R, R, 270, 360, "0"),
    linija(100, R, 100, 50 - R, "0"), luk(100 - R, 50 - R, R, 0, 90, "0"),
    linija(100 - R, 50, R, 50, "0"), luk(R, 50 - R, R, 90, 180, "0"),
    linija(0, 50 - R, 0, R, "0"), luk(R, R, R, 180, 270, "0"),
    krug(50, 25, 5, "0"),
  ];
  const opseg = 2 * (100 - 2 * R) + 2 * (50 - 2 * R) + 2 * Math.PI * R + 2 * Math.PI * 5;
  const povrsina = 5000 - (4 - Math.PI) * R * R - Math.PI * 25;
  const b = blok("ZAOB", 50, 25, dio);

  const zrc = analizirajDxf(dxf([zapis("INSERT", [[8, "REZ"], [2, "ZAOB"], [10, 0], [20, 0], [41, -1], [42, 1]])], { blokovi: [b] }));
  priblizno(zrc.rezMm, opseg);
  priblizno(zrc.povrsinaMM2, povrsina);
  assert.equal(zrc.probijanja, 2);
  assert.deepEqual(zrc.rupe, [10]);
  assert.equal(zrc.duzinaMM, 100);

  const rot = analizirajDxf(dxf([zapis("INSERT", [[8, "REZ"], [2, "ZAOB"], [10, 300], [20, 200], [41, 1.5], [42, 1.5], [50, 30]])], { blokovi: [b] }));
  priblizno(rot.rezMm, opseg * 1.5, 0.2);
  priblizno(rot.povrsinaMM2, povrsina * 2.25, 0.5);
  assert.deepEqual(rot.rupe, [15]);
  assert.equal(rot.otvoreneKonture, 0);
});

test("površina: rupa izvan obrisa i krug u udubljenju obrisa se ne oduzimaju", () => {
  const kvadrat = lwpoly([[0, 0], [100, 0], [100, 100], [0, 100]], true);
  const r = analizirajDxf(dxf([kvadrat, krug(200, 50, 5), krug(50, 50, 5)]));
  assert.equal(r.probijanja, 3);
  priblizno(r.povrsinaMM2, 10000 - Math.PI * 25);
  assert.deepEqual(r.rupe, [10]);
  assert.ok(r.upozorenja.some((u) => /1 zatvorena kontura izvan glavnog obrisa/.test(u)));

  // U-oblik: krug u udubljenju je unutar obuhvata, ali izvan obrisa
  const u = lwpoly([[0, 0], [100, 0], [100, 100], [60, 100], [60, 40], [40, 40], [40, 100], [0, 100]], true);
  const r2 = analizirajDxf(dxf([u, krug(50, 70, 5)]));
  priblizno(r2.povrsinaMM2, 10000 - 20 * 60);
  assert.deepEqual(r2.rupe, []);
});

test("dvostruke linije i krugovi se režu samo jednom", () => {
  const kvadrat = lwpoly([[0, 0], [100, 0], [100, 100], [0, 100]], true);
  const r = analizirajDxf(dxf([kvadrat, linija(100, 0, 0, 0), linija(0, 0, 100, 0), krug(50, 50, 5), krug(50, 50, 5)]));
  priblizno(r.rezMm, 400 + 10 * Math.PI);
  assert.equal(r.probijanja, 2);
  assert.equal(r.otvoreneKonture, 0);
  assert.deepEqual(r.rupe, [10]);
  assert.ok(r.upozorenja.some((u) => /Uklonjeno 3 dvostruka entiteta/.test(u)), r.upozorenja.join(" | "));

  // pravokutnik od linija s jednom linijom nacrtanom dvaput (obrnuto)
  const r2 = analizirajDxf(dxf([...pravokutnik(0, 0, 100, 100), linija(100, 0, 0, 0)]));
  assert.equal(r2.rezMm, 400);
  assert.equal(r2.probijanja, 1);
  assert.equal(r2.otvoreneKonture, 0);
});

test("nečitljive koordinate ne kvare rezultat (nema NaN/null)", () => {
  const r = analizirajDxf(dxf([lwpoly([[0, 0], ["abc", 0], [10, 10]], false)]));
  priblizno(r.rezMm, Math.hypot(10, 10), 0.05);
  assert.ok(Number.isFinite(r.rezMm));
  assert.ok(r.upozorenja.some((u) => /neispravn/.test(u)));
});

test("prazne i neispravne datoteke bacaju grešku na hrvatskom", () => {
  assert.throws(() => analizirajDxf(""), /ENTITIES/);
  assert.throws(() => analizirajDxf("   \n  \n"), /ENTITIES/);
  assert.throws(() => analizirajDxf(dxf([])), /nema nijednog reznog entiteta/);
  assert.throws(() => analizirajDxf(new ArrayBuffer(8)), /tekst/);
  assert.throws(() => analizirajDxf("  AutoCAD Binary DXF\r\n"), /Binarni DXF/);
});

test("samo CR kraj retka, BOM, komentar 999 i mala slova", () => {
  const osnova = dxf(pravokutnik(0, 0, 30, 20));
  for (const t of [osnova.replace(/\n/g, "\r"), "\uFEFF" + osnova, "999\nkomentar\n" + osnova, osnova.toLowerCase()]) {
    const r = analizirajDxf(t);
    assert.equal(r.rezMm, 100);
    assert.equal(r.probijanja, 1);
  }
});

test("performanse: 10 000 LINE (2 500 zasebnih kvadrata) ispod 1 s", () => {
  const e = [];
  for (let i = 0; i < 50; i++) for (let j = 0; j < 50; j++) e.push(...pravokutnik(i * 20, j * 20, 10, 10));
  assert.equal(e.length, 10000);
  const t0 = Date.now();
  const r = analizirajDxf(dxf(e));
  const ms = Date.now() - t0;
  assert.equal(r.probijanja, 2500);
  assert.equal(r.otvoreneKonture, 0);
  assert.equal(r.rezMm, 100000);
  assert.ok(ms < 1000, `presporo: ${ms} ms`);
});

test("performanse: dugi otvoreni lanac (20 000 LINE, početak u sredini) i obris s 2 500 rupa ispod 1 s", () => {
  const n = 20000;
  const cik = [];
  for (let i = 0; i < n; i++) cik.push(linija(i, i % 2, i + 1, (i + 1) % 2));
  const redom = [cik[n / 2], ...cik.slice(0, n / 2).reverse(), ...cik.slice(n / 2 + 1)];
  let t0 = Date.now();
  const r = analizirajDxf(dxf(redom));
  let ms = Date.now() - t0;
  assert.equal(r.otvoreneKonture, 1);
  priblizno(r.rezMm, n * Math.SQRT2, 0.5);
  assert.ok(ms < 1000, `lanac presporo: ${ms} ms`);

  // krug od 10 000 LINE + 2 500 rupa: test "unutar obrisa" mora biti brz
  const e = [];
  const N = 10000, R = 5000;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 2 * Math.PI, b = ((i + 1) / N) * 2 * Math.PI;
    e.push(linija(R * Math.cos(a), R * Math.sin(a), R * Math.cos(b), R * Math.sin(b)));
  }
  for (let i = 0; i < 50; i++) for (let j = 0; j < 50; j++) e.push(krug(-2500 + i * 100, -2500 + j * 100, 10));
  t0 = Date.now();
  const r2 = analizirajDxf(dxf(e));
  ms = Date.now() - t0;
  assert.equal(r2.probijanja, 2501);
  assert.equal(r2.rupe.length, 2500);
  assert.ok(ms < 1000, `rupe presporo: ${ms} ms`);
});

test("modul nema ovisnosti o Node API-ju (radi u pregledniku)", async () => {
  const { readFile } = await import("node:fs/promises");
  const izvor = await readFile(new URL("./dxfRez.js", import.meta.url), "utf8");
  assert.doesNotMatch(izvor, /\brequire\s*\(|\bimport\s[^;]*from\s|\bimport\s*\(|\bprocess\.|\bBuffer\b|\b__dirname\b|\bmodule\.exports\b/);
});

test("neispravan ogroman kut luka i elipse ne zamrzava čitanje", () => {
  const luk = "0\nARC\n8\nREZ\n10\n0\n20\n0\n40\n10\n50\n0\n51\n1e20";
  const elipsa = "0\nELLIPSE\n8\nREZ\n10\n0\n20\n0\n11\n10\n21\n0\n40\n0.5\n41\n0\n42\n1e30";
  const t0 = performance.now();
  const r = analizirajDxf(dxf([...pravokutnik(0, 0, 100, 100), luk, elipsa]));
  assert.ok(performance.now() - t0 < 1000);
  assert.equal(r.probijanja, 1);
  assert.ok(r.upozorenja.some((u) => /neispravnim kutom/.test(u)), r.upozorenja.join(" | "));
});

test("luk preko 360° i negativni kut normaliziraju se", () => {
  const r = analizirajDxf(dxf(["0\nARC\n8\nREZ\n10\n0\n20\n0\n40\n10\n50\n-90\n51\n720"]));
  priblizno(r.rezMm, (Math.PI / 2) * 10, 0.1); // kutovi se uzimaju mod 360: od 270° do 0° = 90°
});

test("sloj s OSI unutar riječi (Position, COMPOSITE) nije preskočen, sloj OSI jest", () => {
  const kvadrat = (sloj) => pravokutnik(0, 0, 10, 10, sloj);
  assert.equal(analizirajDxf(dxf(kvadrat("Position 1"))).probijanja, 1);
  assert.equal(analizirajDxf(dxf(kvadrat("COMPOSITE"))).probijanja, 1);
  assert.throws(() => analizirajDxf(dxf(kvadrat("OSI"))));
});
