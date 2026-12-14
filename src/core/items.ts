import { Rng } from "./rng";

/**
 * Items are offered (pick one of three) each time you beat a boss, and last the whole run.
 * Every chunk and boss is beatable without any of them; they make the run more forgiving.
 */
export type ItemId = "spring" | "thrusters" | "plate" | "aegis" | "edge" | "glide";

export interface ItemDef {
  id: ItemId;
  name: string;
  desc: string;
  /** How many times it can be taken in one run. */
  max: number;
}

export const ITEMS: readonly ItemDef[] = [
  { id: "spring", name: "SPRING HEELS", desc: "+1 jump in mid-air.", max: 2 },
  { id: "thrusters", name: "TWIN THRUSTERS", desc: "+1 dash before you land.", max: 2 },
  { id: "plate", name: "ARMOR PLATE", desc: "+1 max health, and heal 1.", max: 3 },
  { id: "aegis", name: "AEGIS CHIP", desc: "Blocks one hit. Recharges every chunk.", max: 1 },
  { id: "edge", name: "MONO EDGE", desc: "Blade: longer reach. Ranger: arrows pierce.", max: 1 },
  { id: "glide", name: "GLIDE COAT", desc: "Hold jump while falling to glide.", max: 1 },
];

export function itemDef(id: ItemId): ItemDef {
  return ITEMS.find((i) => i.id === id)!;
}

export function countItem(items: readonly ItemId[], id: ItemId): number {
  return items.filter((i) => i === id).length;
}

/** Three distinct offers you can still take (fewer if you've maxed most things). */
export function rollOffers(seed: number, owned: readonly ItemId[]): ItemId[] {
  const rng = new Rng(seed);
  const pool = ITEMS.filter((d) => countItem(owned, d.id) < d.max).map((d) => d.id);
  const out: ItemId[] = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(rng.int(0, pool.length - 1), 1)[0]);
  return out;
}
