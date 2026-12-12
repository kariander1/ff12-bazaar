"use strict";
/* FFXII Zodiac Age bazaar tracker.
 * State = an event log replayed in order (like a save file of what you did):
 *   {t:'sell', loot, q, ts}  sold q of a loot (any shop; counts are global)
 *   {t:'buy',  r, ts}        bought bazaar recipe r -> every ingredient's count resets to 0
 *   {t:'seen', r, ts}        "I see it in the bazaar" (calibration: marks it unlocked)
 * A recipe unlocks once every ingredient count >= its amount, and stays unlocked until bought,
 * even if another purchase later resets a shared ingredient (the "use loot twice" trick).
 */

const KEY = "ff12bazaar.v1";
const LOOT = window.LOOT, RECIPES = window.RECIPES;
const LOOT_BY = Object.fromEntries(LOOT.map(l => [l.n, l]));
const REC_BY = Object.fromEntries(RECIPES.map(r => [r.id, r]));
const USES = {};                       // loot name -> recipes using it
for (const r of RECIPES) for (const [n] of r.ing) (USES[n] ||= []).push(r);

// Loot to hold on to (quests / sidequests), per community guides.
const KEEP = {
  "Teleport Stone": "Not used by any recipe – and you want it for travel. Don't sell.",
  "Dewdrop Pebble": "Quest item – keep it for its quest (better reward).",
  "Great Serpentskin": "Quest item – keep it for its quest (better reward).",
  "Jaya Stick": "Quest item – keep it for its quest (better reward).",
  "Semclam Shell": "Quest item – keep it for its quest (better reward).",
  "Small Package": "Quest item – keep it for its quest (better reward).",
  "Nebralim": "Quest item – keep it for its quest (better reward).",
  "Valeblossom Dew": "Quest item – keep it for its quest (better reward).",
};

/* ---------- storage ---------- */
let S = load();
function load() {
  let st = { log: [], stars: [], backupAt: 0 };
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.log)) st = { stars: [], ...s }; }
  catch (e) {}
  st.del ||= []; st.starsAt ||= 0;
  for (const e of st.log) e.id ||= entryId(e);
  return st;
}
/* Every entry has a stable id so devices can merge logs; deletions are kept as tombstones. */
function entryId(e) {
  const str = [e.t, e.loot, e.q, e.r].join("|"); let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return e.ts.toString(36) + "-" + (h >>> 0).toString(36);
}
function save() { localStorage.setItem(KEY, JSON.stringify(S)); G = replay(S.log); if (window.syncSoon) syncSoon(); }
function removeEntries(ids) {
  const gone = new Set(ids); S.del = [...new Set([...S.del, ...ids])];
  S.log = S.log.filter(e => !gone.has(e.id)); save(); render();
}

/* ---------- replay ---------- */
let G = replay(S.log);
function replay(log) {
  const count = {}, unlocked = new Map(), bought = new Map(), unlockAt = new Map();
  const c = n => count[n] || 0;
  const avail = r => r.rep || !bought.has(r.id);
  const check = (i) => {
    const newly = [];
    for (const r of RECIPES) {
      if (unlocked.has(r.id) || !avail(r)) continue;
      if (r.ing.every(([n, a]) => c(n) >= a)) { unlocked.set(r.id, i); newly.push(r); }
    }
    return newly;
  };
  const effects = [];                  // per event: recipes it unlocked
  log.forEach((e, i) => {
    let newly = [];
    if (e.t === "sell") { count[e.loot] = c(e.loot) + e.q; newly = check(i); }
    else if (e.t === "buy") {
      const r = REC_BY[e.r]; if (!r) return;
      for (const [n] of r.ing) count[n] = 0;
      unlocked.delete(r.id); bought.set(r.id, (bought.get(r.id) || 0) + 1);
      newly = check(i);                // (only matters for recipes with no remaining needs)
    } else if (e.t === "seen") {
      const r = REC_BY[e.r]; if (!r) return;
      if (!unlocked.has(r.id) && avail(r)) { unlocked.set(r.id, i); newly = [r]; }
    }
    effects[i] = newly;
  });
  return { count, c, unlocked, bought, effects, avail };
}

/* ---------- analysis ---------- */
const isBought = r => !r.rep && G.bought.has(r.id);
const isReady = r => G.unlocked.has(r.id);
function progress(r) {                  // 0..1, capped per ingredient
  if (isReady(r) || isBought(r)) return 1;
  let have = 0, need = 0;
  for (const [n, a] of r.ing) { have += Math.min(G.c(n), a); need += a; }
  return need ? have / need : 0;
}
function missing(r) { return r.ing.filter(([n, a]) => G.c(n) < a).map(([n, a]) => [n, a - G.c(n)]); }

/* Advice for a loot: what selling it does right now. */
function advise(name) {
  const uses = USES[name] || [];
  const cnt = G.c(name);
  if (KEEP[name]) return { k: "keep", head: "Keep", text: KEEP[name], need: 0 };
  if (!uses.length) return { k: "safe", head: "Safe to sell", text: "No bazaar recipe uses it – it's just gil.", need: 0 };
  const open = uses.filter(r => !isBought(r));
  if (!open.length) return { k: "safe", head: "Safe to sell", text: "Every recipe that uses it is already bought.", need: 0 };
  const pending = open.filter(r => !isReady(r));
  const rep = open.filter(r => r.rep);
  if (!pending.length) {
    if (rep.length) return { k: "cycle", head: "Buy first, then sell more",
      text: `Its repeatable recipe is unlocked (${rep.map(r => r.n).join(", ")}). Buy it; extra sales now are wasted because buying resets the count.`, need: 0 };
    return { k: "safe", head: "Safe to sell (for gil)",
      text: `All its recipes are already unlocked. Extra sales only give gil – buying ${open.length > 1 ? "them" : "it"} resets the count anyway.`, need: 0 };
  }
  const maxAmt = Math.max(...pending.map(r => r.ing.find(i => i[0] === name)[1]));
  const need = Math.max(0, maxAmt - cnt);
  const names = pending.map(r => r.n);
  if (need === 0) return { k: "safe", head: "Count is enough",
    text: `Already ${cnt} sold – that covers ${names.join(", ")} (other loot still missing there). More sales are just gil.`, need: 0 };
  const repNote = pending.some(r => r.rep) ? " Repeatable recipe: sell one set per purchase – multiples don't stack." : "";
  return { k: "need", head: `Sell ${need} more`,
    text: `${need} more unlocks progress for ${names.join(", ")}. Selling beyond that is just gil.${repNote}`, need };
}

/* What buying r would cost other recipes (shared ingredients reset to 0). */
function buyImpact(r) {
  const out = [];
  for (const [n] of r.ing) {
    const cnt = G.c(n); if (!cnt) continue;
    for (const o of USES[n]) {
      if (o.id === r.id || isBought(o) || isReady(o)) continue;
      const a = o.ing.find(i => i[0] === n)[1];
      out.push({ o, n, cnt, a });
    }
  }
  return out;
}

/* ---------- search ---------- */
const norm = s => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
const IDX = [
  ...LOOT.map(l => ({ kind: "loot", key: l.n, hay: norm(l.n) })),
  ...RECIPES.map(r => ({ kind: "recipe", key: r.id, hay: norm(r.n), hay2: norm(r.c + " " + r.cat) })),
];
function score(hay, q) {
  if (!hay) return 0;
  if (hay === q) return 100;
  if (hay.startsWith(q)) return 80;
  if ((" " + hay).includes(" " + q)) return 60;
  if (hay.includes(q)) return 40;
  if (hay.replace(/ /g, "").includes(q.replace(/ /g, ""))) return 35;   // "wild snake" -> Wildsnake
  // initials / subsequence ("hgf" -> hell gate's flame)
  let i = 0; for (const ch of hay) if (ch === q[i]) i++;
  return i === q.length && q.length >= 3 ? 15 : 0;
}
function search(qs, filter) {
  const q = norm(qs); if (!q) return [];
  const res = [];
  for (const it of IDX) {
    if (filter === "loot" && it.kind !== "loot") continue;
    if (filter === "recipes" && it.kind !== "recipe") continue;
    if (filter === "places" && it.kind !== "zone") continue;
    if (filter === "enemies" && it.kind !== "enemy") continue;
    if (filter === "maps" && it.kind !== "zone" && it.kind !== "enemy") continue;
    const s = Math.max(score(it.hay, q), it.hay2 ? score(it.hay2, q) * 0.9 : 0);
    if (s) res.push([s + ({ loot: 25, recipe: 10, zone: 5 }[it.kind] || 0), it]);
  }
  return res.sort((a, b) => b[0] - a[0]).slice(0, 60).map(x => x[1]);
}

