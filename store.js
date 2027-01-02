// Stockage : tout est dans un seul objet JSON sauvegardé dans le localStorage.
//   templates : modèles de séances  { id, name, exercises:[{exId, sets, reps, restSec}] }
//   sessions  : séances réalisées   { id, name, templateId, start, end, exercises:[{exId, restSec, targetReps, sets:[{kg, reps, rir, done, ts}]}] }
//   activeId  : id de la séance en cours (ou null)
//   rest      : chrono de repos en cours { endsAt, total, beeped } (ou null)
//   customExercises : exercices créés dans l'app (voir customex.js)
//   exerciseEdits : caractéristiques modifiées d'exercices de la bibliothèque (voir customex.js)
//   gear      : matériel de cet appareil (barres, disques), non synchronisé : voir plates.js
const KEY = 'muscu.v1';

// lit un JSON du stockage ; illisible : copie gardée sous « clé.illisible » avant que la prochaine sauvegarde ne l'écrase
function loadJson(key) {
  let raw = null;
  try {
    raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    try { if (raw) localStorage.setItem(key + '.illisible', raw); } catch (e2) {}
    return null;
  }
}

const store = {
  data: null,
  saveOk: true,
  failToastAt: 0,

  load() {
    this.data = loadJson(KEY);
    if (!this.data) this.data = { version: 1, templates: [], sessions: [], activeId: null, rest: null };
    // tombstones : suppressions { id: horodatage }, nécessaires pour que la synchro propage les suppressions
    const d = this.data;
    d.tombstones = d.tombstones || {};
    d.tombstones.templates = d.tombstones.templates || {};
    d.tombstones.sessions = d.tombstones.sessions || {};
    d.tombstones.weights = d.tombstones.weights || {};
    d.nameOverrides = cleanOverrides(d.nameOverrides);
    d.bodyweight = cleanWeights(d.bodyweight);
    d.customExercises = cleanCustoms(d.customExercises);
    d.exerciseEdits = cleanEdits(d.exerciseEdits);
    d.gear = cleanGear(d.gear);
    d.sessions.forEach(dropLiveFields);
    return d;
  },

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
      this.saveOk = true;
    } catch (e) {
      // stockage plein (Safari : ~5 Mo par site) : ce qui n'est pas enregistré disparaît à la fermeture,
      // donc on le redit (au plus une fois par minute) et l'accueil affiche un bandeau tant que ça dure
      this.saveOk = false;
      if (Date.now() - this.failToastAt > 60000) {
        this.failToastAt = Date.now();
        toast('Stockage plein : tes dernières modifications ne sont PAS enregistrées. Exporte tes données (Réglages).');
      }
    }
  },
};

// nameOverrides : noms d'exercices corrigés par l'utilisateur { exId: { name, updatedAt } }.
// name === '' = "rétabli" : on garde l'entrée pour que le rétablissement se propage aux autres appareils.
// Ces données peuvent venir d'un fichier ou du dépôt distant : on ne garde que ce qui a la bonne forme.
function cleanOverrides(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [id, o] of Object.entries(obj)) {
    if (o && typeof o === 'object' && typeof o.name === 'string' && o.name.length <= 200 && Number.isFinite(o.updatedAt)) {
      out[id] = { name: o.name, updatedAt: o.updatedAt };
    }
  }
  return out;
}
// poids de corps { id, t (ms, jour de la mesure), kg, updatedAt } : on ne garde que les entrées bien formées
function cleanWeights(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const w of list) {
    if (w && typeof w.id === 'string' && w.id.length <= 80 && Number.isFinite(w.t) && Number.isFinite(w.kg) && w.kg >= 1 && w.kg <= 700 && Number.isFinite(w.updatedAt)) {
      out.push({ id: w.id, t: w.t, kg: w.kg, updatedAt: w.updatedAt });
    }
  }
  return out;
}
// séances et modèles reçus d'un fichier / du dépôt : on nettoie les champs ajoutés (notes, charges, dates)
const NOTE_MAX = 2000;
function cleanNoteOn(o) {
  if ('note' in o) { if (typeof o.note === 'string') o.note = o.note.slice(0, NOTE_MAX); else delete o.note; }
}
function cleanNumOn(o, key, lo, hi) {
  if (key in o && o[key] != null && !(Number.isFinite(o[key]) && o[key] >= lo && o[key] <= hi)) o[key] = null;
}
// objectif de reps par minute (EMOM) et identifiant de groupe
function cleanEmomOn(x) {
  if ('emomReps' in x && !(Number.isInteger(x.emomReps) && x.emomReps > 0 && x.emomReps < 1000)) delete x.emomReps;
  if ('gid' in x && !(typeof x.gid === 'string' && x.gid.length <= 80)) delete x.gid;
}
// conseil de progression (texte, reps) : utile pendant la séance seulement ; retiré des séances terminées pour gagner de la place
function dropLiveFields(s) {
  if (s.end) for (const ex of s.exercises || []) { delete ex.why; delete ex.sugReps; }
}
// séries : une entrée qui n'est pas un objet est retirée, une valeur aberrante devient vide
function cleanSets(sets) {
  return (Array.isArray(sets) ? sets : []).filter((x) => x && typeof x === 'object').map((x) => {
    const c = { ...x };
    cleanNumOn(c, 'kg', 0, 10000); cleanNumOn(c, 'reps', 0, 10000); cleanNumOn(c, 'rir', 0, 100);
    return c;
  });
}
function cleanSession(s) {
  const c = { ...s };
  cleanNoteOn(c);
  if ('muscles' in c) c.muscles = cleanMuscles(c.muscles);
  if ('updatedAt' in c && !Number.isFinite(c.updatedAt)) delete c.updatedAt;
  c.exercises = (c.exercises || []).map((e) => { const x = { ...e, sets: cleanSets(e.sets) }; cleanNoteOn(x); cleanNumOn(x, 'targetKg', 0, 1000); cleanEmomOn(x); return x; });
  if ('groups' in c) { c.groups = cleanGroups(c.groups); normalizeGroups(c); } // supersets et circuits (circuits.js)
  dropLiveFields(c);
  return c;
}
function cleanTemplate(t) {
  const c = { ...t };
  if ('muscles' in c) c.muscles = cleanMuscles(c.muscles);
  if ('updatedAt' in c && !Number.isFinite(c.updatedAt)) delete c.updatedAt;
  c.exercises = (t.exercises || []).map((e) => { const x = { ...e }; cleanNumOn(x, 'kg', 0, 1000); cleanEmomOn(x); return x; });
  if ('groups' in c) { c.groups = settingsOnlyGroups(c.groups); normalizeGroups(c); } // supersets et circuits du modèle
  return c;
}
// date de dernière modification d'un élément (séances terminées avant l'ajout des notes : leur date de fin)
const stampOf = (x) => x.updatedAt || x.end || 0;

// le plus récent gagne ; à égalité, a (local) l'emporte
function mergeOverrides(a, b) {
  const out = { ...b };
  for (const [id, o] of Object.entries(a)) if (!out[id] || o.updatedAt >= out[id].updatedAt) out[id] = o;
  return out;
}

const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
