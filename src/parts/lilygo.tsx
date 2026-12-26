import type { BoardInfo, PartDef, PinCap, PinDef, RenderProps } from "@/lib/types";
import { Button, Chip, HeaderStrip, Hole, Pcb, PinPad, Smd, SmdLed, Txt } from "./svg";

type Spec = [id: string, label: string, gpio: number | null, caps?: PinCap[], desc?: string];

function row(specs: Spec[], y: number, x0: number): PinDef[] {
  return specs.map(([id, label, gpio, caps, desc], i) => {
    const L = label.toUpperCase();
    const kind = L.startsWith("GND") ? "gnd" : ["5V", "3V3", "VBAT"].includes(L) ? "power" : gpio === null ? "in" : "io";
    return { id, label, x: x0 + i * 10, y, kind, gpio: gpio ?? undefined, caps, desc } as PinDef;
  });
}

const top = row(
  [
    ["5V", "5V", null, [], "5 V input (VBUS): powers the board and charges the 18650. From the buck converter or USB-C."],
    ["GND1", "GND", null],
    ["3V3", "3V3", null, [], "3.3 V from the board regulator (always on, also in deep sleep)"],
    ["IO2", "IO2", 2, ["digital", "pwm", "adc", "touch", "strapping"], "GPIO2 · strapping pin (needs a pull-down if used)"],
    ["IO15", "IO15", 15, ["digital", "pwm", "adc", "touch", "strapping"], "GPIO15 · strapping pin"],
    ["IO13", "IO13", 13, ["digital", "pwm", "adc", "touch"], "GPIO13 · ADC2 · free"],
    ["IO14", "IO14", 14, ["digital", "pwm", "adc", "touch"], "GPIO14 · ADC2 · free"],
    ["IO32", "IO32", 32, ["digital", "pwm", "adc", "touch"], "GPIO32 · ADC1 · RTC GPIO (can wake from deep sleep)"],
    ["IO36", "IO36", 36, ["adc", "input-only"], "GPIO36 · input only · solar ADC on board v1.4"],
    ["IO39", "IO39", 39, ["adc", "input-only"], "GPIO39 · input only · RTC GPIO (can wake from deep sleep)"],
    ["IO34", "IO34", 34, ["adc", "input-only"], "GPIO34 · input only · ADC1_CH6"],
  ],
  10,
  40,
);
const bottom = row(
  [
    ["IO23", "IO23", 23, ["digital", "pwm", "mosi"], "GPIO23 · free"],
    ["IO19", "IO19", 19, ["digital", "pwm", "miso"], "GPIO19 · free"],
    ["IO18", "IO18", 18, ["digital", "pwm", "sck"], "GPIO18 · free"],
    ["IO21", "IO21", 21, ["digital", "pwm", "sda"], "GPIO21 · I²C SDA"],
    ["IO22", "IO22", 22, ["digital", "pwm", "scl"], "GPIO22 · I²C SCL"],
    ["IO0", "IO0", 0, ["digital", "strapping"], "GPIO0 · BOOT button / strapping"],
    ["GND2", "GND", null],
    ["VBAT", "VBAT", null, [], "18650 cell voltage"],
  ],
  170,
  40,
);
const pins = [...top, ...bottom];
pins.find((p) => p.id === "5V")!.supply = 5;
pins.find((p) => p.id === "3V3")!.supply = 3.3;
pins.find((p) => p.id === "VBAT")!.supply = 3.95;

const SKETCH = `// LilyGO T-A7670E — modem AT passthrough.
// Open the Serial Monitor (115200, "Both NL & CR") and type AT commands:
//   AT           AT+CPIN?     AT+CSQ       AT+CEREG?    AT+COPS?
// The A7670E is wired inside the board: UART on GPIO26 (TX) / GPIO27 (RX),
// supply switch on GPIO12, PWRKEY on GPIO4.

#define MODEM_TX 26
#define MODEM_RX 27
#define MODEM_PWRKEY 4
#define BOARD_POWERON 12

void setup() {
  Serial.begin(115200);
  pinMode(BOARD_POWERON, OUTPUT);
  digitalWrite(BOARD_POWERON, HIGH);   // modem supply on
  pinMode(MODEM_PWRKEY, OUTPUT);
  digitalWrite(MODEM_PWRKEY, LOW);
  delay(100);
  digitalWrite(MODEM_PWRKEY, HIGH);    // PWRKEY pulse switches the modem on
  delay(100);
  digitalWrite(MODEM_PWRKEY, LOW);
  Serial1.begin(115200, SERIAL_8N1, MODEM_RX, MODEM_TX);
  Serial.println("Modem starting… wait for RDY, then type AT commands.");
}

void loop() {
  while (Serial1.available()) Serial.write(Serial1.read());
  while (Serial.available()) Serial1.write(Serial.read());
}
`;

