/**
 * Generates an Arduino sketch for a board from whatever is wired to it.
 * The output is plain, commented Arduino C++ that the simulator (and a real board) can run.
 */
import { getDef } from "@/parts/registry";
import { NOOP_HOOKS, Simulator } from "./sim/simulator";
import type { BoardInfo, PartDef, PartInstance, Project } from "./types";

interface Ctx {
  info: BoardInfo;
  board: PartInstance;
  bdef: PartDef;
  sim: Simulator;
}

function gpioOf(c: Ctx, part: string, pin: string): number | null {
  for (const p of c.sim.netPins(part, pin)) {
    if (p.part !== c.board.id) continue;
    const pd = c.bdef.pins.find((x) => x.id === p.pin);
    if (pd?.gpio !== undefined) return pd.gpio;
  }
  return null;
}

function netHas(c: Ctx, part: string, pin: string, kind: "gnd" | "power"): boolean {
  for (const p of c.sim.netPins(part, pin)) {
    const pt = c.sim.rt(p.part);
    const pd = pt?.def.pins.find((x) => x.id === p.pin);
    if (pd?.kind === kind && pt?.def.board) return true;
    if (kind === "gnd" && pd?.kind === "gnd") return true;
  }
  return false;
}

function pinExpr(c: Ctx, gpio: number): string {
  const pd = c.bdef.pins.find((p) => p.gpio === gpio);
  if (!pd) return String(gpio);
  if (c.info.family === "avr" && /^A\d$/.test(pd.label)) return pd.label;
  if (c.info.family === "esp8266" && /^D\d$/.test(pd.label)) return pd.label;
  if (c.info.family === "esp8266" && pd.label === "A0") return "A0";
  return String(gpio);
}

