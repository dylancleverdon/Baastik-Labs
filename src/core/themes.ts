/** Zone themes. Colours are for the platform renderer; core only uses ids and numbers. */
export interface Theme {
  id: string;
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
  { id: "dawn", name: "FIRST LIGHT", skyTop: "#1d1a4a", skyBottom: "#ff8a5c", glow: "#fff3c4", accent: "#22f0ff", accent2: "#ff4fd8", haze: "#c77d93", celestial: "rising-sun", weather: "motes", bossShape: "sentinel", bossName: "SENTINEL-9", miniName: "PATROL HIVE" },
  { id: "rooftops", name: "GOLDEN HOUR", skyTop: "#3b1053", skyBottom: "#ff9a3c", glow: "#fff0b0", accent: "#ffd23f", accent2: "#ff5e5e", haze: "#a8506a", celestial: "sun", weather: "embers", bossShape: "spider", bossName: "CRAWLER PRIME", miniName: "SKY TURRET" },
  { id: "acid", name: "ACID RAIN", skyTop: "#061a14", skyBottom: "#2fbf7a", glow: "#d6ffe9", accent: "#b6ff3d", accent2: "#3dffd8", haze: "#1f6b4f", celestial: "moon", weather: "rain", bossShape: "hive", bossName: "THE BROODMIND", miniName: "SPORE NEST" },
  { id: "datacore", name: "DATA CORE", skyTop: "#020a2e", skyBottom: "#3d8bff", glow: "#e0f0ff", accent: "#ffffff", accent2: "#5ef1ff", haze: "#244a8e", celestial: "moon", weather: "data", bossShape: "eye", bossName: "OVERSEER", miniName: "FIREWALL" },
  { id: "spire", name: "CORPORATE SPIRE", skyTop: "#1a0505", skyBottom: "#ff4a3d", glow: "#ffe2c2", accent: "#ffcf5e", accent2: "#ff2b6a", haze: "#7e2424", celestial: "sun", weather: "embers", bossShape: "titan", bossName: "CHAIRMAN", miniName: "EXEC GUARD" },
];

export function themeById(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
