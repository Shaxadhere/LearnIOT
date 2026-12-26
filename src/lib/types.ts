import type { ReactNode } from "react";

export type Rot = 0 | 90 | 180 | 270;

export type PinKind = "power" | "gnd" | "io" | "in" | "out" | "analog" | "passive" | "nc";

export type PinCap =
  | "digital"
  | "pwm"
  | "adc"
  | "dac"
  | "touch"
  | "sda"
  | "scl"
  | "tx"
  | "rx"
  | "mosi"
  | "miso"
  | "sck"
  | "ss"
  | "input-only"
  | "strapping"
  | "led";

export interface PinDef {
  id: string;
  label: string;
  x: number;
  y: number;
  kind: PinKind;
  desc?: string;
  /** For microcontroller pins: the GPIO / Arduino pin number used in code */
  gpio?: number;
  caps?: PinCap[];
  /** For power pins on boards: the voltage provided when the board is powered */
  supply?: number;
}

export type Category =
  | "boards"
  | "sensors"
  | "input"
  | "lights"
  | "sound"
  | "motors"
  | "displays"
  | "comms"
  | "power"
  | "prototyping";

export interface PropOption {
  value: string | number;
  label: string;
}

export interface PropDef {
  key: string;
  label: string;
  type: "number" | "select" | "boolean" | "text" | "momentary" | "slider";
  /** config = how the part is built; env = the physical world around it (adjustable live) */
  group: "config" | "env";
  default: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: PropOption[];
  hint?: string;
  /** log scale for slider */
  log?: boolean;
}

export interface PartSpecs {
  voltage?: string;
  current?: string;
  iface?: string;
  extra?: [string, string][];
}

export type BoardFamily = "esp32" | "avr" | "rp2040" | "esp8266";

export interface BoardInfo {
  family: BoardFamily;
  mcu: string;
  clock: string;
  flash: string;
  ram: string;
  logicV: number;
  adcBits: number;
  adcRef: number;
  /** default analogRead resolution in Arduino core (may differ from hardware) */
  adcReadBits: number;
  pwmBits: number;
  intBits: 16 | 32;
  ledBuiltin: number;
  ledActiveLow?: boolean;
  i2c: { sda: number; scl: number };
  spi: { sck: number; miso: number; mosi: number; ss: number };
  serial2?: { rx: number; tx: number };
  /** pins that support PWM (undefined = all output-capable) */
  pwmPins?: number[];
  constants: Record<string, number>;
  wifi: boolean;
  internalPullupOhms: number;
  gpioOhms: number;
  defaultSketch: string;
  bootLog?: string;
  bootBaud?: number;
  /** default Serial Monitor baud rate */
  monitorBaud: number;
  /** on-board cellular modem wired to internal GPIOs */
  modem?: { kind: "a7670e"; uart: { rx: number; tx: number }; pwrkey: number; power: number; reset: number; dtr: number; ring: number };
  /** GPIOs that exist on the chip but not on the header (internal to the board) */
  internalGpios?: number[];
}

export interface PartInstance {
  id: string;
  type: string;
  x: number;
  y: number;
  rot: Rot;
  props: Record<string, string | number | boolean>;
}

export interface PinRef {
  part: string;
  pin: string;
}

export interface Pt {
  x: number;
  y: number;
}

export interface WireInst {
  id: string;
  a: PinRef;
  b: PinRef;
  /** bend points the wire passes through */
  pts: Pt[];
  color: string;
  /** "curve" = smooth spline through the points; "straight" = straight segments with rounded corners.
   *  Older wires without a shape are "straight" when they have points, "curve" otherwise. */
  shape?: "curve" | "straight";
}

/** What is stored in a board's flash: the sketch that was last uploaded */
export interface FirmwareInfo {
  /** "sketch" = Arduino sketch from the Code tab (runs in the browser); "native" = a PlatformIO project compiled with the host compiler */
  kind?: "sketch" | "native";
  code: string;
  uploadedAt: number;
  bytes: number;
  ram: number;
  factory?: boolean;
  /** native firmware */
  dir?: string;
  env?: string;
  binary?: string;
  name?: string;
}

/** Where a board's firmware comes from in the editor (what Upload will build) */
export interface FirmwareSource {
  kind: "native";
  dir: string;
  env?: string;
}

