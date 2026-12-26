// LearnIOT simulated ESP32: process entry point, bridge I/O, GPIO/ADC, clocks, RTC memory,
// deep sleep, restarts, crash reporting and the task watchdog.
#include <Arduino.h>
#include <esp_sleep.h>
#include <esp_task_wdt.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>

#include <condition_variable>
#include <iostream>
#include <map>
#include <random>
#include <unordered_map>

#include "hal_core.h"

#ifdef __APPLE__
#include <mach-o/getsect.h>
#include <mach-o/ldsyms.h>
#endif

namespace hal {

// ============================================================================ JSON
const JVal* JVal::get(const char* key) const {
  if (kind != Obj) return nullptr;
  for (const auto& kv : obj)
    if (kv.first == key) return &kv.second;
  return nullptr;
}
double JVal::numOr(const char* key, double dflt) const {
  const JVal* v = get(key);
  return v && v->kind == Num ? v->num : dflt;
}
bool JVal::boolOr(const char* key, bool dflt) const {
  const JVal* v = get(key);
  return v && v->kind == Bool ? v->b : dflt;
}
std::string JVal::strOr(const char* key, const char* dflt) const {
  const JVal* v = get(key);
  return v && v->kind == Str ? v->str : std::string(dflt);
}

namespace {
struct Parser {
  const std::string& s;
  size_t i = 0;
  void ws() {
    while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) ++i;
  }
  bool lit(const char* w) {
    size_t n = strlen(w);
    if (s.compare(i, n, w) != 0) return false;
    i += n;
    return true;
  }
  static void putUtf8(std::string& out, unsigned cp) {
    if (cp < 0x80) out += static_cast<char>(cp);
    else if (cp < 0x800) {
      out += static_cast<char>(0xC0 | (cp >> 6));
      out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
      out += static_cast<char>(0xE0 | (cp >> 12));
      out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
      out += static_cast<char>(0x80 | (cp & 0x3F));
    }
  }
  bool str(std::string& out) {
    if (s[i] != '"') return false;
    ++i;
    while (i < s.size() && s[i] != '"') {
      char c = s[i++];
      if (c == '\\' && i < s.size()) {
        char e = s[i++];
        switch (e) {
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'u': {
            unsigned cp = static_cast<unsigned>(strtoul(s.substr(i, 4).c_str(), nullptr, 16));
            i += 4;
            putUtf8(out, cp);
            break;
          }
          default: out += e;
        }
      } else out += c;
    }
    if (i >= s.size()) return false;
    ++i;
    return true;
  }
  bool val(JVal& v) {
    ws();
    if (i >= s.size()) return false;
    char c = s[i];
    if (c == '{') {
      v.kind = JVal::Obj;
      ++i;
      ws();
      if (s[i] == '}') {
        ++i;
        return true;
      }
      for (;;) {
        ws();
        std::string k;
        if (!str(k)) return false;
        ws();
        if (s[i] != ':') return false;
        ++i;
        JVal child;
        if (!val(child)) return false;
        v.obj.emplace_back(std::move(k), std::move(child));
        ws();
        if (s[i] == ',') {
          ++i;
          continue;
        }
        if (s[i] == '}') {
          ++i;
          return true;
        }
        return false;
      }
    }
    if (c == '[') {
      v.kind = JVal::Arr;
      ++i;
      ws();
      if (s[i] == ']') {
        ++i;
        return true;
      }
      for (;;) {
        JVal child;
        if (!val(child)) return false;
        v.arr.push_back(std::move(child));
        ws();
        if (s[i] == ',') {
          ++i;
          continue;
        }
        if (s[i] == ']') {
          ++i;
          return true;
        }
        return false;
      }
    }
    if (c == '"') {
      v.kind = JVal::Str;
      return str(v.str);
    }
    if (lit("true")) {
      v.kind = JVal::Bool;
      v.b = true;
      return true;
    }
    if (lit("false")) {
      v.kind = JVal::Bool;
      v.b = false;
      return true;
    }
    if (lit("null")) {
      v.kind = JVal::Null;
      return true;
    }
    char* end = nullptr;
    v.num = strtod(s.c_str() + i, &end);
    if (end == s.c_str() + i) return false;
    i = static_cast<size_t>(end - s.c_str());
    v.kind = JVal::Num;
    return true;
  }
};
}  // namespace

bool parseJson(const std::string& text, JVal& out) {
  Parser p{text};
  return p.val(out);
}

std::string jsonEscape(const std::string& in) {
  std::string o;
  o.reserve(in.size() + 2);
  o += '"';
  for (unsigned char c : in) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      default:
        if (c < 0x20) {
          char b[8];
          snprintf(b, sizeof b, "\\u%04x", c);
          o += b;
        } else o += static_cast<char>(c);
    }
  }
  o += '"';
  return o;
}

JsonOut::JsonOut(const char* type) : s_("{\"t\":") { s_ += jsonEscape(type); }
void JsonOut::key(const char* k) {
  s_ += ',';
  s_ += jsonEscape(k);
  s_ += ':';
}
JsonOut& JsonOut::num(const char* k, double v) {
  key(k);
  if (!std::isfinite(v)) {
    s_ += "null";
    return *this;
  }
  char b[40];
  snprintf(b, sizeof b, "%.9g", v);
  s_ += b;
  return *this;
}
JsonOut& JsonOut::integer(const char* k, long long v) {
  key(k);
  s_ += std::to_string(v);
  return *this;
}
JsonOut& JsonOut::str(const char* k, const std::string& v) {
  key(k);
  s_ += jsonEscape(v);
  return *this;
}
JsonOut& JsonOut::boolean(const char* k, bool v) {
  key(k);
  s_ += v ? "true" : "false";
  return *this;
}
JsonOut& JsonOut::null(const char* k) {
  key(k);
  s_ += "null";
  return *this;
}
JsonOut& JsonOut::bytes(const char* k, const uint8_t* d, size_t n) {
  key(k);
  s_ += '[';
  for (size_t i = 0; i < n; ++i) {
    if (i) s_ += ',';
    s_ += std::to_string(d[i]);
  }
  s_ += ']';
  return *this;
}
std::string JsonOut::done() const { return s_ + "}"; }

