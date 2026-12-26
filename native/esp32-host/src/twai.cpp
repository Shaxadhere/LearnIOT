// ESP32 TWAI (CAN) controller. Frames are exchanged with the CAN transceiver on the workbench.
#include <Arduino.h>
#include <driver/twai.h>

#include <condition_variable>
#include <deque>

#include "hal_core.h"

namespace {
enum class Drv { kNone, kStopped, kRunning, kBusOff, kRecovering };
std::mutex gLock;
std::condition_variable gRxCv;
std::deque<twai_message_t> gRx;
Drv gState = Drv::kNone;
twai_general_config_t gCfg{};
uint32_t gKbps = 0;
uint32_t gTec = 0, gRec = 0, gTxFailed = 0, gRxMissed = 0, gBusErrors = 0;
uint32_t gAlertsEnabled = 0, gAlerts = 0;

uint32_t kbpsOf(const twai_timing_config_t* t) {
  if (!t || !t->brp) return 0;
  const double bit = 80000000.0 / (t->brp * (1.0 + t->tseg_1 + t->tseg_2));
  return static_cast<uint32_t>(bit / 1000.0 + 0.5);
}

void notify(const char* op) {
  hal::JsonOut m("twai");
  m.str("op", op).integer("tx", gCfg.tx_io).integer("rx", gCfg.rx_io).integer("kbps", gKbps).boolean("listen", gCfg.mode == TWAI_MODE_LISTEN_ONLY);
  hal::send(m.done());
}
}  // namespace

namespace hal {
void canRx(uint32_t id, bool ext, bool rtr, const std::vector<uint8_t>& data) {
  {
    std::lock_guard<std::mutex> g(gLock);
    if (gState != Drv::kRunning) return;
    if (gRx.size() >= (gCfg.rx_queue_len ? gCfg.rx_queue_len : 5)) {
      gRxMissed++;
      gAlerts |= TWAI_ALERT_RX_QUEUE_FULL;
      return;
    }
    twai_message_t m{};
    m.extd = ext;
    m.rtr = rtr;
    m.identifier = id & (ext ? TWAI_EXTD_ID_MASK : TWAI_STD_ID_MASK);
    m.data_length_code = static_cast<uint8_t>(data.size() > 8 ? 8 : data.size());
    memcpy(m.data, data.data(), m.data_length_code);
    gRx.push_back(m);
    gAlerts |= TWAI_ALERT_RX_DATA;
  }
  gRxCv.notify_all();
}
void canState(const std::string& state, uint32_t tec, uint32_t rec) {
  std::lock_guard<std::mutex> g(gLock);
  gTec = tec;
  gRec = rec;
  if (gState == Drv::kNone) return;
  if (state == "bus_off") {
    gState = Drv::kBusOff;
    gAlerts |= TWAI_ALERT_BUS_OFF;
  } else if (state == "stopped") gState = Drv::kStopped;
  else if (state == "running" && gState == Drv::kBusOff) gState = Drv::kRunning;
  if (tec > 127 || rec > 127) gAlerts |= TWAI_ALERT_ERR_PASS;
}
}  // namespace hal

