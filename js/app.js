// Wolf's Path, the website: an unofficial companion guide. A single page with hash routes, drawn from the files in
// data/. No network requests at runtime beyond those files and the links inside guide pages.

import { store } from "./store.js";
import { renderMarkdown, escapeHtml as esc } from "./markdown.js";
import { drawWorld, setupCanvas, RegionMapView, KIND_COLOURS } from "./maps.js";

// ---------- Fixed vocabulary ----------

const STORY_ORDER = ["Prologue", "Act I", "Act II", "Act III", "Epilogue", "Hearts of Stone", "Blood and Wine"];
const REGION_ORDER = ["White Orchard", "Velen", "Novigrad", "Skellige", "Kaer Morhen", "Toussaint"];
const REGION_MAP = { Velen: "nml", Novigrad: "nml", Skellige: "skellige", "White Orchard": "white_orchard", "Kaer Morhen": "kaer_morhen", Toussaint: "toussaint" };
const KINDS = {
  MISSION: "Main story",
  SIDE: "Side quests",
  CONTRACT: "Contracts",
  TREASURE: "Treasure hunts",
  GEAR: "Witcher gear",
  GWENT: "Gwent",
  POWER: "Places of Power",
  POI: "Places",
  REFERENCE: "Reference",
};
const EXPLORE_TABS = ["ALL", "SIDE", "CONTRACT", "TREASURE", "GEAR", "GWENT", "POWER", "POI", "REFERENCE"];
const PIN_PRIORITY = ["MISSION", "CONTRACT", "SIDE", "TREASURE", "GEAR", "POWER", "GWENT", "POI", "REFERENCE"];
const CHOICE_GROUPS = [
  ["ciri_ending", "Ciri's fate"],
  ["world_ending", "The fate of the North"],
  ["romance", "Romance"],
  ["skellige_ruler", "Skellige's ruler"],
  ["baron", "The Bloody Baron"],
  ["keira", "Keira Metz"],
  ["roche_ves", "Roche and Ves"],
  ["dijkstra", "Dijkstra"],
  ["radovid", "Radovid"],
  ["hos_ending", "Hearts of Stone"],
  ["baw_ending", "Blood and Wine"],
  ["other", "Other choices"],
];
const BUILD_LABELS = { combat: "Combat", signs: "Signs", alchemy: "Alchemy", hybrid: "Hybrid", none: "None" };
const CIRI_FATAL = 3;
const CIRI_EMPRESS = 3;

// ---------- Data ----------

const data = { entries: [], byId: new Map(), missions: [], choices: [], achievements: [], maps: new Map(), places: [], placeIndex: [] };

