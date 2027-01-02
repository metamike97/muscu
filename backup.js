// Réglages : sauvegarde (export) et restauration (import) des données en JSON.
const BACKUP_APP = 'muscu';
const BACKUP_VERSION = 1;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

function buildBackup() {
  const d = store.data;
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      templates: d.templates,
      sessions: d.sessions.filter((s) => s.end), // la séance en cours n'est pas exportée
      nameOverrides: d.nameOverrides || {}, // noms d'exercices corrigés
      bodyweight: d.bodyweight || [],
      customExercises: d.customExercises || [], // exercices perso
      exerciseEdits: d.exerciseEdits || {}, // exercices de la bibliothèque modifiés
      nutrition: nutri.doc, // journal et objectifs
    },
  };
}

async function exportData() {
  const stamp = new Date().toISOString().slice(0, 10);
  const name = 'muscu-' + stamp + '.json';
  const text = JSON.stringify(buildBackup(), null, 1);
  const file = new File([text], name, { type: 'application/json' });
  let saved = false;
  try {
    // iPhone : la feuille de partage permet "Enregistrer dans Fichiers"
    if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      saved = true;
    }
  } catch (e) {
    if (e.name === 'AbortError') return; // l'utilisateur a annulé
  }
  if (!saved) {
    const url = URL.createObjectURL(file);
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  store.data.lastExport = Date.now();
  store.save();
  toast('Sauvegarde exportée');
  refreshView();
}

// Vérifie la forme du fichier ; renvoie { templates, sessions, nameOverrides } ou lève une erreur
function parseBackup(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { throw new Error("Ce fichier n'est pas du JSON valide."); }
  if (!obj || obj.app !== BACKUP_APP || !obj.data) throw new Error("Ce fichier n'est pas une sauvegarde de cette app.");
  if (obj.version > BACKUP_VERSION) throw new Error('Sauvegarde issue d\'une version plus récente de l\'app.');
  const { templates, sessions } = obj.data;
  if (!Array.isArray(templates) || !Array.isArray(sessions)) throw new Error('Sauvegarde incomplète.');
  const okEx = (e) => e && typeof e.exId === 'string';
  const validT = templates.filter((t) => t && t.id && typeof t.name === 'string' && Array.isArray(t.exercises) && t.exercises.every(okEx));
  const validS = sessions.filter((s) => s && s.id && typeof s.start === 'number' && typeof s.end === 'number' &&
    Array.isArray(s.exercises) && s.exercises.every((e) => okEx(e) && Array.isArray(e.sets)));
  // les éléments supprimés (sur n'importe quel appareil) ne ressuscitent pas par un import
  const tomb = store.data.tombstones;
  const goodT = validT.filter((t) => !tomb.templates[t.id]).map(cleanTemplate);
  const goodS = validS.filter((s) => !tomb.sessions[s.id]).map(cleanSession);
  const allW = cleanWeights(obj.data.bodyweight);
  const weights = allW.filter((w) => !tomb.weights[w.id]);
  return {
    templates: goodT, sessions: goodS, weights,
    skipped: templates.length - validT.length + sessions.length - validS.length,
    deleted: validT.length - goodT.length + validS.length - goodS.length + allW.length - weights.length,
    nameOverrides: cleanOverrides(obj.data.nameOverrides),
    customs: cleanCustoms(obj.data.customExercises),
    edits: cleanEdits(obj.data.exerciseEdits),
    nutrition: cleanNutri(obj.data.nutrition),
  };
}

// Fusion par identifiant : on ajoute ce qui manque ; si l'id existe déjà, on garde le plus récent
// (les séances terminées ne changent plus ; les modèles ont une date de modification updatedAt)
function mergeById(local, incoming) {
  const map = new Map(local.map((x) => [x.id, x]));
  let added = 0, updated = 0;
  for (const x of incoming) {
    const cur = map.get(x.id);
    if (!cur) { added++; map.set(x.id, x); }
    else if (stampOf(x) >= stampOf(cur)) { updated++; map.set(x.id, x); }
  }
  return { list: [...map.values()], added, updated };
}

