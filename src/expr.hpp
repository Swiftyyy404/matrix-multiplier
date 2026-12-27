// Cell expressions: numbers plus √ / sqrt / root / cbrt, sin / cos / tan, π, ^ and °.
//
//   expr    := term (('+' | '-') term)*
//   term    := unary (('*' | '/' | implicit) unary)*      2π, 3√2, 2sin(30) multiply implicitly
//   unary   := ('+' | '-') unary | power
//   power   := postfix ('^' unary)?                       right-assoc, -2^2 = -4
//   postfix := primary '°'?
//   primary := number | '(' expr ')' | pi | π | func postfix | '√' postfix
//
// Values stay exact rationals as long as possible (1/3 + 2, 2^-3, √(9/4), sin(30°)).
// Anything irrational is computed in double precision and marked inexact.
#pragma once
#include "rational.hpp"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

static const double EXPR_PI = 3.14159265358979323846;

struct Value {
    Rational r;
    bool exact;
    bool deg;  // an angle written with ° (read by sin/cos/tan)
    Value() : exact(true), deg(false) {}
    Value(const Rational& v, bool e) : r(v), exact(e), deg(false) {}
};

// Approximates a BigInt as mantissa * 10^exp10 without overflowing a double.
inline double bigToDouble(const BigInt& b, int& exp10) {
    std::string s = b.abs().str();
    exp10 = 0;
    if (s.size() > 17) { exp10 = (int)s.size() - 17; s = s.substr(0, 17); }
    double m = strtod(s.c_str(), NULL);
    return b.isNeg() ? -m : m;
}

inline double toDouble(const Rational& r) {
    int en = 0, ed = 0;
    double n = bigToDouble(r.num(), en);
    double d = bigToDouble(r.den(), ed);
    return n / d * pow(10.0, en - ed);
}

inline bool fromDouble(double v, Rational& out, std::string& err) {
    if (v != v) { err = "not a real number"; return false; }
    if (v > 1e300 || v < -1e300) { err = "number too large"; return false; }
    char buf[40];
    snprintf(buf, sizeof buf, "%.17g", v);
    return Rational::parse(buf, out, err);
}

// Small integers only (|v| < 10^6); false for anything bigger.
inline bool smallInt(const BigInt& b, long& out) {
    std::string s = b.str();
    if (s.size() > 7) return false;
    out = atol(s.c_str());
    return true;
}

class ExprParser {
public:
    ExprParser(const std::string& s, bool degrees) : s_(s), p_(0), degrees_(degrees), depth_(0) {}

    bool parse(Value& out, std::string& err) {
        if (s_.empty()) { out = Value(); return true; }
        if (!expr(out, err)) return false;
        if (p_ != s_.size()) return fail(err, "unexpected '" + s_.substr(p_, 1) + "'");
        return true;
    }

private:
    std::string s_;
    size_t p_;
    bool degrees_;
    int depth_;

    // Hostile input must not be able to exhaust the stack or the memory.
    enum { MAX_DEPTH = 200, MAX_LIMBS = 1200 };   // nesting; about 10,000 digits
    struct Deeper { int& d; Deeper(int& n) : d(n) { ++d; } ~Deeper() { --d; } };

    bool peek(const char* t) const { return s_.compare(p_, strlen(t), t) == 0; }
    bool eat(const char* t) { if (peek(t)) { p_ += strlen(t); return true; } return false; }
    bool fail(std::string& err, const std::string& msg) { err = msg + " in '" + s_ + "'"; return false; }

    // Could the text at p_ begin a primary? (used for implicit multiplication)
    bool startsPrimary() const {
        if (p_ >= s_.size()) return false;
        char c = s_[p_];
        return (c >= '0' && c <= '9') || c == '.' || c == '(' || (c >= 'a' && c <= 'z') ||
               peek("\xE2\x88\x9A") || peek("\xCF\x80");  // √ π
    }

    bool expr(Value& v, std::string& err) {
        if (!term(v, err)) return false;
        for (;;) {
            char op = p_ < s_.size() ? s_[p_] : 0;
            if (op != '+' && op != '-') return true;
            ++p_;
            Value w;
            if (!term(w, err)) return false;
            v = Value(op == '+' ? v.r + w.r : v.r - w.r, v.exact && w.exact);
        }
    }

