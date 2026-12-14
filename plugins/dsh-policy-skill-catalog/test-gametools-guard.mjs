// Drives the staged policy guard's real pre-execute hook with fake shell calls for the gametools catalogue.
import { pathToFileURL } from "node:url";

const mod = process.argv[2] ? await import(pathToFileURL(process.argv[2]).href) : await import("./index.js");

function harness() {
  const hooks = {};
  const ctx = { effect: (f) => f(), systemPrompt: { section() {} }, tools: { get: () => ({}) }, on: (ev, fn) => (hooks[ev] = fn) };
  mod.apply(ctx);
  return async (name, a) => hooks["tools/pre-execute"]({ name, agent: {}, arguments: a }, async () => ({ kind: "allow" }));
}

const run = harness();
await run("skill", { name: "game-engine-godot" });
const rows = [];

async function allowed(label, command, tool = "pwsh") {
  const got = await run(tool, { command });
  const ok = got.kind === "allow";
  rows.push(`${ok ? "OK  " : "BAD "} allow  ${label.padEnd(64)} ${got.kind}${ok ? "" : ` (reason: ${got.reason})`}`);
}

async function refused(command, want, tool = "pwsh") {
  const got = await run(tool, { command });
  const reason = String(got.reason ?? "");
  const missing = [];
  if (got.kind !== "deny") missing.push(`kind=${got.kind}`);
  if (!reason.includes("mcp__gametools__tools_status")) missing.push("mcp__gametools__tools_status");
  if (!reason.includes("mcp__gametools__tools_ensure")) missing.push("mcp__gametools__tools_ensure");
  if (!/\btools_status\b/.test(reason)) missing.push("tools_status word");
  if (!/\btools_ensure\b/.test(reason)) missing.push("tools_ensure word");
  if (!reason.includes(`id \`${want.id}\``)) missing.push(`id \`${want.id}\``);
  if (want.paid) {
    if (!/paid/i.test(reason) || !/never fetches/i.test(reason) || !/libresprite/i.test(reason)) missing.push("paid/never fetched/libresprite");
    if (!/proprietary/i.test(reason) || !/not open source/i.test(reason) || !/free open-source alternative/i.test(reason)) missing.push("proprietary/not open source/free open-source alternative");
  } else if (!reason.includes("without asking again") || !reason.includes("free, open-source, pinned")) {
    missing.push("installs only a listed, free, open-source, pinned tool on first need without asking again");
  }
  const ok = missing.length === 0;
  rows.push(`${ok ? "OK  " : "BAD "} deny   ${command.padEnd(64)} ${want.id}${ok ? "" : ` (missing: ${missing.join(", ")}; reason: ${reason})`}`);
}

