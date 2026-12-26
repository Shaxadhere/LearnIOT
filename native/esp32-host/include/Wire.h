#pragma once
// I2C master. Each transaction is a blocking request answered by the device on the workbench.
#include <stdint.h>

#include <vector>

#include "Stream.h"

#define I2C_BUFFER_LENGTH 128

class TwoWire : public Stream {
 public:
  explicit TwoWire(uint8_t bus);
  bool begin(int sda = -1, int scl = -1, uint32_t frequency = 0);
  bool begin(uint8_t slaveAddr, int sda, int scl, uint32_t frequency) { (void)slaveAddr; return begin(sda, scl, frequency); }
  bool end();
  bool setPins(int sda, int scl);
  bool setClock(uint32_t frequency);
  uint32_t getClock() { return freq_; }
  void setTimeOut(uint16_t timeOutMillis) { timeout_ms_ = timeOutMillis; }
  uint16_t getTimeOut() { return timeout_ms_; }

  void beginTransmission(uint16_t address);
  void beginTransmission(uint8_t address) { beginTransmission(static_cast<uint16_t>(address)); }
  void beginTransmission(int address) { beginTransmission(static_cast<uint16_t>(address)); }
  uint8_t endTransmission(bool sendStop);
  uint8_t endTransmission() { return endTransmission(true); }

  size_t requestFrom(uint16_t address, size_t size, bool sendStop = true);
  uint8_t requestFrom(uint8_t address, uint8_t size, uint8_t sendStop) {
    return static_cast<uint8_t>(requestFrom(static_cast<uint16_t>(address), static_cast<size_t>(size), sendStop != 0));
  }
  uint8_t requestFrom(uint8_t address, uint8_t size) { return requestFrom(address, size, static_cast<uint8_t>(1)); }
  uint8_t requestFrom(int address, int size) {
    return static_cast<uint8_t>(requestFrom(static_cast<uint16_t>(address), static_cast<size_t>(size), true));
  }
  uint8_t requestFrom(int address, int size, int sendStop) {
    return static_cast<uint8_t>(requestFrom(static_cast<uint16_t>(address), static_cast<size_t>(size), sendStop != 0));
  }

  size_t write(uint8_t data) override;
  size_t write(const uint8_t* data, size_t quantity) override;
  using Print::write;
  inline size_t write(unsigned long n) { return write(static_cast<uint8_t>(n)); }
  inline size_t write(long n) { return write(static_cast<uint8_t>(n)); }
  inline size_t write(unsigned int n) { return write(static_cast<uint8_t>(n)); }
  inline size_t write(int n) { return write(static_cast<uint8_t>(n)); }
  int available() override;
  int read() override;
  int peek() override;
  void flush() override;

 private:
  [[maybe_unused]] uint8_t bus_;
  int sda_ = 21, scl_ = 22;
  uint32_t freq_ = 100000;
  uint16_t timeout_ms_ = 50;
  bool begun_ = false;
  uint16_t txAddr_ = 0;
  std::vector<uint8_t> tx_;
  std::vector<uint8_t> rx_;
  size_t rxPos_ = 0;
};

extern TwoWire Wire;
extern TwoWire Wire1;