function slug(text) {
  return String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

async function load() {
  const [pack, choices, achievements, maps] = await Promise.all([
    loadJson("data/pack.json"),
    loadJson("data/choices.json"),
    loadJson("data/achievements.json").catch(() => []),
    loadJson("data/maps.json"),
  ]);
  const seen = new Set();
  data.entries = pack.entries.map((e, index) => {
    let id = `${e.kind.toLowerCase()}-${slug(e.title)}`;
    if (seen.has(id)) id = `${id}-${slug(e.region || e.category || String(index))}`;
    while (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    const entry = { ...e, id, key: `${e.kind}|${e.title}|${e.region || ""}`, index };
    entry.haystack = `${e.title}\n${e.summary || ""}\n${e.body || ""}`.toLowerCase();
    return entry;
  });
  data.entries.forEach((e) => data.byId.set(e.id, e));
  data.missions = data.entries.filter((e) => e.kind === "MISSION");
  data.missionByTitle = new Map(data.missions.map((m) => [m.title, m]));
  data.choices = choices.choices || [];
  data.achievements = Array.isArray(achievements) ? achievements : [];
  maps.maps.forEach((m) => data.maps.set(m.id, m));
  data.places = maps.places || [];
  data.placeIndex = data.places
    .flatMap((p) => [...new Set([...(p.aliases || []), p.name.toLowerCase()])].map((alias) => [alias, p]))
    .sort((a, b) => b[0].length - a[0].length);
  data.version = pack.version;
}

/** The place an entry's text names: title first, then summary, then body; other regions' places only from the title. */
function locate(entry) {
  if (entry.place !== undefined) return entry.place;
  const texts = [entry.title, entry.summary || "", entry.body || ""];
  for (let i = 0; i < texts.length; i++) {
    const lower = texts[i].toLowerCase();
    const hit = data.placeIndex.find(([alias, place]) => lower.includes(alias) && (i === 0 || !entry.region || place.region === entry.region));
    if (hit) return (entry.place = hit[1]);
  }
  return (entry.place = null);
}

// ---------- Playthrough helpers ----------

const done = (e) => store.isDone(e.key);

function inPlay(e) {
  const s = store.get();
  if (!s.hos && e.category === "Hearts of Stone") return false;
  if (!s.baw && (e.category === "Blood and Wine" || e.region === "Toussaint")) return false;
  return true;
}

function upcomingMissions() {
  return data.missions.filter((m) => inPlay(m) && !done(m));
}

function nextMission() {
  return upcomingMissions()[0] || null;
}

function warningsFor(next) {
  if (!next) return [];
  const upcoming = upcomingMissions();
  const order = new Map(upcoming.map((m, i) => [m.title, i]));
  const locks = new Set([...upcoming.slice(0, 3).map((m) => m.title), ...upcoming.filter((m) => m.category === next.category).map((m) => m.title)]);
  return data.entries
    .filter((e) => e.kind !== "MISSION" && inPlay(e) && !done(e) && e.missable && locks.has(e.missable.locks_after))
    .sort((a, b) => order.get(a.missable.locks_after) - order.get(b.missable.locks_after) || (a.level || 99) - (b.level || 99));
}

function ciriTally() {
  const picks = store.get().picks;
  const moments = data.choices.filter((c) => (c.affects || []).includes("ciri_ending") && c.id !== "ciri_emhyr" && c.options.some((o) => typeof o.good === "boolean"));
  const chosen = moments.map((c) => c.options.find((o) => o.id === picks[c.id])).filter(Boolean);
  const good = chosen.filter((o) => o.good === true).length;
  const bad = chosen.filter((o) => o.good === false).length;
  const open = moments.length - good - bad;
  const emhyr = picks.ciri_emhyr ? picks.ciri_emhyr === "emhyr" : null;
  let outlook;
  if (bad >= CIRI_FATAL) outlook = `${bad} moments went against Ciri. On this course she does not come back from the final battle.`;
  else if (emhyr === true && good >= CIRI_EMPRESS) outlook = "Empress ending, if Nilfgaard wins the war (siding with Roche in Reason of State). Otherwise the Witcher ending.";
  else if (bad + open < CIRI_FATAL)
    outlook = `Ciri is safe: too few moments are left to turn against her. ${emhyr === true ? `With ${CIRI_EMPRESS - good} more in her favour she could become Empress.` : "Witcher ending."}`;
  else outlook = `${good} in her favour, ${bad} against, ${open} still to come. ${CIRI_FATAL} against and she is lost.`;
  return { good, bad, open, total: moments.length, outlook };
}

// ---------- Small pieces of markup ----------

function meta(e) {
  const category = e.category && e.category !== e.region ? e.category : "";
  return [e.region, category, e.level ? `Level ${e.level}` : ""].filter(Boolean).map(esc).join(" · ");
}

function tick(e, label = "") {
  const checked = done(e) ? " checked" : "";
  return `<label class="tick" title="Mark as done"><input type="checkbox" data-tick="${esc(e.id)}"${checked}><span class="box" aria-hidden="true"></span><span class="${label ? "" : "sr-only"}">${label || `Done: ${esc(e.title)}`}</span></label>`;
}

function entryRow(e, { showKind = false, hidden = false } = {}) {
  const missable = e.missable && !done(e) ? '<span class="flag">Missable</span>' : "";
  const kind = showKind ? `<span class="kind">${esc(KINDS[e.kind] || e.kind)}</span>` : "";
  if (hidden) {
    return `<li class="row${done(e) ? " done" : ""}">${tick(e)}<button class="veil" data-reveal="${esc(e.id)}">Hidden to keep the story ahead a surprise. Tap to show.</button></li>`;
  }
  const sel = wide() && ui.open[ui.page] === e.id ? " sel" : "";
  return `<li class="row${done(e) ? " done" : ""}${sel}">${tick(e)}<a class="row-main" href="#/entry/${encodeURIComponent(e.id)}"><span class="row-title">${esc(e.title)}${missable}</span><span class="row-meta">${kind}${meta(e)}</span>${e.summary ? `<span class="row-sum">${esc(e.summary)}</span>` : ""}</a></li>`;
}

function bar(doneCount, total) {
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  return `<span class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${doneCount}"><span style="width:${pct}%"></span></span>`;
}

function groupBy(list, keyOf) {
  const out = new Map();
  for (const item of list) {
    const k = keyOf(item);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(item);
  }
  return out;
}

function regionRank(name) {
  const i = REGION_ORDER.indexOf(name);
  return i < 0 ? 100 : i;
}

// ---------- Views ----------

const revealed = new Set();
const ui = {
  tab: "SIDE",
  query: "",
  mapKinds: new Set(Object.keys(KINDS).filter((k) => k !== "REFERENCE")),
  hideTicked: false,
  pin: null,
  page: "now",
  open: { story: null, explore: null }, // the guide page shown beside the list on a wide screen
  group: null, // the group of choices shown on a wide screen
};

// On a wide screen the lists keep their place and the page you pick opens beside them.
const wideQuery = window.matchMedia("(min-width: 1000px)");
const wide = () => wideQuery.matches;

function panes(listHtml, key) {
  if (!wide()) return listHtml;
  const id = ui.open[key];
  const detail = id && data.byId.get(id) ? viewEntry(id, true) : '<p class="muted empty">Pick a page on the left to read it here.</p>';
  return `<div class="panes"><div class="pane-list">${listHtml}</div><div class="pane-detail" id="detail">${detail}</div></div>`;
}
let mapView = null;

function viewNow() {
  const next = nextMission();
  const s = store.get();
  const categories = STORY_ORDER.filter((c) => data.missions.some((m) => m.category === c && inPlay(m)));
  const acts = categories
    .map((c) => {
      const list = data.missions.filter((m) => m.category === c);
      const n = list.filter(done).length;
      const current = next && next.category === c;
      return `<li class="${current ? "current" : ""}"><span class="act-name">${esc(c)}</span>${bar(n, list.length)}<span class="act-count">${n} of ${list.length}</span></li>`;
    })
    .join("");

  if (!next) {
    return `<section class="panel"><h1>The road is walked</h1><p>Every main quest in play is ticked. The Explore tab still lists side quests, contracts and treasure you have not ticked.</p>${s.hos && s.baw ? "" : '<p class="muted">Hearts of Stone or Blood and Wine is turned off in Settings.</p>'}</section>
      <section class="panel"><h2>Progress</h2><ul class="acts">${acts}</ul></section>`;
  }

  const warnings = warningsFor(next);
  const warningIds = new Set(warnings.map((w) => w.id));
  const suggestions = data.entries
    .filter((e) => e.kind !== "MISSION" && e.kind !== "REFERENCE" && e.region === next.region && inPlay(e) && !done(e) && !warningIds.has(e.id))
    .sort((a, b) => (a.level || 99) - (b.level || 99) || PIN_PRIORITY.indexOf(a.kind) - PIN_PRIORITY.indexOf(b.kind))
    .slice(0, 8);

  const warningHtml = warnings.length
    ? `<section class="panel warn"><h2>Before you go on</h2><p class="muted">These can be lost once the quest named under each one is done.</p><ul class="list">${warnings
        .map(
          (w) =>
            `<li class="row">${tick(w)}<a class="row-main" href="#/entry/${encodeURIComponent(w.id)}"><span class="row-title">${esc(w.title)}</span><span class="row-meta"><span class="kind">${esc(KINDS[w.kind])}</span>${meta(w)}</span><span class="row-sum">${esc(w.missable.note || "")}</span><span class="locks">Locks after ${esc(w.missable.locks_after)}</span></a></li>`,
        )
        .join("")}</ul></section>`
    : `<section class="panel"><h2>Before you go on</h2><p class="muted">Nothing missable is known to lock in the next few quests.</p></section>`;

  return `<div class="cols"><div>
    <section class="panel hero">
      <p class="eyebrow">Next on the main story · ${esc(next.category)}</p>
      <h1><a href="#/entry/${encodeURIComponent(next.id)}">${esc(next.title)}</a></h1>
      <p class="row-meta">${meta(next)}</p>
      ${next.summary ? `<p>${esc(next.summary)}</p>` : ""}
      <div class="actions"><a class="button" href="#/entry/${encodeURIComponent(next.id)}">Open the walkthrough</a>${tick(next, "Mark as done")}</div>
    </section>
    ${warningHtml}
    </div><div>
    <section class="panel"><h2>While you are in ${esc(next.region || "the area")}</h2>${
      suggestions.length
        ? `<ul class="list">${suggestions.map((e) => entryRow(e, { showKind: true })).join("")}</ul>`
        : '<p class="muted">Nothing unticked nearby.</p>'
    }</section>
    <section class="panel"><h2>Progress</h2><ul class="acts">${acts}</ul></section>
    </div></div>`;
}

function viewStory() {
  const s = store.get();
  const next = nextMission();
  const nextIndex = next ? data.missions.indexOf(next) : Infinity;
  if (wide() && !data.byId.get(ui.open.story) && next) ui.open.story = next.id;
  const groups = STORY_ORDER.map((category) => {
    const list = data.missions.filter((m) => m.category === category);
    if (!list.length) return "";
    if (!inPlay(list[0])) return `<section class="panel"><h2>${esc(category)}</h2><p class="muted">Turned off in Settings.</p></section>`;
    const n = list.filter(done).length;
    const rows = list
      .map((m) => {
        const ahead = s.hideAhead && !done(m) && data.missions.indexOf(m) > nextIndex && !revealed.has(m.id);
        return entryRow(m, { hidden: ahead });
      })
      .join("");
    return `<section class="panel"><h2 class="split"><span>${esc(category)}</span><span class="act-count">${n} of ${list.length}</span></h2>${bar(n, list.length)}<ul class="list">${rows}</ul></section>`;
  }).join("");
  return panes(
    `<h1 class="page-title">Story</h1>
    <div class="toolbar"><label class="switch"><input type="checkbox" data-setting="hideAhead"${s.hideAhead ? " checked" : ""}> Hide the story ahead</label></div>
    ${groups}`,
    "story",
  );
}

function viewExplore() {
  const tabs = EXPLORE_TABS.map(
    (k) => `<a role="tab" aria-selected="${ui.tab === k}" class="tab${ui.tab === k ? " on" : ""}" href="#/explore/${k.toLowerCase()}">${k === "ALL" ? "All" : esc(KINDS[k])}</a>`,
  ).join("");
  return panes(
    `<h1 class="page-title">Explore</h1>
    <div class="tabs" role="tablist">${tabs}</div>
    <div class="search"><input type="search" id="search" placeholder="Search titles and guide text" value="${esc(ui.query)}" aria-label="Search"></div>
    <div id="results">${exploreResults()}</div>`,
    "explore",
  );
}

function exploreResults() {
  const q = ui.query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  let list = data.entries.filter((e) => inPlay(e) && (ui.tab === "ALL" ? true : e.kind === ui.tab));
  if (words.length) list = list.filter((e) => words.every((w) => e.haystack.includes(w)));
  if (!list.length) return `<p class="panel muted">${words.length ? "Nothing matches that search." : "Nothing here."}</p>`;
  const limit = 400;
  const shown = list.slice(0, limit);
  const groups = groupBy(shown, (e) => (ui.tab === "ALL" && words.length ? KINDS[e.kind] : e.region || e.category || "General"));
  const keys = [...groups.keys()].sort((a, b) => regionRank(a) - regionRank(b) || a.localeCompare(b));
  const showKind = ui.tab === "ALL";
  return (
    keys
      .map((k) => {
        const items = groups.get(k);
        const n = items.filter(done).length;
        return `<section class="panel"><h2 class="split"><span>${esc(k)}</span><span class="act-count">${n} of ${items.length}</span></h2><ul class="list">${items.map((e) => entryRow(e, { showKind })).join("")}</ul></section>`;
      })
      .join("") + (list.length > limit ? `<p class="muted center">Showing ${limit} of ${list.length}. Narrow the search to see the rest.</p>` : "")
  );
}

function viewEntry(id, inPane = false) {
  const e = data.byId.get(id);
  if (!e) return `<section class="panel"><h1>Not found</h1><p>That page is not in this guide. <a href="#/explore">Back to Explore</a></p></section>`;
  const s = store.get();
  let missable = "";
  if (e.missable && !done(e)) {
    const lock = e.missable.locks_after ? data.missionByTitle.get(e.missable.locks_after) : null;
    const lockText = e.missable.locks_after === e.title
      ? `<p class="locks">This locks once this quest is done.</p>`
      : e.missable.locks_after
      ? `<p class="locks">Do it before ${lock ? `<a href="#/entry/${encodeURIComponent(lock.id)}">${esc(lock.title)}</a>` : esc(e.missable.locks_after)} is done.</p>`
      : "";
    missable = `<aside class="missable"><h2>Missable</h2><p>${esc(e.missable.note || "")}</p>${lockText}</aside>`;
  }
  let build = "";
  if (e.build && s.build !== "none") {
    const keys = s.build === "hybrid" ? ["combat", "signs", "alchemy"] : [s.build];
    const parts = keys.filter((k) => e.build[k]).map((k) => `<p>${keys.length > 1 ? `<strong>${BUILD_LABELS[k]}.</strong> ` : ""}${esc(e.build[k])}</p>`);
    if (parts.length) build = `<aside class="build"><h2>Advice for your build <span class="muted">(${BUILD_LABELS[s.build]})</span></h2>${parts.join("")}</aside>`;
  }
  const achievements = data.achievements.filter((a) => {
    const p = a.proves || {};
    if (p.mission === e.title && e.kind === "MISSION") return true;
    return Array.isArray(p.entries) && p.entries.some((x) => x.kind === e.kind && x.title === e.title);
  });
  const achievementHtml = achievements.length
    ? `<aside class="note"><h2>Achievement</h2>${achievements.map((a) => `<p><strong>${esc(a.name)}.</strong> ${esc(a.requirement || "")}</p>`).join("")}</aside>`
    : "";
  return `<article class="entry">
    <p class="crumbs">${inPane ? "" : '<a href="#/explore" data-back>Back</a> · '}<span>${esc(KINDS[e.kind] || e.kind)}</span>${inPane ? ` · <a href="#/entry/${encodeURIComponent(e.id)}" data-full>Open as its own page</a>` : ""}</p>
    <h1>${esc(e.title)}</h1>
    <p class="row-meta">${meta(e)}</p>
    <div class="actions">${tick(e, done(e) ? "Done" : "Mark as done")}</div>
    ${missable}
    ${e.summary ? `<p class="lede">${esc(e.summary)}</p>` : ""}
    ${build}
    ${achievementHtml}
    <div class="prose">${renderMarkdown(e.body)}</div>
  </article>`;
}

function viewChoices() {
  const picks = store.get().picks;
  const s = store.get();
  const tally = ciriTally();
  const known = new Set(CHOICE_GROUPS.map((g) => g[0]));
  const grouped = groupBy(data.choices, (c) => (known.has((c.affects || [])[0]) ? c.affects[0] : "other"));
  const sections = CHOICE_GROUPS.map(([key, title]) => {
    const list = grouped.get(key);
    if (!list) return null;
    if ((key === "hos_ending" && !s.hos) || (key === "baw_ending" && !s.baw)) return null;
    const outlook =
      key === "ciri_ending"
        ? `<details class="outlook"><summary>Spoiler: tap to reveal where your choices are leading</summary><p class="eyebrow">Outlook · ${tally.good} for, ${tally.bad} against, ${tally.open} to come</p><p>${esc(tally.outlook)}</p></details>`
        : "";
    const cards = list
      .map((c) => {
        const quest = data.missionByTitle.get(c.quest) || data.entries.find((e) => e.title === c.quest);
        const questHtml = quest ? `<a href="#/entry/${encodeURIComponent(quest.id)}">${esc(c.quest)}</a>` : esc(c.quest || "");
        const chips = c.options
          .map((o) => `<button class="chip${picks[c.id] === o.id ? " on" : ""}" aria-pressed="${picks[c.id] === o.id}" data-choice="${esc(c.id)}" data-option="${esc(o.id)}">${esc(o.label)}</button>`)
          .join("");
        const outcomes = c.options.map((o) => `<li><strong>${esc(o.label)}.</strong> ${esc(o.outcome || "")}</li>`).join("");
        return `<li class="choice"><p class="row-meta">${questHtml}</p><p class="prompt">${esc(c.prompt)}</p><div class="chips">${chips}</div><details><summary>What each leads to (spoiler)</summary><ul>${outcomes}</ul></details></li>`;
      })
      .join("");
    const logged = list.filter((c) => picks[c.id]).length;
    return { key, title, logged, total: list.length, html: `<section class="panel"><h2>${esc(title)}</h2>${outlook}<ul class="choices">${cards}</ul></section>` };
  }).filter(Boolean);
  const head = `<h1 class="page-title">Choices</h1><p class="muted intro">Log what you picked. Tap a choice again to clear it. Outcomes stay hidden until you open them.</p>`;
  if (!wide()) return head + sections.map((x) => x.html).join("");
  if (!sections.some((x) => x.key === ui.group)) ui.group = sections[0] ? sections[0].key : null;
  const nav = sections
    .map((x) => `<button class="group${x.key === ui.group ? " on" : ""}" aria-pressed="${x.key === ui.group}" data-group="${esc(x.key)}"><span>${esc(x.title)}</span><span class="act-count">${x.logged} of ${x.total}</span></button>`)
    .join("");
  const shown = sections.find((x) => x.key === ui.group);
  return `<div class="panes narrow"><div class="pane-list">${head}<nav class="groups" aria-label="Groups of choices">${nav}</nav></div><div class="pane-detail bare" id="detail">${shown ? shown.html : ""}</div></div>`;
}

function viewMaps() {
  const world = data.maps.get("world");
  const shields = Object.entries(world.anchors || {})
    .filter(([name]) => REGION_MAP[name] || name === "Vizima")
    .map(([name, [x, y]]) => {
      const decorative = name === "Vizima";
      const inner = `<svg viewBox="0 0 48 54" aria-hidden="true"><path class="shield-body" d="M4 3 H44 V23 C44 37 35 45 24 51 C13 45 4 37 4 23 Z"/><path class="shield-line" d="M8 7 H40 V23 C40 34 33 41 24 46 C15 41 8 34 8 23 Z"/><text x="24" y="30" text-anchor="middle">${esc(name[0])}</text></svg><span class="plate">${esc(name)}</span>`;
      const style = `left:${(x * 100).toFixed(2)}%;top:${(y * 100).toFixed(2)}%`;
      return decorative
        ? `<span class="shield decorative" style="${style}" aria-hidden="true">${inner}</span>`
        : `<a class="shield" style="${style}" href="#/maps/${REGION_MAP[name]}" aria-label="Open the map of ${esc(name)}">${inner}</a>`;
    })
    .join("");
  const regionLinks = REGION_ORDER.filter((r) => inPlay({ region: r, category: "" }))
    .map((r) => `<a class="button ghost" href="#/maps/${REGION_MAP[r]}">${esc(r)}</a>`)
    .join("");
  return `<h1 class="page-title">Maps</h1>
    <p class="muted intro">Pick a region. These are simplified sketch maps drawn for this guide, not the game's maps.</p>
    <div class="world-scroll"><div class="world" id="world"><canvas id="world-canvas" aria-label="Sketch map of the Northern Kingdoms and their neighbours" role="img"></canvas>${shields}</div></div>
    <div class="region-links">${regionLinks}</div>`;
}

function mountWorld() {
  const box = document.getElementById("world");
  if (!box) return;
  const world = data.maps.get("world");
  const scroller = box.parentElement;
  const draw = () => {
    const w = Math.max(scroller.clientWidth, 560);
    const h = Math.round(w / world.aspect);
    box.style.width = `${w}px`;
    box.style.height = `${h}px`;
    drawWorld(setupCanvas(document.getElementById("world-canvas"), w, h), w, h, world);
    // On a narrow screen the map scrolls sideways; start with the westernmost shield (Skellige) in view.
    if (w > scroller.clientWidth) {
      const west = Math.min(...Object.values(world.anchors || {}).map((a) => a[0]));
      scroller.scrollLeft = Math.max(0, west * w - 34);
    }
  };
  draw();
  const observer = new ResizeObserver(() => draw());
  observer.observe(scroller);
  cleanup = () => observer.disconnect();
}

function mapEntries(mapId) {
  const groups = new Map();
  const regions = Object.keys(REGION_MAP).filter((r) => REGION_MAP[r] === mapId);
  for (const e of data.entries) {
    if (!inPlay(e) || !ui.mapKinds.has(e.kind)) continue;
    if (ui.hideTicked && done(e)) continue;
    const place = locate(e);
    let id;
    let pin;
    if (place && place.atlas === mapId) {
      id = `place:${place.name}`;
      pin = { x: place.x, y: place.y, label: place.name };
    } else if (!place && REGION_MAP[e.region] === mapId) {
      id = `region:${e.region}`;
      pin = { label: `Elsewhere in ${e.region}`, catchAll: true, region: e.region };
    } else continue;
    if (!groups.has(id)) groups.set(id, { id, ...pin, entries: [] });
    groups.get(id).entries.push(e);
  }
  for (const g of groups.values()) {
    const top = PIN_PRIORITY.find((k) => g.entries.some((e) => e.kind === k));
    g.colour = KIND_COLOURS[top] || "#FFFFFF";
    g.count = g.entries.length;
  }
  return { groups, regions };
}

function viewRegionMap(mapId) {
  const map = data.maps.get(mapId);
  if (!map || mapId === "world") return `<section class="panel"><h1>Not found</h1><p><a href="#/maps">Back to the world map</a></p></section>`;
  const chips = Object.keys(KINDS)
    .filter((k) => k !== "REFERENCE")
    .map((k) => `<button class="chip small${ui.mapKinds.has(k) ? " on" : ""}" aria-pressed="${ui.mapKinds.has(k)}" data-mapkind="${k}"><span class="dot" style="background:${KIND_COLOURS[k]}"></span>${esc(KINDS[k])}</button>`)
    .join("");
  return `<p class="crumbs"><a href="#/maps">World map</a> · <span>${esc(map.title)}</span></p>
    <h1 class="page-title">${esc(map.title)}</h1>
    <div class="map-cols"><div class="map-main">
    <div class="chips">${chips}</div>
    <div class="toolbar"><label class="switch"><input type="checkbox" id="hide-ticked"${ui.hideTicked ? " checked" : ""}> Hide ticked</label></div>
    <div class="map-frame"><div id="region-map" class="region-map"></div>
      <div class="map-tools"><button data-zoom="in" aria-label="Zoom in">+</button><button data-zoom="out" aria-label="Zoom out">−</button><button data-zoom="reset" aria-label="Fit the map">⤢</button></div>
      <div class="catchall" id="catchall"></div>
    </div>
    <p class="muted small">Drag to move. Pinch, use the buttons, or hold Ctrl and scroll to zoom. Pins sit at the town or landmark a page names, not the exact spot.</p>
    </div><div class="map-side">
    <section class="panel" id="pin-panel"></section>
    <section class="panel"><h2>Places on this map</h2><div id="place-list" class="place-list"></div></section>
    </div></div>`;
}

function mountRegionMap(mapId) {
  const host = document.getElementById("region-map");
  if (!host) return;
  const map = data.maps.get(mapId);
  const refresh = () => {
    const { groups } = mapEntries(mapId);
    const placed = [...groups.values()].filter((g) => !g.catchAll);
    const loose = [...groups.values()].filter((g) => g.catchAll);
    if (mapView) mapView.setPins(placed);
    else mapView = new RegionMapView(host, map, placed, (id) => showPin(id));
    mapView.selected = ui.pin;
    document.getElementById("catchall").innerHTML = loose
      .map((g) => `<button class="pin-button${ui.pin === g.id ? " on" : ""}" data-pin="${esc(g.id)}"><span class="dot" style="background:${g.colour}"></span>${esc(g.label)} (${g.count})</button>`)
      .join("");
    const all = [...groups.values()].sort((a, b) => !!a.catchAll - !!b.catchAll || a.label.localeCompare(b.label));
    document.getElementById("place-list").innerHTML = all.length
      ? all.map((g) => `<button class="chip small${ui.pin === g.id ? " on" : ""}" data-pin="${esc(g.id)}">${esc(g.label)} <span class="muted">${g.count}</span></button>`).join("")
      : '<p class="muted">Nothing to show with these filters.</p>';
    const current = ui.pin && groups.get(ui.pin);
    document.getElementById("pin-panel").innerHTML = current
      ? `<h2 class="split"><span>${esc(current.label)}</span><span class="act-count">${current.entries.filter(done).length} of ${current.count} done</span></h2><ul class="list">${current.entries
          .sort((a, b) => PIN_PRIORITY.indexOf(a.kind) - PIN_PRIORITY.indexOf(b.kind) || (a.level || 99) - (b.level || 99))
          .map((e) => entryRow(e, { showKind: true }))
          .join("")}</ul>`
      : '<p class="muted">Pick a pin to see what the guide has there.</p>';
  };
  const showPin = (id) => {
    ui.pin = id;
    refresh();
    const panel = document.getElementById("pin-panel");
    if (panel && window.innerWidth < 900) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  refresh();
  mapRefresh = refresh;
  pinHandler = showPin;
  cleanup = () => {
    if (mapView) mapView.destroy();
    mapView = null;
    mapRefresh = null;
  };
}

function viewSettings() {
  const s = store.get();
  const builds = store.BUILDS.map(
    (b) => `<label class="radio"><input type="radio" name="build" value="${b}"${s.build === b ? " checked" : ""}> ${BUILD_LABELS[b]}</label>`,
  ).join("");
  const ticked = Object.keys(s.done).length;
  const picked = Object.keys(s.picks).length;
  return `<h1 class="page-title">Settings</h1>
    ${store.canSave() ? "" : '<p class="panel warn">This browser is blocking storage, so progress lasts only until the page closes. Export it before you leave.</p>'}
    <div class="grid2">
    <section class="panel"><h2>Your build</h2><p class="muted">Guide pages show advice for this build. Hybrid shows all three.</p><div class="radios">${builds}</div></section>
    <section class="panel"><h2>Expansions</h2>
      <label class="switch"><input type="checkbox" data-setting="hos"${s.hos ? " checked" : ""}> Hearts of Stone</label>
      <label class="switch"><input type="checkbox" data-setting="baw"${s.baw ? " checked" : ""}> Blood and Wine</label>
      <p class="muted">Turned off, an expansion's quests leave Now, Story, Explore, Choices and the maps.</p></section>
    <section class="panel"><h2>Spoilers</h2><label class="switch"><input type="checkbox" data-setting="hideAhead"${s.hideAhead ? " checked" : ""}> Hide the story ahead</label>
      <p class="muted">Covers the names of main quests after your next one until you tap them.</p></section>
    <section class="panel"><h2>Progress</h2><p>${ticked} pages ticked, ${picked} choices logged. Progress is kept in this browser only.</p>
      <div class="actions"><button class="button" id="export">Export progress</button><label class="button ghost">Import progress<input type="file" id="import" accept="application/json,.json" hidden></label><button class="button danger" id="reset">Reset</button></div>
      <p class="muted" id="settings-msg" role="status"></p></section>
    <section class="panel"><h2>About</h2><p>Wolf's Path is a free fan guide. Content version ${esc(data.version || "")}. No tracking, no accounts and no adverts. Links inside guide pages open the source sites in a new tab.</p></section>
    </div>`;
}

// ---------- Router ----------

const view = document.getElementById("view");
let cleanup = null;
let mapRefresh = null;
let pinHandler = null;
let lastRoute = "";
let lastDetailsKey = "";

/** The search box and the main-story meter in the top bar (shown on a wide screen). */
function updateTop() {
  const meter = document.getElementById("meter");
  if (meter) {
    const list = data.missions.filter(inPlay);
    const n = list.filter(done).length;
    meter.innerHTML = `<span>Main story · ${n} of ${list.length}</span>${bar(n, list.length)}`;
  }
  const box = document.getElementById("global-search");
  if (box && document.activeElement !== box) box.value = ui.query;
}

function openInPane(id) {
  ui.open[ui.page] = id;
  const detail = document.getElementById("detail");
  detail.innerHTML = viewEntry(id, true);
  detail.scrollTop = 0;
  view.querySelectorAll(".pane-list .row.sel").forEach((r) => r.classList.remove("sel"));
  view.querySelector(`.pane-list a.row-main[href="#/entry/${encodeURIComponent(id)}"]`)?.closest(".row").classList.add("sel");
}

function parse() {
  const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  const [page, ...rest] = hash.split("/");
  return { page: page || "now", arg: rest.join("/") };
}

function render(keepScroll = false) {
  const { page, arg } = parse();
  const route = `${page}/${arg}`;
  const scroll = window.scrollY;
  // A tick on a region map only redraws the pins and the lists, so the map keeps its place and zoom.
  if (keepScroll && route === lastRoute && page === "maps" && arg && mapRefresh) {
    mapRefresh();
    return;
  }
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
  if (route !== lastRoute) ui.pin = null;
  ui.page = page;
  let html;
  let title = "";
  switch (page) {
    case "story":
      html = viewStory();
      title = "Story";
      break;
    case "explore": {
      const tab = (arg || "side").toUpperCase();
      ui.tab = EXPLORE_TABS.includes(tab) ? tab : "SIDE";
      html = viewExplore();
      title = "Explore";
      break;
    }
    case "entry": {
      html = viewEntry(arg);
      const e = data.byId.get(arg);
      title = e ? e.title : "Not found";
      break;
    }
    case "choices":
      html = viewChoices();
      title = "Choices";
      break;
    case "maps":
      html = arg ? viewRegionMap(arg) : viewMaps();
      title = arg && data.maps.get(arg) ? data.maps.get(arg).title : "Maps";
      break;
    case "settings":
      html = viewSettings();
      title = "Settings";
      break;
    default:
      html = viewNow();
      title = "Now";
  }
  // Keep the open spoiler sections open across re-renders, but only while the same set of choices is on screen.
  const detailsKey = `${route}|${wide() ? ui.group : ""}`;
  const openDetails = keepScroll && detailsKey === lastDetailsKey ? [...view.querySelectorAll("details")].map((d) => d.open) : [];
  // The two panes scroll on their own, so their places are kept the same way the page's is.
  const paneScroll = keepScroll && route === lastRoute ? [".pane-list", ".pane-detail"].map((q) => view.querySelector(q)?.scrollTop ?? 0) : null;
  view.dataset.page = page;
  view.dataset.sub = arg ? "sub" : "";
  view.innerHTML = html;
  document.title = `${title} · Wolf's Path`;
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("on", a.dataset.page === (page === "entry" ? "" : page || "now")));
  if (page === "maps") arg ? mountRegionMap(arg) : mountWorld();
  if (keepScroll) {
    window.scrollTo(0, scroll);
    view.querySelectorAll("details").forEach((d, i) => openDetails[i] && d.setAttribute("open", ""));
  } else {
    window.scrollTo(0, 0);
  }
  if (paneScroll) [".pane-list", ".pane-detail"].forEach((q, i) => view.querySelector(q) && (view.querySelector(q).scrollTop = paneScroll[i]));
  updateTop();
  lastRoute = route;
  lastDetailsKey = detailsKey;
}

// ---------- Events (delegated, so re-rendering never loses them) ----------

document.addEventListener("change", (event) => {
  const t = event.target;
  if (t.matches("input[data-tick]")) {
    const e = data.byId.get(t.dataset.tick);
    if (e) store.setDone(e.key, t.checked);
  } else if (t.matches("input[data-setting]")) {
    store.set(t.dataset.setting, t.checked);
  } else if (t.matches('input[name="build"]')) {
    store.set("build", t.value);
  } else if (t.id === "hide-ticked") {
    ui.hideTicked = t.checked;
    if (mapRefresh) mapRefresh();
  } else if (t.id === "import" && t.files && t.files[0]) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        store.importJson(String(reader.result));
        message("Progress imported.");
      } catch (err) {
        message(`Could not import: ${err.message}`);
      }
    };
    reader.readAsText(t.files[0]);
  }
});

