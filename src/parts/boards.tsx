import type { BoardInfo, PartDef, PinCap, PinDef, RenderProps } from "@/lib/types";
import { Button, Chip, HeaderStrip, Hole, Pcb, PinPad, Smd, SmdLed, Txt, UsbMicro } from "./svg";

type PinSpec = [id: string, label: string, gpio: number | null, caps?: PinCap[], desc?: string];

function column(specs: (PinSpec | string)[], x: number, y0: number, step = 10): PinDef[] {
  return specs.map((s, i) => {
    const [id, label, gpio, caps, desc] = typeof s === "string" ? [s, s, null] : s;
    const L = label.toUpperCase();
    const kind = L.startsWith("GND") || L === "AGND" ? "gnd" : ["VIN", "3V3", "5V", "VBUS", "VSYS", "IOREF", "ADC_VREF", "3V3(OUT)"].includes(L) ? "power" : gpio === null ? "in" : "io";
    return { id, label, x, y: y0 + i * step, kind, gpio: gpio ?? undefined, caps, desc } as PinDef;
  });
}

function setSupply(pins: PinDef[], map: Record<string, number>) {
  for (const p of pins) if (map[p.id] !== undefined) p.supply = map[p.id];
  return pins;
}

function describe(pins: PinDef[], extra: Record<number, string> = {}, esp = false) {
  for (const p of pins) {
    if (p.desc) continue;
    if (p.kind === "gnd") p.desc = "Ground (0 V)";
    else if (p.kind === "power") p.desc = p.supply !== undefined ? `Power output ${p.supply} V` : "Power input";
    else if (p.gpio !== undefined) {
      const parts = [esp ? `GPIO${p.gpio}` : p.label];
      const c = p.caps ?? [];
      if (c.includes("adc")) parts.push("analog in");
      if (c.includes("pwm")) parts.push("PWM");
      if (c.includes("dac")) parts.push("DAC");
      if (c.includes("touch")) parts.push("touch");
      if (c.includes("sda")) parts.push("I2C SDA");
      if (c.includes("scl")) parts.push("I2C SCL");
      if (c.includes("tx")) parts.push("UART TX");
      if (c.includes("rx")) parts.push("UART RX");
      if (c.includes("mosi")) parts.push("SPI MOSI");
      if (c.includes("miso")) parts.push("SPI MISO");
      if (c.includes("sck")) parts.push("SPI SCK");
      if (c.includes("input-only")) parts.push("INPUT ONLY");
      if (c.includes("strapping")) parts.push("boot strapping pin");
      if (extra[p.gpio]) parts.push(extra[p.gpio]);
      p.desc = parts.join(" · ");
    }
  }
  return pins;
}

function BoardHeaders({ pins, labelSide, labelColor = "#fff", strip = true }: { pins: PinDef[]; labelSide: "left" | "right" | "up" | "down"; labelColor?: string; strip?: boolean }) {
  if (!pins.length) return null;
  const xs = pins.map((p) => p.x);
  const ys = pins.map((p) => p.y);
  const vertical = Math.min(...xs) === Math.max(...xs);
  return (
    <g>
      {strip &&
        (vertical ? (
          <HeaderStrip x={xs[0] - 5} y={Math.min(...ys) - 5} w={10} h={Math.max(...ys) - Math.min(...ys) + 10} />
        ) : (
          <HeaderStrip x={Math.min(...xs) - 5} y={ys[0] - 5} w={Math.max(...xs) - Math.min(...xs) + 10} h={10} />
        ))}
      {pins.map((p) => (
        <g key={p.id}>
          <PinPad x={p.x} y={p.y} />
          {labelSide === "right" && (
            <Txt x={p.x + 7} y={p.y} size={4.4} anchor="start" fill={labelColor}>
              {p.label}
            </Txt>
          )}
          {labelSide === "left" && (
            <Txt x={p.x - 7} y={p.y} size={4.4} anchor="end" fill={labelColor}>
              {p.label}
            </Txt>
          )}
          {labelSide === "down" && (
            <Txt x={p.x} y={p.y + 8} size={3.8} anchor="start" fill={labelColor} rot={90}>
              {p.label}
            </Txt>
          )}
          {labelSide === "up" && (
            <Txt x={p.x} y={p.y - 8} size={3.8} anchor="start" fill={labelColor} rot={-90}>
              {p.label}
            </Txt>
          )}
        </g>
      ))}
    </g>
  );
}

