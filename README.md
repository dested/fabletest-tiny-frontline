# ⚑ Tiny Frontline

A procedural **world builder** + **turn-based strategy game** built on Kenney's
[Tiny Battle](https://kenney.nl/assets/tiny-battle) tileset (CC0).

```bash
npm install
npm run dev      # open the printed URL
```

## World Builder

Every parameter regenerates the world live:

- **Seed / size / players** (2–4)
- **World shape** — Continent, Islands, Lakelands, Highlands
- **Fairness** — Mirrored or Rotational symmetry for competitive maps, or Wild
- **Terrain** — landmass, mountain ranges (ridged noise), forests, rivers
  (traced downhill into seas with proper mouth tiles)
- **Civilization** — towns, highway network (A* with turn penalties; builds
  bridges over rivers and causeways between islands), battle scars

Maps are guaranteed playable: every HQ is ground-connected to every other HQ.

## The Game

Advance Wars-style hot-seat strategy: **capture the enemy HQ** or wipe them out.

- **Economy** — cities, factories, airbases and HQs pay $150/turn. Factories
  build ground (and naval, if coastal) units; airbases build aircraft.
- **11 unit types** — infantry & bazooka (capture property), recon, artillery
  (indirect 2–3), tank, rockets (indirect 3–5), fighter, gunship, bomber,
  gunboat, battleship (indirect 2–4).
- **Terrain matters** — forests, mountains and buildings reduce damage; roads
  are fast; infantry ford rivers and climb mountains; gunboats sail up rivers.
- **Combat** — damage scales with attacker HP and terrain; direct units
  counterattack; indirect units siege from safety but can't move-and-fire.
- Units **repair** on friendly property. Damaged units capture more slowly.

### Controls

| Input | Action |
| --- | --- |
| Click unit | select → blue range, arrow path |
| Click destination | move → action menu (Attack / Capture / Wait) |
| Click own factory/airbase | build menu |
| Click enemy unit | show its threat range |
| Right-click / Esc | cancel |
| E / Enter | end turn · **M** mute · drag pan · wheel zoom |

## Dev

- `npm run build` — typecheck + bundle
- `?selftest=1` — in-browser logic test suite (mapgen determinism,
  connectivity across 36 maps, combat/capture/economy rules)
- `?play=1&seed=X&demo=1` — scripted demo driving real pointer events

Tileset © Kenney (CC0) — thank you!
