# FFXII Bazaar Tracker (The Zodiac Age)

A phone-friendly page to log the loot you sell in *Final Fantasy XII: The Zodiac Age* and see what it
unlocks in the Bazaar.

- Search any loot, Bazaar item, or what it gives (e.g. "tournesol").
- Log sales; the app keeps the game's hidden sold counts for you.
- Each loot gets a label: **sell N more**, **safe to sell**, **buy first**, or **keep**.
- Warns before a purchase that would reset shared loot (and lets you use the "same loot for two
  recipes" trick on purpose).
- **Maps:** every area and zone with its Zodiac Age treasure chests and the enemies that spawn there;
  tap an enemy to see where it lives and what it drops, or a loot/item to see which chests hold it.
  Zone maps are shown from the Steam *Maps and Chests Guide* by Tirpitz721 (chest numbers match;
  pictures load from Steam, they are not copied into this repo).
- **Hunts:** all 80 rare game (31 trophy) with how they appear, their zone map, and a hunted mark.
- **Sync across devices** (☰ → ☁️ Sync): records are merged through a private GitHub Gist on your
  account, using a token limited to gists that you paste once on each device.
- Works offline once opened; data stays in your browser. Export/import backups from the ☰ menu.

Data: [Final Fantasy Wiki](https://finalfantasy.fandom.com/wiki/Bazaar_(Final_Fantasy_XII)) (CC-BY-SA),
Zodiac Age Bazaar, Loot, location treasure tables and enemy locations, in `data/`.
Map pictures are displayed from the [Maps and Chests Guide](https://steamcommunity.com/sharedfiles/filedetails/?id=1292596668)
by Tirpitz721 (not copied). Rebuild with `python data/build.py` and `python data/build_maps.py`.