/* ---------- rendering helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const gil = n => n.toLocaleString("en-US") + " gil";
const starred = r => S.stars.includes(r.id);

function lootRow(name) {
  const l = LOOT_BY[name], a = advise(name), uses = (USES[name] || []).filter(r => !isBought(r));
  const sub = a.k === "need" ? `Sell ${a.need} more · ${uses.length} recipe${uses.length > 1 ? "s" : ""}`
    : uses.length ? `${a.head} · ${uses.length} recipe${uses.length > 1 ? "s" : ""}` : a.head;
  return `<button class="row" data-loot="${esc(name)}">
    <span class="dot bg-${a.k}"></span><span class="kind">${lootIcon(name)}</span>
    <span class="main"><div class="t">${esc(name)}</div><div class="s">${esc(sub)}</div></span>
    <span class="side">${l ? gil(l.p) : ""}<br><span class="count" title="sold">${G.c(name)}</span></span>
  </button>`;
}
function recipeRow(r) {
  const p = progress(r), ready = isReady(r), bought = isBought(r);
  const badges = (ready ? `<span class="badge b-ready">Ready</span>` : "")
    + (bought ? `<span class="badge b-bought">Bought</span>` : "")
    + (r.rep ? `<span class="badge b-rep">Repeat${G.bought.get(r.id) ? " · bought ×" + G.bought.get(r.id) : ""}</span>` : "")
    + (starred(r) ? `<span class="b-star">★</span>` : "");
  return `<button class="row" data-rec="${r.id}">
    <span class="kind">${icon(r.items[0][2])}</span>
    <span class="main"><div class="t">${esc(r.n)}${badges}</div><div class="s">${itemsHtml(r)}</div>
      ${bought ? "" : `<div class="bar ${p >= 1 ? "full" : ""}"><i style="width:${Math.round(p * 100)}%"></i></div>`}</span>
    <span class="side">${gil(r.cost)}</span>
  </button>`;
}
/* In-game equipment-type icons (Final Fantasy Wiki). */
const icon = (k, cls = "ico") => window.ICONS[k] ? `<img class="${cls}" src="${window.ICONS[k]}" alt="" referrerpolicy="no-referrer">` : "";
const itemsHtml = r => r.items.map(([n, q, k]) => `<span class="it">${icon(k, "ico sm")}${esc(n)}${q > 1 ? ` ×${q}` : ""}</span>`).join(", ");
const CAT_ICON = {};
for (const r of RECIPES) CAT_ICON[r.cat] ||= r.items[0][2];
CAT_ICON["Heavy Armor and Shields"] = "Armor";
const lootIcon = (n, cls) => icon(LOOT_BY[n]?.i || "Loot", cls);
function catIcon(c) { return icon(CAT_ICON[c]); }

/* ---------- maps: areas, zones, enemies, treasure ---------- */
const AREAS = window.AREAS || [], ENEMIES = window.ENEMIES || {};
const GUIDE = "https://steamcommunity.com/sharedfiles/filedetails/?id=1292596668";
const nkey = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const cleanEnemy = s => s.replace(/\[.*?\]/g, "").replace(/\s*\(.*?\)/g, "").trim();
const ENEMY_BY = {}; for (const k in ENEMIES) ENEMY_BY[nkey(k)] = k;
const IMG_BY = {}; for (const k in window.ENEMY_IMG) IMG_BY[nkey(k)] = window.ENEMY_IMG[k];
const enemyData = n => ENEMIES[ENEMY_BY[nkey(n)]] || null;
const enemyImg = n => IMG_BY[nkey(n)] || "";
const TREASURE = {};                    // item -> [{ai, zi, c, sp, da}]
AREAS.forEach((a, ai) => a.zones.forEach((z, zi) => z.ch.forEach(([c, sp, gp, g, it, da]) => {
  for (const n of it) (TREASURE[n] ||= []).push({ ai, zi, c, sp, da: false });
  for (const n of da) (TREASURE[n] ||= []).push({ ai, zi, c, sp, da: true });
})));
const DROPS = {};                       // nkey(enemy) -> [[loot, how]]
for (const l of LOOT) for (const [how, txt] of Object.entries(l.src)) if (how !== "reward")
  for (const p of txt.split(/[;,]\s*/)) { const e = cleanEnemy(p); if (e) (DROPS[nkey(e)] ||= []).push([l.n, how]); }
const HOW = { drop: "Drop", mono: "Monograph", steal: "Steal", poach: "Poach" };
const placeName = (ai, zi) => zi >= 0 ? `${AREAS[ai].zones[zi].n}` : AREAS[ai].n;
function whereShort(n) {
  const d = enemyData(n); if (!d) return "";
  const areas = [...new Set(d.l.map(([ai]) => AREAS[ai].n))];
  return areas.slice(0, 2).join(", ") + (areas.length > 2 ? "…" : "");
}
const RARE = window.RARE || [], RARE_BY = {}; for (const r of RARE) RARE_BY[nkey(r.n)] = r;
const rareOf = n => RARE_BY[nkey(n)] || null;
const huntEntries = n => S.log.filter(e => e.t === "hunt" && nkey(e.n) === nkey(n));
const isHunted = n => huntEntries(n).length > 0;
function toggleHunt(n) {
  if (isHunted(n)) { if (!confirm(`Unmark ${n} as hunted?`)) return; removeEntries(huntEntries(n).map(e => e.id)); }
  else { push({ t: "hunt", n }); toast(`Hunted ${n} ✓`); }
  if (!$("#sheet").hidden) showEnemy(n);
}
const stars = k => "☆".repeat(k);
function enemyCard(raw) {
  const n = cleanEnemy(raw), url = enemyImg(n), w = whereShort(n), rg = rareOf(n);
  return `<button class="enemy${rg ? " rare" : ""}${rg && isHunted(n) ? " hunted" : ""}" data-enemy="${esc(n)}">${rg ? `<em>${isHunted(n) ? "✓" : rg.tro ? "🏆" : "★"}</em>` : ""}
    ${url ? `<img src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="noimg">?</span>`}
    <span>${esc(raw.replace(/\[.*?\]/g, ""))}</span>${w ? `<small>${esc(w)}</small>` : ""}</button>`;
}
function enemyCards(text) { return `<div class="enemies">` + text.split(/[;,]\s*/).map(s => s.trim()).filter(Boolean).map(enemyCard).join("") + `</div>`; }
const itemLink = n => LOOT_BY[n] ? `<button class="lnk" data-loot="${esc(n)}">${esc(n)}</button>`
  : TREASURE[n] || ITEM_RECIPES[n] ? `<button class="lnk" data-item="${esc(n)}">${esc(n)}</button>` : esc(n);
