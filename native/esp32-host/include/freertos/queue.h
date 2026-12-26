#pragma once
#include "FreeRTOS.h"

struct LearniotQueue;
typedef struct LearniotQueue* QueueHandle_t;
typedef QueueHandle_t xQueueHandle;

#ifdef __cplusplus
extern "C" {
#endif
QueueHandle_t xQueueCreate(UBaseType_t length, UBaseType_t itemSize);
BaseType_t xQueueSend(QueueHandle_t q, const void* item, TickType_t ticks);
BaseType_t xQueueSendToBack(QueueHandle_t q, const void* item, TickType_t ticks);
BaseType_t xQueueSendToFront(QueueHandle_t q, const void* item, TickType_t ticks);
BaseType_t xQueueOverwrite(QueueHandle_t q, const void* item);
BaseType_t xQueueReceive(QueueHandle_t q, void* buffer, TickType_t ticks);
BaseType_t xQueuePeek(QueueHandle_t q, void* buffer, TickType_t ticks);
UBaseType_t uxQueueMessagesWaiting(QueueHandle_t q);
UBaseType_t uxQueueSpacesAvailable(QueueHandle_t q);
BaseType_t xQueueReset(QueueHandle_t q);
void vQueueDelete(QueueHandle_t q);
#ifdef __cplusplus
}
#endif

#define xQueueSendFromISR(q, item, woken) xQueueSend((q), (item), 0)
#define xQueueSendToBackFromISR(q, item, woken) xQueueSendToBack((q), (item), 0)
#define xQueueReceiveFromISR(q, buf, woken) xQueueReceive((q), (buf), 0)
#define uxQueueMessagesWaitingFromISR(q) uxQueueMessagesWaiting(q)