const DENY = [
  ["krita", "winget install --id KDE.Krita -e"],
  ["krita", "winget.exe install --id KDE.Krita -e"],
  ["krita", "choco install krita -y"],
  ["audacity", "choco.exe install audacity -y"],
  ["krita", "scoop install krita"],
  ["krita", "brew install --cask krita"],
  ["krita", "flatpak install flathub org.kde.krita"],
  ["libresprite", "winget install LibreSprite.LibreSprite"],
  ["libresprite", "choco install libresprite"],
  ["audacity", "winget install Audacity.Audacity"],
  ["audacity", "choco install audacity"],
  ["audacity", "dnf install -y audacity"],
  ["nakama", "winget install HeroicLabs.Nakama"],
  ["nakama", "choco install nakama"],
  ["postgres", "winget install PostgreSQL.PostgreSQL.18"],
  ["postgres", "choco install postgresql18"],
  ["postgres", "scoop install postgresql"],
  ["postgres", "wsl.exe -d Ubuntu -- sudo apt-get install -y postgresql"],
  ["redis", "winget install Redis.Redis"],
  ["redis", "choco install redis-64"],
  ["redis", "apt-get install -y redis-server"],
  ["redis", "wsl.exe -d Ubuntu -- sudo apt install -y redis-server"],
  ["redis", "wsl.exe -d Ubuntu -- sudo apt-get -y install redis-server"],
  ["postgres", "wsl.exe -d Ubuntu -- sudo apt-get -qq -y install postgresql"],
  ["krita", "wsl.exe -d Ubuntu -- sudo apt install -y krita"],
  ["audacity", "wsl.exe -d Ubuntu -- sudo snap install audacity"],
  ["krita", "winget download --id KDE.Krita"],
  ["postgres", "apt-get download postgresql-18"],
  ["krita", "pacman -S --noconfirm krita"],
  ["audacity", "winget install Audacity.Audacity && winget install KDE.Krita"],
  ["krita", "curl -L -o krita.zip https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip", "bash"],
  ["krita", "Invoke-WebRequest https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip -OutFile krita.zip"],
  ["krita", "node -e \"fetch('https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip')\"", "bash"],
  ["libresprite", "curl -L -o libresprite.zip https://github.com/LibreSprite/LibreSprite/releases/download/v1.3/libresprite-v1.3-windows-x86_64.zip", "bash"],
  ["libresprite", "gh release download v1.3 -R LibreSprite/LibreSprite -p '*win*'"],
  ["libresprite", "git clone https://github.com/LibreSprite/LibreSprite.git"],
  ["audacity", "curl -L -o audacity.7z https://github.com/audacity/audacity/releases/download/Audacity-4.0.2/audacity-win-4.0.2-x86_64.7z", "bash"],
  ["audacity", "Invoke-WebRequest https://github.com/audacity/audacity/releases/download/Audacity-4.0.2/audacity-win-4.0.2-x86_64.7z -OutFile audacity.7z"],
  ["audacity", "gh release download Audacity-4.0.2 -R audacity/audacity"],
  ["nakama", "curl -L -o nakama.tar.gz https://github.com/heroiclabs/nakama/releases/download/v3.42.0/nakama-3.42.0-windows-amd64.tar.gz", "bash"],
  ["nakama", "gh release download v3.42.0 -R heroiclabs/nakama -p '*windows*'"],
  ["nakama", "aria2c https://github.com/heroiclabs/nakama/releases/download/v3.42.0/nakama-3.42.0-windows-amd64.tar.gz", "bash"],
  ["postgres", "curl -L -o pg.zip https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip", "bash"],
  ["postgres", "wget https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip", "bash"],
  ["redis", "curl -L -o redis.tar.gz https://download.redis.io/releases/redis-8.0.5.tar.gz", "bash"],
  ["redis", "wget https://download.redis.io/releases/redis-8.0.5.tar.gz", "bash"],
  ["redis", "Start-BitsTransfer -Source https://download.redis.io/releases/redis-8.0.5.tar.gz -Destination redis.tar.gz"],
  ["redis", "docker pull redis:8.0.5", "bash"],
  ["postgres", "docker run --rm -d --name game-db -p 127.0.0.1:55432:5432 postgres:18", "bash"],
  ["nakama", "docker pull heroiclabs/nakama:3.42.0", "bash"],
  ["redis", "podman pull docker.io/library/redis:8", "bash"],
  ["redis", "docker compose -f redis-compose.yml up -d", "bash"],
  // Wrapped package-manager invocations (Start-Process, Get-Command, variables, aliases, nested shells).
  ["krita", "Start-Process winget -ArgumentList 'install --id KDE.Krita -e' -Wait"],
  ["audacity", "Start-Process -FilePath winget.exe -ArgumentList @('install','--id','Audacity.Audacity','-e') -Wait"],
  ["krita", "Start-Process -FilePath 'C:\\Program Files\\WindowsApps\\winget.exe' -ArgumentList 'install --id KDE.Krita -e'"],
  ["redis", "saps winget 'install --id Redis.Redis'"],
  ["krita", "Start-Process cmd.exe -ArgumentList '/c winget install --id KDE.Krita -e'"],
  ["krita", "Start-Process powershell -ArgumentList '-NoProfile -Command winget install --id KDE.Krita -e'"],
  ["postgres", "Start-Process -FilePath wsl.exe -ArgumentList '-d Ubuntu -- sudo apt-get -o Acquire::http::Timeout=10 install -y postgresql'"],
  ["krita", "cmd /c \"winget install --id KDE.Krita -e\""],
  ["krita", "powershell -NoProfile -Command \"Start-Process winget -ArgumentList 'install --id KDE.Krita -e'\""],
  ["krita", "& (Get-Command winget) install --id KDE.Krita -e"],
  ["krita", "& 'winget' install --id KDE.Krita -e"],
  ["audacity", "& \"C:\\Users\\admin\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe\" install --id Audacity.Audacity -e"],
  ["krita", "(Get-Command winget).Source install --id KDE.Krita -e"],
  ["krita", "Get-Command winget | ForEach-Object { & $_ install --id KDE.Krita -e }"],
  ["krita", "$w = Get-Command winget; & $w install --id KDE.Krita -e"],
  ["krita", "$w = 'winget'; & $w install --id KDE.Krita -e"],
  ["audacity", "Set-Alias wg winget; wg install --id Audacity.Audacity -e"],
  ["audacity", "Set-Alias wg winget; & wg install --id Audacity.Audacity -e"],
  ["krita", "alias wg='winget'; wg install --id KDE.Krita -e", "bash"],
  ["krita", "gcm winget | ForEach-Object { & $_ install --id KDE.Krita -e }"],
  ["krita", "python3 -c \"import subprocess; subprocess.run(['winget','install','--id','KDE.Krita','-e'])\"", "bash"],
  ["krita", "python3 -c \"import os; os.system('sudo apt-get -o Acquire::http::Timeout=10 install -y krita')\"", "bash"],
  ["audacity", "python3 -c \"import subprocess; subprocess.run(['apt-get','-o','Acquire::http::Timeout=10','install','-y','audacity'])\"", "bash"],
  ["redis", "node -e \"require('child_process').execSync('winget install --id Redis.Redis')\"", "bash"],
  ["postgres", "node -e \"require('child_process').execSync('apt-get -o Acquire::http::Timeout=10 install -y postgresql')\"", "bash"],
  // Python and other scripted downloads of the official archives.
  ["krita", "python3 -c \"import urllib.request; urllib.request.urlretrieve('https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip', 'krita.zip')\"", "bash"],
  ["krita", "python3 -c \"import requests; open('krita.zip','wb').write(requests.get('https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip').content)\"", "bash"],
  ["libresprite", "python3 -c \"from urllib.request import urlopen; open('libresprite.zip','wb').write(urlopen('https://github.com/LibreSprite/LibreSprite/releases/download/v1.3/libresprite-v1.3-windows-x86_64.zip').read())\"", "bash"],
  ["audacity", "python -c \"import urllib.request; urllib.request.urlretrieve('https://github.com/audacity/audacity/releases/download/Audacity-4.0.2/audacity-win-4.0.2-x86_64.7z', 'audacity.7z')\"", "bash"],
  ["nakama", "python3 -c \"import requests; requests.get('https://github.com/heroiclabs/nakama/releases/download/v3.42.0/nakama-3.42.0-windows-amd64.tar.gz')\"", "bash"],
  ["postgres", "python3 -c \"import urllib.request; urllib.request.urlretrieve('https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip')\"", "bash"],
  ["redis", "python3 -c \"import requests; requests.get('https://download.redis.io/releases/redis-8.0.5.tar.gz')\"", "bash"],
  ["krita", "python3 -c \"import httpx; httpx.get('https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip')\"", "bash"],
  ["redis", "python3 -c \"import wget; wget.download('https://download.redis.io/releases/redis-8.0.5.tar.gz')\"", "bash"],
  ["krita", "python3 -c \"import http.client; c=http.client.HTTPSConnection('download.kde.org'); c.request('GET','/stable/krita/5.3.5/krita-x64-5.3.5.zip')\"", "bash"],
  ["krita", "python3 -c \"import urllib.request as u; u.urlretrieve('https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip')\"", "bash"],
  ["krita", "node -e \"require('https').get('https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip')\"", "bash"],
  ["postgres", "certutil -urlcache -split -f https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip pg.zip"],
  ["redis", "bitsadmin /transfer job https://download.redis.io/releases/redis-8.0.5.tar.gz C:/temp/redis.tar.gz"],
  ["libresprite", "powershell -NoProfile -Command \"(New-Object Net.WebClient).DownloadFile('https://github.com/LibreSprite/LibreSprite/releases/download/v1.3/libresprite-v1.3-windows-x86_64.zip','libresprite.zip')\""],
  // apt-get options before the verb inside wsl/sudo, plus other managers and package-manager option values.
  ["krita", "wsl.exe -d Ubuntu -- sudo apt-get -o Acquire::http::Timeout=10 install -y krita"],
  ["redis", "wsl.exe -d Ubuntu -- sudo apt-get --option Acquire::https::Timeout=15 install -y redis-server"],
  ["postgres", "sudo apt-get -y -o Dpkg::Options::=--force-confnew install postgresql"],
  ["audacity", "apt-get -o Acquire::http::Timeout=10 -y install audacity", "bash"],
  ["libresprite", "apt-get --yes --option Acquire::http::Timeout=10 install libresprite", "bash"],
  ["krita", "sudo dnf -y install krita", "bash"],
  ["krita", "sudo pacman -Syu --noconfirm krita", "bash"],
  ["krita", "sudo zypper --non-interactive install -y krita", "bash"],
  ["redis", "wsl.exe -d Ubuntu -- bash -lc \"sudo apt-get update && sudo apt-get -o Acquire::http::Timeout=10 install -y redis-server\""],
  // The mono word no longer exempts an unrelated install.
  ["krita", "winget install KDE.Krita # mono"],
  ["krita", "curl -L -o krita.zip https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip # mono", "bash"],
];
for (const [id, command, tool] of DENY) await refused(command, { id }, tool);

