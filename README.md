# LearnIOT Lab

A browser-based workbench for prototyping IoT devices. Drag microcontrollers and modules onto a grey cutting-mat workbench, wire them pin-to-pin, write real Arduino C++ and press **Run**. LEDs light, buzzers and speakers make sound, motors spin, displays draw, and every sensor shows the data it would send in the **Device Logs** tab.

```bash
npm install
npm run dev
```

Then open http://localhost:3000.

## What you can do

- **Build.** Drag parts from the left panel onto the mat. To make a jumper wire, click one pin and then another. Clicking empty space on the way adds a bend.
  - Right-click (or **R**) rotates the selected part. **Del** removes it. **Ctrl/⌘ + Z** undoes.
  - Parts dropped onto the breadboard connect through its holes, just like a real one.
- **Code.** Each board has its own sketch, written in Arduino C++. The editor checks it as you type and reports errors the way a compiler would, for example `'ledPin' was not declared in this scope`.
  - **✨ Generate from wiring** writes a starter sketch for whatever is connected to the board.
- **Run.** Press ▶ to power everything on.
  - Use the right panel to change the physical world while the sketch runs: distance, temperature, motion, light, gas, tilt, GPS position and so on.
  - Buttons, knobs, joysticks and keypads can also be clicked directly on the mat.
  - Hover any pin to see its live voltage, like a multimeter.
- **Observe.**
  - **Serial Monitor**, with baud-rate selection and a plotter view.
  - **Device Logs** shows protocol-level traffic, for example:
    - DHT22 40-bit frames
    - I²C register reads and writes
    - HC-SR04 echo timings
    - NMEA sentences from the GPS
    - NeoPixel frames
    - MQTT and HTTP packets
  - **Problems** lists wiring and electrical mistakes. It runs before you press Run as well.

## Installing firmware

Every board has its own flash memory, just like real hardware. What you type in the Code tab does nothing until you install it.

- **Run** only powers the circuit. Each board then runs the firmware currently installed on it.
- **Upload** (`Ctrl/⌘ + U`) compiles the sketch, prints Arduino-IDE-style size output, and flashes the board. The flashing log matches the real tool for each board: esptool for ESP32/ESP8266, avrdude for Uno/Nano, UF2 for Pico. The board then resets into the new firmware.
- **Verify** compiles without flashing.
- **Open .ino / Save .ino** loads or exports a sketch file.
- New boards ship with factory Blink firmware, as real Arduinos do.
- Real upload failures are reproduced. Something driving RX (D0) on an Uno gives `stk500_recv(): programmer is not responding`. GPIO12 pulled HIGH on an ESP32 gives the flash-voltage MD5 error.

### Real PlatformIO projects (native firmware)

A board's upload source can be switched from **Arduino sketch** to **PlatformIO project**, which points at a folder on your computer. On Upload, the dev server does the following:

1. It compiles the project's actual C++ sources with your computer's compiler (`clang++`/`g++`, C++17). They are compiled against a simulated ESP32 layer in `native/esp32-host/`, which covers:
   - Arduino core, `Serial`/`Serial1`/`Serial2` and `Wire`
   - FreeRTOS tasks, mutexes and queues
   - TWAI (CAN)
   - `Preferences`/NVS and LittleFS
   - deep sleep with RTC memory
   - ArduinoJson and other libraries from `.pio/libdeps`
2. It streams the real compiler output into the Output console.
3. It runs the resulting program as the board's chip. Its pins, UARTs, I²C and CAN are wired to the parts on the workbench (protocol: [`native/PROTOCOL.md`](native/PROTOCOL.md)).

Native firmware only works while the app runs locally with `npm run dev`, because it compiles and executes code on your computer.

The **Vehicle tracker** example uses this to run the TrackerPro firmware. The board is a LilyGO T-A7670E with an emulated A7670E 4G modem. It is connected to a simulated car: OBD-II/J1939 over CAN, GNSS, an MPU-6050, ignition sense through a PC817, and a 12 V supply divider.

Drive the car from its dashboard or its properties while the circuit runs:

- **Speed** slider plus **Driving style**. *Normal* stays under the firmware's harsh limits; *aggressive* exceeds them.
- Hold **BRAKE** for an ABS stop at ~0.8 g, or **FLOOR IT** for full throttle. When you let go, the driver keeps the speed reached.
- Hold **◀ TURN** / **TURN ▶** for a 25 m bend. The sideways force is v²/r, capped by tyre grip, so it counts as harsh above ~34 km/h. The **Steering** slider gives a continuous turn.
- The MPU-6050 feels the forward and sideways force and the yaw rate. The GPS course follows the turns.
- Trucks broadcast J1939 TPMS. You can give one tyre a **slow puncture**.

The simulated TrackerPro server validates every upload with the real server's zod schema (`src/lib/native/trackerpro-schema.ts`, copied from `next-server/src/lib/telemetry-schema.ts`). In the Device Logs it shows:

- the status the real server would return (201, or 400 "Validation failed" with the issues);
- the driving events raised in any frame of the batch;
- how many of the 129 fields were known and which groups came back null.

To send uploads to your real server instead, set the board's **Telemetry server** to *your server — real HTTP requests*. Then set **Your server (base URL)**, e.g. `http://localhost:4000` for next-server in development.

- It works like a public tunnel. The firmware keeps its own URL, and each request is delivered to the base URL with the same path, headers and body, through the dev-only `/api/native/http` route.
- Your server's real answer goes back to the firmware: 201, 401, 400 with details, or the commands list.
- If your server can't be reached, the modem reports the matching A76XX error (714 connect failed, 705 timeout, 713 DNS) and the firmware keeps the frames buffered.
- The device ID and key are the ones saved in the simulated flash. Set them in the Serial Monitor with `set id …` and `set key …`, using the secret from `npm run seed` (`scripts/.devices.local.json`).

