// Flash storage: NVS (Preferences) → nvs.json, LittleFS → littlefs/ (both in $LEARNIOT_STATE_DIR).
#include <Arduino.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <dirent.h>
#include <sys/stat.h>
#include <unistd.h>

#include <map>

#include "hal_core.h"

// ============================================================================ NVS
namespace {
struct Entry {
  PreferenceType type;
  std::vector<uint8_t> data;
};
std::mutex gNvsLock;
std::map<std::string, std::map<std::string, Entry>> gNvs;
bool gNvsLoaded = false;

std::string nvsPath() { return hal::stateDir() + "/nvs.json"; }
const char* typeName(PreferenceType t) {
  static const char* names[] = {"i8", "u8", "i16", "u16", "i32", "u32", "i64", "u64", "str", "blob", "?"};
  return names[t <= PT_INVALID ? t : PT_INVALID];
}
PreferenceType typeFrom(const std::string& s) {
  static const char* names[] = {"i8", "u8", "i16", "u16", "i32", "u32", "i64", "u64", "str", "blob"};
  for (int i = 0; i < 10; ++i)
    if (s == names[i]) return static_cast<PreferenceType>(i);
  return PT_INVALID;
}
std::string toHex(const std::vector<uint8_t>& d) {
  static const char* h = "0123456789abcdef";
  std::string o;
  o.reserve(d.size() * 2);
  for (uint8_t b : d) {
    o += h[b >> 4];
    o += h[b & 15];
  }
  return o;
}
std::vector<uint8_t> fromHex(const std::string& s) {
  std::vector<uint8_t> o;
  for (size_t i = 0; i + 1 < s.size(); i += 2) o.push_back(static_cast<uint8_t>(strtoul(s.substr(i, 2).c_str(), nullptr, 16)));
  return o;
}
void loadNvs() {
  if (gNvsLoaded) return;
  gNvsLoaded = true;
  FILE* f = fopen(nvsPath().c_str(), "rb");
  if (!f) return;
  std::string text;
  char buf[4096];
  size_t n;
  while ((n = fread(buf, 1, sizeof buf, f)) > 0) text.append(buf, n);
  fclose(f);
  hal::JVal root;
  if (!hal::parseJson(text, root) || root.kind != hal::JVal::Obj) return;
  for (const auto& ns : root.obj) {
    for (const auto& kv : ns.second.obj) {
      const std::string& v = kv.second.str;
      size_t colon = v.find(':');
      if (colon == std::string::npos) continue;
      gNvs[ns.first][kv.first] = Entry{typeFrom(v.substr(0, colon)), fromHex(v.substr(colon + 1))};
    }
  }
}
void saveNvs() {
  std::string out = "{";
  bool firstNs = true;
  for (const auto& ns : gNvs) {
    if (!firstNs) out += ",";
    firstNs = false;
    out += "\n " + hal::jsonEscape(ns.first) + ": {";
    bool first = true;
    for (const auto& kv : ns.second) {
      if (!first) out += ",";
      first = false;
      out += "\n  " + hal::jsonEscape(kv.first) + ": " + hal::jsonEscape(std::string(typeName(kv.second.type)) + ":" + toHex(kv.second.data));
    }
    out += "\n }";
  }
  out += "\n}\n";
  std::string tmp = nvsPath() + ".tmp";
  FILE* f = fopen(tmp.c_str(), "wb");
  if (!f) return;
  fwrite(out.data(), 1, out.size(), f);
  fclose(f);
  ::rename(tmp.c_str(), nvsPath().c_str());
}
}  // namespace

