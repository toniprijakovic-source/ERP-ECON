// Analiza DXF crteža pozicije za lasersko rezanje: duljina reza, broj probijanja, dimenzije,
// neto površina i promjeri rupa. Čisti ES modul bez ovisnosti (preglednik i Node).
// Podržano: LINE, ARC, CIRCLE, LWPOLYLINE i POLYLINE (s bulge lukovima), ELLIPSE, SPLINE (NURBS),
// INSERT (blokovi, ugnježđeni do dubine 5, nizovi stupaca/redaka), $INSUNITS, OCS s normalom (0,0,-1).

const TAU = 2 * Math.PI;
const MAKS_DUBINA = 5;
// Granice za nepovjerljive datoteke: najviše 1000 kopija po jednom INSERT nizu i 200.000 elemenata ukupno (inače se kartica preglednika zamrzne).
const MAKS_NIZ = 1000;
const MAKS_DIJELOVA = 200000;
const LUK_PO_KRUGU = 64; // segmenti po punom krugu za poligon obrisa (samo za test "unutar obrisa")
const ELIPSA_PO_KRUGU = 720; // segmenti po punom krugu za numeričku duljinu elipse / neuniformnog luka
const SPLINE_PO_RASPONU = 24; // točke po rasponu čvorova kod evaluacije NURBS krivulje

// "OSI" samo kao cijela riječ (sloj "Position 1" ili "COMPOSITE" nije os); GRAV pokriva i ENGRAV.
export const ZADANI_PRESKOK_SLOJEVA = /BEND|SAVIJ|TEXT|TEKST|DIM|KOTA|MARK|GRAV|HATCH|CENTER|\bOSI\b/i;

const REZNI_TIPOVI = new Set(["LINE", "ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE", "ELLIPSE", "SPLINE", "INSERT"]);

const JEDINICE = {
  0: ["mm", 1],
  1: ["inch", 25.4],
  4: ["mm", 1],
  5: ["cm", 10],
  6: ["m", 1000],
};

// ---------- pomoćne ----------

const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;

function mnozina(n, jedan, dvaDoCetiri, pet) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return jedan;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return dvaDoCetiri;
  return pet;
}

// ---------- čitanje DXF teksta ----------

function procitajParove(tekst) {
  const redovi = tekst.split(/\r\n|\n|\r/);
  const parovi = [];
  for (let i = 0; i + 1 < redovi.length; i += 2) {
    parovi.push([parseInt(redovi[i].trim(), 10), redovi[i + 1].trim()]);
  }
  return parovi;
}

// Vraća mapu ime sekcije → [od, do) indeksi parova unutar sekcije.
function nadjiSekcije(parovi) {
  const sekcije = {};
  for (let i = 0; i + 1 < parovi.length; i++) {
    if (parovi[i][0] === 0 && parovi[i][1].toUpperCase() === "SECTION" && parovi[i + 1][0] === 2) {
      const ime = parovi[i + 1][1].toUpperCase();
      let j = i + 2;
      while (j < parovi.length && !(parovi[j][0] === 0 && parovi[j][1].toUpperCase() === "ENDSEC")) j++;
      if (!(ime in sekcije)) sekcije[ime] = [i + 2, j];
      i = j;
    }
  }
  return sekcije;
}

function zapisi(parovi, od, doo) {
  const out = [];
  let cur = null;
  for (let i = od; i < doo; i++) {
    const [k, v] = parovi[i];
    if (k === 0) {
      cur = { tip: v.toUpperCase(), g: [] };
      out.push(cur);
    } else if (cur && Number.isFinite(k)) {
      cur.g.push([k, v]);
    }
  }
  // POLYLINE + VERTEX ... SEQEND → jedan zapis s vrhovima
  const spojeno = [];
  for (let i = 0; i < out.length; i++) {
    const z = out[i];
    if (z.tip === "POLYLINE") {
      z.vrhovi = [];
      let j = i + 1;
      while (j < out.length && out[j].tip === "VERTEX") z.vrhovi.push(out[j++]);
      if (j < out.length && out[j].tip === "SEQEND") j++;
      spojeno.push(z);
      i = j - 1;
    } else if (z.tip !== "VERTEX" && z.tip !== "SEQEND") {
      spojeno.push(z);
    }
  }
  return spojeno;
}

function broj(z, kod, zadano = 0) {
  for (const [k, v] of z.g) {
    if (k === kod) {
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : zadano;
    }
  }
  return zadano;
}

function tekstGrupe(z, kod, zadano = "") {
  for (const [k, v] of z.g) if (k === kod) return v;
  return zadano;
}

