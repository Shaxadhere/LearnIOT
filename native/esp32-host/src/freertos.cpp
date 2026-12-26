// FreeRTOS on the host: tasks → std::thread, ticks = 1 ms, mutexes/queues/notifications via std primitives.
#include <Arduino.h>

#include <condition_variable>
#include <deque>
#include <list>

#include "hal_core.h"

struct LearniotTask {
  std::string name;
  UBaseType_t priority = 1;
  int core = 0;
  std::mutex m;
  std::condition_variable cv;
  uint32_t notify = 0;
  bool notified = false;
  bool deleted = false;
  std::thread::id tid;
};

namespace {
std::mutex gTasksLock;
std::list<LearniotTask*> gTasks;
thread_local LearniotTask* tCurrent = nullptr;
std::recursive_mutex gCritical;
struct TaskExit {};

void sleepTicks(TickType_t t) { std::this_thread::sleep_for(std::chrono::milliseconds(t)); }
}  // namespace

namespace hal {
void registerMainTask() {
  auto* t = new LearniotTask();
  t->name = "loopTask";
  t->core = 1;
  t->tid = std::this_thread::get_id();
  tCurrent = t;
  std::lock_guard<std::mutex> g(gTasksLock);
  gTasks.push_back(t);
}
}  // namespace hal

extern "C" {

void learniot_enter_critical(void) { gCritical.lock(); }
void learniot_exit_critical(void) { gCritical.unlock(); }
BaseType_t xPortGetCoreID(void) { return tCurrent ? tCurrent->core : 0; }

BaseType_t xTaskCreatePinnedToCore(TaskFunction_t fn, const char* name, uint32_t, void* param, UBaseType_t priority,
                                   TaskHandle_t* created, BaseType_t coreId) {
  auto* t = new LearniotTask();
  t->name = name ? name : "task";
  t->priority = priority;
  t->core = coreId == tskNO_AFFINITY ? 0 : coreId;
  {
    std::lock_guard<std::mutex> g(gTasksLock);
    gTasks.push_back(t);
  }
  if (created) *created = t;
  std::thread([t, fn, param] {
    tCurrent = t;
    t->tid = std::this_thread::get_id();
    try {
      fn(param);
    } catch (const TaskExit&) {
    }
    t->deleted = true;
  }).detach();
  return pdPASS;
}

BaseType_t xTaskCreate(TaskFunction_t fn, const char* name, uint32_t stack, void* param, UBaseType_t priority, TaskHandle_t* created) {
  return xTaskCreatePinnedToCore(fn, name, stack, param, priority, created, tskNO_AFFINITY);
}

void vTaskDelete(TaskHandle_t task) {
  if (!task || task == tCurrent) {
    if (tCurrent && tCurrent->name == "loopTask") {
      for (;;) sleepTicks(1000);  // Arduino: deleting loopTask just stops loop()
    }
    throw TaskExit{};
  }
  task->deleted = true;  // other threads can't be killed safely; mark only
}

void vTaskDelay(TickType_t ticks) { sleepTicks(ticks ? ticks : 1); }

void vTaskDelayUntil(TickType_t* prev, TickType_t inc) { xTaskDelayUntil(prev, inc); }

BaseType_t xTaskDelayUntil(TickType_t* prev, TickType_t inc) {
  const TickType_t next = *prev + inc;
  const TickType_t now = xTaskGetTickCount();
  *prev = next;
  if (static_cast<int32_t>(next - now) > 0) {
    sleepTicks(next - now);
    return pdTRUE;
  }
  // FreeRTOS returns immediately when already late; keep a minimal yield so a starved loop stays polite
  std::this_thread::yield();
  return pdFALSE;
}

TickType_t xTaskGetTickCount(void) { return static_cast<TickType_t>(millis()); }
TickType_t xTaskGetTickCountFromISR(void) { return xTaskGetTickCount(); }
TaskHandle_t xTaskGetCurrentTaskHandle(void) {
  if (!tCurrent) {
    auto* t = new LearniotTask();
    t->name = "pthread";
    tCurrent = t;
  }
  return tCurrent;
}
const char* pcTaskGetName(TaskHandle_t task) {
  if (!task) task = xTaskGetCurrentTaskHandle();
  return task->name.c_str();
}
const char* pcTaskGetTaskName(TaskHandle_t task) { return pcTaskGetName(task); }
UBaseType_t uxTaskPriorityGet(TaskHandle_t task) { return task ? task->priority : 1; }
void vTaskPrioritySet(TaskHandle_t task, UBaseType_t priority) {
  if (task) task->priority = priority;
}
UBaseType_t uxTaskGetStackHighWaterMark(TaskHandle_t) { return 1024; }
void vTaskSuspend(TaskHandle_t task) {
  if (!task || task == tCurrent)
    for (;;) sleepTicks(1000);
}
void vTaskResume(TaskHandle_t) {}
void vTaskSuspendAll(void) { gCritical.lock(); }
BaseType_t xTaskResumeAll(void) {
  gCritical.unlock();
  return pdFALSE;
}
UBaseType_t uxTaskGetNumberOfTasks(void) {
  std::lock_guard<std::mutex> g(gTasksLock);
  return static_cast<UBaseType_t>(gTasks.size());
}
eTaskState eTaskGetState(TaskHandle_t task) { return task && task->deleted ? eDeleted : eRunning; }

BaseType_t xTaskGenericNotify(TaskHandle_t task, uint32_t value, eNotifyAction action, uint32_t* previous) {
  if (!task) return pdFAIL;
  {
    std::lock_guard<std::mutex> g(task->m);
    if (previous) *previous = task->notify;
    switch (action) {
      case eIncrement: task->notify++; break;
      case eSetBits: task->notify |= value; break;
      case eSetValueWithOverwrite: task->notify = value; break;
      case eSetValueWithoutOverwrite:
        if (task->notified) return pdFAIL;
        task->notify = value;
        break;
      default: break;
    }
    task->notified = true;
  }
  task->cv.notify_all();
  return pdPASS;
}

uint32_t ulTaskNotifyTake(BaseType_t clearOnExit, TickType_t ticks) {
  LearniotTask* t = xTaskGetCurrentTaskHandle();
  std::unique_lock<std::mutex> lk(t->m);
  auto ready = [t] { return t->notify > 0; };
  if (ticks == portMAX_DELAY) t->cv.wait(lk, ready);
  else t->cv.wait_for(lk, std::chrono::milliseconds(ticks), ready);
  const uint32_t v = t->notify;
  if (v) {
    t->notify = clearOnExit ? 0 : v - 1;
  }
  t->notified = false;
  return v;
}

BaseType_t xTaskNotifyWait(uint32_t clearOnEntry, uint32_t clearOnExit, uint32_t* value, TickType_t ticks) {
  LearniotTask* t = xTaskGetCurrentTaskHandle();
  std::unique_lock<std::mutex> lk(t->m);
  if (!t->notified) t->notify &= ~clearOnEntry;
  auto ready = [t] { return t->notified; };
  bool got = ticks == portMAX_DELAY ? (t->cv.wait(lk, ready), true) : t->cv.wait_for(lk, std::chrono::milliseconds(ticks), ready);
  if (value) *value = t->notify;
  if (got) {
    t->notify &= ~clearOnExit;
    t->notified = false;
  }
  return got ? pdTRUE : pdFALSE;
}

void learniot_task_yield(void) { std::this_thread::yield(); }

}  // extern "C"

