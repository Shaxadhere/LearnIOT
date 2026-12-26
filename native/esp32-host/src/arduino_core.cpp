// Arduino String, Print and Stream.
#include <Arduino.h>

// ============================================================================ String
static std::string numToBase(unsigned long long v, unsigned char base) {
  if (base < 2 || base > 36) base = 10;
  char tmp[72];
  int i = 0;
  do {
    int d = static_cast<int>(v % base);
    tmp[i++] = static_cast<char>(d < 10 ? '0' + d : 'a' + d - 10);
    v /= base;
  } while (v);
  std::string out;
  while (i) out += tmp[--i];
  return out;
}
static std::string signedToBase(long long v, unsigned char base) {
  if (base == 10 && v < 0) return "-" + numToBase(static_cast<unsigned long long>(-v), base);
  return numToBase(static_cast<unsigned long long>(v), base);
}
static std::string floatTo(double v, unsigned int dec) {
  if (std::isnan(v)) return "nan";
  if (std::isinf(v)) return v > 0 ? "inf" : "-inf";
  char buf[64];
  snprintf(buf, sizeof buf, "%.*f", static_cast<int>(dec), v);
  return buf;
}

String::String(const char* cstr) : s_(cstr ? cstr : "") {}
String::String(const char* cstr, unsigned int length) : s_(cstr ? std::string(cstr, length) : std::string()) {}
String::String(const String& str) = default;
String::String(String&& rval) noexcept : s_(std::move(rval.s_)) {}
String::String(const std::string& s) : s_(s) {}
String::String(char c) : s_(1, c) {}
String::String(unsigned char value, unsigned char base) : s_(numToBase(value, base)) {}
String::String(int value, unsigned char base) : s_(signedToBase(value, base)) {}
String::String(unsigned int value, unsigned char base) : s_(numToBase(value, base)) {}
String::String(long value, unsigned char base) : s_(signedToBase(value, base)) {}
String::String(unsigned long value, unsigned char base) : s_(numToBase(value, base)) {}
String::String(long long value, unsigned char base) : s_(signedToBase(value, base)) {}
String::String(unsigned long long value, unsigned char base) : s_(numToBase(value, base)) {}
String::String(float value, unsigned int decimalPlaces) : s_(floatTo(value, decimalPlaces)) {}
String::String(double value, unsigned int decimalPlaces) : s_(floatTo(value, decimalPlaces)) {}

String& String::operator=(const String& rhs) = default;
String& String::operator=(const char* cstr) {
  s_ = cstr ? cstr : "";
  return *this;
}
String& String::operator=(String&& rval) noexcept {
  s_ = std::move(rval.s_);
  return *this;
}

bool String::reserve(unsigned int size) {
  s_.reserve(size);
  return true;
}
bool String::concat(const String& str) {
  s_ += str.s_;
  return true;
}
bool String::concat(const char* cstr) {
  if (!cstr) return false;
  s_ += cstr;
  return true;
}
bool String::concat(const char* cstr, unsigned int length) {
  if (!cstr) return false;
  s_.append(cstr, length);
  return true;
}
bool String::concat(char c) {
  s_ += c;
  return true;
}
bool String::concat(unsigned char num) { return concat(String(num)); }
bool String::concat(int num) { return concat(String(num)); }
bool String::concat(unsigned int num) { return concat(String(num)); }
bool String::concat(long num) { return concat(String(num)); }
bool String::concat(unsigned long num) { return concat(String(num)); }
bool String::concat(long long num) { return concat(String(num)); }
bool String::concat(unsigned long long num) { return concat(String(num)); }
bool String::concat(float num) { return concat(String(num)); }
bool String::concat(double num) { return concat(String(num)); }

