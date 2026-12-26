import { register } from "./registry";
import { boards } from "./boards";
import { lights } from "./lights";
import { sound } from "./sound";
import { inputs } from "./inputs";
import { displays } from "./displays";
import { passive } from "./passive";
import { sensors } from "./sensors";
import { motors } from "./motors";
import { powerParts } from "./power";
import { lilygo } from "./lilygo";
import { vehicleParts } from "./vehicle";

register([...boards, ...lilygo, ...sensors, ...inputs, ...lights, ...sound, ...motors, ...displays, ...vehicleParts, ...powerParts, ...passive]);

export { getDef, allDefs } from "./registry";

export const CATEGORIES: { id: string; label: string; icon: string }[] = [
  { id: "boards", label: "Microcontrollers", icon: "🧠" },
  { id: "sensors", label: "Sensors", icon: "📡" },
  { id: "input", label: "Input & Controls", icon: "🎛️" },
  { id: "lights", label: "Lights", icon: "💡" },
  { id: "sound", label: "Sound", icon: "🔊" },
  { id: "motors", label: "Motors & Actuators", icon: "⚙️" },
  { id: "displays", label: "Displays", icon: "🖥️" },
  { id: "comms", label: "Communication", icon: "📶" },
  { id: "power", label: "Power", icon: "🔋" },
  { id: "prototyping", label: "Prototyping", icon: "🧩" },
];
