import { getDef } from "@/parts/registry";
import type { PartInstance, Project, Rot, WireInst } from "./types";
import { generateSketch } from "./codegen";

type Props = PartInstance["props"];

function builder(name: string) {
  const parts: PartInstance[] = [];
  const wires: WireInst[] = [];
  let wn = 0;
  const P = (id: string, type: string, x: number, y: number, props: Props = {}, rot: Rot = 0) => {
    const def = getDef(type);
    const base: Props = {};
    for (const p of def?.props ?? []) base[p.key] = p.default;
    parts.push({ id, type, x, y, rot, props: { ...base, ...props } });
  };
  const W = (a: string, b: string, color = "#fbc02d", pts: [number, number][] = []) => {
    const [ap, ...apin] = a.split(".");
    const [bp, ...bpin] = b.split(".");
    wires.push({ id: `w${++wn}`, a: { part: ap, pin: apin.join(".") }, b: { part: bp, pin: bpin.join(".") }, color, pts: pts.map(([x, y]) => ({ x, y })) });
  };
  const done = (code: Record<string, string>): Project => ({ version: 1, name, parts, wires, code });
  return { P, W, done };
}

const RED = "#e53935";
const BLK = "#212121";
const YEL = "#fbc02d";
const GRN = "#43a047";
const BLU = "#1e88e5";
const ORG = "#fb8c00";
const PUR = "#8e24aa";
const WHT = "#ffffff";

// ------------------------------------------------------------------ 1
function motionAlarm(): Project {
  const { P, W, done } = builder("Motion alarm (ESP32)");
  P("esp", "esp32-devkit-v1", 300, 100);
  P("pir", "pir-hcsr501", 70, 70);
  P("led", "led", 560, 120, { color: "red" });
  P("r1", "resistor", 570, 160, { ohms: 220 }, 90);
  P("buz", "buzzer-active", 520, 300);
  W("pir.VCC", "esp.VIN", RED, [[120, 330], [290, 330]]);
  W("pir.OUT", "esp.D13", YEL, [[130, 280]]);
  W("pir.GND", "esp.GND1", BLK, [[140, 290]]);
  W("esp.D2", "r1.2", ORG, [[470, 270], [470, 200]]);
  W("led.C", "esp.GND2", BLK, [[560, 290]]);
  W("esp.D4", "buz.+", GRN, [[450, 260], [450, 380], [520, 380]]);
  W("buz.-", "esp.GND2", BLK, [[540, 390], [430, 390], [430, 290]]);
  return done({
    esp: `// Motion alarm — ESP32 + HC-SR501 PIR + LED + active buzzer
// While running: select the PIR sensor and hold "Wave hand"
// (or click its white dome). Note the PIR's warm-up period!

const int PIR_PIN = 13;     // PIR OUT (the module outputs 3.3 V)
const int LED_PIN = 2;      // red LED through a 220 Ω resistor
const int BUZZER_PIN = 4;   // active buzzer +

bool alarmOn = false;
unsigned long motionCount = 0;

void setup() {
  Serial.begin(115200);
  pinMode(PIR_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  Serial.println("Motion alarm armed. PIR warming up...");
}

void loop() {
  int motion = digitalRead(PIR_PIN);

  if (motion == HIGH && !alarmOn) {
    alarmOn = true;
    motionCount++;
    Serial.printf("[%lu ms] Motion detected! (event #%lu)\\n", millis(), motionCount);
  } else if (motion == LOW && alarmOn) {
    alarmOn = false;
    Serial.println("Area clear.");
  }

  if (alarmOn) {
    // blink + beep while motion is present
    bool phase = (millis() / 150) % 2;
    digitalWrite(LED_PIN, phase);
    digitalWrite(BUZZER_PIN, phase);
  } else {
    digitalWrite(LED_PIN, LOW);
    digitalWrite(BUZZER_PIN, LOW);
  }
  delay(10);
}
`,
  });
}