int String::compareTo(const String& s) const { return s_.compare(s.s_); }
bool String::equalsIgnoreCase(const String& s) const { return strcasecmp(c_str(), s.c_str()) == 0; }
bool String::startsWith(const String& p) const { return s_.compare(0, p.s_.size(), p.s_) == 0; }
bool String::startsWith(const String& p, unsigned int offset) const {
  return offset <= s_.size() && s_.compare(offset, p.s_.size(), p.s_) == 0;
}
bool String::endsWith(const String& sfx) const {
  return sfx.s_.size() <= s_.size() && s_.compare(s_.size() - sfx.s_.size(), sfx.s_.size(), sfx.s_) == 0;
}
char String::charAt(unsigned int i) const { return i < s_.size() ? s_[i] : 0; }
void String::setCharAt(unsigned int i, char c) {
  if (i < s_.size()) s_[i] = c;
}
char String::operator[](unsigned int i) const { return charAt(i); }
char& String::operator[](unsigned int i) {
  static char dummy;
  if (i >= s_.size()) return dummy = 0;
  return s_[i];
}
void String::getBytes(unsigned char* buf, unsigned int bufsize, unsigned int index) const {
  if (!bufsize || !buf) return;
  if (index >= s_.size()) {
    buf[0] = 0;
    return;
  }
  unsigned int n = std::min<unsigned int>(bufsize - 1, static_cast<unsigned int>(s_.size()) - index);
  memcpy(buf, s_.data() + index, n);
  buf[n] = 0;
}
int String::indexOf(char ch) const { return indexOf(ch, 0); }
int String::indexOf(char ch, unsigned int from) const {
  auto p = s_.find(ch, from);
  return p == std::string::npos ? -1 : static_cast<int>(p);
}
int String::indexOf(const String& str) const { return indexOf(str, 0); }
int String::indexOf(const String& str, unsigned int from) const {
  auto p = s_.find(str.s_, from);
  return p == std::string::npos ? -1 : static_cast<int>(p);
}
int String::lastIndexOf(char ch) const {
  auto p = s_.rfind(ch);
  return p == std::string::npos ? -1 : static_cast<int>(p);
}
int String::lastIndexOf(char ch, unsigned int from) const {
  auto p = s_.rfind(ch, from);
  return p == std::string::npos ? -1 : static_cast<int>(p);
}
int String::lastIndexOf(const String& str) const {
  auto p = s_.rfind(str.s_);
  return p == std::string::npos ? -1 : static_cast<int>(p);
}
int String::lastIndexOf(const String& str, unsigned int from) const {
  auto p = s_.rfind(str.s_, from);
  return p == std::string::npos ? -1 : static_cast<int>(p);
}
String String::substring(unsigned int b) const { return b >= s_.size() ? String() : String(s_.substr(b)); }
String String::substring(unsigned int b, unsigned int e) const {
  if (b > e) std::swap(b, e);
  if (b >= s_.size()) return String();
  if (e > s_.size()) e = static_cast<unsigned int>(s_.size());
  return String(s_.substr(b, e - b));
}
void String::replace(char find, char rep) {
  for (auto& c : s_)
    if (c == find) c = rep;
}
void String::replace(const String& find, const String& rep) {
  if (find.s_.empty()) return;
  size_t pos = 0;
  while ((pos = s_.find(find.s_, pos)) != std::string::npos) {
    s_.replace(pos, find.s_.size(), rep.s_);
    pos += rep.s_.size();
  }
}
void String::remove(unsigned int index) {
  if (index < s_.size()) s_.erase(index);
}
void String::remove(unsigned int index, unsigned int count) {
  if (index < s_.size()) s_.erase(index, count);
}
void String::toLowerCase() {
  for (auto& c : s_) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
}
void String::toUpperCase() {
  for (auto& c : s_) c = static_cast<char>(toupper(static_cast<unsigned char>(c)));
}
void String::trim() {
  size_t b = s_.find_first_not_of(" \t\r\n\f\v");
  if (b == std::string::npos) {
    s_.clear();
    return;
  }
  size_t e = s_.find_last_not_of(" \t\r\n\f\v");
  s_ = s_.substr(b, e - b + 1);
}
long String::toInt() const { return strtol(c_str(), nullptr, 10); }
float String::toFloat() const { return strtof(c_str(), nullptr); }
double String::toDouble() const { return strtod(c_str(), nullptr); }

String operator+(const String& l, const String& r) {
  String s(l);
  s.concat(r);
  return s;
}
String operator+(const String& l, const char* r) {
  String s(l);
  s.concat(r);
  return s;
}
String operator+(const char* l, const String& r) {
  String s(l);
  s.concat(r);
  return s;
}
#define LEARNIOT_STRING_PLUS(T) \
  String operator+(const String& l, T r) { \
    String s(l);                          \
    s.concat(r);                          \
    return s;                             \
  }
