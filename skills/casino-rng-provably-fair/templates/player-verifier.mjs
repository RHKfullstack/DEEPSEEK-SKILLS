#!/usr/bin/env node
// Player-runnable verifier for the canonical commit-reveal scheme.
//
// Copy this file into the game repository, for example fairness/verify.mjs.
// It has no dependencies, performs no network calls and does not import any
// server code. It is an independent implementation: run it against the
// published test vectors and against a revealed round.
//
// Usage:
//   node fairness/verify.mjs --vectors rng/test-vectors.json
//   node fairness/verify.mjs --witness rng/round-witness.json
//
// Exit codes: 0 pass, 1 mismatch, 2 usage or unsupported scheme.

import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const ALGORITHM = "hmac_sha256_uniform_mod_v1";
const MAX_UINT32 = 2 ** 32;
const HEX64 = /^[0-9a-f]{64}$/;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error("ERROR: cannot read JSON " + path + " (" + error.message + ")");
    process.exit(2);
  }
}

function sha256AsciiHex(text) {
  return createHash("sha256").update(Buffer.from(text, "ascii")).digest("hex");
}

function digestWords(serverSeedHex, clientSeed, nonce) {
  const message = Buffer.concat([
    Buffer.from(clientSeed, "utf8"),
    Buffer.from(":" + nonce, "ascii"),
  ]);
  const digest = createHmac("sha256", Buffer.from(serverSeedHex, "ascii"))
    .update(message)
    .digest();
  const words = [];
  for (let offset = 0; offset < 32; offset += 4) {
    words.push(digest.readUInt32BE(offset));
  }
  return words;
}

function uniformOutcome(serverSeedHex, clientSeed, nonce, range) {
  const limit = MAX_UINT32 - (MAX_UINT32 % range);
  for (const word of digestWords(serverSeedHex, clientSeed, nonce)) {
    if (word < limit) {
      return word % range;
    }
  }
  throw new Error("mapping exhausted: the range rejected all 8 words");
}

function requireFields(object, fields, label) {
  for (const field of fields) {
    if (!(field in object)) {
      console.error("FAIL: " + label + " is missing '" + field + "'");
      process.exit(1);
    }
  }
}

function checkSeed(seed, label) {
  if (typeof seed !== "string" || !HEX64.test(seed)) {
    console.error("FAIL: " + label + " server_seed must be 64 lowercase hex characters");
    process.exit(1);
  }
}

function verifyVectors(path) {
  const doc = readJson(path);
  requireFields(doc, ["schema", "algorithm", "range", "vectors"], "vectors file");
  if (doc.algorithm !== ALGORITHM) {
    console.error("ERROR: scheme " + doc.algorithm + " is not " + ALGORITHM);
    process.exit(2);
  }
  if (!Number.isInteger(doc.range) || doc.range < 2 || doc.range > MAX_UINT32) {
    console.error("FAIL: range must be an integer in [2, 2^32]");
    process.exit(1);
  }
  if (!Array.isArray(doc.vectors) || doc.vectors.length < 3) {
    console.error("FAIL: at least 3 vectors are required");
    process.exit(1);
  }
  console.log("scheme: " + doc.algorithm + " range=" + doc.range);
  let failures = 0;
  doc.vectors.forEach((vector, index) => {
    const label = "vector[" + index + "]";
    requireFields(vector, ["server_seed", "client_seed", "nonce", "outcome"], label);
    checkSeed(vector.server_seed, label);
    if (!Number.isInteger(vector.nonce) || vector.nonce < 0) {
      console.error("FAIL: " + label + " nonce must be an integer >= 0");
      process.exit(1);
    }
    let computed;
    try {
      computed = uniformOutcome(vector.server_seed, vector.client_seed, vector.nonce, doc.range);
    } catch (error) {
      console.error("FAIL: " + label + " " + error.message);
      process.exit(1);
    }
    if (computed !== vector.outcome) {
      failures += 1;
      console.error(
        "FAIL: " + label + " published outcome " + vector.outcome
        + ", recomputed " + computed
      );
    } else {
      console.log("PASS: " + label + " outcome=" + computed);
    }
  });
  if (failures > 0) {
    console.error("RESULT: FAIL (" + failures + "/" + doc.vectors.length + " vectors)");
    process.exit(1);
  }
  console.log("RESULT: PASS (" + doc.vectors.length + "/" + doc.vectors.length + " vectors)");
}

function verifyWitness(path) {
  const doc = readJson(path);
  requireFields(
    doc,
    ["schema", "algorithm", "server_seed", "server_seed_commitment",
      "client_seed", "nonce", "range", "outcome"],
    "witness"
  );
  if (doc.algorithm !== ALGORITHM) {
    console.error("ERROR: scheme " + doc.algorithm + " is not " + ALGORITHM);
    process.exit(2);
  }
  checkSeed(doc.server_seed, "witness");
  if (!Number.isInteger(doc.nonce) || doc.nonce < 0) {
    console.error("FAIL: nonce must be an integer >= 0");
    process.exit(1);
  }
  if (!Number.isInteger(doc.range) || doc.range < 2 || doc.range > MAX_UINT32) {
    console.error("FAIL: range must be an integer in [2, 2^32]");
    process.exit(1);
  }
  const commitment = sha256AsciiHex(doc.server_seed);
  if (commitment !== doc.server_seed_commitment) {
    console.error(
      "FAIL: commitment mismatch: published " + doc.server_seed_commitment
      + ", sha256(ascii seed) " + commitment
    );
    process.exit(1);
  }
  console.log("PASS: commitment " + commitment);
  const computed = uniformOutcome(doc.server_seed, doc.client_seed, doc.nonce, doc.range);
  if (computed !== doc.outcome) {
    console.error(
      "FAIL: outcome mismatch: claimed " + doc.outcome + ", recomputed " + computed
    );
    process.exit(1);
  }
  console.log("PASS: outcome " + computed + " for client_seed=" + JSON.stringify(doc.client_seed)
    + " nonce=" + doc.nonce);
  const stamps = ["commitment_published_at", "bet_placed_at", "revealed_at"];
  if (stamps.every((key) => key in doc)) {
    const [published, bet, revealed] = stamps.map((key) => Date.parse(doc[key]));
    if ([published, bet, revealed].some((value) => Number.isNaN(value))) {
      console.error("FAIL: timestamps must be ISO-8601 with Z or an explicit offset");
      process.exit(1);
    }
    if (published > bet || revealed < bet) {
      console.error("FAIL: declared lifecycle order is invalid (commit before bet, reveal after bet)");
      process.exit(1);
    }
    console.log("PASS: declared lifecycle order (commit <= bet <= reveal; timestamps are self-reported)");
  }
  console.log("RESULT: PASS (round reproduced)");
}

function main(argv) {
  const vectorsIndex = argv.indexOf("--vectors");
  const witnessIndex = argv.indexOf("--witness");
  if (vectorsIndex !== -1 && argv[vectorsIndex + 1]) {
    verifyVectors(argv[vectorsIndex + 1]);
    return;
  }
  if (witnessIndex !== -1 && argv[witnessIndex + 1]) {
    verifyWitness(argv[witnessIndex + 1]);
    return;
  }
  console.error("usage: node player-verifier.mjs --vectors <path> | --witness <path>");
  process.exit(2);
}

main(process.argv.slice(2));
