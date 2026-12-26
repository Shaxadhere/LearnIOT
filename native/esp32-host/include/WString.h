#pragma once
// Arduino String (dynamic, heap-allocated)
#include <stddef.h>
#include <stdint.h>
#include <string>

class __FlashStringHelper;

class String {
 public:
  String(const char* cstr = "");
  String(const char* cstr, unsigned int length);
  String(const String& str);
  String(String&& rval) noexcept;
  String(const std::string& s);
  explicit String(char c);
  explicit String(unsigned char value, unsigned char base = 10);
  explicit String(int value, unsigned char base = 10);
  explicit String(unsigned int value, unsigned char base = 10);
  explicit String(long value, unsigned char base = 10);
  explicit String(unsigned long value, unsigned char base = 10);
  explicit String(long long value, unsigned char base = 10);
  explicit String(unsigned long long value, unsigned char base = 10);
  explicit String(float value, unsigned int decimalPlaces = 2);
  explicit String(double value, unsigned int decimalPlaces = 2);
  ~String() = default;

  String& operator=(const String& rhs);
  String& operator=(const char* cstr);
  String& operator=(String&& rval) noexcept;

  bool reserve(unsigned int size);
  unsigned int length() const { return static_cast<unsigned int>(s_.size()); }
  bool isEmpty() const { return s_.empty(); }
  void clear() { s_.clear(); }

  bool concat(const String& str);
  bool concat(const char* cstr);
  bool concat(const char* cstr, unsigned int length);
  bool concat(const uint8_t* cstr, unsigned int length) { return concat(reinterpret_cast<const char*>(cstr), length); }
  bool concat(char c);
  bool concat(unsigned char num);
  bool concat(int num);
  bool concat(unsigned int num);
  bool concat(long num);
  bool concat(unsigned long num);
  bool concat(long long num);
  bool concat(unsigned long long num);
  bool concat(float num);
  bool concat(double num);

  template <typename T>
  String& operator+=(const T& rhs) {
    concat(rhs);
    return *this;
  }
  String& operator+=(const char* rhs) {
    concat(rhs);
    return *this;
  }

  explicit operator bool() const { return true; }
  int compareTo(const String& s) const;
  bool equals(const String& s) const { return s_ == s.s_; }
  bool equals(const char* cstr) const { return s_ == (cstr ? cstr : ""); }
  bool operator==(const String& rhs) const { return equals(rhs); }
  bool operator==(const char* cstr) const { return equals(cstr); }
  bool operator!=(const String& rhs) const { return !equals(rhs); }
  bool operator!=(const char* cstr) const { return !equals(cstr); }
  bool operator<(const String& rhs) const { return compareTo(rhs) < 0; }
  bool operator>(const String& rhs) const { return compareTo(rhs) > 0; }
  bool operator<=(const String& rhs) const { return compareTo(rhs) <= 0; }
  bool operator>=(const String& rhs) const { return compareTo(rhs) >= 0; }
  bool equalsIgnoreCase(const String& s) const;
  bool equalsConstantTime(const String& s) const { return equals(s); }
  bool startsWith(const String& prefix) const;
  bool startsWith(const String& prefix, unsigned int offset) const;
  bool endsWith(const String& suffix) const;

  char charAt(unsigned int index) const;
  void setCharAt(unsigned int index, char c);
  char operator[](unsigned int index) const;
  char& operator[](unsigned int index);
  void getBytes(unsigned char* buf, unsigned int bufsize, unsigned int index = 0) const;
  void toCharArray(char* buf, unsigned int bufsize, unsigned int index = 0) const {
    getBytes(reinterpret_cast<unsigned char*>(buf), bufsize, index);
  }
  const char* c_str() const { return s_.c_str(); }
  char* begin() { return &s_[0]; }
  char* end() { return &s_[0] + s_.size(); }
  const char* begin() const { return c_str(); }
  const char* end() const { return c_str() + s_.size(); }

  int indexOf(char ch) const;
  int indexOf(char ch, unsigned int fromIndex) const;
  int indexOf(const String& str) const;
  int indexOf(const String& str, unsigned int fromIndex) const;
  int lastIndexOf(char ch) const;
  int lastIndexOf(char ch, unsigned int fromIndex) const;
  int lastIndexOf(const String& str) const;
  int lastIndexOf(const String& str, unsigned int fromIndex) const;
  String substring(unsigned int beginIndex) const;
  String substring(unsigned int beginIndex, unsigned int endIndex) const;

  void replace(char find, char replace);
  void replace(const String& find, const String& replace);
  void remove(unsigned int index);
  void remove(unsigned int index, unsigned int count);
  void toLowerCase();
  void toUpperCase();
  void trim();

  long toInt() const;
  float toFloat() const;
  double toDouble() const;

  const std::string& std() const { return s_; }

 private:
  std::string s_;
};

String operator+(const String& lhs, const String& rhs);
String operator+(const String& lhs, const char* rhs);
String operator+(const char* lhs, const String& rhs);
String operator+(const String& lhs, char rhs);
String operator+(const String& lhs, unsigned char rhs);
String operator+(const String& lhs, int rhs);
String operator+(const String& lhs, unsigned int rhs);
String operator+(const String& lhs, long rhs);
String operator+(const String& lhs, unsigned long rhs);
String operator+(const String& lhs, long long rhs);
String operator+(const String& lhs, unsigned long long rhs);
String operator+(const String& lhs, float rhs);
String operator+(const String& lhs, double rhs);
inline bool operator==(const char* lhs, const String& rhs) { return rhs == lhs; }
inline bool operator!=(const char* lhs, const String& rhs) { return rhs != lhs; }

typedef String StringSumHelper;