bool Preferences::begin(const char* name, bool readOnly, const char*) {
  if (started_) return false;
  if (!name || strlen(name) > 15) {
    log_e("nvs_open failed: KEY_TOO_LONG");
    return false;
  }
  ns_ = name;
  readOnly_ = readOnly;
  started_ = true;
  std::lock_guard<std::mutex> g(gNvsLock);
  loadNvs();
  return true;
}
void Preferences::end() { started_ = false; }
bool Preferences::clear() {
  if (!started_ || readOnly_) return false;
  std::lock_guard<std::mutex> g(gNvsLock);
  gNvs[ns_].clear();
  saveNvs();
  return true;
}
bool Preferences::remove(const char* key) {
  if (!started_ || readOnly_ || !key) return false;
  std::lock_guard<std::mutex> g(gNvsLock);
  bool had = gNvs[ns_].erase(key) > 0;
  saveNvs();
  return had;
}
bool Preferences::isKey(const char* key) {
  if (!started_ || !key) return false;
  std::lock_guard<std::mutex> g(gNvsLock);
  return gNvs[ns_].count(key) > 0;
}
PreferenceType Preferences::getType(const char* key) {
  if (!started_ || !key) return PT_INVALID;
  std::lock_guard<std::mutex> g(gNvsLock);
  auto it = gNvs[ns_].find(key);
  return it == gNvs[ns_].end() ? PT_INVALID : it->second.type;
}
size_t Preferences::freeEntries() { return 600; }

bool Preferences::put(const char* key, PreferenceType type, const void* data, size_t len) {
  if (!started_ || readOnly_ || !key) return false;
  if (strlen(key) > 15) {
    log_e("nvs_set fail: %s KEY_TOO_LONG", key);
    return false;
  }
  std::lock_guard<std::mutex> g(gNvsLock);
  const auto* p = static_cast<const uint8_t*>(data);
  gNvs[ns_][key] = Entry{type, std::vector<uint8_t>(p, p + len)};
  saveNvs();
  return true;
}
bool Preferences::get(const char* key, PreferenceType type, void* out, size_t len) {
  if (!started_ || !key) return false;
  std::lock_guard<std::mutex> g(gNvsLock);
  auto it = gNvs[ns_].find(key);
  if (it == gNvs[ns_].end() || it->second.type != type || it->second.data.size() != len) return false;
  memcpy(out, it->second.data.data(), len);
  return true;
}

#define LEARNIOT_PREF(Name, T, PT)                                                       \
  size_t Preferences::put##Name(const char* key, T value) {                              \
    return put(key, PT, &value, sizeof value) ? sizeof value : 0;                        \
  }                                                                                      \
  T Preferences::get##Name(const char* key, T defaultValue) {                            \
    T v = defaultValue;                                                                  \
    return get(key, PT, &v, sizeof v) ? v : defaultValue;                                \
  }
LEARNIOT_PREF(Char, int8_t, PT_I8)
LEARNIOT_PREF(UChar, uint8_t, PT_U8)
LEARNIOT_PREF(Short, int16_t, PT_I16)
LEARNIOT_PREF(UShort, uint16_t, PT_U16)
LEARNIOT_PREF(Int, int32_t, PT_I32)
LEARNIOT_PREF(UInt, uint32_t, PT_U32)
LEARNIOT_PREF(Long, int32_t, PT_I32)
LEARNIOT_PREF(ULong, uint32_t, PT_U32)
LEARNIOT_PREF(Long64, int64_t, PT_I64)
LEARNIOT_PREF(ULong64, uint64_t, PT_U64)
LEARNIOT_PREF(Float, float, PT_BLOB)
LEARNIOT_PREF(Double, double, PT_BLOB)
size_t Preferences::putBool(const char* key, bool value) { return putUChar(key, value ? 1 : 0); }
bool Preferences::getBool(const char* key, bool defaultValue) { return getUChar(key, defaultValue ? 1 : 0) != 0; }

