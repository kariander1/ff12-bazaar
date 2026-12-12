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
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.log)) return { stars: [], ...s }; }
  catch (e) {}
  return { log: [], stars: [], backupAt: 0 };
}
function save() { localStorage.setItem(KEY, JSON.stringify(S)); G = replay(S.log); }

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
    const s = Math.max(score(it.hay, q), it.hay2 ? score(it.hay2, q) * 0.9 : 0);
    if (s) res.push([s + (it.kind === "loot" ? 25 : 0), it]);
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

/* Enemy pictures for the "where to get it" list. Names keep their notes, lookups drop them. */
function enemyCards(text) {
  const parts = text.split(/[;,]\s*/).map(s => s.trim()).filter(Boolean);
  return `<div class="enemies">` + parts.map(p => {
    const key = p.replace(/\[.*?\]/g, "").replace(/\s*\(.*?\)/g, "").trim();
    const url = window.ENEMY_IMG[key];
    return `<a class="enemy" href="https://finalfantasy.fandom.com/wiki/Special:Search?query=${encodeURIComponent(key + " Final Fantasy XII")}" target="_blank" rel="noopener">
      ${url ? `<img src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="noimg">?</span>`}<span>${esc(p)}</span></a>`;
  }).join("") + `</div>`;
}

/* ---------- views ---------- */
let view = "find", filter = "all";
function render() {
  const ready = RECIPES.filter(isReady);
  const rb = $("#readyBadge"); rb.hidden = !ready.length; rb.textContent = ready.length;
  if (view === "find") renderFind(); else if (view === "bazaar") renderBazaar(); else renderLog();
}

function renderFind() {
  const q = $("#q").value;
  const el = $("#view-find");
  if (norm(q)) {
    const res = search(q, filter);
    el.innerHTML = res.length
      ? res.map(it => it.kind === "loot" ? lootRow(it.key) : recipeRow(REC_BY[it.key])).join("")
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
  openSheet(h);
  const qty = $("#qty");
  $("#sheet").onclick = ev => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.dataset.step) qty.value = Math.max(1, Math.min(99, (+qty.value || 0) + +t.dataset.step));
    else if (t.dataset.setq) qty.value = t.dataset.setq;
    else if (t.id === "sellGo") sell(name, Math.max(1, Math.min(99, +qty.value || 1)));
    else if (t.dataset.rec) showRecipe(t.dataset.rec);
  };
}

function showRecipe(id) {
  const r = REC_BY[id];
  const ready = isReady(r), bought = isBought(r);
  const status = bought ? `<span class="badge b-bought">Bought</span>` : ready ? `<span class="badge b-ready">Ready to buy</span>` : "";
  let h = `<h3>${esc(r.n)}${status}</h3><div class="sub">${esc(r.cat)} · ${gil(r.cost)}${r.rep ? ` · <span class="badge b-rep">Repeatable</span>` : ""}</div>
    <div class="gives">${r.items.map(([n, q, k]) => `<div>${icon(k)}<b>${esc(n)}</b>${q > 1 ? ` ×${q}` : ""}</div>`).join("")}</div>`;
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
    if (t.id === "starBtn") { S.stars = starred(r) ? S.stars.filter(x => x !== r.id) : [...S.stars, r.id]; save(); render(); showRecipe(id); }
    else if (t.id === "buyBtn") confirmBuy(r);
    else if (t.id === "seenBtn") { push({ t: "seen", r: r.id }); toast(`Marked ${r.n} as available`); showRecipe(id); }
    else if (t.dataset.loot) showLoot(t.dataset.loot);
    else if (t.dataset.rec) showRecipe(t.dataset.rec);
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
function push(e) { S.log.push({ ...e, ts: Date.now() }); save(); render(); }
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
  if (undo) $("#undo").onclick = () => { S.log.pop(); save(); render(); t.hidden = true; };
}

