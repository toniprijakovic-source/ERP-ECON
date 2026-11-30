import test from "node:test";
import assert from "node:assert/strict";
import { porukaZaStatus } from "./porukaSpremanja.js";

test("istekla prijava → uputa za ponovnu prijavu", () => {
  assert.match(porukaZaStatus(401, "Token nije valjan ili je istekao."), /prijava je istekla/);
});

test("409: poruka poslužitelja ostaje doslovno", () => {
  const p = "Otpremnica OTP-01-11-1/26 već je obračunata u podlozi PDR-170-1/2.";
  assert.equal(porukaZaStatus(409, p, "Greška pri spremanju podloge za fakturu."), p);
});

test("403 i 400: poruka poslužitelja uz jasno 'NIJE spremljena'", () => {
  assert.equal(porukaZaStatus(403, "Vaša pozicija nema ovlaštenje za mijenjanje: narudžbi kupaca."), "Promjena NIJE spremljena: Vaša pozicija nema ovlaštenje za mijenjanje: narudžbi kupaca.");
  assert.match(porukaZaStatus(400, "Neispravan popis."), /^Promjena NIJE spremljena: Neispravan popis\.$/);
});

test("greška poslužitelja ili bez teksta → opća poruka sa statusom", () => {
  assert.equal(porukaZaStatus(500, "Greška na poslužitelju — pokušaj ponovno.", "Greška pri spremanju narudžbe kupca."), "Greška pri spremanju narudžbe kupca — promjena NIJE spremljena (greška poslužitelja 500). Pokušajte ponovno za minutu.");
  assert.match(porukaZaStatus(409, "", "Greška pri spremanju CMR-a."), /^Greška pri spremanju CMR-a — promjena NIJE spremljena \(greška poslužitelja 409\)/);
  assert.match(porukaZaStatus(502), /^Greška pri spremanju — promjena NIJE spremljena \(greška poslužitelja 502\)/);
});
