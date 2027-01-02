// Courses Garmin : lues dans runs.json du dépôt de synchro (écrit chaque nuit par la tâche GitHub de ce dépôt, ou à la demande : course.js).
// Gardées sur l'appareil sous leur propre clé : jamais dans data.json, ni dans l'export, ni dans la fusion de la synchro.
// Cycle de travail : réglage de cet appareil (clé séparée, non synchronisé), vide par défaut = aucune contrainte.
const RUNS_KEY = 'muscu.runs';
const CYCLE_KEY = 'muscu.cycle';
const RUNS_FMT = 2; // à augmenter quand cleanRun garde de nouveaux champs : les courses déjà reçues sont alors relues en entier

const runs = {
  list: [], sha: null, updatedAt: null,
  sug: null, // proposition écrite par Claude (suggestion.json), voir claudeSuggestion
  skip: null, // 'AAAA-MM-JJ' : pas de séance rapide jusqu'à ce jour compris, à la demande (seance-passee.json)
  load() {
    try { Object.assign(this, JSON.parse(localStorage.getItem(RUNS_KEY)) || {}); } catch (e) {}
    if (this.fmt !== RUNS_FMT) this.sha = null;
    this.list = Array.isArray(this.list) ? this.list.map(cleanRun).filter(Boolean) : [];
    this.sug = cleanSuggestion(this.sug);
    this.skip = cleanDay(this.skip);
  },
  save() {
    try { localStorage.setItem(RUNS_KEY, JSON.stringify({ fmt: RUNS_FMT, list: this.list, sha: this.sha, updatedAt: this.updatedAt, sug: this.sug, skip: this.skip })); } catch (e) {}
  },
};

// ---------- lecture (trust boundary : le fichier vient du dépôt) ----------
const fin = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
const cleanDay = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? v : null);
function cleanRun(x) {
  if (!x || typeof x.id !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(x.start)) return null;
  const laps = Array.isArray(x.laps)
    ? x.laps.filter((l) => l && fin(l.m, 1, 1e5) && fin(l.sec, 1, 1e5)).map((l) => ({ m: l.m, sec: l.sec, hrAvg: fin(l.hrAvg, 30, 250), hrMax: fin(l.hrMax, 30, 250) }))
    : null;
  const reps = x.reps && fin(x.reps.n, 1, 200) ? { n: x.reps.n, m: fin(x.reps.m, 1, 1e5), paceSecKm: fin(x.reps.paceSecKm, 60, 1800) } : null;
  return {
    id: x.id.slice(0, 40), start: x.start, title: str(x.title, 200) || '', note: str(x.note, 2000),
    kind: ['int', 'ef', 'x'].includes(x.kind) ? x.kind : 'ef',
    km: fin(x.km, 0, 500) || 0, durationSec: fin(x.durationSec, 0, 2e5) || 0, paceSecKm: fin(x.paceSecKm, 60, 1800),
    hrAvg: fin(x.hrAvg, 30, 250), hrMax: fin(x.hrMax, 30, 250), rpe: fin(x.rpe, 1, 10), feel: fin(x.feel, 0, 100), reps, laps,
    zonesSec: Array.isArray(x.zonesSec) && x.zonesSec.length === 5 && x.zonesSec.every((v) => fin(v, 0, 2e5) != null) ? x.zonesSec : null,
    effect: x.effect ? { aero: fin(x.effect.aero, 0, 5), anaero: fin(x.effect.anaero, 0, 5) } : null,
  };
}

