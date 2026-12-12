# FFXII Bazaar Tracker (The Zodiac Age)

A phone-friendly page to log the loot you sell in *Final Fantasy XII: The Zodiac Age* and see what it
unlocks in the Bazaar.

- Search any loot, Bazaar item, or what it gives (e.g. "tournesol").
- Log sales; the app keeps the game's hidden sold counts for you.
- Each loot gets a label: **sell N more**, **safe to sell**, **buy first**, or **keep**.
- Warns before a purchase that would reset shared loot (and lets you use the "same loot for two
  recipes" trick on purpose).
- Works offline once opened; data stays in your browser. Export/import backups from the ☰ menu.

Data: [Final Fantasy Wiki](https://finalfantasy.fandom.com/wiki/Bazaar_(Final_Fantasy_XII)) (CC-BY-SA),
Zodiac Age Bazaar and Loot tables, in `data/`. Rebuild `data.js` with `python data/build.py`.