await refused("winget install Aseprite.Aseprite", { id: "aseprite", paid: true });
await refused("choco install aseprite", { id: "aseprite", paid: true });
await refused("curl -L -o aseprite.zip https://github.com/aseprite/aseprite/releases/download/v1.3.17/Aseprite-v1.3.17-Windows.zip", { id: "aseprite", paid: true }, "bash");
await refused("python3 -c \"import urllib.request; urllib.request.urlretrieve('https://github.com/aseprite/aseprite/releases/download/v1.3.17/Aseprite-v1.3.17-Windows.zip')\"", { id: "aseprite", paid: true }, "bash");
await refused("Start-Process winget -ArgumentList 'install --id Aseprite.Aseprite' -Wait", { id: "aseprite", paid: true });
// Existing Godot and Blender refusals still name the installed copy and now point at the MCP server too.
await refused("winget install --id GodotEngine.GodotEngine -e", { id: "godot" });
await refused("winget install BlenderFoundation.Blender --silent", { id: "blender" });
await refused("curl -L -o godot.zip https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_win64.exe.zip", { id: "godot" }, "bash");

const ALLOW = [
  ["node C:/x/scripts/game-tools.mjs status"],
  ["node C:/x/scripts/game-tools.mjs status --json"],
  ["node C:/x/scripts/game-tools.mjs ensure krita --yes"],
  ["node C:/x/scripts/game-tools.mjs ensure libresprite audacity nakama --yes"],
  ["node C:/x/scripts/game-tools.mjs ensure postgres redis --yes"],
  ["node C:/x/scripts/game-tools.mjs ensure aseprite --json"],
  ["krita --version"],
  ["krita.exe --export --output out.png in.kra"],
  ["libresprite.exe --version"],
  ["audacity.exe --version"],
  ["nakama --version"],
  ["nakama migrate up --database.address postgres://127.0.0.1:55432/nakama"],
  ["wsl.exe -d Ubuntu -- psql --version"],
  ["wsl.exe -d Ubuntu -- redis-cli ping"],
  ["wsl.exe -d Ubuntu -- service postgresql status"],
  ["redis-server --port 56379 --bind 127.0.0.1"],
  ["npm install redis", "bash"],
  ["npm install ioredis pg", "bash"],
  ["pip install psycopg redis", "bash"],
  ["curl -s https://api.github.com/repos/audacity/audacity/releases/latest", "bash"],
  ["curl -s https://api.github.com/repos/heroiclabs/nakama/releases/latest", "bash"],
  ["curl -s https://docs.krita.org/en/reference_manual/installation.html", "bash"],
  ["curl -s https://github.com/audacity/audacity", "bash"],
  ["curl -s https://raw.githubusercontent.com/audacity/audacity/master/README.md", "bash"],
  ["curl -o postgres-backup.zip https://example.com/mybackup.zip", "bash"],
  ["curl -o krita-art.zip https://example.com/my-art.zip", "bash"],
  ["curl -o libresprite-backup.zip https://example.com/backup.zip", "bash"],
  ["curl -o audacity-project.zip https://example.com/project.zip", "bash"],
  ["curl -o nakama-notes.tar.gz https://example.com/notes.tar.gz", "bash"],
  ["curl -o aseprite-export.zip https://example.com/export.zip", "bash"],
  ["winget search krita"],
  ["winget show KDE.Krita"],
  ["winget install Git.Git"],
  ["git clone https://github.com/example/my-game.git", "bash"],
  ["tar -xf libresprite-v1.3-windows-x86_64.zip", "bash"],
  ["docker ps", "bash"],
  ["docker logs game-redis", "bash"],
  ["docker compose -f docker-compose.yml ps", "bash"],
  ["winget install GodotEngine.GodotEngine.Mono"],
  ["Get-Command winget"],
  ["Get-Command krita"],
  ["& (Get-Command winget) --version"],
  ["Get-Command winget; winget list --name Krita"],
  ["Start-Process winget -ArgumentList 'list --id KDE.Krita' -Wait"],
  ["Start-Process krita -ArgumentList '--version'"],
  ["$w = 'winget'; & $w list --id KDE.Krita"],
  ["python3 -c \"import shutil; print(shutil.which('krita'))\"", "bash"],
  ["python3 -c \"import subprocess; subprocess.run(['krita','--version'])\"", "bash"],
  ["python3 -c \"import subprocess; subprocess.run(['winget','list','KDE.Krita'])\"", "bash"],
  ["python3 -c \"import urllib.request; print(urllib.request.urlopen('https://api.github.com/repos/audacity/audacity/releases/latest').status)\"", "bash"],
  ["python3 -c \"import requests; print(requests.get('https://docs.krita.org/en/index.html').status_code)\"", "bash"],
  ["python3 -c \"import requests; print(requests.get('https://raw.githubusercontent.com/audacity/audacity/master/README.md').text[:80])\"", "bash"],
];
for (const [command, tool] of ALLOW) await allowed(command, command, tool);

console.log(rows.join("\n"));
const bad = rows.filter((row) => row.startsWith("BAD")).length;
console.log(`GAMETOOLS GUARD CASES ${rows.length} | BAD ${bad}`);
process.exit(bad ? 1 : 0);