// proposition écrite par la commande /prochaine-seance (dépôt muscu-data) ; mal formée -> null
// analyse des courses, écrite avec la proposition (champ absent des anciens fichiers) ; vide ou mal formée -> null
function cleanAnalysis(a) {
  if (!a || typeof a !== 'object') return null;
  const out = { runId: a.runId == null ? null : String(a.runId).slice(0, 40), summary: str(a.summary, 200), last: str(a.last, 1000), trend: str(a.trend, 1000), watch: str(a.watch, 500) };
  return out.summary || out.last || out.trend || out.watch ? out : null;
}
const SUG_TYPES = ['frac', 'tempo', 'ef', 'long', 'repos'];
function cleanSuggestion(x) {
  if (!x || !SUG_TYPES.includes(x.type) || !/^\d{4}-\d\d-\d\d$/.test(x.forDate) || typeof x.title !== 'string') return null;
  return { forDate: x.forDate, type: x.type, title: x.title.slice(0, 80), details: str(x.details, 600), reasons: str(x.reasons, 600),
    targetPaceSecKm: fin(x.targetPaceSecKm, 120, 900), basedOnRunId: x.basedOnRunId == null ? null : String(x.basedOnRunId).slice(0, 40), createdAt: str(x.createdAt, 40),
    explain: str(x.explain, 1200), analysis: cleanAnalysis(x.analysis) };
}

// lit un fichier JSON du dépôt de synchro -> { doc, sha }, null si absent
async function readRepoJson(name) {
  const r = await ghApi('/repos/' + sync.cfg.repo + '/contents/' + name);
  if (r.status === 404) return null;
  if (!r.ok) throw await apiFail(r);
  const j = await r.json();
  let b64 = j.content;
  if (!b64) { // fichier > 1 Mo : contenu lu par le blob, comme dans readRemote
    const b = await ghApi('/repos/' + sync.cfg.repo + '/git/blobs/' + j.sha);
    if (!b.ok) throw await apiFail(b);
    b64 = (await b.json()).content;
  }
  return { sha: j.sha, doc: () => JSON.parse(b64dec(b64)) };
}

// écrit un petit fichier JSON dans le dépôt de synchro ; modifié entre-temps ailleurs (409) : relu puis réessayé
async function writeRepoJson(name, doc, message) {
  for (let attempt = 0; ; attempt++) {
    const old = await readRepoJson(name);
    const r = await ghApi('/repos/' + sync.cfg.repo + '/contents/' + name, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: b64enc(JSON.stringify(doc)), ...(old && { sha: old.sha }) }) });
    if (r.ok) return;
    if (r.status !== 409 || attempt >= 3) throw await apiFail(r);
  }
}

// Passer la séance rapide prévue le jour day (null : annuler). Écrit dans le dépôt : le widget et la tâche de 7 h le lisent aussi.
const SKIP_FILE = 'seance-passee.json';
let skipBusy = false;
async function setSkip(day) {
  if (skipBusy) return;
  skipBusy = true;
  refreshView();
  try {
    await writeRepoJson(SKIP_FILE, { day }, day ? 'Séance rapide passée' : 'Séance rapide rétablie');
    runs.skip = day;
    runs.save();
    toast(day ? 'Séance rapide passée' : 'Séance rapide rétablie');
  } catch (e) { toast(friendlyError(e)); }
  skipBusy = false;
  refreshView();
}

// appelé par runSync après la synchro muscu ; une erreur ici ne fait pas échouer la synchro
async function fetchRuns() {
  const f = await readRepoJson('runs.json');
  if (f && f.sha !== runs.sha) {
    const doc = f.doc();
    runs.list = (Array.isArray(doc.runs) ? doc.runs : []).map(cleanRun).filter(Boolean);
    runs.sha = f.sha;
    runs.updatedAt = str(doc.updatedAt, 40);
  }
  const g = await readRepoJson('suggestion.json');
  runs.sug = g ? cleanSuggestion(g.doc()) : null;
  const before = runs.skip, k = await readRepoJson(SKIP_FILE);
  if (!skipBusy && runs.skip === before) runs.skip = k ? cleanDay((k.doc() || {}).day) : null; // changé pendant la lecture : on garde le choix fait ici
  runs.save();
}

