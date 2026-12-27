// Unit tests for the exact arithmetic core. Build & run with build.bat test
#include "../src/expr.hpp"
#include "../src/matrix.hpp"
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <string>

static int g_fail = 0, g_pass = 0;
#define CHECK(cond, msg) do { if (cond) ++g_pass; else { ++g_fail; printf("FAIL %s:%d  %s\n", __FILE__, __LINE__, std::string(msg).c_str()); } } while (0)

static Rational R(const char* s) {
    Rational r; std::string e;
    if (!Rational::parse(s, r, e)) { printf("parse failed for '%s': %s\n", s, e.c_str()); exit(2); }
    return r;
}

static Matrix M(int r, int c, const char* const* v) {
    Matrix m(r, c);
    for (int i = 0; i < r * c; ++i) m.a[i] = R(v[i]);
    return m;
}

static unsigned g_seed = 12345;
static long long rnd(long long lo, long long hi) {
    g_seed = g_seed * 1103515245u + 12345u;
    return lo + (long long)((g_seed >> 8) % (unsigned)(hi - lo + 1));
}

static void testBigInt() {
    BigInt a, b;
    BigInt::parse("123456789012345678901234567890", a);
    BigInt::parse("-987654321098765432109876543210", b);
    CHECK((a * b).str() == "-121932631137021795226185032733622923332237463801111263526900", (a * b).str());
    CHECK((a + b).str() == "-864197532086419753208641975320", (a + b).str());
    CHECK((a - b).str() == "1111111110111111111011111111100", (a - b).str());
    CHECK((b / a).str() == "-8", (b / a).str());
    CHECK((b % a).str() == "-9000000000900000000090", (b % a).str());
    BigInt big, div;
    BigInt::parse("1000000000000000000000000000000000000001", big);
    BigInt::parse("1000000000000000000001", div);
    BigInt q, r;
    BigInt::divmod(big, div, q, r);
    CHECK((q * div + r) == big, "divmod identity");
    CHECK(BigInt::gcd(BigInt(462), BigInt(1071)).str() == "21", "gcd");
    CHECK(BigInt(0).str() == "0" && BigInt(-5).str() == "-5", "small str");
    // Randomized division identity on multi-limb numbers.
    for (int t = 0; t < 300; ++t) {
        BigInt x(rnd(1, 999999999)), y(rnd(1, 999999999));
        for (int k = 0; k < (int)rnd(1, 5); ++k) x = x * BigInt(rnd(1, 999999999)) + BigInt(rnd(0, 999));
        for (int k = 0; k < (int)rnd(0, 3); ++k) y = y * BigInt(rnd(1, 999999999)) + BigInt(rnd(0, 999));
        if (rnd(0, 1)) x = -x;
        BigInt qq, rr;
        BigInt::divmod(x, y, qq, rr);
        CHECK(qq * y + rr == x && rr.abs() + BigInt(0) != y.abs() && (rr.abs() - y.abs()).isNeg(), "random divmod " + x.str() + " / " + y.str());
    }
}

static void testRational() {
    CHECK(R("1/3").str() == "1/3", "1/3");
    CHECK(R("2/4").str() == "1/2", "reduce");
    CHECK(R("-6/-3").str() == "2", "signs");
    CHECK(R("3/-9").str() == "-1/3", "neg den");
    CHECK(R("0.25").str() == "1/4", "decimal");
    CHECK(R(".5").str() == "1/2", ".5");
    CHECK(R("7.").str() == "7", "7.");
    CHECK(R("-1.5e2").str() == "-150", "sci");
    CHECK(R("2.5e-3").str() == "1/400", "sci neg");
    CHECK(R("1.5/0.5").str() == "3", "decimal fraction");
    CHECK(R("").str() == "0", "empty is zero");
    CHECK(R("  4 ").str() == "4", "spaces");
    CHECK((R("1/3") + R("1/6")).str() == "1/2", "add");
    CHECK((R("1/3") * R("3/7")).str() == "1/7", "mul");
    CHECK((R("0.1") + R("0.2")).str() == "3/10", "0.1+0.2 exact");
    bool ex;
    CHECK(R("1/3").decimal(10, ex) == "0.3333333333" && !ex, "dec 1/3");
    CHECK(R("2/3").decimal(10, ex) == "0.6666666667" && !ex, "dec 2/3 rounds");
    CHECK(R("-1/8").decimal(10, ex) == "-0.125" && ex, "dec -1/8");
    CHECK(R("5").decimal(10, ex) == "5" && ex, "dec int");
    CHECK(R("-1/30000000000").decimal(10, ex) == "0" && !ex, "tiny negative rounds to 0, no -0");
    CHECK(R("19999999999/20000000000").decimal(10, ex) == "1" && !ex, "carry into integer part");

    const char* bad[] = {"abc", "1/0", "1//2", "--1", "1e", "1.2.3", "e5", "1 2"};
    for (size_t i = 0; i < sizeof bad / sizeof *bad; ++i) {
        Rational r; std::string e;
        CHECK(!Rational::parse(bad[i], r, e), std::string("should reject: ") + bad[i]);
    }
}

