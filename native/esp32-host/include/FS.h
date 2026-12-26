#pragma once
// Arduino-ESP32 FS API backed by a host directory.
#include <stdint.h>
#include <stdio.h>
#include <time.h>

#include <memory>
#include <string>

#include "Stream.h"

#define FILE_READ "r"
#define FILE_WRITE "w"
#define FILE_APPEND "a"

namespace fs {

enum SeekMode { SeekSet = 0, SeekCur = 1, SeekEnd = 2 };

struct FileImpl;
typedef std::shared_ptr<FileImpl> FileImplPtr;

class File : public Stream {
 public:
  File(FileImplPtr p = FileImplPtr()) : p_(p) {}

  size_t write(uint8_t) override;
  size_t write(const uint8_t* buf, size_t size) override;
  using Print::write;
  int available() override;
  int read() override;
  int peek() override;
  void flush() override;
  size_t read(uint8_t* buf, size_t size);
  size_t readBytes(char* buffer, size_t length) override { return read(reinterpret_cast<uint8_t*>(buffer), length); }
  using Stream::readBytes;
  bool seek(uint32_t pos, SeekMode mode);
  bool seek(uint32_t pos) { return seek(pos, SeekSet); }
  size_t position() const;
  size_t size() const;
  bool setBufferSize(size_t) { return true; }
  void close();
  operator bool() const;
  time_t getLastWrite();
  const char* path() const;
  const char* name() const;
  bool isDirectory(void);
  File openNextFile(const char* mode = FILE_READ);
  void rewindDirectory(void);

 protected:
  FileImplPtr p_;
};

class FS {
 public:
  explicit FS(const char* label) : label_(label) {}
  virtual ~FS() = default;
  File open(const char* path, const char* mode = FILE_READ, const bool create = false);
  File open(const String& path, const char* mode = FILE_READ, const bool create = false) { return open(path.c_str(), mode, create); }
  bool exists(const char* path);
  bool exists(const String& path) { return exists(path.c_str()); }
  bool remove(const char* path);
  bool remove(const String& path) { return remove(path.c_str()); }
  bool rename(const char* pathFrom, const char* pathTo);
  bool rename(const String& from, const String& to) { return rename(from.c_str(), to.c_str()); }
  bool mkdir(const char* path);
  bool mkdir(const String& path) { return mkdir(path.c_str()); }
  bool rmdir(const char* path);
  bool rmdir(const String& path) { return rmdir(path.c_str()); }

 protected:
  std::string root();
  bool mounted_ = false;
  std::string label_;
};

}  // namespace fs

using fs::File;
using fs::FS;
using fs::SeekCur;
using fs::SeekEnd;
using fs::SeekMode;
using fs::SeekSet;