// ============================================================================ base64
static const char kB64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
std::string b64enc(const uint8_t* d, size_t n) {
  std::string o;
  o.reserve((n + 2) / 3 * 4);
  for (size_t i = 0; i < n; i += 3) {
    uint32_t v = static_cast<uint32_t>(d[i]) << 16;
    if (i + 1 < n) v |= static_cast<uint32_t>(d[i + 1]) << 8;
    if (i + 2 < n) v |= d[i + 2];
    o += kB64[(v >> 18) & 63];
    o += kB64[(v >> 12) & 63];
    o += i + 1 < n ? kB64[(v >> 6) & 63] : '=';
    o += i + 2 < n ? kB64[v & 63] : '=';
  }
  return o;
}
std::string b64dec(const std::string& s) {
  std::string o;
  uint32_t buf = 0;
  int bits = 0;
  for (char c : s) {
    const char* p = strchr(kB64, c);
    if (!p || c == 0) continue;
    buf = (buf << 6) | static_cast<uint32_t>(p - kB64);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      o += static_cast<char>((buf >> bits) & 0xFF);
    }
  }
  return o;
}

// ============================================================================ output
static std::mutex gOutLock;
void send(const std::string& line) {
  std::lock_guard<std::mutex> g(gOutLock);
  std::string l = line;
  l += '\n';
  const char* p = l.data();
  size_t left = l.size();
  while (left) {
    ssize_t w = ::write(1, p, left);
    if (w <= 0) {
      if (errno == EINTR) continue;
      _exit(0);  // workbench went away
    }
    p += w;
    left -= static_cast<size_t>(w);
  }
}

// ============================================================================ requests
struct Pending {
  bool done = false;
  JVal res;
};
static std::mutex gReqLock;
static std::condition_variable gReqCv;
static std::unordered_map<int, std::shared_ptr<Pending>> gPending;
static std::atomic<int> gNextId{1};

bool request(JsonOut& msg, JVal& res, int timeoutMs) {
  const int id = gNextId++;
  auto p = std::make_shared<Pending>();
  {
    std::lock_guard<std::mutex> g(gReqLock);
    gPending[id] = p;
  }
  msg.integer("id", id);
  send(msg.done());
  std::unique_lock<std::mutex> lk(gReqLock);
  bool ok = gReqCv.wait_for(lk, std::chrono::milliseconds(timeoutMs), [&] { return p->done; });
  gPending.erase(id);
  if (ok) res = p->res;
  return ok;
}

void requestAsync(JsonOut& msg) {
  msg.integer("id", gNextId++);
  send(msg.done());
}

// ============================================================================ state & clocks
static std::string gStateDir;
static std::string gWake = "poweron";
static uint64_t gExt1Status = 0;
static const auto gBoot = std::chrono::steady_clock::now();

