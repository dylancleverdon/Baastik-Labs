# CONCRETE

A greyscale roguelike platformer: a ninja chases you at a set pace, and if he catches you the run is over. You're a black silhouette running across
skyscraper rooftops at dawn, as the sun rises over the city. Each section speeds up as it goes and
ends in a screen-filling boss that fights in bullet-hell style; the only colour in the game is the
red of its weak points. Beat a boss to pick an item (one of three) and carry on into the next,
faster section. Every boss you beat unlocks starting from the next section.

Play the Blade (slash, down-slash pogo) or the Ranger (8-way arrows). Both can stomp and dash.
Every chunk is generated from the seed and proven clearable before you see it; type a seed on the
title screen to replay it.

## Install

From the [concrete-channel release](https://github.com/dylancleverdon/Baastik-Labs/releases/tag/concrete-channel):

- **Mac (Apple Silicon):** download `Concrete-Installer.pkg`, then right-click → Open (the first
  time only, because the app isn't notarized) and follow the installer.
- **Android:** download `Concrete.apk` on the phone and open it (allow installing from your
  browser when asked).

After that, Concrete keeps itself up to date: new builds of the game download in the background
(checked against their SHA-256) and load the next time you're between runs. If the app itself
ever needs replacing, it asks first.

## Controls

Keyboard: arrows/WASD move, Space/Z jump (double-tap in the air to dash up), K/X attack, J/C/Shift dash, Esc pause.
Gamepad: A jump, X/Y attack, B/RB dash, Start pause. Touch: on-screen buttons beside the game.

See `CLAUDE.md` for building, architecture, the beta tools and the map builder.