// ------------------------------------------------------------------ 2
function weatherStation(): Project {
  const { P, W, done } = builder("IoT weather station (ESP32 + DHT22 + OLED + MQTT)");
  P("esp", "esp32-devkit-v1", 300, 100);
  P("dht", "dht22", 140, 120, { temp: 23.4, humidity: 48 });
  P("oled", "oled-ssd1306", 500, 140);
  W("dht.VCC", "esp.3V3", RED, [[150, 350], [430, 350], [430, 300]]);
  W("dht.DATA", "esp.D27", YEL, [[160, 250]]);
  W("dht.GND", "esp.GND1", BLK, [[180, 290]]);
  W("oled.GND", "esp.GND2", BLK, [[540, 110], [470, 110], [470, 290]]);
  W("oled.VCC", "esp.3V3", RED, [[550, 100], [480, 100], [480, 300]]);
  W("oled.SCL", "esp.D22", BLU, [[560, 90], [440, 90], [440, 170]]);
  W("oled.SDA", "esp.D21", GRN, [[570, 80], [450, 80], [450, 200]]);
  return done({
    esp: `// IoT weather station — ESP32 + DHT22 + SSD1306 OLED, publishing over MQTT.
// Change the DHT22's temperature/humidity in the right panel while it runs.
// Device Logs show the DHT's 40-bit frames, the OLED's I2C traffic and MQTT packets.

#include <WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#define DHTPIN 27
#define DHTTYPE DHT22

const char* ssid = "HomeWiFi";
const char* password = "supersecret";
const char* mqttServer = "broker.hivemq.com";

DHT dht(DHTPIN, DHTTYPE);
Adafruit_SSD1306 display(128, 64, &Wire, -1);
WiFiClient espClient;
PubSubClient mqtt(espClient);
unsigned long lastSend = 0;

void connectWiFi() {
  Serial.print("Connecting to WiFi");
  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  Serial.print("Connected! IP address: ");
  Serial.println(WiFi.localIP());
}

void setup() {
  Serial.begin(115200);
  dht.begin();
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("SSD1306 allocation failed");
  }
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println("Weather station");
  display.println("connecting WiFi...");
  display.display();

  connectWiFi();
  mqtt.setServer(mqttServer, 1883);
}

void loop() {
  if (!mqtt.connected()) mqtt.connect("esp32-weather-01");
  mqtt.loop();

  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (isnan(t) || isnan(h)) {
    Serial.println("Failed to read from DHT sensor!");
    delay(2000);
    return;
  }

  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("Weather  ");
  display.print(WiFi.RSSI());
  display.println(" dBm");
  display.drawLine(0, 10, 127, 10, SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 18);
  display.print(t, 1);
  display.print((char)247);
  display.println("C");
  display.setCursor(0, 42);
  display.print(h, 0);
  display.println(" %RH");
  display.display();

  Serial.print("temp:");
  Serial.print(t);
  Serial.print(" hum:");
  Serial.println(h);

  if (millis() - lastSend > 6000) {
    lastSend = millis();
    String payload = "{\\"temp\\":" + String(t, 1) + ",\\"hum\\":" + String(h, 1) + "}";
    mqtt.publish("learniot/weather", payload.c_str());
  }
  delay(2000);
}
`,
  });
}