// Integer matrices of every shape m x n times n x p with m,n,p in 1..4, checked
// against straightforward long long arithmetic.
static void testIntegerShapes() {
    int combos = 0;
    for (int m = 1; m <= 4; ++m)
        for (int n = 1; n <= 4; ++n)
            for (int p = 1; p <= 4; ++p)
                for (int rep = 0; rep < 25; ++rep) {
                    long long a[16], b[16];
                    Matrix A(m, n), B(n, p), C;
                    for (int i = 0; i < m * n; ++i) { a[i] = rnd(-1000, 1000); A.a[i] = Rational(a[i]); }
                    for (int i = 0; i < n * p; ++i) { b[i] = rnd(-1000, 1000); B.a[i] = Rational(b[i]); }
                    std::string err;
                    CHECK(multiply(A, B, C, err), err);
                    CHECK(C.rows == m && C.cols == p, "shape");
                    for (int i = 0; i < m; ++i)
                        for (int j = 0; j < p; ++j) {
                            long long s = 0;
                            for (int k = 0; k < n; ++k) s += a[i * n + k] * b[k * p + j];
                            CHECK(C.at(i, j) == Rational(s), "int product mismatch");
                        }
                    ++combos;
                }
    printf("  integer shapes: %d random products (all m,n,p in 1..4)\n", combos);
}

static void testKnownFractions() {
    const char* a[] = {"1/2", "1/3", "1/4", "1/5"};
    const char* b[] = {"2", "3", "4", "5"};
    Matrix A = M(1, 4, a), B = M(4, 1, b), C;
    std::string err;
    multiply(A, B, C, err);
    CHECK(C.at(0, 0) == R("4"), "1/2*2+1/3*3+1/4*4+1/5*5 = 4");

    // Hilbert 4x4 times its exact inverse = identity.
    const char* h[] = {"1", "1/2", "1/3", "1/4", "1/2", "1/3", "1/4", "1/5",
                       "1/3", "1/4", "1/5", "1/6", "1/4", "1/5", "1/6", "1/7"};
    const char* hi[] = {"16", "-120", "240", "-140", "-120", "1200", "-2700", "1680",
                        "240", "-2700", "6480", "-4200", "-140", "1680", "-4200", "2800"};
    Matrix H = M(4, 4, h), Hi = M(4, 4, hi), I;
    multiply(H, Hi, I, err);
    bool ident = true;
    for (int i = 0; i < 4; ++i)
        for (int j = 0; j < 4; ++j) ident = ident && I.at(i, j) == Rational(i == j ? 1 : 0);
    CHECK(ident, "Hilbert * inverse = I");

    // Decimals multiply exactly (no floating-point error).
    const char* d1[] = {"0.1", "0.2", "0.3", "0.4"};
    const char* d2[] = {"0.1", "0.2", "0.3", "0.4"};
    Matrix D1 = M(2, 2, d1), D2 = M(2, 2, d2), D;
    multiply(D1, D2, D, err);
    CHECK(D.at(0, 0).str() == "7/100" && D.at(0, 1).str() == "1/10" &&
          D.at(1, 0).str() == "3/20" && D.at(1, 1).str() == "11/50", "decimal products exact");

    Matrix X(2, 3), Y(2, 2), Z;
    CHECK(!multiply(X, Y, Z, err), "dimension mismatch rejected");
}

// Feeding a result back as an operand must round-trip exactly through str()/parse().
static void testChaining() {
    const char* rot[] = {"3/5", "-4/5", "4/5", "3/5"};  // rotation with rational entries
    Matrix Q = M(2, 2, rot), P = Q, T;
    std::string err;
    for (int step = 0; step < 40; ++step) {
        multiply(P, Q, T, err);
        Matrix back(T.rows, T.cols);   // simulate GUI: result -> text -> operand
        for (size_t i = 0; i < T.a.size(); ++i) back.a[i] = R(T.a[i].str().c_str());
        CHECK(back.a == T.a, "string round trip");
        P = back;
    }
    // Q^41 has entries with denominator 5^41; |det| must stay exactly 1.
    Rational det = P.at(0, 0) * P.at(1, 1) - P.at(0, 1) * P.at(1, 0);
    CHECK(det == Rational(1), "det(Q^41) == 1 exactly");
    BigInt five41(1);
    for (int i = 0; i < 41; ++i) five41 = five41 * BigInt(5);
    CHECK(P.at(0, 0).den() == five41, "denominator is 5^41");

    // Random 4x4 fraction matrices chained 6 times; verify associativity (AB)C == A(BC).
    for (int t = 0; t < 30; ++t) {
        Matrix A(4, 4), B(4, 4), Cm(4, 4), AB, ABC1, BC, ABC2;
        for (int i = 0; i < 16; ++i) {
            A.a[i] = Rational(BigInt(rnd(-20, 20)), BigInt(rnd(1, 9)));
            B.a[i] = Rational(BigInt(rnd(-20, 20)), BigInt(rnd(1, 9)));
            Cm.a[i] = Rational(BigInt(rnd(-20, 20)), BigInt(rnd(1, 9)));
        }
        multiply(A, B, AB, err); multiply(AB, Cm, ABC1, err);
        multiply(B, Cm, BC, err); multiply(A, BC, ABC2, err);
        CHECK(ABC1.a == ABC2.a, "associativity");
    }
}