const ITEM_RECIPES = {};                 // bazaar contents -> recipes
for (const r of RECIPES) for (const [n] of r.items) (ITEM_RECIPES[n] ||= []).push(r);
function placeRow(ai, zi, extra) {
  const a = AREAS[ai], z = zi >= 0 ? a.zones[zi] : null;
  const sub = z ? a.n : `${a.zones.length} zones · ${a.zones.reduce((s, z) => s + z.ch.length, 0)} chests`;
  return `<button class="row" data-zone="${ai}:${zi}"><span class="kind">🗺️</span>
    <span class="main"><div class="t">${esc(z ? z.n : a.n)}</div><div class="s">${esc(extra || sub)}</div></span>
    <span class="side">${z && z.img ? "map" : ""}</span></button>`;
}
function treasurePlaces(n, max = 99) {
  const list = TREASURE[n] || [];
  const rows = list.slice(0, max).map(p => placeRow(p.ai, p.zi, `${AREAS[p.ai].n} · chest #${p.c} · ${p.sp} spawn${p.da ? " · 💎 Diamond Armlet only" : ""}`)).join("");
  return rows + (list.length > max ? `<button class="lnk more" data-item="${esc(n)}">+${list.length - max} more…</button>` : "");
}
function chestHtml([c, sp, gp, g, it, da]) {
  const gil = g ? `${gp} gil (${esc(g)})` : "";
  return `<div class="chest"><div class="ch-h"><b>#${esc(c)}</b><span>${esc(sp)} spawn</span>${gil ? `<span>${gil}</span>` : ""}</div>
    ${it.length ? `<div>${it.map(itemLink).join(" · ")}</div>` : (g ? "" : `<div class="dim">—</div>`)}
    ${da.length ? `<div class="da">💎 ${da.map(itemLink).join(" · ")}</div>` : ""}</div>`;
}
const mapImg = u => `<button class="mapimg" data-pic="${u}"><img src="${u}" alt="Map" loading="lazy" referrerpolicy="no-referrer"></button>`;
const gallery = us => `<div class="gallery">${us.map(u => `<button data-pic="${u}"><img src="${u}" alt="Map" loading="lazy" referrerpolicy="no-referrer"></button>`).join("")}</div>`;
/* Full-screen map viewer: swipe (or ‹ ›) through every map of the same area. */
function areaPics(u) {
  for (const a of AREAS) {
    const list = [...a.zones.filter(z => z.img).map(z => [z.img, z.n]), ...(a.gal || []).map((g, i) => [g, `${a.n} map ${i + 1}`])];
    if (list.some(([x]) => x === u)) return { area: a.n, list };
  }
  return { area: "", list: [[u, ""]] };
}
function showPic(u) {
  document.getElementById("viewer")?.remove();
  const { area, list } = areaPics(u);
  let i = Math.max(0, list.findIndex(([x]) => x === u)), z = 1;
  const v = document.createElement("div"); v.id = "viewer";
  v.innerHTML = `<div class="vcap"></div><div class="vscroll"><img alt="Map" referrerpolicy="no-referrer"></div>
    <div class="vbar"><button data-prev>‹</button><button data-zoom>🔍 Zoom</button><button data-vclose>✕ Close</button><button data-next>›</button></div>`;
  document.body.appendChild(v);
  const img = v.querySelector("img"), sc = v.querySelector(".vscroll");
  const show = () => {
    z = 1; img.style.width = "100%"; img.src = list[i][0]; sc.scrollTo(0, 0);
    v.querySelector(".vcap").textContent = `${list[i][1]}${area && list.length > 1 ? `  ·  ${i + 1}/${list.length}` : ""}`;
    v.querySelector("[data-zoom]").textContent = "🔍 Zoom";
    v.querySelector("[data-prev]").disabled = i === 0; v.querySelector("[data-next]").disabled = i === list.length - 1;
    for (const k of [i - 1, i + 1]) if (list[k]) new Image().src = list[k][0];       // preload neighbours
  };
  const go = d => { const n = i + d; if (n >= 0 && n < list.length) { i = n; show(); } };
  v.onclick = e => {
    if (e.target.closest("[data-vclose]")) return v.remove();
    if (e.target.closest("[data-prev]")) return go(-1);
    if (e.target.closest("[data-next]")) return go(1);
    if (e.target.closest("[data-zoom]") || e.target === img) {
      z = z >= 3 ? 1 : z + 1; img.style.width = z * 100 + "%";
      v.querySelector("[data-zoom]").textContent = z >= 3 ? "🔍 Fit" : "🔍 Zoom";
    }
  };
  let x0 = null, y0 = 0;
  sc.addEventListener("touchstart", e => { if (z === 1 && e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } else x0 = null; }, { passive: true });
  sc.addEventListener("touchend", e => {
    if (x0 === null) return; const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  });
  v.tabIndex = -1; v.focus();
  v.addEventListener("keydown", e => { if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); else if (e.key === "Escape") { e.stopPropagation(); v.remove(); } });
  show();
}
/* One page per area: every zone with its map, enemies and treasure. Opening a zone jumps to it. */
function showArea(ai, focus = -1) {
  const a = AREAS[ai];
  const chests = a.zones.reduce((s, z) => s + z.ch.length, 0);
  let h = `<h3>🗺️ ${esc(a.n)}</h3><div class="sub">${a.zones.length} zones · ${chests} chests</div>`;
  if (a.zones.length > 1) h += `<div class="zjump">${a.zones.map((z, zi) => `<button data-jump="${zi}" class="${zi === focus ? "on" : ""}">${esc(z.n)}</button>`).join("")}</div>`;
  if (a.gal && a.gal.length) h += `<p class="hint">Area maps (tap to zoom):</p>` + gallery(a.gal);
  h += a.zones.map((z, zi) => `<section class="zone" id="zone-${zi}"><h2 class="zname">${esc(z.n)}
      <span class="rg">${[z.ch.length && `${z.ch.length} chests`, z.en.length && `${z.en.length} enemies`].filter(Boolean).join(" · ")}</span></h2>
    ${z.img ? mapImg(z.img) : ""}
    ${z.en.length ? `<div class="enemies">${z.en.map(enemyCard).join("")}</div>` : ""}
    ${z.ch.length ? `<details class="treasure"${zi === focus ? " open" : ""}><summary>💰 Treasure – ${z.ch.length} chest${z.ch.length > 1 ? "s" : ""}</summary>
      <p class="hint">Chest # matches the map. 💎 = only with the Diamond Armlet equipped.</p>${z.ch.map(chestHtml).join("")}</details>` : ""}
    ${!z.en.length && !z.ch.length && !z.img ? `<p class="hint">No map, enemy or treasure data for this zone.</p>` : ""}</section>`).join("");
  if (a.en.length) h += `<h2>Also in this area</h2><div class="enemies">${a.en.map(enemyCard).join("")}</div>`;
  openSheet(h); $("#sheet").onclick = null;
  if (focus >= 0) {
    // maps above the zone load after the jump and push it down: keep it in place until the user scrolls
    let user = false; const sh = $("#sheet"), stop = () => user = true;
    for (const ev of ["touchstart", "wheel", "pointerdown", "keydown"]) sh.addEventListener(ev, stop, { once: true });
    for (let k = 0; k < focus; k++) document.querySelectorAll(`#zone-${k} img`).forEach(im => {
      im.loading = "eager"; im.addEventListener("load", () => { if (!user) jumpZone(focus); });
    });
    jumpZone(focus);
  }
}
function jumpZone(zi) {
  const sh = $("#sheet"), el = $("#zone-" + zi); if (!el) return;
  const top = el.getBoundingClientRect().top - sh.getBoundingClientRect().top + sh.scrollTop - ($(".zjump") ? $(".zjump").offsetHeight + 50 : 50);
  sh.scrollTo({ top, behavior: "auto" });
  document.querySelectorAll(".zjump button").forEach(b => b.classList.toggle("on", +b.dataset.jump === zi));
  const on = document.querySelector(".zjump button.on"); if (on) on.scrollIntoView({ inline: "center", block: "nearest" });
}
const showZone = (ai, zi) => showArea(ai, zi);
function showEnemy(n) {
  const d = enemyData(n), url = enemyImg(n), drops = DROPS[nkey(n)] || [];
  const rg = rareOf(n);
  let h = `<div class="enemyTop">${url ? `<img src="${url}" alt="" referrerpolicy="no-referrer">` : ""}<div><h3>${esc(n)}</h3>
    ${rg ? `<div class="sub">Rare game #${rg.num} · ${stars(rg.rk)}${rg.tro ? ` · 🏆 ${esc(rg.tro)}` : ""}</div>` : ""}</div></div>`;
  if (rg) {
    const hu = huntEntries(n)[0];
    h += `<div class="rarebox"><p><b>How it appears:</b> ${esc(rg.req)}</p>${rg.it ? `<p><b>Notable loot:</b> ${esc(rg.it)}</p>` : ""}
      ${rg.tro ? `<p class="hint">🏆 Trophy rare game: it only spawns once you've accepted the Hunt Club sidequest.</p>` : ""}</div>
      <div class="actions"><button class="btn ${hu ? "" : "primary"}" data-hunt="${esc(n)}">${hu ? `✓ Hunted ${new Date(hu.ts).toLocaleDateString()} – undo` : "🎯 Mark as hunted"}</button></div>`;
  }
  const sp = d && d.sp;
  if (sp && (sp.s.length || sp.d.length || sp.p.length)) {
    for (const [k, title] of [["s", "🫳 Steal"], ["d", "💀 Drop"], ["p", "🎯 Poach"]]) {
      const list = sp[k]; if (!list.length) continue;
      h += `<h2>${title}${k === "d" ? ` <span class="rg">base rates</span>` : ""}</h2><div class="spoils">` + list.map(([pct, n]) => spoilRow(pct, n)).join("") + `</div>`;
    }
  } else if (drops.length) {
    const by = {}; for (const [l, how] of drops) (by[l] ||= []).push(HOW[how]);
    h += `<h2>Loot</h2>` + Object.entries(by).map(([l, hs]) => lootRow(l).replace('<div class="s">', `<div class="s">${hs.join(", ")} · `)).join("");
  }
  const locs = rg && rg.l.length ? rg.l : d ? d.l : [];
  if (locs.length) {
    h += `<h2>Where it spawns</h2>` + locs.map(([ai, zi]) => placeRow(ai, zi, zi >= 0 ? AREAS[ai].n : "whole area")).join("");
    const pic = locs.map(([ai, zi]) => zi >= 0 && AREAS[ai].zones[zi].img).find(Boolean);
    if (pic) h += mapImg(pic);
  }
  else h += `<p class="hint">No location data for this enemy.</p>`;
  h += `<div class="actions"><a class="btn" href="https://finalfantasy.fandom.com/wiki/${encodeURIComponent((d && d.p) || n)}" target="_blank" rel="noopener">Wiki page</a></div>`;
  openSheet(h); $("#sheet").onclick = null;
}
function spoilRow(pct, n) {
  if (LOOT_BY[n]) {
    const a = advise(n);
    const sub = a.k === "need" ? `sell ${a.need} more` : a.head.toLowerCase();
    return `<button class="spoil" data-loot="${esc(n)}"><span class="pct">${esc(pct)}</span><span class="dot bg-${a.k}"></span>${lootIcon(n, "sm")}
      <span class="sn">${esc(n)}</span><span class="sv">${esc(sub)}</span></button>`;
  }
  const link = TREASURE[n] || ITEM_RECIPES[n];
  return `<${link ? `button data-item="${esc(n)}"` : "div"} class="spoil"><span class="pct">${esc(pct)}</span><span class="dot"></span>
    <span class="sn">${esc(n)}</span><span class="sv">${ITEM_RECIPES[n] ? "also in Bazaar" : ""}</span></${link ? "button" : "div"}>`;
}
function showItem(n) {
  if (LOOT_BY[n]) return showLoot(n);
  const recs = ITEM_RECIPES[n] || [], places = TREASURE[n] || [];
  let h = `<h3>${esc(n)}</h3><div class="sub">${places.length} chest${places.length === 1 ? "" : "s"}${recs.length ? ` · in the Bazaar` : ""}</div>`;
  if (recs.length) h += `<h2>Bazaar</h2>` + recs.map(recipeRow).join("");
  if (places.length) h += `<h2>Found in treasure</h2>` + treasurePlaces(n);
  openSheet(h); $("#sheet").onclick = null;
}
// clicks inside any sheet that open another page
$("#sheet").addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t || t.classList.contains("close")) return;
  if (t.dataset.pic) showPic(t.dataset.pic);
  else if (t.dataset.jump) jumpZone(+t.dataset.jump);
  else if (t.dataset.hunt) toggleHunt(t.dataset.hunt);
  else if (t.dataset.enemy) showEnemy(t.dataset.enemy);
  else if (t.dataset.zone) { const [ai, zi] = t.dataset.zone.split(":").map(Number); showZone(ai, zi); }
  else if (t.dataset.item) showItem(t.dataset.item);
  else if (t.dataset.loot) showLoot(t.dataset.loot);
  else if (t.dataset.rec) showRecipe(t.dataset.rec);
});
AREAS.forEach((a, ai) => {
  IDX.push({ kind: "zone", key: ai + ":-1", hay: norm(a.n) });
  a.zones.forEach((z, zi) => IDX.push({ kind: "zone", key: ai + ":" + zi, hay: norm(z.n), hay2: norm(a.n) }));
});
for (const k of new Set([...Object.keys(ENEMIES), ...Object.keys(window.ENEMY_IMG)])) IDX.push({ kind: "enemy", key: k, hay: norm(k) });
for (const k of new Set([...Object.keys(TREASURE), ...Object.keys(ITEM_RECIPES)])) if (!LOOT_BY[k]) IDX.push({ kind: "item", key: k, hay: norm(k) });
function enemyRow(n) {
  const url = enemyImg(n);
  return `<button class="row" data-enemy="${esc(n)}"><span class="kind">${url ? `<img class="ico round" src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "👾"}</span>
    <span class="main"><div class="t">${esc(n)}${rareOf(n) ? ` <span class="rg">${isHunted(n) ? "✓ hunted" : rareOf(n).tro ? "🏆 trophy" : "★ rare"}</span>` : ""}</div><div class="s">${esc(whereShort(n) || "enemy")}</div></span></button>`;
}
function itemRow(n) {
  const p = (TREASURE[n] || []).length, r = (ITEM_RECIPES[n] || []).length;
  return `<button class="row" data-item="${esc(n)}"><span class="kind">📦</span><span class="main"><div class="t">${esc(n)}</div>
    <div class="s">${[p && `${p} chest${p > 1 ? "s" : ""}`, r && "Bazaar"].filter(Boolean).join(" · ")}</div></span></button>`;
}
function resultRow(it) {
  if (it.kind === "loot") return lootRow(it.key);
  if (it.kind === "recipe") return recipeRow(REC_BY[it.key]);
  if (it.kind === "zone") { const [ai, zi] = it.key.split(":").map(Number); return placeRow(ai, zi); }
  if (it.kind === "enemy") return enemyRow(it.key);
  return itemRow(it.key);
}
/* ---------- story progress: guessed from your own records, so Hunts can say what's out there now ---------- */
// Stage at which each area first opens up (story order, from the wiki's story summary + world layout).
const STAGES = [
  ["", []],
  ["Rabanastre and the Dalmasca deserts", ["Rabanastre", "Lowtown", "Dalmasca Estersand", "Dalmasca Westersand", "Giza Plains (Dry)"]],
  ["Royal Palace and Garamsythe Waterway", ["Royal Palace of Rabanastre", "Garamsythe Waterway"]],
  ["Nalbina Dungeons and Barheim Passage", ["Nalbina Dungeons", "Nalbina Fortress", "Barheim Passage"]],
  ["Bhujerba and Lhusu Mines", ["Bhujerba", "Lhusu Mines", "Skyferry"]],
  ["Leviathan", ["Dreadnought Leviathan"]],
  ["The sandseas and Tomb of Raithwall", ["Nalbina Town", "Ogir-Yensa Sandsea", "Nam-Yensa Sandsea", "Tomb of Raithwall"]],
  ["Shiva and Giza in the rains", ["Light Cruiser Shiva", "Giza Plains (Rains)"]],
  ["Ozmone, Jahara, Golmore and Eruyt", ["Ozmone Plain", "Jahara", "Golmore Jungle", "Eruyt Village"]],
  ["Henne Mines, Paramina Rift and Mt Bur-Omisace", ["Henne Mines", "Paramina Rift", "Mt Bur-Omisace", "Stilshrine of Miriam", "Zertinan Caverns"]],
  ["Mosphoran Highwaste to Archades and Draklor", ["Mosphoran Highwaste", "The Salikawood", "Phon Coast", "Tchita Uplands", "Sochen Cave Palace", "Old Archades", "Archades", "Draklor Laboratory"]],
  ["Balfonheim, the Feywood and the Great Crystal", ["Balfonheim Port", "Cerobi Steppe", "The Feywood", "Ancient City of Giruvegan", "The Great Crystal", "Nabreus Deadlands"]],
  ["Ridorana and the Pharos", ["Ridorana Cataract", "Pharos at Ridorana", "Necrohol of Nabudis"]],
  ["Endgame", ["Pharos – Subterra", "Pharos - Subterra", "Sky Fortress Bahamut"]],
];
const HUNT_CLUB = 10;                   // Hunt Club opens after the Draklor Laboratory events
const AREA_STAGE = AREAS.map(a => { const k = nkey(a.n); const i = STAGES.findIndex(([, l]) => l.some(n => nkey(n) === k)); return i > 0 ? i : 13; });
const LOOT_AREAS = {};                  // loot -> Set(area index) of the enemies that give it
for (const ek in DROPS) { const d = enemyData(ENEMY_BY[ek] || ek); if (!d) continue;
  for (const [loot] of DROPS[ek]) for (const [ai] of d.l) (LOOT_AREAS[loot] ||= new Set()).add(ai); }
function progress() {
  const why = [], seen = new Set();     // seen = areas you've certainly been to
  let auto = 0;
  const bump = (st, txt) => { if (st > auto) { auto = st; why.length = 0; } if (st === auto && why.length < 3 && !why.includes(txt)) why.push(txt); };
  for (const e of S.log) {
    if (e.t === "sell" && LOOT_AREAS[e.loot]) {
      const as = [...LOOT_AREAS[e.loot]];
      if (as.length === 1) seen.add(as[0]);
      bump(Math.min(...as.map(ai => AREA_STAGE[ai])), e.loot);
    } else if (e.t === "hunt") {
      const r = rareOf(e.n); if (!r) continue;
      for (const [ai] of r.l) seen.add(ai);
      bump(Math.min(...r.l.map(([ai]) => AREA_STAGE[ai])), e.n);
    }
  }
  for (const ai of seen) if (AREA_STAGE[ai] > auto) auto = AREA_STAGE[ai];
  const set = [...S.log].reverse().find(e => e.t === "prog");
  const stage = set ? set.s : Math.max(auto, 1);
  const club = stage >= HUNT_CLUB || RARE.some(r => r.tro && isHunted(r.n));
  return { stage, auto, manual: !!set, why, seen, club };
}
const rareStage = r => Math.max(Math.min(...r.l.map(([ai]) => AREA_STAGE[ai])), /during the Rains/i.test(r.req) ? 7 : 0);
function outThere(P) {
  return RARE.filter(r => !isHunted(r.n) && (!r.tro || P.club) && rareStage(r) <= P.stage)
    .map(r => ({ r, been: r.l.some(([ai]) => P.seen.has(ai)), st: rareStage(r) }))
    .sort((a, b) => b.been - a.been || a.st - b.st || a.r.num - b.r.num);
}
function showProgress() {
  const P = progress();
  openSheet(`<h3>Where are you in the story?</h3>
    <div class="sub">${P.manual ? "Set by you." : `Guessed from ${P.why.length ? esc(P.why.join(", ")) : "nothing yet"} – no need to set it.`}</div>
    <p class="hint">Pick the furthest part you've reached. Hunts then lists rare game whose areas are open by then. Anything you sell or hunt later moves the guess forward automatically.</p>
    <div class="spoils">${STAGES.slice(1).map(([lbl], i) => `<button class="spoil${i + 1 === P.stage ? " on" : ""}" data-stage="${i + 1}"><span class="pct">${i + 1 === P.stage ? "✓" : i + 1}</span><span class="sn">${esc(lbl)}${i + 1 === HUNT_CLUB ? " · Hunt Club opens" : ""}</span></button>`).join("")}</div>
    ${P.manual ? `<div class="actions"><button class="btn" data-stage="auto">Go back to automatic</button></div>` : ""}`);
  $("#sheet").onclick = ev => {
    const t = ev.target.closest("[data-stage]"); if (!t) return;
    removeEntries(S.log.filter(e => e.t === "prog").map(e => e.id));
    if (t.dataset.stage !== "auto") push({ t: "prog", s: +t.dataset.stage }); else save();
    closeSheet(); render();
  };
}
let huntFilter = "todo";
function renderHunts() {
  const el = $("#view-hunts"), q = norm($("#hq") ? $("#hq").value : "");
  const done = RARE.filter(r => isHunted(r.n)).length, tro = RARE.filter(r => r.tro), troDone = tro.filter(r => isHunted(r.n)).length;
  let list = RARE.filter(r => huntFilter === "all" || (huntFilter === "todo" && !isHunted(r.n)) || (huntFilter === "done" && isHunted(r.n)) || (huntFilter === "trophy" && r.tro));
  if (q) list = list.filter(r => norm(r.n + " " + r.loc).includes(q));
  const rows = list.map(r => {
    const url = enemyImg(r.n), h = isHunted(r.n);
    return `<button class="row${h ? " done" : ""}" data-enemy="${esc(r.n)}"><span class="kind">${url ? `<img class="ico round" src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "👾"}</span>
      <span class="main"><div class="t">${h ? "✓ " : ""}#${r.num} ${esc(r.n)} <span class="rg">${stars(r.rk)}${r.tro ? " 🏆" : ""}</span></div>
      <div class="s">${esc(r.loc)}</div></span></button>`;
  }).join("");
  const keepQ = $("#hq") ? $("#hq").value : "";
  const P = progress(), now = huntFilter === "todo" && !q ? outThere(P) : [];
  const nowRows = now.map(({ r, been }) => { const url = enemyImg(r.n);
    return `<button class="row" data-enemy="${esc(r.n)}"><span class="kind">${url ? `<img class="ico round" src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "👾"}</span>
      <span class="main"><div class="t">${esc(r.n)} <span class="rg">${stars(r.rk)}${r.tro ? " 🏆" : ""}</span></div>
      <div class="s">${been ? "✓ been there · " : ""}${esc(r.loc)}</div><div class="s req">${esc(r.req)}</div></span></button>`; }).join("");
  const nowBox = huntFilter === "todo" && !q ? `<div class="now"><h2>Probably out there now</h2>
    <button class="progline" data-prog="1"><span>Story: <b>${esc(STAGES[P.stage][0])}</b>${P.manual ? "" : ` <small>· guessed from ${P.why.length ? esc(P.why.join(", ")) : "your records"}</small>`}</span><span class="lnk">Change</span></button>
    ${nowRows || `<p class="hint">Every rare game in the areas you've reached is hunted. Nice.</p>`}
    ${P.club ? "" : `<p class="hint">🏆 Trophy game shows up here once you reach Draklor Laboratory and join the Hunt Club at Phon Coast.</p>`}</div>
    <h2>All rare game not hunted yet</h2>` : "";
  el.innerHTML = `<p class="hint"><b>${done}/${RARE.length}</b> rare game hunted · 🏆 <b>${troDone}/${tro.length}</b> trophy game</p>
    <div class="chips" id="huntChips">${[["todo", "Not hunted"], ["all", "All"], ["trophy", "🏆 Trophy"], ["done", "✓ Hunted"]].map(([k, l]) => `<button data-hf="${k}" class="${huntFilter === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <input id="hq" type="search" placeholder="Filter by name or place…" autocomplete="off" spellcheck="false" value="${esc(keepQ)}">
    ${nowBox}${rows || `<p class="hint">Nothing here.</p>`}
    <p class="hint">Tap one to see how it appears, its zone map, and to mark it hunted. ★ = rare game, 🏆 = trophy rare game (Hunt Club sidequest). Data: Final Fantasy Wiki.</p>`;
  const hq = $("#hq"); hq.oninput = () => { const pos = hq.selectionStart; renderHunts(); const n = $("#hq"); n.focus(); n.setSelectionRange(pos, pos); };
}
function renderMaps() {
  const q = norm($("#mq").value), el = $("#mapsList");
  if (q) {
    const res = search($("#mq").value, "maps");
    el.innerHTML = res.length ? res.map(resultRow).join("") : `<p class="hint">No area, zone or enemy matches.</p>`;
    return;
  }
  el.innerHTML = AREAS.map((a, ai) => [a, ai]).sort((x, y) => x[0].n.localeCompare(y[0].n)).map(([a, ai]) => placeRow(ai, -1)).join("") +
    `<p class="hint">Treasure and enemy data: Final Fantasy Wiki. Map pictures: “Maps and Chests Guide” by Tirpitz721 on Steam (opens the guide's picture).</p>`;
}

/* ---------- views ---------- */
let view = "find", filter = "all";
function render() {
  const ready = RECIPES.filter(isReady);
  const rb = $("#readyBadge"); rb.hidden = !ready.length; rb.textContent = ready.length;
  if (view === "find") renderFind(); else if (view === "bazaar") renderBazaar(); else if (view === "maps") renderMaps(); else if (view === "hunts") renderHunts(); else renderLog();
}

function renderFind() {
  const q = $("#q").value;
  const el = $("#view-find");
  if (norm(q)) {
    const res = search(q, filter);
    el.innerHTML = res.length
      ? res.map(resultRow).join("")
      : `<p class="hint">Nothing matches “${esc(q)}”.</p>`;
    return;
  }
  // Home: ready to buy, goals, recent loot
  let h = "";
  const ready = RECIPES.filter(isReady);
  if (ready.length) h += `<h2>Ready in the bazaar</h2>` + ready.map(recipeRow).join("");
  const goals = RECIPES.filter(r => starred(r) && !isBought(r) && !isReady(r));
  if (goals.length) {
    h += `<h2>★ Goals – loot still needed</h2>` + goals.map(recipeRow).join("");
    const need = {};
    for (const r of goals) for (const [n, m] of missing(r)) need[n] = Math.max(need[n] || 0, m);
    h += `<div class="box">` + Object.entries(need).map(([n, m]) =>
      `<button class="ing" data-loot="${esc(n)}"><span class="nm">${lootIcon(n, "ico sm")}${esc(n)}</span><span class="am">need ${m}</span></button>`).join("") + `</div>`;
  }
  const recent = [...new Set(S.log.filter(e => e.t === "sell").map(e => e.loot).reverse())].slice(0, 8);
  if (recent.length) h += `<h2>Recently sold</h2>` + recent.map(lootRow).join("");
  if (!h) h = `<p class="hint">Type a loot name (e.g. <i>wolf pelt</i>), a bazaar item, or what it gives (e.g. <i>tournesol</i>).<br><br>
    Tap a loot to log a sale and see which recipes it feeds. Tap ★ on recipes you want, and they'll show up here with the loot you still need.</p>`;
  el.innerHTML = h;
}

function renderBazaar() {
  const el = $("#view-bazaar");
  const ready = RECIPES.filter(isReady);
  const bought = RECIPES.filter(r => G.bought.has(r.id));
  const total = RECIPES.filter(r => !r.rep).length, boughtOnce = bought.filter(r => !r.rep).length;
  let h = `<p class="hint">Listed ${ready.length} · Bought ${boughtOnce}/${total} one-time items${bought.some(r => r.rep) ? " (+ repeatables)" : ""}</p>`;
  h += `<h2>Listed in the Bazaar – ready to buy (${ready.length})</h2>` + (ready.length ? ready.map(recipeRow).join("") : `<p class="hint">Nothing listed yet.</p>`);
  const close = RECIPES.filter(r => !isReady(r) && !isBought(r) && progress(r) > 0).sort((a, b) => progress(b) - progress(a));
  if (close.length) h += `<h2>In progress</h2>` + close.map(recipeRow).join("");
  if (bought.length) h += `<details class="cat"><summary><span>✅ Bought</span><span>${bought.length}</span></summary>${bought.map(recipeRow).join("")}</details>`;
  const cats = {};
  for (const r of RECIPES) (cats[r.cat] ||= []).push(r);
  h += `<h2>All recipes by type</h2>`;
  for (const [c, rs] of Object.entries(cats)) {
    const done = rs.filter(isBought).length;
    h += `<details class="cat"><summary><span>${catIcon(c)} ${esc(c)}</span><span>${done}/${rs.length}</span></summary>${rs.map(recipeRow).join("")}</details>`;
  }
  el.innerHTML = h;
}

function renderLog() {
  const el = $("#view-log");
  const sold = S.log.filter(e => e.t === "sell").reduce((a, e) => a + e.q, 0);
  const gilMade = S.log.filter(e => e.t === "sell").reduce((a, e) => a + (LOOT_BY[e.loot]?.p || 0) * e.q, 0);
  let h = `<p class="hint">${S.log.length} entries · ${sold} loot sold · ≈${gil(gilMade)} earned.<br>Remove an entry with ✕ – everything is recomputed.</p>`;
  if (!S.backupAt || Date.now() - S.backupAt > 3 * 864e5) h += `<div class="warn">Data lives in this browser only. Export a backup now and then (☰ menu).</div>`;
  h += S.log.map((e, i) => [e, i]).reverse().map(([e, i]) => {
    const when = new Date(e.ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    let txt;
    if (e.t === "sell") txt = `Sold <b>${e.q}× ${esc(e.loot)}</b>`;
    else if (e.t === "buy") txt = `Bought <b>${esc(REC_BY[e.r]?.n || e.r)}</b> (${esc(REC_BY[e.r]?.c || "")})`;
    else if (e.t === "hunt") txt = `Hunted <b>${esc(e.n)}</b> 🎯`;
    else if (e.t === "prog") txt = `Story progress set: <b>${esc((STAGES[e.s] || [""])[0])}</b>`;
    else txt = `Seen in bazaar: <b>${esc(REC_BY[e.r]?.n || e.r)}</b>`;
    const fx = G.effects[i] || [];
    const extra = fx.length ? `<div class="s c-safe">Unlocked: ${fx.map(r => esc(r.n)).join(", ")}</div>` : "";
    return `<div class="log"><span class="main">${txt}<div class="s">${when}</div>${extra}</span><button class="x" data-del="${i}" aria-label="Delete">✕</button></div>`;
  }).join("");
  el.innerHTML = h;
}

/* ---------- sheets ---------- */
/* A sheet adds one history entry, so the phone's Back button / swipe-back closes it. */
let sheetOpen = false;
function openSheet(html) {
  $("#toast").hidden = true;
  $("#sheet").innerHTML = `<div class="sheetTop"><div class="grab"></div><button class="close" aria-label="Close">✕</button></div>` + html;
  $("#sheet").hidden = false; $("#sheetBack").hidden = false; $("#sheet").scrollTop = 0;
  if (!sheetOpen) { sheetOpen = true; history.pushState({ sheet: 1 }, ""); }
}
function hideSheet() { sheetOpen = false; $("#sheet").hidden = true; $("#sheetBack").hidden = true; }
function closeSheet() {
  if (!sheetOpen) return;
  if (history.state && history.state.sheet) history.back(); else hideSheet();
}
window.addEventListener("popstate", () => { if (sheetOpen) hideSheet(); });
$("#sheet").addEventListener("click", e => { if (e.target.closest(".close")) { e.stopPropagation(); closeSheet(); } }, true);

function showLoot(name) {
  const l = LOOT_BY[name] || { n: name, p: 0, src: {} };
  const a = advise(name);
  const uses = USES[name] || [];
  const sug = a.need || 1;
  const quick = [...new Set([1, 2, 3, 5, 10, a.need].filter(Boolean))].sort((x, y) => x - y);
  const srcNames = { drop: "Drop", mono: "Monograph drop", steal: "Steal", poach: "Poach", reward: "Reward" };
  let h = `<h3>${lootIcon(name)} ${esc(name)}</h3><div class="sub">Sells for ${gil(l.p)} · sold so far: <span class="count">${G.c(name)}</span></div>
    <div class="advice ${a.k}"><b class="c-${a.k}">${esc(a.head)}</b>${esc(a.text)}</div>
    <div class="seller"><button class="step" data-step="-1">−</button><input class="qty" id="qty" type="number" inputmode="numeric" min="1" max="99" value="${sug}">
      <button class="step" data-step="1">+</button><button class="go" id="sellGo">Sell</button></div>
    <div class="quick">${quick.map(n => `<button data-setq="${n}" class="${n === a.need ? "sug" : ""}">${n}${n === a.need ? " (need)" : ""}</button>`).join("")}</div>`;
  if (uses.length) {
    h += `<h2>Used in ${uses.length} recipe${uses.length > 1 ? "s" : ""}</h2>`;
    h += uses.map(r => {
      const amt = r.ing.find(i => i[0] === name)[1];
      return recipeRow(r).replace('<span class="side">', `<span class="side"><b class="${G.c(name) >= amt || isReady(r) ? "c-safe" : "c-need"}">${Math.min(G.c(name), amt)}/${amt}</b><br>`);
    }).join("");
  }
  const src = Object.entries(l.src || {});
  if (src.length) h += `<h2>Where to get it</h2>` + src.map(([k, v]) =>
    k === "reward" ? `<p class="src"><b>${srcNames[k]}:</b> ${esc(v)}</p>` : `<p class="src"><b>${srcNames[k]}</b></p>${enemyCards(v)}`).join("");
  if (TREASURE[name]) h += `<h2>Found in treasure (${TREASURE[name].length})</h2>` + treasurePlaces(name, 8);
  openSheet(h);
  const qty = $("#qty");
  $("#sheet").onclick = ev => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.dataset.step) qty.value = Math.max(1, Math.min(99, (+qty.value || 0) + +t.dataset.step));
    else if (t.dataset.setq) qty.value = t.dataset.setq;
    else if (t.id === "sellGo") sell(name, Math.max(1, Math.min(99, +qty.value || 1)));
  };
}

function showRecipe(id) {
  const r = REC_BY[id];
  const ready = isReady(r), bought = isBought(r);
  const status = bought ? `<span class="badge b-bought">Bought</span>` : ready ? `<span class="badge b-ready">Ready to buy</span>` : "";
  let h = `<h3>${esc(r.n)}${status}</h3><div class="sub">${esc(r.cat)} · ${gil(r.cost)}${r.rep ? ` · <span class="badge b-rep">Repeatable</span>` : ""}</div>
    <div class="gives">${r.items.map(([n, q, k]) => `<div>${icon(k)}<b>${esc(n)}</b>${q > 1 ? ` ×${q}` : ""}${TREASURE[n] ? ` <button class="lnk small" data-item="${esc(n)}">· also in ${TREASURE[n].length} chest${TREASURE[n].length > 1 ? "s" : ""}</button>` : ""}</div>`).join("")}</div>`;
  h += `<div class="box">` + r.ing.map(([n, a]) => {
    const c = G.c(n), ok = c >= a || ready;
    return `<button class="ing" data-loot="${esc(n)}"><span class="nm">${lootIcon(n, "ico sm")}${esc(n)}</span><span class="am ${ok ? "ok" : ""}">${ready ? "✓" : `${Math.min(c, a)}/${a}`}</span></button>`;
  }).join("") + `</div>`;
  if (!ready && !bought) {
    const m = missing(r);
    h += `<p class="hint">To unlock, sell: ${m.map(([n, k]) => `<b>${k}× ${esc(n)}</b>`).join(", ")}. Then leave the sell menu and open the Bazaar.</p>`;
  }
  // shared-loot advice
  const shared = new Map();
  for (const [n] of r.ing) for (const o of USES[n]) if (o.id !== r.id && !isBought(o)) shared.set(o.id, o);
  if (shared.size && !bought) {
    h += `<h2>Shares loot with</h2>` + [...shared.values()].map(recipeRow).join("");
    h += `<p class="hint">Shared loot counts for <i>all</i> of these at once – unlock the ones you want <i>before</i> buying any, because buying resets the shared counts to 0.</p>`;
  }
  h += `<div class="actions">
    <button class="btn" id="starBtn">${starred(r) ? "★ Goal" : "☆ Set as goal"}</button>
    ${ready ? `<button class="btn primary" id="buyBtn">I bought it</button>` : ""}
    ${!ready && !bought ? `<button class="btn" id="seenBtn">It's listed in the Bazaar</button>` : ""}
    ${!ready && !bought ? `<button class="btn" id="buyBtn">I already bought it</button>` : ""}
  </div>`;
  openSheet(h);
  $("#sheet").onclick = ev => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.id === "starBtn") { S.stars = starred(r) ? S.stars.filter(x => x !== r.id) : [...S.stars, r.id]; S.starsAt = Date.now(); save(); render(); showRecipe(id); }
    else if (t.id === "buyBtn") confirmBuy(r);
    else if (t.id === "seenBtn") { push({ t: "seen", r: r.id }); toast(`Marked ${r.n} as listed`); showRecipe(id); }
  };
}

function confirmBuy(r) {
  const imp = buyImpact(r);
  let h = `<h3>Buy ${esc(r.n)}?</h3><div class="sub">${esc(r.c)} · ${gil(r.cost)}</div>`;
  if (!isReady(r)) h += `<p class="hint">Your records don't show it as listed yet – marking it bought anyway (e.g. you bought it before using this app).</p>`;
  if (imp.length) {
    h += `<div class="warn"><b>Wait – buying resets these counts to 0:</b><ul>` +
      imp.map(x => `<li><b>${esc(x.n)}</b> (${x.cnt} sold) – <b>${esc(x.o.n)}</b> is at ${Math.min(x.cnt, x.a)}/${x.a} and not unlocked yet.
        <br><span class="c-need">To unlock it first, sell ${missing(x.o).map(([n, k]) => `${k}× ${esc(n)}`).join(", ")}.</span></li>`).join("") +
      `</ul>Unlock those first (sell the missing loot) and you get them with the same loot.</div>`;
  } else h += `<div class="good">No other recipe loses progress. Safe to buy.</div>`;
  h += `<div class="actions"><button class="btn" id="cancel">Cancel</button><button class="btn ${imp.length ? "danger" : "primary"}" id="ok">${imp.length ? "Bought anyway" : "Yes, I bought it"}</button></div>`;
  openSheet(h);
  $("#sheet").onclick = ev => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.id === "cancel") showRecipe(r.id);
    if (t.id === "ok") { push({ t: "buy", r: r.id }); closeSheet(); toast(`Bought ${r.n}`, true); }
  };
}

/* ---------- actions ---------- */
function push(e) { const x = { ...e, ts: Date.now() }; x.id = entryId(x) + Math.random().toString(36).slice(2, 5); S.log.push(x); save(); render(); }
function sell(name, q) {
  push({ t: "sell", loot: name, q });
  const fx = G.effects[S.log.length - 1] || [];
  closeSheet();
  toast(`Sold ${q}× ${name}` + (fx.length ? ` – unlocked ${fx.map(r => r.n).join(", ")}! 🎉` : ""), true);
  const qi = $("#q"); if (view === "find" && qi.value) { qi.select(); }
}
let toastTimer;
function toast(msg, undo) {
  const t = $("#toast");
  t.innerHTML = `<span class="m">${esc(msg)}</span>` + (undo ? `<button id="undo">Undo</button>` : "");
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 5000);
  if (undo) $("#undo").onclick = () => { const last = S.log[S.log.length - 1]; if (last) removeEntries([last.id]); t.hidden = true; };
}