const std::string& stateDir() { return gStateDir; }
const std::string& wakeCause() { return gWake; }
uint64_t ext1Status() { return gExt1Status; }
uint64_t nowMicros() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - gBoot).count());
}
static int64_t hostUnixMicros() {
  return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

// RTC clock: unix µs = gRtcBase + (monotonic µs since boot). Starts at 0 on power-on, like the real chip.
static std::mutex gClockLock;
static int64_t gRtcBase = 0;
static int64_t rtcUnixMicros() {
  std::lock_guard<std::mutex> g(gClockLock);
  return gRtcBase + static_cast<int64_t>(nowMicros());
}
static void setRtcUnixMicros(int64_t us) {
  std::lock_guard<std::mutex> g(gClockLock);
  gRtcBase = us - static_cast<int64_t>(nowMicros());
}

// ---- RTC slow memory (RTC_DATA_ATTR section) ----
#ifdef __APPLE__
static uint8_t* rtcSection(size_t& size) {
  unsigned long sz = 0;
  uint8_t* p = getsectiondata(&_mh_execute_header, "__DATA", "__rtc_data", &sz);
  size = p ? sz : 0;
  return p;
}
#else
extern "C" {
extern uint8_t __start_rtc_data[] __attribute__((weak));
extern uint8_t __stop_rtc_data[] __attribute__((weak));
}
static uint8_t* rtcSection(size_t& size) {
  if (!__start_rtc_data || !__stop_rtc_data) {
    size = 0;
    return nullptr;
  }
  size = static_cast<size_t>(__stop_rtc_data - __start_rtc_data);
  return __start_rtc_data;
}
#endif

struct RtcHeader {
  uint32_t magic;
  uint32_t version;
  int64_t rtcUnixUs;
  int64_t hostUnixUs;
  uint64_t ramSize;
};
static constexpr uint32_t kRtcMagic = 0x4C525443;  // "LRTC"

void saveRtc(bool keepRam) {
  if (gStateDir.empty()) return;
  size_t size = 0;
  uint8_t* mem = rtcSection(size);
  RtcHeader h{kRtcMagic, 1, rtcUnixMicros(), hostUnixMicros(), keepRam ? size : 0};
  std::string path = gStateDir + "/rtc.bin";
  std::string tmp = path + ".tmp";
  FILE* f = fopen(tmp.c_str(), "wb");
  if (!f) return;
  fwrite(&h, sizeof h, 1, f);
  if (keepRam && mem && size) fwrite(mem, 1, size, f);
  fclose(f);
  ::rename(tmp.c_str(), path.c_str());
}

static void loadRtc() {
  if (gWake == "poweron") return;  // power-on: clock at 0, RTC RAM at its initial values
  std::string path = gStateDir + "/rtc.bin";
  FILE* f = fopen(path.c_str(), "rb");
  if (!f) return;
  RtcHeader h{};
  if (fread(&h, sizeof h, 1, f) == 1 && h.magic == kRtcMagic) {
    // the RTC timer kept counting while the chip slept / reset
    const int64_t elapsed = hostUnixMicros() - h.hostUnixUs;
    setRtcUnixMicros(h.rtcUnixUs + (elapsed > 0 ? elapsed : 0));
    // RTC slow memory survives deep sleep (the bootloader re-initializes it on other resets)
    if (gWake == "timer" || gWake == "ext1") {
      size_t size = 0;
      uint8_t* mem = rtcSection(size);
      if (mem && size && h.ramSize == size) {
        if (fread(mem, 1, size, f) != size) fprintf(stderr, "[hal] rtc.bin truncated\n");
      }
    }
  }
  fclose(f);
}

[[noreturn]] void exitNow(int code) {
  fflush(stdout);
  fflush(stderr);
  _exit(code);
}

// ============================================================================ GPIO
struct PinState {
  int mode = 0;  // 0 = unconfigured
  int level = 0;
  double volts = NAN;  // from the workbench; NAN = floating
  int lastRead = 0;
  void (*isr)(void) = nullptr;
  void (*isrArg)(void*) = nullptr;
  void* arg = nullptr;
  int isrMode = 0;
};
static std::mutex gPinLock;
static PinState gPins[40];
static std::mt19937 gRng(static_cast<uint32_t>(std::chrono::high_resolution_clock::now().time_since_epoch().count()));
static std::mutex gRngLock;
static double rnd() {
  std::lock_guard<std::mutex> g(gRngLock);
  return std::uniform_real_distribution<double>(0, 1)(gRng);
}
static std::mutex gFirstInLock;
static std::condition_variable gFirstInCv;
static bool gGotInput = false;

double pinVolts(int pin) {
  if (pin < 0 || pin >= 40) return NAN;
  std::lock_guard<std::mutex> g(gPinLock);
  return gPins[pin].volts;
}

static const char* modeName(int mode) {
  switch (mode) {
    case OUTPUT: return "out";
    case OUTPUT_OPEN_DRAIN: return "od";
    case INPUT_PULLUP: return "pullup";
    case INPUT_PULLDOWN: return "pulldown";
    default: return "in";
  }
}

static void sendPin(int pin, int mode, int level) {
  JsonOut m("pin");
  m.integer("p", pin).str("mode", modeName(mode));
  if (mode == OUTPUT || mode == OUTPUT_OPEN_DRAIN) m.integer("v", level ? 1 : 0);
  send(m.done());
}

static int levelFromVolts(PinState& st) {
  if (std::isnan(st.volts)) {
    if (st.mode == INPUT_PULLUP) return 1;
    if (st.mode == INPUT_PULLDOWN) return 0;
    st.lastRead = rnd() < 0.5 ? 0 : 1;  // floating input: noise
    return st.lastRead;
  }
  if (st.volts >= 2.475) st.lastRead = 1;
  else if (st.volts <= 0.825) st.lastRead = 0;
  return st.lastRead;  // hysteresis band
}

static void setInput(int pin, double volts) {
  void (*isr)(void) = nullptr;
  void (*isrArg)(void*) = nullptr;
  void* arg = nullptr;
  {
    std::lock_guard<std::mutex> g(gPinLock);
    PinState& st = gPins[pin];
    const int before = st.lastRead;
    st.volts = volts;
    if (st.isr || st.isrArg) {
      const int after = levelFromVolts(st);
      const bool fire = (st.isrMode == CHANGE && after != before) || (st.isrMode == RISING && !before && after) ||
                        (st.isrMode == FALLING && before && !after) || (st.isrMode == ONHIGH && after) ||
                        (st.isrMode == ONLOW && !after);
      if (fire) {
        isr = st.isr;
        isrArg = st.isrArg;
        arg = st.arg;
      }
    }
  }
  if (isr) isr();
  if (isrArg) isrArg(arg);
}

// ============================================================================ stdin dispatcher
static void stdinLoop() {
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    JVal m;
    if (!parseJson(line, m) || m.kind != JVal::Obj) {
      fprintf(stderr, "[hal] bad message: %.120s\n", line.c_str());
      continue;
    }
    const std::string t = m.strOr("t", "");
    if (t == "in") {
      int p = static_cast<int>(m.numOr("p", -1));
      const JVal* v = m.get("v");
      if (p >= 0 && p < 40) setInput(p, v && v->kind == JVal::Num ? v->num : NAN);
      {
        std::lock_guard<std::mutex> g(gFirstInLock);
        gGotInput = true;
      }
      gFirstInCv.notify_all();
    } else if (t == "res") {
      int id = static_cast<int>(m.numOr("id", -1));
      std::lock_guard<std::mutex> g(gReqLock);
      auto it = gPending.find(id);
      if (it != gPending.end()) {
        it->second->res = m;
        it->second->done = true;
        gReqCv.notify_all();
      }
    } else if (t == "uart") {
      uartRx(static_cast<int>(m.numOr("u", 0)), b64dec(m.strOr("d", "")));
    } else if (t == "can_rx") {
      std::vector<uint8_t> d;
      if (const JVal* a = m.get("d"))
        for (const auto& x : a->arr) d.push_back(static_cast<uint8_t>(x.num));
      canRx(static_cast<uint32_t>(m.numOr("id", 0)), m.boolOr("ext", false), m.boolOr("rtr", false), d);
    } else if (t == "can_state") {
      canState(m.strOr("state", "running"), static_cast<uint32_t>(m.numOr("tec", 0)), static_cast<uint32_t>(m.numOr("rec", 0)));
    }
  }
  // stdin closed: the workbench is gone, the board loses power
  exitNow(0);
}

// ============================================================================ watchdog
struct WdtEntry {
  std::string name;
  uint64_t lastReset;
};
static std::mutex gWdtLock;
static std::map<TaskHandle_t, WdtEntry> gWdt;
static uint32_t gWdtTimeoutMs = 0;
static bool gWdtPanic = true;
static bool gWdtThread = false;

static void wdtLoop() {
  for (;;) {
    std::this_thread::sleep_for(std::chrono::milliseconds(250));
    std::string late;
    {
      std::lock_guard<std::mutex> g(gWdtLock);
      if (!gWdtTimeoutMs) continue;
      const uint64_t now = nowMicros() / 1000;
      for (auto& kv : gWdt)
        if (now - kv.second.lastReset > gWdtTimeoutMs) late += " - " + kv.second.name + " (CPU 1)\n";
    }
    if (late.empty()) continue;
    std::string text = "E (" + std::to_string(nowMicros() / 1000) +
                       ") task_wdt: Task watchdog got triggered. The following tasks did not reset the watchdog in time:\n" + late;
    if (!gWdtPanic) {
      JsonOut u("uart");
      u.integer("u", 0).str("d", b64enc(reinterpret_cast<const uint8_t*>(text.data()), text.size()));
      send(u.done());
      std::lock_guard<std::mutex> g(gWdtLock);
      for (auto& kv : gWdt) kv.second.lastReset = nowMicros() / 1000;
      continue;
    }
    flushAllUarts();
    JsonOut u("uart");
    u.integer("u", 0).str("d", b64enc(reinterpret_cast<const uint8_t*>(text.data()), text.size()));
    send(u.done());
    saveRtc(false);
    JsonOut f("fatal");
    f.str("msg", "Task watchdog got triggered:" + late);
    send(f.done());
    exitNow(1);
  }
}

