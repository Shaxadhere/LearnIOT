// UARTs (HardwareSerial) and I2C (TwoWire), bridged to the workbench.
#include <Arduino.h>
#include <Wire.h>

#include "hal_core.h"

// ============================================================================ HardwareSerial
HardwareSerial Serial(0);
HardwareSerial Serial1(1);
HardwareSerial Serial2(2);
HardwareSerial& Serial0 = Serial;

static HardwareSerial* const kUarts[3] = {&Serial, &Serial1, &Serial2};

HardwareSerial::HardwareSerial(int uart_nr) : uart_(uart_nr) {}

void HardwareSerial::begin(unsigned long baud, uint32_t, int8_t rxPin, int8_t txPin, bool, unsigned long, uint8_t) {
  static const int8_t defRx[3] = {3, 9, 16};
  static const int8_t defTx[3] = {1, 10, 17};
  {
    std::lock_guard<std::mutex> g(m_);
    baud_ = baud;
    if (rxPin >= 0) rx_ = rxPin;
    else if (rx_ < 0) rx_ = defRx[uart_ % 3];
    if (txPin >= 0) tx_ = txPin;
    else if (tx_ < 0) tx_ = defTx[uart_ % 3];
    begun_ = true;
  }
  hal::JsonOut m("uart_cfg");
  m.integer("u", uart_).integer("baud", static_cast<long long>(baud)).integer("rx", rx_).integer("tx", tx_);
  hal::send(m.done());
}

void HardwareSerial::end(bool) {
  flush();
  std::lock_guard<std::mutex> g(m_);
  begun_ = false;
  rxBuf_.clear();
}

void HardwareSerial::updateBaudRate(unsigned long baud) {
  baud_ = baud;
  hal::JsonOut m("uart_cfg");
  m.integer("u", uart_).integer("baud", static_cast<long long>(baud)).integer("rx", rx_).integer("tx", tx_);
  hal::send(m.done());
}

size_t HardwareSerial::setRxBufferSize(size_t size) {
  std::lock_guard<std::mutex> g(m_);
  rxCap_ = size < 64 ? 64 : size;
  return rxCap_;
}

void HardwareSerial::setPins(int8_t rxPin, int8_t txPin, int8_t, int8_t) {
  if (rxPin >= 0) rx_ = rxPin;
  if (txPin >= 0) tx_ = txPin;
  if (begun_) updateBaudRate(baud_);
}

int HardwareSerial::available() {
  std::lock_guard<std::mutex> g(m_);
  return static_cast<int>(rxBuf_.size());
}
int HardwareSerial::peek() {
  std::lock_guard<std::mutex> g(m_);
  return rxBuf_.empty() ? -1 : rxBuf_.front();
}
int HardwareSerial::read() {
  std::lock_guard<std::mutex> g(m_);
  if (rxBuf_.empty()) return -1;
  int c = rxBuf_.front();
  rxBuf_.pop_front();
  return c;
}
size_t HardwareSerial::read(uint8_t* buffer, size_t size) {
  std::lock_guard<std::mutex> g(m_);
  size_t n = 0;
  while (n < size && !rxBuf_.empty()) {
    buffer[n++] = rxBuf_.front();
    rxBuf_.pop_front();
  }
  return n;
}

size_t HardwareSerial::write(uint8_t c) { return write(&c, 1); }
size_t HardwareSerial::write(const uint8_t* buffer, size_t size) {
  bool now = false;
  {
    std::lock_guard<std::mutex> g(m_);
    txBuf_.append(reinterpret_cast<const char*>(buffer), size);
    now = txBuf_.size() >= 512 || memchr(buffer, '\n', size) != nullptr;
  }
  if (now) _flushTx();
  return size;
}

void HardwareSerial::flush() { _flushTx(); }

void HardwareSerial::_flushTx() {
  std::string out;
  {
    std::lock_guard<std::mutex> g(m_);
    if (txBuf_.empty()) return;
    out.swap(txBuf_);
  }
  hal::JsonOut m("uart");
  m.integer("u", uart_).str("d", hal::b64enc(reinterpret_cast<const uint8_t*>(out.data()), out.size()));
  hal::send(m.done());
}