// ======================================================================= ESP32
const esp32Left = column(
  [
    ["EN", "EN", null, [], "Enable / reset (active LOW)"],
    ["VP", "VP", 36, ["adc", "input-only"], "GPIO36 · SENSOR_VP · ADC1_CH0 · INPUT ONLY"],
    ["VN", "VN", 39, ["adc", "input-only"], "GPIO39 · SENSOR_VN · ADC1_CH3 · INPUT ONLY"],
    ["D34", "D34", 34, ["adc", "input-only"], "GPIO34 · ADC1_CH6 · INPUT ONLY (no pull-ups)"],
    ["D35", "D35", 35, ["adc", "input-only"], "GPIO35 · ADC1_CH7 · INPUT ONLY (no pull-ups)"],
    ["D32", "D32", 32, ["digital", "adc", "pwm", "touch"], "GPIO32 · ADC1_CH4 · TOUCH9 · PWM"],
    ["D33", "D33", 33, ["digital", "adc", "pwm", "touch"], "GPIO33 · ADC1_CH5 · TOUCH8 · PWM"],
    ["D25", "D25", 25, ["digital", "adc", "pwm", "dac"], "GPIO25 · DAC1 · ADC2_CH8 · PWM"],
    ["D26", "D26", 26, ["digital", "adc", "pwm", "dac"], "GPIO26 · DAC2 · ADC2_CH9 · PWM"],
    ["D27", "D27", 27, ["digital", "adc", "pwm", "touch"], "GPIO27 · ADC2_CH7 · TOUCH7 · PWM"],
    ["D14", "D14", 14, ["digital", "adc", "pwm", "touch"], "GPIO14 · ADC2_CH6 · TOUCH6 · PWM (outputs PWM at boot)"],
    ["D12", "D12", 12, ["digital", "adc", "pwm", "touch", "strapping"], "GPIO12 · ADC2_CH5 · TOUCH5 · strapping: boot fails if pulled HIGH"],
    ["D13", "D13", 13, ["digital", "adc", "pwm", "touch"], "GPIO13 · ADC2_CH4 · TOUCH4 · PWM"],
    ["GND1", "GND", null],
    ["VIN", "VIN", null, [], "5 V from USB (≈4.7 V after diode) / 5–12 V input"],
  ],
  10,
  60,
);
const esp32Right = column(
  [
    ["D23", "D23", 23, ["digital", "pwm", "mosi"]],
    ["D22", "D22", 22, ["digital", "pwm", "scl"]],
    ["TX0", "TX0", 1, ["digital", "tx"], "GPIO1 · UART0 TX (USB serial) — avoid using"],
    ["RX0", "RX0", 3, ["digital", "rx"], "GPIO3 · UART0 RX (USB serial) — avoid using"],
    ["D21", "D21", 21, ["digital", "pwm", "sda"]],
    ["D19", "D19", 19, ["digital", "pwm", "miso"]],
    ["D18", "D18", 18, ["digital", "pwm", "sck"]],
    ["D5", "D5", 5, ["digital", "pwm", "ss", "strapping"]],
    ["TX2", "TX2", 17, ["digital", "pwm", "tx"], "GPIO17 · UART2 TX (Serial2)"],
    ["RX2", "RX2", 16, ["digital", "pwm", "rx"], "GPIO16 · UART2 RX (Serial2)"],
    ["D4", "D4", 4, ["digital", "adc", "pwm", "touch"], "GPIO4 · ADC2_CH0 · TOUCH0 · PWM"],
    ["D2", "D2", 2, ["digital", "adc", "pwm", "touch", "strapping", "led"], "GPIO2 · on-board blue LED · ADC2_CH2 · TOUCH2"],
    ["D15", "D15", 15, ["digital", "adc", "pwm", "touch", "strapping"], "GPIO15 · ADC2_CH3 · TOUCH3 · strapping"],
    ["GND2", "GND", null],
    ["3V3", "3V3", null, [], "3.3 V regulator output (AMS1117, max ~600 mA)"],
  ],
  110,
  60,
);
const esp32Pins = describe(setSupply([...esp32Left, ...esp32Right], { VIN: 4.75, "3V3": 3.3 }), {}, true);

const ESP32_BOOT = `ets Jun  8 2016 00:22:57\r\n\r\nrst:{RST},boot:0x13 (SPI_FAST_FLASH_BOOT)\r\nconfigsip: 0, SPIWP:0xee\r\nclk_drv:0x00,q_drv:0x00,d_drv:0x00,cs0_drv:0x00,hd_drv:0x00,wp_drv:0x00\r\nmode:DIO, clock div:1\r\nload:0x3fff0030,len:1344\r\nload:0x40078000,len:13964\r\nload:0x40080400,len:3600\r\nentry 0x400805f0\r\n`;

const ESP32_SKETCH = `// ESP32 DevKit V1 — Blink + Serial
// The blue on-board LED is wired to GPIO2 (LED_BUILTIN).
// Press ▶ Run, then open the Serial Monitor tab.

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.println("ESP32 is alive!");
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("LED on");
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("LED off");
  delay(1000);
}
`;

const esp32Info: BoardInfo = {
  family: "esp32",
  mcu: "ESP32-D0WDQ6 (Xtensa LX6, dual-core)",
  clock: "240 MHz",
  flash: "4 MB",
  ram: "520 KB SRAM",
  logicV: 3.3,
  adcBits: 12,
  adcRef: 3.3,
  adcReadBits: 12,
  pwmBits: 8,
  intBits: 32,
  ledBuiltin: 2,
  i2c: { sda: 21, scl: 22 },
  spi: { sck: 18, miso: 19, mosi: 23, ss: 5 },
  serial2: { rx: 16, tx: 17 },
  constants: {
    A0: 36, A3: 39, A4: 32, A5: 33, A6: 34, A7: 35, A10: 4, A11: 0, A12: 2, A13: 15, A14: 13, A15: 12, A16: 14, A17: 27, A18: 25, A19: 26,
    T0: 4, T1: 0, T2: 2, T3: 15, T4: 13, T5: 12, T6: 14, T7: 27, T8: 33, T9: 32, DAC1: 25, DAC2: 26,
    SDA: 21, SCL: 22, SS: 5, MOSI: 23, MISO: 19, SCK: 18, TX: 1, RX: 3, RX2: 16, TX2: 17, BUILTIN_LED: 2, KEY_BUILTIN: 0,
  },
  wifi: true,
  internalPullupOhms: 45000,
  gpioOhms: 40,
  defaultSketch: ESP32_SKETCH,
  bootLog: ESP32_BOOT,
  monitorBaud: 115200,
};

