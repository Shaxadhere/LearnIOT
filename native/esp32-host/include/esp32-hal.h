#pragma once
// Misc ESP32 Arduino core definitions.
#include <stdint.h>
#include <stdio.h>

#ifndef IRAM_ATTR
#define IRAM_ATTR
#endif
#ifndef DRAM_ATTR
#define DRAM_ATTR
#endif
#ifndef ICACHE_RAM_ATTR
#define ICACHE_RAM_ATTR
#endif
#ifndef EXT_RAM_ATTR
#define EXT_RAM_ATTR
#endif
#define WORD_ALIGNED_ATTR __attribute__((aligned(4)))
#define ESP_EVENT_DECLARE_BASE(id) extern const char* id

// RTC slow memory: kept across deep sleep and software resets (saved to rtc.bin by the host layer)
#ifdef __APPLE__
#define RTC_DATA_ATTR __attribute__((section("__DATA,__rtc_data")))
#define RTC_NOINIT_ATTR __attribute__((section("__DATA,__rtc_data")))
#define RTC_RODATA_ATTR __attribute__((section("__DATA,__rtc_data")))
#else
#define RTC_DATA_ATTR __attribute__((section("rtc_data")))
#define RTC_NOINIT_ATTR __attribute__((section("rtc_data")))
#define RTC_RODATA_ATTR __attribute__((section("rtc_data")))
#endif
#define RTC_IRAM_ATTR
#define RTC_FAST_ATTR RTC_DATA_ATTR
#define RTC_SLOW_ATTR RTC_DATA_ATTR

typedef enum { ADC_0db, ADC_2_5db, ADC_6db, ADC_11db, ADC_ATTENDB_MAX } adc_attenuation_t;

// ESP-IDF style log macros (CORE_DEBUG_LEVEL). Go to stderr so they never corrupt the protocol.
#ifndef CORE_DEBUG_LEVEL
#define CORE_DEBUG_LEVEL 0
#endif
#define ARDUHAL_LOG_LEVEL_NONE 0
#define ARDUHAL_LOG_LEVEL_ERROR 1
#define ARDUHAL_LOG_LEVEL_WARN 2
#define ARDUHAL_LOG_LEVEL_INFO 3
#define ARDUHAL_LOG_LEVEL_DEBUG 4
#define ARDUHAL_LOG_LEVEL_VERBOSE 5
#define LEARNIOT_HAL_LOG(letter, level, fmt, ...) \
  do {                                            \
    if (CORE_DEBUG_LEVEL >= level) fprintf(stderr, "[" letter "] " fmt "\n", ##__VA_ARGS__); \
  } while (0)
#define log_e(fmt, ...) LEARNIOT_HAL_LOG("E", 1, fmt, ##__VA_ARGS__)
#define log_w(fmt, ...) LEARNIOT_HAL_LOG("W", 2, fmt, ##__VA_ARGS__)
#define log_i(fmt, ...) LEARNIOT_HAL_LOG("I", 3, fmt, ##__VA_ARGS__)
#define log_d(fmt, ...) LEARNIOT_HAL_LOG("D", 4, fmt, ##__VA_ARGS__)
#define log_v(fmt, ...) LEARNIOT_HAL_LOG("V", 5, fmt, ##__VA_ARGS__)
#define log_n(fmt, ...) LEARNIOT_HAL_LOG("N", 1, fmt, ##__VA_ARGS__)
#define ESP_LOGE(tag, fmt, ...) LEARNIOT_HAL_LOG("E", 1, "%s: " fmt, tag, ##__VA_ARGS__)
#define ESP_LOGW(tag, fmt, ...) LEARNIOT_HAL_LOG("W", 2, "%s: " fmt, tag, ##__VA_ARGS__)
#define ESP_LOGI(tag, fmt, ...) LEARNIOT_HAL_LOG("I", 3, "%s: " fmt, tag, ##__VA_ARGS__)
#define ESP_LOGD(tag, fmt, ...) LEARNIOT_HAL_LOG("D", 4, "%s: " fmt, tag, ##__VA_ARGS__)
#define ESP_LOGV(tag, fmt, ...) LEARNIOT_HAL_LOG("V", 5, "%s: " fmt, tag, ##__VA_ARGS__)
