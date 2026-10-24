// Exact rational numbers on top of BigInt. Always kept in lowest terms with a
// positive denominator, so equal values have identical representations.
#pragma once
#include "bigint.hpp"
#include <string>

class Rational {
public:
    Rational() : num_(0), den_(1) {}
    Rational(long long n) : num_(n), den_(1) {}
    Rational(const BigInt& n, const BigInt& d) : num_(n), den_(d) { normalize(); }

    const BigInt& num() const { return num_; }
    const BigInt& den() const { return den_; }
    bool isInteger() const { return den_.isOne(); }
    bool isZero() const { return num_.isZero(); }

    friend Rational operator+(const Rational& a, const Rational& b) {
        if (a.isZero()) return b;
        if (b.isZero()) return a;
        if (a.isInteger() && b.isInteger()) return fromParts(a.num_ + b.num_, BigInt(1));
        if (a.den_ == b.den_) return Rational(a.num_ + b.num_, a.den_);
        return Rational(a.num_ * b.den_ + b.num_ * a.den_, a.den_ * b.den_);
    }
    friend Rational operator-(const Rational& a, const Rational& b) { return a + fromParts(-b.num_, b.den_); }

    friend Rational operator*(const Rational& a, const Rational& b) {
        if (a.isZero() || b.isZero()) return Rational();
        if (a.isInteger() && b.isInteger()) return fromParts(a.num_ * b.num_, BigInt(1));
        // Cross-cancel first so intermediate values stay small.
        BigInt g1 = BigInt::gcd(a.num_, b.den_);
        BigInt g2 = BigInt::gcd(b.num_, a.den_);
        return fromParts((a.num_ / g1) * (b.num_ / g2), (a.den_ / g2) * (b.den_ / g1));
    }

    friend bool operator==(const Rational& a, const Rational& b) { return a.num_ == b.num_ && a.den_ == b.den_; }
    friend bool operator!=(const Rational& a, const Rational& b) { return !(a == b); }

    // "p" or "p/q" — exact, and parseable back by parse().
    std::string str() const { return isInteger() ? num_.str() : num_.str() + "/" + den_.str(); }

    // Decimal rendering rounded (half away from zero) to at most `digits`
    // fractional digits. `exact` reports whether no rounding happened.
    std::string decimal(int digits, bool& exact) const {
        BigInt scale = BigInt::pow10(digits);
        BigInt scaled = num_.abs() * scale;
        BigInt q, r;
        BigInt::divmod(scaled, den_, q, r);
        exact = r.isZero();
        if (!exact && !((r + r) - den_).isNeg()) q = q + BigInt(1);  // round half up on |value|
        std::string s = q.str();
        if ((int)s.size() <= digits) s = std::string(digits - s.size() + 1, '0') + s;
        std::string ip = s.substr(0, s.size() - digits);
        std::string fp = s.substr(s.size() - digits);
        while (!fp.empty() && fp[fp.size() - 1] == '0') fp.erase(fp.size() - 1);
        std::string out = ip;
        if (!fp.empty()) out += "." + fp;
        bool isZeroOut = (out == "0");
        if (num_.isNeg() && !isZeroOut) out = "-" + out;
        return out;
    }

    // Accepts: integers "-12", decimals "3.25" ".5" "7.", scientific "1.5e-3",
    // and fractions of any of these "1/3", "-2.5/0.5". Leading/trailing spaces ok.
    // Returns false and fills `err` on invalid input or division by zero.
    static bool parse(const std::string& raw, Rational& out, std::string& err) {
        std::string s = trimSpaces(raw);
        if (s.empty()) { out = Rational(); return true; }
        size_t slash = s.find('/');
        if (slash == std::string::npos) return parseDecimal(s, out, err);
        if (s.find('/', slash + 1) != std::string::npos) { err = "too many '/'"; return false; }
        Rational n, d;
        if (!parseDecimal(trimSpaces(s.substr(0, slash)), n, err)) return false;
        if (!parseDecimal(trimSpaces(s.substr(slash + 1)), d, err)) return false;
        if (d.isZero()) { err = "division by zero"; return false; }
        // n / d  ==  (n.num * d.den) / (n.den * d.num)
        out = Rational(n.num_ * d.den_, n.den_ * d.num_);
        return true;
    }

private:
    BigInt num_, den_;

    static Rational fromParts(const BigInt& n, const BigInt& d) {  // already normalized
        Rational r;
        r.num_ = n;
        r.den_ = d;
        return r;
    }

    void normalize() {
        if (den_.isNeg()) { num_ = -num_; den_ = -den_; }
        if (num_.isZero()) { den_ = BigInt(1); return; }
        if (den_.isOne()) return;
        BigInt g = BigInt::gcd(num_, den_);
        if (!g.isOne()) { num_ = num_ / g; den_ = den_ / g; }
    }

    static std::string trimSpaces(const std::string& s) {
        size_t a = 0, b = s.size();
        while (a < b && (s[a] == ' ' || s[a] == '\t')) ++a;
        while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\t')) --b;
        return s.substr(a, b - a);
    }

    static bool parseDecimal(const std::string& s, Rational& out, std::string& err) {
        size_t i = 0;
        bool neg = false;
        if (i < s.size() && (s[i] == '+' || s[i] == '-')) { neg = s[i] == '-'; ++i; }
        std::string intPart, fracPart;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') intPart += s[i++];
        if (i < s.size() && s[i] == '.') {
            ++i;
            while (i < s.size() && s[i] >= '0' && s[i] <= '9') fracPart += s[i++];
        }
        if (intPart.empty() && fracPart.empty()) { err = "not a number: '" + s + "'"; return false; }
        long exp10 = 0;
        if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
            ++i;
            bool eneg = false;
            if (i < s.size() && (s[i] == '+' || s[i] == '-')) { eneg = s[i] == '-'; ++i; }
            if (i >= s.size()) { err = "bad exponent in '" + s + "'"; return false; }
            while (i < s.size() && s[i] >= '0' && s[i] <= '9') {
                exp10 = exp10 * 10 + (s[i++] - '0');
                if (exp10 > 4000) { err = "exponent too large in '" + s + "'"; return false; }
            }
            if (eneg) exp10 = -exp10;
        }
        if (i != s.size()) { err = "not a number: '" + s + "'"; return false; }
        if (intPart.size() + fracPart.size() > 4000) { err = "number too long"; return false; }

        BigInt mant;
        BigInt::parse(intPart + fracPart, mant);
        if (neg) mant = -mant;
        long scale = (long)fracPart.size() - exp10;  // value = mant / 10^scale
        if (scale >= 0) out = Rational(mant, BigInt::pow10((int)scale));
        else out = Rational(mant * BigInt::pow10((int)-scale), BigInt(1));
        return true;
    }
};
