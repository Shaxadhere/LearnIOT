#pragma once
#include "FreeRTOS.h"

struct LearniotTask;
typedef struct LearniotTask* TaskHandle_t;
typedef void (*TaskFunction_t)(void*);

typedef enum { eRunning = 0, eReady, eBlocked, eSuspended, eDeleted, eInvalid } eTaskState;
typedef enum { eNoAction = 0, eSetBits, eIncrement, eSetValueWithOverwrite, eSetValueWithoutOverwrite } eNotifyAction;

#ifdef __cplusplus
extern "C" {
#endif
BaseType_t xTaskCreatePinnedToCore(TaskFunction_t fn, const char* name, uint32_t stackDepth, void* param, UBaseType_t priority,
                                   TaskHandle_t* created, BaseType_t coreId);
BaseType_t xTaskCreate(TaskFunction_t fn, const char* name, uint32_t stackDepth, void* param, UBaseType_t priority,
                       TaskHandle_t* created);
void vTaskDelete(TaskHandle_t task);
void vTaskDelay(TickType_t ticks);
void vTaskDelayUntil(TickType_t* previousWakeTime, TickType_t increment);
BaseType_t xTaskDelayUntil(TickType_t* previousWakeTime, TickType_t increment);
TickType_t xTaskGetTickCount(void);
TickType_t xTaskGetTickCountFromISR(void);
TaskHandle_t xTaskGetCurrentTaskHandle(void);
const char* pcTaskGetName(TaskHandle_t task);
const char* pcTaskGetTaskName(TaskHandle_t task);
UBaseType_t uxTaskPriorityGet(TaskHandle_t task);
void vTaskPrioritySet(TaskHandle_t task, UBaseType_t priority);
UBaseType_t uxTaskGetStackHighWaterMark(TaskHandle_t task);
void vTaskSuspend(TaskHandle_t task);
void vTaskResume(TaskHandle_t task);
void vTaskSuspendAll(void);
BaseType_t xTaskResumeAll(void);
UBaseType_t uxTaskGetNumberOfTasks(void);
eTaskState eTaskGetState(TaskHandle_t task);
BaseType_t xTaskGenericNotify(TaskHandle_t task, uint32_t value, eNotifyAction action, uint32_t* previous);
uint32_t ulTaskNotifyTake(BaseType_t clearOnExit, TickType_t ticksToWait);
BaseType_t xTaskNotifyWait(uint32_t clearOnEntry, uint32_t clearOnExit, uint32_t* value, TickType_t ticksToWait);
void learniot_task_yield(void);
#ifdef __cplusplus
}
#endif

#define xTaskNotifyGive(task) xTaskGenericNotify((task), 0, eIncrement, NULL)
#define vTaskNotifyGiveFromISR(task, woken) ((void)xTaskGenericNotify((task), 0, eIncrement, NULL))
#define xTaskNotify(task, value, action) xTaskGenericNotify((task), (value), (action), NULL)
#define xTaskNotifyFromISR(task, value, action, woken) xTaskGenericNotify((task), (value), (action), NULL)
#define taskYIELD() learniot_task_yield()
#define vTaskStartScheduler() ((void)0)
