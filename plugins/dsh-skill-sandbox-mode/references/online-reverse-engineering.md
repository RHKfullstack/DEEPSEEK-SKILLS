# Online Reverse Engineering — live web, mobile and API

Reversing something you can only reach over the network. The offline reference covers binaries you
hold; this one covers the client you do not: a shipped JS bundle, a mobile app, a WASM module, an API
whose protocol exists only in traffic.

**The law of this file:** the client is a *map*, not a secret. Everything the browser or the app can
compute, you can read. What you cannot read, you infer from traffic and record as inferred.

---

## 1. Unhide the client (web)

| Step | Command / method | Evidence to record |
|---|---|---|
| Read the delivered bytes | `curl -s https://TARGET/assets/index.js -o bundle.js` | sha256, byte count, `Content-Type` |
| Check for source maps | `curl -sI https://TARGET/assets/index.js.map` → 200 means the map ships | status + map byte count |
| Rebuild the source | `npx source-map-explorer bundle.js bundle.js.map` or `npx shuji bundle.js.map -o out/` | file list, recovered line count |
| Format without a map | `npx prettier --parser babel bundle.js > pretty.js`, or `js-beautify` | before/after line count |
| Find the seams | `grep -oE '"[a-z]+/[a-z0-9/_-]*"' pretty.js \| sort -u` | endpoint list |
| Follow the strings | `grep -nE 'api\\|/v[0-9]\\|Authorization\\|Bearer' pretty.js` | first hit per pattern |

An obfuscated bundle is still a program: control flow flattening and string arrays change *how it
reads*, never *what it requests*. Start from the network call, not the top of the file.

## 2. Find the real API surface

The UI is a consumer; the API is the target.

1. **From traffic** — drive the app once with DevTools open, export the HAR, then list distinct
   `method + path` pairs. That list is the real surface, not the documentation.
2. **From the bundle** — every fetch/axios/urql call site carries its path, headers and body shape.
   `grep -B2 -A6 'fetch(\|axios\.' pretty.js`.
3. **From the mobile app** — `apktool d app.apk`, then `grep -rn 'https\\?://' app/smali | sort -u`,
   plus `strings` on any `.so`. iOS: `strings Payload/App.app/App | grep -E 'https?://'`.
4. **From errors** — a 404 with a JSON body naming a router, or a 405 naming allowed methods, is a
   map of the surface.
5. **From OPTIONS** — `curl -sX OPTIONS https://TARGET/api/ -D-` where the framework answers it.

Record every endpoint as `method path → status, auth required (yes/no/unknown), body shape`. The
gate's `claims[]` is where that lands.

## 3. Intercept the transport

| Layer | Tool | What breaks it |
|---|---|---|
| Plain HTTPS, no pinning | mitmproxy / Charles / Fiddler with a trusted CA | nothing |
| Android 7+ user CA ignored | install the CA into the system store on a rooted image, or use a `network_security_config` you control | app targeting |
| Certificate pinning | `frida -U -f <pkg> -l unpin.js` (objection: `objection -g <pkg> explore` → `android sslpinning disable`) | a pinned public key in a native lib |
| Flutter / Dart | pinning in `libapp.so`; use `flutter_ssl_pinning_disable` Frida script | AOT-compiled pin |
| Desktop / Electron | mitmproxy proxy + `--ignore-certificate-errors`, or patch `app.asar` | signature check on the asar |

**Record what you did, not what it felt like.** "Pinning bypassed with Frida script X at 02:14, app
then answered 200 to /api/v2/profile" is a claim that survives review; "bypassed pinning" is not.

## 4. WASM

1. Download the `.wasm` and its loader; `wasm-objdump -x module.wasm` lists imports, exports and
   memories — the import list is the JS↔WASM contract.
2. `wasm2wat module.wasm -o module.wat` for a readable form; functions are addressable after that.
3. Search the strings first: `strings -n 6 module.wasm | grep -iE 'key|token|serial|verify'`.
4. To instrument without rewriting: run the module in Node with a shim that logs every import call.

## 5. Protocol you cannot read

When the payload is encrypted and the key is inside the client:

- **Do not** decrypt by guessing a scheme. Find the encrypt call in the bundle, set a breakpoint on
  it, and read the plaintext at the boundary — the key is not the goal, the plaintext is.
- In a browser: DevTools → Sources → "Pretty print" → breakpoint on the function that returns the
  ciphertext; the call stack shows what it was given.
- In Frida: hook the crypto function (`CryptoJS.AES.encrypt`, `javax.crypto.Cipher.doFinal`) and log
  the arguments before encryption.
- If a native lib does it, hook the JNI entry point and read the JNIEnv strings.

Record: the function hooked, the plaintext shape (field names, not values), and the endpoint it fed.

## 6. What to record, every time

| Field | Why |
|---|---|
| bundle / apk / wasm sha256 | the analysis is tied to bytes, not to "the app" |
| tool + version per step | a replay needs the same tool |
| endpoint table | the map you extracted |
| pinning state (none / user CA / system CA / Frida) | the difference between "works here" and "works anywhere" |
| decrypted boundary (function name, not key) | proof you reached plaintext without claiming a key |

## 7. Stop conditions

1. **The bundle is a signed, server-rendered page with no client logic** — there is nothing to
   reverse; the target is the server, and that is a different file.
2. **Pinning resists every script and the app is not yours to repackage** — record `UNAVAILABLE`
   with the mitigation that blocked you. Do not claim a bypass you did not get.
3. **The plaintext contains credentials or personal data** — record the field name and a masked
   length, never the value.
4. **A recovered key would be the deliverable** — it is not. The deliverable is the endpoint map and
   the evidence that the client trusts the wrong thing.