async function importData(file) {
  let b;
  try { b = parseBackup(await file.text()); } catch (e) { return alert(e.message); }
  const names = Object.keys(b.nameOverrides).length;
  const meals = Object.values(b.nutrition.log).filter((e) => !e.x).length;
  const foods = Object.values(b.nutrition.foods).filter((e) => !e.x).length;
  const plates = [...Object.values(b.nutrition.plats), ...Object.values(b.nutrition.favs)].filter((e) => !e.x).length;
  if (!meals && !foods && !plates && !b.nutrition.goals && !b.sessions.length && !b.templates.length && !b.weights.length && !names && !b.customs.length && !Object.keys(b.edits).length) return alert(b.deleted ? 'Tout ce que contient ce fichier a été supprimé depuis : rien à importer.' : 'Aucune séance ni modèle valide dans ce fichier.');
  const s = mergeById(store.data.sessions, b.sessions);
  const t = mergeById(store.data.templates, b.templates);
  const w = mergeById(store.data.bodyweight, b.weights);
  const msg = 'Importer ' + b.sessions.length + ' séance(s), ' + b.templates.length + ' modèle(s), ' + b.weights.length + ' pesée(s), ' + meals + ' aliment(s) du journal, ' + foods + ' produit(s), ' + plates + ' recette(s), repas ou favori(s), ' + b.customs.length + ' exercice(s) perso, ' + names + ' nom(s) d\'exercice corrigé(s) et ' + Object.keys(b.edits).length + ' exercice(s) de la bibliothèque modifié(s) ?\n' +
    '• Nouveaux : ' + (s.added + t.added + w.added) + '\n• Déjà présents (remplacés si plus récents) : ' + (s.updated + t.updated + w.updated) +
    (b.skipped ? '\n• Ignorés (invalides) : ' + b.skipped : '') +
    (b.deleted ? '\n• Ignorés (supprimés depuis) : ' + b.deleted : '') + '\n\nRien n\'est supprimé de ce qui existe déjà.';
  if (!confirm(msg)) return;
  store.data.sessions = s.list;
  store.data.templates = t.list;
  store.data.bodyweight = w.list;
  store.data.nameOverrides = mergeOverrides(store.data.nameOverrides, b.nameOverrides);
  store.data.customExercises = mergeCustoms(store.data.customExercises, b.customs);
  store.data.exerciseEdits = mergeOverrides(store.data.exerciseEdits, b.edits);
  nutri.doc = mergeNutri(nutri.doc, b.nutrition);
  nutri.save();
  lib.refreshCustoms();
  store.save();
  toast('Import terminé');
  refreshView();
  syncSoon();
}

// rubriques dépliées, gardées quand l'écran se redessine (synchro, enregistrement)
const settingsOpen = new Set();
function openSetting(id) { settingsOpen.add(id); showTab('reglages'); }

// Une rubrique repliable : titre, valeur actuelle (relue après chaque geste dans la rubrique), contenu
function settingRow(id, title, value, ...content) {
  const val = h('span', { class: 'muted set-v' }, value());
  const row = h('details', { class: 'set' },
    h('summary', {}, h('span', { class: 'grow' }, title), val, h('span', { class: 'set-c', 'aria-hidden': 'true' }, '›')),
    content);
  row.open = settingsOpen.has(id);
  row.addEventListener('toggle', () => (row.open ? settingsOpen.add(id) : settingsOpen.delete(id)));
  const update = () => { val.textContent = value(); };
  row.addEventListener('click', update);
  row.addEventListener('input', update);
  return row;
}

