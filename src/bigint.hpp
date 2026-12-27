// Arbitrary-precision signed integer (base 1e9 limbs, little endian).
// Small and dependency-free: enough for exact rational matrix arithmetic.
#pragma once
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>
#include <algorithm>

class BigInt {
public:
    static const uint32_t BASE = 1000000000u;

    BigInt() : neg_(false) {}
    BigInt(long long v) : neg_(v < 0) {
        unsigned long long u = v < 0 ? 0ULL - (unsigned long long)v : (unsigned long long)v;
        while (u) { d_.push_back((uint32_t)(u % BASE)); u /= BASE; }
    }

    // Parses an optionally signed run of decimal digits. Returns false on bad input.
    static bool parse(const std::string& s, BigInt& out) {
        out = BigInt();
        size_t i = 0;
        bool neg = false;
        if (i < s.size() && (s[i] == '+' || s[i] == '-')) { neg = s[i] == '-'; ++i; }
        if (i >= s.size()) return false;
        for (size_t k = i; k < s.size(); ++k)
            if (s[k] < '0' || s[k] > '9') return false;
        for (size_t end = s.size(); end > i; ) {
            size_t start = end >= i + 9 ? end - 9 : i;
            uint32_t limb = 0;
            for (size_t k = start; k < end; ++k) limb = limb * 10 + (uint32_t)(s[k] - '0');
            out.d_.push_back(limb);
            end = start;
        }
        out.trim();
        out.neg_ = neg && !out.isZero();
        return true;
    }

    std::string str() const {
        if (d_.empty()) return "0";
        std::string s = neg_ ? "-" : "";
        char buf[16];
        snprintf(buf, sizeof buf, "%u", d_.back());
        s += buf;
        for (size_t i = d_.size() - 1; i-- > 0; ) {
            snprintf(buf, sizeof buf, "%09u", d_[i]);
            s += buf;
        }
        return s;
    }

    bool isZero() const { return d_.empty(); }
    size_t limbs() const { return d_.size(); }   // 9 decimal digits each
    bool isNeg() const { return neg_; }
    bool isOne() const { return !neg_ && d_.size() == 1 && d_[0] == 1; }
    BigInt abs() const { BigInt r = *this; r.neg_ = false; return r; }
    BigInt operator-() const { BigInt r = *this; if (!r.isZero()) r.neg_ = !r.neg_; return r; }

    friend bool operator==(const BigInt& a, const BigInt& b) { return a.neg_ == b.neg_ && a.d_ == b.d_; }
    friend bool operator!=(const BigInt& a, const BigInt& b) { return !(a == b); }

    friend BigInt operator+(const BigInt& a, const BigInt& b) {
        BigInt r;
        if (a.neg_ == b.neg_) {
            r.d_ = addAbs(a.d_, b.d_);
            r.neg_ = a.neg_;
        } else {
            int c = cmpAbs(a.d_, b.d_);
            if (c == 0) return BigInt();
            if (c > 0) { r.d_ = subAbs(a.d_, b.d_); r.neg_ = a.neg_; }
            else       { r.d_ = subAbs(b.d_, a.d_); r.neg_ = b.neg_; }
        }
        r.trim();
        if (r.isZero()) r.neg_ = false;
        return r;
    }
    friend BigInt operator-(const BigInt& a, const BigInt& b) { return a + (-b); }

    friend BigInt operator*(const BigInt& a, const BigInt& b) {
        BigInt r;
        if (a.isZero() || b.isZero()) return r;
        r.d_ = mulAbs(a.d_, b.d_);
        r.neg_ = a.neg_ != b.neg_;
        r.trim();
        return r;
    }

    // Truncating division: a = q*b + r, |r| < |b|, sign(r) == sign(a). b must be non-zero.
    static void divmod(const BigInt& a, const BigInt& b, BigInt& q, BigInt& r) {
        q = BigInt(); r = BigInt();
        divmodAbs(a.d_, b.d_, q.d_, r.d_);
        q.trim(); r.trim();
        q.neg_ = !q.isZero() && (a.neg_ != b.neg_);
        r.neg_ = !r.isZero() && a.neg_;
    }
    friend BigInt operator/(const BigInt& a, const BigInt& b) { BigInt q, r; divmod(a, b, q, r); return q; }
    friend BigInt operator%(const BigInt& a, const BigInt& b) { BigInt q, r; divmod(a, b, q, r); return r; }

    static BigInt gcd(BigInt a, BigInt b) {
        a.neg_ = false; b.neg_ = false;
        while (!b.isZero()) { BigInt t = a % b; a = b; b = t; }
        return a;
    }

    static BigInt pow10(int n) {
        BigInt r(1);
        BigInt ten9(1000000000LL);
        while (n >= 9) { r = r * ten9; n -= 9; }
        long long p = 1;
        while (n-- > 0) p *= 10;
        return r * BigInt(p);
    }

private:
    typedef std::vector<uint32_t> Limbs;
    bool neg_;
    Limbs d_;