// ------------------------------------------------------------------ 3
function parkingSensor(): Project {
  const { P, W, done } = builder("Parking sensor (Arduino Uno + HC-SR04)");
  P("uno", "arduino-uno", 300, 300);
  P("sr", "hcsr04", 330, 110, { distance: 80 });
  P("lg", "led", 620, 190, { color: "green" });
  P("ly", "led", 660, 190, { color: "yellow" });
  P("lr", "led", 700, 190, { color: "red" });
  P("rg", "resistor", 630, 230, { ohms: 220 }, 90);
  P("ry", "resistor", 670, 230, { ohms: 220 }, 90);
  P("rr", "resistor", 710, 230, { ohms: 220 }, 90);
  P("buz", "buzzer-passive", 770, 210);
  P("seg", "tm1637", 610, 380);
  W("sr.VCC", "uno.5V", RED, [[390, 230], [280, 230], [280, 530], [460, 530]]);
  W("sr.GND", "uno.GND1", BLK, [[420, 250], [410, 250]]);
  W("sr.TRIG", "uno.D9", YEL, [[400, 240], [460, 240]]);
  W("sr.ECHO", "uno.D10", GRN, [[410, 235], [450, 235]]);
  W("uno.D7", "rg.2", GRN, [[490, 280], [630, 280]]);
  W("uno.D6", "ry.2", YEL, [[500, 290], [670, 290]]);
  W("uno.D5", "rr.2", RED, [[510, 296], [710, 296]]);
  W("lg.C", "ly.C", BLK, [[620, 175], [660, 175]]);
  W("ly.C", "lr.C", BLK, [[660, 175], [700, 175]]);
  W("lr.C", "buz.-", BLK, [[700, 175], [790, 175]]);
  W("buz.-", "uno.GND1", BLK, [[800, 270], [600, 270], [600, 260], [410, 260]]);
  W("uno.D3", "buz.+", ORG, [[530, 270], [770, 270]]);
  W("seg.CLK", "uno.D4", BLU, [[820, 400], [820, 340], [520, 340]]);
  W("seg.DIO", "uno.D2", PUR, [[830, 410], [830, 350], [540, 350]]);
  W("seg.VCC", "uno.5V", RED, [[840, 420], [840, 540], [460, 540]]);
  W("seg.GND", "uno.GND3", BLK, [[850, 430], [850, 550], [480, 550]]);
  return done({
    uno: `// Parking sensor — Arduino Uno + HC-SR04 + 3 LEDs + passive buzzer + TM1637
// Select the ultrasonic sensor and drag "Obstacle distance" while it runs:
// the LEDs change, the beeping speeds up, and the display shows centimetres.

#include <TM1637Display.h>

const int TRIG_PIN = 9;
const int ECHO_PIN = 10;
const int GREEN_LED = 7;
const int YELLOW_LED = 6;
const int RED_LED = 5;
const int BUZZER_PIN = 3;

TM1637Display display(4, 2);   // CLK, DIO

long readDistanceCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);        // 10 µs trigger pulse
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  long duration = pulseIn(ECHO_PIN, HIGH, 30000);   // echo time in µs
  return duration / 58;                              // → centimetres
}

void setup() {
  Serial.begin(9600);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(GREEN_LED, OUTPUT);
  pinMode(YELLOW_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);
  display.setBrightness(5);
  Serial.println("Parking sensor ready");
}

void loop() {
  long cm = readDistanceCm();
  Serial.print("Distance: ");
  Serial.print(cm);
  Serial.println(" cm");
  display.showNumberDec(cm);

  digitalWrite(GREEN_LED, cm > 50);
  digitalWrite(YELLOW_LED, cm > 20 && cm <= 50);
  digitalWrite(RED_LED, cm <= 20);

  if (cm > 0 && cm < 100) {
    tone(BUZZER_PIN, 2000, 60);          // beep…
    delay(map(cm, 0, 100, 70, 600));     // …faster when closer
  } else {
    noTone(BUZZER_PIN);
    delay(200);
  }
}
`,
  });
}

// ------------------------------------------------------------------ 4
function servoKnob(): Project {
  const { P, W, done } = builder("Servo knob (Arduino Uno)");
  P("uno", "arduino-uno", 300, 300);
  P("pot", "potentiometer", 500, 580, { pos: 30 });
  P("servo", "servo-sg90", 640, 170);
  W("pot.1", "uno.GND2", BLK, [[510, 650], [470, 650]]);
  W("pot.W", "uno.A0", YEL, [[530, 660], [510, 660]]);
  W("pot.2", "uno.5V", RED, [[550, 670], [460, 670]]);
  W("servo.SIG", "uno.D9", ORG, [[600, 210], [600, 280], [460, 280]]);
  W("servo.VCC", "uno.5V", RED, [[590, 200], [590, 560], [460, 560]]);
  W("servo.GND", "uno.GND1", BLK, [[580, 190], [580, 270], [410, 270]]);
  return done({
    uno: `// Servo knob — turn the potentiometer (drag its knob up/down) and the servo follows.
// Classic Arduino "Knob" example. Listen for the servo whine while it moves!

#include <Servo.h>

Servo myservo;
const int POT_PIN = A0;

void setup() {
  Serial.begin(9600);
  myservo.attach(9);
}

void loop() {
  int val = analogRead(POT_PIN);        // 0 … 1023
  int angle = map(val, 0, 1023, 0, 180);
  myservo.write(angle);
  Serial.print("pot:");
  Serial.print(val);
  Serial.print(" angle:");
  Serial.println(angle);
  delay(20);
}
`,
  });
}

