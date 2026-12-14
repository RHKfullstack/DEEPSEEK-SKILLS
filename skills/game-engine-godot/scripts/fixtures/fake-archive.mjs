// Preloaded by the tool tests: returns fake bytes so the real SHA-256 refusal path runs without downloading.
const body = Buffer.from(process.env.GAME_TOOLS_FAKE_BODY || "not a real archive; only for checksum refusal tests");
globalThis.fetch = async (url) => {
  process.stderr.write(`FAKE-FETCH ${String(url)}\n`);
  return new Response(body, {
    status: 200,
    headers: { "content-length": String(body.length), "content-type": "application/octet-stream" },
  });
};
