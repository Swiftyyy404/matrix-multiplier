"""End-to-end test of the running C++ server against Python's exact Fraction type.

    build\\matrix_server.exe --no-browser --port 8090
    python tests\\test_api.py 8090
"""
import json
import random
import sys
import time
import urllib.request
from fractions import Fraction

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
BASE = f"http://127.0.0.1:{PORT}"
fails = 0
passes = 0


def check(cond, msg):
    global fails, passes
    if cond:
        passes += 1
    else:
        fails += 1
        print("FAIL:", msg)


def post(A, B, *more, deg=False):
    def ser(M):
        return f"{len(M)} {len(M[0])}\n" + "\n".join(" ".join(r) for r in M)
    body = "\n".join(ser(M) for M in (A, B) + more).encode("utf-8")
    url = BASE + "/api/multiply" + ("?angle=deg" if deg else "")
    req = urllib.request.Request(url, data=body, method="POST")
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


def oracle(A, B):
    a = [[Fraction(x) for x in r] for r in A]
    b = [[Fraction(x) for x in r] for r in B]
    return [[sum((a[i][k] * b[k][j] for k in range(len(b))), Fraction(0)) for j in range(len(b[0]))]
            for i in range(len(a))]


def as_frac(s):
    return Fraction(s)


def rand_entry(rng):
    kind = rng.randrange(4)
    if kind == 0:
        return str(rng.randint(-50, 50))
    if kind == 1:
        return f"{rng.randint(-30, 30)}/{rng.randint(1, 12)}"
    if kind == 2:
        return f"{rng.uniform(-10, 10):.{rng.randint(1, 4)}f}"
    return f"{rng.randint(-9, 9)}e{rng.randint(-3, 3)}"


rng = random.Random(7)

# 1) Every shape (m x n) * (n x p) with m, n, p in 1..4, mixed ints/fractions/decimals/scientific.
latencies = []
for m in range(1, 5):
    for n in range(1, 5):
        for p in range(1, 5):
            for _ in range(5):
                A = [[rand_entry(rng) for _ in range(n)] for _ in range(m)]
                B = [[rand_entry(rng) for _ in range(p)] for _ in range(n)]
                t0 = time.perf_counter()
                res = post(A, B)
                latencies.append((time.perf_counter() - t0) * 1000)
                check(res["ok"], f"{m}x{n}*{n}x{p} not ok: {res}")
                if not res["ok"]:
                    continue
                exp = oracle(A, B)
                check(res["rows"] == m and res["cols"] == p, "shape")
                got = [as_frac(c["f"]) for c in res["cells"]]
                want = [x for row in exp for x in row]
                check(got == want, f"{m}x{n}*{n}x{p} mismatch\nA={A}\nB={B}\ngot={got}\nwant={want}")
                # decimal field agrees with the exact value to 3 places
                for c, w in zip(res["cells"], want):
                    check(abs(Fraction(c["d"]) - w) <= Fraction(1, 2 * 10**3), f"decimal {c} vs {w}")
                    check(not c["a"], f"exact inputs give exact output {c}")
                    check(c["x"] == (Fraction(c["d"]) == w), f"exact flag {c} vs {w}")

# 2) Reuse: feed the answer back as an operand repeatedly (what "Use as A/B" does).
A = [["1/2", "-1/3", "0.25", "2"], ["3", "1/7", "-2", "0.5"], ["1", "1", "1", "1"], ["-1/9", "4", "0", "1/11"]]
B = [["2", "0", "1/5", "1"], ["-1", "1/2", "3", "0"], ["0.1", "0", "-1", "2"], ["1/3", "1/3", "1/3", "1/3"]]
fa = [[Fraction(x) for x in r] for r in A]
fb = [[Fraction(x) for x in r] for r in B]
cur_A = A
cur_fa = fa
for step in range(8):
    res = post(cur_A, B)
    check(res["ok"], f"chain step {step}")
    cur_fa = oracle([[str(x) for x in r] for r in cur_fa], B)
    got = [as_frac(c["f"]) for c in res["cells"]]
    check(got == [x for r in cur_fa for x in r], f"chain step {step} mismatch")
    cur_A = [[res["cells"][i * 4 + j]["f"] for j in range(4)] for i in range(4)]  # answer -> A
# and answer -> B: C = A*B then A*C
res = post(A, B)
C = [[res["cells"][i * 4 + j]["f"] for j in range(4)] for i in range(4)]
res2 = post(A, C)
exp2 = oracle(A, C)
check([as_frac(c["f"]) for c in res2["cells"]] == [x for r in exp2 for x in r], "answer -> B")