const info: BoardInfo = {
  family: "esp32",
  mcu: "ESP32-WROVER-E (dual-core, 8 MB PSRAM) + SIMCom A7670E LTE Cat-1",
  clock: "240 MHz",
  flash: "4 MB",
  ram: "520 KB + 8 MB PSRAM",
  logicV: 3.3,
  adcBits: 12,
  adcRef: 3.3,
  adcReadBits: 12,
  pwmBits: 8,
  intBits: 32,
  ledBuiltin: 255,
  i2c: { sda: 21, scl: 22 },
  spi: { sck: 18, miso: 19, mosi: 23, ss: 5 },
  serial2: { rx: 16, tx: 17 },
  constants: { SDA: 21, SCL: 22, MOSI: 23, MISO: 19, SCK: 18, TX: 1, RX: 3, BOARD_POWERON: 12, MODEM_PWRKEY: 4, MODEM_TX: 26, MODEM_RX: 27 },
  wifi: true,
  internalPullupOhms: 45000,
  gpioOhms: 40,
  defaultSketch: SKETCH,
  bootLog: `ets Jul 29 2019 12:21:46\r\n\r\nrst:{RST},boot:0x13 (SPI_FAST_FLASH_BOOT)\r\nconfigsip: 0, SPIWP:0xee\r\nclk_drv:0x00,q_drv:0x00,d_drv:0x00,cs0_drv:0x00,hd_drv:0x00,wp_drv:0x00\r\nmode:DIO, clock div:1\r\nload:0x3fff0030,len:1184\r\nload:0x40078000,len:13232\r\nload:0x40080400,len:3028\r\nentry 0x400805e4\r\n`,
  monitorBaud: 115200,
  modem: { kind: "a7670e", uart: { rx: 27, tx: 26 }, pwrkey: 4, power: 12, reset: 5, dtr: 25, ring: 33 },
  internalGpios: [4, 5, 12, 25, 26, 27, 33, 35],
};

function Board({ part, vis }: RenderProps) {
  const bat = !!part.props.battery;
  const sim = !!part.props.sim;
  return (
    <g>
      <Pcb w={300} h={180} color="#141a20" r={5} />
      <Hole x={8} y={8} r={3} />
      <Hole x={292} y={8} r={3} />
      <Hole x={8} y={172} r={3} />
      <Hole x={292} y={172} r={3} />
      {/* headers */}
      <HeaderStrip x={35} y={5} w={110} h={10} />
      <HeaderStrip x={35} y={165} w={80} h={10} />
      {pins.map((p) => (
        <g key={p.id}>
          <PinPad x={p.x} y={p.y} />
          <Txt x={p.x} y={p.y < 100 ? p.y + 13 : p.y - 13} size={3.4} rot={-90} fill="#e5e7eb">
            {p.label}
          </Txt>
        </g>
      ))}
      {/* USB-C */}
      <rect x={-8} y={38} width={22} height={26} rx={3} fill="url(#steel)" stroke="#777" strokeWidth={0.5} />
      <rect x={-4} y={45} width={10} height={12} rx={2} fill="#333" />
      {/* A7670E modem */}
      <rect x={22} y={34} width={86} height={58} rx={2} fill="url(#steel)" stroke="#8a8d92" strokeWidth={0.6} />
      <Txt x={65} y={48} size={6} fill="#4b5563" weight={800}>SIMCOM</Txt>
      <Txt x={65} y={58} size={5.2} fill="#4b5563">A7670E-LASE</Txt>
      <Txt x={65} y={68} size={3.4} fill="#6b7280" weight={500}>LTE Cat-1 · B1/3/5/8/40/41</Txt>
      <Txt x={65} y={80} size={3.2} fill="#6b7280" weight={500}>{vis.modemOn ? "● powered" : "○ off"}</Txt>
      {/* ESP32-WROVER-E */}
      <rect x={168} y={30} width={92} height={62} rx={2} fill="#0f1720" stroke="#000" />
      <rect x={174} y={36} width={80} height={52} rx={1} fill="url(#steel)" />
      <Txt x={214} y={52} size={5.4} fill="#4b5563" weight={800}>ESP32-WROVER-E</Txt>
      <Txt x={214} y={62} size={3.4} fill="#6b7280" weight={500}>8 MB PSRAM · 4 MB flash</Txt>
      <Txt x={214} y={74} size={3.2} fill="#6b7280" weight={500}>{vis.sleeping ? "zZ deep sleep" : vis.on ? "running" : ""}</Txt>
      {/* antenna connectors + SIM */}
      <circle cx={122} cy={40} r={4} fill="url(#gold)" />
      <Txt x={122} y={49} size={3} fill="#cbd5e1">LTE</Txt>
      <circle cx={140} cy={40} r={4} fill="url(#gold)" />
      <Txt x={140} y={49} size={3} fill="#cbd5e1">GNSS</Txt>
      <rect x={116} y={60} width={40} height={28} rx={2} fill="url(#steelH)" stroke="#777" strokeWidth={0.5} />
      {sim && <rect x={121} y={65} width={30} height={18} rx={2} fill="#e8c35a" stroke="#b08d2f" strokeWidth={0.5} />}
      <Txt x={136} y={93} size={3} fill="#cbd5e1">{sim ? "nano-SIM" : "no SIM"}</Txt>
      {/* LEDs + buttons */}
      <SmdLed x={270} y={22} on={vis.on ? 1 : 0} color="#ff3b30" />
      <Txt x={270} y={28} size={3} fill="#cbd5e1">PWR</Txt>
      <SmdLed x={282} y={22} on={vis.net ? 1 : 0} color="#2d8cff" />
      <Txt x={282} y={28} size={3} fill="#cbd5e1">NET</Txt>
      <SmdLed x={270} y={36} on={vis.tx || vis.rx ? 1 : 0} color="#ffd54f" />
      <Txt x={270} y={42} size={3} fill="#cbd5e1">UART</Txt>
      <Button x={276} y={60} s={9} />
      <Txt x={276} y={70} size={3} fill="#cbd5e1">RST</Txt>
      <Button x={276} y={82} s={9} />
      <Txt x={276} y={92} size={3} fill="#cbd5e1">BOOT</Txt>
      <Chip x={154} y={98} w={14} h={8} label="CHG" />
      <Smd x={180} y={102} />
      <Smd x={196} y={102} />
      {/* 18650 holder */}
      <rect x={20} y={110} width={250} height={48} rx={6} fill="#0b0d10" stroke="#2a2f36" />
      {bat ? (
        <g>
          <rect x={30} y={115} width={226} height={38} rx={8} fill="#1d4ed8" />
          <rect x={30} y={115} width={226} height={10} rx={5} fill="#3b82f6" opacity={0.6} />
          <rect x={256} y={125} width={6} height={18} rx={1} fill="url(#steelH)" />
          <Txt x={143} y={135} size={8} fill="#e0e7ff" weight={800}>18650 · 3.7 V · 3500 mAh</Txt>
        </g>
      ) : (
        <g>
          <path d="M26 125 q5 9 0 18 q-5 -9 0 -18" stroke="#9ca3af" fill="none" strokeWidth={1.2} />
          <Txt x={145} y={134} size={6} fill="#4b5563">empty 18650 holder</Txt>
        </g>
      )}
      <Txt x={150} y={100} size={4.4} fill="#e5e7eb" weight={700}>LILYGO T-A7670E</Txt>
    </g>
  );
}