// ============================================================================ semaphores
struct LearniotSem {
  enum Kind { Mutex, Recursive, Counting } kind;
  std::timed_mutex mutex;
  std::recursive_timed_mutex rmutex;
  std::mutex m;
  std::condition_variable cv;
  UBaseType_t count = 0, max = 1;
};

extern "C" {

SemaphoreHandle_t xSemaphoreCreateMutex(void) {
  auto* s = new LearniotSem();
  s->kind = LearniotSem::Mutex;
  return s;
}
SemaphoreHandle_t xSemaphoreCreateRecursiveMutex(void) {
  auto* s = new LearniotSem();
  s->kind = LearniotSem::Recursive;
  return s;
}
SemaphoreHandle_t xSemaphoreCreateBinary(void) { return xSemaphoreCreateCounting(1, 0); }
SemaphoreHandle_t xSemaphoreCreateCounting(UBaseType_t max, UBaseType_t initial) {
  auto* s = new LearniotSem();
  s->kind = LearniotSem::Counting;
  s->max = max;
  s->count = initial;
  return s;
}

BaseType_t xSemaphoreTake(SemaphoreHandle_t s, TickType_t ticks) {
  if (!s) return pdFAIL;
  switch (s->kind) {
    case LearniotSem::Mutex:
      if (ticks == portMAX_DELAY) {
        s->mutex.lock();
        return pdTRUE;
      }
      return s->mutex.try_lock_for(std::chrono::milliseconds(ticks)) ? pdTRUE : pdFALSE;
    case LearniotSem::Recursive:
      if (ticks == portMAX_DELAY) {
        s->rmutex.lock();
        return pdTRUE;
      }
      return s->rmutex.try_lock_for(std::chrono::milliseconds(ticks)) ? pdTRUE : pdFALSE;
    default: {
      std::unique_lock<std::mutex> lk(s->m);
      auto ready = [s] { return s->count > 0; };
      if (ticks == portMAX_DELAY) s->cv.wait(lk, ready);
      else if (!s->cv.wait_for(lk, std::chrono::milliseconds(ticks), ready)) return pdFALSE;
      s->count--;
      return pdTRUE;
    }
  }
}

BaseType_t xSemaphoreGive(SemaphoreHandle_t s) {
  if (!s) return pdFAIL;
  switch (s->kind) {
    case LearniotSem::Mutex: s->mutex.unlock(); return pdTRUE;
    case LearniotSem::Recursive: s->rmutex.unlock(); return pdTRUE;
    default: {
      {
        std::lock_guard<std::mutex> g(s->m);
        if (s->count >= s->max) return pdFALSE;
        s->count++;
      }
      s->cv.notify_one();
      return pdTRUE;
    }
  }
}

BaseType_t xSemaphoreTakeRecursive(SemaphoreHandle_t s, TickType_t ticks) { return xSemaphoreTake(s, ticks); }
BaseType_t xSemaphoreGiveRecursive(SemaphoreHandle_t s) { return xSemaphoreGive(s); }
UBaseType_t uxSemaphoreGetCount(SemaphoreHandle_t s) {
  if (!s || s->kind != LearniotSem::Counting) return 0;
  std::lock_guard<std::mutex> g(s->m);
  return s->count;
}
void vSemaphoreDelete(SemaphoreHandle_t s) { delete s; }

}  // extern "C"