LEARNIOT_STRING_PLUS(char)
LEARNIOT_STRING_PLUS(unsigned char)
LEARNIOT_STRING_PLUS(int)
LEARNIOT_STRING_PLUS(unsigned int)
LEARNIOT_STRING_PLUS(long)
LEARNIOT_STRING_PLUS(unsigned long)
LEARNIOT_STRING_PLUS(long long)
LEARNIOT_STRING_PLUS(unsigned long long)
LEARNIOT_STRING_PLUS(float)
LEARNIOT_STRING_PLUS(double)

// ============================================================================ Print
size_t Print::write(const uint8_t* buffer, size_t size) {
  size_t n = 0;
  while (size--) {
    if (write(*buffer++)) n++;
    else break;
  }
  return n;
}

size_t Print::vprintf(const char* format, va_list args) {
  char small[256];
  va_list copy;
  va_copy(copy, args);
  int len = vsnprintf(small, sizeof small, format, copy);
  va_end(copy);
  if (len < 0) return 0;
  if (static_cast<size_t>(len) < sizeof small) return write(reinterpret_cast<const uint8_t*>(small), static_cast<size_t>(len));
  std::string big(static_cast<size_t>(len) + 1, '\0');
  vsnprintf(&big[0], big.size(), format, args);
  return write(reinterpret_cast<const uint8_t*>(big.data()), static_cast<size_t>(len));
}

size_t Print::printf(const char* format, ...) {
  va_list args;
  va_start(args, format);
  size_t n = vprintf(format, args);
  va_end(args);
  return n;
}

size_t Print::printNumber(unsigned long long n, uint8_t base) {
  std::string s = numToBase(n, base < 2 ? 10 : base);
  for (auto& c : s) c = static_cast<char>(toupper(static_cast<unsigned char>(c)));
  return write(s.c_str());
}
size_t Print::printSigned(long long n, int base) {
  if (base == 0) return write(static_cast<uint8_t>(n));
  if (base == 10 && n < 0) return write('-') + printNumber(static_cast<unsigned long long>(-n), 10);
  return printNumber(static_cast<unsigned long long>(n), static_cast<uint8_t>(base));
}
size_t Print::printFloat(double number, uint8_t digits) { return write(floatTo(number, digits).c_str()); }

size_t Print::print(const String& s) { return write(s.c_str(), s.length()); }
size_t Print::print(const char* s) { return write(s); }
size_t Print::print(char c) { return write(static_cast<uint8_t>(c)); }
size_t Print::print(unsigned char n, int base) { return base ? printNumber(n, static_cast<uint8_t>(base)) : write(n); }
size_t Print::print(int n, int base) { return printSigned(n, base); }
size_t Print::print(unsigned int n, int base) { return base ? printNumber(n, static_cast<uint8_t>(base)) : write(static_cast<uint8_t>(n)); }
size_t Print::print(long n, int base) { return printSigned(n, base); }
size_t Print::print(unsigned long n, int base) { return base ? printNumber(n, static_cast<uint8_t>(base)) : write(static_cast<uint8_t>(n)); }
size_t Print::print(long long n, int base) { return printSigned(n, base); }
size_t Print::print(unsigned long long n, int base) { return base ? printNumber(n, static_cast<uint8_t>(base)) : write(static_cast<uint8_t>(n)); }
size_t Print::print(double n, int digits) { return printFloat(n, static_cast<uint8_t>(digits)); }
size_t Print::print(const Printable& p) { return p.printTo(*this); }
size_t Print::print(struct tm* timeinfo, const char* format) {
  char buf[64];
  size_t n = strftime(buf, sizeof buf, format ? format : "%c", timeinfo);
  return write(buf, n);
}
size_t Print::println() { return write("\r\n"); }
#define LEARNIOT_PRINTLN(T, ...) \
  size_t Print::println(T v __VA_ARGS__) { return print(v) + println(); }