export function generateSketch(project: Project, boardId: string): string {
  const board = project.parts.find((p) => p.id === boardId);
  const bdef = board && getDef(board.type);
  if (!board || !bdef?.board) return "// No board selected\n";
  const info = bdef.board;
  const sim = new Simulator(project, NOOP_HOOKS, { analysis: true });
  const c: Ctx = { info, board, bdef, sim };
  const esp = info.family === "esp32";
  const baud = info.family === "avr" ? 9600 : 115200;
  const adcMax = (1 << info.adcReadBits) - 1;

  const includes = new Set<string>();
  const globals: string[] = [];
  const setup: string[] = [];
  const read: string[] = [];
  const prints: string[] = [];
  const triggers: string[] = [];
  const onAlert: string[] = [];
  const onIdle: string[] = [];
  const always: string[] = [];
  const lcdLines: string[] = [];
  const notes: string[] = [];
  const counts: Record<string, number> = {};
  let needWire = false;
  let loopDelay = 50;
  let analogKnob: string | null = null;

  const name = (base: string) => {
    counts[base] = (counts[base] ?? 0) + 1;
    return counts[base] > 1 ? `${base}${counts[base]}` : base;
  };
  const pinConst = (base: string, gpio: number, comment: string) => {
    const n = name(base);
    globals.push(`const int ${n} = ${pinExpr(c, gpio)};`.padEnd(34) + `// ${comment}`);
    return n;
  };

  const others = project.parts.filter((p) => p.id !== boardId);
  // order: inputs/sensors first, then outputs, then displays
  const order = (p: PartInstance) => {
    const cat = getDef(p.type)?.category;
    return cat === "sensors" || cat === "input" || cat === "comms" ? 0 : cat === "displays" ? 2 : 1;
  };
  for (const p of [...others].sort((a, b) => order(a) - order(b))) {
    const g = (pin: string) => gpioOf(c, p.id, pin);
    const d = getDef(p.type);
    if (!d) continue;
    switch (p.type) {
      case "pir-hcsr501": {
        const pin = g("OUT");
        if (pin === null) break;
        const n = pinConst("PIR_PIN", pin, "HC-SR501 OUT");
        setup.push(`pinMode(${n}, INPUT);`);
        const v = name("motion");
        read.push(`bool ${v} = digitalRead(${n}) == HIGH;`);
        prints.push(`"${v}:", ${v}`);
        triggers.push(v);
        break;
      }
      case "hcsr04": {
        const t = g("TRIG");
        const e = g("ECHO");
        if (t === null || e === null) break;
        const tn = pinConst("TRIG_PIN", t, "HC-SR04 TRIG");
        const en = pinConst("ECHO_PIN", e, "HC-SR04 ECHO");
        setup.push(`pinMode(${tn}, OUTPUT);`, `pinMode(${en}, INPUT);`);
        const v = name("distanceCm");
        read.push(
          `digitalWrite(${tn}, LOW);`,
          `delayMicroseconds(2);`,
          `digitalWrite(${tn}, HIGH);       // 10 µs trigger pulse`,
          `delayMicroseconds(10);`,
          `digitalWrite(${tn}, LOW);`,
          `long ${v}Echo = pulseIn(${en}, HIGH, 30000);`,
          `float ${v} = ${v}Echo * 0.0343 / 2.0;   // speed of sound`,
        );
        prints.push(`"dist:", ${v}`);
        triggers.push(`(${v} > 0 && ${v} < 20)`);
        lcdLines.push(`"Dist: " + String(${v}, 1) + " cm"`);
        break;
      }
      case "dht22":
      case "dht11": {
        const pin = g("DATA");
        if (pin === null) break;
        includes.add("#include <DHT.h>");
        const n = pinConst("DHT_PIN", pin, d.name);
        const obj = name("dht");
        globals.push(`DHT ${obj}(${n}, ${p.type === "dht22" ? "DHT22" : "DHT11"});`);
        setup.push(`${obj}.begin();`);
        read.push(`float temp = ${obj}.readTemperature();`, `float hum = ${obj}.readHumidity();`, `if (isnan(temp) || isnan(hum)) Serial.println("Failed to read from DHT sensor!");`);
        prints.push(`"temp:", temp`, `" hum:", hum`);
        triggers.push(`temp > 30`);
        lcdLines.push(`"T:" + String(temp, 1) + "C H:" + String(hum, 0) + "%"`);
        loopDelay = Math.max(loopDelay, 100);
        break;
      }
      case "ds18b20": {
        const pin = g("DQ");
        if (pin === null) break;
        includes.add("#include <OneWire.h>");
        includes.add("#include <DallasTemperature.h>");
        const n = pinConst("ONE_WIRE_PIN", pin, "DS18B20 data (needs 4.7k pull-up)");
        globals.push(`OneWire oneWire(${n});`, `DallasTemperature probes(&oneWire);`);
        setup.push(`probes.begin();`);
        read.push(`probes.requestTemperatures();`, `float waterTemp = probes.getTempCByIndex(0);`);
        prints.push(`"water:", waterTemp`);
        lcdLines.push(`"Probe: " + String(waterTemp, 1) + "C"`);
        break;
      }
      case "mpu6050": {
        if (g("SDA") === null || g("SCL") === null) break;
        needWire = true;
        includes.add("#include <Adafruit_MPU6050.h>");
        globals.push(`Adafruit_MPU6050 mpu;`);
        const addr = netHas(c, p.id, "AD0", "power") ? "0x69" : "0x68";
        setup.push(`if (!mpu.begin(${addr})) Serial.println("MPU6050 not found!");`, `mpu.setAccelerometerRange(MPU6050_RANGE_2_G);`);
        read.push(`sensors_event_t a, gy, t;`, `mpu.getEvent(&a, &gy, &t);`, `float roll = atan2(a.acceleration.y, a.acceleration.z) * RAD_TO_DEG;`, `float pitch = atan2(-a.acceleration.x, sqrt(a.acceleration.y * a.acceleration.y + a.acceleration.z * a.acceleration.z)) * RAD_TO_DEG;`);
        prints.push(`"roll:", roll`, `" pitch:", pitch`);
        triggers.push(`(abs(roll) > 45 || abs(pitch) > 45)`);
        lcdLines.push(`"R:" + String(roll, 0) + " P:" + String(pitch, 0)`);
        break;
      }
      case "bmp280": {
        if (g("SDA") === null || g("SCL") === null) break;
        needWire = true;
        includes.add("#include <Adafruit_BMP280.h>");
        globals.push(`Adafruit_BMP280 bmp;`);
        const addr = netHas(c, p.id, "SDO", "power") ? "0x77" : "0x76";
        setup.push(`if (!bmp.begin(${addr})) Serial.println("BMP280 not found — check wiring / address");`);
        read.push(`float pressure = bmp.readPressure() / 100.0;   // hPa`, `float altitude = bmp.readAltitude(1013.25);`);
        prints.push(`"hPa:", pressure`, `" alt:", altitude`);
        lcdLines.push(`String(pressure, 1) + " hPa"`);
        break;
      }
      case "ldr-module":
      case "mq2-gas":
      case "sound-sensor":
      case "flame-sensor":
      case "rain-sensor": {
        const base = { "ldr-module": "LIGHT", "mq2-gas": "GAS", "sound-sensor": "SOUND", "flame-sensor": "FLAME", "rain-sensor": "RAIN" }[p.type]!;
        const v = { "ldr-module": "light", "mq2-gas": "gas", "sound-sensor": "sound", "flame-sensor": "flame", "rain-sensor": "rain" }[p.type]!;
        const ao = g("AO");
        const dpin = g("DO");
        if (ao !== null) {
          const n = pinConst(`${base}_AO`, ao, `${d.name} AO`);
          read.push(`int ${v}Raw = analogRead(${n});   // 0..${adcMax}`);
          prints.push(`"${v}:", ${v}Raw`);
          if (!analogKnob) lcdLines.push(`"${v}: " + String(${v}Raw)`);
        }
        if (dpin !== null) {
          const n = pinConst(`${base}_DO`, dpin, `${d.name} DO (LOW = triggered)`);
          setup.push(`pinMode(${n}, INPUT);`);
          read.push(`bool ${v}Detected = digitalRead(${n}) == LOW;`);
          triggers.push(`${v}Detected`);
        }
        break;
      }
      case "soil-moisture": {
        const ao = g("AOUT");
        if (ao === null) break;
        const n = pinConst("SOIL_PIN", ao, "capacitive soil sensor");
        const dry = Math.round((2.75 / info.adcRef) * adcMax);
        const wet = Math.round((1.25 / info.adcRef) * adcMax);
        read.push(`int soilRaw = analogRead(${n});`, `int moisture = constrain(map(soilRaw, ${dry}, ${wet}, 0, 100), 0, 100);   // calibrate: dry air → 0 %, water → 100 %`);
        prints.push(`"moisture:", moisture`);
        triggers.push(`moisture < 30`);
        lcdLines.push(`"Soil: " + String(moisture) + "%"`);
        break;
      }
      case "ir-obstacle":
      case "hall-sensor":
      case "touch-ttp223": {
        const pinId = p.type === "ir-obstacle" ? "OUT" : p.type === "hall-sensor" ? "S" : "IO";
        const pin = g(pinId);
        if (pin === null) break;
        const base = p.type === "ir-obstacle" ? "IR_PIN" : p.type === "hall-sensor" ? "HALL_PIN" : "TOUCH_PIN";
        const v = p.type === "ir-obstacle" ? "obstacle" : p.type === "hall-sensor" ? "magnet" : "touched";
        const n = pinConst(base, pin, d.name);
        setup.push(`pinMode(${n}, INPUT);`);
        read.push(`bool ${v} = digitalRead(${n}) == ${p.type === "touch-ttp223" ? "HIGH" : "LOW"};`);
        prints.push(`"${v}:", ${v}`);
        triggers.push(v);
        break;
      }
      case "pushbutton": {
        let pin = g("1a");
        let other = "2a";
        if (pin === null) {
          pin = g("2a");
          other = "1a";
        }
        if (pin === null) break;
        const toVcc = netHas(c, p.id, other, "power");
        const n = pinConst("BUTTON_PIN", pin, `push button (${toVcc ? "to VCC, needs pull-down" : "to GND, internal pull-up"})`);
        setup.push(`pinMode(${n}, ${toVcc ? "INPUT" : "INPUT_PULLUP"});`);
        const v = name("pressed");
        read.push(`bool ${v} = digitalRead(${n}) == ${toVcc ? "HIGH" : "LOW"};`);
        prints.push(`"${v}:", ${v}`);
        triggers.push(v);
        break;
      }
      case "slide-switch": {
        const pin = g("C");
        if (pin === null) break;
        const n = pinConst("SWITCH_PIN", pin, "slide switch common");
        setup.push(`pinMode(${n}, INPUT_PULLUP);`);
        read.push(`bool switchOn = digitalRead(${n}) == LOW;`);
        triggers.push("switchOn");
        break;
      }
      case "potentiometer": {
        const pin = g("W");
        if (pin === null) break;
        const n = pinConst("POT_PIN", pin, "potentiometer wiper");
        read.push(`int knob = analogRead(${n});   // 0..${adcMax}`);
        prints.push(`"knob:", knob`);
        analogKnob = "knob";
        lcdLines.push(`"Knob: " + String(map(knob, 0, ${adcMax}, 0, 100)) + "%"`);
        break;
      }
      case "joystick-ky023": {
        const x = g("VRx");
        const y = g("VRy");
        const sw = g("SW");
        if (x !== null) read.push(`int joyX = analogRead(${pinConst("JOY_X", x, "joystick VRx")});`);
        if (y !== null) read.push(`int joyY = analogRead(${pinConst("JOY_Y", y, "joystick VRy")});`);
        if (sw !== null) {
          const n = pinConst("JOY_SW", sw, "joystick switch");
          setup.push(`pinMode(${n}, INPUT_PULLUP);`);
          read.push(`bool joyPressed = digitalRead(${n}) == LOW;`);
          triggers.push("joyPressed");
        }
        if (x !== null) prints.push(`"x:", joyX`);
        if (y !== null) prints.push(`" y:", joyY`);
        if (x !== null && !analogKnob) analogKnob = "joyX";
        break;
      }
      case "rotary-encoder": {
        const a = g("CLK");
        const b = g("DT");
        if (a === null || b === null) break;
        const an = pinConst("ENC_CLK", a, "encoder CLK");
        const bn = pinConst("ENC_DT", b, "encoder DT");
        globals.push(`int encoderPos = 0;`, `int lastClk = HIGH;`);
        setup.push(`pinMode(${an}, INPUT);`, `pinMode(${bn}, INPUT);`, `lastClk = digitalRead(${an});`);
        read.push(`int clk = digitalRead(${an});`, `if (clk != lastClk && clk == LOW) {`, `  if (digitalRead(${bn}) != clk) encoderPos++; else encoderPos--;`, `  Serial.print("Encoder: "); Serial.println(encoderPos);`, `}`, `lastClk = clk;`);
        loopDelay = 2;
        break;
      }
      case "keypad-4x4": {
        const rows = ["R1", "R2", "R3", "R4"].map(g);
        const cols = ["C1", "C2", "C3", "C4"].map(g);
        if (rows.some((x) => x === null) || cols.some((x) => x === null)) {
          notes.push("Keypad: wire all 8 pins (R1–R4, C1–C4) to use it.");
          break;
        }
        includes.add("#include <Keypad.h>");
        globals.push(
          `const byte ROWS = 4, COLS = 4;`,
          `char keys[ROWS][COLS] = {`,
          `  {'1','2','3','A'}, {'4','5','6','B'}, {'7','8','9','C'}, {'*','0','#','D'}`,
          `};`,
          `byte rowPins[ROWS] = {${rows.join(", ")}};`,
          `byte colPins[COLS] = {${cols.join(", ")}};`,
          `Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);`,
        );
        read.push(`char key = keypad.getKey();`, `if (key) { Serial.print("Key: "); Serial.println(key); }`);
        loopDelay = 10;
        break;
      }
      case "gps-neo6m": {
        const tx = g("TX");
        const rx = g("RX");
        if (tx === null) break;
        includes.add("#include <TinyGPSPlus.h>");
        globals.push(`TinyGPSPlus gps;`);
        let port = "gpsSerial";
        if (esp) {
          port = "Serial2";
          setup.push(`Serial2.begin(9600, SERIAL_8N1, ${tx}, ${rx ?? -1});   // RX pin, TX pin`);
        } else {
          includes.add("#include <SoftwareSerial.h>");
          globals.push(`SoftwareSerial gpsSerial(${pinExpr(c, tx)}, ${rx !== null ? pinExpr(c, rx) : 255});   // RX, TX`);
          setup.push(`gpsSerial.begin(9600);`);
        }
        read.push(`while (${port}.available() > 0) gps.encode(${port}.read());`);
        always.push(
          `static unsigned long lastFix = 0;`,
          `if (millis() - lastFix > 2000) {`,
          `  lastFix = millis();`,
          `  if (gps.location.isValid()) {`,
          `    Serial.print("Lat: "); Serial.print(gps.location.lat(), 6);`,
          `    Serial.print("  Lng: "); Serial.print(gps.location.lng(), 6);`,
          `    Serial.print("  Sats: "); Serial.println(gps.satellites.value());`,
          `  } else {`,
          `    Serial.print("Waiting for GPS fix… chars received: "); Serial.println(gps.charsProcessed());`,
          `  }`,
          `}`,
        );
        loopDelay = 5;
        break;
      }
      // ---------------------------------------------------------- outputs
      case "led": {
        const a = g("A");
        const k = g("C");
        if (a !== null) {
          const n = pinConst("LED_PIN", a, `${String(p.props.color ?? "red")} LED anode`);
          setup.push(`pinMode(${n}, OUTPUT);`);
          onAlert.push(`digitalWrite(${n}, HIGH);`);
          onIdle.push(`digitalWrite(${n}, LOW);`);
        } else if (k !== null) {
          const n = pinConst("LED_PIN", k, "LED cathode (active LOW)");
          setup.push(`pinMode(${n}, OUTPUT);`);
          onAlert.push(`digitalWrite(${n}, LOW);`);
          onIdle.push(`digitalWrite(${n}, HIGH);`);
        }
        break;
      }
      case "rgb-led": {
        const pins = (["R", "G", "B"] as const).map((x) => [x, g(x)] as const);
        const anode = p.props.common === "anode";
        const names: Record<string, string> = {};
        for (const [ch, pin] of pins) {
          if (pin === null) continue;
          names[ch] = pinConst(`RGB_${ch}`, pin, `RGB LED ${ch}`);
          setup.push(`pinMode(${names[ch]}, OUTPUT);`);
        }
        const w = (ch: string, v: number) => (names[ch] ? `analogWrite(${names[ch]}, ${anode ? 255 - v : v});` : "");
        onAlert.push(w("R", 255), w("G", 0), w("B", 0));
        onIdle.push(w("R", 0), w("G", 160), w("B", 40));
        break;
      }
      case "buzzer-active":
      case "vibration-motor": {
        const pin = g(p.type === "buzzer-active" ? "+" : "IN");
        if (pin === null) break;
        const n = pinConst(p.type === "buzzer-active" ? "BUZZER_PIN" : "VIBRO_PIN", pin, d.name);
        setup.push(`pinMode(${n}, OUTPUT);`);
        onAlert.push(`digitalWrite(${n}, HIGH);`);
        onIdle.push(`digitalWrite(${n}, LOW);`);
        break;
      }
      case "buzzer-passive":
      case "speaker-8ohm": {
        const pin = g("+");
        if (pin === null) break;
        const n = pinConst(p.type === "speaker-8ohm" ? "SPEAKER_PIN" : "BUZZER_PIN", pin, d.name);
        setup.push(`pinMode(${n}, OUTPUT);`);
        onAlert.push(`tone(${n}, (millis() / 250) % 2 ? 1400 : 1000);   // two-tone siren`);
        onIdle.push(`noTone(${n});`);
        break;
      }
      case "relay-module": {
        const pin = g("IN");
        if (pin === null) break;
        const low = (p.props.trigger ?? "low") === "low";
        const n = pinConst("RELAY_PIN", pin, `relay IN (${low ? "LOW" : "HIGH"}-level trigger)`);
        setup.push(`pinMode(${n}, OUTPUT);`, `digitalWrite(${n}, ${low ? "HIGH" : "LOW"});   // relay off`);
        onAlert.push(`digitalWrite(${n}, ${low ? "LOW" : "HIGH"});   // relay ON`);
        onIdle.push(`digitalWrite(${n}, ${low ? "HIGH" : "LOW"});`);
        break;
      }
      case "servo-sg90": {
        const pin = g("SIG");
        if (pin === null) break;
        includes.add(esp ? "#include <ESP32Servo.h>" : "#include <Servo.h>");
        const n = pinConst("SERVO_PIN", pin, "SG90 signal (orange)");
        const obj = name("servo");
        globals.push(`Servo ${obj};`);
        setup.push(`${obj}.attach(${n});`);
        if (analogKnob) always.push(`${obj}.write(map(${analogKnob}, 0, ${adcMax}, 0, 180));   // follow the knob`);
        else {
          onAlert.push(`${obj}.write(180);`);
          onIdle.push(`${obj}.write(0);`);
        }
        break;
      }
      case "dc-motor":
        break;
      case "l298n": {
        const in1 = g("IN1");
        const in2 = g("IN2");
        const ena = g("ENA");
        if (in1 === null || in2 === null) break;
        const a = pinConst("MOTOR_IN1", in1, "L298N IN1");
        const b = pinConst("MOTOR_IN2", in2, "L298N IN2");
        setup.push(`pinMode(${a}, OUTPUT);`, `pinMode(${b}, OUTPUT);`);
        let en = "";
        if (ena !== null) {
          en = pinConst("MOTOR_ENA", ena, "L298N ENA (remove jumper)");
          setup.push(`pinMode(${en}, OUTPUT);`);
        }
        const speed = analogKnob ? `map(${analogKnob}, 0, ${adcMax}, 0, 255)` : "255";
        onAlert.push(`digitalWrite(${a}, HIGH);`, `digitalWrite(${b}, LOW);`, ...(en ? [`analogWrite(${en}, ${speed});`] : []));
        onIdle.push(`digitalWrite(${a}, LOW);`, `digitalWrite(${b}, LOW);`);
        break;
      }
      case "stepper-28byj48": {
        const ins = ["IN1", "IN2", "IN3", "IN4"].map(g);
        if (ins.some((x) => x === null)) break;
        includes.add("#include <Stepper.h>");
        globals.push(`const int STEPS_PER_REV = 2048;`, `// 28BYJ-48 + ULN2003: pass the pins in the order IN1, IN3, IN2, IN4!`, `Stepper stepper(STEPS_PER_REV, ${pinExpr(c, ins[0]!)}, ${pinExpr(c, ins[2]!)}, ${pinExpr(c, ins[1]!)}, ${pinExpr(c, ins[3]!)});`);
        setup.push(`stepper.setSpeed(12);   // RPM (max ≈15 for this motor)`);
        onAlert.push(`stepper.step(64);    // ~11° per loop`);
        break;
      }
      case "neopixel-ring-12":
      case "neopixel-ring-16":
      case "neopixel-stick-8":
      case "neopixel-matrix-8x8": {
        const pin = g("DIN");
        if (pin === null) break;
        const n = { "neopixel-ring-12": 12, "neopixel-ring-16": 16, "neopixel-stick-8": 8, "neopixel-matrix-8x8": 64 }[p.type]!;
        includes.add("#include <Adafruit_NeoPixel.h>");
        const pn = pinConst("PIXEL_PIN", pin, d.name);
        const obj = name("pixels");
        globals.push(`Adafruit_NeoPixel ${obj}(${n}, ${pn}, NEO_GRB + NEO_KHZ800);`);
        setup.push(`${obj}.begin();`, `${obj}.setBrightness(60);`);
        onAlert.push(`${obj}.fill(${obj}.Color(255, 0, 0));`, `${obj}.show();`);
        onIdle.push(`${obj}.rainbow((millis() * 20) & 0xFFFF);`, `${obj}.show();`);
        break;
      }
      case "lcd1602-i2c":
      case "lcd2004-i2c": {
        if (g("SDA") === null || g("SCL") === null) break;
        needWire = true;
        includes.add("#include <LiquidCrystal_I2C.h>");
        const big = p.type === "lcd2004-i2c";
        globals.push(`LiquidCrystal_I2C lcd(0x${Number(p.props.addr ?? 0x27).toString(16).toUpperCase()}, ${big ? 20 : 16}, ${big ? 4 : 2});`);
        setup.push(`lcd.init();`, `lcd.backlight();`, `lcd.print("Hello, world!");`);
        always.push(`__LCD__`);
        break;
      }
      case "oled-ssd1306": {
        if (g("SDA") === null || g("SCL") === null) break;
        needWire = true;
        includes.add("#include <Adafruit_GFX.h>");
        includes.add("#include <Adafruit_SSD1306.h>");
        globals.push(`Adafruit_SSD1306 display(128, 64, &Wire, -1);`);
        setup.push(`if (!display.begin(SSD1306_SWITCHCAPVCC, 0x${Number(p.props.addr ?? 0x3c).toString(16).toUpperCase()})) Serial.println("SSD1306 allocation failed");`, `display.clearDisplay();`);
        always.push(`__OLED__`);
        break;
      }
      case "tm1637": {
        const ck = g("CLK");
        const dio = g("DIO");
        if (ck === null || dio === null) break;
        includes.add("#include <TM1637Display.h>");
        globals.push(`TM1637Display segDisplay(${pinExpr(c, ck)}, ${pinExpr(c, dio)});   // CLK, DIO`);
        setup.push(`segDisplay.setBrightness(5);`);
        always.push(`__TM__`);
        break;
      }
    }
  }
  sim.stop();

  if (needWire) {
    includes.add("#include <Wire.h>");
    setup.unshift(info.family === "avr" ? "Wire.begin();" : `Wire.begin();   // SDA ${info.i2c.sda}, SCL ${info.i2c.scl}`);
  }
  const firstValue = prints.find((p) => /dist|temp|moisture|knob|light|gas/.test(p));
  const numExpr = firstValue ? firstValue.split(",").slice(1).join(",").trim() : "millis() / 1000";

  const lines: string[] = [];
  lines.push(`// Auto-generated for the ${bdef.name} from your wiring.`, `// Edit anything — then press ▶ Run.`, "");
  if (includes.size) lines.push(...[...includes].sort(), "");
  if (globals.length) lines.push(...globals, "");
  if (notes.length) lines.push(...notes.map((n) => `// NOTE: ${n}`), "");
  lines.push("void setup() {", `  Serial.begin(${baud});`, ...setup.map((s) => "  " + s), `  Serial.println("${bdef.name} ready!");`, "}", "");
  lines.push("void loop() {");
  for (const r of read) lines.push("  " + r);
  if (triggers.length && (onAlert.length || onIdle.length)) {
    lines.push("", `  bool alert = ${triggers.join(" || ")};`, "  if (alert) {", ...onAlert.filter(Boolean).map((s) => "    " + s), "  } else {", ...onIdle.filter(Boolean).map((s) => "    " + s), "  }");
  } else if (onAlert.length) {
    lines.push("", "  // nothing to react to yet — blink/cycle the outputs every second", "  bool alert = (millis() / 1000) % 2;", "  if (alert) {", ...onAlert.filter(Boolean).map((s) => "    " + s), "  } else {", ...onIdle.filter(Boolean).map((s) => "    " + s), "  }");
  }
  const hasAlert = lines.some((l) => l.includes("bool alert"));
  for (const a of always) {
    if (a === "__LCD__") {
      const l1 = lcdLines[0] ?? `"Uptime: " + String(millis() / 1000) + "s"`;
      const l2 = hasAlert ? `alert ? "** ALERT **       " : "All good          "` : lcdLines[1] ?? `""`;
      lines.push("", "  static unsigned long lastLcd = 0;", "  if (millis() - lastLcd > 500) {", "    lastLcd = millis();", "    lcd.setCursor(0, 0);", `    lcd.print(String(${l1}) + "        ");`, "    lcd.setCursor(0, 1);", `    lcd.print(${l2});`, "  }");
    } else if (a === "__OLED__") {
      const rows = lcdLines.length ? lcdLines : [`"Uptime: " + String(millis() / 1000) + " s"`];
      lines.push("", "  display.clearDisplay();", "  display.setTextColor(SSD1306_WHITE);", "  display.setTextSize(1);", "  display.setCursor(0, 0);", `  display.println("${bdef.name.split(" ")[0]} monitor");`, "  display.drawLine(0, 10, 127, 10, SSD1306_WHITE);", "  display.setCursor(0, 16);");
      rows.slice(0, 4).forEach((r) => lines.push(`  display.println(${r});`));
      if (hasAlert) lines.push("  if (alert) { display.setTextSize(2); display.setCursor(16, 46); display.print(\"ALERT!\"); }");
      lines.push("  display.display();");
    } else if (a === "__TM__") {
      lines.push("", `  segDisplay.showNumberDec((int)(${numExpr}));`);
    } else lines.push("  " + a);
  }
  if (prints.length) {
    lines.push("", "  // print readings in a Serial-Plotter friendly format", "  static unsigned long lastPrint = 0;", "  if (millis() - lastPrint >= 500) {", "    lastPrint = millis();");
    prints.forEach((p, i) => {
      const [label, ...rest] = p.split(",");
      lines.push(`    Serial.print(${i > 0 && !label.startsWith('" ') ? label.replace(/^"/, '" ') : label});`, `    Serial.print(${rest.join(",").trim()});`);
    });
    lines.push(`    Serial.println();`, "  }");
  }
  if (!read.length && !onAlert.length && !always.length) {
    lines.push("  // Nothing is wired to this board yet — wire some parts and press Generate again.", "  digitalWrite(LED_BUILTIN, HIGH);", "  delay(500);", "  digitalWrite(LED_BUILTIN, LOW);", "  delay(500);");
    lines.splice(lines.indexOf(`  Serial.println("${bdef.name} ready!");`), 0, "  pinMode(LED_BUILTIN, OUTPUT);");
  } else lines.push("", `  delay(${loopDelay});`);
  lines.push("}", "");
  return lines.join("\n");
}