// ------------------------------------------------------------------ 5
function neoPixel(): Project {
  const { P, W, done } = builder("NeoPixel light show (ESP32)");
  P("esp", "esp32-devkit-v1", 300, 100);
  P("ring", "neopixel-ring-16", 500, 60);
  P("btn", "pushbutton", 180, 200, { color: "blue" });
  W("ring.DIN", "esp.D5", GRN, [[550, 260], [460, 260], [460, 230]]);
  W("ring.VCC", "esp.VIN", RED, [[570, 280], [570, 360], [290, 360], [290, 300]]);
  W("ring.GND", "esp.GND2", BLK, [[590, 270], [440, 270], [440, 290]]);
  W("btn.2a", "esp.D33", BLU, [[240, 200], [240, 220]]);
  W("btn.1b", "esp.GND1", BLK, [[180, 290]]);
  return done({
    esp: `// NeoPixel light show — press the blue button to change the animation.
// The button connects GPIO33 to GND, so we use the internal pull-up.

#include <Adafruit_NeoPixel.h>

#define PIXEL_PIN 5
#define NUM_PIXELS 16
#define BUTTON_PIN 33

Adafruit_NeoPixel strip(NUM_PIXELS, PIXEL_PIN, NEO_GRB + NEO_KHZ800);
int mode = 0;
int lastButton = HIGH;
unsigned long frame = 0;

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  strip.begin();
  strip.setBrightness(80);
  strip.show();
  Serial.println("Press the button to switch modes");
}

void loop() {
  int b = digitalRead(BUTTON_PIN);
  if (b == LOW && lastButton == HIGH) {       // falling edge = new press
    mode = (mode + 1) % 4;
    Serial.print("Mode: ");
    Serial.println(mode);
  }
  lastButton = b;
  frame++;

  if (mode == 0) {
    strip.rainbow(frame * 256);
  } else if (mode == 1) {
    strip.clear();
    for (int i = 0; i < 3; i++) {
      strip.setPixelColor((frame + i) % NUM_PIXELS, strip.Color(0, 120, 255));
    }
  } else if (mode == 2) {
    int level = (frame * 6) % 510;
    if (level > 255) level = 510 - level;
    strip.fill(strip.Color(level, 0, level / 3));
  } else {
    strip.clear();
  }
  strip.show();
  delay(30);
}
`,
  });
}

// ------------------------------------------------------------------ 6
function smartPlant(): Project {
  const { P, W, done } = builder("Smart plant waterer (NodeMCU + relay pump)");
  P("mcu", "nodemcu-esp8266", 300, 100);
  P("soil", "soil-moisture", 110, 70, { moisture: 25 });
  P("relay", "relay-module", 520, 300);
  P("pump", "dc-motor", 760, 160);
  P("bat", "battery", 760, 400, { kind: "4xAA" });
  P("lcd", "lcd1602-i2c", 500, 470);
  W("soil.AOUT", "mcu.A0", YEL, [[130, 280], [280, 280], [280, 160]]);
  W("soil.VCC", "mcu.3V3a", RED, [[140, 270], [290, 270], [290, 260]]);
  W("soil.GND", "mcu.GND1", BLK, [[150, 250]]);
  W("relay.VCC", "mcu.VIN", RED, [[470, 330], [470, 430], [295, 430], [295, 300]]);
  W("relay.GND", "mcu.GND4", BLK, [[460, 340], [460, 290]]);
  W("relay.IN", "mcu.D5", GRN, [[450, 350], [450, 230]]);
  W("bat.+", "relay.COM", RED, [[810, 520], [740, 520], [740, 340]]);
  W("relay.NO", "pump.+", ORG, [[730, 320], [730, 260], [780, 260]]);
  W("pump.-", "bat.-", BLK, [[800, 270], [860, 270], [860, 520], [830, 520]]);
  W("lcd.GND", "mcu.GND3", BLK, [[440, 520], [440, 220]]);
  W("lcd.VCC", "mcu.VIN", RED, [[430, 530], [430, 440], [300, 440], [300, 300]]);
  W("lcd.SDA", "mcu.D2", BLU, [[425, 540], [425, 180]]);
  W("lcd.SCL", "mcu.D1", PUR, [[420, 550], [420, 170]]);
  return done({
    mcu: `// Smart plant waterer — NodeMCU (ESP8266) + capacitive soil sensor + relay-driven pump.
// Select the soil sensor and change "Soil moisture". Below 30 % the relay clicks on
// and the pump (DC motor on a 4×AA pack) runs until the soil reaches 60 %.

#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

const int SOIL_PIN = A0;
const int RELAY_PIN = D5;        // relay module is LOW-level triggered
const int DRY_RAW = 853;          // reading in dry air   (≈2.75 V)
const int WET_RAW = 388;          // reading in water     (≈1.25 V)

LiquidCrystal_I2C lcd(0x27, 16, 2);
WiFiClient client;
bool pumping = false;
unsigned long lastReport = 0;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, HIGH);  // pump off
  lcd.init();
  lcd.backlight();
  lcd.print("Plant monitor");
  WiFi.begin("HomeWiFi", "supersecret");
}

void loop() {
  int raw = analogRead(SOIL_PIN);
  int moisture = constrain(map(raw, DRY_RAW, WET_RAW, 0, 100), 0, 100);

  if (!pumping && moisture < 30) {
    pumping = true;
    Serial.println("Soil dry -> pump ON");
  } else if (pumping && moisture >= 60) {
    pumping = false;
    Serial.println("Soil wet enough -> pump OFF");
  }
  digitalWrite(RELAY_PIN, pumping ? LOW : HIGH);

  lcd.setCursor(0, 0);
  lcd.print("Moisture: ");
  lcd.print(moisture);
  lcd.print("%   ");
  lcd.setCursor(0, 1);
  lcd.print(pumping ? "Pump: ON        " : "Pump: off       ");

  if (millis() - lastReport > 5000 && WiFi.status() == WL_CONNECTED) {
    lastReport = millis();
    HTTPClient http;
    http.begin(client, "http://api.example.com/plant");
    http.addHeader("Content-Type", "application/json");
    int code = http.POST("{\\"moisture\\":" + String(moisture) + "}");
    Serial.printf("Reported moisture %d%% -> HTTP %d\\n", moisture, code);
    http.end();
  }
  delay(250);
}
`,
  });
}