    bool term(Value& v, std::string& err) {
        if (!unary(v, err)) return false;
        for (;;) {
            char op = p_ < s_.size() ? s_[p_] : 0;
            if (op == '*' || op == '/') ++p_;
            else if (startsPrimary()) op = '*';
            else return true;
            Value w;
            if (!unary(w, err)) return false;
            if (op == '*') v = Value(v.r * w.r, v.exact && w.exact);
            else {
                if (w.r.isZero()) return fail(err, "division by zero");
                v = Value(v.r * Rational(w.r.den(), w.r.num()), v.exact && w.exact);
            }
        }
    }

    bool unary(Value& v, std::string& err) {
        Deeper level(depth_);
        if (depth_ > MAX_DEPTH) { err = "nested too deeply"; return false; }
        if (eat("-")) {
            if (!unary(v, err)) return false;
            v = Value(Rational() - v.r, v.exact);
            return true;
        }
        if (eat("+")) return unary(v, err);
        return power(v, err);
    }

    bool power(Value& v, std::string& err) {
        if (!postfix(v, err)) return false;
        if (!eat("^")) return true;
        Value e;
        if (!unary(e, err)) return false;
        return pow(v, e, err);
    }

    bool postfix(Value& v, std::string& err) {
        if (!primary(v, err)) return false;
        if (eat("\xC2\xB0")) v.deg = true;  // °
        return true;
    }

    bool primary(Value& v, std::string& err) {
        Deeper level(depth_);
        if (depth_ > MAX_DEPTH) { err = "nested too deeply"; return false; }
        if (p_ >= s_.size()) return fail(err, "missing number");
        if (eat("(")) {
            if (!expr(v, err)) return false;
            if (!eat(")")) return fail(err, "missing ')'");
            return true;
        }
        if (eat("pi") || eat("\xCF\x80")) return approx(EXPR_PI, v, err);  // π
        if (eat("\xE2\x88\x9A") || eat("sqrt") || eat("root")) return root(2, v, err);
        if (eat("cbrt")) return root(3, v, err);
        if (eat("sin")) return trig('s', v, err);
        if (eat("cos")) return trig('c', v, err);
        if (eat("tan")) return trig('t', v, err);
        return number(v, err);
    }

    bool number(Value& v, std::string& err) {
        size_t a = p_;
        while (p_ < s_.size() && ((s_[p_] >= '0' && s_[p_] <= '9') || s_[p_] == '.')) ++p_;
        if (p_ == a) return fail(err, "not a number: '" + s_.substr(a, 1) + "'");
        if (p_ < s_.size() && (s_[p_] == 'e' || s_[p_] == 'E')) {
            size_t q = p_ + 1;
            if (q < s_.size() && (s_[q] == '+' || s_[q] == '-')) ++q;
            if (q < s_.size() && s_[q] >= '0' && s_[q] <= '9') {
                p_ = q;
                while (p_ < s_.size() && s_[p_] >= '0' && s_[p_] <= '9') ++p_;
            }
        }
        Rational r;
        if (!Rational::parse(s_.substr(a, p_ - a), r, err)) return fail(err, err);
        v = Value(r, true);
        return true;
    }

    bool root(int n, Value& v, std::string& err) {
        Value x;
        if (!postfix(x, err)) return false;
        return pow(x, Value(Rational(BigInt(1), BigInt(n)), true), err) && (v = x, true);
    }

    bool trig(char f, Value& v, std::string& err) {
        Value x;
        if (!postfix(x, err)) return false;
        bool deg = x.deg || degrees_;
        if (x.exact && !deg && x.r.isZero()) { v = Value(Rational(f == 'c' ? 1 : 0), true); return true; }
        int t = x.exact && deg ? exactTrigDeg(f, x.r) : NONE;
        if (t == UNDEFINED) return fail(err, "tan is undefined here");
        if (t != NONE) { v = Value(Rational(BigInt(t), BigInt(2)), true); return true; }
        double a = toDouble(x.r);
        if (deg) a = fmod(a, 360.0) * EXPR_PI / 180.0;
        if (f == 't' && fabs(cos(a)) < 1e-15) return fail(err, "tan is undefined here");
        return approx(f == 's' ? sin(a) : f == 'c' ? cos(a) : tan(a), v, err);
    }