void HardwareSerial::_rx(const std::string& bytes) {
  std::lock_guard<std::mutex> g(m_);
  for (char c : bytes) {
    if (rxBuf_.size() >= rxCap_) break;  // RX ring buffer full: bytes are lost, like on the chip
    rxBuf_.push_back(static_cast<uint8_t>(c));
  }
}

namespace hal {
void uartRx(int u, const std::string& bytes) {
  if (u >= 0 && u < 3) kUarts[u]->_rx(bytes);
}
void flushAllUarts() {
  for (auto* s : kUarts) s->_flushTx();
}
void startUartFlusher() {
  std::thread([] {
    for (;;) {
      std::this_thread::sleep_for(std::chrono::milliseconds(2));
      flushAllUarts();
    }
  }).detach();
}
}  // namespace hal

// ============================================================================ TwoWire
TwoWire Wire(0);
TwoWire Wire1(1);

TwoWire::TwoWire(uint8_t bus) : bus_(bus) {
  if (bus == 1) {
    sda_ = -1;
    scl_ = -1;
  }
}

bool TwoWire::begin(int sda, int scl, uint32_t frequency) {
  if (sda >= 0) sda_ = sda;
  if (scl >= 0) scl_ = scl;
  if (frequency) freq_ = frequency;
  begun_ = true;
  return true;
}
bool TwoWire::end() {
  begun_ = false;
  return true;
}
bool TwoWire::setPins(int sda, int scl) {
  sda_ = sda;
  scl_ = scl;
  return true;
}
bool TwoWire::setClock(uint32_t frequency) {
  freq_ = frequency;
  return true;
}

void TwoWire::beginTransmission(uint16_t address) {
  txAddr_ = address;
  tx_.clear();
}

size_t TwoWire::write(uint8_t data) {
  if (tx_.size() >= I2C_BUFFER_LENGTH) return 0;
  tx_.push_back(data);
  return 1;
}
size_t TwoWire::write(const uint8_t* data, size_t quantity) {
  size_t n = 0;
  while (n < quantity && write(data[n])) ++n;
  return n;
}

uint8_t TwoWire::endTransmission(bool sendStop) {
  hal::JsonOut m("req");
  m.str("op", "i2c_w").integer("addr", txAddr_).bytes("data", tx_.data(), tx_.size()).integer("sda", sda_).integer("scl", scl_);
  tx_.clear();
  if (!sendStop) {
    // Repeated start (register pointer write before a read): answered optimistically so a register
    // read costs one round trip instead of two. A missing device still fails at requestFrom().
    hal::requestAsync(m);
    return 0;
  }
  hal::JVal res;
  if (!hal::request(m, res, 1000)) return 5;  // timeout
  return res.boolOr("ok", false) ? 0 : 2;     // 2 = NACK on address
}

size_t TwoWire::requestFrom(uint16_t address, size_t size, bool) {
  rx_.clear();
  rxPos_ = 0;
  if (size > I2C_BUFFER_LENGTH) size = I2C_BUFFER_LENGTH;
  hal::JsonOut m("req");
  m.str("op", "i2c_r").integer("addr", address).integer("n", static_cast<long long>(size)).integer("sda", sda_).integer("scl", scl_);
  hal::JVal res;
  if (!hal::request(m, res, 1000)) return 0;
  if (const hal::JVal* d = res.get("data"))
    for (const auto& b : d->arr) rx_.push_back(static_cast<uint8_t>(b.num));
  if (rx_.size() > size) rx_.resize(size);
  return rx_.size();
}

int TwoWire::available() { return static_cast<int>(rx_.size() - rxPos_); }
int TwoWire::read() { return rxPos_ < rx_.size() ? rx_[rxPos_++] : -1; }
int TwoWire::peek() { return rxPos_ < rx_.size() ? rx_[rxPos_] : -1; }
void TwoWire::flush() {
  rx_.clear();
  rxPos_ = 0;
  tx_.clear();
}