// ------------------------------------------------------------------ 7
function picoTraffic(): Project {
  const { P, W, done } = builder("Traffic light with crossing button (Raspberry Pi Pico)");
  P("pico", "rpi-pico", 300, 100);
  P("lr", "led", 480, 100, { color: "red" });
  P("ly", "led", 520, 100, { color: "yellow" });
  P("lg", "led", 560, 100, { color: "green" });
  P("rr", "resistor", 490, 140, { ohms: 330 }, 90);
  P("ry", "resistor", 530, 140, { ohms: 330 }, 90);
  P("rg", "resistor", 570, 140, { ohms: 330 }, 90);
  P("btn", "pushbutton", 160, 200, { color: "yellow" });
  P("buz", "buzzer-passive", 170, 320);
  W("pico.GP18", "rr.2", RED, [[430, 280], [430, 190], [490, 190]]);
  W("pico.GP19", "ry.2", YEL, [[440, 270], [440, 200], [530, 200]]);
  W("pico.GP20", "rg.2", GRN, [[450, 260], [450, 210], [570, 210]]);
  W("lr.C", "ly.C", BLK, [[480, 160], [520, 160]]);
  W("ly.C", "lg.C", BLK, [[520, 160], [560, 160]]);
  W("lg.C", "pico.GND6", BLK, [[600, 140], [600, 240]]);
  W("btn.2a", "pico.GP14", BLU, [[250, 200], [250, 300]]);
  W("btn.1b", "pico.GND3", BLK, [[160, 240]]);
  W("buz.+", "pico.GP15", ORG, [[170, 390], [270, 390], [270, 310]]);
  W("buz.-", "pico.GND4", BLK, [[190, 380], [260, 380], [260, 290]]);
  return done({
    pico: `// Traffic light with a pedestrian button — Raspberry Pi Pico (Arduino-Pico core).
// Press the yellow button: the light finishes its cycle, turns red, and the
// crossing beeper ticks for the pedestrians.

const int RED = 18, YELLOW = 19, GREEN = 20;
const int BUTTON = 14;   // to GND, uses the internal pull-up
const int BEEPER = 15;

volatile bool requested = false;

void onPress() {
  requested = true;
}

void setLights(int r, int y, int g) {
  digitalWrite(RED, r);
  digitalWrite(YELLOW, y);
  digitalWrite(GREEN, g);
}

void setup() {
  Serial.begin(115200);
  pinMode(RED, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(GREEN, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(BUTTON), onPress, FALLING);
  setLights(LOW, LOW, HIGH);
  Serial.println("Cars: GREEN");
}

void loop() {
  if (!requested) {
    delay(20);
    return;
  }
  Serial.println("Crossing requested");
  delay(1000);
  setLights(LOW, HIGH, LOW);
  Serial.println("Cars: YELLOW");
  delay(1500);
  setLights(HIGH, LOW, LOW);
  Serial.println("Cars: RED — walk!");
  for (int i = 0; i < 12; i++) {
    tone(BEEPER, 1800, 40);
    delay(400);
  }
  setLights(HIGH, HIGH, LOW);
  delay(1000);
  setLights(LOW, LOW, HIGH);
  Serial.println("Cars: GREEN");
  requested = false;
}
`,
  });
}