document.addEventListener("click", (event) => {
  const t = event.target.closest("button, a");
  if (!t) return;
  const paneLink = wide() && (ui.page === "story" || ui.page === "explore") && t.matches('a[href^="#/entry/"]:not([data-full])') && t.closest(".panes");
  if (paneLink && !event.metaKey && !event.ctrlKey && !event.shiftKey && data.byId.get(decodeURIComponent(t.getAttribute("href").slice(8)))) {
    event.preventDefault();
    openInPane(decodeURIComponent(t.getAttribute("href").slice(8)));
  } else if (t.dataset.group) {
    ui.group = t.dataset.group;
    render(true);
    const detail = document.getElementById("detail");
    if (detail) detail.scrollTop = 0;
  } else if (t.dataset.back !== undefined) {
    event.preventDefault();
    if (history.length > 1) history.back();
    else location.hash = "#/explore";
  } else if (t.dataset.reveal) {
    revealed.add(t.dataset.reveal);
    render(true);
  } else if (t.dataset.choice) {
    store.pick(t.dataset.choice, t.dataset.option);
  } else if (t.dataset.mapkind) {
    const k = t.dataset.mapkind;
    if (ui.mapKinds.has(k)) ui.mapKinds.delete(k);
    else ui.mapKinds.add(k);
    t.classList.toggle("on", ui.mapKinds.has(k));
    t.setAttribute("aria-pressed", String(ui.mapKinds.has(k)));
    if (mapRefresh) mapRefresh();
  } else if (t.dataset.pin) {
    if (pinHandler) pinHandler(t.dataset.pin);
    if (mapView) mapView.select(t.dataset.pin);
  } else if (t.dataset.zoom && mapView) {
    if (t.dataset.zoom === "in") mapView.zoomBy(1.5);
    else if (t.dataset.zoom === "out") mapView.zoomBy(1 / 1.5);
    else mapView.reset();
  } else if (t.id === "export") {
    const blob = new Blob([store.exportJson()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `wolfs-path-progress-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    message("Progress saved as a file.");
  } else if (t.id === "reset") {
    if (confirm("Clear every tick, logged choice and setting in this browser? This cannot be undone unless you exported your progress.")) {
      store.reset();
      message("Progress cleared.");
    }
  }
});

document.addEventListener("input", (event) => {
  if (event.target.id === "search") {
    ui.query = event.target.value;
    const results = document.getElementById("results");
    if (results) results.innerHTML = exploreResults();
  } else if (event.target.id === "global-search") {
    // The top-bar search looks through every kind of page, so it always lands on Explore's "All" tab.
    ui.query = event.target.value;
    const at = parse();
    if (at.page !== "explore" || at.arg !== "all") location.hash = "#/explore/all";
    else {
      const results = document.getElementById("results");
      if (results) results.innerHTML = exploreResults();
    }
  }
});

document.addEventListener("keydown", (event) => {
  const box = document.getElementById("global-search");
  if (event.key === "/" && box && wide() && !event.metaKey && !event.ctrlKey && !event.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    event.preventDefault();
    box.focus();
    box.select();
  }
});

// Crossing between the phone and the wide layout redraws the page in the other shape.
wideQuery.addEventListener("change", () => data.entries.length && render(true));

function message(text) {
  const el = document.getElementById("settings-msg");
  if (el) el.textContent = text;
}

store.onChange(() => {
  const keep = document.getElementById("settings-msg")?.textContent;
  render(true);
  if (keep) message(keep);
});
window.addEventListener("hashchange", () => render(false));

// ---------- Start ----------

load()
  .then(() => render(false))
  .catch((err) => {
    view.innerHTML = `<section class="panel warn"><h1>The guide could not load</h1><p>${esc(err.message)}</p><p class="muted">Open the site through a web server (see README.md), not as a file.</p></section>`;
  });

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
