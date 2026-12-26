#pragma once
#include <stdint.h>
#include <stdbool.h>
#include "esp_err.h"
#include "freertos/task.h"

typedef struct {
  uint32_t timeout_ms;
  uint32_t idle_core_mask;
  bool trigger_panic;
} esp_task_wdt_config_t;

#ifdef __cplusplus
extern "C" {
#endif
// IDF 4.4 signature (Arduino-ESP32 2.x, platform espressif32@6.x)
esp_err_t esp_task_wdt_init(uint32_t timeout_s, bool panic);
esp_err_t esp_task_wdt_deinit(void);
esp_err_t esp_task_wdt_add(TaskHandle_t task);
esp_err_t esp_task_wdt_delete(TaskHandle_t task);
esp_err_t esp_task_wdt_reset(void);
esp_err_t esp_task_wdt_status(TaskHandle_t task);
#ifdef __cplusplus
}
#endif
void enableLoopWDT(void);
void disableLoopWDT(void);
void feedLoopWDT(void);