// ============================================================================ queues
struct LearniotQueue {
  UBaseType_t length;
  UBaseType_t itemSize;
  std::deque<std::vector<uint8_t>> items;
  std::mutex m;
  std::condition_variable notEmpty, notFull;
};

extern "C" {

QueueHandle_t xQueueCreate(UBaseType_t length, UBaseType_t itemSize) {
  auto* q = new LearniotQueue();
  q->length = length;
  q->itemSize = itemSize;
  return q;
}

static BaseType_t queuePut(QueueHandle_t q, const void* item, TickType_t ticks, bool front, bool overwrite) {
  if (!q) return pdFAIL;
  std::unique_lock<std::mutex> lk(q->m);
  if (overwrite && q->items.size() >= q->length) q->items.pop_front();
  auto space = [q] { return q->items.size() < q->length; };
  if (!space()) {
    if (ticks == 0) return errQUEUE_FULL;
    if (ticks == portMAX_DELAY) q->notFull.wait(lk, space);
    else if (!q->notFull.wait_for(lk, std::chrono::milliseconds(ticks), space)) return errQUEUE_FULL;
  }
  std::vector<uint8_t> v(static_cast<const uint8_t*>(item), static_cast<const uint8_t*>(item) + q->itemSize);
  if (front) q->items.push_front(std::move(v));
  else q->items.push_back(std::move(v));
  lk.unlock();
  q->notEmpty.notify_one();
  return pdPASS;
}

BaseType_t xQueueSend(QueueHandle_t q, const void* item, TickType_t ticks) { return queuePut(q, item, ticks, false, false); }
BaseType_t xQueueSendToBack(QueueHandle_t q, const void* item, TickType_t ticks) { return queuePut(q, item, ticks, false, false); }
BaseType_t xQueueSendToFront(QueueHandle_t q, const void* item, TickType_t ticks) { return queuePut(q, item, ticks, true, false); }
BaseType_t xQueueOverwrite(QueueHandle_t q, const void* item) { return queuePut(q, item, 0, false, true); }

static BaseType_t queueGet(QueueHandle_t q, void* buffer, TickType_t ticks, bool remove) {
  if (!q) return pdFAIL;
  std::unique_lock<std::mutex> lk(q->m);
  auto ready = [q] { return !q->items.empty(); };
  if (!ready()) {
    if (ticks == 0) return errQUEUE_EMPTY;
    if (ticks == portMAX_DELAY) q->notEmpty.wait(lk, ready);
    else if (!q->notEmpty.wait_for(lk, std::chrono::milliseconds(ticks), ready)) return errQUEUE_EMPTY;
  }
  memcpy(buffer, q->items.front().data(), q->itemSize);
  if (remove) {
    q->items.pop_front();
    lk.unlock();
    q->notFull.notify_one();
  }
  return pdPASS;
}

BaseType_t xQueueReceive(QueueHandle_t q, void* buffer, TickType_t ticks) { return queueGet(q, buffer, ticks, true); }
BaseType_t xQueuePeek(QueueHandle_t q, void* buffer, TickType_t ticks) { return queueGet(q, buffer, ticks, false); }
UBaseType_t uxQueueMessagesWaiting(QueueHandle_t q) {
  if (!q) return 0;
  std::lock_guard<std::mutex> g(q->m);
  return static_cast<UBaseType_t>(q->items.size());
}
UBaseType_t uxQueueSpacesAvailable(QueueHandle_t q) {
  if (!q) return 0;
  std::lock_guard<std::mutex> g(q->m);
  return q->length - static_cast<UBaseType_t>(q->items.size());
}
BaseType_t xQueueReset(QueueHandle_t q) {
  if (!q) return pdFAIL;
  {
    std::lock_guard<std::mutex> g(q->m);
    q->items.clear();
  }
  q->notFull.notify_all();
  return pdPASS;
}
void vQueueDelete(QueueHandle_t q) { delete q; }

}  // extern "C"
