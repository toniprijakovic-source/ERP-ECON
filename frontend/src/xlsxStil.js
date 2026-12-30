// Mali pisač .xlsx s bojama i formatima (SheetJS u besplatnoj inačici ne zapisuje stilove). Jedan list, tekst bez dijeljenih nizova
// (inlineStr), ZIP bez sažimanja (STORE) — Excel ga otvara normalno. Testovi: xlsxStil.test.js.
//   napraviXlsx({ list, stupci: [širina], redovi: [[ćelija]], zamrzni }) → Uint8Array
//   ćelija = null | { v: broj | tekst | "GGGG-MM-DD", t: "n" | "s" | "d", s: { bold, italic, boja: "RRGGBB", ispuna: "RRGGBB", format: "novac" | "datum", rub } }

const XML = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const slovo = (c) => { let s = ""; c += 1; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; };
export const excelDatum = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5 + 25569;

// ---------- ZIP (STORE) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(datoteke) {
  const enc = new TextEncoder();
  const dijelovi = [], sredisnji = [];
  let pomak = 0;
  const u16 = (n) => [n & 0xff, (n >>> 8) & 0xff];
  const u32 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
  datoteke.forEach(({ ime, sadrzaj }) => {
    const im = enc.encode(ime), pod = enc.encode(sadrzaj), crc = crc32(pod);
    const lok = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(pod.length), ...u32(pod.length), ...u16(im.length), ...u16(0)];
    dijelovi.push(new Uint8Array(lok), im, pod);
    sredisnji.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(pod.length), ...u32(pod.length), ...u16(im.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(pomak)]), im);
    pomak += lok.length + im.length + pod.length;
  });
  const velSr = sredisnji.reduce((a, x) => a + x.length, 0);
  const kraj = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(datoteke.length), ...u16(datoteke.length), ...u32(velSr), ...u32(pomak), ...u16(0)]);
  const sve = [...dijelovi, ...sredisnji, kraj];
  const out = new Uint8Array(sve.reduce((a, x) => a + x.length, 0));
  let i = 0; sve.forEach((x) => { out.set(x, i); i += x.length; });
  return out;
}

// ---------- Stilovi ----------
function skupiStilove(redovi) {
  const fontovi = ['<font><sz val="10"/><name val="Arial"/></font>'], ispune = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], rubovi = ["<border/>", '<border><bottom style="thin"><color rgb="FF000000"/></bottom></border>'];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'];
  const kljucXf = new Map([["", 0]]);
  const idx = (niz, x) => { let i = niz.indexOf(x); if (i < 0) { niz.push(x); i = niz.length - 1; } return i; };
  const xfZa = (s) => {
    if (!s) return 0;
    const k = JSON.stringify([s.bold, s.italic, s.boja, s.ispuna, s.format, s.rub]);
    if (kljucXf.has(k)) return kljucXf.get(k);
    const font = idx(fontovi, `<font>${s.bold ? "<b/>" : ""}${s.italic ? "<i/>" : ""}<sz val="10"/>${s.boja ? `<color rgb="FF${s.boja}"/>` : ""}<name val="Arial"/></font>`);
    const fill = s.ispuna ? idx(ispune, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.ispuna}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const fmt = s.format === "novac" ? 4 : s.format === "datum" ? 164 : 0;
    const rub = s.rub ? 1 : 0;
    xfs.push(`<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${rub}"${fmt ? ' applyNumberFormat="1"' : ""} applyFont="1"${fill ? ' applyFill="1"' : ""}${rub ? ' applyBorder="1"' : ""}/>`);
    kljucXf.set(k, xfs.length - 1);
    return xfs.length - 1;
  };
  const indeksi = redovi.map((red) => (red || []).map((c) => (c ? xfZa(c.s) : 0)));
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts>
<fonts count="${fontovi.length}">${fontovi.join("")}</fonts><fills count="${ispune.length}">${ispune.join("")}</fills><borders count="${rubovi.length}">${rubovi.join("")}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  return { styles, indeksi };
}

export function napraviXlsx({ list = "List1", stupci = [], redovi = [], zamrzni = 0 }) {
  const { styles, indeksi } = skupiStilove(redovi);
  const rows = redovi.map((red, r) => {
    const celije = (red || []).map((c, ci) => {
      if (!c || c.v === undefined || c.v === null || c.v === "") return indeksi[r][ci] ? `<c r="${slovo(ci)}${r + 1}" s="${indeksi[r][ci]}"/>` : "";
      const ref = `${slovo(ci)}${r + 1}`, s = indeksi[r][ci] ? ` s="${indeksi[r][ci]}"` : "";
      if (c.t === "n") return Number.isFinite(Number(c.v)) ? `<c r="${ref}"${s}><v>${Number(c.v)}</v></c>` : "";
      if (c.t === "d") return /^\d{4}-\d{2}-\d{2}/.test(String(c.v)) ? `<c r="${ref}"${s}><v>${excelDatum(String(c.v))}</v></c>` : "";
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${XML(c.v)}</t></is></c>`;
    }).join("");
    return `<row r="${r + 1}">${celije}</row>`;
  }).join("");
  const cols = stupci.length ? `<cols>${stupci.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const pane = zamrzni ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${zamrzni}" topLeftCell="A${zamrzni + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : "";
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}${cols}<sheetData>${rows}</sheetData></worksheet>`;
  const ime = XML(String(list).replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "List1");
  return zip([
    { ime: "[Content_Types].xml", sadrzaj: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { ime: "_rels/.rels", sadrzaj: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { ime: "xl/workbook.xml", sadrzaj: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${ime}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { ime: "xl/_rels/workbook.xml.rels", sadrzaj: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { ime: "xl/styles.xml", sadrzaj: styles },
    { ime: "xl/worksheets/sheet1.xml", sadrzaj: sheet },
  ]);
}