// ============================================================================ crashes
static void onSignal(int sig) {
  const char* name = sig == SIGSEGV ? "LoadProhibited (SIGSEGV)"
                     : sig == SIGBUS ? "LoadStoreAlignment (SIGBUS)"
                     : sig == SIGFPE ? "IntegerDivideByZero (SIGFPE)"
                     : sig == SIGILL ? "IllegalInstruction (SIGILL)"
                                     : "abort() was called (SIGABRT)";
  char buf[256];
  int n = snprintf(buf, sizeof buf, "{\"t\":\"fatal\",\"msg\":\"Guru Meditation Error: Core 1 panic'ed (%s). Exception was unhandled.\"}\n", name);
  if (n > 0) {
    ssize_t w = ::write(1, buf, static_cast<size_t>(n));
    (void)w;
  }
  _exit(1);
}

static void onTerminate() {
  std::string what = "abort() was called (std::terminate)";
  try {
    if (auto e = std::current_exception()) std::rethrow_exception(e);
  } catch (const std::exception& ex) {
    what = std::string("abort() was called: uncaught exception: ") + ex.what();
  } catch (...) {
  }
  flushAllUarts();
  JsonOut f("fatal");
  f.str("msg", what);
  send(f.done());
  exitNow(1);
}

}  // namespace hal

using namespace hal;

// ============================================================================ Arduino GPIO / ADC
extern "C" {

void pinMode(uint8_t pin, uint8_t mode) {
  if (pin >= 40) return;
  int level;
  {
    std::lock_guard<std::mutex> g(gPinLock);
    gPins[pin].mode = mode;
    level = gPins[pin].level;
  }
  sendPin(pin, mode, level);
}

void digitalWrite(uint8_t pin, uint8_t val) {
  if (pin >= 40) return;
  int mode;
  {
    std::lock_guard<std::mutex> g(gPinLock);
    PinState& st = gPins[pin];
    const int lvl = val ? 1 : 0;
    if (st.level == lvl && (st.mode == OUTPUT || st.mode == OUTPUT_OPEN_DRAIN)) return;
    st.level = lvl;
    mode = st.mode;
  }
  if (mode == OUTPUT || mode == OUTPUT_OPEN_DRAIN) sendPin(pin, mode, val ? 1 : 0);
}

int digitalRead(uint8_t pin) {
  if (pin >= 40) return 0;
  std::lock_guard<std::mutex> g(gPinLock);
  PinState& st = gPins[pin];
  if (st.mode == OUTPUT) return st.level;
  return levelFromVolts(st);
}

static uint8_t gAdcBits = 12;
void analogReadResolution(uint8_t bits) { gAdcBits = bits < 9 ? 9 : bits > 12 ? 12 : bits; }
void analogSetWidth(uint8_t bits) { analogReadResolution(bits); }
void analogSetAttenuation(adc_attenuation_t) {}
void analogSetPinAttenuation(uint8_t, adc_attenuation_t) {}
void analogSetClockDiv(uint8_t) {}

static double adcVolts(uint8_t pin) {
  double v = pinVolts(pin);
  if (std::isnan(v)) v = 0.2 + rnd() * 1.2;  // floating ADC input picks up noise
  return v;
}

uint16_t analogRead(uint8_t pin) {
  double v = adcVolts(pin);
  double x = (v - 0.142) / (3.13 - 0.142);
  x = x < 0 ? 0 : x > 1 ? 1 : x;
  x += 0.016 * sin(x * PI);  // the ESP32 ADC's bowed transfer curve
  if (x > 0 && x < 1) x += (rnd() - 0.5) * 0.005;
  x = x < 0 ? 0 : x > 1 ? 1 : x;
  const double maxCount = static_cast<double>((1 << gAdcBits) - 1);
  return static_cast<uint16_t>(lround(x * maxCount));
}

uint32_t analogReadMilliVolts(uint8_t pin) {
  double v = adcVolts(pin);
  double mv = v * 1000.0 + (rnd() - 0.5) * 16.0;
  if (v < 0.06) mv = rnd() * 40.0;
  if (mv > 3130) mv = 3130;
  if (mv < 0) mv = 0;
  return static_cast<uint32_t>(lround(mv));
}

void analogWrite(uint8_t pin, int value) {
  JsonOut m("pwm");
  m.integer("p", pin).num("duty", value / 255.0).num("freq", 1000);
  send(m.done());
}
void analogWriteResolution(uint8_t) {}
void analogWriteFrequency(uint32_t) {}
void dacWrite(uint8_t pin, uint8_t value) {
  JsonOut m("pwm");
  m.integer("p", pin).num("duty", value / 255.0).num("freq", 0);
  send(m.done());
}
int hallRead(void) { return static_cast<int>(rnd() * 20) - 10; }
uint16_t touchRead(uint8_t) { return static_cast<uint16_t>(68 + rnd() * 10); }
float temperatureRead(void) { return static_cast<float>(48 + rnd() * 4); }

static struct {
  uint32_t freq = 5000;
  uint8_t bits = 8;
  uint32_t duty = 0;
  int pin = -1;
} gLedc[16];
uint32_t ledcSetup(uint8_t ch, uint32_t freq, uint8_t bits) {
  if (ch >= 16) return 0;
  gLedc[ch].freq = freq;
  gLedc[ch].bits = bits;
  return freq;
}
void ledcAttachPin(uint8_t pin, uint8_t ch) {
  if (ch < 16) gLedc[ch].pin = pin;
}
void ledcDetachPin(uint8_t pin) {
  for (auto& c : gLedc)
    if (c.pin == pin) c.pin = -1;
}
void ledcWrite(uint8_t ch, uint32_t duty) {
  if (ch >= 16) return;
  gLedc[ch].duty = duty;
  if (gLedc[ch].pin < 0) return;
  JsonOut m("pwm");
  m.integer("p", gLedc[ch].pin).num("duty", duty / static_cast<double>(1u << gLedc[ch].bits)).num("freq", gLedc[ch].freq);
  send(m.done());
}
uint32_t ledcWriteTone(uint8_t ch, uint32_t freq) {
  if (ch >= 16) return 0;
  gLedc[ch].freq = freq;
  if (gLedc[ch].pin >= 0) {
    JsonOut m("pwm");
    m.integer("p", gLedc[ch].pin).num("duty", freq ? 0.5 : 0).num("freq", freq);
    send(m.done());
  }
  return freq;
}
uint32_t ledcRead(uint8_t ch) { return ch < 16 ? gLedc[ch].duty : 0; }

// ---- timing ----
unsigned long millis(void) { return static_cast<unsigned long>(nowMicros() / 1000); }
unsigned long micros(void) { return static_cast<unsigned long>(nowMicros()); }
void delay(uint32_t ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }
void delayMicroseconds(uint32_t us) {
  if (us >= 1000) std::this_thread::sleep_for(std::chrono::microseconds(us));
  else {
    const uint64_t end = nowMicros() + us;
    while (nowMicros() < end) {
    }
  }
}
void yield(void) { std::this_thread::yield(); }

void attachInterrupt(uint8_t pin, void (*isr)(void), int mode) {
  if (pin >= 40) return;
  std::lock_guard<std::mutex> g(gPinLock);
  gPins[pin].isr = isr;
  gPins[pin].isrArg = nullptr;
  gPins[pin].isrMode = mode;
  levelFromVolts(gPins[pin]);
}
void attachInterruptArg(uint8_t pin, void (*isr)(void*), void* arg, int mode) {
  if (pin >= 40) return;
  std::lock_guard<std::mutex> g(gPinLock);
  gPins[pin].isr = nullptr;
  gPins[pin].isrArg = isr;
  gPins[pin].arg = arg;
  gPins[pin].isrMode = mode;
  levelFromVolts(gPins[pin]);
}
void detachInterrupt(uint8_t pin) {
  if (pin >= 40) return;
  std::lock_guard<std::mutex> g(gPinLock);
  gPins[pin].isr = nullptr;
  gPins[pin].isrArg = nullptr;
}

unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout) {
  const uint64_t start = nowMicros();
  auto lvl = [&] { return digitalRead(pin); };
  while (lvl() == state)
    if (nowMicros() - start > timeout) return 0;
  while (lvl() != state)
    if (nowMicros() - start > timeout) return 0;
  const uint64_t t0 = nowMicros();
  while (lvl() == state)
    if (nowMicros() - start > timeout) return 0;
  return static_cast<unsigned long>(nowMicros() - t0);
}
unsigned long pulseInLong(uint8_t pin, uint8_t state, unsigned long timeout) { return pulseIn(pin, state, timeout); }

