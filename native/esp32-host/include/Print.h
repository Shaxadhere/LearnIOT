#pragma once
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "WString.h"

class Print;
class Printable {
 public:
  virtual ~Printable() = default;
  virtual size_t printTo(Print& p) const = 0;
};

class Print {
 public:
  virtual ~Print() = default;
  virtual size_t write(uint8_t c) = 0;
  virtual size_t write(const uint8_t* buffer, size_t size);
  size_t write(const char* str) { return str ? write(reinterpret_cast<const uint8_t*>(str), strlen(str)) : 0; }
  size_t write(const char* buffer, size_t size) { return write(reinterpret_cast<const uint8_t*>(buffer), size); }
  virtual int availableForWrite() { return 0; }
  virtual void flush() {}

  int getWriteError() const { return writeError_; }
  void clearWriteError() { writeError_ = 0; }

  size_t printf(const char* format, ...) __attribute__((format(printf, 2, 3)));
  size_t vprintf(const char* format, va_list args);

  size_t print(const String& s);
  size_t print(const char* s);
  size_t print(char c);
  size_t print(unsigned char n, int base = 10);
  size_t print(int n, int base = 10);
  size_t print(unsigned int n, int base = 10);
  size_t print(long n, int base = 10);
  size_t print(unsigned long n, int base = 10);
  size_t print(long long n, int base = 10);
  size_t print(unsigned long long n, int base = 10);
  size_t print(double n, int digits = 2);
  size_t print(const Printable& p);
  size_t print(struct tm* timeinfo, const char* format = nullptr);

  size_t println(const String& s);
  size_t println(const char* s);
  size_t println(char c);
  size_t println(unsigned char n, int base = 10);
  size_t println(int n, int base = 10);
  size_t println(unsigned int n, int base = 10);
  size_t println(long n, int base = 10);
  size_t println(unsigned long n, int base = 10);
  size_t println(long long n, int base = 10);
  size_t println(unsigned long long n, int base = 10);
  size_t println(double n, int digits = 2);
  size_t println(const Printable& p);
  size_t println(struct tm* timeinfo, const char* format = nullptr);
  size_t println();

 protected:
  void setWriteError(int err = 1) { writeError_ = err; }

 private:
  size_t printNumber(unsigned long long n, uint8_t base);
  size_t printSigned(long long n, int base);
  size_t printFloat(double number, uint8_t digits);
  int writeError_ = 0;
};
