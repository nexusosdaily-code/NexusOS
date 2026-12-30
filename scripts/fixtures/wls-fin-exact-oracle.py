"""Test-only WLS-FIN-EXACT/1 oracle, implemented from docs/wls-fin-exact.md.

Uses Python integers and native Euclidean divmod, not the TypeScript kernel,
its constants, or generated answers. Local implementation diversity only:
not independently maintained, authenticated, or authorised for financial use.
One bounded batch of inert program JSON strings enters stdin; verdicts leave
stdout. No database, provider, payment, network or execution dispatcher.
"""
import json
import sys

PROFILE = "WLS-FIN-EXACT/1"
STORED = 2**63 - 1
WIDE = 2**127 - 1
BYTE_LIMIT = 256 * 1024


def require(condition):
    if not condition:
        raise ValueError("Outside exact numeric semantics")


def units(text):
    require(isinstance(text, str) and 1 <= len(text) <= 20)
    digits = text[1:] if text.startswith("-") else text
    require(bool(digits) and all("0" <= c <= "9" for c in digits))
    require(digits == "0" or not digits.startswith("0"))
    require(text != "-0")
    value = int(text)
    require(abs(value) <= STORED)
    return value


def stored(value):
    require(abs(value) <= STORED)
    return value


def wide(value):
    require(abs(value) <= WIDE)
    return value


def quotient(numerator, denominator, rounding):
    require(denominator > 0)
    # Python's quotient is already mathematical floor, unlike JS truncation.
    floor, remainder = divmod(numerator, denominator)
    if rounding == "exact":
        require(remainder == 0)
    elif rounding == "half":
        require(numerator >= 0)
        # A doubled rational, rather than the kernel's remainder comparison.
        return (2 * numerator + denominator) // (2 * denominator)
    return floor


FIELDS = {
    "add": ("a", "b"),
    "subtract": ("a", "b"),
    "multiply": ("a", "b"),
    "exact_divide": ("a", "b"),
    "floor_ratio": ("a", "b", "denominator"),
    "half_up_ratio": ("a", "b", "denominator"),
    "cumulative_floor": ("before", "increment", "numerator", "denominator"),
    "founding_convert": ("direction", "amount"),
    "balance": ("balance", "delta", "minimum", "maximum"),
    "issuance": ("amount", "minimum", "maximum"),
}


def instruction(raw):
    require(isinstance(raw, dict))
    op = raw.get("op")
    require(isinstance(op, str) and op in FIELDS)
    require(set(raw) == {"op", *FIELDS[op]})
    v = {key: units(raw[key]) for key in FIELDS[op] if key != "direction"}
    if op == "add":
        answer = v["a"] + v["b"]
    elif op == "subtract":
        answer = v["a"] - v["b"]
    elif op == "multiply":
        answer = wide(v["a"] * v["b"])
    elif op == "exact_divide":
        answer = quotient(v["a"], v["b"], "exact")
    elif op in ("floor_ratio", "half_up_ratio"):
        if op == "half_up_ratio":
            require(v["a"] >= 0 and v["b"] >= 0)
        answer = quotient(wide(v["a"] * v["b"]), v["denominator"],
                          "half" if op == "half_up_ratio" else "floor")
    elif op == "cumulative_floor":
        require(all(value >= 0 for value in v.values()))
        after = stored(v["before"] + v["increment"])
        require(after <= v["denominator"])
        # Subtract two independently floored rational entitlements; never floor
        # the increment on its own (which loses the carried remainder).
        answer = quotient(wide(after * v["numerator"]), v["denominator"], "floor")
        answer -= quotient(wide(v["before"] * v["numerator"]), v["denominator"], "floor")
    elif op == "founding_convert":
        require(v["amount"] > 0)
        if raw["direction"] == "nxt_to_internal_sats":
            answer = quotient(v["amount"], 10**5, "exact")
        else:
            require(raw["direction"] == "internal_sats_to_nxt")
            answer = wide(v["amount"] * 10**5)
        require(answer > 0)
    elif op in ("balance", "issuance"):
        lower, upper = v["minimum"], v["maximum"]
        if op == "balance":
            require(v["balance"] >= 0 and lower >= 0)
            answer = stored(v["balance"] + v["delta"])
        else:
            require(lower > 0 and v["amount"] > 0)
            answer = v["amount"]
        require(lower <= answer <= upper)
    return str(stored(answer))


def evaluate(text):
    try:
        require(isinstance(text, str) and len(text.encode("utf-8")) <= BYTE_LIMIT)
        program = json.loads(text)
        require(isinstance(program, dict) and set(program) == {"profile", "instructions"})
        require(program["profile"] == PROFILE)
        steps = program["instructions"]
        require(isinstance(steps, list) and 1 <= len(steps) <= 12)
        # List construction completes before any output is exposed.
        return {"ok": True, "results": [instruction(step) for step in steps]}
    except (ValueError, TypeError, KeyError):
        return {"ok": False}


if __name__ == "__main__":
    # Test transport is bounded separately from each profile's JSON budget.
    request = sys.stdin.buffer.read(16 * 1024 * 1024 + 1)
    require(len(request) <= 16 * 1024 * 1024)
    programs = json.loads(request)
    require(isinstance(programs, list) and len(programs) <= 20000)
    print(json.dumps([evaluate(text) for text in programs], separators=(",", ":")))