void shiftOut(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder, uint8_t val) {
  for (int i = 0; i < 8; i++) {
    digitalWrite(dataPin, bitOrder == LSBFIRST ? (val >> i) & 1 : (val >> (7 - i)) & 1);
    digitalWrite(clockPin, HIGH);
    digitalWrite(clockPin, LOW);
  }
}
uint8_t shiftIn(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder) {
  uint8_t v = 0;
  for (int i = 0; i < 8; ++i) {
    digitalWrite(clockPin, HIGH);
    if (bitOrder == LSBFIRST) v |= digitalRead(dataPin) << i;
    else v |= digitalRead(dataPin) << (7 - i);
    digitalWrite(clockPin, LOW);
  }
  return v;
}

// ---- number formatting ----
static char* toBase(unsigned long long v, char* str, int base, bool neg) {
  char tmp[72];
  int i = 0;
  if (base < 2 || base > 36) base = 10;
  do {
    int d = static_cast<int>(v % static_cast<unsigned>(base));
    tmp[i++] = static_cast<char>(d < 10 ? '0' + d : 'a' + d - 10);
    v /= static_cast<unsigned>(base);
  } while (v);
  int j = 0;
  if (neg) str[j++] = '-';
  while (i) str[j++] = tmp[--i];
  str[j] = 0;
  return str;
}
char* itoa(int value, char* str, int base) {
  if (base == 10 && value < 0) return toBase(static_cast<unsigned long long>(-static_cast<long long>(value)), str, base, true);
  return toBase(static_cast<unsigned int>(value), str, base, false);
}
char* ltoa(long value, char* str, int base) {
  if (base == 10 && value < 0) return toBase(static_cast<unsigned long long>(-static_cast<long long>(value)), str, base, true);
  return toBase(static_cast<unsigned long>(value), str, base, false);
}
char* utoa(unsigned value, char* str, int base) { return toBase(value, str, base, false); }
char* ultoa(unsigned long value, char* str, int base) { return toBase(value, str, base, false); }
char* dtostrf(double val, signed char width, unsigned char prec, char* sout) {
  snprintf(sout, 64, "%*.*f", width, prec, val);
  return sout;
}

// ---- memory ----
bool psramFound(void) {
#ifdef BOARD_HAS_PSRAM
  return true;
#else
  return false;
#endif
}
bool psramInit(void) { return psramFound(); }
void* ps_malloc(size_t size) { return malloc(size); }
void* ps_calloc(size_t n, size_t size) { return calloc(n, size); }
void* ps_realloc(void* ptr, size_t size) { return realloc(ptr, size); }
void* heap_caps_malloc(size_t size, uint32_t) { return malloc(size); }
void* heap_caps_calloc(size_t n, size_t size, uint32_t) { return calloc(n, size); }
void* heap_caps_realloc(void* ptr, size_t size, uint32_t) { return realloc(ptr, size); }
void heap_caps_free(void* ptr) { free(ptr); }
size_t heap_caps_get_free_size(uint32_t caps) { return caps & MALLOC_CAP_SPIRAM ? 4000000 : 250000; }
size_t heap_caps_get_total_size(uint32_t caps) { return caps & MALLOC_CAP_SPIRAM ? 4194252 : 327680; }
size_t heap_caps_get_largest_free_block(uint32_t caps) { return caps & MALLOC_CAP_SPIRAM ? 3900000 : 110000; }
size_t heap_caps_get_minimum_free_size(uint32_t caps) { return caps & MALLOC_CAP_SPIRAM ? 3990000 : 230000; }

