#pragma once
// UARTs: Serial (USB console, uart 0), Serial1, Serial2. Bytes travel to/from the workbench.
#include <stdint.h>

#include <deque>
#include <mutex>
#include <string>

#include "Stream.h"

#define SERIAL_5N1 0x8000010
#define SERIAL_6N1 0x8000014
#define SERIAL_7N1 0x8000018
#define SERIAL_8N1 0x800001c
#define SERIAL_8N2 0x800003c
#define SERIAL_8E1 0x800001e
#define SERIAL_8O1 0x800001f

typedef enum { UART_BREAK_ERROR, UART_BUFFER_FULL_ERROR, UART_FIFO_OVF_ERROR, UART_FRAME_ERROR, UART_PARITY_ERROR } hardwareSerial_error_t;

class HardwareSerial : public Stream {
 public:
  explicit HardwareSerial(int uart_nr);
  ~HardwareSerial() override = default;

  void begin(unsigned long baud, uint32_t config = SERIAL_8N1, int8_t rxPin = -1, int8_t txPin = -1, bool invert = false,
             unsigned long timeout_ms = 20000UL, uint8_t rxfifo_full_thrhd = 112);
  void end(bool fullyTerminate = true);
  void updateBaudRate(unsigned long baud);
  unsigned long baudRate() { return baud_; }
  size_t setRxBufferSize(size_t size);
  size_t setTxBufferSize(size_t size) { return size; }
  void setPins(int8_t rxPin, int8_t txPin, int8_t ctsPin = -1, int8_t rtsPin = -1);
  void setRxTimeout(uint8_t) {}
  void setRxFIFOFull(uint8_t) {}
  void setHwFlowCtrlMode(uint8_t = 0, uint8_t = 64) {}
  void setDebugOutput(bool) {}
  void onReceive(void (*)(void), bool = false) {}

  int available() override;
  int availableForWrite() override { return 256; }
  int peek() override;
  int read() override;
  size_t read(uint8_t* buffer, size_t size);
  size_t read(char* buffer, size_t size) { return read(reinterpret_cast<uint8_t*>(buffer), size); }
  void flush() override;
  void flush(bool txOnly) { (void)txOnly; flush(); }
  size_t write(uint8_t c) override;
  size_t write(const uint8_t* buffer, size_t size) override;
  using Print::write;
  inline size_t write(unsigned long n) { return write(static_cast<uint8_t>(n)); }
  inline size_t write(long n) { return write(static_cast<uint8_t>(n)); }
  inline size_t write(unsigned int n) { return write(static_cast<uint8_t>(n)); }
  inline size_t write(int n) { return write(static_cast<uint8_t>(n)); }
  operator bool() const { return true; }

  // host-side plumbing
  void _rx(const std::string& bytes);
  void _flushTx();
  int number() const { return uart_; }

 private:
  int uart_;
  unsigned long baud_ = 0;
  int8_t rx_ = -1, tx_ = -1;
  bool begun_ = false;
  size_t rxCap_ = 256;
  std::deque<uint8_t> rxBuf_;
  std::string txBuf_;
  std::mutex m_;
};

extern HardwareSerial Serial;
extern HardwareSerial& Serial0;
extern HardwareSerial Serial1;
extern HardwareSerial Serial2;