/* ---------- backup ---------- */
function backupJSON() { return JSON.stringify({ app: "ff12-bazaar", v: 1, exported: new Date().toISOString(), log: S.log, stars: S.stars }, null, 1); }
function markBackup() { S.backupAt = Date.now(); save(); }
function importJSON(text) {
  let d; try { d = JSON.parse(text); } catch (e) { alert("That isn't valid backup JSON."); return; }
  if (!d || !Array.isArray(d.log)) { alert("No log found in that backup."); return; }
  if (!confirm(`Replace current data (${S.log.length} entries) with the backup (${d.log.length} entries)?`)) return;
  S = { log: d.log, stars: d.stars || [], backupAt: Date.now() }; save(); render(); closeSheet(); toast("Backup restored");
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
    if (confirm("Delete ALL sales and purchases from this browser? (Export a backup first if unsure.)")) { S = { log: [], stars: [], backupAt: 0 }; save(); render(); }
  } else if (a === "help") showHelp();
}
function showHelp() {
  openSheet(`<div class="help"><h3>How the Bazaar works</h3>
  <h4>Selling</h4><p>The game silently counts how much of each loot you've ever sold, at any shop. You can sell a recipe's loot over several visits.</p>
  <h4>Unlocking</h4><p>When every ingredient's count reaches the recipe amount, the item appears in the Bazaar (leave the sell menu first). Unlocking costs nothing.</p>
  <h4>Buying resets</h4><p>Buying a Bazaar item sets the count of <i>each of its ingredients</i> to 0 – extra loot you sold is lost, and so is progress on other recipes that use the same loot.</p>
  <h4>The "use loot twice" trick</h4><p>Recipes that share loot read the same count. Unlock all of them <i>before</i> buying any, and one batch of loot pays for all of them (e.g. 3 Gemsteel unlocks both Tournesol and Kumbha). This app warns you before a purchase that would waste progress.</p>
  <h4>Repeatable items</h4><p>Gemsteel, High Arcana, potion packs etc. can be bought again, but selling 2 sets doesn't give 2 copies – sell one set, buy, repeat.</p>
  <h4>Colours</h4><ul><li><b class="c-need">Amber</b> – sell this many more to progress a recipe.</li><li><b class="c-safe">Green</b> – safe to sell, it's just gil.</li><li><b class="c-cycle">Blue</b> – buy the unlocked repeatable item before selling more.</li><li><b class="c-keep">Red</b> – keep (quest item).</li></ul>
  <p class="hint">Data: Final Fantasy Wiki (CC-BY-SA), Zodiac Age bazaar and loot tables. Your records are stored only in this browser – export backups from the ☰ menu.</p></div>`);
  $("#sheet").onclick = null;
}

/* ---------- wiring ---------- */
document.addEventListener("click", ev => {
  const t = ev.target.closest("button");
  if (!$("#menu").hidden && !ev.target.closest("#menu") && ev.target.id !== "menuBtn") $("#menu").hidden = true;
  if (!t || t.closest("#sheet")) return;
  if (t.dataset.loot) showLoot(t.dataset.loot);
  else if (t.dataset.rec) showRecipe(t.dataset.rec);
  else if (t.dataset.v) { view = t.dataset.v; document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b === t));
    for (const v of ["find", "bazaar", "log"]) $("#view-" + v).hidden = v !== view;
    $("#searchBar").hidden = view !== "find"; render(); window.scrollTo(0, 0); }
  else if (t.dataset.f) { filter = t.dataset.f; document.querySelectorAll("#chips button").forEach(b => b.classList.toggle("on", b === t)); render(); }
  else if (t.dataset.del !== undefined) {
    const i = +t.dataset.del, e = S.log[i];
    if (confirm("Delete this entry?" + (e.t === "sell" ? ` (Sold ${e.q}× ${e.loot})` : ""))) { S.log.splice(i, 1); save(); render(); }
  }
  else if (t.id === "menuBtn") $("#menu").hidden = !$("#menu").hidden;
  else if (t.dataset.a) menuAction(t.dataset.a);
});
$("#sheetBack").onclick = closeSheet;
$("#q").addEventListener("input", render);
$("#q").addEventListener("keydown", e => {
  if (e.key === "Enter") { const first = $("#view-find .row"); if (first) first.click(); }
});
$("#importFile").onchange = e => { const f = e.target.files[0]; if (f) f.text().then(importJSON); e.target.value = ""; };
document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
window.addEventListener("storage", e => { if (e.key === KEY) { S = load(); G = replay(S.log); render(); } });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
render();
