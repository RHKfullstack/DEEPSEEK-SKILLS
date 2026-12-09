/**
 * Regenerates the preview-gate fixtures. Run once after changing the schema:
 *
 *   node scripts/fixtures/make-fixtures.mjs
 *
 * Fixtures are checked-in proof, not runtime data: `pass` must exit 0 and each
 * `fail-*` must exit 1 for the code named in its own record's `_intendedCode`.
 * The screenshot is drawn here so it is a real PNG with known dimensions rather
 * than a checked-in binary nobody can audit.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const URL_UNDER_TEST = "http://127.0.0.1:8791/invoices";
const SERVED_AT = "2026-12-10T00:10:00+08:00";
const CAPTURED_AT = "2026-12-10T00:12:00+08:00";
const DECIDED_AT = "2026-12-10T00:20:00+08:00";

// ---------------------------------------------------------------------------
// a real PNG, drawn, so the fixture's dimensions and magic bytes are honest
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    pixels.copy(raw, y * (1 + width * 3) + 1, y * width * 3, (y + 1) * width * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function drawInvoicePage(width, height) {
  const px = Buffer.alloc(width * height * 3);
  const WHITE = [255, 255, 255];
  const INK = [15, 23, 42];
  const SIDEBAR = [241, 245, 249];
  const BORDER = [226, 232, 240];
  const TEXT = [51, 65, 85];
  const MUTED = [148, 163, 184];
  const ACCENT = [37, 99, 235];

  const rect = (x0, y0, w, h, colour) => {
    for (let y = y0; y < y0 + h && y < height; y += 1) {
      for (let x = x0; x < x0 + w && x < width; x += 1) {
        if (x < 0 || y < 0) continue;
        const i = (y * width + x) * 3;
        px[i] = colour[0];
        px[i + 1] = colour[1];
        px[i + 2] = colour[2];
      }
    }
  };

  rect(0, 0, width, height, WHITE);
  rect(0, 0, width, 48, INK); // top bar
  rect(16, 18, 120, 12, [226, 232, 240]); // product mark
  rect(width - 180, 18, 60, 12, [71, 85, 105]);
  rect(width - 100, 18, 24, 12, [71, 85, 105]);
  rect(0, 48, 180, height - 48, SIDEBAR); // sidebar
  for (let i = 0; i < 6; i += 1) rect(24, 88 + i * 34, i === 2 ? 118 : 96, 10, i === 2 ? ACCENT : MUTED);

  rect(220, 84, 220, 16, INK); // page title
  rect(220, 112, 300, 9, MUTED); // subtitle

  // filter bar + the accent chip that is the change under review
  rect(220, 148, 150, 30, WHITE);
  rect(220, 148, 150, 30, BORDER);
  rect(222, 150, 146, 26, WHITE);
  rect(234, 160, 70, 7, TEXT);
  rect(392, 148, 84, 30, ACCENT);
  rect(404, 160, 58, 7, WHITE);

  // table
  rect(220, 204, width - 260, 28, [248, 250, 252]);
  for (let c = 0; c < 4; c += 1) rect(240 + c * 150, 214, 68, 8, MUTED);
  for (let r = 0; r < 7; r += 1) {
    const y = 236 + r * 40;
    if (r % 2 === 1) rect(220, y, width - 260, 40, [248, 250, 252]);
    rect(220, y + 39, width - 260, 1, BORDER);
    rect(240, y + 15, 90, 9, TEXT);
    rect(390, y + 15, 70, 9, MUTED);
    rect(540, y + 15, 60, 9, MUTED);
    rect(690, y + 11, 54, 16, [220, 252, 231]);
    if (r === 2) rect(840, y + 11, 54, 16, ACCENT);
  }

  return encodePng(width, height, px);
}

// ---------------------------------------------------------------------------
// the diff under review — diffStat is hardcoded from this text, not computed,
// so a counting bug in the gate cannot agree with a counting bug here
// ---------------------------------------------------------------------------

const DIFF = `diff --git a/src/pages/Invoices.tsx b/src/pages/Invoices.tsx
index 1111111..2222222 100644
--- a/src/pages/Invoices.tsx
+++ b/src/pages/Invoices.tsx
@@ -10,6 +10,12 @@ export function Invoices() {
   const [rows, setRows] = useState<Invoice[]>([]);
+  const [status, setStatus] = useState<Status>("all");
+  const visible = rows.filter((row) =>
+    status === "all" ? true : row.status === status,
+  );
   return (
-    <Table rows={rows} />
+    <StatusFilter value={status} onChange={setStatus} />
+    <Table rows={visible} />
   );
 }
diff --git a/src/api/invoices.ts b/src/api/invoices.ts
index 3333333..4444444 100644
--- a/src/api/invoices.ts
+++ b/src/api/invoices.ts
@@ -1,4 +1,5 @@
 export async function listInvoices() {
+  // status filtering happens client-side; the endpoint is unchanged
   const res = await fetch("/api/invoices");
   return res.json();
 }
`;

const DIFF_STAT = { files: 2, insertions: 7, deletions: 1 };
const PATHS = ["src/pages/Invoices.tsx", "src/api/invoices.ts"];

// ---------------------------------------------------------------------------

const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const png = drawInvoicePage(640, 360);
const pngSha = sha(png);
const diffSha = sha(Buffer.from(DIFF, "utf8"));

function record() {
  return {
    schemaVersion: "1.0.0",
    run: "2026-12-10-invoices-status-filter",
    change: {
      kind: "ui",
      summary: "Invoices list gains a status filter and a saved-view chip.",
      diffStat: { ...DIFF_STAT },
      paths: [...PATHS],
      artifact: { path: "artifact.diff", sha256: diffSha },
    },
    preview: {
      url: URL_UNDER_TEST,
      servedBy: "npm run dev -- --host 127.0.0.1 --port 8791",
      servedAt: SERVED_AT,
      statusCode: 200,
      buildId: "vite-20261210-0010",
      dataSource: "fixtures",
      envFile: ".env.preview",
    },
    screenshot: {
      path: "raw/invoices-status-filter.png",
      sha256: pngSha,
      width: 640,
      height: 360,
      capturedAt: CAPTURED_AT,
      tool: "playwright",
    },
    review: {
      clickPath: [
        "open /invoices",
        "click the Status control and choose Paid",
        "confirm the row count drops and the chip shows Paid",
      ],
      acceptanceCriteria: [
        { criterion: "filtering by Paid shows only paid invoices", result: "met" },
        { criterion: "the chip is keyboard reachable and its label is announced", result: "met" },
      ],
      knownGaps: ["CSV export still ignores the active filter"],
    },
    approval: {
      status: "approved",
      approver: { name: "Maria Santos", account: "maria.santos@example.com" },
      decidedAt: DECIDED_AT,
      quote: "Approved — ship it.",
      artifactHash: diffSha,
      scope: ["invoices list status filter", "saved-view chip"],
      notCovered: ["CSV export"],
    },
  };
}

function emit(dir, mutate, intendedCode) {
  const target = resolve(HERE, dir);
  mkdirSync(resolve(target, "raw"), { recursive: true });
  const rec = record();
  if (mutate) mutate(rec);
  rec._fixture = { intendedCode, note: "generated by make-fixtures.mjs — not a template" };
  writeFileSync(resolve(target, "artifact.diff"), DIFF);
  writeFileSync(resolve(target, "raw", "invoices-status-filter.png"), png);
  writeFileSync(resolve(target, "PREVIEW.json"), `${JSON.stringify(rec, null, 2)}\n`);
}

emit("pass", null, "PASS");

emit(
  "fail-no-url",
  (r) => {
    delete r.preview.url;
  },
  "E_FIELD",
);

emit(
  "fail-approval-unnamed",
  (r) => {
    r.approval.approver.name = "owner";
  },
  "E_APPROVAL_NAME",
);

emit(
  "fail-screenshot-missing",
  (r) => {
    r.screenshot.path = "raw/not-captured.png";
  },
  "E_SCREENSHOT_MISSING",
);

emit(
  "fail-silent-approval",
  (r) => {
    r.approval.quote = "looks nice, thanks";
  },
  "E_APPROVAL_QUOTE",
);

emit(
  "fail-screenshot-hash",
  (r) => {
    r.screenshot.sha256 = "f".repeat(64);
  },
  "E_SCREENSHOT_HASH",
);

emit(
  "fail-artifact-drift",
  (r) => {
    r.approval.artifactHash = "a".repeat(64);
  },
  "E_ARTIFACT_DRIFT",
);

emit(
  "fail-lan-url",
  (r) => {
    r.preview.url = `http://0.0.0.0:8791/invoices`;
  },
  "E_URL_LAN",
);

emit(
  "fail-production-data",
  (r) => {
    r.preview.dataSource = "production";
  },
  "E_PRODUCTION_DATA",
);

emit(
  "fail-pending-ship",
  (r) => {
    r.approval = {
      status: "pending",
      approver: { name: "" },
      decidedAt: "",
      quote: "",
      artifactHash: "",
      scope: [],
      notCovered: [],
    };
  },
  "E_APPROVAL_MISSING",
);

console.log(`fixtures written: 1 pass, 9 fail`);
console.log(`screenshot ${png.length} bytes sha256 ${pngSha.slice(0, 12)}…  diff sha256 ${diffSha.slice(0, 12)}…`);
