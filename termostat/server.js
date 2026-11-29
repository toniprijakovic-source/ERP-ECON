// Pokretanje: node server.js  (ili dvoklik na pokreni.bat)
// Aplikacija se zatim otvara na mobitelu: http://<IP ovog računala>:8080

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { napraviUpravljac, tajnaSesije, ucitajPostavke } from "./lib/postavke.js";
import { napraviServer } from "./lib/server.js";

const mapa = path.dirname(fileURLToPath(import.meta.url));
const vrijeme = () => new Date().toLocaleTimeString("hr-HR");

let postavke;
try {
  postavke = ucitajPostavke(mapa);
} catch (e) {
  console.error(`Greška u postavkama: ${e.message}`);
  process.exit(1);
}

const upravljac = napraviUpravljac(postavke);
const server = napraviServer({
  upravljac,
  pin: postavke.pin,
  tajna: tajnaSesije(mapa, postavke),
  nazivi: postavke.nazivi,
  javnaMapa: path.join(mapa, "public"),
});

let zadnjaGreska = null;
upravljac.on("promjena", () => {
  if (upravljac.greska && upravljac.greska !== zadnjaGreska) console.log(`[${vrijeme()}] ${upravljac.greska}`);
  if (!upravljac.greska && zadnjaGreska) console.log(`[${vrijeme()}] Veza s termostatom je u redu.`);
  zadnjaGreska = upravljac.greska;
});

console.log(`Termostat — veza: ${postavke.veza}${postavke.veza === "demo" ? " (izmišljeni termostat za isprobavanje)" : ""}`);
if (!postavke.pin) console.log("UPOZORENJE: PIN nije postavljen — svatko tko otvori adresu može upravljati grijanjem.");

await upravljac.pokreni();
for (const u of upravljac.popis()) {
  console.log(`  ${u.naziv} (${u.id}) — ${u.online ? "na mreži" : "nije na mreži"}${u.podrzan ? `, ${u.trenutna}° / ${u.zeljena}°` : ", nepoznat status"}`);
}

server.listen(postavke.port, "0.0.0.0", () => {
  console.log(`\nAplikacija radi. Otvori na mobitelu (isti WiFi):`);
  for (const adrese of Object.values(os.networkInterfaces())) {
    for (const a of adrese || []) {
      if (a.family === "IPv4" && !a.internal) console.log(`  http://${a.address}:${postavke.port}`);
    }
  }
  console.log(`  (na ovom računalu: http://localhost:${postavke.port})\nZa zaustavljanje zatvori ovaj prozor ili pritisni Ctrl+C.`);
});

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${postavke.port} je zauzet — promijeni "port" u postavke.json.` : e.message);
  process.exit(1);
});

const kraj = async () => {
  await upravljac.zaustavi();
  server.close();
  process.exit(0);
};
process.on("SIGINT", kraj);
process.on("SIGTERM", kraj);