static void testSpeed() {
    Matrix A(4, 4), B(4, 4), C;
    for (int i = 0; i < 16; ++i) { A.a[i] = Rational(BigInt(rnd(-99, 99)), BigInt(rnd(1, 12))); B.a[i] = Rational(rnd(-99, 99)); }
    std::string err;
    std::chrono::steady_clock::time_point t0 = std::chrono::steady_clock::now();
    const int N = 2000;
    for (int i = 0; i < N; ++i) multiply(A, B, C, err);
    double us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - t0).count() / N;
    printf("  speed: 4x4 fraction multiply = %.2f us\n", us);
    CHECK(us < 5000, "4x4 multiply should be fast");
}

// Inverses: exact for rationals (A * inv == I), refused when singular, accurate for irrationals.
// Anyone can type anything: absurd input must be refused quickly, not crash or hang.
static void testHostile() {
    const char* wrap[][2] = {{"(", ")"}, {"-", ""}, {"\xE2\x88\x9A", ""}, {"2^", ""}, {"sin(", ")"}};
    for (size_t k = 0; k < 5; ++k) {
        std::string a, b, err;
        for (int i = 0; i < 100000; ++i) { a += wrap[k][0]; b += wrap[k][1]; }
        Value v;
        CHECK(!evalCell(a + "1" + b, false, v, err), std::string("deep nesting refused: ") + wrap[k][0]);
        CHECK(err.size() < 100, "and the message is short");
    }
    Value v;
    std::string err;
    CHECK(evalCell("((((((((((1/3))))))))))", false, v, err), "ordinary nesting is fine");
    CHECK(evalCell("9^256", false, v, err) && v.exact, "large powers stay exact");
    CHECK(!evalCell("((9^256)^256)^256", false, v, err), "towers of powers refused");
    CHECK(!evalCell("((1/9)^256)^256", false, v, err), "and their reciprocals");
    CHECK(!evalCell("1e999999999", false, v, err), "absurd exponents refused");
}

static void testInverse() {
    std::string err;
    for (int trial = 0; trial < 300; ++trial) {
        int n = 1 + trial % 6;
        Matrix A(n, n), inv, I;
        for (size_t i = 0; i < A.a.size(); ++i) A.a[i] = Rational(BigInt(rand() % 19 - 9), BigInt(1 + rand() % 5));
        if (!inverse(A, inv, err)) { CHECK(err == "no inverse", "singular message"); continue; }
        bool ok = multiply(A, inv, I, err);
        for (int i = 0; i < n; ++i) for (int j = 0; j < n; ++j) ok = ok && I.at(i, j) == Rational(i == j ? 1 : 0);
        CHECK(ok, "A * inverse(A) == I");
    }
    Matrix S(2, 2), W(2, 3), inv;
    S.at(0, 0) = Rational(1); S.at(0, 1) = Rational(2); S.at(1, 0) = Rational(2); S.at(1, 1) = Rational(4);
    CHECK(!inverse(S, inv, err) && err == "no inverse", "singular");
    S.approx[0] = 1;
    CHECK(!inverse(S, inv, err), "singular in double precision");
    CHECK(!inverse(W, inv, err), "not square");
    S.at(1, 1) = Rational(5);
    bool ex;
    CHECK(inverse(S, inv, err) && inv.approx[0] && inv.at(0, 0).decimal(9, ex) == "5" && inv.at(0, 1).decimal(9, ex) == "-2", "inexact inverse");
}

int main() {
    printf("Running core tests...\n");
    testBigInt();
    testRational();
    testIntegerShapes();
    testKnownFractions();
    testChaining();
    testInverse();
    testHostile();
    testSpeed();
    printf("%d passed, %d failed\n", g_pass, g_fail);
    return g_fail ? 1 : 0;
}