function jedinicaIzZaglavlja(parovi, sekcije) {
  const s = sekcije.HEADER;
  if (!s) return { kod: 0 };
  for (let i = s[0]; i < s[1]; i++) {
    if (parovi[i][0] === 9 && parovi[i][1].toUpperCase() === "$INSUNITS") {
      for (let j = i + 1; j < s[1] && parovi[j][0] !== 9; j++) {
        if (parovi[j][0] === 70) return { kod: parseInt(parovi[j][1], 10) || 0 };
      }
    }
  }
  return { kod: 0 };
}

function procitajBlokove(parovi, sekcije) {
  const blokovi = new Map();
  const s = sekcije.BLOCKS;
  if (!s) return blokovi;
  let cur = null;
  for (const z of zapisi(parovi, s[0], s[1])) {
    if (z.tip === "BLOCK") {
      cur = {
        ime: (tekstGrupe(z, 2) || tekstGrupe(z, 3)).toUpperCase(),
        bx: broj(z, 10),
        by: broj(z, 20),
        entiteti: [],
      };
    } else if (z.tip === "ENDBLK") {
      if (cur) blokovi.set(cur.ime, cur);
      cur = null;
    } else if (cur) {
      cur.entiteti.push(z);
    }
  }
  return blokovi;
}

// ---------- afine transformacije: x' = a x + b y + e, y' = c x + d y + f ----------

const mjerilo = (s) => ({ a: s, b: 0, c: 0, d: s, e: 0, f: 0 });
const ZRCALO_X = { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 }; // OCS s normalom (0,0,-1)

function slozi(P, Q) {
  return {
    a: P.a * Q.a + P.b * Q.c,
    b: P.a * Q.b + P.b * Q.d,
    c: P.c * Q.a + P.d * Q.c,
    d: P.c * Q.b + P.d * Q.d,
    e: P.a * Q.e + P.b * Q.f + P.e,
    f: P.c * Q.e + P.d * Q.f + P.f,
  };
}

const primijeni = (T, x, y) => [T.a * x + T.b * y + T.e, T.c * x + T.d * y + T.f];

function uniformnost(T) {
  const sx = Math.hypot(T.a, T.c);
  const sy = Math.hypot(T.b, T.d);
  const m = Math.max(sx, sy, 1e-300);
  const uniformno = Math.abs(sx - sy) <= 1e-9 * m && Math.abs(T.a * T.b + T.c * T.d) <= 1e-9 * m * m;
  return { uniformno, s: sx, zrcalo: T.a * T.d - T.b * T.c < 0 };
}

// ---------- segmenti: L (dužina) i A (kružni luk, a0 početni kut, s predznačeni kut) ----------

const L = (x1, y1, x2, y2) => ({ t: "L", x1, y1, x2, y2 });
const A = (cx, cy, r, a0, s) => ({ t: "A", cx, cy, r, a0, s });

function pocetak(sg) {
  return sg.t === "L" ? [sg.x1, sg.y1] : [sg.cx + sg.r * Math.cos(sg.a0), sg.cy + sg.r * Math.sin(sg.a0)];
}

function kraj(sg) {
  if (sg.t === "L") return [sg.x2, sg.y2];
  const a = sg.a0 + sg.s;
  return [sg.cx + sg.r * Math.cos(a), sg.cy + sg.r * Math.sin(a)];
}

const ispravanSegment = (sg) =>
  sg.t === "L"
    ? Number.isFinite(sg.x1) && Number.isFinite(sg.y1) && Number.isFinite(sg.x2) && Number.isFinite(sg.y2)
    : Number.isFinite(sg.cx) && Number.isFinite(sg.cy) && Number.isFinite(sg.r) && Number.isFinite(sg.a0) && Number.isFinite(sg.s);

const duljina = (sg) => (sg.t === "L" ? Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1) : sg.r * Math.abs(sg.s));

function obrni(sg) {
  return sg.t === "L" ? L(sg.x2, sg.y2, sg.x1, sg.y1) : A(sg.cx, sg.cy, sg.r, sg.a0 + sg.s, -sg.s);
}

// Doprinos površini po Greenovu teoremu: ½ ∮ (x dy − y dx). Za luk točno, bez aproksimacije.
function doprinosPovrsini(sg) {
  if (sg.t === "L") return (sg.x1 * sg.y2 - sg.x2 * sg.y1) / 2;
  const { cx, cy, r, a0, s } = sg;
  const a1 = a0 + s;
  return (r * cx * (Math.sin(a1) - Math.sin(a0)) - r * cy * (Math.cos(a1) - Math.cos(a0)) + r * r * s) / 2;
}