extern "C" {

esp_err_t twai_driver_install(const twai_general_config_t* g, const twai_timing_config_t* t, const twai_filter_config_t*) {
  if (!g || !t) return ESP_ERR_INVALID_ARG;
  {
    std::lock_guard<std::mutex> lk(gLock);
    if (gState != Drv::kNone) return ESP_ERR_INVALID_STATE;
    gCfg = *g;
    gKbps = kbpsOf(t);
    gState = Drv::kStopped;
    gRx.clear();
    gTec = gRec = 0;
    gAlertsEnabled = g->alerts_enabled;
  }
  notify("install");
  return ESP_OK;
}

esp_err_t twai_driver_uninstall(void) {
  {
    std::lock_guard<std::mutex> lk(gLock);
    if (gState != Drv::kStopped && gState != Drv::kBusOff) return ESP_ERR_INVALID_STATE;
    gState = Drv::kNone;
    gRx.clear();
  }
  notify("uninstall");
  return ESP_OK;
}

esp_err_t twai_start(void) {
  {
    std::lock_guard<std::mutex> lk(gLock);
    if (gState != Drv::kStopped) return ESP_ERR_INVALID_STATE;
    gState = Drv::kRunning;
    gTec = gRec = 0;
  }
  notify("start");
  return ESP_OK;
}

esp_err_t twai_stop(void) {
  {
    std::lock_guard<std::mutex> lk(gLock);
    if (gState != Drv::kRunning) return ESP_ERR_INVALID_STATE;
    gState = Drv::kStopped;
    gRx.clear();
  }
  notify("stop");
  return ESP_OK;
}

esp_err_t twai_transmit(const twai_message_t* m, TickType_t) {
  if (!m || m->data_length_code > 8) return ESP_ERR_INVALID_ARG;
  {
    std::lock_guard<std::mutex> lk(gLock);
    if (gState != Drv::kRunning) return ESP_ERR_INVALID_STATE;
    if (gCfg.mode == TWAI_MODE_LISTEN_ONLY) return ESP_ERR_NOT_SUPPORTED;
  }
  hal::JsonOut out("can_tx");
  out.integer("id", m->identifier).boolean("ext", m->extd).boolean("rtr", m->rtr).bytes("d", m->data, m->rtr ? 0 : m->data_length_code);
  hal::send(out.done());
  return ESP_OK;
}

esp_err_t twai_receive(twai_message_t* m, TickType_t ticks) {
  if (!m) return ESP_ERR_INVALID_ARG;
  std::unique_lock<std::mutex> lk(gLock);
  if (gState == Drv::kNone) return ESP_ERR_INVALID_STATE;
  auto ready = [] { return !gRx.empty(); };
  if (!ready()) {
    if (ticks == 0) return ESP_ERR_TIMEOUT;
    if (ticks == portMAX_DELAY) gRxCv.wait(lk, ready);
    else if (!gRxCv.wait_for(lk, std::chrono::milliseconds(ticks), ready)) return ESP_ERR_TIMEOUT;
  }
  *m = gRx.front();
  gRx.pop_front();
  return ESP_OK;
}

esp_err_t twai_read_alerts(uint32_t* alerts, TickType_t ticks) {
  if (!alerts) return ESP_ERR_INVALID_ARG;
  const uint64_t end = hal::nowMicros() + static_cast<uint64_t>(ticks) * 1000;
  for (;;) {
    {
      std::lock_guard<std::mutex> lk(gLock);
      uint32_t a = gAlerts & gAlertsEnabled;
      if (a) {
        *alerts = a;
        gAlerts &= ~a;
        return ESP_OK;
      }
    }
    if (ticks != portMAX_DELAY && hal::nowMicros() >= end) break;
    delay(5);
  }
  *alerts = 0;
  return ESP_ERR_TIMEOUT;
}

esp_err_t twai_reconfigure_alerts(uint32_t alerts_enabled, uint32_t* current) {
  std::lock_guard<std::mutex> lk(gLock);
  if (gState == Drv::kNone) return ESP_ERR_INVALID_STATE;
  if (current) *current = gAlerts;
  gAlertsEnabled = alerts_enabled;
  return ESP_OK;
}

esp_err_t twai_initiate_recovery(void) {
  {
    std::lock_guard<std::mutex> lk(gLock);
    if (gState != Drv::kBusOff) return ESP_ERR_INVALID_STATE;
    // Recovery needs 128 × 11 recessive bits (a few ms); the driver then ends up STOPPED.
    gState = Drv::kStopped;
    gTec = gRec = 0;
    gAlerts |= TWAI_ALERT_BUS_RECOVERED;
  }
  notify("recover");
  return ESP_OK;
}

esp_err_t twai_get_status_info(twai_status_info_t* s) {
  if (!s) return ESP_ERR_INVALID_ARG;
  std::lock_guard<std::mutex> lk(gLock);
  if (gState == Drv::kNone) return ESP_ERR_INVALID_STATE;
  *s = twai_status_info_t{};
  s->state = gState == Drv::kRunning ? TWAI_STATE_RUNNING
             : gState == Drv::kBusOff ? TWAI_STATE_BUS_OFF
             : gState == Drv::kRecovering ? TWAI_STATE_RECOVERING
                                         : TWAI_STATE_STOPPED;
  s->msgs_to_rx = static_cast<uint32_t>(gRx.size());
  s->tx_error_counter = gTec;
  s->rx_error_counter = gRec;
  s->tx_failed_count = gTxFailed;
  s->rx_missed_count = gRxMissed;
  s->bus_error_count = gBusErrors;
  return ESP_OK;
}

esp_err_t twai_clear_transmit_queue(void) { return ESP_OK; }
esp_err_t twai_clear_receive_queue(void) {
  std::lock_guard<std::mutex> lk(gLock);
  gRx.clear();
  return ESP_OK;
}

}  // extern "C"