function backupCard() {
  const d = store.data;
  const picker = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importData(f); } });
  const persistLine = h('p', { class: 'muted small' });
  if (navigator.storage && navigator.storage.persisted) {
    navigator.storage.persisted().then((p) => (persistLine.textContent = 'Stockage protégé par le navigateur : ' + (p ? 'oui.' : 'non garanti.')));
  }
  return h('div', { class: 'card' },
    h('p', { class: 'muted' }, d.sessions.filter((s) => s.end).length + ' séance(s) · ' + d.templates.length + ' modèle(s)'),
    h('p', { class: 'muted' }, sync.on
      ? 'La synchronisation garde déjà une copie de tes données. Un export est une sécurité en plus.'
      : 'Tes données sont uniquement sur cet appareil : exporte-les régulièrement.'),
    h('button', { class: 'btn primary wide', onclick: exportData }, 'Exporter mes données'),
    h('button', { class: 'btn wide', onclick: () => picker.click() }, 'Importer un fichier'),
    picker,
    h('p', { class: 'muted small' }, "Sur iPhone, choisis « Enregistrer dans Fichiers » (iCloud Drive). L'import fusionne sans rien effacer."),
    persistLine);
}

function renderSettings(root) {
  const d = store.data;
  root.replaceChildren(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow' }, 'Réglages'), h('button', { class: 'btn', onclick: () => showTab('aujourdhui') }, 'Terminé')),
    h('h2', {}, 'Synchronisation'),
    renderSyncCard(),
    h('h2', {}, 'Course'),
    h('div', { class: 'card setlist' },
      settingRow('course', 'Cycle de travail', () => (cycleRef() ? 'Réglé' : 'Non réglé'), runSettingsCard())),
    h('h2', {}, 'Muscu'),
    h('div', { class: 'card setlist' },
      settingRow('materiel', 'Matériel', () => 'Barre ' + fmtNum(d.gear.bar) + ' kg', gearCard()),
      settingRow('echauffement', 'Échauffement', () => (d.gear.warmup ? d.gear.warmup + ' série' + (d.gear.warmup > 1 ? 's' : '') : 'Auto'), warmupCard()),
      settingRow('exercices', 'Mes exercices', () => String(d.customExercises.length || 'Aucun'), customListCard())),
    h('h2', {}, 'Données'),
    h('div', { class: 'card setlist' },
      settingRow('sauvegarde', 'Sauvegarde', () => (d.lastExport ? shortDate(d.lastExport) : 'Jamais exporté'), backupCard())),
    h('p', { class: 'muted small set-about' }, "Bibliothèque d'exercices : free-exercise-db (domaine public). Aliments : table Ciqual 2025, Anses (licence CC BY 4.0), valeurs arrondies. Produits scannés : Open Food Facts (licence ODbL) ; seul le numéro du code-barres lui est envoyé. Lecteur de codes-barres : ZXing (zxing-wasm, MIT ; zxing-cpp, Apache-2.0).")));
}

function backupReminder() {
  if (!store.saveOk) {
    return h('div', { class: 'card banner alert' },
      h('div', { class: 'grow' }, h('b', {}, 'Stockage plein'), h('div', { class: 'muted small' }, 'Tes dernières modifications ne sont pas enregistrées sur cet appareil. Exporte tes données tout de suite.')),
      h('button', { class: 'btn', onclick: () => openSetting('sauvegarde') }, 'Sauvegarder'));
  }
  const d = store.data;
  const finished = d.sessions.filter((s) => s.end).length;
  const stale = !d.lastExport || Date.now() - d.lastExport > 14 * 864e5;
  // la synchronisation tient lieu de sauvegarde tant qu'elle fonctionne
  if (sync.on && sync.cfg.lastSync && !sync.cfg.lastError && Date.now() - sync.cfg.lastSync < 14 * 864e5) return null;
  return finished > 0 && stale
    ? h('div', { class: 'card banner' }, h('div', { class: 'grow muted' }, 'Pense à sauvegarder tes données.'), h('button', { class: 'btn', onclick: () => openSetting('sauvegarde') }, 'Sauvegarder'))
    : null;
}
