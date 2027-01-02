// Progression par exercice : liste des exercices pratiqués + détail (indicateurs, graphiques, tableau).

const RANGES = [['all', 'Tout', null], ['12m', '1 an', 365 * DAY], ['6m', '6 mois', 182 * DAY], ['3m', '3 mois', 91 * DAY]];
const round1 = (v) => Math.round(v * 10) / 10;
const fmtInt = (v) => Math.round(v).toLocaleString('fr-FR');
const sum = (a) => a.reduce((x, y) => x + y, 0);

// Une entrée par séance terminée où l'exercice a été fait (séries validées uniquement)
function exHistory(exId) {
  return store.data.sessions
    .filter((s) => s.end)
    .sort((a, b) => a.start - b.start)
    .flatMap((s) => {
      const sets = s.exercises.filter((e) => e.exId === exId).flatMap((e) => e.sets.filter((x) => x.done));
      if (!sets.length) return [];
      const rirs = sets.filter((x) => x.rir != null).map((x) => x.rir);
      return [{
        t: s.start, sid: s.id, sets,
        maxKg: Math.max(...sets.map((x) => x.kg || 0)),
        reps: sum(sets.map((x) => x.reps || 0)),
        vol: sum(sets.map((x) => (x.kg || 0) * (x.reps || 0))),
        rir: rirs.length ? sum(rirs) / rirs.length : null,
      }];
    });
}

// ---------- liste ----------

let progressSport = 'muscu'; // 'muscu' | 'poids' | 'calendrier'
let progressView = 'exos'; // dans Muscu : 'exos' | 'records'

