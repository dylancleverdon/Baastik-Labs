# Music

Drop your tracks in this folder and list them in `tracks.json`. Any key without a file is
simply silent, so you can add tracks one at a time. `.mp3`, `.ogg`, `.m4a` and `.wav` all work.

| Key | When it plays |
| --- | --- |
| `title` | Title screen |
| `run` | Running, any zone (fallback) |
| `zone-streets` / `zone-rooftops` / `zone-undercity` / `zone-datacore` / `zone-spire` | Running in that zone (overrides `run`) |
| `miniboss` | Mini-boss fights (falls back to `boss`) |
| `boss` | Boss fights |
| `gameover` | Run over screen |

Example:

```json
{ "title": "title.mp3", "run": "run-loop.ogg", "boss": "boss.ogg" }
```

Tracks loop and crossfade when the game changes state.