function Esp32({ vis }: RenderProps) {
  return (
    <g>
      <Pcb w={120} h={230} color="#1b1f24" r={4} />
      <Hole x={8} y={8} r={2.6} />
      <Hole x={112} y={8} r={2.6} />
      <Hole x={8} y={222} r={2.6} />
      <Hole x={112} y={222} r={2.6} />
      {/* WROOM module */}
      <rect x={28} y={6} width={64} height={104} rx={1.5} fill="#11161c" stroke="#000" strokeWidth={0.5} />
      <path d="M34 12 h8 v10 h6 v-10 h6 v10 h6 v-10 h6 v10 h6 v-10 h6" stroke="#c9a227" strokeWidth={1.4} fill="none" opacity={0.85} />
      <rect x={31} y={32} width={58} height={74} rx={1} fill="url(#steel)" stroke="#888" strokeWidth={0.4} />
      <Txt x={60} y={46} size={5.2} fill="#55595f">ESP-WROOM-32</Txt>
      <Txt x={60} y={56} size={3.4} fill="#6a6e74" weight={500}>WiFi · Bluetooth</Txt>
      <rect x={52} y={68} width={16} height={10} rx={1} fill="none" stroke="#7d8187" strokeWidth={0.5} />
      <Txt x={60} y={73} size={3.2} fill="#6a6e74">FCC</Txt>
      <Txt x={60} y={96} size={3.2} fill="#6a6e74" weight={500}>R6.0 · 4MB</Txt>
      {/* regulator, usb chip */}
      <Chip x={48} y={128} w={24} h={12} label="AMS1117" />
      <Chip x={50} y={158} w={20} h={20} label="CP2102" />
      <Smd x={40} y={150} />
      <Smd x={80} y={150} />
      <Smd x={40} y={175} />
      <Txt x={60} y={118} size={4.4} fill="#cfd3d8">ESP32 DEVKIT V1</Txt>
      <SmdLed x={38} y={196} on={vis.on ? 1 : 0} color="#ff3b30" />
      <Txt x={38} y={202} size={3} fill="#bbb">PWR</Txt>
      <SmdLed x={82} y={196} on={vis.led ?? 0} color="#2d8cff" />
      <Txt x={82} y={202} size={3} fill="#bbb">IO2</Txt>
      <Button x={24} y={214} s={10} />
      <Txt x={24} y={207} size={3} fill="#bbb">EN</Txt>
      <Button x={96} y={214} s={10} />
      <Txt x={96} y={207} size={3} fill="#bbb">BOOT</Txt>
      <UsbMicro x={49} y={216} w={22} h={18} />
      <BoardHeaders pins={esp32Left} labelSide="right" />
      <BoardHeaders pins={esp32Right} labelSide="left" />
    </g>
  );
}

// ================================================================= Arduino Uno
const unoTopA = column(
  [
    ["SCL", "SCL", null, [], "I2C SCL (same as A5)"],
    ["SDA", "SDA", null, [], "I2C SDA (same as A4)"],
    ["AREF", "AREF", null, [], "Analog reference input"],
    ["GND1", "GND", null],
    ["D13", "13", 13, ["digital", "sck", "led"], "D13 · SPI SCK · on-board LED 'L'"],
    ["D12", "12", 12, ["digital", "miso"]],
    ["D11", "~11", 11, ["digital", "pwm", "mosi"]],
    ["D10", "~10", 10, ["digital", "pwm", "ss"]],
    ["D9", "~9", 9, ["digital", "pwm"]],
    ["D8", "8", 8, ["digital"]],
  ],
  0,
  0,
).map((p, i) => ({ ...p, x: 80 + i * 10, y: 10 }));
const unoTopB = column(
  [
    ["D7", "7", 7, ["digital"]],
    ["D6", "~6", 6, ["digital", "pwm"], "D6 · PWM 980 Hz"],
    ["D5", "~5", 5, ["digital", "pwm"], "D5 · PWM 980 Hz"],
    ["D4", "4", 4, ["digital"]],
    ["D3", "~3", 3, ["digital", "pwm"], "D3 · PWM · interrupt 1"],
    ["D2", "2", 2, ["digital"], "D2 · interrupt 0"],
    ["D1", "TX→1", 1, ["digital", "tx"], "D1 · UART TX (shared with USB serial)"],
    ["D0", "RX←0", 0, ["digital", "rx"], "D0 · UART RX (shared with USB serial)"],
  ],
  0,
  0,
).map((p, i) => ({ ...p, x: 190 + i * 10, y: 10 }));
const unoBotA = column(["NC", "IOREF", "RESET", "3V3", "5V", "GND2", "GND3", "VIN"], 0, 0).map((p, i) => ({
  ...p,
  label: p.id.startsWith("GND") ? "GND" : p.id === "3V3" ? "3.3V" : p.id,
  kind: p.id.startsWith("GND") ? ("gnd" as const) : ["IOREF", "3V3", "5V"].includes(p.id) ? ("power" as const) : p.id === "VIN" ? ("power" as const) : ("nc" as const),
  x: 120 + i * 10,
  y: 200,
}));
const unoBotB = column(
  [
    ["A0", "A0", 14, ["digital", "adc"]],
    ["A1", "A1", 15, ["digital", "adc"]],
    ["A2", "A2", 16, ["digital", "adc"]],
    ["A3", "A3", 17, ["digital", "adc"]],
    ["A4", "A4", 18, ["digital", "adc", "sda"]],
    ["A5", "A5", 19, ["digital", "adc", "scl"]],
  ],
  0,
  0,
).map((p, i) => ({ ...p, x: 210 + i * 10, y: 200 }));
const unoPins = describe(setSupply([...unoTopA, ...unoTopB, ...unoBotA, ...unoBotB], { IOREF: 5, "3V3": 3.3, "5V": 5 }));
unoPins.find((p) => p.id === "VIN")!.desc = "VIN: 7–12 V input (barrel jack). Not powered when running from USB.";
unoPins.find((p) => p.id === "3V3")!.desc = "3.3 V output (max 50 mA)";
unoPins.find((p) => p.id === "5V")!.desc = "5 V output (from USB, ~500 mA)";

