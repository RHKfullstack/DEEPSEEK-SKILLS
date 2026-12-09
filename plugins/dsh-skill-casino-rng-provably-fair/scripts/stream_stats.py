#!/usr/bin/env python3
"""Six-test statistical battery for a casino RNG outcome stream.

Consumes the raw uint32 words the game derived from HMAC-SHA-256 (one decimal
integer per line), computes chi-square uniformity, runs, serial correlation,
poker (4-bit blocks), gap (4-bit gap test, most-significant nibble first) and
monobit, and writes the report schema that `fairness_gate.py statistics`
validates.

Alpha, range and the acceptance-criterion basis come from the contract's
`analysis_plan`; this script refuses a placeholder basis or a stream shorter
than the declared plan. Exit codes: 0 pass, 1 stream failed alpha, 2 usage.
"""

import argparse
import array
import hashlib
import json
import math
import sys

from fairness_gate import (
    MAX_UINT32,
    UsageError,
    chi2_p_value,
    is_placeholder,
    normal_p_value,
)

SCHEMA_STATISTICS = "casino-rng-statistics/1"
GAP_SLOTS = 15
NIBBLE_GAP_PROBABILITY = 1.0 / 16.0


def read_contract(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            contract = json.load(handle)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise UsageError("cannot read contract " + path + " (" + str(error) + ")")
    plan = contract.get("analysis_plan") if isinstance(contract, dict) else None
    if not isinstance(plan, dict):
        raise UsageError("contract has no analysis_plan object: " + path)
    alpha = plan.get("alpha")
    basis = plan.get("basis")
    n_min = plan.get("n_min")
    rng_range = contract.get("range")
    if not isinstance(alpha, (int, float)) or isinstance(alpha, bool) or not 0.0 < alpha < 0.5:
        raise UsageError("contract analysis_plan.alpha must be in (0, 0.5)")
    if not isinstance(basis, str) or is_placeholder(basis):
        raise UsageError("contract analysis_plan.basis is a placeholder; record the lab criterion")
    if not isinstance(n_min, int) or isinstance(n_min, bool) or n_min < 1:
        raise UsageError("contract analysis_plan.n_min must be a positive integer")
    if not isinstance(rng_range, int) or isinstance(rng_range, bool) or not 2 <= rng_range <= MAX_UINT32:
        raise UsageError("contract range must be an integer in [2, 2^32]")
    if rng_range > 1_000_000:
        raise UsageError(
            "range " + str(rng_range) + " is too large for the counting battery; "
            "test the raw words and the game's own mapped stream separately"
        )
    return alpha, basis, n_min, rng_range


def digest_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_words(path):
    words = array.array("I")
    if words.itemsize != 4:
        raise UsageError("this Python build has a non-32-bit unsigned int array")
    try:
        with open(path, "r", encoding="ascii") as handle:
            for line_number, line in enumerate(handle, 1):
                text = line.strip()
                if not text:
                    continue
                try:
                    word = int(text, 10)
                except ValueError:
                    raise UsageError(
                        path + ":" + str(line_number) + ": not a decimal integer"
                    )
                if not 0 <= word <= MAX_UINT32 - 1:
                    raise UsageError(
                        path + ":" + str(line_number) + ": outside the uint32 range"
                    )
                words.append(word)
    except UnicodeDecodeError as error:
        raise UsageError("stream is not ASCII text: " + path + " (" + str(error) + ")")
    if not words:
        raise UsageError("stream is empty: " + path)
    return words


def runs_test(bits_one, bits_zero, observed_runs):
    total = bits_one + bits_zero
    if bits_one == 0 or bits_zero == 0:
        raise UsageError("runs test needs both outcome categories to occur")
    expected = 1.0 + (2.0 * bits_one * bits_zero) / total
    variance = (
        2.0
        * bits_one
        * bits_zero
        * (2.0 * bits_one * bits_zero - total)
        / (total * total * (total - 1))
    )
    if variance <= 0:
        raise UsageError("runs test variance collapsed; stream is degenerate")
    z = (observed_runs - expected) / math.sqrt(variance)
    return z, normal_p_value(z)


def serial_test(total, first, last, total_sq, sum_xy, pairs):
    if pairs < 2:
        raise UsageError("serial correlation needs at least 3 words")
    sum_x = total - last
    sum_y = total - first
    sum_xx = total_sq - first * first
    sum_yy = total_sq - last * last
    numerator = pairs * sum_xy - sum_x * sum_y
    denominator = math.sqrt(
        max(0.0, (pairs * sum_xx - sum_x * sum_x))
        * max(0.0, (pairs * sum_yy - sum_y * sum_y))
    )
    if denominator == 0.0:
        raise UsageError("serial correlation denominator is zero; stream is constant")
    r = numerator / denominator
    r = max(-1.0, min(1.0, r))
    z = r * math.sqrt(pairs)
    return z, normal_p_value(z)


def gap_test(gap_counts, tail_count):
    gaps = sum(gap_counts) + tail_count
    if gaps < 100:
        raise UsageError("gap test needs at least 100 gaps (increase the stream)")
    observed = list(gap_counts) + [tail_count]
    expected = [
        gaps * NIBBLE_GAP_PROBABILITY * (1.0 - NIBBLE_GAP_PROBABILITY) ** index
        for index in range(GAP_SLOTS)
    ]
    expected.append(gaps * (1.0 - NIBBLE_GAP_PROBABILITY) ** GAP_SLOTS)
    if min(expected) < 5.0:
        raise UsageError(
            "gap test cells below the expected count of 5; increase the stream length"
        )
    statistic = sum(
        (obs - exp) ** 2 / exp for obs, exp in zip(observed, expected)
    )
    df = len(observed) - 1
    return statistic, df, chi2_p_value(statistic, df)


def analyse(words, rng_range, alpha):
    count = len(words)
    if count < 5 * rng_range:
        raise UsageError(
            "stream has " + str(count) + " words for range " + str(rng_range)
            + "; chi-square needs 5 expected per cell"
        )
    outcome_counts = [0] * rng_range
    nibble_counts = [0] * 16
    gap_counts = [0] * GAP_SLOTS
    gap_tail = 0
    byte_counts = [0] * 256
    seen_zero_nibble = False
    gap_size = 0
    bit_ones = 0
    bit_total = 0
    total_sum = 0
    total_square = 0
    sum_xy = 0
    first_word = words[0]
    last_word = words[-1]
    previous_word = None
    runs = 0
    ones = 0
    zeros = 0
    previous_bit = None
    threshold = (rng_range + 1) // 2
    popcount = int.bit_count if hasattr(int, "bit_count") else lambda value: bin(value).count("1")

    for word in words:
        outcome = word % rng_range
        outcome_counts[outcome] += 1

        for shift in (28, 24, 20, 16, 12, 8, 4, 0):
            nibble = (word >> shift) & 15
            nibble_counts[nibble] += 1
            if nibble == 0:
                if seen_zero_nibble:
                    if gap_size < GAP_SLOTS:
                        gap_counts[gap_size] += 1
                    else:
                        gap_tail += 1
                    gap_size = 0
                else:
                    seen_zero_nibble = True
            elif seen_zero_nibble:
                gap_size += 1

        for byte in word.to_bytes(4, "big"):
            byte_counts[byte] += 1

        bit_ones += popcount(word)
        bit_total += 32

        total_sum += word
        total_square += word * word
        if previous_word is not None:
            sum_xy += previous_word * word
        previous_word = word

        bit = 1 if outcome >= threshold else 0
        if bit:
            ones += 1
        else:
            zeros += 1
        if previous_bit is None or bit != previous_bit:
            runs += 1
        previous_bit = bit

    statistic = sum(
        (counted - count / rng_range) ** 2 / (count / rng_range)
        for counted in outcome_counts
    )
    runs_statistic, runs_p = runs_test(ones, zeros, runs)
    serial_statistic, serial_p = serial_test(
        total_sum, first_word, last_word, total_square, sum_xy, count - 1
    )
    poker_statistic = max(
        0.0, 16.0 / (8 * count) * sum(c * c for c in nibble_counts) - 8 * count
    )
    gap_statistic, gap_df, gap_p = gap_test(gap_counts, gap_tail)
    monobit_statistic = (2 * bit_ones - bit_total) / math.sqrt(bit_total)
    tests = [
        {
            "name": "chi_square_uniform",
            "family": "chi2",
            "n": count,
            "statistic": statistic,
            "df": rng_range - 1,
            "p_value": chi2_p_value(statistic, rng_range - 1),
        },
        {
            "name": "runs",
            "family": "normal",
            "n": count,
            "statistic": runs_statistic,
            "df": None,
            "p_value": runs_p,
        },
        {
            "name": "serial_correlation",
            "family": "normal",
            "n": count - 1,
            "statistic": serial_statistic,
            "df": None,
            "p_value": serial_p,
        },
        {
            "name": "poker",
            "family": "chi2",
            "n": 8 * count,
            "statistic": poker_statistic,
            "df": 15,
            "p_value": chi2_p_value(poker_statistic, 15),
        },
        {
            "name": "gap",
            "family": "chi2",
            "n": sum(gap_counts) + gap_tail,
            "statistic": gap_statistic,
            "df": gap_df,
            "p_value": gap_p,
        },
        {
            "name": "monobit",
            "family": "normal",
            "n": bit_total,
            "statistic": monobit_statistic,
            "df": None,
            "p_value": normal_p_value(monobit_statistic),
        },
    ]
    for test in tests:
        test["p_value"] = round(test["p_value"], 12)
        test["verdict"] = "pass" if test["p_value"] >= alpha else "fail"
    entropy = 0.0
    total_bytes = 4 * count
    for counted in byte_counts:
        if counted:
            probability = counted / total_bytes
            entropy -= probability * math.log2(probability)
    return tests, entropy


def main(argv):
    parser = argparse.ArgumentParser(
        description="Run the six statistical tests over a raw uint32 outcome stream.",
        epilog="Exit codes: 0 pass, 1 stream failed alpha, 2 usage.",
    )
    parser.add_argument("--stream", required=True, help="one decimal uint32 word per line")
    parser.add_argument("--contract", required=True, help="rng/contract.json (analysis_plan)")
    parser.add_argument("--out", required=True, help="statistics report path")
    args = parser.parse_args(argv)
    try:
        alpha, basis, n_min, rng_range = read_contract(args.contract)
        digest = digest_file(args.stream)
        words = read_words(args.stream)
        if len(words) < n_min:
            raise UsageError(
                "stream has " + str(len(words)) + " words, contract requires at least "
                + str(n_min) + "; the analysis plan is not met"
            )
        tests, entropy = analyse(words, rng_range, alpha)
        verdict = "pass" if all(test["verdict"] == "pass" for test in tests) else "fail"
        report = {
            "schema": SCHEMA_STATISTICS,
            "generated_by": "stream_stats.py",
            "stream": {
                "path": args.stream,
                "sha256": digest,
                "n_words": len(words),
                "range": rng_range,
                "alpha": alpha,
                "alpha_basis": basis,
            },
            "analysis": {"predeclared": True, "runs": 1, "retests": 0},
            "tests": tests,
            "entropy": {"shannon_bits_per_byte": round(entropy, 6)},
            "verdict": verdict,
        }
        with open(args.out, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(report, handle, indent=2)
            handle.write("\n")
        for test in tests:
            print(
                test["name"] + ": statistic=" + str(round(test["statistic"], 6))
                + " df=" + str(test["df"]) + " p=" + str(test["p_value"])
                + " " + test["verdict"].upper()
            )
        print("RESULT: " + verdict.upper() + " (" + str(len(words)) + " words, alpha=" + str(alpha) + ")")
        return 0 if verdict == "pass" else 1
    except UsageError as error:
        print("ERROR: " + str(error), file=sys.stderr)
        return 2
    except OSError as error:
        print("ERROR: " + str(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
