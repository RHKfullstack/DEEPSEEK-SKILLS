#!/usr/bin/env python3
"""Mechanical gate for casino commit-reveal provable fairness.

Reference implementation of the canonical derivation shipped by the skill
`casino-rng-provably-fair`. It refuses placeholder contracts, recomputes
commitments and outcomes, checks published vectors, and validates the
statistical report without trusting the values typed into it.

Exit codes: 0 = gate passed, 1 = gate failed, 2 = usage / IO / parse error.
"""

import argparse
import hashlib
import hmac
import json
import math
import os
import re
import subprocess
import sys
from datetime import datetime

SCHEMA_CONTRACT = "casino-rng-contract/1"
SCHEMA_WITNESS = "casino-rng-round/1"
SCHEMA_VECTORS = "casino-rng-vectors/1"
SCHEMA_STATISTICS = "casino-rng-statistics/1"
ALGORITHM = "hmac_sha256_uniform_mod_v1"
MAX_UINT32 = 2 ** 32
HEX64 = re.compile(r"^[0-9a-f]{64}$")
PLACEHOLDER_WORDS = {"todo", "tbd", "unknown", "n/a", "na", "?", "??", "xxx", "..."}
PLACEHOLDER_PATTERN = re.compile(
    r"\b(todo|tbd|to be decided|to be determined|replace me|fill me)\b"
)

CSPRNG_MARKERS = (
    "crypto.randombytes",
    "crypto.randomfillsync",
    "crypto.getrandomvalues",
    "crypto.randomint",
    "random_bytes",
    "random_int",
    "securerandom",
    "secure_random",
    "os.urandom",
    "secrets.token_bytes",
    "getrandom",
    "/dev/urandom",
    "rand_bytes",
    "openssl rand",
    "cryptgenrandom",
)
CSPRNG_DENY = (
    "math.random",
    "numpy.random",
    "mt_rand",
    "srand(",
    "new random(",
    "random.random",
)

REQUIRED_TESTS = {
    "chi_square_uniform": "chi2",
    "runs": "normal",
    "serial_correlation": "normal",
    "poker": "chi2",
    "gap": "chi2",
    "monobit": "normal",
}

CONTRACT_KEYS = (
    "schema",
    "game",
    "algorithm",
    "csprng",
    "server_seed_bytes",
    "seed_encoding",
    "commitment",
    "mapping",
    "range",
    "hmac",
    "nonce",
    "reveal",
    "rotation",
    "logging",
    "verification",
    "analysis_plan",
)


class UsageError(Exception):
    """Raised when the gate cannot read or parse its input (exit code 2)."""


def is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def is_placeholder(value):
    text = value.strip()
    if not text:
        return True
    if text.lower() in PLACEHOLDER_WORDS:
        return True
    if text.startswith("<") and text.endswith(">"):
        return True
    return bool(PLACEHOLDER_PATTERN.search(text.lower()))


def walk_strings(node, path):
    if isinstance(node, str):
        yield path, node
    elif isinstance(node, dict):
        for key, value in node.items():
            yield from walk_strings(value, path + "." + str(key) if path else str(key))
    elif isinstance(node, list):
        for index, value in enumerate(node):
            yield from walk_strings(value, path + "[" + str(index) + "]")


