// Zaseban proces za čitanje velike Excel tablice (Econ_Racuni_<god>.xlsx ima ~37 MB i treba ~800 MB memorije): most ga pokrene, pročita
// retke sa standardnog izlaza i proces se ugasi — memorija se vrati. Samo čita datoteku.
// Upotreba: node knjige-citaj.mjs <datoteka> [<naziv lista>]  →  JSON { listovi, redovi } na stdout (prvih 14 stupaca, sirove vrijednosti).
import fs from "node:fs";
import * as XLSX from "xlsx";

const [datoteka, list] = process.argv.slice(2);
try {
  const wb = XLSX.read(fs.readFileSync(datoteka), { type: "buffer", cellStyles: false, cellFormula: false, cellHTML: false, cellText: false, dense: true, sheets: list ? [list] : 0 });
  const ime = list && wb.SheetNames.includes(list) ? list : wb.SheetNames[0];
  const ws = wb.Sheets[ime];
  if (!ws || !ws["!ref"]) throw new Error(`List "${list || ime}" nije pronađen.`);
  const rg = XLSX.utils.decode_range(ws["!ref"]);
  rg.e.c = Math.min(rg.e.c, 13);
  ws["!ref"] = XLSX.utils.encode_range(rg);
  const redovi = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true, blankrows: false });
  process.stdout.write(JSON.stringify({ list: ime, redovi }));
} catch (e) {
  process.stderr.write(String(e?.message || e));
  process.exit(1);
}