# 3) Chains of up to 11 matrices (10 multiplications) match multiplying pairwise.
for n_mats in range(2, 12):
    dims = [rng.randint(1, 4) for _ in range(n_mats + 1)]
    ms = [[[rand_entry(rng) for _ in range(dims[k + 1])] for _ in range(dims[k])] for k in range(n_mats)]
    res = post(*ms)
    exp = ms[0]
    for M in ms[1:]:
        exp = [[str(x) for x in r] for r in oracle(exp, M)]
    check(res["ok"] and [as_frac(c["f"]) for c in res["cells"]] == [Fraction(x) for r in exp for x in r],
          f"chain of {n_mats}: {res}")
res = post(*([["1"]],) * 12)
check(not res["ok"] and "at most 11" in res["error"], f"12 matrices rejected: {res}")
res = post([["1", "2"]], [["1"], ["2"]], [["1", "2"]], [["1"]])
check(not res["ok"] and "C has 2 columns but D has 1 rows" in res["error"], f"chain mismatch: {res}")


# 4) Expressions: exact where the value is rational, double precision otherwise.
def one(a, b="1", deg=False):
    r = post([[a]], [[b]], deg=deg)
    return r["cells"][0] if r["ok"] else r


check(one("√2", "√2")["d"] == "2", "√2·√2")
check(one("sqrt(2)")["d"] == "1.414" and one("sqrt(2)")["a"], "sqrt(2) is inexact")
check(one("root(9/4)")["f"] == "3/2", "root(9/4) exact")
check(one("sin(30)", deg=True)["f"] == "1/2", "sin 30° exact")
check(one("cos(60°)")["f"] == "1/2", "° works in radian mode")
check(one("sin(30)")["d"] == "-0.988", "sin 30 rad")
check(one("cos(pi/3)")["d"] == "0.5", "cos(pi/3)")
check(one("tan(45)", deg=True)["f"] == "1", "tan 45°")
check(one("2π")["d"] == "6.283", "implicit multiply 2π")
check(one("3√2", "√2")["d"] == "6", "3√2·√2")
check(one("8^(1/3)")["f"] == "2" and one("(-8)^(1/3)")["f"] == "-2", "cube roots exact")
check(one("cbrt(-27)")["f"] == "-3", "cbrt")
check(one("-2^2")["f"] == "-4" and one("2^-3")["f"] == "1/8", "powers")
check(one("1/3")["d"] == "0.333" and not one("1/3")["x"], "1/3 rounds to 0.333")
check(one("2/3")["d"] == "0.667", "2/3 rounds to 0.667")
r = one("sqrt(-1)")
check(not r.get("ok", True) and "not a real" in r["error"], f"sqrt(-1): {r}")
r = one("tan(90)", deg=True)
check(not r.get("ok", True) and "undefined" in r["error"], f"tan 90°: {r}")

# 5) Errors are reported with the offending cell.
res = post([["1", "abc"]], [["1"], ["2"]])
check(not res["ok"] and res.get("matrix") == "A" and res.get("index") == 1, f"bad token: {res}")
res = post([["1", "1/0"]], [["1"], ["2"]])
check(not res["ok"] and "zero" in res["error"], f"div by zero: {res}")
res = post([["1", "2"]], [["1", "2"]])
check(not res["ok"] and "mismatch" in res["error"], f"dimension mismatch: {res}")

# 5b) Inverses are exact.
def inverse(M):
    n, m = len(M), len(M[0])
    body = f"{n} {m} " + " ".join(v for r in M for v in r)
    req = urllib.request.Request(BASE + "/api/inverse?angle=deg", data=body.encode(), method="POST")
    return json.load(urllib.request.urlopen(req))
for n in range(1, 9):
    M = [[str(rng.randint(-9, 9)) if rng.random() < .7 else f"{rng.randint(-9, 9)}/{rng.randint(2, 7)}" for _ in range(n)] for _ in range(n)]
    res = inverse(M)
    if res["ok"]:
        inv = [[res["cells"][i * n + j]["f"] for j in range(n)] for i in range(n)]
        check(oracle(M, inv) == [[Fraction(int(i == j)) for j in range(n)] for i in range(n)], f"inverse {n}x{n}")
check(inverse([["1", "2"], ["2", "4"]])["error"] == "no inverse", "singular matrix refused")
check("square" in inverse([["1", "2"]])["error"], "non-square refused")
check([c["d"] for c in inverse([["√2", "0"], ["0", "sin(30)"]])["cells"]] == ["0.707", "0", "0", "2"], "irrational inverse")

# 6) Static files are served.
for path in ["/", "/app.js", "/style.css", "/api/ping"]:
    with urllib.request.urlopen(BASE + path) as r:
        check(r.status == 200, path)

latencies.sort()
print(f"API round trip: median {latencies[len(latencies)//2]:.2f} ms, max {latencies[-1]:.2f} ms "
      f"over {len(latencies)} requests")
print(f"{passes} passed, {fails} failed")
sys.exit(1 if fails else 0)
