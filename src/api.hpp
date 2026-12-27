// Text in, JSON out: what the web server (server.cpp) and the website (wasm.cpp) both answer with.
#pragma once
#include "expr.hpp"
#include "matrix.hpp"

#include <chrono>
#include <cstdio>
#include <sstream>
#include <string>
#include <vector>

#ifdef _WIN32
#  define WIN32_LEAN_AND_MEAN
#  include <winsock2.h>
#  include <windows.h>
#endif

static const int MAX_DIM = 64;
static const int MAX_CHAIN = 11;       // up to 10 multiplications in one request
static const int DECIMAL_DIGITS = 3;   // what the GUI shows
static const int FULL_DIGITS = 15;     // inexact values handed back for reuse

inline std::string jsonEscape(const std::string& s) {
    std::string o;
    for (size_t i = 0; i < s.size(); ++i) {
        unsigned char c = (unsigned char)s[i];
        if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
        else if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; }
        else o += (char)c;
    }
    return o;
}

inline std::string errorJson(const std::string& msg, int cellMatrix = -1, int cellIndex = -1) {
    std::ostringstream o;
    o << "{\"ok\":false,\"error\":\"" << jsonEscape(msg) << "\"";
    if (cellMatrix >= 0) o << ",\"matrix\":\"" << (char)('A' + cellMatrix) << "\",\"index\":" << cellIndex;
    o << "}";
    return o.str();
}

// High-resolution wall clock in microseconds (MinGW's steady_clock is too coarse).
inline double nowUs() {
#ifdef _WIN32
    static LARGE_INTEGER freq, base;
    if (!freq.QuadPart) { QueryPerformanceFrequency(&freq); QueryPerformanceCounter(&base); }
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    return (double)(t.QuadPart - base.QuadPart) * 1e6 / (double)freq.QuadPart;
#else
    return std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now().time_since_epoch()).count();
#endif
}

inline bool readMatrix(std::istringstream& in, Matrix& M, int which, bool degrees, std::string& resp) {
    std::string name(1, (char)('A' + which));
    long r = 0, c = 0;
    if (!(in >> r >> c)) { resp = errorJson("missing size for matrix " + name); return false; }
    if (r < 1 || c < 1 || r > MAX_DIM || c > MAX_DIM) {
        resp = errorJson("matrix " + name + " size must be between 1 and 64");
        return false;
    }
    M = Matrix((int)r, (int)c);
    for (long i = 0; i < r * c; ++i) {
        std::string tok, err;
        if (!(in >> tok)) { resp = errorJson("matrix " + name + " has too few entries", which, (int)i); return false; }
        Value v;
        if (!evalCell(tok, degrees, v, err)) { resp = errorJson(err, which, (int)i); return false; }
        M.a[i] = v.r;
        M.approx[i] = !v.exact;
    }
    return true;
}

inline std::string resultJson(const Matrix& C, double us) {
    std::ostringstream o;
    char usBuf[32];
    snprintf(usBuf, sizeof usBuf, "%.3f", us);
    o << "{\"ok\":true,\"rows\":" << C.rows << ",\"cols\":" << C.cols << ",\"us\":" << usBuf << ",\"cells\":[";
    for (size_t i = 0; i < C.a.size(); ++i) {
        bool exact = false, full = false;
        std::string dec = C.a[i].decimal(DECIMAL_DIGITS, exact);
        std::string f = C.approx[i] ? C.a[i].decimal(FULL_DIGITS, full) : C.a[i].str();
        if (i) o << ",";
        o << "{\"f\":\"" << f << "\",\"d\":\"" << dec << "\",\"x\":" << (exact && !C.approx[i] ? "true" : "false")
          << ",\"a\":" << (C.approx[i] ? "true" : "false") << "}";
    }
    o << "]}";
    return o.str();
}

inline std::string inverseApi(const std::string& body, bool degrees) {
    std::istringstream in(body);
    Matrix A, inv;
    std::string resp, err;
    if (!readMatrix(in, A, 0, degrees, resp)) return resp;
    double t0 = nowUs();
    if (!inverse(A, inv, err)) return errorJson(err);
    return resultJson(inv, nowUs() - t0);
}

inline std::string multiplyApi(const std::string& body, bool degrees) {
    std::istringstream in(body);
    std::vector<Matrix> ms;
    std::string resp, err;
    while (in >> std::ws, !in.eof()) {
        if ((int)ms.size() == MAX_CHAIN) return errorJson("at most 11 matrices (10 multiplications) at once");
        ms.push_back(Matrix());
        if (!readMatrix(in, ms.back(), (int)ms.size() - 1, degrees, resp)) return resp;
    }
    if (ms.size() < 2) return errorJson(ms.empty() ? "missing size for matrix A" : "missing size for matrix B");
    for (size_t k = 0; k + 1 < ms.size(); ++k) {
        if (ms[k].cols != ms[k + 1].rows) {
            char n1 = (char)('A' + k), n2 = (char)('A' + k + 1);
            std::ostringstream m;
            m << "dimension mismatch: " << n1 << " has " << ms[k].cols << " columns but " << n2 << " has " << ms[k + 1].rows << " rows";
            return errorJson(m.str());
        }
    }

    double t0 = nowUs();
    Matrix C = ms[0];
    for (size_t k = 1; k < ms.size(); ++k) {
        Matrix next;
        multiply(C, ms[k], next, err);
        C = next;
        // Inexact entries are only good to double precision anyway; trimming them
        // to 20 places stops their fractions from growing with every multiplication.
        for (size_t i = 0; i < C.a.size(); ++i) {
            if (!C.approx[i]) continue;
            bool exact;
            Rational::parse(C.a[i].decimal(20, exact), C.a[i], err);
        }
    }
    return resultJson(C, nowUs() - t0);
}