## Hardware library

| Category | Parts |
|---|---|
| Boards | ESP32 DevKit V1, Arduino Uno R3, Arduino Nano, Raspberry Pi Pico, NodeMCU ESP8266 |
| Sensors | HC-SR501 PIR, HC-SR04 ultrasonic, DHT11, DHT22, DS18B20, MPU6050, BMP280, LDR, MQ-2 gas, sound (can use your mic), flame, rain, capacitive soil moisture, IR obstacle, hall effect, TTP223 touch |
| Comms | NEO-6M GPS (NMEA over UART), simulated Wi-Fi, HTTP and MQTT on ESP boards |
| Input | push button (with optional contact bounce), slide switch, potentiometer, joystick, rotary encoder, 4×4 keypad, ESP32 touch pad |
| Lights | LED (6 colours), RGB LED, NeoPixel ring 12 and 16, stick 8, 8×8 matrix, 12 V bulb |
| Sound | active buzzer, passive buzzer, 8 Ω speaker (each with its own timbre) |
| Motors | SG90 servo, DC motor, L298N H-bridge, 28BYJ-48 stepper with ULN2003, relay module, vibration motor |
| Displays | 16×2 and 20×4 I²C LCD (HD44780), 0.96″ SSD1306 OLED, TM1637 4-digit display |
| Power and prototyping | battery packs (9 V, 4×AA, 18650, 12 V), 2N2222 NPN transistor, IRF520 MOSFET, resistors, 400-point breadboard |

Supported Arduino libraries include:

- Servo / ESP32Servo
- DHT
- Wire
- Adafruit_NeoPixel
- LiquidCrystal_I2C
- Adafruit_SSD1306 / GFX
- Adafruit_MPU6050
- Adafruit_BMP280
- OneWire and DallasTemperature
- TM1637Display
- Stepper
- TinyGPSPlus
- SoftwareSerial
- Keypad
- EEPROM / Preferences (data persists between runs)
- WiFi, HTTPClient and PubSubClient (simulated network)

## How realistic is it?

The simulator works on the electrical level, not just on logic.

- **Circuit.**
  - Wires, breadboard strips and closed switches or relay contacts are merged into nets.
  - Every net is solved with drive strengths: supply, GPIO, pull-up/pull-down and floating.
  - Resistor networks are solved by nodal analysis, so voltage dividers and pull-ups behave correctly.
  - LED current is computed from forward voltage and series resistance. A blue LED on 3.3 V through 220 Ω really is dim. An LED wired straight across 5 V burns out.
- **Chip behaviour.**
  - ESP32 pins are 3.3 V only, and putting 5 V on them is flagged.
  - GPIO34–39 are input-only and have no pull-ups.
  - ADC2 pins stop working while Wi-Fi is on.
  - On the Uno, `int` is 16-bit, `analogWrite` only does PWM on pins ~3/5/6/9/10/11, and `digitalWrite` on an INPUT pin toggles the pull-up.
  - A floating input reads random noise.
  - ADC resolution matches each chip, and the ESP32 ADC has its non-linear ends.
  - C integer division and integer overflow behave as they do in C.
- **Module behaviour.**
  - PIR warm-up and false triggers, retrigger mode and the 2.5 s lockout.
  - DHT 2 s sampling limit and checksum.
  - The DS18B20 needs its 4.7 kΩ pull-up.
  - The BMP280 address is 0x76 or 0x77 depending on wiring.
  - The MPU6050 starts in sleep mode.
  - An LCD that was never initialised shows the familiar row of black boxes.
  - The OLED needs its charge pump enabled.
  - A 5 V relay coil won't pull in at 3.3 V.
  - The 28BYJ-48 only turns if the `Stepper` pins are given in IN1-IN3-IN2-IN4 order.
  - The servo moves at about 600 °/s and makes its whine.
- **Boot and serial.**
  - The ESP32 prints its ROM boot log at 115200 baud. The ESP8266 prints its log at 74880 baud, so at 115200 it shows up as garbage, exactly like the real board.
  - A Serial Monitor set to the wrong baud rate shows garbled text.
  - A crash prints a "Guru Meditation" panic that points to the sketch line.

## Limitations

- **Not a CPU emulator.** Sketches are translated from a large subset of Arduino C++ to JavaScript and run in real time. Timing is accurate to about a millisecond, not to clock cycles.
- **Unsupported C++.** Templates, user classes with methods, pointers and lambdas are not supported. Simple `struct`s, `enum`s, arrays, `#define`s and `#ifdef`s are.
- **No real network.** Network traffic (Wi-Fi, HTTP, MQTT) is simulated locally. Nothing leaves the browser.

## Project layout

```
src/
  app/                 Next.js entry (client-only workbench)
  components/          Canvas, Palette, Inspector, code editor, serial monitor, logs
  lib/
    sim/simulator.ts   netlist + electrical solver + device scheduling
    sim/board.ts       microcontroller runtime (pins, UART, interrupts, timing)
    sim/api.ts         Arduino core + library shims
    sim/transpiler.ts  Arduino C++ → JavaScript (line-preserving)
    audio.ts           Web Audio voices for buzzers, speakers, motors, relays
    codegen.ts         "Generate from wiring"
    examples.ts        ready-made projects
  parts/               part definitions: drawing + pins + behaviour model
```
