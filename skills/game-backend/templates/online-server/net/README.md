# Netcode artifacts — scope and honest boundary

`authority.csv` and `failures.csv` are exported by `node scripts/export-net.mjs` from
`server/net-policy.mjs`; their `evidence` / `code_path` locators point at the functions that enforce
each row. They describe the verified request/response backend: all reward-bearing paths are server-owned.

`netconfig.json` is intentionally **not** provided. The game-netcode gate expects a realtime simulation
profile (tick rate, unreliable snapshot transport, interpolation, rewind, client prediction drill at
150 ms / 2% loss). This template implements none of those: it is an idle-RPG account/economy/save API
over HTTPS with no client-side movement prediction and no UDP snapshot channel. Filling those numbers
would invent a design and a drill result, which the skill's stop conditions forbid. When a realtime
gateway is added, run a real impairment drill and add `netconfig.json` plus its drill log here.
