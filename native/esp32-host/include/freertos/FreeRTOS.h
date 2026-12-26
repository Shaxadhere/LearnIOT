#pragma once
// FreeRTOS on the host: tasks are std::threads, ticks are milliseconds.
#include <stdint.h>
#include <stddef.h>

typedef int BaseType_t;
typedef unsigned int UBaseType_t;
typedef uint32_t TickType_t;
typedef uint32_t StackType_t;

#define pdFALSE ((BaseType_t)0)
#define pdTRUE ((BaseType_t)1)
#define pdPASS (pdTRUE)
#define pdFAIL (pdFALSE)
#define errQUEUE_EMPTY ((BaseType_t)0)
#define errQUEUE_FULL ((BaseType_t)0)
#define errCOULD_NOT_ALLOCATE_REQUIRED_MEMORY (-1)

#define configTICK_RATE_HZ 1000
#define configMAX_PRIORITIES 25
#define configMINIMAL_STACK_SIZE 768
#define portTICK_PERIOD_MS ((TickType_t)1000 / configTICK_RATE_HZ)
#define portTICK_RATE_MS portTICK_PERIOD_MS
#define portMAX_DELAY ((TickType_t)0xffffffffUL)
#define pdMS_TO_TICKS(xTimeInMs) ((TickType_t)(((TickType_t)(xTimeInMs) * (TickType_t)configTICK_RATE_HZ) / (TickType_t)1000U))
#define pdTICKS_TO_MS(xTicks) ((TickType_t)(xTicks))
#define tskIDLE_PRIORITY ((UBaseType_t)0U)
#define tskNO_AFFINITY ((BaseType_t)0x7FFFFFFF)
#define PRO_CPU_NUM 0
#define APP_CPU_NUM 1
#define ARDUINO_RUNNING_CORE 1
#define CONFIG_ARDUINO_RUNNING_CORE 1

typedef struct { int owner; int count; } portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED {0, 0}

#ifdef __cplusplus
extern "C" {
#endif
void learniot_enter_critical(void);
void learniot_exit_critical(void);
BaseType_t xPortGetCoreID(void);
#ifdef __cplusplus
}
#endif

#define portENTER_CRITICAL(mux) learniot_enter_critical()
#define portEXIT_CRITICAL(mux) learniot_exit_critical()
#define portENTER_CRITICAL_ISR(mux) learniot_enter_critical()
#define portEXIT_CRITICAL_ISR(mux) learniot_exit_critical()
#define taskENTER_CRITICAL(mux) learniot_enter_critical()
#define taskEXIT_CRITICAL(mux) learniot_exit_critical()
#define portYIELD_FROM_ISR() ((void)0)
#define portDISABLE_INTERRUPTS() ((void)0)
#define portENABLE_INTERRUPTS() ((void)0)
#define vPortYield() taskYIELD()
