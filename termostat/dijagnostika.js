// Provjera veze s tvojim termostatom. NIŠTA NE MIJENJA na termostatu — samo čita.
//
//   node dijagnostika.js                 → oblak (e-mail i lozinka iz postavke.json)
//   node dijagnostika.js 192.168.1.50    → još i izravna veza na tu IP adresu (prijemnik u kućnoj mreži)
//
// Rezultat se ispisuje i sprema u dijagnostika.txt. Lozinka, token i e-mail se u njemu ne vide.

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SaswellOblak } from "./lib/oblak.js";
import { procitajStatus } from "./lib/status.js";
import { ucitajPostavke } from "./lib/postavke.js";

const mapa = path.dirname(fileURLToPath(import.meta.url));
const izlaz = [];
const pisi = (t = "") => {
  console.log(t);
  izlaz.push(t);
};

const sakrijEmail = (e) => String(e).replace(/^(.)[^@]*(@.*)$/, "$1***$2");
function ocisti(vrijednost, email) {
  return JSON.stringify(
    vrijednost,
    (k, v) => {
      if (["token", "access_token", "password", "passwd"].includes(k)) return "***";
      if (k === "ip" && typeof v === "string") return v.replace(/\.\d+\.\d+$/, ".x.x");
      if (typeof v === "string" && email && v.toLowerCase() === email.toLowerCase()) return sakrijEmail(v);
      return v;
    },
    2,
  );
}

let postavke;
try {
  postavke = ucitajPostavke(mapa);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
// IP se može upisati i s portom (192.168.1.50:2000).
const [ip, portArg] = String(process.argv[2] || (postavke.veza === "lokalno" ? postavke.lokalno.ip : "")).split(":");
const port = Number(portArg) || postavke.lokalno.port || 2000;

pisi(`Dijagnostika termostata — ${new Date().toISOString()}`);
pisi(`Node ${process.version}, ${process.platform}`);

// ---------------------------------------------------------------- oblak
pisi("\n=== OBLAK (Saswell, aplikacija Thermostat) ===");
if (!postavke.oblak.email || !postavke.oblak.lozinka) {
  pisi('Preskačem: u postavke.json upiši "oblak": { "email": ..., "lozinka": ... } (isti kao u aplikaciji Thermostat).');
} else {
  const oblak = new SaswellOblak({ email: postavke.oblak.email, lozinka: postavke.oblak.lozinka, adresa: postavke.oblak.adresa });
  try {
    pisi(`Prijava kao ${sakrijEmail(postavke.oblak.email)} ...`);
    await oblak.prijava();
    pisi("Prijava: OK");
    const grupe = await oblak.sirovPopis();
    pisi("\nSirovi popis uređaja (device/list):");
    pisi(ocisti(grupe, postavke.oblak.email));
    const uredjaji = await oblak.popisUredjaja();
    pisi(`\nPronađeno uređaja: ${uredjaji.length}`);
    for (const u of uredjaji) {
      pisi(`\n- ${u.naziv} | id ${u.id} | tip ${u.tip} | tvrtka ${u.tvrtka} | ${u.online ? "na mreži" : "NIJE na mreži"}`);
      pisi(`  status: ${u.sirovo ?? "(nema)"}`);
      pisi(u.podrzan
        ? `  → razumijem: uključen=${u.ukljucen}, trenutna=${u.trenutna}°, željena=${u.zeljena}°, odsutan=${u.odsutan}, način=${u.nacin}`
        : "  → OVAJ STATUS NE RAZUMIJEM (treba prilagoditi aplikaciju)");
      try {
        const s = await oblak.statusUredjaja(u.id);
        pisi(`  device/status: ${ocisti(s, postavke.oblak.email).replace(/\n\s*/g, " ")}`);
      } catch (e) {
        pisi(`  device/status: greška — ${e.message}`);
      }
    }
  } catch (e) {
    pisi(`GREŠKA: ${e.message}${e.kod ? ` (kod ${e.kod})` : ""}`);
    if (e.kod === "20014") {
      pisi("Ako se u aplikaciju Thermostat prijavljuješ ovim e-mailom, tvoja aplikacija možda koristi drugi poslužitelj.");
    }
  }
}

// ---------------------------------------------------------------- lokalno
pisi("\n=== IZRAVNA VEZA (kućna mreža, TCP 2000) ===");
if (!ip) {
  pisi("Preskačem: pokreni s IP adresom prijemnika, npr.  node dijagnostika.js 192.168.1.50");
  pisi("(IP prijemnika nađeš u routeru, među spojenim uređajima — često se zove HF-LPB100 ili sličan.)");
} else {
  await new Promise((gotovo) => {
    const trajanjeS = Number(process.env.DIJAGNOSTIKA_SEKUNDI) || 35;
    pisi(`Spajam se na ${ip}:${port} i slušam ${trajanjeS} s ...`);
    const pocetak = Date.now();
    const socket = net.createConnection({ host: ip, port });
    let id = null;
    let ostatak = "";
    let zatrazeno = false;
    const zatrazi = () => {
      if (zatrazeno || !id) return;
      zatrazeno = true;
      socket.write(`/${id}/S00/1/-1\r\n`); // samo traži status
      socket.write(`/${id}/SPOLL/1/1\r\n`);
      pisi(`  → poslano: zahtjev za status i provjera veze`);
    };
    const timer = setTimeout(() => socket.destroy(), trajanjeS * 1000);
    socket.setTimeout(10000, () => pisi("  (10 s bez podataka)"));
    socket.on("connect", () => pisi("Spojeno."));
    socket.on("data", (b) => {
      ostatak += b.toString("latin1");
      const retci = ostatak.split(/[\r\n]+/);
      ostatak = retci.pop();
      if (/^\/[0-9A-Za-z]{6,32}\/type\//.test(ostatak)) {
        retci.push(ostatak); // pozdrav ponekad stigne bez kraja retka
        ostatak = "";
      }
      for (const r of retci.filter((x) => x.trim())) {
        const s = ((Date.now() - pocetak) / 1000).toFixed(1).padStart(5);
        pisi(`  ${s}s  ← ${r}`);
        const m = /^\/([0-9A-Za-z]{6,32})\/([^/]+)\/[^/]*\/(.*)$/.exec(r.trim());
        if (m) {
          id ??= m[1];
          if (m[2] === "S00") {
            const st = procitajStatus(m[3]);
            pisi(st ? `          razumijem: trenutna=${st.trenutna}°, željena=${st.zeljena}°, odsutan=${st.odsutan}, način=${st.nacin}` : "          (ovaj status ne razumijem)");
          }
        }
      }
      zatrazi();
    });
    socket.on("error", (e) => pisi(`GREŠKA: ${e.code || e.message} — provjeri IP adresu i da je računalo na istoj mreži.`));
    socket.on("close", () => {
      clearTimeout(timer);
      pisi(id ? `Kraj. ID uređaja: ${id}` : "Kraj. Uređaj se nije predstavio.");
      gotovo();
    });
  });
}

fs.writeFileSync(path.join(mapa, "dijagnostika.txt"), izlaz.join("\n") + "\n");
console.log(`\nSpremljeno u ${path.join(mapa, "dijagnostika.txt")} — pošalji tu datoteku.`);