function tockeLuka(cx, cy, r, a0, s, poKrugu) {
  const n = Math.max(2, Math.ceil((poKrugu * Math.abs(s)) / TAU));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (s * i) / n;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

function lanacDuzina(tocke) {
  const out = [];
  for (let i = 1; i < tocke.length; i++) {
    const [x1, y1] = tocke[i - 1];
    const [x2, y2] = tocke[i];
    if (x1 !== x2 || y1 !== y2) out.push(L(x1, y1, x2, y2));
  }
  return out;
}

function prosiriOkvir(ok, x, y) {
  if (x < ok.minX) ok.minX = x;
  if (x > ok.maxX) ok.maxX = x;
  if (y < ok.minY) ok.minY = y;
  if (y > ok.maxY) ok.maxY = y;
}

function okvirSegmenta(ok, sg) {
  const [x1, y1] = pocetak(sg);
  const [x2, y2] = kraj(sg);
  prosiriOkvir(ok, x1, y1);
  prosiriOkvir(ok, x2, y2);
  if (sg.t !== "A") return;
  let a0 = sg.s >= 0 ? sg.a0 : sg.a0 + sg.s;
  const s = Math.abs(sg.s);
  a0 = ((a0 % TAU) + TAU) % TAU;
  for (let k = 0; k < 4; k++) {
    let kut = (k * Math.PI) / 2;
    if (kut < a0) kut += TAU;
    if (kut <= a0 + s + 1e-12) {
      prosiriOkvir(ok, sg.cx + sg.r * Math.cos(kut), sg.cy + sg.r * Math.sin(kut));
    }
  }
}

function transformirajSegment(sg, T, un, st) {
  if (sg.t === "L") {
    const [x1, y1] = primijeni(T, sg.x1, sg.y1);
    const [x2, y2] = primijeni(T, sg.x2, sg.y2);
    return [L(x1, y1, x2, y2)];
  }
  if (un.uniformno) {
    const [cx, cy] = primijeni(T, sg.cx, sg.cy);
    const [px, py] = primijeni(T, ...pocetak(sg));
    return [A(cx, cy, sg.r * un.s, Math.atan2(py - cy, px - cx), un.zrcalo ? -sg.s : sg.s)];
  }
  // Neuniformno mjerilo: luk postaje eliptični luk → razlomi u kratke dužine (numerička duljina).
  st.neuniformno = true;
  const tocke = tockeLuka(sg.cx, sg.cy, sg.r, sg.a0, sg.s, ELIPSA_PO_KRUGU).map(([x, y]) => primijeni(T, x, y));
  return lanacDuzina(tocke);
}

// ---------- entiteti → dijelovi (lokalni segmenti) ----------

function segmentBulge(x1, y1, x2, y2, b) {
  const c = Math.hypot(x2 - x1, y2 - y1);
  if (c === 0) return null;
  if (!b || Math.abs(b) < 1e-12) return L(x1, y1, x2, y2);
  const ux = (x2 - x1) / c;
  const uy = (y2 - y1) / c;
  const pomak = ((c / 2) * (1 - b * b)) / (2 * b);
  const cx = (x1 + x2) / 2 - uy * pomak;
  const cy = (y1 + y2) / 2 + ux * pomak;
  return A(cx, cy, Math.hypot(x1 - cx, y1 - cy), Math.atan2(y1 - cy, x1 - cx), 4 * Math.atan(b));
}

function segmentiPolilinije(sviVrhovi, zatvorena, st) {
  const vrhovi = sviVrhovi.filter((v) => Number.isFinite(v.x) && Number.isFinite(v.y));
  if (vrhovi.length < sviVrhovi.length) st.neispravni += sviVrhovi.length - vrhovi.length;
  for (const v of vrhovi) if (!Number.isFinite(v.b)) v.b = 0;
  const segs = [];
  const n = vrhovi.length;
  const brojSeg = zatvorena ? n : n - 1;
  for (let i = 0; i < brojSeg; i++) {
    const p = vrhovi[i];
    const q = vrhovi[(i + 1) % n];
    const sg = segmentBulge(p.x, p.y, q.x, q.y, p.b);
    if (sg) segs.push(sg);
  }
  return segs;
}

function deBoor(u, p, cvorovi, kontrolne, tezine) {
  const n = kontrolne.length;
  let k = p;
  while (k < n - 1 && u >= cvorovi[k + 1]) k++;
  const d = [];
  for (let j = 0; j <= p; j++) {
    const [x, y] = kontrolne[j + k - p];
    const w = tezine[j + k - p];
    d.push([x * w, y * w, w]);
  }
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const lijevo = cvorovi[j + k - p];
      const nazivnik = cvorovi[j + 1 + k - r] - lijevo;
      const alfa = nazivnik === 0 ? 0 : (u - lijevo) / nazivnik;
      for (let m = 0; m < 3; m++) d[j][m] = (1 - alfa) * d[j - 1][m] + alfa * d[j][m];
    }
  }
  const [x, y, w] = d[p];
  return w ? [x / w, y / w] : [x, y];
}