const AVR_SKETCH = (name: string) => `// ${name} — Blink + Serial
// The orange 'L' LED is wired to pin 13 (LED_BUILTIN).
// Press ▶ Run, then open the Serial Monitor tab (9600 baud).

void setup() {
  Serial.begin(9600);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.println("Hello from the ${name}!");
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("LED on");
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("LED off");
  delay(1000);
}
`;

const avrInfo = (name: string, extra: Record<string, number> = {}): BoardInfo => ({
  family: "avr",
  mcu: "ATmega328P (8-bit AVR)",
  clock: "16 MHz",
  flash: "32 KB",
  ram: "2 KB SRAM",
  logicV: 5,
  adcBits: 10,
  adcRef: 5,
  adcReadBits: 10,
  pwmBits: 8,
  intBits: 16,
  ledBuiltin: 13,
  i2c: { sda: 18, scl: 19 },
  spi: { sck: 13, miso: 12, mosi: 11, ss: 10 },
  pwmPins: [3, 5, 6, 9, 10, 11],
  constants: { A0: 14, A1: 15, A2: 16, A3: 17, A4: 18, A5: 19, SDA: 18, SCL: 19, SS: 10, MOSI: 11, MISO: 12, SCK: 13, ...extra },
  wifi: false,
  internalPullupOhms: 35000,
  gpioOhms: 40,
  defaultSketch: AVR_SKETCH(name),
  monitorBaud: 9600,
});

function Uno({ vis }: RenderProps) {
  return (
    <g>
      <path
        d="M3 0 H262 L270 8 V40 L266 44 V196 L270 200 V207 Q270 210 267 210 H3 Q0 210 0 207 V3 Q0 0 3 0 Z"
        fill="#0e7c86"
        stroke="rgba(0,0,0,0.35)"
        strokeWidth={0.6}
      />
      <path d="M3 0 H262 L270 8 V40 L266 44 V196 L270 200 V207 Q270 210 267 210 H3 Q0 210 0 207 V3 Q0 0 3 0 Z" fill="url(#pcbSheen)" />
      <Hole x={56} y={8} />
      <Hole x={262} y={60} />
      <Hole x={262} y={164} />
      <Hole x={14} y={196} />
      {/* USB-B and barrel jack */}
      <rect x={-12} y={28} width={58} height={48} fill="url(#steel)" stroke="#6f7378" strokeWidth={0.6} rx={1} />
      <rect x={-12} y={38} width={8} height={28} fill="#6d7075" />
      <rect x={-8} y={146} width={50} height={40} fill="#1f1f1f" rx={2} />
      <rect x={-8} y={150} width={14} height={32} fill="#2c2c2c" />
      <circle cx={0} cy={166} r={6} fill="#0d0d0d" />
      {/* reset button */}
      <rect x={14} y={12} width={18} height={14} fill="#d8d8d8" rx={1} />
      <circle cx={23} cy={19} r={4.5} fill="#c62828" />
      <Txt x={23} y={30} size={3.6}>RESET</Txt>
      {/* crystal + regulator + usb chip */}
      <rect x={78} y={110} width={24} height={9} rx={4.5} fill="url(#steelH)" stroke="#888" strokeWidth={0.4} />
      <Txt x={90} y={114.5} size={3} fill="#555">16.000</Txt>
      <Chip x={58} y={44} w={18} h={18} label="16U2" />
      <Chip x={62} y={150} w={20} h={14} label="REG" />
      <Smd x={100} y={92} />
      <Smd x={110} y={92} />
      <Smd x={56} y={102} />
      {/* ATmega328P DIP */}
      <Chip x={118} y={130} w={128} h={30} label="ATMEGA328P-PU" pins={14} />
      <rect x={118} y={140} width={3} height={10} rx={1.5} fill="#2c2c2c" />
      {/* ICSP */}
      {[0, 1].map((c) => [0, 1, 2].map((r) => <PinPad key={`${c}${r}`} x={250 + c * 8} y={92 + r * 8} />))}
      <Txt x={254} y={86} size={3.4}>ICSP</Txt>
      {/* LEDs */}
      <SmdLed x={108} y={44} on={vis.led ?? 0} color="#ff9800" />
      <Txt x={116} y={44} size={4}>L</Txt>
      <SmdLed x={108} y={56} on={vis.tx ? 1 : 0} color="#ffd54f" />
      <Txt x={117} y={56} size={4}>TX</Txt>
      <SmdLed x={108} y={66} on={vis.rx ? 1 : 0} color="#ffd54f" />
      <Txt x={117} y={66} size={4}>RX</Txt>
      <SmdLed x={236} y={78} on={vis.on ? 1 : 0} color="#76ff03" />
      <Txt x={236} y={86} size={4}>ON</Txt>
      {/* branding */}
      <Txt x={175} y={70} size={22} weight={800} fill="#ffffff">UNO</Txt>
      <Txt x={175} y={90} size={6.5} weight={700} fill="#e0f2f1">ARDUINO</Txt>
      <Txt x={175} y={50} size={4.2} fill="#d0f0ee">DIGITAL (PWM~)</Txt>
      <Txt x={155} y={182} size={4.2} fill="#d0f0ee">POWER</Txt>
      <Txt x={235} y={182} size={4.2} fill="#d0f0ee">ANALOG IN</Txt>
      <BoardHeaders pins={unoTopA} labelSide="down" />
      <BoardHeaders pins={unoTopB} labelSide="down" />
      <BoardHeaders pins={unoBotA} labelSide="up" />
      <BoardHeaders pins={unoBotB} labelSide="up" />
    </g>
  );
}

