// Matrix Multiplier — C++ backend.
// Serves the web GUI from ./web and exposes a chained multiply API.
//
//   GET  /api/ping      -> {"ok":true,...}
//   POST /api/multiply[?angle=deg]
//        body: "rA cA  a11 a12 ...  rB cB  b11 b12 ...  [rC cC ...]" (2 to 11 matrices, whitespace separated)
//        cells may be expressions: 1/3, 2√3, sqrt(2), sin(30), cos(pi/3), 2^0.5, ...
//        -> {"ok":true,"rows":r,"cols":c,"us":t,"cells":[{"f":"1/3","d":"0.333","x":false,"a":false},...]}
//   POST /api/inverse[?angle=deg]   body: one square matrix, same format and reply
//           f: exact fraction, or the value to 15 places when a = true (came from an irrational input)
//           d: rounded to 3 places;  x: d is the exact value
//
// Single-threaded select() loop: no thread support needed (works with old MinGW).
#include "expr.hpp"
#include "matrix.hpp"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <chrono>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

#ifdef _WIN32
#  define WIN32_LEAN_AND_MEAN
#  include <winsock2.h>
#  include <windows.h>
#  include <shellapi.h>
   typedef SOCKET sock_t;
#  define CLOSESOCK closesocket
#  define BAD_SOCK INVALID_SOCKET
#else
#  include <arpa/inet.h>
#  include <netinet/in.h>
#  include <sys/select.h>
#  include <sys/socket.h>
#  include <unistd.h>
#  include <limits.h>
   typedef int sock_t;
#  define CLOSESOCK close
#  define BAD_SOCK (-1)
#endif

static const char* VERSION = "2.0.0";
static const int MAX_DIM = 64;
static const int MAX_CHAIN = 11;       // up to 10 multiplications in one request
static const int DECIMAL_DIGITS = 3;   // what the GUI shows
static const int FULL_DIGITS = 15;     // inexact values handed back for reuse
static const size_t MAX_REQUEST = 4 * 1024 * 1024;

static std::string g_webDir;

// ---------------------------------------------------------------- helpers

static std::string jsonEscape(const std::string& s) {
    std::string o;
    for (size_t i = 0; i < s.size(); ++i) {
        unsigned char c = (unsigned char)s[i];
        if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
        else if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; }
        else o += (char)c;
    }
    return o;
}

static std::string errorJson(const std::string& msg, int cellMatrix = -1, int cellIndex = -1) {
    std::ostringstream o;
    o << "{\"ok\":false,\"error\":\"" << jsonEscape(msg) << "\"";
    if (cellMatrix >= 0) o << ",\"matrix\":\"" << (char)('A' + cellMatrix) << "\",\"index\":" << cellIndex;
    o << "}";
    return o.str();
}