size_t Print::println(const String& s) { return print(s) + println(); }
size_t Print::println(const char* s) { return print(s) + println(); }
size_t Print::println(char c) { return print(c) + println(); }
size_t Print::println(unsigned char n, int base) { return print(n, base) + println(); }
size_t Print::println(int n, int base) { return print(n, base) + println(); }
size_t Print::println(unsigned int n, int base) { return print(n, base) + println(); }
size_t Print::println(long n, int base) { return print(n, base) + println(); }
size_t Print::println(unsigned long n, int base) { return print(n, base) + println(); }
size_t Print::println(long long n, int base) { return print(n, base) + println(); }
size_t Print::println(unsigned long long n, int base) { return print(n, base) + println(); }
size_t Print::println(double n, int digits) { return print(n, digits) + println(); }
size_t Print::println(const Printable& p) { return print(p) + println(); }
size_t Print::println(struct tm* timeinfo, const char* format) { return print(timeinfo, format) + println(); }

// ============================================================================ Stream
int Stream::timedRead() {
  const unsigned long start = millis();
  do {
    int c = read();
    if (c >= 0) return c;
    delay(1);
  } while (millis() - start < timeout_);
  return -1;
}
int Stream::timedPeek() {
  const unsigned long start = millis();
  do {
    int c = peek();
    if (c >= 0) return c;
    delay(1);
  } while (millis() - start < timeout_);
  return -1;
}
int Stream::peekNextDigit(bool allowFloat) {
  for (;;) {
    int c = timedPeek();
    if (c < 0 || c == '-' || (c >= '0' && c <= '9') || (allowFloat && c == '.')) return c;
    read();
  }
}
bool Stream::find(const char* target) { return findUntil(target, nullptr); }
bool Stream::find(const char* target, size_t length) {
  std::string t(target, length);
  return find(t.c_str());
}
bool Stream::findUntil(const char* target, const char* terminator) {
  size_t idx = 0, tIdx = 0;
  const size_t len = strlen(target);
  const size_t tLen = terminator ? strlen(terminator) : 0;
  if (!len) return true;
  int c;
  while ((c = timedRead()) >= 0) {
    if (c == target[idx]) {
      if (++idx >= len) return true;
    } else idx = c == target[0] ? 1 : 0;
    if (tLen && c == terminator[tIdx]) {
      if (++tIdx >= tLen) return false;
    } else tIdx = 0;
  }
  return false;
}
long Stream::parseInt() {
  bool neg = false;
  long value = 0;
  int c = peekNextDigit(false);
  if (c < 0) return 0;
  do {
    if (c == '-') neg = true;
    else if (c >= '0' && c <= '9') value = value * 10 + c - '0';
    read();
    c = timedPeek();
  } while (c >= '0' && c <= '9');
  return neg ? -value : value;
}
float Stream::parseFloat() {
  bool neg = false, frac = false;
  double value = 0, scale = 1;
  int c = peekNextDigit(true);
  if (c < 0) return 0;
  do {
    if (c == '-') neg = true;
    else if (c == '.') frac = true;
    else if (c >= '0' && c <= '9') {
      value = value * 10 + c - '0';
      if (frac) scale *= 0.1;
    }
    read();
    c = timedPeek();
  } while ((c >= '0' && c <= '9') || (c == '.' && !frac));
  value *= scale;
  return static_cast<float>(neg ? -value : value);
}
size_t Stream::readBytes(char* buffer, size_t length) {
  size_t n = 0;
  while (n < length) {
    int c = timedRead();
    if (c < 0) break;
    buffer[n++] = static_cast<char>(c);
  }
  return n;
}
size_t Stream::readBytesUntil(char terminator, char* buffer, size_t length) {
  size_t n = 0;
  while (n < length) {
    int c = timedRead();
    if (c < 0 || c == terminator) break;
    buffer[n++] = static_cast<char>(c);
  }
  return n;
}
String Stream::readString() {
  String s;
  int c;
  while ((c = timedRead()) >= 0) s += static_cast<char>(c);
  return s;
}
String Stream::readStringUntil(char terminator) {
  String s;
  int c;
  while ((c = timedRead()) >= 0 && c != terminator) s += static_cast<char>(c);
  return s;
}