uint32_t getCpuFrequencyMhz(void) { return 240; }
bool setCpuFrequencyMhz(uint32_t) { return true; }
uint32_t getXtalFrequencyMhz(void) { return 40; }
uint32_t getApbFrequency(void) { return 80000000; }

// ---- ESP-IDF system ----
const char* esp_err_to_name(esp_err_t code) {
  switch (code) {
    case ESP_OK: return "ESP_OK";
    case ESP_FAIL: return "ESP_FAIL";
    case ESP_ERR_NO_MEM: return "ESP_ERR_NO_MEM";
    case ESP_ERR_INVALID_ARG: return "ESP_ERR_INVALID_ARG";
    case ESP_ERR_INVALID_STATE: return "ESP_ERR_INVALID_STATE";
    case ESP_ERR_INVALID_SIZE: return "ESP_ERR_INVALID_SIZE";
    case ESP_ERR_NOT_FOUND: return "ESP_ERR_NOT_FOUND";
    case ESP_ERR_NOT_SUPPORTED: return "ESP_ERR_NOT_SUPPORTED";
    case ESP_ERR_TIMEOUT: return "ESP_ERR_TIMEOUT";
    default: return "UNKNOWN ERROR";
  }
}

void esp_restart(void) {
  flushAllUarts();
  saveRtc(false);
  JsonOut m("restart");
  m.str("reason", "sw");
  send(m.done());
  exitNow(0);
}

esp_reset_reason_t esp_reset_reason(void) {
  const std::string& w = wakeCause();
  if (w == "timer" || w == "ext1") return ESP_RST_DEEPSLEEP;
  if (w == "sw") return ESP_RST_SW;
  if (w == "wdt") return ESP_RST_TASK_WDT;
  return ESP_RST_POWERON;
}
uint32_t esp_get_free_heap_size(void) { return 250000 - static_cast<uint32_t>(rnd() * 3000); }
uint32_t esp_get_minimum_free_heap_size(void) { return 230000; }
uint32_t esp_random(void) {
  std::lock_guard<std::mutex> g(gRngLock);
  return gRng();
}
void esp_fill_random(void* buf, size_t len) {
  auto* p = static_cast<uint8_t*>(buf);
  for (size_t i = 0; i < len; ++i) p[i] = static_cast<uint8_t>(esp_random());
}
static void macBytes(uint8_t* mac) {
  // stable per board: derived from the state dir
  uint32_t h = 2166136261u;
  for (char c : stateDir()) h = (h ^ static_cast<uint8_t>(c)) * 16777619u;
  const uint8_t m[6] = {0x24, 0x0A, 0xC4, static_cast<uint8_t>(h >> 16), static_cast<uint8_t>(h >> 8), static_cast<uint8_t>(h)};
  memcpy(mac, m, 6);
}
esp_err_t esp_read_mac(uint8_t* mac, esp_mac_type_t type) {
  macBytes(mac);
  mac[5] = static_cast<uint8_t>(mac[5] + static_cast<int>(type));
  return ESP_OK;
}
esp_err_t esp_efuse_mac_get_default(uint8_t* mac) {
  macBytes(mac);
  return ESP_OK;
}
void esp_chip_info(esp_chip_info_t* out) {
  out->model = CHIP_ESP32;
  out->features = CHIP_FEATURE_WIFI_BGN | CHIP_FEATURE_BLE | CHIP_FEATURE_BT;
  out->full_revision = 300;
  out->cores = 2;
  out->revision = 3;
}
const char* esp_get_idf_version(void) { return "v4.4.7"; }
int64_t esp_timer_get_time(void) { return static_cast<int64_t>(nowMicros()); }

// ---- GPIO driver (IDF) ----
esp_err_t gpio_set_level(gpio_num_t gpio, uint32_t level) {
  digitalWrite(static_cast<uint8_t>(gpio), level ? HIGH : LOW);
  return ESP_OK;
}
int gpio_get_level(gpio_num_t gpio) { return digitalRead(static_cast<uint8_t>(gpio)); }
esp_err_t gpio_set_direction(gpio_num_t gpio, gpio_mode_t mode) {
  pinMode(static_cast<uint8_t>(gpio), mode == GPIO_MODE_OUTPUT || mode == GPIO_MODE_INPUT_OUTPUT ? OUTPUT
                                       : mode == GPIO_MODE_OUTPUT_OD || mode == GPIO_MODE_INPUT_OUTPUT_OD ? OUTPUT_OPEN_DRAIN
                                                                                                           : INPUT);
  return ESP_OK;
}
esp_err_t gpio_set_pull_mode(gpio_num_t gpio, gpio_pull_mode_t pull) {
  if (pull == GPIO_PULLUP_ONLY) pinMode(static_cast<uint8_t>(gpio), INPUT_PULLUP);
  else if (pull == GPIO_PULLDOWN_ONLY) pinMode(static_cast<uint8_t>(gpio), INPUT_PULLDOWN);
  return ESP_OK;
}
esp_err_t gpio_pullup_en(gpio_num_t gpio) { return gpio_set_pull_mode(gpio, GPIO_PULLUP_ONLY); }
esp_err_t gpio_pullup_dis(gpio_num_t) { return ESP_OK; }
esp_err_t gpio_pulldown_en(gpio_num_t gpio) { return gpio_set_pull_mode(gpio, GPIO_PULLDOWN_ONLY); }
esp_err_t gpio_pulldown_dis(gpio_num_t) { return ESP_OK; }
esp_err_t gpio_reset_pin(gpio_num_t gpio) {
  pinMode(static_cast<uint8_t>(gpio), INPUT);
  return ESP_OK;
}
esp_err_t gpio_hold_en(gpio_num_t) { return ESP_OK; }
esp_err_t gpio_hold_dis(gpio_num_t) { return ESP_OK; }
void gpio_deep_sleep_hold_en(void) {}
void gpio_deep_sleep_hold_dis(void) {}
esp_err_t rtc_gpio_pullup_en(gpio_num_t gpio) { return gpio_pullup_en(gpio); }
esp_err_t rtc_gpio_pullup_dis(gpio_num_t) { return ESP_OK; }
esp_err_t rtc_gpio_pulldown_en(gpio_num_t gpio) { return gpio_pulldown_en(gpio); }
esp_err_t rtc_gpio_pulldown_dis(gpio_num_t) { return ESP_OK; }
esp_err_t rtc_gpio_hold_en(gpio_num_t) { return ESP_OK; }
esp_err_t rtc_gpio_hold_dis(gpio_num_t) { return ESP_OK; }
esp_err_t rtc_gpio_isolate(gpio_num_t) { return ESP_OK; }