// ------------------------------------------------------------------ 8
function gpsTracker(): Project {
  const { P, W, done } = builder("GPS tracker (ESP32 + NEO-6M + OLED)");
  P("esp", "esp32-devkit-v1", 300, 100);
  P("gps", "gps-neo6m", 520, 60);
  P("oled", "oled-ssd1306", 520, 260);
  W("gps.TX", "esp.RX2", YEL, [[570, 220], [470, 220], [470, 250]]);
  W("gps.RX", "esp.TX2", GRN, [[560, 210], [460, 210], [460, 240]]);
  W("gps.VCC", "esp.3V3", RED, [[550, 200], [490, 200], [490, 300]]);
  W("gps.GND", "esp.GND2", BLK, [[580, 230], [480, 230], [480, 290]]);
  W("oled.GND", "esp.GND2", BLK, [[560, 245], [500, 245], [500, 290]]);
  W("oled.VCC", "esp.3V3", RED, [[570, 240], [510, 240], [510, 300]]);
  W("oled.SCL", "esp.D22", BLU, [[580, 235], [440, 235], [440, 170]]);
  W("oled.SDA", "esp.D21", PUR, [[590, 250], [450, 250], [450, 200]]);
  return done({
    esp: `// GPS tracker — ESP32 + u-blox NEO-6M (UART, 9600 baud) + OLED.
// The GPS needs a few seconds for a cold-start fix (the PPS LED starts blinking).
// Watch the raw NMEA sentences stream in the Device Logs tab.

#include <TinyGPSPlus.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

TinyGPSPlus gps;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
unsigned long lastDraw = 0;

void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);   // RX2, TX2
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
  Serial.println("Waiting for GPS...");
}

void loop() {
  while (Serial2.available() > 0) {
    gps.encode(Serial2.read());
  }

  if (millis() - lastDraw > 1000) {
    lastDraw = millis();
    display.clearDisplay();
    display.setCursor(0, 0);
    display.setTextSize(1);
    if (gps.location.isValid()) {
      display.println("GPS FIX");
      display.print("Lat ");
      display.println(gps.location.lat(), 5);
      display.print("Lng ");
      display.println(gps.location.lng(), 5);
      display.print("Sats ");
      display.print(gps.satellites.value());
      display.print("  ");
      display.print(gps.speed.kmph(), 1);
      display.println(" km/h");
      Serial.printf("lat=%.6f lng=%.6f sats=%d\\n", gps.location.lat(), gps.location.lng(), gps.satellites.value());
    } else {
      display.println("Searching sats...");
      display.print("chars: ");
      display.println(gps.charsProcessed());
      Serial.println("no fix yet");
    }
    display.display();
  }
}
`,
  });
}

// ------------------------------------------------------------------ 9
function tiltAlarm(): Project {
  const { P, W, done } = builder("Tilt alarm (Arduino Nano + MPU6050)");
  P("nano", "arduino-nano", 300, 100);
  P("mpu", "mpu6050", 470, 90);
  P("buz", "buzzer-active", 120, 160);
  P("rgb", "rgb-led", 500, 260);
  W("mpu.VCC", "nano.5V", RED, [[480, 300], [450, 300], [450, 330], [290, 330], [290, 240]]);
  W("mpu.GND", "nano.GND2", BLK, [[490, 250], [370, 250]]);
  W("mpu.SCL", "nano.A5", BLU, [[500, 190], [290, 190], [290, 210], [310, 210]]);
  W("mpu.SDA", "nano.A4", GRN, [[510, 185], [285, 185], [285, 200], [310, 200]]);
  W("buz.+", "nano.D8", ORG, [[120, 380], [400, 380], [400, 170], [370, 170]]);
  W("buz.-", "nano.GND1", BLK, [[140, 260], [310, 260]]);
  W("rgb.R", "nano.D9", RED, [[500, 360], [390, 360], [390, 160], [370, 160]]);
  W("rgb.G", "nano.D10", GRN, [[520, 350], [385, 350], [385, 150], [370, 150]]);
  W("rgb.B", "nano.D11", BLU, [[530, 340], [380, 340], [380, 140], [370, 140]]);
  W("rgb.COM", "nano.GND2", BLK, [[510, 330], [420, 330], [420, 250], [370, 250]]);
  return done({ nano: "" });
}

