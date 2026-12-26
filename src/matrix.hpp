// Dense row-major matrix of rationals. `approx[i]` marks entries that came from
// an irrational value (√2, sin 1, π…) and are only accurate to double precision.
#pragma once
#include "rational.hpp"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <algorithm>
#include <vector>
#include <string>

struct Matrix {
    int rows, cols;
    std::vector<Rational> a;
    std::vector<char> approx;

    Matrix() : rows(0), cols(0) {}
    Matrix(int r, int c) : rows(r), cols(c), a((size_t)r * c), approx((size_t)r * c, 0) {}

    Rational& at(int i, int j) { return a[(size_t)i * cols + j]; }
    const Rational& at(int i, int j) const { return a[(size_t)i * cols + j]; }
};

// C = A * B. Returns false (and sets err) if the inner dimensions differ.
inline bool multiply(const Matrix& A, const Matrix& B, Matrix& C, std::string& err) {
    if (A.cols != B.rows) {
        err = "dimension mismatch: A has " + BigInt(A.cols).str() + " columns but B has " +
              BigInt(B.rows).str() + " rows";
        return false;
    }
    C = Matrix(A.rows, B.cols);
    // Each dot product is accumulated as an unreduced fraction num/den and
    // reduced to lowest terms only once at the end (one gcd per cell instead
    // of one per term). Integer inputs never touch a gcd at all.
    for (int i = 0; i < A.rows; ++i) {
        for (int j = 0; j < B.cols; ++j) {
            BigInt num(0), den(1);
            char inexact = 0;
            for (int k = 0; k < A.cols; ++k) {
                const Rational& x = A.at(i, k);
                const Rational& y = B.at(k, j);
                if (x.isZero() || y.isZero()) continue;
                inexact |= A.approx[(size_t)i * A.cols + k] | B.approx[(size_t)k * B.cols + j];
                BigInt tn = x.num() * y.num();
                BigInt td = x.den().isOne() ? y.den() : (y.den().isOne() ? x.den() : x.den() * y.den());
                if (td == den) num = num + tn;
                else if (td.isOne()) num = num + tn * den;
                else if (den.isOne()) { num = num * td + tn; den = td; }
                else { num = num * td + tn * den; den = den * td; }
            }
            C.at(i, j) = Rational(num, den);
            C.approx[(size_t)i * C.cols + j] = inexact;
        }
    }
    return true;
}

// inv = A^-1 by Gauss-Jordan elimination. Rational input gives an exact inverse; if any entry
// is inexact the whole thing is done in double precision with partial pivoting.
// Returns false (and sets err) if A isn't square or has no inverse.
inline bool inverse(const Matrix& A, Matrix& inv, std::string& err) {
    const int n = A.rows;
    if (A.cols != n) { err = "only square matrices have an inverse"; return false; }
    bool approx = false;
    for (size_t i = 0; i < A.approx.size(); ++i) approx = approx || A.approx[i];
    inv = Matrix(n, n);

    if (!approx) {
        Matrix m = A;
        for (int i = 0; i < n; ++i) inv.at(i, i) = Rational(1);
        for (int c = 0; c < n; ++c) {
            int p = c;
            while (p < n && m.at(p, c).isZero()) ++p;
            if (p == n) { err = "no inverse"; return false; }
            if (p != c) for (int j = 0; j < n; ++j) { std::swap(m.at(p, j), m.at(c, j)); std::swap(inv.at(p, j), inv.at(c, j)); }
            const Rational f(m.at(c, c).den(), m.at(c, c).num());
            for (int j = 0; j < n; ++j) { m.at(c, j) = m.at(c, j) * f; inv.at(c, j) = inv.at(c, j) * f; }
            for (int i = 0; i < n; ++i) {
                if (i == c || m.at(i, c).isZero()) continue;
                const Rational g = m.at(i, c);
                for (int j = 0; j < n; ++j) {
                    m.at(i, j) = m.at(i, j) - g * m.at(c, j);
                    inv.at(i, j) = inv.at(i, j) - g * inv.at(c, j);
                }
            }
        }
        return true;
    }

    std::vector<double> m((size_t)n * n), v((size_t)n * n, 0.0);
    double biggest = 0;
    for (size_t i = 0; i < m.size(); ++i) {
        bool exact;
        m[i] = strtod(A.a[i].decimal(25, exact).c_str(), NULL);
        biggest = std::max(biggest, std::fabs(m[i]));
    }
    for (int i = 0; i < n; ++i) v[(size_t)i * n + i] = 1;
    for (int c = 0; c < n; ++c) {
        int p = c;
        for (int i = c + 1; i < n; ++i) if (std::fabs(m[(size_t)i * n + c]) > std::fabs(m[(size_t)p * n + c])) p = i;
        if (std::fabs(m[(size_t)p * n + c]) <= biggest * 1e-13) { err = "no inverse"; return false; }
        if (p != c) for (int j = 0; j < n; ++j) { std::swap(m[(size_t)p * n + j], m[(size_t)c * n + j]); std::swap(v[(size_t)p * n + j], v[(size_t)c * n + j]); }
        const double f = m[(size_t)c * n + c];
        for (int j = 0; j < n; ++j) { m[(size_t)c * n + j] /= f; v[(size_t)c * n + j] /= f; }
        for (int i = 0; i < n; ++i) {
            const double g = m[(size_t)i * n + c];
            if (i == c || g == 0) continue;
            for (int j = 0; j < n; ++j) { m[(size_t)i * n + j] -= g * m[(size_t)c * n + j]; v[(size_t)i * n + j] -= g * v[(size_t)c * n + j]; }
        }
    }
    for (size_t i = 0; i < v.size(); ++i) {
        char buf[40];
        snprintf(buf, sizeof buf, "%.17g", v[i]);
        if (!Rational::parse(buf, inv.a[i], err)) return false;
        inv.approx[i] = 1;
    }
    return true;
}