def load_json(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError:
        raise UsageError("missing file: " + path)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise UsageError("not valid UTF-8 JSON: " + path + " (" + str(error) + ")")
    except OSError as error:
        raise UsageError("cannot read " + path + " (" + str(error) + ")")


def sha256_ascii(text):
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def hmac_words(server_seed_hex, client_seed, nonce):
    message = client_seed.encode("utf-8") + b":" + str(nonce).encode("ascii")
    digest = hmac.new(
        server_seed_hex.encode("ascii"), message, hashlib.sha256
    ).digest()
    return [int.from_bytes(digest[offset:offset + 4], "big") for offset in range(0, 32, 4)]


def uniform_outcome(server_seed_hex, client_seed, nonce, rng_range):
    limit = MAX_UINT32 - (MAX_UINT32 % rng_range)
    for word in hmac_words(server_seed_hex, client_seed, nonce):
        if word < limit:
            return word % rng_range
    raise ValueError(
        "mapping exhausted: range " + str(rng_range) + " rejected all 8 words; "
        "the protocol is defective, this is not a retry case"
    )


def gammaincc(shape, x):
    """Regularized upper incomplete gamma Q(shape, x) (Numerical Recipes)."""
    if x <= 0:
        return 1.0
    if x < shape + 1.0:
        term = 1.0 / shape
        total = term
        step = shape
        for _ in range(1000):
            step += 1.0
            term *= x / step
            total += term
            if abs(term) < abs(total) * 1e-15:
                break
        return 1.0 - total * math.exp(-x + shape * math.log(x) - math.lgamma(shape))
    tiny = 1e-300
    b = x + 1.0 - shape
    c = 1.0 / tiny
    d = 1.0 / b
    h = d
    for index in range(1, 1000):
        an = -index * (index - shape)
        b += 2.0
        d = an * d + b
        if abs(d) < tiny:
            d = tiny
        c = b + an / c
        if abs(c) < tiny:
            c = tiny
        d = 1.0 / d
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 1e-15:
            break
    return math.exp(-x + shape * math.log(x) - math.lgamma(shape)) * h


def chi2_p_value(statistic, df):
    return gammaincc(df / 2.0, statistic / 2.0)


def normal_p_value(z):
    return math.erfc(abs(z) / math.sqrt(2.0))


def parse_iso(text):
    if not isinstance(text, str) or not text.strip():
        raise ValueError("timestamp must be a non-empty ISO-8601 string")
    return datetime.fromisoformat(text.strip().replace("Z", "+00:00"))


def validate_contract(doc, root):
    problems = []
    if not isinstance(doc, dict):
        return ["contract: top-level JSON must be an object"]
    for key in CONTRACT_KEYS:
        if key not in doc:
            problems.append("contract: missing key '" + key + "'")
    for path, value in walk_strings(doc, ""):
        if is_placeholder(value):
            problems.append("contract: field " + path + " is a placeholder: " + repr(value))

    if doc.get("schema") != SCHEMA_CONTRACT:
        problems.append("contract: schema must be " + repr(SCHEMA_CONTRACT))

    algorithm = doc.get("algorithm")
    if not isinstance(algorithm, str) or not algorithm:
        problems.append("contract: algorithm missing")
    elif algorithm != ALGORITHM:
        if not algorithm.startswith("custom:"):
            problems.append(
                "contract: algorithm must be " + repr(ALGORITHM)
                + " or custom:<name>, got " + repr(algorithm)
            )
        else:
            spec = doc.get("custom_spec")
            if not isinstance(spec, str) or is_placeholder(spec):
                problems.append(
                    "contract: custom scheme needs a non-placeholder custom_spec "
                    "(the exact derivation, owned by the game math pack)"
                )

    csprng = doc.get("csprng")
    if not isinstance(csprng, str) or not csprng.strip():
        problems.append("contract: csprng must name the exact CSPRNG call")
    else:
        lowered = csprng.lower()
        if any(bad in lowered for bad in CSPRNG_DENY):
            problems.append("contract: csprng names a non-cryptographic source: " + repr(csprng))
        elif not any(marker in lowered for marker in CSPRNG_MARKERS):
            problems.append(
                "contract: csprng '" + csprng + "' is not a recognised CSPRNG call; "
                "name the exact crypto API (see templates/randomness-contract.json)"
            )

    seed_bytes = doc.get("server_seed_bytes")
    if not is_int(seed_bytes) or seed_bytes < 16:
        problems.append("contract: server_seed_bytes must be an integer >= 16 (128 bits)")

    if doc.get("seed_encoding") != "lowercase_hex":
        problems.append("contract: seed_encoding must be 'lowercase_hex'")

    commitment = doc.get("commitment")
    if not isinstance(commitment, dict):
        problems.append("contract: commitment must be an object")
    else:
        if commitment.get("algorithm") != "sha256":
            problems.append("contract: commitment.algorithm must be 'sha256'")
        if commitment.get("input") != "ascii_hex_seed":
            problems.append(
                "contract: commitment.input must be 'ascii_hex_seed' "
                "(sha256 over the ASCII bytes of the 64-char hex seed)"
            )

    if doc.get("mapping") != "rejection_sampling":
        problems.append("contract: mapping must be 'rejection_sampling'")

    rng_range = doc.get("range")
    if not is_int(rng_range) or not 2 <= rng_range <= MAX_UINT32:
        problems.append("contract: range must be an integer in [2, 2^32]")

    hmac_doc = doc.get("hmac")
    if not isinstance(hmac_doc, dict):
        problems.append("contract: hmac must be an object")
    else:
        if hmac_doc.get("algorithm") != "sha256":
            problems.append("contract: hmac.algorithm must be 'sha256'")
        message = hmac_doc.get("message")
        if message != "utf8(client_seed) + ':' + decimal(nonce)":
            problems.append(
                "contract: hmac.message must be exactly "
                "\"utf8(client_seed) + ':' + decimal(nonce)\""
            )

    nonce = doc.get("nonce")
    if not isinstance(nonce, dict):
        problems.append("contract: nonce must be an object")
    else:
        if not is_int(nonce.get("start")) or nonce.get("start") < 0:
            problems.append("contract: nonce.start must be an integer >= 0")
        if not isinstance(nonce.get("unique"), str) or is_placeholder(nonce.get("unique")):
            problems.append("contract: nonce.unique must state the enforcement mechanism")

    verification = doc.get("verification")
    if not isinstance(verification, dict):
        problems.append("contract: verification must be an object")
    else:
        verifier_path = verification.get("verifier_path")
        command = verification.get("command")
        if not isinstance(verifier_path, str) or is_placeholder(verifier_path):
            problems.append("contract: verification.verifier_path must name the shipped verifier")
        elif not os.path.isfile(os.path.join(root, verifier_path)):
            problems.append(
                "contract: verifier file not found: " + os.path.join(root, verifier_path)
            )
        if not isinstance(command, list) or not command or not all(
            isinstance(part, str) and part for part in command
        ):
            problems.append(
                "contract: verification.command must be a non-empty argv list "
                "(use {vectors} where the vectors path goes)"
            )
        elif isinstance(algorithm, str) and algorithm.startswith("custom:"):
            if "{vectors}" not in " ".join(command):
                problems.append(
                    "contract: a custom scheme needs {vectors} in verification.command "
                    "so the gate can run the player verifier against the published vectors"
                )

    plan = doc.get("analysis_plan")
    if not isinstance(plan, dict):
        problems.append("contract: analysis_plan must be an object")
    else:
        if not is_int(plan.get("n_min")) or plan.get("n_min") < 1:
            problems.append("contract: analysis_plan.n_min must be a positive integer")
        alpha = plan.get("alpha")
        if not is_number(alpha) or not 0.0 < alpha < 0.5:
            problems.append("contract: analysis_plan.alpha must be a number in (0, 0.5)")
        if not isinstance(plan.get("basis"), str) or is_placeholder(plan.get("basis")):
            problems.append(
                "contract: analysis_plan.basis must record where alpha/n come from "
                "(lab engagement, instrument, or acceptance criteria) -- not a guess"
            )
    return problems


def validate_witness(doc, contract, root):
    problems = []
    notes = []
    if not isinstance(doc, dict):
        return ["witness: top-level JSON must be an object"], notes
    for key in ("schema", "algorithm", "server_seed", "server_seed_commitment",
                "client_seed", "nonce", "range", "outcome",
                "commitment_published_at", "bet_placed_at", "revealed_at"):
        if key not in doc:
            problems.append("witness: missing key '" + key + "'")
    if doc.get("schema") != SCHEMA_WITNESS:
        problems.append("witness: schema must be " + repr(SCHEMA_WITNESS))

    expected_algorithm = contract.get("algorithm") if contract else ALGORITHM
    if doc.get("algorithm") != expected_algorithm:
        problems.append(
            "witness: algorithm " + repr(doc.get("algorithm"))
            + " does not match contract " + repr(expected_algorithm)
        )

    server_seed = doc.get("server_seed")
    if not isinstance(server_seed, str) or not HEX64.match(server_seed):
        problems.append("witness: server_seed must be 64 lowercase hex characters")
        server_seed = None
    if server_seed is not None and contract:
        expected_bytes = contract.get("server_seed_bytes")
        if is_int(expected_bytes) and len(server_seed) // 2 != expected_bytes:
            problems.append(
                "witness: server_seed is " + str(len(server_seed) // 2)
                + " bytes, contract says " + str(expected_bytes)
            )

    commitment = doc.get("server_seed_commitment")
    if not isinstance(commitment, str) or not HEX64.match(commitment):
        problems.append("witness: server_seed_commitment must be 64 lowercase hex characters")
    elif server_seed is not None:
        recomputed = sha256_ascii(server_seed)
        if recomputed != commitment:
            problems.append(
                "witness: commitment mismatch: published " + commitment
                + " but sha256(ascii seed) is " + recomputed
            )

    client_seed = doc.get("client_seed")
    if not isinstance(client_seed, str) or is_placeholder(client_seed):
        problems.append("witness: client_seed must be the player-supplied string")

    nonce = doc.get("nonce")
    if not is_int(nonce) or nonce < 0:
        problems.append("witness: nonce must be an integer >= 0")
    elif contract and isinstance(contract.get("nonce"), dict):
        start = contract["nonce"].get("start")
        if is_int(start) and nonce < start:
            problems.append(
                "witness: nonce " + str(nonce) + " is below contract nonce.start " + str(start)
            )

    rng_range = doc.get("range")
    if not is_int(rng_range) or not 2 <= rng_range <= MAX_UINT32:
        problems.append("witness: range must be an integer in [2, 2^32]")
    if contract and is_int(rng_range) and is_int(contract.get("range")):
        if rng_range != contract.get("range"):
            problems.append(
                "witness: range " + str(rng_range)
                + " does not match contract " + str(contract.get("range"))
            )

    outcome = doc.get("outcome")
    if not is_int(outcome):
        problems.append("witness: outcome must be an integer")
    elif is_int(rng_range) and not 0 <= outcome < rng_range:
        problems.append("witness: outcome must be in [0, range)")

    if (
        server_seed is not None
        and isinstance(client_seed, str)
        and is_int(nonce)
        and is_int(rng_range)
        and not (contract and str(contract.get("algorithm", "")).startswith("custom:"))
    ):
        try:
            recomputed_outcome = uniform_outcome(server_seed, client_seed, nonce, rng_range)
        except ValueError as error:
            problems.append("witness: " + str(error))
        else:
            if is_int(outcome) and outcome != recomputed_outcome:
                problems.append(
                    "witness: outcome mismatch: claimed " + str(outcome)
                    + ", recomputed " + str(recomputed_outcome)
                )
    elif contract and str(contract.get("algorithm", "")).startswith("custom:"):
        notes.append(
            "witness: custom scheme -- outcome not recomputed here; "
            "the project verifier must be run against the vectors"
        )

    stamps = {}
    for key in ("commitment_published_at", "bet_placed_at", "revealed_at"):
        try:
            stamps[key] = parse_iso(doc.get(key))
        except (ValueError, TypeError) as error:
            problems.append("witness: " + key + ": " + str(error))
    if all(key in stamps for key in ("commitment_published_at", "bet_placed_at")):
        try:
            if stamps["commitment_published_at"] > stamps["bet_placed_at"]:
                problems.append(
                    "witness: commitment was published after the bet was placed "
                    "(declared order; timestamps are self-reported)"
                )
        except TypeError:
            problems.append("witness: timestamps must all carry Z or an explicit UTC offset")
    if all(key in stamps for key in ("bet_placed_at", "revealed_at")):
        try:
            if stamps["revealed_at"] < stamps["bet_placed_at"]:
                problems.append("witness: seed revealed before the bet was placed (declared order)")
        except TypeError:
            problems.append("witness: timestamps must all carry Z or an explicit UTC offset")

    return problems, notes


def validate_vectors(doc, contract, root, run_verifier, vectors_path):
    problems = []
    notes = []
    if not isinstance(doc, dict):
        return ["vectors: top-level JSON must be an object"], notes
    if doc.get("schema") != SCHEMA_VECTORS:
        problems.append("vectors: schema must be " + repr(SCHEMA_VECTORS))

    expected_algorithm = contract.get("algorithm") if contract else ALGORITHM
    algorithm = doc.get("algorithm")
    if algorithm != expected_algorithm:
        problems.append(
            "vectors: algorithm " + repr(algorithm)
            + " does not match contract " + repr(expected_algorithm)
        )

    rng_range = doc.get("range")
    if not is_int(rng_range) or not 2 <= rng_range <= MAX_UINT32:
        problems.append("vectors: range must be an integer in [2, 2^32]")
        rng_range = None
    if contract and is_int(rng_range) and is_int(contract.get("range")):
        if rng_range != contract.get("range"):
            problems.append(
                "vectors: range " + str(rng_range)
                + " does not match contract " + str(contract.get("range"))
            )

    vectors = doc.get("vectors")
    if not isinstance(vectors, list) or len(vectors) < 3:
        problems.append("vectors: at least 3 published vectors are required")
        return problems, notes

    is_custom = bool(contract) and str(expected_algorithm).startswith("custom:")
    seen = set()
    for index, vector in enumerate(vectors):
        label = "vectors[" + str(index) + "]"
        if not isinstance(vector, dict):
            problems.append(label + ": must be an object")
            continue
        for key in ("server_seed", "client_seed", "nonce", "outcome"):
            if key not in vector:
                problems.append(label + ": missing key '" + key + "'")
        server_seed = vector.get("server_seed")
        client_seed = vector.get("client_seed")
        nonce = vector.get("nonce")
        outcome = vector.get("outcome")
        if not isinstance(server_seed, str) or not HEX64.match(server_seed):
            problems.append(label + ": server_seed must be 64 lowercase hex characters")
            continue
        if not isinstance(client_seed, str) or is_placeholder(client_seed):
            problems.append(label + ": client_seed must be a non-placeholder string")
            continue
        if not is_int(nonce) or nonce < 0:
            problems.append(label + ": nonce must be an integer >= 0")
            continue
        triple = (server_seed, client_seed, nonce)
        if triple in seen:
            problems.append(label + ": duplicate (server_seed, client_seed, nonce); "
                            "a repeated triple is not independent evidence")
        seen.add(triple)
        if is_custom:
            continue
        if not is_int(outcome):
            problems.append(label + ": outcome must be an integer")
            continue
        if rng_range is not None and not 0 <= outcome < rng_range:
            problems.append(label + ": outcome must be in [0, range)")
            continue
        try:
            recomputed = uniform_outcome(server_seed, client_seed, nonce, rng_range)
        except ValueError as error:
            problems.append(label + ": " + str(error))
            continue
        if outcome != recomputed:
            problems.append(
                label + ": outcome mismatch: published " + str(outcome)
                + ", recomputed " + str(recomputed)
            )

    if is_custom:
        if not run_verifier:
            notes.append("vectors: custom scheme -- run with --run-verifier to execute the project verifier")
        else:
            command = (contract.get("verification") or {}).get("command")
            if isinstance(command, list) and all(isinstance(part, str) for part in command):
                problems.extend(run_project_verifier(command, root, vectors_path))
            else:
                problems.append("vectors: contract has no usable verification.command")
    return problems, notes


def run_project_verifier(command, root, vectors_path):
    problems = []
    if not command:
        return ["vectors: contract verification.command is empty"]
    resolved = [
        part.replace("{vectors}", os.path.abspath(vectors_path)).replace(
            "{root}", os.path.abspath(root)
        )
        for part in command
    ]
    try:
        completed = subprocess.run(
            resolved,
            cwd=root,
            capture_output=True,
            text=True,
            timeout=120,
        )
    except FileNotFoundError:
        return ["vectors: verifier command not found: " + repr(resolved[0])]
    except subprocess.TimeoutExpired:
        return ["vectors: verifier timed out after 120s"]
    except OSError as error:
        return ["vectors: verifier could not start (" + str(error) + ")"]
    if completed.returncode != 0:
        tail = (completed.stderr or completed.stdout or "").strip().splitlines()[-5:]
        problems.append(
            "vectors: project verifier exited " + str(completed.returncode)
            + " on the published vectors; last output: " + " | ".join(tail)
        )
    return problems


def validate_statistics(doc, contract):
    problems = []
    if not isinstance(doc, dict):
        return ["statistics: top-level JSON must be an object"]
    if doc.get("schema") != SCHEMA_STATISTICS:
        problems.append("statistics: schema must be " + repr(SCHEMA_STATISTICS))

    stream = doc.get("stream")
    if not isinstance(stream, dict):
        return problems + ["statistics: stream must be an object"]
    n_words = stream.get("n_words")
    rng_range = stream.get("range")
    alpha = stream.get("alpha")
    if not is_int(n_words) or n_words < 1:
        problems.append("statistics: stream.n_words must be a positive integer")
    if not is_int(rng_range) or not 2 <= rng_range <= MAX_UINT32:
        problems.append("statistics: stream.range must be an integer in [2, 2^32]")
    if not is_number(alpha) or not 0.0 < alpha < 0.5:
        problems.append("statistics: stream.alpha must be a number in (0, 0.5)")
    if not isinstance(stream.get("alpha_basis"), str) or is_placeholder(stream.get("alpha_basis")):
        problems.append("statistics: stream.alpha_basis must record where alpha/n come from")
    digest = stream.get("sha256")
    if not isinstance(digest, str) or not HEX64.match(digest):
        problems.append("statistics: stream.sha256 must be the 64-char digest of the analysed stream")
    if contract:
        if is_int(rng_range) and is_int(contract.get("range")) and rng_range != contract.get("range"):
            problems.append(
                "statistics: stream.range " + str(rng_range)
                + " does not match contract " + str(contract.get("range"))
            )
        plan = contract.get("analysis_plan")
        if not isinstance(plan, dict):
            plan = {}
        if is_number(alpha) and is_number(plan.get("alpha")) and abs(alpha - plan["alpha"]) > 1e-12:
            problems.append(
                "statistics: alpha " + str(alpha)
                + " does not match contract analysis_plan.alpha " + str(plan["alpha"])
            )
        if is_int(n_words) and is_int(plan.get("n_min")) and n_words < plan["n_min"]:
            problems.append(
                "statistics: " + str(n_words) + " words analysed, contract requires at least "
                + str(plan["n_min"])
            )
    if is_int(n_words) and is_int(rng_range) and n_words < 5 * rng_range:
        problems.append(
            "statistics: " + str(n_words) + " words for range " + str(rng_range)
            + " leaves expected cells below 5; the test is not meaningful at this n"
        )

    analysis = doc.get("analysis")
    if not isinstance(analysis, dict):
        problems.append("statistics: analysis must be an object")
    else:
        if analysis.get("predeclared") is not True:
            problems.append("statistics: analysis.predeclared must be true")
        if analysis.get("runs") != 1:
            problems.append(
                "statistics: analysis.runs must be exactly 1; retesting to pass is p-hacking"
            )
        if analysis.get("retests") != 0:
            problems.append("statistics: analysis.retests must be 0")

    tests = doc.get("tests")
    if not isinstance(tests, list):
        return problems + ["statistics: tests must be a list"]
    by_name = {}
    for index, test in enumerate(tests):
        label = "statistics.tests[" + str(index) + "]"
        if not isinstance(test, dict):
            problems.append(label + ": must be an object")
            continue
        name = test.get("name")
        if not isinstance(name, str):
            problems.append(label + ": name must be a string")
            continue
        if name not in REQUIRED_TESTS:
            problems.append(label + ": unknown test name " + repr(name))
        if name in by_name:
            problems.append(label + ": duplicate test " + repr(name))
        by_name[name] = test
        family = test.get("family")
        if REQUIRED_TESTS.get(name) != family:
            problems.append(
                label + ": family " + repr(family)
                + " does not match " + repr(REQUIRED_TESTS.get(name)) + " for " + repr(name)
            )
        statistic = test.get("statistic")
        if not is_number(statistic):
            problems.append(label + ": statistic must be numeric")
            continue
        report_p = test.get("p_value")
        if not is_number(report_p) or not 0.0 <= report_p <= 1.0:
            problems.append(label + ": p_value must be numeric in [0, 1]")
            continue
        verdict = test.get("verdict")
        if verdict not in ("pass", "fail"):
            problems.append(label + ": verdict must be 'pass' or 'fail'")
        if family == "chi2":
            df = test.get("df")
            if not is_int(df) or df < 1:
                problems.append(label + ": chi-square tests need an integer df >= 1")
                continue
            if statistic < 0:
                problems.append(label + ": chi-square statistic must be >= 0")
                continue
            recomputed_p = chi2_p_value(statistic, df)
        else:
            recomputed_p = normal_p_value(statistic)
        if abs(recomputed_p - report_p) > 1e-6:
            problems.append(
                label + ": reported p=" + repr(report_p)
                + " does not match statistic=" + repr(statistic)
                + " -> p=" + repr(round(recomputed_p, 9)) + " (fabricated p-value)"
            )
        if is_number(alpha):
            expected_verdict = "pass" if report_p >= alpha else "fail"
            if verdict != expected_verdict:
                problems.append(
                    label + ": verdict " + repr(verdict) + " contradicts p="
                    + repr(report_p) + " and alpha=" + repr(alpha)
                )

    missing = [name for name in REQUIRED_TESTS if name not in by_name]
    if missing:
        problems.append("statistics: missing required tests: " + ", ".join(sorted(missing)))

    verdict = doc.get("verdict")
    failed = [
        name for name, test in by_name.items()
        if isinstance(test, dict) and is_number(test.get("p_value"))
        and is_number(alpha) and test["p_value"] < alpha
    ]
    if verdict not in ("pass", "fail"):
        problems.append("statistics: overall verdict must be 'pass' or 'fail'")
    elif verdict == "pass" and failed:
        problems.append(
            "statistics: report says pass but these tests are below alpha: " + ", ".join(sorted(failed))
        )
    elif verdict == "fail":
        problems.append(
            "statistics: stream FAILED at alpha=" + str(alpha)
            + " (tests below alpha: " + (", ".join(sorted(failed)) or "see report") + ")"
        )
    return problems


def load_contract(path):
    if not path:
        return None
    return load_json(path)


def validate_paths(command, paths, root, contract, run_verifier):
    problems = []
    notes = []
    if command == "contract":
        problems.extend(validate_contract(load_json(paths[0]), root))
    elif command == "vectors":
        problems, notes = validate_vectors(
            load_json(paths[0]), contract, root, run_verifier, paths[0]
        )
    elif command == "witness":
        docs = []
        for path in paths:
            doc = load_json(path)
            docs.append((path, doc))
            found, found_notes = validate_witness(doc, contract, root)
            problems.extend(found)
            notes.extend(found_notes)
        triples = {}
        for path, doc in docs:
            if not isinstance(doc, dict):
                continue
            triple = (doc.get("server_seed"), doc.get("client_seed"), doc.get("nonce"))
            if not all(isinstance(part, (str, int, type(None))) for part in triple):
                continue
            if triple in triples:
                problems.append(
                    "witness: duplicate (server_seed, client_seed, nonce) in "
                    + path + " and " + triples[triple] + "; nonce reuse makes outcomes replayable"
                )
            triples[triple] = path
    elif command == "statistics":
        problems.extend(validate_statistics(load_json(paths[0]), contract))
    return problems, notes


def run_all(root):
    problems = []
    notes = []
    contract_path = os.path.join(root, "rng", "contract.json")
    contract = load_json(contract_path)
    if not isinstance(contract, dict):
        problems.append("contract: top-level JSON must be an object")
        contract = {}
    contract_problems = validate_contract(contract, root)
    problems.extend(contract_problems)

    vectors_path = os.path.join(root, "rng", "test-vectors.json")
    run_verifier = isinstance(contract, dict) and str(contract.get("algorithm", "")).startswith("custom:")
    vector_problems, vector_notes = validate_vectors(
        load_json(vectors_path), contract, root, run_verifier, vectors_path
    )
    problems.extend(vector_problems)
    notes.extend(vector_notes)

    witness_target = os.path.join(root, "rng", "round-witness.json")
    witness_dir = os.path.join(root, "rng", "witnesses")
    if os.path.isfile(witness_target):
        witness_paths = [witness_target]
    elif os.path.isdir(witness_dir):
        witness_paths = sorted(
            os.path.join(witness_dir, name)
            for name in os.listdir(witness_dir)
            if name.endswith(".json")
        )
    else:
        raise UsageError("missing " + witness_target + " or " + witness_dir)
    if not witness_paths:
        raise UsageError("no witness JSON files in " + witness_dir)
    docs = []
    for path in witness_paths:
        doc = load_json(path)
        docs.append((path, doc))
        found, found_notes = validate_witness(doc, contract, root)
        problems.extend(found)
        notes.extend(found_notes)
    triples = {}
    for path, doc in docs:
        if not isinstance(doc, dict):
            continue
        triple = (doc.get("server_seed"), doc.get("client_seed"), doc.get("nonce"))
        if not all(isinstance(part, (str, int, type(None))) for part in triple):
            continue
        if triple in triples:
            problems.append(
                "witness: duplicate (server_seed, client_seed, nonce) in "
                + path + " and " + triples[triple] + "; nonce reuse makes outcomes replayable"
            )
        triples[triple] = path

    problems.extend(validate_statistics(load_json(os.path.join(root, "rng", "statistics.json")), contract))
    return problems, notes


def build_parser():
    parser = argparse.ArgumentParser(
        description="Gate casino commit-reveal fairness artifacts.",
        epilog="Exit codes: 0 pass, 1 gate failure, 2 usage/IO/parse error.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    contract_cmd = sub.add_parser("contract", help="validate rng/contract.json")
    contract_cmd.add_argument("path")
    contract_cmd.add_argument("--root", default=".")

    witness_cmd = sub.add_parser("witness", help="recompute one witness or a witness directory")
    witness_cmd.add_argument("path")
    witness_cmd.add_argument("--contract")
    witness_cmd.add_argument("--root", default=".")

    vectors_cmd = sub.add_parser("vectors", help="recompute published test vectors")
    vectors_cmd.add_argument("path")
    vectors_cmd.add_argument("--contract")
    vectors_cmd.add_argument("--root", default=".")
    vectors_cmd.add_argument("--run-verifier", action="store_true")

    stats_cmd = sub.add_parser("statistics", help="validate the six-test statistical report")
    stats_cmd.add_argument("path")
    stats_cmd.add_argument("--contract")

    all_cmd = sub.add_parser("all", help="validate <root>/rng/{contract,vectors,witness,statistics}")
    all_cmd.add_argument("--root", default=".")

    return parser


def print_result(command, problems, notes):
    for note in notes:
        print("NOTE: " + note)
    if problems:
        print("FAIL: " + command + " (" + str(len(problems)) + " problem(s))")
        for problem in problems:
            print("  - " + problem)
        return False
    print("PASS: " + command)
    return True


def main(argv):
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "all":
            problems, notes = run_all(args.root)
            ok = print_result("all", problems, notes)
        else:
            contract = load_contract(getattr(args, "contract", None))
            if args.command == "witness" and os.path.isdir(args.path):
                paths = sorted(
                    os.path.join(args.path, name)
                    for name in os.listdir(args.path)
                    if name.endswith(".json")
                )
                if not paths:
                    raise UsageError("witness directory has no .json files: " + args.path)
            else:
                paths = [args.path]
            problems, notes = validate_paths(
                args.command,
                paths,
                getattr(args, "root", "."),
                contract,
                getattr(args, "run_verifier", False),
            )
            ok = print_result(args.command + " " + args.path, problems, notes)
    except UsageError as error:
        print("ERROR: " + str(error), file=sys.stderr)
        return 2
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