    void trim() { while (!d_.empty() && d_.back() == 0) d_.pop_back(); }
    static void trim(Limbs& v) { while (!v.empty() && v.back() == 0) v.pop_back(); }

    static int cmpAbs(const Limbs& a, const Limbs& b) {
        if (a.size() != b.size()) return a.size() < b.size() ? -1 : 1;
        for (size_t i = a.size(); i-- > 0; )
            if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
        return 0;
    }
    static Limbs addAbs(const Limbs& a, const Limbs& b) {
        Limbs r(std::max(a.size(), b.size()) + 1, 0);
        uint32_t carry = 0;
        for (size_t i = 0; i < r.size(); ++i) {
            uint64_t s = (uint64_t)carry + (i < a.size() ? a[i] : 0) + (i < b.size() ? b[i] : 0);
            r[i] = (uint32_t)(s % BASE);
            carry = (uint32_t)(s / BASE);
        }
        trim(r);
        return r;
    }
    // Requires |a| >= |b|.
    static Limbs subAbs(const Limbs& a, const Limbs& b) {
        Limbs r(a.size(), 0);
        int64_t borrow = 0;
        for (size_t i = 0; i < a.size(); ++i) {
            int64_t s = (int64_t)a[i] - borrow - (i < b.size() ? b[i] : 0);
            borrow = s < 0;
            if (s < 0) s += BASE;
            r[i] = (uint32_t)s;
        }
        trim(r);
        return r;
    }
    static Limbs mulAbs(const Limbs& a, const Limbs& b) {
        std::vector<uint64_t> acc(a.size() + b.size() + 1, 0);
        for (size_t i = 0; i < a.size(); ++i) {
            uint64_t carry = 0;
            for (size_t j = 0; j < b.size(); ++j) {
                uint64_t cur = acc[i + j] + (uint64_t)a[i] * b[j] + carry;
                acc[i + j] = cur % BASE;
                carry = cur / BASE;
            }
            size_t k = i + b.size();
            while (carry) {
                uint64_t cur = acc[k] + carry;
                acc[k] = cur % BASE;
                carry = cur / BASE;
                ++k;
            }
        }
        Limbs r(acc.size());
        for (size_t i = 0; i < acc.size(); ++i) r[i] = (uint32_t)acc[i];
        trim(r);
        return r;
    }
    static Limbs mulSmall(const Limbs& a, uint32_t m) {
        Limbs r(a.size() + 1, 0);
        uint64_t carry = 0;
        for (size_t i = 0; i < a.size(); ++i) {
            uint64_t cur = (uint64_t)a[i] * m + carry;
            r[i] = (uint32_t)(cur % BASE);
            carry = cur / BASE;
        }
        r[a.size()] = (uint32_t)carry;
        trim(r);
        return r;
    }
    static void divmodAbs(const Limbs& a, const Limbs& b, Limbs& q, Limbs& r) {
        q.assign(a.size(), 0);
        r.clear();
        if (b.size() == 1) {  // fast path: single-limb divisor
            uint64_t rem = 0;
            for (size_t i = a.size(); i-- > 0; ) {
                uint64_t cur = rem * BASE + a[i];
                q[i] = (uint32_t)(cur / b[0]);
                rem = cur % b[0];
            }
            if (rem) r.push_back((uint32_t)rem);
            trim(q);
            return;
        }
        // Schoolbook long division; each quotient limb is estimated from the
        // leading limbs and then corrected, so it is exact.
        for (size_t i = a.size(); i-- > 0; ) {
            r.insert(r.begin(), a[i]);
            trim(r);
            if (cmpAbs(r, b) < 0) { q[i] = 0; continue; }
            uint32_t lo = 0, hi = BASE - 1;
            {
                // Estimate from the top two limbs with doubles, then bracket it.
                double rTop = (double)r.back();
                if (r.size() >= 2) rTop = rTop * BASE + r[r.size() - 2];
                double bTop = (double)b.back();
                if (b.size() >= 2) bTop = bTop * BASE + b[b.size() - 2];
                double est = rTop / bTop;
                if (r.size() > b.size()) est *= BASE;
                if (est < 0) est = 0;
                if (est > BASE - 1) est = BASE - 1;
                uint32_t e = (uint32_t)est;
                lo = e > 2 ? e - 2 : 0;
                hi = e + 2 > BASE - 1 ? BASE - 1 : e + 2;
                // Guard: make sure the bracket is valid, otherwise widen it.
                if (cmpAbs(mulSmall(b, lo), r) > 0) lo = 0;
                if (hi < BASE - 1 && cmpAbs(mulSmall(b, hi + 1), r) <= 0) hi = BASE - 1;
            }
            while (lo < hi) {
                uint32_t mid = lo + (hi - lo + 1) / 2;
                if (cmpAbs(mulSmall(b, mid), r) <= 0) lo = mid; else hi = mid - 1;
            }
            q[i] = lo;
            if (lo) r = subAbs(r, mulSmall(b, lo));
        }
        trim(q);
        trim(r);
    }
};
