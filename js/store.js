// One playthrough, kept in localStorage. Every access is guarded so the site still works (without saving) when
// storage is blocked, as in some private windows.

const KEY = "wolfs-path:v1";
const BUILDS = ["combat", "signs", "alchemy", "hybrid", "none"];

function fresh() {
  return { version: 1, done: {}, picks: {}, build: "hybrid", hos: true, baw: true, hideAhead: false };
}

function clean(raw) {
  const s = fresh();
  if (!raw || typeof raw !== "object") return s;
  if (raw.done && typeof raw.done === "object") for (const [k, v] of Object.entries(raw.done)) if (v === true) s.done[k] = true;
  if (raw.picks && typeof raw.picks === "object") for (const [k, v] of Object.entries(raw.picks)) if (typeof v === "string") s.picks[k] = v;
  if (BUILDS.includes(raw.build)) s.build = raw.build;
  for (const flag of ["hos", "baw", "hideAhead"]) if (typeof raw[flag] === "boolean") s[flag] = raw[flag];
  return s;
}

let state = fresh();
let saving = true;
try {
  const text = window.localStorage.getItem(KEY);
  if (text) state = clean(JSON.parse(text));
} catch (e) {
  saving = false;
}

const listeners = new Set();

function save() {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
    saving = true;
  } catch (e) {
    saving = false;
  }
  listeners.forEach((fn) => fn());
}

export const store = {
  BUILDS,
  get: () => state,
  canSave: () => saving,
  onChange: (fn) => listeners.add(fn),
  isDone: (key) => state.done[key] === true,
  setDone(key, value) {
    if (value) state.done[key] = true;
    else delete state.done[key];
    save();
  },
  pick(choiceId, optionId) {
    if (state.picks[choiceId] === optionId) delete state.picks[choiceId];
    else state.picks[choiceId] = optionId;
    save();
  },
  set(field, value) {
    state[field] = value;
    save();
  },
  exportJson: () => JSON.stringify({ app: "wolfs-path", exported: new Date().toISOString(), ...state }, null, 2),
  importJson(text) {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== "object" || (!raw.done && !raw.picks)) throw new Error("This file does not look like Wolf's Path progress.");
    state = clean(raw);
    save();
  },
  reset() {
    state = fresh();
    save();
  },
};
