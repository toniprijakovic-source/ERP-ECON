// Generira backend/pracenje-izracun.js (CommonJS) iz frontend/src/pracenjeIzrade.js (ESM): ista pravila izračuna praćenja izrade za poslužitelj
// (jutarnje zvonce, sažetak za Isporuke kupaonica). Pokretanje nakon promjene u frontend/src/pracenjeIzrade.js:  node generiraj-pracenje-izracun.js
// test/pracenje-izracun.test.js pada ako generirana datoteka nije usklađena s izvorom.
const fs = require("fs");
const path = require("path");
const IZVOR = path.join(__dirname, "..", "frontend", "src", "pracenjeIzrade.js");
const CILJ = path.join(__dirname, "pracenje-izracun.js");
function generiraj(izvor = fs.readFileSync(IZVOR, "utf8")) {
  let s = izvor.replace(/\r\n/g, "\n");
  const imena = [...s.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
  s = s.replace(/^export const /gm, "const ").replace(/^export function /gm, "function ");
  return "// GENERIRANO iz frontend/src/pracenjeIzrade.js (node generiraj-pracenje-izracun.js) — ista pravila izračuna za poslužitelj (jutarnje zvonce,\n"
    + "// sažetak za Isporuke kupaonica). NE MIJENJATI RUČNO; test/pracenje-izracun.test.js provjerava usklađenost s izvorom.\n"
    + s + `\nmodule.exports = { ${imena.join(", ")} };\n`;
}
if (require.main === module) { fs.writeFileSync(CILJ, generiraj()); console.log(`Zapisano: ${CILJ}`); }
module.exports = { generiraj, IZVOR, CILJ };