/* ---------- backup ---------- */
function backupJSON() { return JSON.stringify({ app: "ff12-bazaar", v: 1, exported: new Date().toISOString(), log: S.log, stars: S.stars }, null, 1); }
function markBackup() { S.backupAt = Date.now(); save(); }
function importJSON(text) {
  let d; try { d = JSON.parse(text); } catch (e) { alert("That isn't valid backup JSON."); return; }
  if (!d || !Array.isArray(d.log)) { alert("No log found in that backup."); return; }
  if (!confirm(`Replace current data (${S.log.length} entries) with the backup (${d.log.length} entries)?`)) return;
  const incoming = d.log.map(e => ({ ...e, id: e.id || entryId(e) })), keep = new Set(incoming.map(e => e.id));
  S.del = [...new Set([...S.del, ...S.log.filter(e => !keep.has(e.id)).map(e => e.id)])].filter(id => !keep.has(id));
  S.log = incoming; S.stars = d.stars || []; S.starsAt = Date.now(); S.backupAt = Date.now();
  save(); render(); closeSheet(); toast("Backup restored");
}
function menuAction(a) {
  $("#menu").hidden = true;
  if (a === "export") {
    const blob = new Blob([backupJSON()], { type: "application/json" });
    const u = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = u; link.download = `ff12-bazaar-${new Date().toISOString().slice(0, 10)}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000); markBackup();
  } else if (a === "copy") {
    navigator.clipboard.writeText(backupJSON()).then(() => { markBackup(); toast("Backup copied – paste it somewhere safe"); },
      () => openSheet(`<h3>Backup</h3><textarea readonly>${esc(backupJSON())}</textarea>`));
  } else if (a === "import") {
    openSheet(`<h3>Import backup</h3><p class="hint">Pick a backup file, or paste backup text.</p>
      <div class="actions"><button class="btn" id="pickFile">Choose file…</button></div>
      <textarea id="pasteBox" placeholder="…or paste backup JSON here"></textarea>
      <div class="actions"><button class="btn primary" id="doPaste">Import pasted text</button></div>`);
    $("#sheet").onclick = ev => {
      const t = ev.target.closest("button"); if (!t) return;
      if (t.id === "pickFile") $("#importFile").click();
      if (t.id === "doPaste") importJSON($("#pasteBox").value);
    };
  } else if (a === "reset") {
    if (confirm(`Delete ALL sales and purchases${SYNC.token ? " on every synced device" : " from this browser"}? (Export a backup first if unsure.)`)) {
      S.stars = []; S.starsAt = Date.now(); removeEntries(S.log.map(e => e.id)); }
  } else if (a === "help") showHelp();
  else if (a === "sync") showSync();
}
function showHelp() {
  openSheet(`<div class="help"><h3>How the Bazaar works</h3>
  <h4>Selling</h4><p>The game silently counts how much of each loot you've ever sold, at any shop. You can sell a recipe's loot over several visits.</p>
  <h4>Unlocking</h4><p>When every ingredient's count reaches the recipe amount, the item appears in the Bazaar (leave the sell menu first). Unlocking costs nothing.</p>
  <h4>Buying resets</h4><p>Buying a Bazaar item sets the count of <i>each of its ingredients</i> to 0 – extra loot you sold is lost, and so is progress on other recipes that use the same loot.</p>
  <h4>The "use loot twice" trick</h4><p>Recipes that share loot read the same count. Unlock all of them <i>before</i> buying any, and one batch of loot pays for all of them (e.g. 3 Gemsteel unlocks both Tournesol and Kumbha). This app warns you before a purchase that would waste progress.</p>
  <h4>Repeatable items</h4><p>Gemsteel, High Arcana, potion packs etc. can be bought again, but selling 2 sets doesn't give 2 copies – sell one set, buy, repeat.</p>
  <h4>Colours</h4><ul><li><b class="c-need">Amber</b> – sell this many more to progress a recipe.</li><li><b class="c-safe">Green</b> – safe to sell, it's just gil.</li><li><b class="c-cycle">Blue</b> – buy the unlocked repeatable item before selling more.</li><li><b class="c-keep">Red</b> – keep (quest item).</li></ul>
  <p class="hint">Data: Final Fantasy Wiki (CC-BY-SA), Zodiac Age bazaar and loot tables. Your records are stored in this browser, and in a private GitHub Gist if you turn on ☁️ Sync in the ☰ menu.</p></div>`);
  $("#sheet").onclick = null;
}

/* ---------- wiring ---------- */
document.addEventListener("click", ev => {
  const t = ev.target.closest("button");
  if (!$("#menu").hidden && !ev.target.closest("#menu") && ev.target.id !== "menuBtn") $("#menu").hidden = true;
  if (!t || t.closest("#sheet")) return;
  if (t.dataset.loot) showLoot(t.dataset.loot);
  else if (t.dataset.rec) showRecipe(t.dataset.rec);
  else if (t.dataset.enemy) showEnemy(t.dataset.enemy);
  else if (t.dataset.zone) { const [ai, zi] = t.dataset.zone.split(":").map(Number); showZone(ai, zi); }
  else if (t.dataset.item) showItem(t.dataset.item);
  else if (t.dataset.v) { view = t.dataset.v; document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b === t));
    for (const v of ["find", "bazaar", "maps", "hunts", "log"]) $("#view-" + v).hidden = v !== view;
    $("#searchBar").hidden = view !== "find"; render(); window.scrollTo(0, 0); }
  else if (t.dataset.pic) showPic(t.dataset.pic);
  else if (t.dataset.hf) { huntFilter = t.dataset.hf; renderHunts(); }
  else if (t.dataset.prog) showProgress();
  else if (t.dataset.f) { filter = t.dataset.f; document.querySelectorAll("#chips button").forEach(b => b.classList.toggle("on", b === t)); render(); }
  else if (t.dataset.del !== undefined) {
    const i = +t.dataset.del, e = S.log[i];
    if (confirm("Delete this entry?" + (e.t === "sell" ? ` (Sold ${e.q}× ${e.loot})` : ""))) removeEntries([e.id]);
  }
  else if (t.id === "menuBtn") $("#menu").hidden = !$("#menu").hidden;
  else if (t.dataset.a) menuAction(t.dataset.a);
});
$("#sheetBack").onclick = closeSheet;
$("#q").addEventListener("input", render);
$("#mq").addEventListener("input", renderMaps);
$("#q").addEventListener("keydown", e => {
  if (e.key === "Enter") { const first = $("#view-find .row"); if (first) first.click(); }
});
$("#importFile").onchange = e => { const f = e.target.files[0]; if (f) f.text().then(importJSON); e.target.value = ""; };
document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
window.addEventListener("storage", e => { if (e.key === KEY) { S = load(); G = replay(S.log); render(); } });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
render();

/* ---------- sync across devices: a private GitHub Gist ---------- */
const SYNC_KEY = "ff12bazaar.sync", GIST_FILE = "ff12-bazaar.json", GIST_DESC = "FF12 Bazaar tracker sync (ff12-bazaar app)";
let SYNC = (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch (e) { return {}; } })();
const saveSync = () => localStorage.setItem(SYNC_KEY, JSON.stringify(SYNC));
let syncBusy = false, syncAgain = false, syncTimer = null, syncErr = "";
function mergeState(a, b) {
  const del = new Set([...(a.del || []), ...(b.del || [])]), by = new Map();
  for (const e of [...(a.log || []), ...(b.log || [])]) { const id = e.id || entryId(e); if (!del.has(id) && !by.has(id)) by.set(id, { ...e, id }); }
  const log = [...by.values()].sort((x, y) => x.ts - y.ts || (x.id < y.id ? -1 : 1));
  const sa = a.starsAt || 0, sb = b.starsAt || 0;
  return { log, del: [...del], stars: sb > sa ? (b.stars || []) : (a.stars || []), starsAt: Math.max(sa, sb) };
}
const sig = st => JSON.stringify([st.log.map(e => e.id), [...st.del].sort(), st.stars, st.starsAt]);
async function gh(path, opt = {}) {
  const r = await fetch("https://api.github.com" + path, { cache: "no-store", ...opt, headers: { Authorization: "Bearer " + SYNC.token,
    Accept: "application/vnd.github+json", "Content-Type": "application/json" } });
  if (r.status === 401) throw new Error("GitHub rejected the token (expired or revoked?)");
  if (r.status === 404 && path.startsWith("/gists/")) throw Object.assign(new Error("gist gone"), { gone: true });
  if (!r.ok) throw new Error(`GitHub error ${r.status}`);
  return r.json();
}
async function findOrCreateGist() {
  for (let page = 1; page <= 5; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    const hits = list.filter(g => g.files && g.files[GIST_FILE]).sort((x, y) => (x.created_at < y.created_at ? -1 : 1));
    if (hits.length) return hits[0].id; // oldest one, so every device picks the same gist
    if (list.length < 100) break;
  }
  const body = JSON.stringify({ app: "ff12-bazaar", log: [], del: [], stars: [], starsAt: 0 });
  const g = await gh("/gists", { method: "POST", body: JSON.stringify({ description: GIST_DESC, public: false, files: { [GIST_FILE]: { content: body } } }) });
  return g.id;
}
async function syncNow() {
  if (!SYNC.token) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true; syncErr = ""; syncShow();
  try {
    if (!SYNC.gist) { SYNC.gist = await findOrCreateGist(); saveSync(); }
    let g;
    try { g = await gh("/gists/" + SYNC.gist); }
    catch (e) { if (!e.gone) throw e; SYNC.gist = await findOrCreateGist(); saveSync(); g = await gh("/gists/" + SYNC.gist); }
    const f = g.files[GIST_FILE];
    let remote = { log: [], del: [], stars: [], starsAt: 0 };
    if (f) { const txt = f.truncated ? await (await fetch(f.raw_url, { cache: "no-store" })).text() : f.content; try { remote = JSON.parse(txt) || remote; } catch (e) {} }
    const merged = mergeState(S, remote);
    if (sig(merged) !== sig({ del: [], starsAt: 0, stars: [], ...S })) {
      Object.assign(S, merged); localStorage.setItem(KEY, JSON.stringify(S)); G = replay(S.log); render();
    }
    if (sig(merged) !== sig({ log: [], del: [], stars: [], starsAt: 0, ...remote })) {
      await gh("/gists/" + SYNC.gist, { method: "PATCH", body: JSON.stringify({ files: { [GIST_FILE]: {
        content: JSON.stringify({ app: "ff12-bazaar", v: 2, updated: new Date().toISOString(), ...merged }) } } }) });
    }
    SYNC.at = Date.now(); saveSync();
  } catch (e) { syncErr = e.message || String(e); }
  syncBusy = false; syncShow();
  if (syncAgain) { syncAgain = false; syncNow(); }
}
window.syncSoon = () => { if (!SYNC.token) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 1500); };
function syncShow() {
  const el = $("#syncState"); if (!el) return;
  el.hidden = !SYNC.token;
  el.textContent = syncBusy ? "☁️…" : syncErr ? "☁️⚠" : "☁️✓";
  el.title = syncBusy ? "Syncing…" : syncErr ? "Sync problem: " + syncErr : "Synced";
  el.classList.toggle("bad", !!syncErr && !syncBusy);
  if (!$("#sheet").hidden && $("#syncSheet")) showSync(true);
}
function showSync(refresh) {
  const ago = SYNC.at ? new Date(SYNC.at).toLocaleString() : "never";
  const h = SYNC.token ? `<div id="syncSheet"><h3>☁️ Sync across devices</h3>
    <p>${syncBusy ? "Syncing…" : syncErr ? `<b class="c-keep">Problem:</b> ${esc(syncErr)}` : `<b class="c-safe">On.</b> Last synced ${esc(ago)}.`}${SYNC.gist ? `<br><span class="hint">Sync ID: <b>${esc(SYNC.gist.slice(0, 6))}</b> – should match on every device</span>` : ""}</p>
    <p class="hint">Your records are kept in a private gist on your GitHub account and merged automatically when the app opens, every 30 s while it is open, and after each change. Entries added on two devices offline are both kept.</p>
    <div class="actions"><button class="btn primary" id="syncGo">Sync now</button>
    ${SYNC.gist ? `<a class="btn" href="https://gist.github.com/${esc(SYNC.gist)}" target="_blank" rel="noopener">View gist</a>` : ""}</div>
    <div class="actions"><button class="btn" id="syncOff">Turn off on this device</button></div></div>`
  : `<div id="syncSheet"><h3>☁️ Sync across devices</h3>
    <p>Keep your sales in sync between phone, tablet and PC using a private GitHub Gist.</p>
    <ol class="steps"><li>Open <a href="https://github.com/settings/tokens/new?scopes=gist&description=FF12%20Bazaar%20sync" target="_blank" rel="noopener">this GitHub page</a> (signed in). It creates a token that can only touch your gists.</li>
    <li>Set <b>Expiration</b> as you like (e.g. 1 year), scroll down, tap <b>Generate token</b>, and copy it.</li>
    <li>Paste it below and tap Connect. Do the same on each device – or use the same token.</li></ol>
    <input id="tokIn" type="password" placeholder="ghp_…" autocomplete="off" spellcheck="false">
    <div class="actions"><button class="btn primary" id="syncOn">Connect</button></div>
    <p class="hint">The token is stored only in this browser and sent only to api.github.com. Your current records on this device are merged with what's already synced – nothing is lost.</p></div>`;
  if (refresh) { $("#syncSheet").outerHTML = h; return; }
  openSheet(h);
  $("#sheet").onclick = async ev => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.id === "syncGo") syncNow();
    else if (t.id === "syncOff") { if (confirm("Stop syncing on this device? Your records stay here and in the gist.")) { SYNC = {}; saveSync(); syncErr = ""; syncShow(); showSync(true); } }
    else if (t.id === "syncOn") {
      const tok = $("#tokIn").value.trim(); if (!tok) return;
      SYNC = { token: tok }; saveSync(); await syncNow();
      if (syncErr) { const err = syncErr; SYNC = {}; saveSync(); syncErr = ""; syncShow(); showSync(true); alert("Couldn't connect: " + err); }
      else toast("Sync is on ☁️");
    }
  };
}
syncShow(); syncNow();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow(); });
setInterval(() => { if (document.visibilityState === "visible") syncNow(); }, 30000); // pick up other devices' changes while open