// ================================================================ Arduino Nano
const nanoLeft = column(
  [
    ["D13", "D13", 13, ["digital", "sck", "led"], "D13 · SPI SCK · on-board LED 'L'"],
    ["3V3", "3V3", null],
    ["AREF", "REF", null],
    ["A0", "A0", 14, ["digital", "adc"]],
    ["A1", "A1", 15, ["digital", "adc"]],
    ["A2", "A2", 16, ["digital", "adc"]],
    ["A3", "A3", 17, ["digital", "adc"]],
    ["A4", "A4", 18, ["digital", "adc", "sda"]],
    ["A5", "A5", 19, ["digital", "adc", "scl"]],
    ["A6", "A6", 20, ["adc", "input-only"], "A6 · analog input only"],
    ["A7", "A7", 21, ["adc", "input-only"], "A7 · analog input only"],
    ["5V", "5V", null],
    ["RST1", "RST", null],
    ["GND1", "GND", null],
    ["VIN", "VIN", null],
  ],
  10,
  30,
);
const nanoRight = column(
  [
    ["D12", "D12", 12, ["digital", "miso"]],
    ["D11", "D11", 11, ["digital", "pwm", "mosi"]],
    ["D10", "D10", 10, ["digital", "pwm", "ss"]],
    ["D9", "D9", 9, ["digital", "pwm"]],
    ["D8", "D8", 8, ["digital"]],
    ["D7", "D7", 7, ["digital"]],
    ["D6", "D6", 6, ["digital", "pwm"]],
    ["D5", "D5", 5, ["digital", "pwm"]],
    ["D4", "D4", 4, ["digital"]],
    ["D3", "D3", 3, ["digital", "pwm"], "D3 · PWM · interrupt 1"],
    ["D2", "D2", 2, ["digital"], "D2 · interrupt 0"],
    ["GND2", "GND", null],
    ["RST2", "RST", null],
    ["D0", "RX0", 0, ["digital", "rx"]],
    ["D1", "TX1", 1, ["digital", "tx"]],
  ],
  70,
  30,
);
const nanoPins = describe(setSupply([...nanoLeft, ...nanoRight], { "5V": 5, "3V3": 3.3 }));
nanoPins.find((p) => p.id === "VIN")!.desc = "VIN: 7–12 V input. Not powered from USB.";

function Nano({ vis }: RenderProps) {
  return (
    <g>
      <Pcb w={80} h={190} color="#1d5fae" r={2} />
      <UsbMicro x={27} y={-6} w={26} h={20} />
      <Chip x={26} y={80} w={28} h={28} label="ATMEGA328P" />
      <Chip x={30} y={130} w={20} h={10} label="CH340" />
      <Button x={40} y={158} s={9} cap="#ddd" />
      <SmdLed x={30} y={36} on={vis.led ?? 0} color="#ff9800" />
      <SmdLed x={50} y={36} on={vis.on ? 1 : 0} color="#2196f3" />
      <SmdLed x={30} y={50} on={vis.tx ? 1 : 0} color="#ff5252" />
      <SmdLed x={50} y={50} on={vis.rx ? 1 : 0} color="#76ff03" />
      <Txt x={30} y={42} size={3}>L</Txt>
      <Txt x={50} y={42} size={3}>PWR</Txt>
      <Txt x={30} y={56} size={3}>TX</Txt>
      <Txt x={50} y={56} size={3}>RX</Txt>
      <Txt x={40} y={72} size={4.2} fill="#e3f2fd">NANO</Txt>
      <rect x={34} y={114} width={12} height={5} rx={2.5} fill="url(#steelH)" />
      <BoardHeaders pins={nanoLeft} labelSide="right" />
      <BoardHeaders pins={nanoRight} labelSide="left" />
    </g>
  );
}

