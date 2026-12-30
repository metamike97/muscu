// Course > Statistiques : mêmes calculs que le tableau de bord Garmin local (semaines, allure d'endurance, fractionnés, zones).
// Allures en secondes/km : tracées en négatif pour que « plus haut » veuille dire « plus rapide ».

const RUN_RANGES = RANGES.filter((r) => r[0] !== 'all'); // runs.json garde 12 mois : « Tout » ferait doublon avec « 1 an »
let runRange = '6m';
let intervalClass = null; // null = classe de la dernière séance

const mean = (a) => (a.length ? sum(a) / a.length : null);
const runWeek = (r) => runDay(r) - weekdayOf(runDay(r)); // lundi de la semaine

// [{ monday, km }] des n dernières semaines, de la plus ancienne à celle en cours
function weeklyKm(list, today, n) {
  const last = today - weekdayOf(today);
  return Array.from({ length: n }, (_, i) => {
    const monday = last - 7 * (n - 1 - i);
    return { monday, km: sum(list.filter((r) => runWeek(r) === monday).map((r) => r.km)) };
  });
}

// sorties d'endurance comparables entre elles : 5 km ou plus, au moins 80 % du temps en zones 1 et 2
const easyShare = (r) => { const t = r.zonesSec ? sum(r.zonesSec) : 0; return t ? (r.zonesSec[0] + r.zonesSec[1]) / t : 0; };
const cleanEasyRuns = (list) => list.filter((r) => r.kind === 'ef' && r.km >= 5 && r.paceSecKm && easyShare(r) >= 0.8);
// allure d'endurance au jour n : moyenne des 3 meilleures sorties comparables sur 6 semaines (2 au minimum)
function easyLevel(clean, n) {
  const best = clean.filter((r) => runDay(r) <= n && runDay(r) > n - 42).sort((a, b) => a.paceSecKm - b.paceSecKm).slice(0, 3);
  return best.length < 2 ? null : { pace: mean(best.map((r) => r.paceSecKm)), hr: mean(best.filter((r) => r.hrAvg).map((r) => r.hrAvg)), n: best.length };
}

const INTERVAL_CLASSES = [
  ['court', 'Courts', 'jusqu\'à 500 m', (m) => m <= 500],
  ['moyen', 'Moyens', 'de 500 m à 1,2 km', (m) => m > 500 && m <= 1200],
  ['long', 'Longs', 'de plus de 1,2 km', (m) => m > 1200],
];
// Séances rapides dont l'allure des blocs est comparable : titre « N x … » (les pyramides mélangent les longueurs),
// blocs de 200 m ou plus (les 30/30 sont trop imprécis).
// La montre découpe parfois un bloc de 2 km en 2 tours de 1 km : si le total correspond, le titre donne la longueur.
function measuredIntervals(list) {
  return list.flatMap((r) => {
    const m = /(\d+)\s*x\s*(\d+(?:[.,]\d+)?)\s*(km)?/i.exec(r.title);
    if (r.kind !== 'int' || !r.reps || !m || r.reps.m < 200 || r.reps.paceSecKm < 150 || r.reps.paceSecKm > 420) return [];
    const n = +m[1], dist = parseFloat(m[2].replace(',', '.')) * (m[3] ? 1000 : 1);
    const total = r.reps.n * r.reps.m;
    return [dist >= 200 && Math.abs(n * dist - total) <= total * 0.05 ? { ...r, reps: { ...r.reps, n, m: dist } } : r];
  });
}

// Temps projetés sur 5 et 10 km : fourchette tirée de l'allure moyenne des blocs (750 m ou plus) des 3 dernières séances rapides,
// sur 6 semaines -> { block (s/km), n, k5: [s, s], k10: [s, s] }, null s'il y en a moins de 2.
// shortcut: marges prudentes choisies à la main (5 km = blocs + 6 à 12 s/km ; 10 km = 5 km x 2,195 à 2,24), à recaler sur un vrai test de 5 km.
function raceForecast(list, today) {
  const best = measuredIntervals(list).filter((r) => runType(r) === 'frac' && r.reps.m >= 750 && runDay(r) <= today && runDay(r) > today - 42)
    .sort((a, b) => (a.start < b.start ? 1 : -1)).slice(0, 3);
  if (best.length < 2) return null;
  const block = mean(best.map((r) => r.reps.paceSecKm));
  const k5 = [(block + 6) * 5, (block + 12) * 5];
  return { block, n: best.length, k5, k10: [k5[0] * 2.195, k5[1] * 2.24] };
}
const raceTime = (s) => { const r = Math.round(s / 10) * 10; return Math.floor(r / 60) + "'" + String(r % 60).padStart(2, '0'); };
const rangeText = ([a, b]) => raceTime(a) + ' – ' + raceTime(b);

