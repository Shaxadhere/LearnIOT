/** Message types for the native firmware bridge. See native/PROTOCOL.md. */

export type WakeCause = "poweron" | "timer" | "ext1" | "sw" | "wdt";

export type FwMsg =
  | { t: "boot"; cause: WakeCause; chip?: string; psram?: number }
  | { t: "pin"; p: number; mode: "in" | "out" | "pullup" | "pulldown" | "od"; v?: number }
  | { t: "pwm"; p: number; duty: number; freq: number }
  | { t: "uart_cfg"; u: number; baud: number; rx: number; tx: number }
  | { t: "uart"; u: number; d: string }
  | { t: "req"; id: number; op: "i2c_w"; addr: number; data: number[]; sda: number; scl: number }
  | { t: "req"; id: number; op: "i2c_r"; addr: number; n: number; sda: number; scl: number }
  | { t: "twai"; op: "install" | "start" | "stop" | "uninstall" | "recover"; tx?: number; rx?: number; kbps?: number; listen?: boolean }
  | { t: "can_tx"; id: number; ext: boolean; rtr: boolean; d: number[] }
  | { t: "sleep"; us: number | null; ext1Mask: number | null; ext1Mode?: "any_high" | "all_low" }
  | { t: "restart"; reason?: string }
  | { t: "fatal"; msg: string }
  // emitted by the server, not the firmware
  | { t: "exit"; code: number | null; signal?: string | null }
  | { t: "stderr"; text: string };

export type HostMsg =
  | { t: "in"; p: number; v: number | null }
  | { t: "res"; id: number; ok?: boolean; data?: number[] }
  | { t: "uart"; u: number; d: string }
  | { t: "can_rx"; id: number; ext: boolean; rtr: boolean; d: number[] }
  | { t: "can_state"; state: "running" | "bus_off" | "stopped"; tec: number; rec: number };

export interface CanFrame {
  id: number;
  ext: boolean;
  rtr: boolean;
  d: number[];
  /** bus bit rate the frame was sent at (kbit/s) */
  kbps: number;
}

export const b64encode = (s: string) => {
  let bin = "";
  for (let i = 0; i < s.length; i++) bin += String.fromCharCode(s.charCodeAt(i) & 0xff);
  return btoa(bin);
};
export const b64decode = (d: string) => atob(d);