static bool readFile(const std::string& path, std::string& out) {
    std::ifstream f(path.c_str(), std::ios::binary);
    if (!f) return false;
    std::ostringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

static bool fileExists(const std::string& p) { std::ifstream f(p.c_str()); return (bool)f; }

static std::string exeDir() {
#ifdef _WIN32
    char buf[MAX_PATH];
    DWORD n = GetModuleFileNameA(NULL, buf, MAX_PATH);
    std::string p(buf, n);
#else
    char buf[PATH_MAX];
    ssize_t n = readlink("/proc/self/exe", buf, sizeof buf - 1);
    std::string p = n > 0 ? std::string(buf, n) : std::string(".");
#endif
    size_t s = p.find_last_of("\\/");
    return s == std::string::npos ? "." : p.substr(0, s);
}

static std::string findWebDir() {
    std::string d = exeDir();
    const char* cands[] = {"/web", "/../web", "/../../web"};
    for (size_t i = 0; i < 3; ++i)
        if (fileExists(d + cands[i] + "/index.html")) return d + cands[i];
    if (fileExists("web/index.html")) return "web";
    return "";
}

static const char* mimeFor(const std::string& path) {
    size_t dot = path.find_last_of('.');
    std::string ext = dot == std::string::npos ? "" : path.substr(dot + 1);
    if (ext == "html") return "text/html; charset=utf-8";
    if (ext == "css") return "text/css; charset=utf-8";
    if (ext == "js") return "application/javascript; charset=utf-8";
    if (ext == "svg") return "image/svg+xml";
    if (ext == "png") return "image/png";
    if (ext == "ico") return "image/x-icon";
    if (ext == "json") return "application/json";
    return "application/octet-stream";
}

static std::string httpResponse(int code, const char* status, const std::string& type, const std::string& body) {
    std::ostringstream o;
    o << "HTTP/1.1 " << code << " " << status << "\r\n"
      << "Content-Type: " << type << "\r\n"
      << "Content-Length: " << body.size() << "\r\n"
      << "Cache-Control: no-store\r\n"
      << "Access-Control-Allow-Origin: *\r\n"
      << "Access-Control-Allow-Headers: Content-Type\r\n"
      << "Connection: close\r\n\r\n"
      << body;
    return o.str();
}

// ---------------------------------------------------------------- API

// High-resolution wall clock in microseconds (MinGW's steady_clock is too coarse).
static double nowUs() {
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

static bool readMatrix(std::istringstream& in, Matrix& M, int which, bool degrees, std::string& resp) {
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

static std::string resultJson(const Matrix& C, double us) {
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

static std::string handleInverse(const std::string& body, bool degrees) {
    std::istringstream in(body);
    Matrix A, inv;
    std::string resp, err;
    if (!readMatrix(in, A, 0, degrees, resp)) return resp;
    double t0 = nowUs();
    if (!inverse(A, inv, err)) return errorJson(err);
    return resultJson(inv, nowUs() - t0);
}

static std::string handleMultiply(const std::string& body, bool degrees) {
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

static std::string route(const std::string& method, std::string path, const std::string& body) {
    size_t q = path.find('?');
    std::string query = q == std::string::npos ? "" : path.substr(q + 1);
    if (q != std::string::npos) path = path.substr(0, q);

    if (method == "OPTIONS") return httpResponse(204, "No Content", "text/plain", "");
    if (path == "/api/ping") {
        std::string b = std::string("{\"ok\":true,\"engine\":\"C++ exact rational engine\",\"version\":\"") + VERSION + "\"}";
        return httpResponse(200, "OK", "application/json", b);
    }
    if (path == "/api/multiply") {
        if (method != "POST") return httpResponse(405, "Method Not Allowed", "application/json", errorJson("use POST"));
        bool degrees = query.find("angle=deg") != std::string::npos;
        return httpResponse(200, "OK", "application/json", handleMultiply(body, degrees));
    }
    if (path == "/api/inverse") {
        if (method != "POST") return httpResponse(405, "Method Not Allowed", "application/json", errorJson("use POST"));
        return httpResponse(200, "OK", "application/json", handleInverse(body, query.find("angle=deg") != std::string::npos));
    }
    if (method != "GET" && method != "HEAD") return httpResponse(405, "Method Not Allowed", "text/plain", "method not allowed");

    if (path == "/") path = "/index.html";
    if (path.find("..") != std::string::npos || path.find('\\') != std::string::npos)
        return httpResponse(400, "Bad Request", "text/plain", "bad path");
    std::string data;
    if (g_webDir.empty() || !readFile(g_webDir + path, data))
        return httpResponse(404, "Not Found", "text/plain", "not found");
    return httpResponse(200, "OK", mimeFor(path), data);
}

// ---------------------------------------------------------------- HTTP plumbing

struct Client {
    sock_t s;
    std::string buf;
    std::chrono::steady_clock::time_point since;
};

// Returns true when `buf` holds a complete request; fills the out params.
static bool parseRequest(const std::string& buf, std::string& method, std::string& path, std::string& body, bool& bad) {
    bad = false;
    size_t he = buf.find("\r\n\r\n");
    if (he == std::string::npos) { bad = buf.size() > 64 * 1024; return false; }
    std::string head = buf.substr(0, he);
    std::istringstream hs(head);
    std::string version;
    hs >> method >> path >> version;
    if (method.empty() || path.empty()) { bad = true; return false; }
    size_t len = 0;
    std::string lower = head;
    for (size_t i = 0; i < lower.size(); ++i) lower[i] = (char)tolower((unsigned char)lower[i]);
    size_t cl = lower.find("\r\ncontent-length:");
    if (cl != std::string::npos) len = (size_t)strtoul(lower.c_str() + cl + 17, NULL, 10);
    if (len > MAX_REQUEST) { bad = true; return false; }
    if (buf.size() < he + 4 + len) return false;
    body = buf.substr(he + 4, len);
    return true;
}

static void sendAll(sock_t s, const std::string& data) {
    size_t off = 0;
    while (off < data.size()) {
        int n = send(s, data.data() + off, (int)(data.size() - off), 0);
        if (n <= 0) return;
        off += (size_t)n;
    }
}

static void openBrowser(const std::string& url) {
#ifdef _WIN32
    ShellExecuteA(NULL, "open", url.c_str(), NULL, NULL, SW_SHOWNORMAL);
#elif defined(__APPLE__)
    std::string cmd = "open '" + url + "' >/dev/null 2>&1 &";
    if (system(cmd.c_str())) {}
#else
    std::string cmd = "xdg-open '" + url + "' >/dev/null 2>&1 &";
    if (system(cmd.c_str())) {}
#endif
}

int main(int argc, char** argv) {
    int port = 8080;
    bool browser = true;
    for (int i = 1; i < argc; ++i) {
        std::string a = argv[i];
        if (a == "--port" && i + 1 < argc) port = atoi(argv[++i]);
        else if (a == "--no-browser") browser = false;
        else if (a == "--help" || a == "-h") {
            printf("usage: matrix_server [--port N] [--no-browser]\n");
            return 0;
        }
    }

#ifdef _WIN32
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) { fprintf(stderr, "WSAStartup failed\n"); return 1; }
#endif

    g_webDir = findWebDir();
    if (g_webDir.empty()) fprintf(stderr, "warning: web/ folder not found, only the API will work\n");

    sock_t ls = socket(AF_INET, SOCK_STREAM, 0);
    if (ls == BAD_SOCK) { fprintf(stderr, "socket() failed\n"); return 1; }
#ifndef _WIN32
    int yes = 1;
    setsockopt(ls, SOL_SOCKET, SO_REUSEADDR, (const char*)&yes, sizeof yes);
#endif
    sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = inet_addr("127.0.0.1");
    int bound = -1;
    for (int p = port; p < port + 20; ++p) {
        addr.sin_port = htons((unsigned short)p);
        if (bind(ls, (sockaddr*)&addr, sizeof addr) == 0) { bound = p; break; }
    }
    if (bound < 0 || listen(ls, 64) != 0) {
        fprintf(stderr, "could not listen on ports %d-%d\n", port, port + 19);
        return 1;
    }

    char url[64];
    snprintf(url, sizeof url, "http://localhost:%d/", bound);
    printf("Matrix Multiplier engine v%s\n", VERSION);
    printf("  GUI:      %s\n", url);
    printf("  web dir:  %s\n", g_webDir.empty() ? "(missing)" : g_webDir.c_str());
    printf("  Press Ctrl+C to stop.\n");
    fflush(stdout);
    if (browser) openBrowser(url);

    std::vector<Client> clients;
    for (;;) {
        fd_set rd;
        FD_ZERO(&rd);
        FD_SET(ls, &rd);
        sock_t maxfd = ls;
        for (size_t i = 0; i < clients.size(); ++i) {
            FD_SET(clients[i].s, &rd);
            if (clients[i].s > maxfd) maxfd = clients[i].s;
        }
        timeval tv;
        tv.tv_sec = 1;
        tv.tv_usec = 0;
        int n = select((int)maxfd + 1, &rd, NULL, NULL, &tv);
        if (n < 0) continue;

        if (FD_ISSET(ls, &rd) && clients.size() < 60) {
            sock_t cs = accept(ls, NULL, NULL);
            if (cs != BAD_SOCK) {
                Client c;
                c.s = cs;
                c.since = std::chrono::steady_clock::now();
                clients.push_back(c);
            }
        }

        std::chrono::steady_clock::time_point now = std::chrono::steady_clock::now();
        for (size_t i = 0; i < clients.size(); ) {
            Client& c = clients[i];
            bool done = false;
            if (FD_ISSET(c.s, &rd)) {
                char tmp[16384];
                int got = recv(c.s, tmp, sizeof tmp, 0);
                if (got <= 0) done = true;
                else {
                    c.buf.append(tmp, (size_t)got);
                    std::string method, path, body;
                    bool bad = false;
                    if (parseRequest(c.buf, method, path, body, bad)) {
                        std::string resp = route(method, path, body);
                        if (method == "HEAD") {
                            size_t he = resp.find("\r\n\r\n");
                            if (he != std::string::npos) resp = resp.substr(0, he + 4);
                        }
                        sendAll(c.s, resp);
                        done = true;
                    } else if (bad) {
                        sendAll(c.s, httpResponse(400, "Bad Request", "text/plain", "bad request"));
                        done = true;
                    }
                }
            } else if (std::chrono::duration_cast<std::chrono::seconds>(now - c.since).count() > 15) {
                done = true;  // idle (e.g. browser pre-connect) — drop it
            }
            if (done) {
                CLOSESOCK(c.s);
                clients.erase(clients.begin() + i);
            } else {
                ++i;
            }
        }
    }
}