function tockeSplinea(z) {
  const kontrolne = [];
  const fit = [];
  const cvorovi = [];
  const tezine = [];
  let zadnja = null;
  for (const [k, v] of z.g) {
    const n = parseFloat(v);
    if (k === 10) { zadnja = [n, 0]; kontrolne.push(zadnja); }
    else if (k === 20 && zadnja) zadnja[1] = n;
    else if (k === 11) { zadnja = [n, 0]; fit.push(zadnja); }
    else if (k === 21 && fit.length) fit[fit.length - 1][1] = n;
    else if (k === 40) cvorovi.push(n);
    else if (k === 41) tezine.push(n);
  }
  const p = Math.round(broj(z, 71, 3));
  const nk = kontrolne.length;
  if (p >= 1 && nk > p && cvorovi.length === nk + p + 1 && cvorovi.every(Number.isFinite)) {
    const w = tezine.length === nk ? tezine : kontrolne.map(() => 1);
    const tocke = [];
    for (let i = p; i < nk; i++) {
      const u0 = cvorovi[i];
      const u1 = cvorovi[i + 1];
      if (!(u1 > u0)) continue;
      for (let j = tocke.length ? 1 : 0; j <= SPLINE_PO_RASPONU; j++) {
        const u = j === SPLINE_PO_RASPONU ? u1 - (u1 - u0) * 1e-12 : u0 + ((u1 - u0) * j) / SPLINE_PO_RASPONU;
        tocke.push(deBoor(u, p, cvorovi, kontrolne, w));
      }
    }
    if (tocke.length >= 2) return tocke;
  }
  if (fit.length >= 2) return fit;
  return kontrolne;
}

// Pretvara jedan zapis u dijelove u lokalnim koordinatama: { segs, zatvoren, krug (polumjer) }.
function dijeloviEntiteta(z, st) {
  const ocs = broj(z, 230, 1) < 0;
  let dijelovi = [];
  switch (z.tip) {
    case "LINE": {
      const x1 = broj(z, 10), y1 = broj(z, 20), x2 = broj(z, 11), y2 = broj(z, 21);
      if (x1 !== x2 || y1 !== y2) dijelovi.push({ segs: [L(x1, y1, x2, y2)], zatvoren: false });
      return { dijelovi, ocs: false };
    }
    case "CIRCLE": {
      const r = Math.abs(broj(z, 40));
      if (r > 0) dijelovi.push({ segs: [A(broj(z, 10), broj(z, 20), r, 0, TAU)], zatvoren: true, krug: r });
      break;
    }
    case "ARC": {
      const r = Math.abs(broj(z, 40));
      const p = broj(z, 50);
      let sw = broj(z, 51) - p;
      if (!Number.isFinite(sw) || Math.abs(sw) > 1e7) { st.upozorenja.add("Preskočen luk s neispravnim kutom"); break; }
      sw = ((sw % 360) + 360) % 360;
      if (sw === 0) sw = 360;
      if (r > 0) dijelovi.push({ segs: [A(broj(z, 10), broj(z, 20), r, (p * Math.PI) / 180, (sw * Math.PI) / 180)], zatvoren: false });
      break;
    }
    case "LWPOLYLINE": {
      const vrhovi = [];
      let v = null;
      for (const [k, val] of z.g) {
        if (k === 10) { v = { x: parseFloat(val), y: 0, b: 0 }; vrhovi.push(v); }
        else if (k === 20 && v) v.y = parseFloat(val);
        else if (k === 42 && v) v.b = parseFloat(val) || 0;
      }
      const zatvorena = (broj(z, 70) & 1) === 1;
      const segs = segmentiPolilinije(vrhovi, zatvorena, st);
      if (segs.length) dijelovi.push({ segs, zatvoren: zatvorena });
      break;
    }
    case "POLYLINE": {
      const zast = broj(z, 70);
      if (zast & (16 | 64)) {
        st.upozorenja.add("Preskočena 3D mreža (POLYLINE mesh) — nije kontura reza");
        return { dijelovi, ocs: false };
      }
      const vrhovi = (z.vrhovi || [])
        .filter((vz) => !(broj(vz, 70) & 16))
        .map((vz) => ({ x: broj(vz, 10), y: broj(vz, 20), b: broj(vz, 42) }));
      const zatvorena = (zast & 1) === 1;
      const segs = segmentiPolilinije(vrhovi, zatvorena, st);
      if (segs.length) dijelovi.push({ segs, zatvoren: zatvorena });
      return { dijelovi, ocs: ocs && !(zast & 8) };
    }
    case "ELLIPSE": {
      const cx = broj(z, 10), cy = broj(z, 20), mx = broj(z, 11), my = broj(z, 21);
      const k = broj(z, 40, 1);
      const t0 = broj(z, 41, 0);
      let sw = broj(z, 42, TAU) - t0;
      if (!Number.isFinite(sw) || Math.abs(sw) > 1e7) { st.upozorenja.add("Preskočena elipsa s neispravnim kutom"); break; }
      sw = ((sw % TAU) + TAU) % TAU;
      if (sw < 1e-9) sw = TAU;
      const pun = Math.abs(sw - TAU) < 1e-6;
      if (pun) sw = TAU;
      const rm = Math.hypot(mx, my);
      if (rm === 0) break;
      const smjer = ocs ? -1 : 1; // normala (0,0,-1): sporedna os i smjer parametra se zrcale
      if (Math.abs(k - 1) < 1e-9) {
        const a0 = Math.atan2(my, mx) + smjer * t0;
        dijelovi.push({ segs: [A(cx, cy, rm, a0, smjer * sw)], zatvoren: pun, krug: pun ? rm : undefined });
      } else {
        const vx = -my * k * smjer, vy = mx * k * smjer;
        const n = Math.max(16, Math.ceil((ELIPSA_PO_KRUGU * sw) / TAU));
        const tocke = [];
        for (let i = 0; i <= n; i++) {
          const t = t0 + (sw * i) / n;
          tocke.push([cx + mx * Math.cos(t) + vx * Math.sin(t), cy + my * Math.cos(t) + vy * Math.sin(t)]);
        }
        if (pun) tocke[n] = tocke[0];
        const segs = lanacDuzina(tocke);
        if (segs.length) dijelovi.push({ segs, zatvoren: pun });
      }
      return { dijelovi, ocs: false };
    }
    case "SPLINE": {
      st.upozorenja.add("Crtež sadrži SPLINE — duljina je približna");
      const sveTocke = tockeSplinea(z);
      const tocke = sveTocke.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
      if (tocke.length < sveTocke.length) st.neispravni += sveTocke.length - tocke.length;
      const zatvoren = (broj(z, 70) & 1) === 1;
      if (zatvoren && tocke.length > 2) {
        const [x0, y0] = tocke[0];
        const [xn, yn] = tocke[tocke.length - 1];
        if (x0 !== xn || y0 !== yn) tocke.push([x0, y0]);
      }
      const segs = lanacDuzina(tocke);
      if (segs.length) dijelovi.push({ segs, zatvoren: zatvoren && tocke.length > 2 });
      return { dijelovi, ocs: false };
    }
    default:
      break;
  }
  return { dijelovi, ocs };
}

