# jurisdiction-gate-tests.md - the allow/deny table the gate must pass

Every row is a case. The gate reads `markets.json`; these cases prove it reads the right thing.
A missing case is an untested branch.

| Case | Given | Expected |
|---|---|---|
| licensed market, permitted product | iso in markets, product in products[], licence state active | allow |
| licensed market, unpermitted product | product not in products[] (e.g. sportsbook on a slots licence) | deny |
| unlicensed market | iso not in markets[] and in blocked_markets[] | deny |
| unknown or null geo | geolocation returns nothing | deny |
| anonymising network | VPN/proxy/Tor exit detected | deny |
| licence expired | licence_expiry before today | deny |
| self-excluded player | player in the exclusion store | deny |
| national register hit | register returns an exclusion | deny |
| marketing send to excluded player | recipient in the exclusion store | suppress |

Rules:

- checked **per session and per transaction**, server-side, never by a client flag;
- a licence is required on every check point listed in `geo_check_points`;
- a refusal is logged with the reason, the iso and the check point.