// ======================================================= Raspberry Pi Pico
const gp = (n: number, extra: PinCap[] = [], desc?: string): PinSpec => [`GP${n}`, `GP${n}`, n, ["digital", "pwm", ...extra], desc];
const picoLeft = column(
  [gp(0, ["tx"]), gp(1, ["rx"]), "GND1", gp(2), gp(3), gp(4, ["sda"]), gp(5, ["scl"]), "GND2", gp(6), gp(7), gp(8), gp(9), "GND3", gp(10), gp(11), gp(12), gp(13), "GND4", gp(14), gp(15)].map((s) =>
    typeof s === "string" ? ([s, "GND", null] as PinSpec) : s,
  ),
  10,
  20,
);
const picoRight = column(
  [
    ["VBUS", "VBUS", null, [], "USB 5 V"],
    ["VSYS", "VSYS", null, [], "System supply (≈4.7 V from USB)"],
    ["GND5", "GND", null],
    ["3V3_EN", "3V3_EN", null],
    ["3V3", "3V3", null, [], "3.3 V output (max 300 mA)"],
    ["ADC_VREF", "ADC_VREF", null],
    gp(28, ["adc"], "GP28 · ADC2 · PWM"),
    ["AGND", "AGND", null],
    gp(27, ["adc"], "GP27 · ADC1 · PWM"),
    gp(26, ["adc"], "GP26 · ADC0 · PWM"),
    ["RUN", "RUN", null, [], "Reset (pull LOW)"],
    gp(22),
    ["GND6", "GND", null],
    gp(21),
    gp(20),
    gp(19, ["mosi"]),
    gp(18, ["sck"]),
    ["GND7", "GND", null],
    gp(17, ["ss"]),
    gp(16, ["miso"]),
  ],
  80,
  20,
);
const picoPins = describe(setSupply([...picoLeft, ...picoRight], { VBUS: 5, VSYS: 4.7, "3V3": 3.3, ADC_VREF: 3.3 }), {}, true);
picoPins.find((p) => p.id === "ADC_VREF")!.kind = "power";

const PICO_SKETCH = `// Raspberry Pi Pico (Arduino-Pico core) — Blink
// The green on-board LED is on GPIO25 (LED_BUILTIN).

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("tick");
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("tock");
  delay(500);
}
`;

function Pico({ vis }: RenderProps) {
  return (
    <g>
      <Pcb w={90} h={220} color="#1c7a43" r={2} />
      {picoLeft.concat(picoRight).map((p) => (
        <circle key={p.id} cx={p.x === 10 ? 0 : 90} cy={p.y} r={3} fill="#c9a227" />
      ))}
      <UsbMicro x={33} y={-6} w={24} h={18} />
      <SmdLed x={24} y={22} on={vis.led ?? 0} color="#7CFC00" />
      <Txt x={24} y={28} size={3}>LED</Txt>
      <rect x={52} y={46} width={14} height={14} rx={1} fill="#f2f2f2" stroke="#999" strokeWidth={0.4} />
      <circle cx={59} cy={53} r={4} fill="#ddd" />
      <Txt x={59} y={64} size={3}>BOOTSEL</Txt>
      <Chip x={30} y={92} w={30} h={30} label="RP2040" />
      <Chip x={34} y={140} w={22} h={10} label="W25Q16" />
      <rect x={60} y={80} width={10} height={6} rx={1} fill="url(#steelH)" />
      <Txt x={45} y={170} size={5} weight={700} fill="#e8f5e9">Raspberry Pi</Txt>
      <Txt x={45} y={178} size={5} weight={700} fill="#e8f5e9">Pico</Txt>
      <rect x={34} y={198} width={22} height={10} fill="none" stroke="#e8f5e9" strokeWidth={0.5} />
      <Txt x={45} y={203} size={3}>DEBUG</Txt>
      <BoardHeaders pins={picoLeft} labelSide="right" strip={false} />
      <BoardHeaders pins={picoRight} labelSide="left" strip={false} />
    </g>
  );
}