export const lilygo: PartDef[] = [
  {
    type: "lilygo-t-a7670e",
    name: "LilyGO T-A7670E (ESP32 + 4G)",
    category: "boards",
    description:
      "ESP32-WROVER-E with a SIMCom A7670E LTE Cat-1 modem, nano-SIM slot and 18650 holder on one board. The modem is wired internally to GPIO26/27 (UART), 4 (PWRKEY), 12 (power), 5 (reset), 25 (DTR), 33 (RING); GPIO35 reads the cell.",
    w: 300,
    h: 180,
    pins,
    internal: [["GND1", "GND2"]],
    board: info,
    render: (p) => <Board {...p} />,
    props: [
      { key: "sim", label: "Nano-SIM inserted", type: "boolean", group: "config", default: true },
      { key: "battery", label: "18650 cell fitted", type: "boolean", group: "config", default: true, hint: "The modem browns out during transmit bursts without the cell." },
      { key: "batteryV", label: "18650 voltage", type: "slider", group: "env", default: 3.95, min: 3.0, max: 4.2, step: 0.01, unit: "V" },
      {
        key: "operator",
        label: "Mobile network",
        type: "select",
        group: "config",
        default: "Jazz",
        options: ["Jazz", "Zong", "Telenor", "Ufone"].map((v) => ({ value: v, label: v })),
      },
      { key: "rssi", label: "Signal strength", type: "slider", group: "env", default: -71, min: -113, max: -51, step: 1, unit: "dBm" },
      {
        key: "server",
        label: "Telemetry server",
        type: "select",
        group: "env",
        default: "accept",
        options: [
          { value: "accept", label: "simulated — accepts frames" },
          { value: "auth-required", label: "simulated — rejects the device key (401)" },
          { value: "down", label: "simulated — unreachable" },
          { value: "forward", label: "your server — real HTTP requests" },
        ],
        hint: "“Your server” sends each request the firmware makes for real, to the URL below.",
      },
      {
        key: "forwardUrl",
        label: "Your server (base URL)",
        type: "text",
        group: "env",
        default: "http://localhost:4000",
        hint: "Like a public tunnel to your machine: the firmware keeps its own URL, the request is delivered here with the same path (/api/v1/telemetry). Leave empty to use the firmware's URL as is.",
      },
    ],
    layer: 1,
    keywords: "lilygo t-a7670e esp32 4g lte modem gsm simcom tracker",
    specs: {
      voltage: "5 V (USB-C / 5V pin) or 18650 cell",
      current: "ESP32 ~80 mA · modem peaks ~2 A during transmit",
      iface: "LTE Cat-1, GSM fallback, Wi-Fi, BT, I²C, UART ×3, TWAI (CAN)",
    },
  },
];

