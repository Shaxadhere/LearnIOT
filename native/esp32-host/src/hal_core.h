#pragma once
// Internal interfaces shared by the host-layer sources (not part of the Arduino API).
#include <stdint.h>

#include <string>
#include <utility>
#include <vector>

namespace hal {

// ---- JSON (tiny, enough for the bridge protocol) ----
struct JVal {
  enum Kind { Null, Bool, Num, Str, Arr, Obj } kind = Null;
  bool b = false;
  double num = 0;
  std::string str;
  std::vector<JVal> arr;
  std::vector<std::pair<std::string, JVal>> obj;
  const JVal* get(const char* key) const;
  double numOr(const char* key, double dflt) const;
  bool boolOr(const char* key, bool dflt) const;
  std::string strOr(const char* key, const char* dflt) const;
};
bool parseJson(const std::string& text, JVal& out);

class JsonOut {
 public:
  explicit JsonOut(const char* type);
  JsonOut& num(const char* k, double v);
  JsonOut& integer(const char* k, long long v);
  JsonOut& str(const char* k, const std::string& v);
  JsonOut& boolean(const char* k, bool v);
  JsonOut& null(const char* k);
  JsonOut& bytes(const char* k, const uint8_t* d, size_t n);
  std::string done() const;

 private:
  void key(const char* k);
  std::string s_;
};
std::string jsonEscape(const std::string& s);

// ---- bridge ----
void send(const std::string& jsonLine);
/** Sends a request (an `id` is added) and waits for the matching `res`. False on timeout. */
bool request(JsonOut& msg, JVal& res, int timeoutMs = 1000);
/** Fire-and-forget request: an id is assigned but the answer is discarded. */
void requestAsync(JsonOut& msg);

std::string b64enc(const uint8_t* data, size_t n);
std::string b64dec(const std::string& s);

// ---- state ----
const std::string& stateDir();
/** "poweron" | "timer" | "ext1" | "sw" | "wdt" */
const std::string& wakeCause();
uint64_t ext1Status();
double pinVolts(int pin);  // NAN = floating
uint64_t nowMicros();      // since boot (monotonic)

// ---- shutdown paths ----
void flushAllUarts();
void saveRtc(bool keepRam);
[[noreturn]] void exitNow(int code);

// ---- hooks implemented by peripheral sources ----
void uartRx(int u, const std::string& bytes);
void canRx(uint32_t id, bool ext, bool rtr, const std::vector<uint8_t>& data);
void canState(const std::string& state, uint32_t tec, uint32_t rec);
void startUartFlusher();
void registerMainTask();

}  // namespace hal