// ---- deep sleep ----
static uint64_t gSleepTimerUs = 0;
static bool gSleepTimer = false;
static uint64_t gExt1Mask = 0;
static int gExt1Mode = -1;

esp_sleep_wakeup_cause_t esp_sleep_get_wakeup_cause(void) {
  const std::string& w = wakeCause();
  if (w == "timer") return ESP_SLEEP_WAKEUP_TIMER;
  if (w == "ext1") return ESP_SLEEP_WAKEUP_EXT1;
  return ESP_SLEEP_WAKEUP_UNDEFINED;
}
esp_err_t esp_sleep_enable_timer_wakeup(uint64_t us) {
  gSleepTimerUs = us;
  gSleepTimer = true;
  return ESP_OK;
}
esp_err_t esp_sleep_enable_ext0_wakeup(gpio_num_t gpio, int level) {
  return esp_sleep_enable_ext1_wakeup(1ULL << gpio, level ? ESP_EXT1_WAKEUP_ANY_HIGH : ESP_EXT1_WAKEUP_ALL_LOW);
}
esp_err_t esp_sleep_enable_ext1_wakeup(uint64_t mask, esp_sleep_ext1_wakeup_mode_t mode) {
  gExt1Mask = mask;
  gExt1Mode = mode;
  return ESP_OK;
}
uint64_t esp_sleep_get_ext1_wakeup_status(void) { return wakeCause() == "ext1" ? ext1Status() : 0; }
esp_err_t esp_sleep_enable_touchpad_wakeup(void) { return ESP_OK; }
esp_err_t esp_sleep_enable_gpio_wakeup(void) { return ESP_OK; }
esp_err_t esp_sleep_disable_wakeup_source(esp_sleep_source_t source) {
  if (source == ESP_SLEEP_WAKEUP_TIMER || source == ESP_SLEEP_WAKEUP_ALL) gSleepTimer = false;
  if (source == ESP_SLEEP_WAKEUP_EXT1 || source == ESP_SLEEP_WAKEUP_ALL) gExt1Mode = -1;
  return ESP_OK;
}
esp_err_t esp_sleep_pd_config(esp_sleep_pd_domain_t, esp_sleep_pd_option_t) { return ESP_OK; }

void esp_deep_sleep_start(void) {
  flushAllUarts();
  saveRtc(true);
  JsonOut m("sleep");
  if (gSleepTimer) m.integer("us", static_cast<long long>(gSleepTimerUs));
  else m.null("us");
  if (gExt1Mode >= 0) {
    m.integer("ext1Mask", static_cast<long long>(gExt1Mask));
    m.str("ext1Mode", gExt1Mode == ESP_EXT1_WAKEUP_ANY_HIGH ? "any_high" : "all_low");
  } else m.null("ext1Mask");
  send(m.done());
  exitNow(0);
}
void esp_deep_sleep(uint64_t us) {
  esp_sleep_enable_timer_wakeup(us);
  esp_deep_sleep_start();
}
esp_err_t esp_light_sleep_start(void) {
  if (gSleepTimer) std::this_thread::sleep_for(std::chrono::microseconds(gSleepTimerUs));
  return ESP_OK;
}

// ---- task watchdog ----
esp_err_t esp_task_wdt_init(uint32_t timeout_s, bool panic) {
  std::lock_guard<std::mutex> g(gWdtLock);
  gWdtTimeoutMs = timeout_s * 1000;
  gWdtPanic = panic;
  if (!gWdtThread) {
    gWdtThread = true;
    std::thread(wdtLoop).detach();
  }
  return ESP_OK;
}
esp_err_t esp_task_wdt_deinit(void) {
  std::lock_guard<std::mutex> g(gWdtLock);
  gWdtTimeoutMs = 0;
  gWdt.clear();
  return ESP_OK;
}
esp_err_t esp_task_wdt_add(TaskHandle_t task) {
  if (!task) task = xTaskGetCurrentTaskHandle();
  std::lock_guard<std::mutex> g(gWdtLock);
  gWdt[task] = WdtEntry{pcTaskGetName(task), nowMicros() / 1000};
  return ESP_OK;
}
esp_err_t esp_task_wdt_delete(TaskHandle_t task) {
  if (!task) task = xTaskGetCurrentTaskHandle();
  std::lock_guard<std::mutex> g(gWdtLock);
  gWdt.erase(task);
  return ESP_OK;
}
esp_err_t esp_task_wdt_reset(void) {
  TaskHandle_t task = xTaskGetCurrentTaskHandle();
  std::lock_guard<std::mutex> g(gWdtLock);
  auto it = gWdt.find(task);
  if (it == gWdt.end()) return ESP_ERR_NOT_FOUND;
  it->second.lastReset = nowMicros() / 1000;
  return ESP_OK;
}
esp_err_t esp_task_wdt_status(TaskHandle_t task) {
  if (!task) task = xTaskGetCurrentTaskHandle();
  std::lock_guard<std::mutex> g(gWdtLock);
  return gWdt.count(task) ? ESP_OK : ESP_ERR_NOT_FOUND;
}

// ---- wall clock: the chip's RTC, never the host clock ----
time_t time(time_t* out) {
  const time_t t = static_cast<time_t>(rtcUnixMicros() / 1000000);
  if (out) *out = t;
  return t;
}
int gettimeofday(struct timeval* __restrict tv, void* __restrict) {
  if (tv) {
    const int64_t us = rtcUnixMicros();
    tv->tv_sec = static_cast<time_t>(us / 1000000);
    tv->tv_usec = static_cast<suseconds_t>(us % 1000000);
  }
  return 0;
}
int settimeofday(const struct timeval* tv, const struct timezone*) {
  if (tv) setRtcUnixMicros(static_cast<int64_t>(tv->tv_sec) * 1000000 + tv->tv_usec);
  return 0;
}

}  // extern "C"