// ---------- type de séance, d'après le titre « Lieu - contenu » ----------
const runLabel = (r) => (r.title.includes(' - ') ? r.title.split(' - ').slice(1).join(' - ').trim() : '');
// 'frac' fractionné, 'tempo' seuil ou tempo, 'long' sortie longue, 'ef' endurance fondamentale, 'autre' (tapis, rééducation)
function runType(r) {
  if (r.kind === 'x') return 'autre';
  const label = norm(runLabel(r));
  if (!label) return 'ef';
  if (/seuil|tempo|threshold/.test(label)) return 'tempo';
  if (/longue|\bsl\b/.test(label)) return 'long';
  if (/footing|endurance|\bef\b|\bz2\b|recup/.test(label)) return 'ef';
  return 'frac';
}
const RUN_TYPE_LABEL = { frac: 'Fractionné', tempo: 'Seuil / tempo', long: 'Sortie longue', ef: 'Endurance fondamentale', autre: 'Course' };
const isHard = (r) => ['frac', 'tempo'].includes(runType(r));
// « 6x800 3'50-4'00 » -> « 6x800 » : sert à faire tourner les fractionnés
function workoutKey(r) {
  const m = runLabel(r).match(/\d+\s*[x×]\s*\d+(?:[.,]\d+)?\s*(?:km|m|['’´])?/i);
  return m ? m[0].replace(/\s+/g, '').replace('×', 'x').toLowerCase() : norm(runLabel(r)).slice(0, 30);
}
// ressenti sur 10 : saisi dans Garmin (effort perçu), sinon « 8/10 » écrit dans le commentaire
function runEffort(r) {
  if (r.rpe != null) return r.rpe;
  const m = (r.note || '').match(/(\d+(?:[.,]\d)?)\s*\/\s*10/);
  return m ? fin(parseFloat(m[1].replace(',', '.')), 0, 10) : null;
}

// ---------- cycle de travail 2/2/3 ----------
// 14 jours à partir du lundi d'une grande semaine : travail lun mar, repos mer jeu, travail ven sam dim,
// puis repos lun mar, travail mer jeu, repos ven sam dim.
const CYCLE_WORK = [1, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0];
const cycleRef = () => { const v = localStorage.getItem(CYCLE_KEY); return /^\d{4}-\d\d-\d\d$/.test(v || '') ? v : null; };
function isWorkday(n, ref = cycleRef()) {
  if (!ref) return false;
  return CYCLE_WORK[(((n - dayNum(ref)) % 14) + 14) % 14] === 1;
}

// ---------- prochaine course ----------
const keyOfNum = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const weekdayOf = (n) => (n + 3) % 7; // 0 = lundi (le 1er janvier 1970 était un jeudi)
const runDay = (r) => dayNum(r.start.slice(0, 10));
const RUNS_PER_WEEK = 4;
const HARD_GAP_DAYS = 3;
// Base d'endurance exigée pour un seuil en plus du fractionné, sur les 28 jours d'avant (zones 1 et 2).
// 75 % : proche des répartitions qui progressent le mieux dans les études (77 % Muñoz 2014, 80 % Esteve-Lanao 2007).
// 150 min : calcul, pas une étude : 3 fois les 50 min d'intensité par semaine qu'apportent un fractionné et un seuil sur deux semaines.
const BASE_MIN = 150, BASE_PCT = 75;
function zone2Base(past, n) {
  const z = past.filter((r) => runDay(r) < n && runDay(r) >= n - 28 && r.zonesSec).map((r) => r.zonesSec);
  const easy = z.reduce((a, v) => a + v[0] + v[1], 0), total = z.reduce((a, v) => a + v.reduce((x, y) => x + y, 0), 0);
  return { min: Math.floor(easy / 240), pct: total ? Math.floor(100 * easy / total) : 0, ok: easy >= BASE_MIN * 240 && easy * 100 >= BASE_PCT * total };
}

// Règles (à ajuster, les mêmes que celles de Claude) : 3 à 4 courses par semaine (lundi-dimanche), un fractionné, plus un
// seuil si la base de zone 2 suffit (zone2Base), le reste en endurance fondamentale ; pas deux séances dures de suite, et au moins 3 jours entre
// elles ; pas de séance dure un jour travaillé. Cherche le premier jour possible à partir d'aujourd'hui (demain si une course est déjà faite aujourd'hui).
// -> { day, type, reasons: [texte], ref: course de référence ou null }
function nextRun(list, today, workday = (n) => isWorkday(n)) {
  const past = list.filter((r) => runDay(r) <= today).sort((a, b) => (a.start < b.start ? 1 : -1));
  const from = runs.skip ? Math.max(today, dayNum(runs.skip)) : today; // séance passée à l'avance : footing ce jour-là
  for (let n = from; n < from + 7; n++) {
    if (past.some((r) => runDay(r) === n)) continue;
    const monday = n - weekdayOf(n);
    const week = past.filter((r) => runDay(r) >= monday);
    if (week.length >= RUNS_PER_WEEK) continue;
    const reasons = hardBlockers(past, n, workday);
    if (!reasons.length) return { day: n, type: 'frac', reasons: ['séance rapide de la semaine pas encore faite'], ref: pickInterval(past) };
    if (week.some((r) => runType(r) === 'frac')) {
      const tempo = hardBlockers(past, n, workday, 'tempo');
      if (!tempo.length) return { day: n, type: 'tempo', reasons: ['fractionné déjà fait cette semaine, et assez de zone 2 pour ajouter un seuil'], ref: null };
      reasons.push(...tempo.filter((t) => !reasons.includes(t)));
    }
    return { day: n, type: 'ef', reasons, ref: past.find((r) => runType(r) === 'ef') || null };
  }
  return null;
}

// raisons d'interdire une séance dure (type : 'frac' ou 'tempo') le jour n (past : courses déjà faites, de la plus récente à la plus ancienne) ; [] = permise
function hardBlockers(past, n, workday = (d) => isWorkday(d), type = 'frac') {
  const done = past.filter((r) => runDay(r) < n);
  const lastHard = done.find(isHard), out = [];
  const week = done.filter((r) => isHard(r) && runDay(r) >= n - weekdayOf(n));
  if (runs.skip && n <= dayNum(runs.skip)) out.push('séance rapide passée à ta demande');
  if (done[0] && isHard(done[0])) out.push('dernière course dure : pas deux séances dures de suite');
  else if (lastHard && n - runDay(lastHard) < HARD_GAP_DAYS) out.push('moins de ' + HARD_GAP_DAYS + ' jours depuis la dernière séance dure');
  else if (week.length > 1 || week.some((r) => runType(r) === type)) out.push((type === 'tempo' ? 'seuil' : 'fractionné') + ' de la semaine déjà fait');
  if (type === 'tempo' || week.length) {
    const b = zone2Base(past, n);
    if (!b.ok) out.push('pas assez de zone 2 pour une deuxième séance rapide (' + b.min + ' min par semaine et ' + b.pct + ' % du temps, il faut ' + BASE_MIN + ' min et ' + BASE_PCT + ' %)');
  }
  if (workday(n)) out.push('jour travaillé : pas de séance dure');
  return out;
}

// proposition de Claude, si elle est encore valable : faite après la dernière course reçue, pour aujourd'hui ou plus tard,
// et conforme aux règles (sinon l'app revient à la proposition calculée par nextRun)
function claudeSuggestion(list, sug, today, workday = (d) => isWorkday(d)) {
  if (!sug) return null;
  const n = dayNum(sug.forDate);
  const past = list.filter((r) => runDay(r) <= today).sort((a, b) => (a.start < b.start ? 1 : -1));
  if (n < today || (past[0] && sug.basedOnRunId !== past[0].id)) return null; // une course est arrivée depuis : périmée
  if (['frac', 'tempo'].includes(sug.type) && hardBlockers(past, n, workday, sug.type).length) return null;
  if (sug.type === 'long' && workday(n)) return null;
  return { ...sug, day: n };
}

// fractionné à refaire : parmi ceux des 6 dernières semaines, celui fait le moins récemment (rotation) ;
// les blocs courts (500 m au plus : coûteux pour les muscles, FC peu fiable) seulement s'il n'y a rien d'autre
function pickInterval(past) {
  if (!past.length) return null;
  const recent = past.filter((r) => runType(r) === 'frac' && runDay(r) >= runDay(past[0]) - 42);
  const longer = recent.filter((r) => !r.reps || !r.reps.m || r.reps.m > 500);
  const last = new Map();
  for (const r of longer.length ? longer : recent) if (!last.has(workoutKey(r))) last.set(workoutKey(r), r); // past est du plus récent au plus ancien
  return [...last.values()].pop() || null;
}

// conseil d'allure pour refaire une séance : plus vite seulement si les deux derniers fractionnés ont été réussis (8/10 au plus)
function paceAdvice(r, list = runs.list) {
  const pace = r.reps ? r.reps.paceSecKm : r.paceSecKm;
  if (!pace) return null;
  const effort = runEffort(r);
  if (effort == null) return { pace, text: "Pas de ressenti noté la dernière fois : garde la même allure." };
  if (effort >= 9 || (r.feel != null && r.feel <= 25)) return { pace, text: 'Ressenti ' + fmtNum(effort) + '/10 la dernière fois : garde la même allure.' };
  const two = list.filter((x) => runType(x) === 'frac').sort((a, b) => (a.start < b.start ? 1 : -1)).slice(0, 2);
  const ok = two.length === 2 && [r, ...two].every((x) => runEffort(x) != null && runEffort(x) <= 8 && !(x.feel != null && x.feel <= 25));
  return ok ? { pace: pace - 2, text: 'Tes deux derniers fractionnés sont réussis : 2 s/km plus vite.' }
    : { pace, text: 'Garde la même allure : il faut deux fractionnés de suite à 8/10 ou moins pour accélérer.' };
}

// ---------- affichage ----------
const paceText = (s) => (s ? Math.floor(s / 60) + "'" + String(Math.round(s % 60)).padStart(2, '0') + '/km' : '—');
const kmText = (km) => fmtNum(Math.round(km * 10) / 10) + ' km';
const dayLabel = (n, today) => {
  if (n === today) return "Aujourd'hui";
  if (n === today + 1) return 'Demain';
  const s = new Date(n * 864e5).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const runSummary = (r) => [kmText(r.km), paceText(r.paceSecKm), r.hrAvg && r.hrAvg + ' bpm', runEffort(r) != null && 'effort ' + fmtNum(runEffort(r)) + '/10'].filter(Boolean).join(' · ');

const runName = (r) => runLabel(r) || RUN_TYPE_LABEL[runType(r)];
const FEEL_TEXT = ['très faible', 'faible', 'normal', 'fort', 'très fort']; // ressenti Garmin : 0, 25, 50, 75, 100

// carte d'une course (historique et détail d'un jour du calendrier)
const runCard = (r) => h('div', { class: 'card tap', onclick: () => viewRun(r) },
  h('div', { class: 'row between' }, h('b', { class: 'grow' }, runName(r)), h('span', { class: 'muted' }, fmtDate(Date.parse(r.start)))),
  h('div', { class: 'recap-item run-line' },
    h('span', { class: 'tag recap-sport is-run' }, 'Course'),
    h('div', { class: 'grow muted small' }, runSummary(r) + (r.note ? ' · 📝' : ''))));

// détail d'une course, en lecture seule (les corrections se font dans Garmin Connect)
function viewRun(r) {
  const ov = overlay();
  const tile = (v, label) => h('div', { class: 'tile' }, h('div', { class: 'tile-v' }, v), h('div', { class: 'muted small' }, label));
  const effort = runEffort(r);
  const zTotal = (r.zonesSec || []).reduce((a, v) => a + v, 0);
  const fx = r.effect && [r.effect.aero != null && 'aérobie ' + fmtNum(r.effect.aero), r.effect.anaero != null && 'anaérobie ' + fmtNum(r.effect.anaero)].filter(Boolean).join(' · ');
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' },
      h('div', { class: 'grow' }, h('h1', {}, runName(r)), h('div', { class: 'muted' }, fmtDate(Date.parse(r.start)) + (runLabel(r) ? ' · ' + RUN_TYPE_LABEL[runType(r)] : ''))),
      h('button', { class: 'btn', onclick: () => ov.close() }, 'Fermer')),
    h('div', { class: 'tiles' },
      tile(kmText(r.km), 'distance'), tile(fmtClock(r.durationSec), 'durée'), tile(paceText(r.paceSecKm), 'allure moyenne'),
      r.hrAvg && tile(r.hrAvg + ' bpm', 'FC moyenne'), r.hrMax && tile(r.hrMax + ' bpm', 'FC max'), effort != null && tile(fmtNum(effort) + '/10', 'effort perçu')),
    (r.note || r.feel != null) && h('div', { class: 'card' }, h('b', {}, 'Ressenti'),
      r.feel != null && h('p', { class: 'muted' }, 'Forme : ' + FEEL_TEXT[Math.round(r.feel / 25)]),
      r.note && h('p', { class: 'run-note' }, r.note)),
    r.laps && r.laps.length > 0 && h('div', { class: 'card' }, h('b', {}, 'Blocs'),
      r.reps && h('p', { class: 'muted small' }, r.reps.n + ' blocs, allure moyenne ' + paceText(r.reps.paceSecKm)),
      r.laps.map((l, i) => h('div', { class: 'histset' },
        h('span', { class: 'muted' }, (i + 1) + ' · ' + Math.round(l.m) + ' m'),
        h('span', {}, fmtClock(l.sec) + ' · ' + paceText(Math.round(l.sec / l.m * 1000)) + (l.hrMax ? ' · max ' + l.hrMax : ''))))),
    zTotal > 0 && h('div', { class: 'card' }, h('b', {}, 'Temps par zone cardiaque'),
      r.zonesSec.map((sec, i) => h('div', { class: 'wk zone' },
        h('span', { class: 'wk-l' }, 'Zone ' + (i + 1)),
        h('div', { class: 'wk-bar', role: 'img', 'aria-label': Math.round(sec / zTotal * 100) + ' % du temps' }, h('div', { class: 'wk-fill', style: 'width:' + (sec / zTotal) * 100 + '%' })),
        h('b', { class: 'wk-n' }, fmtClock(sec))))),
    fx && h('p', { class: 'muted small' }, "Effet d'entraînement Garmin (sur 5) : " + fx + '.')));
}

// séances de musculation et de course des 7 derniers jours (partagé avec le widget iPhone)
function recapItems(today) {
  return [
    ...finishedSessions().map((s) => ({ n: dayNum(dayKeyOf(s.start)), t: s.start, sport: 'Muscu', name: s.name, detail: s.exercises.length + ' exercice' + (s.exercises.length > 1 ? 's' : '') + ' · ' + fmtClock((s.end - s.start) / 1000), open: () => viewSession(s.id) })),
    ...runs.list.map((r) => ({ n: runDay(r), t: r.start, sport: 'Course', name: runLabel(r) || RUN_TYPE_LABEL[runType(r)], detail: (runLabel(r) ? RUN_TYPE_LABEL[runType(r)] + ' · ' : '') + runSummary(r), note: r.note, open: () => viewRun(r) })),
  ].filter((x) => x.n > today - 7 && x.n <= today);
}

// 7 derniers jours, musculation et course, du plus récent au plus ancien
function recapCard() {
  const today = dayNum(dayKeyOf(Date.now()));
  const items = recapItems(today);
  const card = h('div', { class: 'card' });
  if (!items.length) { card.append(h('p', { class: 'muted' }, 'Aucune séance ces 7 derniers jours.')); return card; }
  const days = [...new Set(items.map((x) => x.n))].sort((a, b) => b - a);
  const nRun = items.filter((x) => x.sport === 'Course').length, nStr = items.length - nRun;
  card.append(h('p', { class: 'muted' }, nStr + ' séance' + (nStr > 1 ? 's' : '') + ' de muscu · ' + nRun + ' course' + (nRun > 1 ? 's' : '')));
  for (const n of days) {
    card.append(h('div', { class: 'recap-day' }, dayLabel(n, today)));
    for (const x of items.filter((i) => i.n === n).sort((a, b) => (a.t < b.t ? -1 : 1))) {
      card.append(h('div', { class: 'recap-item' + (x.open ? ' tap' : ''), onclick: x.open },
        h('span', { class: 'tag recap-sport ' + (x.sport === 'Course' ? 'is-run' : 'is-str') }, x.sport),
        h('div', { class: 'grow' }, h('b', {}, x.name), h('div', { class: 'muted small' }, x.detail), x.note && h('div', { class: 'muted small' }, '« ' + x.note + ' »'))));
    }
  }
  return card;
}

// prochaine course : proposition de Claude si elle est valable, sinon calcul de l'app (partagé avec le widget iPhone)
// -> { day, title, pace (s/km ou null), c: proposition de Claude ou null, s: résultat de nextRun ou null }, null si semaine complète
function runPlan(today) {
  const c = claudeSuggestion(runs.list, runs.sug, today);
  if (c) return { day: c.day, title: c.title, pace: c.targetPaceSecKm, c, s: null };
  const s = nextRun(runs.list, today);
  if (!s) return null;
  const adv = s.type !== 'ef' && s.ref ? paceAdvice(s.ref) : null;
  return { day: s.day, title: s.type === 'frac' && s.ref ? 'Fractionné · ' + workoutKey(s.ref) : RUN_TYPE_LABEL[s.type], pace: adv && adv.pace, c: null, s };
}

// « Passer en footing facile » sous une séance rapide, puis « Annuler » tant que le jour n'est pas passé
function skipControl(plan, today) {
  if (!sync.on) return null;
  const type = plan.c ? plan.c.type : plan.s.type, day = keyOfNum(plan.day);
  if (['frac', 'tempo'].includes(type)) return h('button', { class: 'btn wide', disabled: skipBusy, onclick: () => setSkip(day) }, skipBusy ? 'Enregistrement…' : 'Passer en footing facile');
  if (runs.skip !== day || plan.day < today) return null;
  return h('div', {}, h('p', { class: 'muted small' }, 'Séance rapide passée. Pressé ou fatigué : 30 min suffisent. En cas de douleur : repos.'),
    h('button', { class: 'linkbtn', disabled: skipBusy, onclick: () => setSkip(null) }, 'Annuler et garder la séance rapide'));
}

// full : version de l'onglet Course, avec l'explication détaillée
function runSuggestionCard(full = false) {
  const card = h('div', { class: 'card' }, h('b', {}, 'Prochaine course'));
  if (!runs.list.length) {
    card.append(h('p', { class: 'muted' }, sync.on ? 'Aucune course reçue pour le moment.' : 'Active la synchronisation (Réglages) pour recevoir tes courses Garmin.'));
    return card;
  }
  const today = dayNum(dayKeyOf(Date.now()));
  const plan = runPlan(today);
  if (!plan) { card.append(h('p', { class: 'muted' }, 'Semaine complète : repos jusqu\'à lundi.')); return card; }
  const { c, s } = plan;
  if (c) {
    card.append(h('div', { class: 'eyebrow' }, dayLabel(c.day, today) + ' · proposé par Claude'), h('div', { class: 'run-next' }, c.title));
    if (c.details) card.append(h('p', {}, c.details));
    if (c.targetPaceSecKm) card.append(h('p', {}, 'Objectif : ', h('b', {}, paceText(c.targetPaceSecKm))));
    if (full && c.explain) card.append(fold('why', 'Pourquoi cette séance ?', c.explain.split('\n').filter((l) => l.trim()).map((l) => { // « Pourquoi ce jour : … » : l'intitulé en gras
      const [, head, rest] = l.match(/^(.{1,45}?\s?:)(\s.*)$/) || [null, '', l];
      return h('p', { class: 'run-note' }, head && h('b', {}, head), rest);
    })));
    else if (c.reasons) card.append(h('p', { class: 'muted small' }, 'Pourquoi : ' + c.reasons));
    card.append(skipControl(plan, today) || '');
    return card;
  }
  card.append(h('div', { class: 'eyebrow' }, dayLabel(s.day, today) + " · calculé par l'app"), h('div', { class: 'run-next' }, plan.title));
  if (s.type === 'ef') {
    const efs = runs.list.filter((r) => runType(r) === 'ef').sort((a, b) => (a.start < b.start ? 1 : -1)).slice(0, 5);
    const mins = efs.length ? Math.round(efs.map((r) => r.durationSec).sort((a, b) => a - b)[Math.floor(efs.length / 2)] / 60) : null;
    card.append(h('p', { class: 'muted' }, 'En zone 2, facile' + (mins ? ', environ ' + mins + ' min (comme tes derniers footings)' : '') + '.'));
  } else if (s.type === 'tempo') {
    card.append(h('p', { class: 'muted' }, '2 blocs de 10 min à allure soutenue mais contrôlée (effort 7/10), 2 min de récupération. Mets « seuil » dans le titre Garmin.'));
  } else if (s.ref) {
    const adv = paceAdvice(s.ref);
    card.append(h('p', { class: 'muted' }, 'Dernière fois (' + dayLabel(runDay(s.ref), today).toLowerCase() + ') : ' + (s.ref.reps ? s.ref.reps.n + ' blocs à ' + paceText(s.ref.reps.paceSecKm) : runSummary(s.ref)) + '.'));
    if (adv) card.append(h('p', {}, 'Objectif : ', h('b', {}, paceText(adv.pace)), h('span', { class: 'muted small' }, '  ' + adv.text)));
  }
  card.append(h('p', { class: 'muted small' }, 'Pourquoi : ' + s.reasons.join(' ; ') + '.'));
  card.append(skipControl(plan, today) || '');
  if (full) card.append(h('p', { class: 'muted small' }, 'Claude écrit une proposition détaillée chaque matin vers 7 h, et après une synchro Garmin qui apporte une nouvelle course.'));
  const monday = today - weekdayOf(today);
  const wk = runs.list.filter((r) => runDay(r) >= monday && runDay(r) <= today).length;
  card.append(h('p', { class: 'muted small' }, 'Cette semaine : ' + wk + ' course' + (wk > 1 ? 's' : '') + ' sur 3 à 4.' + (cycleRef() ? '' : ' Cycle de travail non réglé (Réglages).')));
  return card;
}

// carte des Réglages : courses reçues et cycle de travail
function runSettingsCard() {
  const ref = cycleRef();
  const input = h('input', { type: 'date', value: ref || '', 'aria-label': "Premier jour d'une grande semaine" });
  const today = dayNum(dayKeyOf(Date.now()));
  return h('div', { class: 'card' },
    h('p', { class: 'muted' }, runs.list.length ? runs.list.length + ' courses reçues' + (runs.updatedAt ? ', mises à jour le ' + fmtDate(Date.parse(runs.updatedAt)) : '') + '.' : 'Aucune course reçue (elles arrivent avec la synchronisation).'),
    h('p', { class: 'muted' }, "Cycle 2/2/3 : choisis le lundi d'une grande semaine (5 jours travaillés). Aucune séance dure n'est proposée un jour travaillé. Ce réglage reste sur cet appareil."),
    h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Lundi de grande semaine'), input),
    ref && h('p', { class: 'muted small' }, "Aujourd'hui : " + (isWorkday(today) ? 'jour travaillé' : 'repos') + ' · demain : ' + (isWorkday(today + 1) ? 'jour travaillé' : 'repos') + '.'),
    h('button', { class: 'btn primary wide', onclick: () => {
      if (input.value && weekdayOf(dayNum(input.value)) !== 0) return toast('Choisis un lundi');
      try { if (input.value) localStorage.setItem(CYCLE_KEY, input.value); else localStorage.removeItem(CYCLE_KEY); } catch (e) {}
      toast(input.value ? 'Cycle enregistré' : 'Cycle effacé');
      refreshView();
    } }, 'Enregistrer le cycle'));
}

runs.load();