// Rekurzivno prolazi entitete (i blokove) i puni st.dijelovi u mm, svjetskim koordinatama.
function obradiEntitete(entiteti, T, dubina, slojRoditelja, st) {
  for (const z of entiteti) {
    if (st.dijelovi.length > MAKS_DIJELOVA) throw new Error("Crtež je prevelik (više od 200.000 elemenata) — spremite samo jedan dio ili ga pojednostavnite.");
    if (!REZNI_TIPOVI.has(z.tip)) continue;
    if (dubina === 0 && broj(z, 67) === 1) { st.papirni++; continue; }
    let sloj = tekstGrupe(z, 8, "0");
    if (slojRoditelja != null && sloj === "0") sloj = slojRoditelja;
    if (st.preskok.test(sloj)) { st.preskoceno++; continue; }

    if (z.tip === "INSERT") {
      const ime = tekstGrupe(z, 2).toUpperCase();
      const blok = st.blokovi.get(ime);
      if (!blok) { st.upozorenja.add(`Nedostaje definicija bloka "${tekstGrupe(z, 2).slice(0, 60)}" — umetanje preskočeno`); continue; }
      if (dubina >= MAKS_DUBINA) { st.upozorenja.add("Blokovi ugnježđeni dublje od 5 razina — dio preskočen"); continue; }
      const sx = broj(z, 41, 1) || 1, sy = broj(z, 42, 1) || 1;
      const kut = (broj(z, 50) * Math.PI) / 180;
      const cos = Math.cos(kut), sin = Math.sin(kut);
      let stupci = Math.max(1, Math.round(broj(z, 70, 1)) || 1);
      let redci = Math.max(1, Math.round(broj(z, 71, 1)) || 1);
      if (stupci * redci > MAKS_NIZ) { st.upozorenja.add(`Niz umetanja veći od ${MAKS_NIZ} kopija — uzeta je samo prva kopija`); stupci = 1; redci = 1; }
      const razmakS = broj(z, 44), razmakR = broj(z, 45);
      const ix = broj(z, 10), iy = broj(z, 20);
      const M = { a: cos * sx, b: -sin * sy, c: sin * sx, d: cos * sy };
      for (let ci = 0; ci < stupci; ci++) {
        for (let ri = 0; ri < redci; ri++) {
          const ox = ci * razmakS, oy = ri * razmakR;
          const tx = ix + cos * ox - sin * oy;
          const ty = iy + sin * ox + cos * oy;
          let Ti = { ...M, e: tx - (M.a * blok.bx + M.b * blok.by), f: ty - (M.c * blok.bx + M.d * blok.by) };
          if (broj(z, 230, 1) < 0) Ti = slozi(ZRCALO_X, Ti);
          obradiEntitete(blok.entiteti, slozi(T, Ti), dubina + 1, sloj, st);
        }
      }
      continue;
    }

    const { dijelovi, ocs } = dijeloviEntiteta(z, st);
    if (!dijelovi.length) continue;
    const Tz = ocs ? slozi(T, ZRCALO_X) : T;
    const un = uniformnost(Tz);
    for (const d of dijelovi) {
      const segs = d.segs.flatMap((sg) => transformirajSegment(sg, Tz, un, st)).filter((sg) => {
        const ok = ispravanSegment(sg);
        if (!ok) st.neispravni++;
        return ok;
      });
      if (!segs.length) continue;
      st.dijelovi.push({ segs, zatvoren: d.zatvoren, promjer: d.krug && un.uniformno ? 2 * d.krug * un.s : null });
    }
    st.entiteta++;
  }
}