size_t Preferences::putString(const char* key, const char* value) {
  if (!value) return 0;
  return put(key, PT_STR, value, strlen(value) + 1) ? strlen(value) : 0;
}
size_t Preferences::putString(const char* key, const String& value) { return putString(key, value.c_str()); }
size_t Preferences::getString(const char* key, char* value, size_t maxLen) {
  if (!started_ || !key) return 0;
  std::lock_guard<std::mutex> g(gNvsLock);
  auto it = gNvs[ns_].find(key);
  if (it == gNvs[ns_].end() || it->second.type != PT_STR) return 0;
  const size_t len = it->second.data.size();
  if (!value) return len;
  if (len > maxLen) return 0;
  memcpy(value, it->second.data.data(), len);
  return len;
}
String Preferences::getString(const char* key, String defaultValue) {
  if (!started_ || !key) return defaultValue;
  std::lock_guard<std::mutex> g(gNvsLock);
  auto it = gNvs[ns_].find(key);
  if (it == gNvs[ns_].end() || it->second.type != PT_STR || it->second.data.empty()) return defaultValue;
  return String(reinterpret_cast<const char*>(it->second.data.data()));
}
size_t Preferences::putBytes(const char* key, const void* value, size_t len) {
  if (!value || !len) return 0;
  return put(key, PT_BLOB, value, len) ? len : 0;
}
size_t Preferences::getBytesLength(const char* key) {
  if (!started_ || !key) return 0;
  std::lock_guard<std::mutex> g(gNvsLock);
  auto it = gNvs[ns_].find(key);
  return it == gNvs[ns_].end() || it->second.type != PT_BLOB ? 0 : it->second.data.size();
}
size_t Preferences::getBytes(const char* key, void* buf, size_t maxLen) {
  if (!started_ || !key) return 0;
  std::lock_guard<std::mutex> g(gNvsLock);
  auto it = gNvs[ns_].find(key);
  if (it == gNvs[ns_].end() || it->second.type != PT_BLOB) return 0;
  const size_t len = it->second.data.size();
  if (!buf) return len;
  if (len > maxLen) return 0;  // nvs_get_blob: ESP_ERR_NVS_INVALID_LENGTH
  memcpy(buf, it->second.data.data(), len);
  return len;
}