// ------------------------------------------------------------------ 10
const TRACKER_FIRMWARE_DIR = "/Users/shehzad/Documents/GitHub/TackerPro/firmware";

function vehicleTracker(): Project {
  const { P, W, done } = builder("Vehicle tracker (TrackerPro)");
  // core: LilyGO T-A7670E (ESP32-WROVER-E + A7670E 4G) — top header y=330, bottom header y=490
  P("trk", "lilygo-t-a7670e", 420, 320, { sim: true, battery: true, operator: "Jazz" });
  // the car under test (OBD-II on CAN, 12 V, ignition fuse tap) — pins along y=750
  P("car", "vehicle-obd2", 60, 580, { kind: "car", protocol: "obd11_500", ignition: true, engine: true, speed: 0 });
  // power stage: vehicle 12 V → automotive buck → LilyGO 5V; 100k/6.8k divider → GPIO34
  P("buck", "buck-converter", 140, 380);
  P("rTop", "resistor", 300, 380, { ohms: 100000 }, 90);
  P("rBot", "resistor", 300, 420, { ohms: 6800 }, 90);
  // switched peripheral rail: AO3401A P-MOSFET from 3V3, gate on GPIO14 with 100k pull-up
  P("fet", "ao3401", 600, 230);
  P("rGate", "resistor", 590, 190, { ohms: 100000 });
  // GNSS on UART2 (GPIO18 RX / GPIO13 TX), powered from PERIPH_3V3
  P("gnss", "gps-neo6m", 700, 110, { lat: 31.5204, lon: 74.3587, fixTime: 8 });
  // CAN transceiver (TWAI on GPIO23/19), powered from PERIPH_3V3
  P("can", "sn65hvd230", 220, 560, { termination: false });
  // IMU on I2C (GPIO21/22), INT → GPIO32 for wake-on-motion
  P("imu", "mpu6050", 600, 560);
  // ignition sense: IGN fuse tap → 4.7k → PC817 LED; emitter → GPIO39 with 10k pull-down
  P("ign", "resistor", 640, 400, { ohms: 4700 });
  P("opto", "pc817", 700, 400);
  P("rIgn", "resistor", 760, 410, { ohms: 10000 }, 90);

  // power
  W("car.+12V", "buck.VIN+", RED, [[100, 790], [20, 790], [20, 400]]);
  W("car.GND", "buck.VIN-", BLK, [[130, 800], [30, 800], [30, 420]]);
  W("buck.OUT+", "trk.5V", RED, [[260, 400], [260, 300], [460, 300]]);
  W("buck.OUT-", "trk.GND1", BLK, [[270, 420], [270, 290], [470, 290]]);
  W("buck.VIN+", "rTop.1", RED, [[120, 400], [120, 370], [300, 370]]);
  W("rBot.2", "buck.VIN-", BLK, [[300, 470], [130, 470], [130, 420]]);
  W("rTop.2", "trk.IO34", YEL, [[320, 420], [320, 280], [560, 280]]);
  // switched rail
  W("trk.3V3", "fet.S", RED, [[480, 270], [610, 270]]);
  W("rGate.2", "fet.S", RED, [[630, 280], [610, 280]]);
  W("rGate.1", "fet.G", ORG, [[580, 190], [580, 260], [600, 260]]);
  W("trk.IO14", "fet.G", ORG, [[520, 300], [600, 300]]);
  // GNSS
  W("fet.D", "gnss.VCC", RED, [[620, 270], [730, 270]]);
  W("gnss.GND", "trk.GND1", BLK, [[760, 290], [470, 290]]);
  W("gnss.TX", "trk.IO18", GRN, [[750, 280], [880, 280], [880, 520], [480, 520]]);
  W("gnss.RX", "trk.IO13", BLU, [[740, 310], [510, 310]]);
  // CAN transceiver
  W("can.3V3", "fet.D", RED, [[200, 570], [200, 540], [650, 540], [650, 270], [620, 270]]);
  W("can.GND", "trk.GND2", BLK, [[190, 580], [190, 530], [520, 530]]);
  W("can.CTX", "trk.IO23", YEL, [[340, 590], [340, 510], [460, 510]]);
  W("can.CRX", "trk.IO19", GRN, [[350, 600], [350, 505], [470, 505]]);
  W("can.CANH", "car.CANH", YEL, [[300, 580], [300, 720], [170, 720]]);
  W("can.CANL", "car.CANL", GRN, [[310, 590], [310, 730], [190, 730]]);
  // IMU
  W("imu.VCC", "trk.3V3", RED, [[610, 660], [900, 660], [900, 260], [480, 260]]);
  W("imu.GND", "trk.GND2", BLK, [[620, 670], [560, 670], [560, 530], [520, 530]]);
  W("imu.SCL", "trk.IO22", BLU, [[630, 680], [550, 680], [550, 515], [500, 515]]);
  W("imu.SDA", "trk.IO21", GRN, [[640, 690], [545, 690], [545, 512], [490, 512]]);
  W("imu.AD0", "trk.GND2", BLK, [[670, 700], [565, 700], [565, 530], [520, 530]]);
  W("imu.INT", "trk.IO32", PUR, [[680, 710], [910, 710], [910, 300], [530, 300]]);
  // ignition sense
  W("car.IGN", "ign.1", BLU, [[260, 810], [920, 810], [920, 380], [640, 380]]);
  W("ign.2", "opto.A", BLU);
  W("opto.K", "trk.GND2", BLK, [[690, 430], [690, 530], [520, 530]]);
  W("opto.C", "trk.3V3", RED, [[750, 390], [750, 265], [480, 265]]);
  W("opto.E", "trk.IO39", ORG, [[740, 440], [550, 440], [550, 315]]);
  W("rIgn.1", "opto.E", ORG);
  W("rIgn.2", "trk.GND2", BLK, [[760, 530], [520, 530]]);
  const p = done({});
  p.sources = { trk: { kind: "native", dir: TRACKER_FIRMWARE_DIR, env: "tracker" } };
  return p;
}