// ---------- spajanje otvorenih dijelova u lance ----------

function spojiLance(otvoreni, tol) {
  const kljuc = (x, y) => `${Math.round(x / tol)},${Math.round(y / tol)}`;
  const mreza = new Map();
  const krajevi = otvoreni.map((d) => [pocetak(d.segs[0]), kraj(d.segs[d.segs.length - 1])]);
  krajevi.forEach((kr, i) => {
    for (let k = 0; k < 2; k++) {
      const kl = kljuc(kr[k][0], kr[k][1]);
      if (!mreza.has(kl)) mreza.set(kl, []);
      mreza.get(kl).push([i, k]);
    }
  });
  const iskoristen = new Array(otvoreni.length).fill(false);
  const blizu = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;

  function nadji([x, y]) {
    const gx = Math.round(x / tol), gy = Math.round(y / tol);
    let najbolji = null, najd = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const lista = mreza.get(`${gx + dx},${gy + dy}`);
        if (!lista) continue;
        for (const [i, k] of lista) {
          if (iskoristen[i]) continue;
          const q = krajevi[i][k];
          const dd = Math.hypot(q[0] - x, q[1] - y);
          if (dd <= tol && dd < najd) { najd = dd; najbolji = [i, k]; }
        }
      }
    }
    return najbolji;
  }

  const zatvorene = [];
  const otvoreniLanci = [];
  for (let i = 0; i < otvoreni.length; i++) {
    if (iskoristen[i]) continue;
    iskoristen[i] = true;
    const lanac = [[i, false]]; // naprijed od početnog dijela
    const natrag = []; // dijelovi dodani ispred početka, obrnutim redom dodavanja
    let s = krajevi[i][0], e = krajevi[i][1];
    let zatvoren = blizu(s, e);
    while (!zatvoren) {
      const n = nadji(e);
      if (!n) break;
      const [j, k] = n;
      iskoristen[j] = true;
      const obrnut = k === 1;
      lanac.push([j, obrnut]);
      e = obrnut ? krajevi[j][0] : krajevi[j][1];
      zatvoren = blizu(s, e);
    }
    while (!zatvoren) {
      const n = nadji(s);
      if (!n) break;
      const [j, k] = n;
      iskoristen[j] = true;
      const obrnut = k === 0;
      natrag.push([j, obrnut]);
      s = obrnut ? krajevi[j][1] : krajevi[j][0];
      zatvoren = blizu(s, e);
    }
    const segs = [];
    const redom = natrag.reverse().concat(lanac);
    for (const [j, obrnut] of redom) {
      const ss = otvoreni[j].segs;
      if (obrnut) for (let m = ss.length - 1; m >= 0; m--) segs.push(obrni(ss[m]));
      else for (const sg of ss) segs.push(sg);
    }
    if (zatvoren) zatvorene.push({ segs, promjer: null });
    else otvoreniLanci.push({ segs, s, e });
  }
  return { zatvorene, otvoreniLanci };
}

// ---------- geometrija kontura ----------

function povrsinaKonture(segs) {
  let a = 0;
  for (const sg of segs) a += doprinosPovrsini(sg);
  return a;
}

function poligonKonture(segs) {
  const out = [];
  for (const sg of segs) {
    if (sg.t === "L") out.push([sg.x1, sg.y1]);
    else {
      const t = tockeLuka(sg.cx, sg.cy, sg.r, sg.a0, sg.s, LUK_PO_KRUGU);
      for (let i = 0; i < t.length - 1; i++) out.push(t[i]);
    }
  }
  return out;
}