    bool approx(double d, Value& v, std::string& err) {
        Rational r;
        if (!fromDouble(d, r, err)) return fail(err, err);
        v = Value(r, false);
        return true;
    }

    // n-th root of a non-negative BigInt, if it is a whole number.
    static bool intRoot(const BigInt& x, int n, BigInt& out) {
        int e = 0;
        double d = bigToDouble(x, e);
        if (e > 0) return false;  // too big to check via doubles
        long long g = llround(::pow(d, 1.0 / n));
        for (long long c = g > 0 ? g - 1 : 0; c <= g + 1; ++c) {
            BigInt b(c), p(1);
            for (int k = 0; k < n; ++k) p = p * b;
            if (p == x) { out = b; return true; }
        }
        return false;
    }

    enum { NONE = 99, UNDEFINED = 100 };

    // 2·f(angle) for an exact angle in degrees where the result is rational
    // (sin 30° = 1/2, cos 90° = 0, tan 45° = 1, ...); NONE when it is irrational.
    static int exactTrigDeg(char f, const Rational& deg) {
        if (!deg.isInteger()) return NONE;
        BigInt m = deg.num() % BigInt(360);
        if (m.isNeg()) m = m + BigInt(360);
        long a = 0;
        smallInt(m, a);
        if (f == 'c') a = (a + 90) % 360;  // cos(a) = sin(a + 90°)
        static const int sinAng[] = {0, 30, 90, 150, 180, 210, 270, 330};
        static const int sinVal[] = {0, 1, 2, 1, 0, -1, -2, -1};
        static const int tanAng[] = {0, 45, 90, 135, 180, 225, 270, 315};
        static const int tanVal[] = {0, 2, UNDEFINED, -2, 0, 2, UNDEFINED, -2};
        const int* ang = f == 't' ? tanAng : sinAng;
        const int* val = f == 't' ? tanVal : sinVal;
        for (int k = 0; k < 8; ++k)
            if (ang[k] == a) return val[k];
        return NONE;
    }

    // v = v ^ e. Exact for small rational exponents p/q when the q-th root is exact.
    bool pow(Value& v, const Value& e, std::string& err) {
        long p = 0, q = 0;
        bool small = e.exact && smallInt(e.r.num(), p) && smallInt(e.r.den(), q) && p >= -256 && p <= 256 && q <= 12;
        bool neg = v.r.num().isNeg();
        if (neg && small && q % 2 == 0) return fail(err, "not a real number");
        if (v.r.isZero() && e.r.num().isNeg()) return fail(err, "division by zero");
        if (small) {
            Rational b = v.r;
            BigInt rn, rd;
            bool ok = q == 1;  // integer powers stay rational, exact or not
            if (!ok && v.exact && intRoot(v.r.num().abs(), (int)q, rn) && intRoot(v.r.den(), (int)q, rd)) {
                b = Rational(neg ? -rn : rn, rd);
                ok = true;
            }
            if (ok) {
                Rational r(1);
                for (long i = 0; i < (p < 0 ? -p : p); ++i) {
                    r = r * b;
                    if (r.num().limbs() > MAX_LIMBS || r.den().limbs() > MAX_LIMBS) return fail(err, "number too large");
                }
                v = Value(p < 0 ? Rational(r.den(), r.num()) : r, v.exact);
                return true;
            }
        }
        double b = toDouble(v.r), x = toDouble(e.r);
        if (neg) {
            if (!small) return fail(err, "not a real number");
            return approx((p % 2 ? -1 : 1) * ::pow(-b, x), v, err);  // odd root of a negative
        }
        return approx(::pow(b, x), v, err);
    }
};

// Parses one cell. `degrees` selects the unit for sin/cos/tan arguments without °.
inline bool evalCell(const std::string& s, bool degrees, Value& out, std::string& err) {
    ExprParser p(s, degrees);
    return p.parse(out, err);
}
