// Dense row-major matrix of rationals. `approx[i]` marks entries that came from
// an irrational value (√2, sin 1, π…) and are only accurate to double precision.
#pragma once
#include "rational.hpp"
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