// ============================================================================ FS
namespace fs {

struct FileImpl {
  FILE* f = nullptr;
  DIR* dir = nullptr;
  std::string path;   // as the firmware sees it ("/queue.bin")
  std::string host;   // real path
  ~FileImpl() {
    if (f) fclose(f);
    if (dir) closedir(dir);
  }
};

std::string FS::root() { return hal::stateDir() + "/" + label_; }

static void mkdirs(const std::string& p) {
  for (size_t i = 1; i < p.size(); ++i)
    if (p[i] == '/') ::mkdir(p.substr(0, i).c_str(), 0755);
  ::mkdir(p.c_str(), 0755);
}

File FS::open(const char* path, const char* mode, const bool create) {
  if (!mounted_ || !path) return File();
  std::string rel = path[0] == '/' ? path : std::string("/") + path;
  std::string host = root() + rel;
  struct stat st{};
  const bool exists = ::stat(host.c_str(), &st) == 0;
  auto impl = std::make_shared<FileImpl>();
  impl->path = rel;
  impl->host = host;
  if (exists && S_ISDIR(st.st_mode)) {
    impl->dir = opendir(host.c_str());
    return impl->dir ? File(impl) : File();
  }
  std::string m = mode ? mode : "r";
  if (m[0] == 'r' && !exists) return File();
  if (create) mkdirs(host.substr(0, host.find_last_of('/')));
  std::string cmode = m.find('+') != std::string::npos ? std::string(1, m[0]) + "+b" : std::string(1, m[0]) + "b";
  impl->f = fopen(host.c_str(), cmode.c_str());
  return impl->f ? File(impl) : File();
}
bool FS::exists(const char* path) {
  struct stat st{};
  return mounted_ && path && ::stat((root() + (path[0] == '/' ? "" : "/") + path).c_str(), &st) == 0;
}
bool FS::remove(const char* path) { return mounted_ && path && ::unlink((root() + (path[0] == '/' ? "" : "/") + path).c_str()) == 0; }
bool FS::rename(const char* a, const char* b) {
  return mounted_ && a && b && ::rename((root() + (a[0] == '/' ? "" : "/") + a).c_str(), (root() + (b[0] == '/' ? "" : "/") + b).c_str()) == 0;
}
bool FS::mkdir(const char* path) { return mounted_ && path && ::mkdir((root() + (path[0] == '/' ? "" : "/") + path).c_str(), 0755) == 0; }
bool FS::rmdir(const char* path) { return mounted_ && path && ::rmdir((root() + (path[0] == '/' ? "" : "/") + path).c_str()) == 0; }

size_t File::write(uint8_t c) { return write(&c, 1); }
size_t File::write(const uint8_t* buf, size_t size) { return p_ && p_->f ? fwrite(buf, 1, size, p_->f) : 0; }
int File::available() {
  if (!p_ || !p_->f) return 0;
  long pos = ftell(p_->f);
  return static_cast<int>(size() - static_cast<size_t>(pos < 0 ? 0 : pos));
}
int File::read() {
  if (!p_ || !p_->f) return -1;
  int c = fgetc(p_->f);
  return c == EOF ? -1 : c;
}
int File::peek() {
  if (!p_ || !p_->f) return -1;
  int c = fgetc(p_->f);
  if (c == EOF) return -1;
  ungetc(c, p_->f);
  return c;
}
void File::flush() {
  if (p_ && p_->f) fflush(p_->f);
}
size_t File::read(uint8_t* buf, size_t size) { return p_ && p_->f ? fread(buf, 1, size, p_->f) : 0; }
bool File::seek(uint32_t pos, SeekMode mode) {
  if (!p_ || !p_->f) return false;
  return fseek(p_->f, static_cast<long>(pos), mode == SeekSet ? SEEK_SET : mode == SeekCur ? SEEK_CUR : SEEK_END) == 0;
}
size_t File::position() const {
  if (!p_ || !p_->f) return 0;
  long pos = ftell(p_->f);
  return pos < 0 ? 0 : static_cast<size_t>(pos);
}
size_t File::size() const {
  if (!p_) return 0;
  if (p_->f) fflush(p_->f);
  struct stat st{};
  return ::stat(p_->host.c_str(), &st) == 0 ? static_cast<size_t>(st.st_size) : 0;
}
void File::close() { p_.reset(); }
File::operator bool() const { return p_ && (p_->f || p_->dir); }
time_t File::getLastWrite() {
  struct stat st{};
  return p_ && ::stat(p_->host.c_str(), &st) == 0 ? st.st_mtime : 0;
}
const char* File::path() const { return p_ ? p_->path.c_str() : nullptr; }
const char* File::name() const {
  if (!p_) return nullptr;
  size_t slash = p_->path.find_last_of('/');
  return p_->path.c_str() + (slash == std::string::npos ? 0 : slash + 1);
}
bool File::isDirectory() { return p_ && p_->dir; }
File File::openNextFile(const char* mode) {
  if (!p_ || !p_->dir) return File();
  while (dirent* e = readdir(p_->dir)) {
    if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
    auto impl = std::make_shared<FileImpl>();
    impl->path = (p_->path == "/" ? "" : p_->path) + "/" + e->d_name;
    impl->host = p_->host + "/" + e->d_name;
    struct stat st{};
    if (::stat(impl->host.c_str(), &st) == 0 && S_ISDIR(st.st_mode)) impl->dir = opendir(impl->host.c_str());
    else impl->f = fopen(impl->host.c_str(), mode && mode[0] == 'w' ? "wb" : "rb");
    return File(impl);
  }
  return File();
}
void File::rewindDirectory() {
  if (p_ && p_->dir) rewinddir(p_->dir);
}

bool LittleFSFS::begin(bool, const char*, uint8_t, const char*) {
  mkdirs(root());
  mounted_ = true;
  return true;
}
bool LittleFSFS::format() {
  std::string cmd;
  DIR* d = opendir(root().c_str());
  if (d) {
    while (dirent* e = readdir(d))
      if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) ::unlink((root() + "/" + e->d_name).c_str());
    closedir(d);
  }
  return true;
}
size_t LittleFSFS::totalBytes() { return 1441792; }  // 0x160000 "spiffs" partition in default.csv
size_t LittleFSFS::usedBytes() {
  size_t used = 8192;
  DIR* d = opendir(root().c_str());
  if (!d) return used;
  while (dirent* e = readdir(d)) {
    struct stat st{};
    if (::stat((root() + "/" + e->d_name).c_str(), &st) == 0 && S_ISREG(st.st_mode)) used += (static_cast<size_t>(st.st_size) + 4095) / 4096 * 4096;
  }
  closedir(d);
  return used;
}
void LittleFSFS::end() { mounted_ = false; }

}  // namespace fs

fs::LittleFSFS LittleFS;
