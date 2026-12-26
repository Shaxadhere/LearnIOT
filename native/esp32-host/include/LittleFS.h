#pragma once
// LittleFS on the "flash" partition = $LEARNIOT_STATE_DIR/littlefs/
#include "FS.h"

namespace fs {
class LittleFSFS : public FS {
 public:
  LittleFSFS() : FS("littlefs") {}
  bool begin(bool formatOnFail = false, const char* basePath = "/littlefs", uint8_t maxOpenFiles = 10,
             const char* partitionLabel = "spiffs");
  bool format();
  size_t totalBytes();
  size_t usedBytes();
  void end();
};
}  // namespace fs

extern fs::LittleFSFS LittleFS;