// ======================================================== NodeMCU ESP8266
const nmLeft = column(
  [
    ["A0", "A0", 17, ["adc"], "A0 · the only analog input (0–3.3 V on NodeMCU)"],
    ["RSV1", "RSV", null],
    ["RSV2", "RSV", null],
    ["SD3", "SD3", 10, ["digital"], "GPIO10 · flash pin"],
    ["SD2", "SD2", 9, ["digital"], "GPIO9 · flash pin"],
    ["SD1", "SD1", null, [], "Flash data — do not use"],
    ["CMD", "CMD", null, [], "Flash CMD — do not use"],
    ["SD0", "SD0", null, [], "Flash data — do not use"],
    ["CLK", "CLK", null, [], "Flash clock — do not use"],
    ["GND1", "GND", null],
    ["3V3a", "3V3", null],
    ["EN", "EN", null],
    ["RST", "RST", null],
    ["GND2", "GND", null],
    ["VIN", "VIN", null, [], "5 V from USB / 5–10 V input"],
  ],
  10,
  60,
);
const nmRight = column(
  [
    ["D0", "D0", 16, ["digital"], "GPIO16 · no PWM / interrupts · wake from deep sleep"],
    ["D1", "D1", 5, ["digital", "pwm", "scl"], "GPIO5 · I2C SCL"],
    ["D2", "D2", 4, ["digital", "pwm", "sda"], "GPIO4 · I2C SDA"],
    ["D3", "D3", 0, ["digital", "pwm", "strapping"], "GPIO0 · FLASH button · boot fails if LOW"],
    ["D4", "D4", 2, ["digital", "pwm", "strapping", "led"], "GPIO2 · on-board LED (active LOW) · boot fails if LOW"],
    ["3V3b", "3V3", null],
    ["GND3", "GND", null],
    ["D5", "D5", 14, ["digital", "pwm", "sck"], "GPIO14 · SPI SCK"],
    ["D6", "D6", 12, ["digital", "pwm", "miso"], "GPIO12 · SPI MISO"],
    ["D7", "D7", 13, ["digital", "pwm", "mosi"], "GPIO13 · SPI MOSI"],
    ["D8", "D8", 15, ["digital", "pwm", "strapping"], "GPIO15 · must be LOW at boot"],
    ["RX", "RX", 3, ["digital", "rx"]],
    ["TX", "TX", 1, ["digital", "tx"]],
    ["GND4", "GND", null],
    ["3V3c", "3V3", null],
  ],
  110,
  60,
);
for (const p of [...nmLeft, ...nmRight]) if (p.id.startsWith("3V3")) p.kind = "power";
const nmPins = describe(setSupply([...nmLeft, ...nmRight], { VIN: 4.75, "3V3a": 3.3, "3V3b": 3.3, "3V3c": 3.3 }), {}, true);

const ESP8266_BOOT = `\r\n ets Jan  8 2013,rst cause:{RSTN}, boot mode:(3,6)\r\n\r\nload 0x4010f000, len 3424, room 16 \r\ntail 0\r\nchksum 0x2e\r\nload 0x3fff20b8, len 40, room 8 \r\ntail 0\r\nchksum 0x2b\r\ncsum 0x2b\r\nv000466b0\r\n~ld\r\n`;

const ESP8266_SKETCH = `// NodeMCU ESP8266 — Blink
// The on-board LED (GPIO2 / D4) is ACTIVE LOW: writing LOW turns it ON.
// (The garbage at the top of the Serial Monitor is the ROM bootloader
//  talking at 74880 baud — that happens on real boards too!)

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, LOW);   // LED on
  Serial.println("LED on");
  delay(500);
  digitalWrite(LED_BUILTIN, HIGH);  // LED off
  Serial.println("LED off");
  delay(500);
}
`;

function NodeMcu({ vis }: RenderProps) {
  return (
    <g>
      <Pcb w={120} h={230} color="#22303f" r={4} />
      <Hole x={8} y={8} r={2.6} />
      <Hole x={112} y={8} r={2.6} />
      <Hole x={8} y={222} r={2.6} />
      <Hole x={112} y={222} r={2.6} />
      <rect x={30} y={6} width={60} height={92} rx={1.5} fill="#0f2a52" stroke="#000" strokeWidth={0.5} />
      <path d="M36 12 h6 v10 h6 v-10 h6 v10 h6 v-10 h6 v10 h6 v-10 h6" stroke="#c9a227" strokeWidth={1.3} fill="none" />
      <rect x={33} y={30} width={54} height={64} rx={1} fill="url(#steel)" />
      <Txt x={60} y={44} size={5} fill="#55595f">ESP8266MOD</Txt>
      <Txt x={60} y={54} size={3.4} fill="#6a6e74">AI-THINKER · ESP-12E</Txt>
      <SmdLed x={80} y={26} on={vis.led ?? 0} color="#2d8cff" w={3} h={2} />
      <Chip x={48} y={150} w={24} h={14} label="CH340G" />
      <Chip x={48} y={120} w={24} h={12} label="AMS1117" />
      <Txt x={60} y={106} size={4.2} fill="#cfd3d8">NodeMCU V3</Txt>
      <Txt x={60} y={180} size={3.6} fill="#9fb0c4">LoLin · ESP8266</Txt>
      <SmdLed x={38} y={196} on={vis.on ? 1 : 0} color="#ff3b30" />
      <Button x={24} y={214} s={10} />
      <Txt x={24} y={207} size={3} fill="#bbb">RST</Txt>
      <Button x={96} y={214} s={10} />
      <Txt x={96} y={207} size={3} fill="#bbb">FLASH</Txt>
      <UsbMicro x={49} y={216} w={22} h={18} />
      <BoardHeaders pins={nmLeft} labelSide="right" />
      <BoardHeaders pins={nmRight} labelSide="left" />
    </g>
  );
}