// Les trois mouvements de base, avec leurs variantes qui comptent pour le même record
// (barre hexagonale comprise ; le soulevé de terre roumain ou jambes tendues n'en fait pas partie).
const BIG3 = [
  { label: 'Squat', ids: ['Barbell_Squat', 'Barbell_Full_Squat', 'Olympic_Squat', 'Wide_Stance_Barbell_Squat'] },
  { label: 'Soulevé de terre', ids: ['Barbell_Deadlift', 'Sumo_Deadlift', 'Trap_Bar_Deadlift'] },
  { label: 'Développé couché', ids: ['Barbell_Bench_Press_-_Medium_Grip', 'Bench_Press_-_Powerlifting', 'Wide-Grip_Barbell_Bench_Press'] },
];
// meilleure charge et meilleur 1RM estimé parmi les variantes -> { kg, e1rm, id } (id : exercice à ouvrir)
function big3Best(ids) {
  let kg = null, est = null;
  for (const id of ids) {
    const r = exerciseRecords(id);
    if (r.kg && (!kg || r.kg.v > kg.v)) kg = { ...r.kg, id };
    if (r.e1rm && (!est || r.e1rm.v > est.v)) est = { ...r.e1rm, id };
  }
  return { kg, e1rm: est, id: kg ? kg.id : null };
}
function big3Card() {
  const bests = BIG3.map((b) => ({ ...b, best: big3Best(b.ids) }));
  const total = bests.reduce((a, b) => a + (b.best.kg ? b.best.kg.v : 0), 0);
  return h('div', { class: 'big3' },
    bests.map((b) => h(b.best.id ? 'button' : 'div', { class: 'tile big3-t', type: b.best.id ? 'button' : null, onclick: b.best.id ? () => openProgress(b.best.id) : null },
      h('div', { class: 'muted small' }, b.label),
      h('div', { class: 'big3-v' }, b.best.kg ? fmtNum(b.best.kg.v) + ' kg' : '—'),
      h('div', { class: 'muted small' }, b.best.kg ? '× ' + b.best.kg.reps + ' · ' + new Date(b.best.kg.t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : 'pas encore fait'),
      b.best.e1rm && h('div', { class: 'small big3-e' }, '1RM ≈ ' + Math.round(b.best.e1rm.v) + ' kg'))),
    total > 0 && h('div', { class: 'big3-total muted small' }, 'Total des trois : ', h('b', {}, fmtNum(round1(total)) + ' kg')));
}

// Onglet Progrès : Muscu (exercices et records) ou Poids de corps ; la course a son propre onglet (course.js)
function renderProgressTab(root) {
  const content = h('div');
  const seg = (views, value, set) => h('div', { class: 'seg' }, views.map(([k, l]) => h('button', { class: 'seg-b' + (value === k ? ' on' : ''), 'aria-pressed': String(value === k), onclick: () => { set(k); renderProgressTab(root); } }, l)));
  const muscu = progressSport === 'muscu';
  root.replaceChildren(h('div', { class: 'pad' }, [
    h('h1', {}, 'Progrès'),
    seg([['muscu', 'Muscu'], ['poids', 'Poids'], ['calendrier', 'Calendrier']], progressSport, (k) => { progressSport = k; }),
    muscu && [h('h2', {}, '🏆 Records principaux'), big3Card(), seg([['exos', 'Exercices'], ['records', 'Records']], progressView, (k) => { progressView = k; })],
    content]));
  if (progressSport === 'calendrier') renderCalendar(content);
  else if (!muscu) renderWeight(content);
  else if (progressView === 'records') renderRecordsList(content);
  else renderProgressList(content);
}

function renderProgressList(container) {
  const q = h('input', { type: 'search', placeholder: 'Rechercher un exercice (français ou anglais)', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, oninput: render });
  const list = h('div');
  setChildren(container, q, list);

  const rows = [...new Set(store.data.sessions.filter((s) => s.end).flatMap((s) => s.exercises.map((e) => e.exId)))]
    .map((id) => ({ id, hist: exHistory(id) }))
    .filter((r) => r.hist.length)
    .map((r) => ({ ...r, last: r.hist[r.hist.length - 1], hay: norm(lib.fr(r.id) + ' ' + lib.frDefault(r.id) + ' ' + lib.en(r.id)) }))
    .sort((a, b) => b.last.t - a.last.t);

  function render() {
    const tokens = norm(q.value).split(/\s+/).filter(Boolean);
    const res = rows.filter((r) => tokens.every((t) => r.hay.includes(t)));
    setChildren(list,
      rows.length === 0 && h('p', { class: 'muted' }, 'Termine une séance pour voir ta progression ici.'),
      rows.length > 0 && res.length === 0 && h('p', { class: 'muted' }, 'Aucun exercice trouvé.'),
      res.map((r) => h('div', { class: 'card tap', onclick: () => openProgress(r.id) },
        h('div', { class: 'row between' },
          h('div', { class: 'grow' }, h('b', {}, lib.fr(r.id)), lib.fr(r.id) !== lib.en(r.id) && h('div', { class: 'en' }, lib.en(r.id))),
          h('span', { class: 'muted' }, '›')),
        h('div', { class: 'muted small' },
          r.hist.length + ' séance' + (r.hist.length > 1 ? 's' : '') + ' · dernière : ' +
          new Date(r.last.t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' · ' +
          (r.last.maxKg ? fmtNum(round1(r.last.maxKg)) + ' kg max' : r.last.reps + ' reps')))));
  }
  render();
}

// ---------- détail ----------

// carte "Records" d'un exercice (charge max, 1RM estimé, reps max au poids du corps)
function recordsCard(exId) {
  const lines = recordLines(exerciseRecords(exId));
  if (!lines.length) return null;
  return h('div', { class: 'card' }, h('b', {}, '🏆 Records'),
    lines.map(([label, value, t]) => h('div', { class: 'histset' }, h('span', { class: 'muted' }, label), h('span', {}, h('b', {}, value), h('span', { class: 'muted small' }, '  ' + shortDate(t))))));
}

function openProgress(exId) {
  const ov = overlay();
  const body = h('div', { class: 'pad' });
  ov.el.append(body);
  let range = 'all';
  const all = exHistory(exId);
  const bodyweight = all.every((p) => p.maxKg === 0);

  function tile(label, value, sub, subClass) {
    return h('div', { class: 'tile' }, h('div', { class: 'muted small' }, label), h('div', { class: 'tile-v' }, value), sub && h('div', { class: 'small ' + (subClass || 'muted') }, sub));
  }

  function render() {
    const scroll = ov.el.scrollTop;
    const cut = RANGES.find((r) => r[0] === range)[2];
    const hist = cut ? all.filter((p) => p.t >= Date.now() - cut) : all;
    const key = bodyweight ? 'reps' : 'maxKg';
    const unit = bodyweight ? 'reps' : 'kg';
    const fmt = (v) => fmtNum(round1(v));

    // indicateurs
    let tiles = null;
    if (hist.length) {
      const best = hist.reduce((b, p) => (p[key] > b[key] ? p : b), hist[0]);
      const first = hist[0][key], last = hist[hist.length - 1][key];
      const d = round1(last - first), pct = first ? Math.round(((last - first) / first) * 100) : null;
      const evo = hist.length < 2 ? tile('Évolution', '—', 'une seule séance')
        : d > 0 ? tile('Évolution', '▲ +' + fmt(d) + ' ' + unit, pct != null ? '+' + pct + ' %' : '', 'up')
        : d < 0 ? tile('Évolution', '▼ −' + fmt(-d) + ' ' + unit, pct != null ? pct + ' %' : '')
        : tile('Évolution', '= stable', '');
      tiles = h('div', { class: 'tiles' },
        tile(bodyweight ? 'Meilleure séance' : 'Charge max', fmt(best[key]) + ' ' + unit, new Date(best.t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })),
        tile('Séances', String(hist.length), cut ? 'sur la période' : 'au total'),
        evo);
      if (hist.length > 1) tiles.append(h('p', { class: 'muted small tiles-note' }, 'Évolution : entre la première et la dernière séance de la période.'));
    }

    const metrics = [
      { title: 'Charge max', unit: 'kg', get: (p) => p.maxKg, fmt: (v) => fmt(v), minStep: 0.5, skip: bodyweight },
      { title: 'Répétitions totales', unit: 'reps', get: (p) => p.reps, fmt: (v) => fmtInt(v), minStep: 1 },
      { title: 'Volume (kg × reps)', unit: 'kg', get: (p) => p.vol, fmt: (v) => fmtInt(v), minStep: 1, skip: bodyweight },
    ].filter((m) => !m.skip);

    const charts = metrics.map((m) => {
      const host = h('div');
      m.host = host;
      return h('div', { class: 'card' },
        h('div', { class: 'row between' }, h('b', {}, m.title), hist.length && h('span', { class: 'muted small' }, 'dernier : ' + m.fmt(m.get(hist[hist.length - 1])) + ' ' + m.unit)),
        host);
    });

    setChildren(body,
      h('div', { class: 'row between' },
        h('div', { class: 'grow' }, h('h1', {}, lib.fr(exId)), lib.fr(exId) !== lib.en(exId) && h('div', { class: 'en' }, lib.en(exId))),
        h('button', { class: 'btn', onclick: () => ov.close() }, 'Fermer')),
      h('div', { class: 'seg' }, RANGES.map(([k, l]) => h('button', { class: 'seg-b' + (range === k ? ' on' : ''), onclick: () => { range = k; render(); } }, l))),
      hist.length === 0 && h('p', { class: 'muted' }, 'Aucune séance sur cette période.'),
      tiles,
      bodyweight && hist.length > 0 && h('p', { class: 'muted small' }, 'Exercice au poids du corps : seules les répétitions sont suivies.'),
      hist.length > 0 && recordsCard(exId),
      hist.length > 0 && charts,
      hist.length > 0 && h('details', { class: 'card tablewrap' },
        h('summary', {}, 'Voir le tableau'),
        h('table', {},
          h('thead', {}, h('tr', {}, ['Date', bodyweight ? '' : 'Charge max', 'Reps', bodyweight ? '' : 'Volume', 'RIR moy.'].filter(Boolean).map((c) => h('th', {}, c)))),
          h('tbody', {}, [...hist].reverse().map((p) => h('tr', {},
            h('td', {}, new Date(p.t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })),
            !bodyweight && h('td', {}, fmt(p.maxKg) + ' kg'),
            h('td', {}, String(p.reps)),
            !bodyweight && h('td', {}, fmtInt(p.vol)),
            h('td', {}, p.rir == null ? '—' : fmtNum(round1(p.rir)))))))));

    // les graphiques se mesurent une fois dans le document
    if (hist.length) metrics.forEach((m) => lineChart(m.host, {
      label: m.title, unit: m.unit, fmtVal: m.fmt, minStep: m.minStep,
      points: hist.map((p) => ({
        t: p.t, v: m.get(p),
        tip: ['Séries : ' + p.sets.map(setText).join(' · '), p.rir != null ? 'RIR moyen : ' + fmtNum(round1(p.rir)) : null].filter(Boolean),
      })),
    }));
    ov.el.scrollTop = scroll;
  }
  render();
}
