// The website's engine: the same code as the desktop one, compiled to WebAssembly.
// Built by tools/site.mjs and called from web/engine-worker.js.
#include "api.hpp"
#include <cstring>
#include <emscripten.h>

extern "C" EMSCRIPTEN_KEEPALIVE const char* api(const char* path, const char* body, int degrees) {
    static std::string reply;
    if (!strcmp(path, "multiply")) reply = multiplyApi(body, degrees != 0);
    else if (!strcmp(path, "inverse")) reply = inverseApi(body, degrees != 0);
    else reply = errorJson("unknown request");
    return reply.c_str();
}