export interface Project {
  version: 1;
  name: string;
  parts: PartInstance[];
  wires: WireInst[];
  /** sketches in the editor */
  code: Record<string, string>;
  /** firmware installed on each board (only changes on Upload) */
  firmware?: Record<string, FirmwareInfo>;
  /** boards whose firmware is a PlatformIO project folder instead of the Code tab sketch */
  sources?: Record<string, FirmwareSource>;
}

/** Resolved electrical state of a net */
export interface Signal {
  /** Volts. NaN when floating */
  v: number;
  /** 0 floating, 1 weak (via resistor / pull-up), 2 strong (GPIO / module output), 3 supply */
  strength: number;
  /** PWM duty 0..1 when the net is being pulse-width modulated */
  duty?: number;
  /** Frequency (Hz) of tone / PWM carrier */
  freq?: number;
  /** Servo pulse width in µs */
  servoUs?: number;
  /** Source series resistance in ohms (0 = direct) */
  r: number;
  conflict?: boolean;
  /** what kind of thing drives this net */
  kind?: "supply" | "gpio" | "driver" | "sensor" | "pull";
  src?: string;
}

export interface Drive {
  v: number;
  strength: number;
  duty?: number;
  freq?: number;
  servoUs?: number;
  r?: number;
  kind?: Signal["kind"];
  src?: string;
}

export type LogDir = "tx" | "rx" | "info" | "warn" | "err" | "evt";

export interface AudioVoice {
  freq: number;
  gain: number;
  timbre: "piezo" | "active" | "speaker" | "motor" | "servo" | "stepper" | "buzz";
}

export interface ModelCtx {
  id: string;
  part: PartInstance;
  def: PartDef;
  now(): number;
  sig(pin: string): Signal;
  v(pin: string): number;
  /** Voltage across vcc-gnd pins, 0 when not connected */
  supply(vcc?: string, gnd?: string): number;
  prop<T = string | number | boolean>(k: string): T;
  setProp(k: string, v: string | number | boolean): void;
  vis(patch: Record<string, unknown>): void;
  log(msg: string, dir?: LogDir): void;
  problem(code: string, msg: string | null, level?: "warn" | "error" | "info"): void;
  invalidate(): void;
  /** re-resolve the circuit right now (fires interrupts synchronously) */
  resolve(): void;
  sound(voice: AudioVoice | null, key?: string): void;
  click(kind: "relay" | "tick" | "pop" | "snap", gain?: number): void;
  uartSend(pin: string, text: string, baud: number): void;
  /** models on the same net as one of my pins */
  peers(pin: string): { id: string; type: string; pin: string; model: DeviceModel; board: boolean }[];
  rand(): number;
  running(): boolean;
  /** Design check: the circuit is powered for one instant without any firmware running */
  analysis(): boolean;
}

export interface I2CDevice {
  i2cAddr(): number | null;
  i2cWrite(bytes: number[]): void;
  i2cRead(n: number): number[];
}

export interface DeviceModel {
  drive?(pin: string): Drive | null;
  /** Resistive links between my pins: [pinA, pinB, ohms] */
  resistors?(): [string, string, number][];
  /** Closed contacts between my pins (switch / relay contacts) */
  closed?(): [string, string][];
  onChange?(): void;
  tick?(dtMs: number): void;
  onProp?(key: string): void;
  start?(): void;
  dispose?(): void;
  [key: string]: unknown;
}

export interface RenderProps {
  part: PartInstance;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vis: Record<string, any>;
  running: boolean;
  setProp: (key: string, value: string | number | boolean) => void;
}

export interface PartDef {
  type: string;
  name: string;
  category: Category;
  description: string;
  w: number;
  h: number;
  pins: PinDef[];
  internal?: string[][];
  props?: PropDef[];
  specs?: PartSpecs;
  board?: BoardInfo;
  render: (p: RenderProps) => ReactNode;
  model?: (ctx: ModelCtx) => DeviceModel;
  /** drawing layer: 0 breadboards, 1 boards, 2 parts */
  layer?: number;
  keywords?: string;
  /** I2C address used for display in inspector */
  i2c?: number[];
  /** extra visual margin (for parts drawn outside their bbox) */
  pad?: { l?: number; t?: number; r?: number; b?: number };
}

export interface Problem {
  id: string;
  part?: string;
  level: "error" | "warn" | "info";
  msg: string;
}

export interface LogEntry {
  id: number;
  t: number;
  part: string;
  name: string;
  dir: LogDir;
  msg: string;
}