export interface Example {
  id: string;
  title: string;
  blurb: string;
  icon: string;
  build: () => Project;
}

function withGenerated(build: () => Project, board: string): () => Project {
  return () => {
    const p = build();
    if (!p.code[board]) p.code[board] = generateSketch(p, board);
    return p;
  };
}

export const EXAMPLES: Example[] = [
  { id: "motion", title: "Motion alarm", blurb: "ESP32 + PIR motion sensor + LED + active buzzer", icon: "🚨", build: motionAlarm },
  { id: "weather", title: "IoT weather station", blurb: "ESP32 + DHT22 + OLED, publishes over Wi-Fi/MQTT", icon: "🌦️", build: weatherStation },
  { id: "parking", title: "Parking sensor", blurb: "Uno + HC-SR04 ultrasonic + LEDs + beeper + 7-segment", icon: "🚗", build: parkingSensor },
  { id: "servo", title: "Servo knob", blurb: "Uno + potentiometer controlling an SG90 servo", icon: "🎛️", build: servoKnob },
  { id: "neopixel", title: "NeoPixel light show", blurb: "ESP32 + 16-LED ring + mode button", icon: "🌈", build: neoPixel },
  { id: "plant", title: "Smart plant waterer", blurb: "NodeMCU + soil sensor + relay + pump + LCD + HTTP", icon: "🪴", build: smartPlant },
  { id: "traffic", title: "Traffic light", blurb: "Raspberry Pi Pico + LEDs + interrupt button + beeper", icon: "🚦", build: picoTraffic },
  { id: "gps", title: "GPS tracker", blurb: "ESP32 + NEO-6M (NMEA over UART) + OLED", icon: "🛰️", build: gpsTracker },
  { id: "tracker", title: "Vehicle tracker (TrackerPro firmware)", blurb: "LilyGO T-A7670E 4G + GNSS + MPU-6050 + CAN/OBD-II car · runs your real PlatformIO firmware", icon: "🚚", build: vehicleTracker },
  { id: "tilt", title: "Tilt alarm (generated code)", blurb: "Nano + MPU6050 accelerometer + RGB LED + buzzer", icon: "📐", build: withGenerated(tiltAlarm, "nano") },
];
void WHT;