void enableLoopWDT(void) { esp_task_wdt_add(nullptr); }
void disableLoopWDT(void) { esp_task_wdt_delete(nullptr); }
void feedLoopWDT(void) { esp_task_wdt_reset(); }

long random(long max) {
  if (max <= 0) return 0;
  return static_cast<long>(esp_random() % static_cast<unsigned long>(max));
}
long random(long min, long max) {
  if (min >= max) return min;
  return random(max - min) + min;
}
void randomSeed(unsigned long seed) {
  if (!seed) return;
  std::lock_guard<std::mutex> g(gRngLock);
  gRng.seed(static_cast<uint32_t>(seed));
}
long map(long x, long in_min, long in_max, long out_min, long out_max) {
  const long dividend = out_max - out_min;
  const long divisor = in_max - in_min;
  if (divisor == 0) return -1;
  return (x - in_min) * dividend / divisor + out_min;
}
uint16_t makeWord(uint16_t w) { return w; }
uint16_t makeWord(uint8_t h, uint8_t l) { return static_cast<uint16_t>((h << 8) | l); }
size_t getArduinoLoopTaskStackSize(void) { return 8192; }
unsigned long pulseIn(uint8_t pin, uint8_t state) { return pulseIn(pin, state, 1000000UL); }

// ---- ESP class ----
EspClass ESP;
uint32_t EspClass::getHeapSize() { return 327680; }
uint32_t EspClass::getFreeHeap() { return esp_get_free_heap_size(); }
uint32_t EspClass::getMinFreeHeap() { return esp_get_minimum_free_heap_size(); }
uint32_t EspClass::getMaxAllocHeap() { return 110580; }
uint32_t EspClass::getPsramSize() { return psramFound() ? 4194252 : 0; }
uint32_t EspClass::getFreePsram() { return psramFound() ? 4000000 : 0; }
uint32_t EspClass::getMinFreePsram() { return psramFound() ? 3990000 : 0; }
uint32_t EspClass::getMaxAllocPsram() { return psramFound() ? 3900000 : 0; }
uint16_t EspClass::getChipRevision() { return 3; }
const char* EspClass::getChipModel() { return "ESP32-D0WD-V3"; }
uint8_t EspClass::getChipCores() { return 2; }
uint32_t EspClass::getCpuFreqMHz() { return 240; }
uint32_t EspClass::getCycleCount() { return static_cast<uint32_t>(nowMicros() * 240); }
const char* EspClass::getSdkVersion() { return "v4.4.7"; }
uint32_t EspClass::getFlashChipSize() { return 4194304; }
uint32_t EspClass::getFlashChipSpeed() { return 80000000; }
uint32_t EspClass::getSketchSize() { return 1024000; }
uint32_t EspClass::getFreeSketchSpace() { return 1310720; }
uint64_t EspClass::getEfuseMac() {
  uint8_t mac[6];
  esp_efuse_mac_get_default(mac);
  uint64_t v = 0;
  for (int i = 5; i >= 0; --i) v = (v << 8) | mac[i];
  return v;
}
void EspClass::deepSleep(uint32_t time_us) { esp_deep_sleep(time_us); }
void EspClass::restart() { esp_restart(); }

// ============================================================================ process entry
static const char* romResetString(const std::string& w) {
  if (w == "timer" || w == "ext1") return "0x5 (DEEPSLEEP_RESET)";
  if (w == "sw" || w == "wdt") return "0xc (SW_CPU_RESET)";
  return "0x1 (POWERON_RESET)";
}

int main(int, char**) {
  setenv("TZ", "UTC0", 1);
  tzset();
  signal(SIGPIPE, SIG_IGN);
  for (int s : {SIGSEGV, SIGBUS, SIGFPE, SIGILL, SIGABRT}) signal(s, onSignal);
  std::set_terminate(onTerminate);

  const char* dir = getenv("LEARNIOT_STATE_DIR");
  hal::gStateDir = dir && *dir ? dir : "./learniot-state";
  ::mkdir(hal::gStateDir.c_str(), 0755);
  const char* wake = getenv("LEARNIOT_WAKE");
  if (wake && *wake) hal::gWake = wake;
  const char* ext1 = getenv("LEARNIOT_EXT1_STATUS");
  if (ext1 && *ext1) hal::gExt1Status = strtoull(ext1, nullptr, 0);
  loadRtc();

  std::thread(stdinLoop).detach();
  startUartFlusher();
  registerMainTask();

  {
    JsonOut b("boot");
    b.str("cause", hal::gWake).str("chip", "ESP32-D0WD-V3").integer("psram", psramFound() ? 4194304 : 0);
    send(b.done());
  }
  fprintf(stderr, "[hal] simulated ESP32 up · wake=%s · state=%s\n", hal::gWake.c_str(), hal::gStateDir.c_str());

  // The ROM bootloader always talks on UART0 at 115200 before the app starts.
  const char* bootlog = getenv("LEARNIOT_BOOTLOG");
  if (!bootlog || strcmp(bootlog, "0") != 0) {
    std::string rom = std::string("ets Jun  8 2016 00:22:57\r\n\r\nrst:") + romResetString(hal::gWake) +
                      ",boot:0x13 (SPI_FAST_FLASH_BOOT)\r\nconfigsip: 0, SPIWP:0xee\r\n"
                      "clk_drv:0x00,q_drv:0x00,d_drv:0x00,cs0_drv:0x00,hd_drv:0x00,wp_drv:0x00\r\n"
                      "mode:DIO, clock div:1\r\nload:0x3fff0030,len:1184\r\nload:0x40078000,len:13232\r\n"
                      "load:0x40080400,len:3028\r\nentry 0x400805e4\r\n";
    JsonOut u("uart");
    u.integer("u", 0).str("d", b64enc(reinterpret_cast<const uint8_t*>(rom.data()), rom.size()));
    send(u.done());
  }

  // Wait (like the ~300 ms ROM + second-stage boot) for the workbench's first input snapshot.
  {
    std::unique_lock<std::mutex> lk(gFirstInLock);
    gFirstInCv.wait_for(lk, std::chrono::milliseconds(400), [] { return gGotInput; });
  }

  setup();
  for (;;) loop();
}
