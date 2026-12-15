/** Zone themes. Colours are for the platform renderer; core only uses ids and numbers. */
export interface Theme {
  id: string;
  /** How this stage's chunks are laid out (default standard rooftops). */
  style?: import("./generator").GenStyle;
  name: string;
  /** Sky gradient top to horizon. Backgrounds stay bright so the black silhouettes read. */
  skyTop: string;
  skyBottom: string;
  /** Sun / moon colour. */
  glow: string;
  /** Primary neon: rooftop rims, UI. */
  accent: string;
  /** Secondary neon: windows, enemy eyes. */
  accent2: string;
  /** Atmosphere colour mixed into the skyline layers (far = more haze). */
  haze: string;
  /**
   * rising-sun: the sun climbs from behind the skyline as you progress through the zone.
   * sun / moon: fixed in the sky.
   */
  celestial: "rising-sun" | "sun" | "moon";
  weather: "rain" | "embers" | "spores" | "data" | "motes" | "none";
  bossShape: "sentinel" | "hive" | "spider" | "titan" | "eye";
  bossName: string;
  miniName: string;
}

/**
 * Every zone is up on the rooftops; the themes are times of day and districts of the climb.
 * The first zone is always dawn.
 */
export const THEMES: readonly Theme[] = [
  // Greyscale throughout. The only colour in the game is the red of boss weak points.
  { id: "dawn", name: "FIRST LIGHT", skyTop: "#232323", skyBottom: "#d6d6d6", glow: "#ffffff", accent: "#ffffff", accent2: "#b8b8b8", haze: "#8f8f8f", celestial: "rising-sun", weather: "motes", bossShape: "sentinel", bossName: "SENTINEL-9", miniName: "PATROL HIVE" },
  { id: "rooftops", name: "GOLDEN HOUR", skyTop: "#2a2a2a", skyBottom: "#c4c4c4", glow: "#f2f2f2", accent: "#f0f0f0", accent2: "#a8a8a8", haze: "#7a7a7a", celestial: "sun", weather: "embers", bossShape: "spider", bossName: "CRAWLER PRIME", miniName: "SKY TURRET" },
  { id: "acid", name: "ACID RAIN", skyTop: "#0e0e0e", skyBottom: "#7c7c7c", glow: "#e6e6e6", accent: "#e0e0e0", accent2: "#9a9a9a", haze: "#4a4a4a", celestial: "moon", weather: "rain", style: "skyway", bossShape: "hive", bossName: "THE BROODMIND", miniName: "SPORE NEST" },
  { id: "datacore", name: "DATA CORE", skyTop: "#0a0a0a", skyBottom: "#8a8a8a", glow: "#f5f5f5", accent: "#ffffff", accent2: "#a0a0a0", haze: "#505050", celestial: "moon", weather: "data", style: "swarm", bossShape: "eye", bossName: "OVERSEER", miniName: "FIREWALL" },
  { id: "spire", name: "CORPORATE SPIRE", skyTop: "#161616", skyBottom: "#b0b0b0", glow: "#ffffff", accent: "#ededed", accent2: "#9c9c9c", haze: "#666666", celestial: "sun", weather: "embers", bossShape: "titan", bossName: "CHAIRMAN", miniName: "EXEC GUARD" },
];

export function themeById(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
