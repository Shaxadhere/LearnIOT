# Native firmware bridge protocol

Real PlatformIO/Arduino projects (e.g. TrackerPro) are compiled with the host C++ compiler against the
simulated ESP32 layer in `native/esp32-host/`. The resulting program *is* the microcontroller: it
runs the firmware's own `setup()`/`loop()` and FreeRTOS tasks, and talks to the workbench (browser)
through this protocol.

```
firmware process  ⇄ stdin/stdout JSON lines ⇄  Next.js server (src/lib/native/server.ts)  ⇄ SSE + POST ⇄  browser (NativeBoardRuntime)
```

Every message is one JSON object on one line, with a `t` (type) field. Binary data (UART) is base64 in `d`.
The firmware must never print anything else on stdout (its `Serial` output goes through `uart` messages);
the HAL may write human diagnostics to stderr (shown as `[hal]` lines in the Output console).

## Process environment

| Variable | Meaning |
| --- | --- |
| `LEARNIOT_STATE_DIR` | Directory for persistent board state: `nvs.json` (Preferences), `littlefs/` (LittleFS root), `rtc.bin` (RTC_DATA_ATTR memory + RTC clock). Survives restarts and deep sleep, like flash. |
| `LEARNIOT_WAKE` | `poweron` (default), `timer`, `ext1`, `sw` (ESP.restart), `wdt`. Drives `esp_sleep_get_wakeup_cause()` / `esp_reset_reason()`. RTC memory is only restored for `timer` / `ext1` / `sw` (deep-sleep wakes and soft resets). |
| `LEARNIOT_EXT1_STATUS` | Bit mask of the RTC GPIOs that caused an ext1 wake (`esp_sleep_get_ext1_wakeup_status()`). |

## Firmware → workbench

| `t` | Fields | When |
| --- | --- | --- |
| `boot` | `cause`, `chip` ("ESP32-D0WD-V3"), `psram` (bytes) | First message after start. |
| `pin` | `p` (GPIO), `mode` (`in`\|`out`\|`pullup`\|`pulldown`\|`od`), `v` (0/1, for outputs) | `pinMode`, `digitalWrite`, `gpio_*` calls. Send on every change. |
| `pwm` | `p`, `duty` (0..1), `freq` | `analogWrite` / `ledc*` (not used by TrackerPro). |
| `uart_cfg` | `u` (0 = USB `Serial`, 1 = `Serial1`, 2 = `Serial2`), `baud`, `rx`, `tx` (GPIO, -1 if none) | `HardwareSerial::begin`. |
| `uart` | `u`, `d` (base64 bytes) | Bytes transmitted by a UART. The HAL batches writes (flush every ~2 ms or on newline). |
| `req` | `id`, `op`, op-specific fields | A blocking call that needs the workbench. The calling thread waits (default timeout 1000 ms) for the matching `res`. |
| `twai` | `op` (`install`\|`start`\|`stop`\|`uninstall`\|`recover`), `tx`, `rx`, `kbps`, `listen` (bool) | TWAI (CAN) driver calls. |
| `can_tx` | `id`, `ext` (bool), `rtr` (bool), `d` (array of byte values) | `twai_transmit`. |
| `sleep` | `us` (timer wake, or null), `ext1Mask` (number or null), `ext1Mode` (`any_high`\|`all_low`) | `esp_deep_sleep_start()`. The process then exits with code 0. |
| `restart` | `reason` | `ESP.restart()` / `esp_restart()`. The process exits with code 0. |
| `fatal` | `msg` | Crash (abort, unhandled exception, failed assert). Process exits with code 1. |

### Requests (`req`)

| `op` | Fields | Response (`res`) |
| --- | --- | --- |
| `i2c_w` | `addr`, `data` (bytes), `sda`, `scl` | `ok` (true = ACK, false = NACK / no device) |
| `i2c_r` | `addr`, `n`, `sda`, `scl` | `data` (bytes; empty = NACK) |

`digitalRead` / `analogRead*` do **not** use requests: the workbench mirrors every GPIO's voltage into the
process with `in` messages, so reads are instant and thread-safe.

## Workbench → firmware

| `t` | Fields | Effect |
| --- | --- | --- |
| `in` | `p`, `v` (volts, or `null` = floating) | Updates the voltage the chip sees on a GPIO. The workbench sends a full snapshot right after `boot` and then every change. `digitalRead`: HIGH ≥ 2.475 V, LOW ≤ 0.825 V, hysteresis in between, floating = random. `analogReadMilliVolts`/`analogRead` use the ESP32 ADC curve (11 dB: 0.142–3.13 V → 0–4095). |
| `res` | `id`, plus `ok` / `data` | Answer to a `req`. |
| `uart` | `u`, `d` (base64) | Bytes arriving at a UART's RX (u = 0 is the Serial Monitor). |
| `can_rx` | `id`, `ext`, `rtr`, `d` | A frame received by the TWAI controller (only delivered while the driver is started). |
| `can_state` | `state` (`running`\|`bus_off`\|`stopped`), `tec`, `rec` | Bus health for `twai_get_status_info()`. |

## Server API (development only)

| Route | Body / query | Returns |
| --- | --- | --- |
| `POST /api/native/inspect` | `{ dir }` | `{ ok, name, env, board, sources: string[], libs: string[], readme }` for a PlatformIO project folder. |
| `POST /api/native/build` | `{ dir, env? }` | Streamed text: compiler output, PlatformIO-style progress lines, and a final line `@@RESULT {"ok":bool,"binary":string,"textBytes":number,"dataBytes":number}`. Incremental (object files cached by mtime). |
| `POST /api/native/start` | `{ session, binary, stateDir?, wake?, ext1Status? }` | `{ ok, stateDir }` — spawns the firmware. `stateDir` defaults to `~/.learniot/boards/<session>`. Kills a previous process of the same session. |
| `GET /api/native/events?session=` | — | Server-sent events, one firmware message per `data:` line, plus `{"t":"exit","code":n,"signal":s}` and `{"t":"stderr","text":...}`. |
| `POST /api/native/send` | `{ session, msgs: [...] }` | Writes messages to the firmware's stdin. |
| `POST /api/native/stop` | `{ session }` | Kills the process. |
| `POST /api/native/erase` | `{ session }` | Deletes the board's state dir (like `pio run -t erase`). |