const paceShort = (v) => paceText(Math.round(Math.abs(v))).replace('/km', '');
const dayTime = (n) => n * DAY + DAY / 2; // midi UTC : bonne date affichée en France toute l'année

function renderRunProgress(container) {
  const today = dayNum(dayKeyOf(Date.now()));
  if (!runs.list.length) {
    setChildren(container, h('p', { class: 'muted' }, sync.on ? 'Aucune course reçue pour le moment.' : 'Active la synchronisation (Réglages) pour recevoir tes courses Garmin.'));
    return;
  }
  const from = today - Math.round(RUN_RANGES.find((r) => r[0] === runRange)[2] / DAY);
  const inRange = runs.list.filter((r) => runDay(r) > from && runDay(r) <= today).sort((a, b) => (a.start < b.start ? -1 : 1));
  const redraw = () => { const y = window.scrollY; renderRunProgress(container); window.scrollTo(0, y); };
  const seg = (items, value, set) => h('div', { class: 'seg' }, items.map(([k, l]) => h('button', { class: 'seg-b' + (k === value ? ' on' : ''), 'aria-pressed': String(k === value), onclick: () => { set(k); redraw(); } }, l)));
  // tableau repliable : les valeurs du graphique, chaque ligne ouvre la course
  const table = (list, value) => h('details', { class: 'tablewrap' }, h('summary', {}, 'Voir les séances'),
    [...list].reverse().map((r) => h('div', { class: 'histset run-row', onclick: () => viewRun(r) },
      h('span', { class: 'muted' }, shortDate(Date.parse(r.start))), h('span', {}, value(r)))));

  // --- temps projetés
  const fc = raceForecast(runs.list, today);
  const raceCard = h('div', { class: 'card' },
    h('b', {}, 'Temps projetés'),
    !fc ? h('p', { class: 'muted small' }, 'Il faut au moins 2 séances à blocs de 800 m ou plus sur 6 semaines.') : [
      h('div', { class: 'races' }, [['5 km', fc.k5], ['10 km', fc.k10]].map(([label, t]) =>
        h('div', {}, h('div', { class: 'muted small' }, label), h('div', { class: 'tile-v' }, rangeText(t))))),
      h('p', { class: 'muted small' }, 'Estimation, pas une mesure : d\'après tes ' + fc.n + ' dernières séances à blocs longs (' + paceText(Math.round(fc.block)) + ' en moyenne). Le 10 km est le moins sûr. Un test de 5 km rendrait ces temps plus fiables.')]);

  // --- kilomètres par semaine
  const weeks = weeklyKm(runs.list, today, 12);
  const now = weeks[11].km, usual = mean(weeks.slice(3, 11).map((w) => w.km));
  const top = Math.max(...weeks.map((w) => w.km), 1);
  const kmCard = h('div', { class: 'card' },
    h('b', {}, 'Kilomètres par semaine'),
    h('p', { class: 'muted small' }, 'Cette semaine : ' + kmText(now) + ' · moyenne des 8 précédentes : ' + kmText(usual)),
    h('div', { class: 'bars' }, weeks.map((w, i) => {
      const date = new Date(dayTime(w.monday)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'numeric' });
      return h('div', { class: 'bar' + (i === 11 ? ' now' : ''), role: 'img', 'aria-label': 'Semaine du ' + date + ' : ' + kmText(w.km) },
        h('span', { class: 'bar-v' }, w.km ? String(Math.round(w.km)) : '–'),
        h('div', { class: 'bar-f', style: 'height:' + Math.round((w.km / top) * 90) + 'px' }),
        h('span', { class: 'bar-d' }, (11 - i) % 3 === 0 ? date : ''));
    })),
    h('p', { class: 'muted small' }, '12 dernières semaines, du lundi au dimanche. En bleu vif : la semaine en cours.'));

  // --- endurance fondamentale
  const clean = cleanEasyRuns(runs.list);
  const level = easyLevel(clean, today), before = easyLevel(clean, today - 91);
  const diff = level && before ? Math.round(level.pace - before.pace) : null;
  const trend = [];
  for (let n = today; n > from; n -= 7) { const l = easyLevel(clean, n); if (l) trend.unshift({ t: dayTime(n), v: -l.pace, tip: ['FC moyenne : ' + Math.round(l.hr) + ' bpm'] }); }
  const easyHost = h('div');
  const cleanIn = clean.filter((r) => inRange.includes(r));
  const easyCard = h('div', { class: 'card' },
    h('b', {}, 'Allure en endurance fondamentale'),
    level ? [h('div', { class: 'big3-v' }, paceText(Math.round(level.pace))),
      h('p', { class: 'muted small' }, 'à ' + Math.round(level.hr) + ' bpm de moyenne' + (diff == null ? '' : diff === 0 ? ' · stable sur 3 mois' : ' · ' + Math.abs(diff) + ' s/km ' + (diff < 0 ? 'plus rapide' : 'plus lent') + " qu'il y a 3 mois"))]
      : h('p', { class: 'muted small' }, 'Il faut au moins 2 sorties comparables sur 6 semaines.'),
    easyHost,
    h('p', { class: 'muted small' }, 'Moyenne de tes 3 meilleures sorties sur 6 semaines, parmi celles de 5 km ou plus passées à 80 % en zones 1 et 2. Plus haut = plus rapide.'),
    cleanIn.length > 0 && table(cleanIn, (r) => [h('b', {}, paceText(r.paceSecKm)), ' · ' + kmText(r.km) + (r.hrAvg ? ' · ' + r.hrAvg + ' bpm' : '')]));

  // --- fractionnés
  const intervals = measuredIntervals(inRange);
  const classes = INTERVAL_CLASSES.map(([id, label, hint, test]) => ({ id, label, hint, list: intervals.filter((r) => test(r.reps.m)) })).filter((c) => c.list.length);
  const lastRun = intervals[intervals.length - 1];
  const cls = classes.find((c) => c.id === intervalClass) || classes.find((c) => c.list.includes(lastRun));
  const intHost = h('div');
  const intCard = h('div', { class: 'card' },
    h('b', {}, 'Allure des fractionnés'),
    !cls ? h('p', { class: 'muted' }, 'Aucun fractionné mesuré sur cette période.') : [
      classes.length > 1 && seg(classes.map((c) => [c.id, c.label]), cls.id, (k) => { intervalClass = k; }),
      h('p', { class: 'muted small' }, 'Blocs ' + cls.hint + ', sans échauffement ni récupération. Plus haut = plus rapide.'),
      intHost,
      table(cls.list, (r) => [h('b', {}, paceText(r.reps.paceSecKm)), ' · ' + r.reps.n + ' × ' + r.reps.m + ' m'])]);

  // --- zones
  const zones = [0, 1, 2, 3, 4].map((i) => sum(inRange.map((r) => (r.zonesSec ? r.zonesSec[i] : 0))));
  const zTotal = sum(zones);
  const zoneCard = h('div', { class: 'card' },
    h('b', {}, 'Temps par zone cardiaque'),
    !zTotal ? h('p', { class: 'muted' }, 'Pas encore de zones : touche « Synchroniser ».') : [
      h('p', { class: 'muted small' }, Math.round(((zones[0] + zones[1]) / zTotal) * 100) + ' % du temps en zones 1 et 2. Repère courant pour un 10 km : 75 à 80 %.'),
      zones.map((sec, i) => { const pct = Math.round((sec / zTotal) * 100); return h('div', { class: 'wk zone' },
        h('span', { class: 'wk-l' }, 'Zone ' + (i + 1)),
        h('div', { class: 'wk-bar', role: 'img', 'aria-label': pct + ' % du temps' }, h('div', { class: 'wk-fill', style: 'width:' + pct + '%' })),
        h('b', { class: 'wk-n' }, pct + ' %')); })]);

  setChildren(container, raceCard, kmCard, seg(RUN_RANGES, runRange, (k) => { runRange = k; }), easyCard, intCard, zoneCard);

  // les graphiques se mesurent une fois dans le document
  const opts = { fmtVal: (v) => paceText(Math.round(-v)), fmtTick: paceShort, minStep: 5 };
  if (trend.length) lineChart(easyHost, { ...opts, label: "Allure d'endurance", points: trend, gap: 15 * DAY });
  if (cls) lineChart(intHost, { ...opts, label: 'Allure des fractionnés', gap: 60 * DAY,
    points: cls.list.map((r) => ({ t: Date.parse(r.start), v: -r.reps.paceSecKm, tip: [runName(r), r.reps.n + ' × ' + r.reps.m + ' m'] })) });
}
