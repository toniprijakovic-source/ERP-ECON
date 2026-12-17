// Test: backend/pracenje-izracun.js mora biti točna kopija frontend/src/pracenjeIzrade.js (generirana) — inače bi zvonce na poslužitelju i
// kartica u aplikaciji računali drukčije. Popravak: node generiraj-pracenje-izracun.js
const fs = require("fs");
const G = require("../generiraj-pracenje-izracun");
const isto = fs.readFileSync(G.CILJ, "utf8").replace(/\r\n/g, "\n") === G.generiraj();
console.log(`${isto ? "  ✔" : "  ✘"} pracenje-izracun.js je usklađen s frontend/src/pracenjeIzrade.js${isto ? "" : " — pokrenite: node generiraj-pracenje-izracun.js"}`);
const I = require("../pracenje-izracun");
const okF = typeof I.upozorenjaRokova === "function" && I.radnihDanaDo("2026-12-18", "2026-12-21") === 1 && I.gotovihIzKomada({ L1: 3, L2: 2 }) === 2;
console.log(`${okF ? "  ✔" : "  ✘"} funkcije rade i u CommonJS obliku`);
console.log(`\nRezultat: ${(isto ? 1 : 0) + (okF ? 1 : 0)} prošlo, ${(isto ? 0 : 1) + (okF ? 0 : 1)} palo.`);
process.exit(isto && okF ? 0 : 1);
