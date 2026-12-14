/** Zone themes. Colours are for the platform renderer; core only uses ids and numbers. */
export interface Theme {
  id: string;
  name: string;
  /** Sky gradient top to horizon. Backgrounds stay bright so the black silhouettes read. */
  skyTop: string;
  skyBottom: string;
  /** Glow disc (sun/moon/core) colour. */
  glow: string;
  /** Primary neon: platform rims, UI. */
  accent: string;
  /** Secondary neon: windows, enemy eyes. */
  accent2: string;
  /** Tint mixed into the background skylines. */
  haze: string;
  weather: "rain" | "embers" | "spores" | "data" | "none";
  bossShape: "sentinel" | "hive" | "spider" | "titan" | "eye";
  bossName: string;
  miniName: string;
}

export const THEMES: readonly Theme[] = [
  { id: "streets", name: "NEON STREETS", skyTop: "#2a0b4a", skyBottom: "#ff3fa4", glow: "#ffd1ec", accent: "#22f0ff", accent2: "#ff4fd8", haze: "#5a1a78", weather: "rain", bossShape: "sentinel", bossName: "SENTINEL-9", miniName: "PATROL HIVE" },
  { id: "rooftops", name: "ROOFTOPS", skyTop: "#3b1053", skyBottom: "#ff9a3c", glow: "#fff0b0", accent: "#ffd23f", accent2: "#ff5e5e", haze: "#7a2d55", weather: "embers", bossShape: "spider", bossName: "CRAWLER PRIME", miniName: "SKY TURRET" },
  { id: "undercity", name: "UNDERCITY", skyTop: "#061a14", skyBottom: "#3dff9a", glow: "#d6ffe9", accent: "#b6ff3d", accent2: "#3dffd8", haze: "#0e4a33", weather: "spores", bossShape: "hive", bossName: "THE BROODMIND", miniName: "SPORE NEST" },
  { id: "datacore", name: "DATA CORE", skyTop: "#020a2e", skyBottom: "#3d8bff", glow: "#e0f0ff", accent: "#ffffff", accent2: "#5ef1ff", haze: "#11306e", weather: "data", bossShape: "eye", bossName: "OVERSEER", miniName: "FIREWALL" },
  { id: "spire", name: "CORPORATE SPIRE", skyTop: "#1a0505", skyBottom: "#ff4a3d", glow: "#ffe2c2", accent: "#ffcf5e", accent2: "#ff2b6a", haze: "#5e1414", weather: "embers", bossShape: "titan", bossName: "CHAIRMAN", miniName: "EXEC GUARD" },
];

export function themeById(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