// Indeks bridova poligona po vodoravnim trakama: test "točka u poligonu" gleda samo bridove trake,
// pa je i obris od desetak tisuća segmenata s tisućama rupa brz.
function indeksPoligona(pol) {
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of pol) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const brojTraka = Math.max(1, Math.ceil(Math.sqrt(pol.length)));
  const visina = (maxY - minY) / brojTraka || 1;
  const trake = Array.from({ length: brojTraka }, () => []);
  const traka = (y) => Math.min(brojTraka - 1, Math.max(0, Math.floor((y - minY) / visina)));
  for (let i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    const a = traka(Math.min(pol[i][1], pol[j][1]));
    const b = traka(Math.max(pol[i][1], pol[j][1]));
    for (let t = a; t <= b; t++) trake[t].push(i, j);
  }
  return { pol, trake, traka, minY, maxY };
}

function tockaUPoligonu(x, y, ind) {
  if (y < ind.minY || y > ind.maxY) return false;
  const { pol } = ind;
  const bridovi = ind.trake[ind.traka(y)];
  let unutra = false;
  for (let m = 0; m < bridovi.length; m += 2) {
    const [xi, yi] = pol[bridovi[m]];
    const [xj, yj] = pol[bridovi[m + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) unutra = !unutra;
  }
  return unutra;
}

// ---------- dvostruki (preklopljeni) entiteti ----------

// Ključ segmenta neovisan o smjeru crtanja, na mreži veličine tol.
function kljucSegmenta(sg, tol) {
  const q = (v) => Math.round(v / tol);
  const tocka = ([x, y]) => `${q(x)},${q(y)}`;
  if (sg.t === "L") {
    const a = tocka([sg.x1, sg.y1]), b = tocka([sg.x2, sg.y2]);
    return a < b ? `L|${a}|${b}` : `L|${b}|${a}`;
  }
  const sredina = `${q(sg.cx)},${q(sg.cy)}|${q(sg.r)}`;
  if (Math.abs(sg.s) >= TAU - 1e-9) return `C|${sredina}`;
  const a = tocka(pocetak(sg)), b = tocka(kraj(sg));
  const am = sg.a0 + sg.s / 2;
  const m = tocka([sg.cx + sg.r * Math.cos(am), sg.cy + sg.r * Math.sin(am)]);
  return a < b ? `A|${sredina}|${a}|${b}|${m}` : `A|${sredina}|${b}|${a}|${m}`;
}

// Izbacuje dijelove kojima su svi segmenti već nacrtani (dvostruke linije, krug preko kruga, linija
// preko brida polilinije). Zatvoreni i dulji dijelovi imaju prednost, pa otpada kraća kopija.
function ukloniDvostruke(dijelovi, tol) {
  const redoslijed = dijelovi
    .map((d, i) => i)
    .sort((i, j) => (dijelovi[j].zatvoren - dijelovi[i].zatvoren) || (dijelovi[j].segs.length - dijelovi[i].segs.length) || i - j);
  const vidjeni = new Set();
  const zadrzi = new Array(dijelovi.length).fill(false);
  let uklonjeno = 0;
  for (const i of redoslijed) {
    const kljucevi = dijelovi[i].segs.map((sg) => kljucSegmenta(sg, tol));
    if (kljucevi.every((k) => vidjeni.has(k))) { uklonjeno++; continue; }
    for (const k of kljucevi) vidjeni.add(k);
    zadrzi[i] = true;
  }
  return { dijelovi: dijelovi.filter((_, i) => zadrzi[i]), uklonjeno };
}

// ---------- glavna funkcija ----------

/**
 * Analizira ASCII DXF i vraća podatke za izračun vremena laserskog rezanja. Svi rezultati su u mm.
 * @param {string} tekst sadržaj DXF datoteke
 * @param {{ preskociSlojeve?: RegExp }} opcije
 */
export function analizirajDxf(tekst, opcije = {}) {
  if (typeof tekst !== "string") throw new Error("DXF nije učitan kao tekst");
  const t = tekst.replace(/^\uFEFF/, "");
  if (/^AutoCAD Binary DXF/i.test(t.trimStart())) {
    throw new Error("Binarni DXF nije podržan — spremite crtež kao ASCII DXF");
  }
  const parovi = procitajParove(t);
  const sekcije = nadjiSekcije(parovi);
  if (!sekcije.ENTITIES) throw new Error("Datoteka nije ispravan ASCII DXF — nema sekcije ENTITIES");

  const upozorenja = new Set();
  const { kod } = jedinicaIzZaglavlja(parovi, sekcije);
  const [jedinica, faktor] = JEDINICE[kod] || ["mm", 1];
  if (!JEDINICE[kod]) upozorenja.add(`Nepoznata jedinica crteža ($INSUNITS=${kod}) — pretpostavljeni mm`);

  const izvor = opcije.preskociSlojeve instanceof RegExp ? opcije.preskociSlojeve : ZADANI_PRESKOK_SLOJEVA;
  const preskok = new RegExp(izvor.source, izvor.flags.replace(/[gy]/g, ""));

  const st = {
    blokovi: procitajBlokove(parovi, sekcije),
    preskok,
    upozorenja,
    dijelovi: [],
    entiteta: 0,
    preskoceno: 0,
    papirni: 0,
    neispravni: 0,
    neuniformno: false,
  };
  const entiteti = zapisi(parovi, sekcije.ENTITIES[0], sekcije.ENTITIES[1]);
  obradiEntitete(entiteti, mjerilo(faktor), 0, null, st);

  if (st.preskoceno) {
    upozorenja.add(`Preskočeno ${st.preskoceno} ${mnozina(st.preskoceno, "entitet", "entiteta", "entiteta")} na slojevima savijanja/kota`);
  }
  if (st.papirni) {
    upozorenja.add(`Zanemareno ${st.papirni} ${mnozina(st.papirni, "entitet", "entiteta", "entiteta")} u papirnom prostoru (layout)`);
  }
  if (st.neispravni) {
    upozorenja.add(`Preskočeno ${st.neispravni} ${mnozina(st.neispravni, "neispravna koordinata", "neispravne koordinate", "neispravnih koordinata")} (nečitljivi brojevi u crtežu)`);
  }
  if (st.neuniformno) upozorenja.add("Blok umetnut s različitim mjerilom X/Y — lukovi su izračunati približno");
  if (!st.dijelovi.length) throw new Error("U crtežu nema nijednog reznog entiteta (linija, luk, krug, polilinija…)");

  // Obuhvatni pravokutnik i tolerancija spajanja
  const ok = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const d of st.dijelovi) for (const sg of d.segs) okvirSegmenta(ok, sg);
  const sirX = ok.maxX - ok.minX;
  const sirY = ok.maxY - ok.minY;
  const tol = Math.max(0.01, 1e-6 * Math.hypot(sirX, sirY));

  // Dvostruke linije se režu samo jednom
  const { dijelovi, uklonjeno } = ukloniDvostruke(st.dijelovi, tol);
  if (uklonjeno) {
    upozorenja.add(
      `Uklonjeno ${uklonjeno} ${mnozina(uklonjeno, "dvostruki entitet", "dvostruka entiteta", "dvostrukih entiteta")} (preklopljene linije) — nisu uračunati u rez`,
    );
  }

  // Duljina reza
  let rez = 0;
  for (const d of dijelovi) for (const sg of d.segs) rez += duljina(sg);

  // Konture: zatvorene same po sebi + spojeni lanci
  const konture = dijelovi.filter((d) => d.zatvoren).map((d) => ({ segs: d.segs, promjer: d.promjer }));
  const { zatvorene, otvoreniLanci } = spojiLance(dijelovi.filter((d) => !d.zatvoren), tol);
  konture.push(...zatvorene);

  if (otvoreniLanci.length) {
    const n = otvoreniLanci.length;
    const [x, y] = otvoreniLanci[0].e;
    upozorenja.add(
      `${n} ${mnozina(n, "otvoreni lanac", "otvorena lanca", "otvorenih lanaca")} — provjerite crtež (npr. kraj kod X=${r1(x)}, Y=${r1(y)})`,
    );
  }

  // Neto površina: najveći zatvoreni obris minus konture unutar njega
  let povrsina = null;
  const rupe = [];
  if (konture.length) {
    for (const k of konture) k.povrsina = Math.abs(povrsinaKonture(k.segs));
    let obris = konture[0];
    for (const k of konture) if (k.povrsina > obris.povrsina) obris = k;
    const pol = indeksPoligona(poligonKonture(obris.segs));
    const okO = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    for (const sg of obris.segs) okvirSegmenta(okO, sg);
    povrsina = obris.povrsina;
    let izvan = 0;
    for (const k of konture) {
      if (k === obris) continue;
      const [x, y] = pocetak(k.segs[0]);
      const unutra = x >= okO.minX && x <= okO.maxX && y >= okO.minY && y <= okO.maxY && tockaUPoligonu(x, y, pol);
      if (unutra) {
        povrsina -= k.povrsina;
        if (k.promjer) rupe.push(r2(k.promjer));
      } else izvan++;
    }
    if (izvan) {
      upozorenja.add(
        `${izvan} ${mnozina(izvan, "zatvorena kontura", "zatvorene konture", "zatvorenih kontura")} izvan glavnog obrisa — možda crtež sadrži više dijelova`,
      );
    }
    povrsina = r1(Math.max(0, povrsina));
  }
  rupe.sort((a, b) => a - b);

  return {
    rezMm: r1(rez),
    // Svaki otvoreni lanac se također reže od nekog početka, pa i on traži probijanje.
    probijanja: konture.length + otvoreniLanci.length,
    otvoreneKonture: otvoreniLanci.length,
    duzinaMM: r1(Math.max(sirX, sirY)),
    sirinaMM: r1(Math.min(sirX, sirY)),
    povrsinaMM2: povrsina,
    rupe,
    jedinica,
    entiteta: st.entiteta,
    upozorenja: [...upozorenja],
  };
}
