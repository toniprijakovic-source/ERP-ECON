// Kiosk bez prijave (potrošni materijal, održavanje): radnik se predstavlja RFID karticom. Zajednička provjera:
//  • kod kartice je tekst do 40 znakova; neprepoznate kartice se broje po adresi (neuspjeliKiosk), da se kodovi ne mogu pogađati
//  • kartica bivšeg radnika (otišao prije danas) ili neaktivnog radnika se odbija (403)
// Vraća zaposlenika ili null (odgovor je tada već poslan).
const { kioskAktivan } = require("./oprema-logika");

const danasZagreb = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });

function napraviProvjeruKartice({ pool, klijentIp, neuspjeliKiosk }) {
  return async (req, res) => {
    const sirovi = req.body?.rfidKod;
    if (sirovi != null && (typeof sirovi !== "string" || sirovi.length > 40)) { res.status(400).json({ error: "Kartica nije prepoznata." }); return null; }
    const kod = (sirovi || "").trim().toUpperCase();
    if (!kod) { res.status(404).json({ error: "Kartica nije prepoznata." }); return null; }
    const ip = klijentIp(req);
    if (neuspjeliKiosk.blokiran(ip)) { res.status(429).json({ error: "Previše neprepoznatih kartica — pokušaj ponovno za nekoliko minuta." }); return null; }
    const zaposlenici = (await pool.query("SELECT value FROM app_data WHERE key = $1", ["zaposlenici"])).rows[0]?.value || [];
    const z = zaposlenici.find((x) => String(x.rfidKod || "").trim().toUpperCase() === kod);
    if (!z) { neuspjeliKiosk.zabiljezi(ip); res.status(404).json({ error: "Kartica nije prepoznata." }); return null; }
    if (!kioskAktivan(z, danasZagreb())) { res.status(403).json({ error: "Kartica više nije aktivna." }); return null; }
    return z;
  };
}

module.exports = { napraviProvjeruKartice };
