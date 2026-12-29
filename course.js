// Onglet Course : prochaine séance et ses explications, analyse de Claude, statistiques (runstats.js), liste des courses,
// et bouton « Synchroniser Garmin ».

// ---------- synchronisation Garmin à la demande ----------
// Le jeton de l'app peut seulement écrire des fichiers : elle dépose une demande dans le dépôt de synchro, la tâche GitHub
// « Courses Garmin » la voit, importe les courses et répond dans un second fichier. La clé Garmin ne passe jamais par ici.
const GARMIN_ASK = 'garmin-demande.json';
const GARMIN_ANSWER = 'garmin-etat.json';
const GARMIN_WAIT = 5 * 60e3, GARMIN_EVERY = 5000;
const ANALYSIS_WAIT = 6 * 60e3;
const garminSync = { busy: false, text: null, bad: false }; // hors de l'affichage : l'écran est redessiné à chaque synchro

async function writeGarminAsk(id) {
  for (let attempt = 0; ; attempt++) {
    const old = await readRepoJson(GARMIN_ASK);
    const r = await ghApi('/repos/' + sync.cfg.repo + '/contents/' + GARMIN_ASK, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Demande de synchro Garmin', content: b64enc(JSON.stringify({ id })), ...(old && { sha: old.sha }) }) });
    if (r.ok) return;
    if (r.status !== 409 || attempt >= 3) throw await apiFail(r);
  }
}

// réponse de la tâche à la demande id (une date ISO) -> 'ok', 'analyse' (import réussi, analyse de Claude lancée), 'echec', ou null si elle n'a pas encore répondu
// (une demande plus récente, faite sur un autre appareil, répond aussi à celle-ci)
function garminAnswer(doc, id) {
  if (!doc || typeof doc.id !== 'string' || doc.id < id) return null;
  return doc.ok !== true ? 'echec' : doc.analyse === true ? 'analyse' : 'ok';
}

async function syncGarmin(wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  if (garminSync.busy || !sync.on) return;
  const show = (busy, text, bad = false) => { Object.assign(garminSync, { busy, text, bad }); if (currentTab === 'course') refreshView(); };
  show(true, 'Import en cours chez GitHub : compte environ une minute. Tu peux continuer à utiliser l\'app.');
  try {
    const id = new Date().toISOString(), end = Date.now() + GARMIN_WAIT;
    await writeGarminAsk(id);
    let answer = null;
    while (!answer) {
      await wait(GARMIN_EVERY);
      const late = Date.now() > end; // relevé avant la lecture : au retour d'une mise en veille, on lit encore une fois
      if (!sync.on) return show(false, null);
      try { const f = await readRepoJson(GARMIN_ANSWER); answer = garminAnswer(f && f.doc(), id); }
      catch (e) { if (!(e instanceof TypeError)) throw e; } // coupure réseau passagère : on réessaie
      if (!answer && late) return show(false, 'Pas de réponse pour l\'instant. Les courses arriveront à la prochaine synchronisation.', true);
    }
    if (answer === 'echec') return show(false, 'L\'import a échoué, le plus souvent parce que Garmin ne répond pas. Réessaie dans quelques minutes.', true);
    const known = new Set(runs.list.map((r) => r.id));
    await fetchRuns();
    const n = runs.list.filter((r) => !known.has(r.id)).length;
    const got = n ? n + (n > 1 ? ' nouvelles courses reçues.' : ' nouvelle course reçue.') : '';
    if (answer === 'analyse') {
      show(true, (got + ' Claude prépare l\'analyse et la prochaine séance : une à deux minutes.').trim());
      const ready = await waitAnalysis(wait);
      if (!sync.on) return show(false, null);
      return show(false, (got + (ready ? ' Analyse et prochaine séance à jour.' : ' L\'analyse n\'est pas encore prête : elle arrivera à une prochaine synchronisation.')).trim(), !ready);
    }
    show(false, got ? got + ' Analyse déjà à jour.'
      : 'Aucune nouvelle course. S\'il en manque une, vérifie que ta montre l\'a bien envoyée à Garmin Connect.');
  } catch (e) {
    show(false, friendlyError(e), true);
  }
}

// Une course vient d'arriver : le dépôt a lancé la tâche Claude. Attend sa proposition, faite d'après la dernière course -> true si reçue
async function waitAnalysis(wait) {
  const end = Date.now() + ANALYSIS_WAIT;
  for (;;) {
    const late = Date.now() > end;
    try {
      const f = await readRepoJson('suggestion.json');
      const s = f && cleanSuggestion(f.doc());
      const last = [...runs.list].sort((a, b) => (a.start < b.start ? 1 : -1))[0];
      if (s && last && s.basedOnRunId === last.id) { runs.sug = s; runs.save(); return true; }
    } catch (e) { if (!(e instanceof TypeError)) throw e; }
    if (late || !sync.on) return false;
    await wait(GARMIN_EVERY);
  }
}

function garminCard() {
  const last = [...runs.list].sort((a, b) => (a.start < b.start ? 1 : -1))[0];
  return h('div', { class: 'card' },
    h('div', { class: 'row between' },
      h('div', { class: 'grow' }, h('b', {}, 'Garmin'), h('div', { class: 'muted small' }, last ? 'Dernière course : ' + fmtDate(Date.parse(last.start)) : 'Aucune course reçue')),
      h('button', { class: 'btn', disabled: garminSync.busy, onclick: () => syncGarmin() }, garminSync.busy ? 'Import…' : 'Synchroniser')),
    h('p', { class: 'small ' + (garminSync.bad ? 'err' : 'muted'), role: 'status', hidden: !garminSync.text }, garminSync.text));
}

// partie repliée d'une carte ; l'état ouvert est gardé ici, car l'écran est redessiné à chaque synchro
const foldOpen = {};
const fold = (key, label, ...content) => h('details', { class: 'tablewrap', open: !!foldOpen[key], ontoggle: (e) => { foldOpen[key] = e.target.open; } },
  h('summary', {}, label), ...content);

// ---------- analyse de Claude ----------
// Affichée même quand la proposition de séance est périmée : elle reste vraie pour les courses qu'elle couvre.
function analysisCard() {
  const a = runs.sug && runs.sug.analysis;
  const card = h('div', { class: 'card' }, h('b', {}, 'Analyse de Claude'));
  if (!a) { card.append(h('p', { class: 'muted' }, 'Pas encore d\'analyse : elle est écrite chaque matin vers 7 h, et après l\'arrivée d\'une nouvelle course.')); return card; }
  const run = runs.list.find((r) => r.id === a.runId);
  const newer = run && runs.list.some((r) => r.start > run.start);
  const part = (title, text) => text && [h('div', { class: 'recap-day' }, title), h('p', { class: 'run-note' }, text)];
  const when = Date.parse(runs.sug.createdAt);
  setChildren(card, h('b', {}, 'Analyse de Claude'),
    newer && h('div', { class: 'muted small' }, 'Écrite avant ta dernière course'),
    h('p', { class: 'run-note' }, a.summary || (a.last || a.trend || a.watch).match(/^[\s\S]*?([.!?](?=\s)|$)/)[0]), // anciens fichiers : première phrase
    fold('analysis', 'Lire l\'analyse', part('Séance analysée' + (run ? ' · ' + dayLabel(runDay(run), dayNum(dayKeyOf(Date.now()))) : ''), a.last),
    run && h('button', { class: 'linkbtn', onclick: () => viewRun(run) }, 'Voir cette séance ›'),
    part('Tendance', a.trend), part('À surveiller', a.watch),
    when && h('p', { class: 'muted small' }, 'Écrite le ' + fmtDate(when) + '.')));
  return card;
}

const rulesCard = () => h('div', { class: 'card' }, fold('rules', 'Les règles suivies', h('ul', { class: 'rules' }, [
    '3 à ' + RUNS_PER_WEEK + ' courses par semaine, du lundi au dimanche.',
    'Une seule séance rapide par semaine, le reste en endurance fondamentale.',
    'Jamais deux séances rapides de suite, et au moins ' + HARD_GAP_DAYS + ' jours entre elles.',
    'Pas de grosse séance de jambes dans les 2 à 3 jours avant une séance rapide (vérifié par Claude).',
    'Pas de séance rapide un jour travaillé' + (cycleRef() ? '.' : ' (cycle non réglé dans les Réglages).'),
    'Les fractionnés tournent. L\'allure progresse après deux séances rapides de suite réussies à 8/10 ou moins.',
  ].map((t) => h('li', {}, t)))));

// ---------- onglet ----------
let courseView = 'conseils'; // 'conseils' | 'stats' | 'seances'
let courseShown = HISTORY_PAGE;

function renderCourse(root) {
  const content = h('div');
  const views = [['conseils', 'Conseils'], ['stats', 'Statistiques'], ['seances', 'Séances']];
  root.replaceChildren(h('div', { class: 'pad' }, h('h1', {}, 'Course'),
    sync.on ? garminCard() : h('div', { class: 'card' },
      h('p', { class: 'muted' }, 'Active la synchronisation pour recevoir tes courses Garmin.'),
      h('button', { class: 'btn wide', onclick: () => showTab('reglages') }, 'Ouvrir les Réglages')),
    h('div', { class: 'seg' }, views.map(([k, l]) => h('button', { class: 'seg-b' + (courseView === k ? ' on' : ''), 'aria-pressed': String(courseView === k), onclick: () => { courseView = k; courseShown = HISTORY_PAGE; renderCourse(root); } }, l))),
    content));
  if (courseView === 'stats') renderRunProgress(content);
  else if (courseView === 'seances') renderRunList(content);
  else setChildren(content, runSuggestionCard(true), analysisCard(), rulesCard());
}

function renderRunList(box) {
  const all = [...runs.list].sort((a, b) => (a.start < b.start ? 1 : -1));
  setChildren(box,
    !all.length && h('p', { class: 'muted' }, 'Aucune course reçue pour le moment.'),
    all.slice(0, courseShown).map(runCard),
    all.length > courseShown && h('button', { class: 'btn wide', onclick: () => { courseShown += HISTORY_PAGE; renderRunList(box); } }, 'Afficher plus'));
}