export const boards: PartDef[] = [
  {
    type: "esp32-devkit-v1",
    name: "ESP32 DevKit V1",
    category: "boards",
    description: "Dual-core 240 MHz Wi-Fi + Bluetooth microcontroller (DOIT 30-pin). 3.3 V logic — pins are NOT 5 V tolerant.",
    w: 120,
    h: 230,
    pins: esp32Pins,
    internal: [["GND1", "GND2"]],
    board: esp32Info,
    render: (p) => <Esp32 {...p} />,
    layer: 1,
    keywords: "esp32 wifi bluetooth doit wroom",
    specs: { voltage: "5 V USB / 3.3 V logic", current: "~80 mA (Wi-Fi peaks 240 mA)", iface: "Wi-Fi, BT, I2C, SPI, UART×3, ADC 12-bit, DAC, touch" },
  },
  {
    type: "arduino-uno",
    name: "Arduino Uno R3",
    category: "boards",
    description: "The classic 5 V ATmega328P board. 14 digital pins (6 PWM), 6 analog inputs, 16 MHz.",
    w: 270,
    h: 210,
    pins: unoPins,
    internal: [
      ["GND1", "GND2", "GND3"],
      ["SDA", "A4"],
      ["SCL", "A5"],
    ],
    board: avrInfo("Arduino Uno"),
    render: (p) => <Uno {...p} />,
    layer: 1,
    keywords: "arduino uno atmega328p avr",
    specs: { voltage: "5 V logic (USB or 7–12 V VIN)", current: "40 mA per pin max (20 mA recommended)", iface: "I2C, SPI, UART, ADC 10-bit, PWM ×6" },
  },
  {
    type: "arduino-nano",
    name: "Arduino Nano",
    category: "boards",
    description: "Breadboard-friendly ATmega328P board — same chip as the Uno, plus analog-only pins A6 and A7.",
    w: 80,
    h: 190,
    pins: nanoPins,
    internal: [
      ["GND1", "GND2"],
      ["RST1", "RST2"],
    ],
    board: avrInfo("Arduino Nano", { A6: 20, A7: 21 }),
    render: (p) => <Nano {...p} />,
    layer: 1,
    keywords: "arduino nano atmega328p",
    specs: { voltage: "5 V logic", iface: "I2C, SPI, UART, ADC 10-bit ×8, PWM ×6" },
  },
  {
    type: "rpi-pico",
    name: "Raspberry Pi Pico",
    category: "boards",
    description: "RP2040 dual-core Cortex-M0+ at 133 MHz. 26 GPIO, 3 ADC inputs, 3.3 V logic. Programmed with the Arduino-Pico core.",
    w: 90,
    h: 220,
    pins: picoPins,
    internal: [["GND1", "GND2", "GND3", "GND4", "GND5", "GND6", "GND7", "AGND"]],
    board: {
      family: "rp2040",
      mcu: "RP2040 (dual Cortex-M0+)",
      clock: "133 MHz",
      flash: "2 MB",
      ram: "264 KB",
      logicV: 3.3,
      adcBits: 12,
      adcRef: 3.3,
      adcReadBits: 10,
      pwmBits: 8,
      intBits: 32,
      ledBuiltin: 25,
      i2c: { sda: 4, scl: 5 },
      spi: { sck: 18, miso: 16, mosi: 19, ss: 17 },
      constants: { A0: 26, A1: 27, A2: 28, A3: 29, PIN_LED: 25, SDA: 4, SCL: 5, MOSI: 19, MISO: 16, SCK: 18, SS: 17 },
      wifi: false,
      internalPullupOhms: 50000,
      gpioOhms: 45,
      defaultSketch: PICO_SKETCH,
      monitorBaud: 115200,
    },
    render: (p) => <Pico {...p} />,
    layer: 1,
    keywords: "raspberry pi pico rp2040",
    specs: { voltage: "3.3 V logic (VSYS 1.8–5.5 V)", iface: "I2C×2, SPI×2, UART×2, ADC 12-bit ×3, PWM ×16, PIO" },
  },
  {
    type: "nodemcu-esp8266",
    name: "NodeMCU ESP8266",
    category: "boards",
    description: "ESP-12E Wi-Fi board (ESP8266, 80 MHz). One analog input, 3.3 V logic, on-board LED is active-LOW.",
    w: 120,
    h: 230,
    pins: nmPins,
    internal: [
      ["GND1", "GND2", "GND3", "GND4"],
      ["3V3a", "3V3b", "3V3c"],
    ],
    board: {
      family: "esp8266",
      mcu: "ESP8266EX (Tensilica L106)",
      clock: "80 MHz",
      flash: "4 MB",
      ram: "80 KB",
      logicV: 3.3,
      adcBits: 10,
      adcRef: 3.3,
      adcReadBits: 10,
      pwmBits: 8,
      intBits: 32,
      ledBuiltin: 2,
      ledActiveLow: true,
      i2c: { sda: 4, scl: 5 },
      spi: { sck: 14, miso: 12, mosi: 13, ss: 15 },
      constants: { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, D9: 3, D10: 1, A0: 17, SDA: 4, SCL: 5, BUILTIN_LED: 2 },
      wifi: true,
      internalPullupOhms: 47000,
      gpioOhms: 40,
      defaultSketch: ESP8266_SKETCH,
      bootLog: ESP8266_BOOT,
      bootBaud: 74880,
      monitorBaud: 115200,
    },
    render: (p) => <NodeMcu {...p} />,
    layer: 1,
    keywords: "nodemcu esp8266 esp-12e wifi",
    specs: { voltage: "5 V USB / 3.3 V logic", iface: "Wi-Fi, I2C, SPI, UART, ADC 10-bit ×1" },
  },
];

void Smd;
