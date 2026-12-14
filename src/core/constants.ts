/** Logical screen and world grid. Everything in core works in these units (pixels, 60 Hz ticks). */
export const TILE = 16;
export const VIEW_W = 480;
export const VIEW_H = 272;
export const ROWS = VIEW_H / TILE; // 17
export const VIEW_COLS = VIEW_W / TILE; // 30
export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;
