// Vérifications rapides de la logique sans interface : node tools/check.js
// Charge les scripts de l'app dans un même contexte (comme le navigateur) et teste :
//   - cleanEdits : filtrage des modifications d'exercices reçues de la synchro ou d'un import
//   - moveExercise : déplacement dans un modèle ou une séance, sans jamais couper un groupe
//   - carryForward : report de la charge et des reps d'une série validée sur les suivantes
//   - mergeDocs : fusion de la synchro (suppressions, versions les plus récentes, champs absents d'un ancien fichier)
//   - courses (runs.js) : type de séance d'après le titre, cycle de travail, prochaine course proposée
//   - nutrition (nutrition.js) : données reçues, fusion, totaux, recherche, synchro en cas d'écriture concurrente
//   - scan (scan.js) : numéros valides, fiches Open Food Facts, produits gardés, lecture d'un vrai code-barres par le lecteur fourni
//   - recettes (recipes.js) : macros par part, parts restantes, récents, données reçues, fusion
//   - conseils de charge (progression.js), disques, échauffement, records
//   - données abîmées : stockage illisible, séries mal formées, nombres mal tapés, stockage plein
//   - synchro Garmin à la demande (course.js) : réponses de la tâche, échec, silence, coupure réseau
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');

const root = path.join(__dirname, '..');
// fetch ne répond jamais : la bibliothèque n'est pas chargée, seules les fonctions servent
// sync.js touche au stockage et aux événements de la page au chargement : versions vides suffisantes ici
const noop = () => {};
const ctx = vm.createContext({
  console, TextEncoder, TextDecoder, btoa, atob, fetch: () => new Promise(noop),
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  navigator: { userAgent: '' }, document: { addEventListener: noop }, window: { addEventListener: noop },
});
for (const f of ['translations.js', 'ui.js', 'store.js', 'library.js', 'customex.js', 'muscles.js', 'plates.js', 'progression.js', 'circuits.js', 'sync.js', 'sessions.js', 'charts.js', 'progress.js', 'records.js', 'calendar.js', 'runs.js', 'runstats.js', 'course.js', 'weight.js', 'backup.js', 'nutrition.js', 'recipes.js', 'scan.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
}
const run = (code) => vm.runInContext(code, ctx);
const moveExercise = run('moveExercise');
// résultat recopié hors du contexte : sinon assert compare aussi les prototypes, propres à chaque contexte
const cleanEdits = (x) => JSON.parse(JSON.stringify(run('cleanEdits')(x)));

// ---------- cleanEdits ----------
const e = cleanEdits({
  ok: { primaryMuscles: ['glutes', 'nope'], secondaryMuscles: ['glutes', 'calves'], equipment: 'dumbbell', level: 'expert', force: null, updatedAt: 1 },
  bad: { primaryMuscles: [], equipment: 'laser', level: 'god', mechanic: 'magic', updatedAt: 2 },
  reset: { updatedAt: 3 },
  noDate: { equipment: 'dumbbell' },
  perso_x: { equipment: 'dumbbell', updatedAt: 4 },
  nullEquip: { equipment: null, updatedAt: 5 },
});
assert.deepEqual(e.ok, { updatedAt: 1, primaryMuscles: ['glutes'], secondaryMuscles: ['calves'], equipment: 'dumbbell', level: 'expert', force: null });
assert.deepEqual(e.bad, { updatedAt: 2 }, 'valeurs inconnues et muscle principal vide refusés');
assert.deepEqual(e.reset, { updatedAt: 3 }, 'entrée vide gardée : le rétablissement se propage');
assert.equal(e.noDate, undefined, 'sans date de modification : ignorée');
assert.equal(e.perso_x, undefined, 'un exercice perso ne passe pas par exerciseEdits');
assert.deepEqual(e.nullEquip, { updatedAt: 5, equipment: null }, 'aucun matériel est une valeur valide');
assert.deepEqual(cleanEdits(null), {});
assert.deepEqual(cleanEdits([1, 2]), {});

// ---------- moveExercise ----------
// modèle : A, [B1 B2] (superset), C
const tpl = () => ({
  exercises: [{ exId: 'A' }, { exId: 'B1', gid: 'g' }, { exId: 'B2', gid: 'g' }, { exId: 'C' }],
  groups: { g: { kind: 'superset', mode: 'classique', rounds: 3, rest: 90, work: 40, minutes: 10 } },
});
const order = (t) => t.exercises.map((x) => x.exId).join(' ');
let t;
t = tpl(); moveExercise(t, 0, 1); assert.equal(order(t), 'B1 B2 A C', 'un exercice seul enjambe tout le groupe');
t = tpl(); moveExercise(t, 3, -1); assert.equal(order(t), 'A C B1 B2', 'idem vers le haut');
t = tpl(); moveExercise(t, 2, -1); assert.equal(order(t), 'A B2 B1 C', 'à l\'intérieur du groupe : simple échange');
t = tpl(); moveExercise(t, 1, -1); assert.equal(order(t), 'B1 B2 A C', 'au bord du groupe : le groupe entier se déplace');
t = tpl(); moveExercise(t, 2, 1); assert.equal(order(t), 'A C B1 B2', 'idem vers le bas');
t = tpl(); moveExercise(t, 0, -1); assert.equal(order(t), 'A B1 B2 C', 'déjà en tête : rien ne bouge');
t = tpl(); moveExercise(t, 3, 1); assert.equal(order(t), 'A B1 B2 C', 'déjà en bas : rien ne bouge');
// deux groupes côte à côte : le premier passe après le second, sans se mélanger
t = tpl(); t.exercises[3].gid = 'h'; t.exercises.push({ exId: 'D', gid: 'h' }); t.groups.h = { ...t.groups.g };
moveExercise(t, 2, 1); assert.equal(order(t), 'A C D B1 B2', 'un groupe enjambe un autre groupe d\'un bloc');

// ---------- carryForward ----------
const carry = (sets, i) => { const c = JSON.parse(JSON.stringify(sets)); run('carryForward')(c, i); return JSON.parse(JSON.stringify(c)).map(({ kg, reps, done }) => [kg, reps, !!done]); };
const empty = { kg: null, reps: null, done: false };
assert.deepEqual(carry([{ kg: 60, reps: 8, done: true }, empty, empty], 0), [[60, 8, true], [60, 8, false], [60, 8, false]], 'reporté sur les séries suivantes');
assert.deepEqual(carry([{ kg: 60, reps: 8, done: true }, { kg: 55, reps: null, done: false }, empty], 0), [[60, 8, true], [55, null, false], [60, 8, false]], 'saisie à la main gardée');
assert.deepEqual(carry([{ kg: 62.5, reps: 6, done: true }, { kg: 60, reps: 8, done: false, auto: true }], 0), [[62.5, 6, true], [62.5, 6, false]], 'report précédent remplacé');
assert.deepEqual(carry([empty, { kg: 70, reps: 5, done: true }, empty], 1), [[null, null, false], [70, 5, true], [70, 5, false]], 'séries précédentes intactes');
assert.deepEqual(carry([{ kg: 60, reps: 8, done: true }, { kg: 50, reps: 10, done: true }], 0), [[60, 8, true], [50, 10, true]], 'séries déjà validées intactes');

// ---------- mergeDocs (a = cet appareil, b = dépôt distant) ----------
const merge = (a, b) => JSON.parse(JSON.stringify(run('(a, b) => mergeDocs(normDoc(a), normDoc(b))')(a, b)));
const sess = (id, end, extra) => ({ id, name: 'S', start: end - 3600e3, end, exercises: [{ exId: 'Pushups', sets: [{ kg: 0, reps: 10, done: true }] }], ...extra });
const tplt = (id, updatedAt, name) => ({ id, name, updatedAt, createdAt: 1, exercises: [{ exId: 'Pushups', sets: 3, reps: '10' }] });
let m;
// une séance supprimée ici reste supprimée, même si le dépôt l'a encore (et inversement)
m = merge({ templates: [], sessions: [], tombstones: { sessions: { s1: 100 } } }, { templates: [], sessions: [sess('s1', 50)] });
assert.deepEqual(m.sessions, [], 'séance supprimée ici : ne revient pas du dépôt');
m = merge({ templates: [], sessions: [sess('s1', 50)] }, { templates: [], sessions: [], tombstones: { sessions: { s1: 100 } } });
assert.deepEqual(m.sessions, [], 'séance supprimée ailleurs : supprimée ici aussi');
// modèle : la version la plus récente gagne, dans les deux sens
m = merge({ templates: [tplt('t1', 5, 'Ici')], sessions: [] }, { templates: [tplt('t1', 9, 'Ailleurs')], sessions: [] });
assert.equal(m.templates[0].name, 'Ailleurs');
m = merge({ templates: [tplt('t1', 9, 'Ici')], sessions: [] }, { templates: [tplt('t1', 5, 'Ailleurs')], sessions: [] });
assert.equal(m.templates[0].name, 'Ici');
// modèle supprimé puis modifié ailleurs plus tard : la modification gagne (il n'est pas perdu)
m = merge({ templates: [], sessions: [], tombstones: { templates: { t1: 5 } } }, { templates: [tplt('t1', 9, 'Modifié')], sessions: [] });
assert.equal(m.templates.length, 1, 'modification postérieure à la suppression : modèle gardé');
// note de séance modifiée après coup : la plus récente gagne
m = merge({ templates: [], sessions: [sess('s2', 50, { note: 'nouvelle', updatedAt: 80 })] }, { templates: [], sessions: [sess('s2', 50, { note: 'ancienne' })] });
assert.equal(m.sessions[0].note, 'nouvelle');
m = merge({ templates: [], sessions: [sess('s2', 50, { note: 'ancienne' })] }, { templates: [], sessions: [sess('s2', 50, { note: 'nouvelle', updatedAt: 80 })] });
assert.equal(m.sessions[0].note, 'nouvelle');
// dépôt écrit par une ancienne version de l'app (sans ces champs) : rien n'est perdu ici
m = merge({ templates: [], sessions: [], exerciseEdits: { Pushups: { equipment: 'dumbbell', updatedAt: 3 } }, customExercises: [{ id: 'perso_a', name: 'Mon exo', primaryMuscles: ['chest'], updatedAt: 2 }] },
  { templates: [], sessions: [] });
assert.equal(m.exerciseEdits.Pushups.equipment, 'dumbbell', 'exercices modifiés gardés');
assert.equal(m.customExercises.length, 1, 'exercices perso gardés');
// le texte du conseil de progression n'est pas gardé dans une séance terminée
m = merge({ templates: [], sessions: [sess('s3', 50, { exercises: [{ exId: 'Pushups', why: 'texte', sugReps: 9, sets: [{ kg: 0, reps: 10, done: true }] }] })] }, { templates: [], sessions: [] });
assert.equal('why' in m.sessions[0].exercises[0] || 'sugReps' in m.sessions[0].exercises[0], false);

// ---------- courses (runs.js) ---------- (données fictives : ce dépôt est public)
const R = (start, title, extra = {}) => run('cleanRun')({ id: start, start, title, kind: title.includes(' - ') ? 'int' : 'ef', km: 8, durationSec: 2700, ...extra });
const runType = run('runType'), workoutKey = run('workoutKey'), isWorkday = run('isWorkday'), dayNum = run('dayNum');
assert.equal(runType(R('2030-01-09T10:00', "Ville - 5x1km @ 4'10-4'20")), 'frac');
assert.equal(runType(R('2030-01-09T10:00', 'Ville - Seuil 3x10')), 'tempo');
assert.equal(runType(R('2030-01-09T10:00', 'Ville - Sortie longue')), 'long');
assert.equal(runType(R('2030-01-09T10:00', 'Ville Course à pied')), 'ef');
assert.equal(workoutKey(R('2030-01-09T10:00', "Ville - 6x800 3'50-4'00/")), '6x800');
assert.equal(run('cleanRun')({ id: 'x', start: 'pas une date' }), null, 'course mal formée refusée');
assert.equal(run('runEffort')(R('2030-01-09T10:00', 'x', { note: 'dur, 9/10' })), 9, 'ressenti lu dans le commentaire');

// cycle 2/2/3 à partir d'un lundi de grande semaine pris au hasard ; marche aussi avant la date de référence
const ref = '2030-01-07', at = (d) => dayNum(ref) + d, wd = (d) => isWorkday(at(d), ref);
assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(wd), [true, true, false, false, true, true, true], 'grande semaine');
assert.deepEqual([7, 8, 9, 10, 11, 12, 13].map(wd), [false, false, true, true, false, false, false], 'petite semaine');
assert.deepEqual([-14, -12, -5, -4].map(wd), [true, false, true, true], 'avant la référence');

// prochaine course (lundi 14/01/2030)
const nextRun = (list, today, work = () => false) => JSON.parse(JSON.stringify(run('nextRun')(list, dayNum(today), work)));
const ef = (d) => R(d + 'T10:00', 'Ville Course à pied'), frac = (d, t = 'Ville - 6x800', x = {}) => R(d + 'T10:00', t, x);
// rien cette semaine, dernière séance dure 5 jours avant : fractionné aujourd'hui, le moins récent de la rotation
let s = nextRun([frac('2030-01-09', 'Ville - 5x1km'), frac('2029-12-29', 'Ville - 6x800'), ef('2030-01-10')], '2030-01-14');
assert.equal(s.type, 'frac'); assert.equal(s.day, dayNum('2030-01-14')); assert.equal(workoutKey(s.ref), '6x800');
// jour travaillé : pas de séance dure ce jour-là, endurance fondamentale à la place
s = nextRun([ef('2030-01-10')], '2030-01-14', (n) => n === dayNum('2030-01-14'));
assert.equal(s.type, 'ef');
// course déjà faite aujourd'hui : on propose pour demain ; fractionné la veille : pas de séance dure
s = nextRun([frac('2030-01-14')], '2030-01-14');
assert.equal(s.day, dayNum('2030-01-15')); assert.equal(s.type, 'ef');
// fractionné lundi, footing mardi : une seule séance dure par semaine, donc footing jeudi
s = nextRun([frac('2030-01-14'), ef('2030-01-15')], '2030-01-17');
assert.equal(s.type, 'ef'); assert.match(s.reasons[0], /déjà fait/);
// fractionné samedi, footing dimanche : lundi trop tôt (moins de 3 jours), mardi possible
const satFrac = [frac('2030-01-12'), ef('2030-01-13')];
assert.equal(nextRun(satFrac, '2030-01-14').type, 'ef'); assert.equal(nextRun(satFrac, '2030-01-15').type, 'frac');
// seuil en plus du fractionné : seulement avec assez de zone 2 sur 28 jours (150 min par semaine et 75 % du temps)
const easyRuns = (min, hardMin = 0) => ['2030-01-03', '2030-01-08', '2030-01-11', '2030-01-15'].map((d) => R(d + 'T10:00', 'Ville Course à pied', { zonesSec: [0, min * 60, hardMin * 60, 0, 0] }));
const monFrac = frac('2030-01-14');
s = nextRun([monFrac, ...easyRuns(150)], '2030-01-17'); assert.equal(s.type, 'tempo', 'base suffisante');
s = nextRun([monFrac, ...easyRuns(149)], '2030-01-17'); assert.equal(s.type, 'ef'); assert.match(s.reasons.join(), /149 min/);
assert.equal(nextRun([monFrac, ...easyRuns(150, 51)], '2030-01-17').type, 'ef', 'moins de 75 % en facile');
assert.equal(nextRun([monFrac, ...easyRuns(150)], '2030-01-16').type, 'ef', 'moins de 3 jours après le fractionné');
assert.equal(nextRun([frac('2030-01-13'), ...easyRuns(150)], '2030-01-17').type, 'frac', 'semaine sans fractionné : fractionné d\'abord');
assert.equal(nextRun([monFrac, R('2030-01-17T10:00', 'Ville - seuil'), ...easyRuns(150)], '2030-01-20').type, 'ef', 'deux séances dures au plus');
// blocs courts laissés de côté dans la rotation, sauf s'il n'y a rien d'autre
const reps = (m) => ({ reps: { n: 6, m, paceSecKm: 250 } }), short = frac('2030-01-02', 'Ville - 12x400', reps(400));
assert.equal(workoutKey(nextRun([frac('2030-01-08', 'Ville - 6x800', reps(800)), short, ef('2030-01-10')], '2030-01-14').ref), '6x800');
assert.equal(workoutKey(nextRun([short, ef('2030-01-05')], '2030-01-14').ref), '12x400');
// 4 courses cette semaine : rien avant lundi prochain
s = nextRun(['2030-01-14', '2030-01-15', '2030-01-16', '2030-01-17'].map(ef), '2030-01-18');
assert.equal(s.day, dayNum('2030-01-21'));
// progression : 2 s/km plus vite après deux séances dures de suite à 8/10 ou moins, sinon même allure
const P = (d, rpe) => frac(d, 'Ville - 6x800', { rpe, ...reps(800) }), advice = (...l) => run('paceAdvice')(l[0], l).pace;
assert.equal(advice(P('2030-01-02', 8), P('2030-01-09', 7)), 248);
assert.equal(advice(P('2030-01-09', 8)), 250, 'une seule séance réussie');
assert.equal(advice(P('2030-01-02', 8), P('2030-01-09', 9)), 250);
assert.equal(advice(P('2030-01-09', 9), P('2030-01-02', 8)), 250);
assert.equal(advice(P('2030-01-02', 8), P('2030-01-09', null)), 250, 'ressenti manquant');

// zones et effet : gardés s'ils sont valides, sinon ignorés sans perdre la course
const Z = (x) => R('2030-01-10T10:00', 'Ville Course à pied', x);
assert.deepEqual([...Z({ zonesSec: [1, 2, 3, 4, 0] }).zonesSec], [1, 2, 3, 4, 0]);
assert.equal(Z({ zonesSec: [1, 'x', 3, 4, 5] }).zonesSec, null, 'zone non numérique refusée');
assert.equal(Z({ zonesSec: [1, 2] }).zonesSec, null, 'nombre de zones inattendu refusé');
assert.equal(Z({ effect: { aero: 3.3, anaero: 99 } }).effect.anaero, null, 'effet hors limites refusé');

// proposition de Claude (suggestion.json) : affichée seulement si elle est à jour et respecte les règles
const sug = (x) => run('cleanSuggestion')({ forDate: '2030-01-14', type: 'frac', title: '6x800', basedOnRunId: '2030-01-10T10:00', ...x });
const cs = (list, x, today, work = () => false) => run('claudeSuggestion')(list, sug(x), dayNum(today), work);
const lastEf = [frac('2030-01-08'), ef('2030-01-10')];
assert.equal(cs(lastEf, {}, '2030-01-14').title, '6x800', 'valable');
assert.equal(cs([...lastEf, ef('2030-01-13')], {}, '2030-01-14'), null, 'une course est arrivée depuis : périmée');
assert.equal(cs(lastEf, { forDate: '2030-01-13' }, '2030-01-14'), null, 'date passée');
assert.equal(cs(lastEf, {}, '2030-01-14', () => true), null, 'séance dure un jour travaillé : refusée');
assert.equal(cs(lastEf, { type: 'ef' }, '2030-01-14', () => true).type, 'ef', 'footing un jour travaillé : accepté');
assert.equal(cs([frac('2030-01-13')], { basedOnRunId: '2030-01-13T10:00' }, '2030-01-14'), null, 'deux séances dures de suite : refusée');
assert.equal(cs(lastEf, { type: 'tempo' }, '2030-01-14'), null, 'seuil sans base de zone 2 : refusé');
// séance rapide passée : footing ce jour-là (aujourd'hui ou plus tard), puis tout revient
const skip = (day) => { ctx.skipDay = day; run('runs.skip = cleanDay(skipDay)'); };
skip('2030-01-14');
assert.equal(cs(lastEf, {}, '2030-01-14'), null, 'fractionné de Claude écarté'); assert.equal(cs(lastEf, { type: 'ef' }, '2030-01-14').type, 'ef');
s = nextRun(lastEf, '2030-01-14'); assert.equal(s.type, 'ef'); assert.match(s.reasons[0], /passée/);
s = nextRun(lastEf, '2030-01-13'); assert.deepEqual([s.type, s.day], ['ef', dayNum('2030-01-14')], 'passée la veille');
assert.equal(nextRun(lastEf, '2030-01-15').type, 'frac', 'le lendemain : de nouveau proposée');
skip('hier'); assert.equal(run('runs.skip'), null); assert.equal(cs(lastEf, {}, '2030-01-14').title, '6x800', 'annulée : la proposition revient');
assert.equal(run('cleanSuggestion')({ type: 'sprint', forDate: '2030-01-14', title: 'x' }), null, 'type inconnu refusé');

// analyse de Claude : facultative, filtrée champ par champ
const an = (analysis) => run('cleanSuggestion')({ forDate: '2030-01-14', type: 'ef', title: 'x', analysis }).analysis;
assert.equal(an(undefined), null, 'ancien fichier sans analyse');
assert.equal(an('texte'), null); assert.equal(an({ runId: 'a', last: 3 }), null, 'rien d\'exploitable');
assert.equal(an({ runId: 7, trend: 't'.repeat(2000), autre: 1 }).trend.length, 1000);
assert.deepEqual(Object.keys(an({ last: 'ok', autre: 1 })), ['runId', 'summary', 'last', 'trend', 'watch'], 'champ inconnu écarté');

// Course > Statistiques
const E = (day, pace, zonesSec = [600, 1800, 100, 0, 0], x = {}) => R(day + 'T10:00', 'Ville Course à pied', { paceSecKm: pace, hrAvg: 145, zonesSec, ...x });
const wk = run('weeklyKm')([E('2030-01-07', 360), E('2030-01-13', 360), E('2030-01-14', 360)], dayNum('2030-01-16'), 3);
assert.deepEqual([...wk].map((w) => w.km), [0, 16, 8], 'semaines du lundi au dimanche, semaine vide comprise');
const easy = run('cleanEasyRuns')([E('2030-01-01', 380), E('2030-01-02', 360), E('2030-01-03', 370), E('2030-01-04', 400), E('2030-01-05', 300, [0, 600, 1800, 0, 0]), E('2030-01-06', 300, null), E('2030-01-07', 300, undefined, { km: 4 })]);
assert.equal(easy.length, 4, 'trop intense, sans zones ou trop courte : écartée');
assert.equal(run('easyLevel')(easy, dayNum('2030-01-10')).pace, 370, 'moyenne des 3 meilleures');
assert.equal(run('easyLevel')(easy, dayNum('2030-02-14')), null, 'moins de 2 sorties sur 6 semaines');
const I = (m, paceSecKm, name = '10x' + m) => R('2030-01-10T10:00', 'Ville - ' + name, { reps: { n: 10, m, paceSecKm } });
assert.equal(run('measuredIntervals')([I(400, 230), I(34, 888), I(101, 296)]).length, 1, 'blocs de 30/30 écartés');
assert.equal(run('measuredIntervals')([I(567, 212, "3'-2'-1'")]).length, 0, 'pyramide écartée');
const long = run('measuredIntervals')([I(1000, 252, '5x2000')])[0].reps;
assert.deepEqual([long.n, long.m, long.paceSecKm], [5, 2000, 252], 'tours automatiques de 1 km regroupés');
assert.equal(run('measuredIntervals')([I(982, 244, '4x4')])[0].reps.m, 982, 'durée dans le titre : longueur mesurée');

// temps projetés : il faut 2 séances à blocs longs sur 6 semaines, les blocs courts ne comptent pas
const F = (day, m, paceSecKm) => R(day + 'T10:00', 'Ville - 5x' + m, { reps: { n: 5, m, paceSecKm } });
const fcst = (list) => run('raceForecast')(list, dayNum('2030-01-20'));
const fc = fcst([F('2030-01-15', 1000, 300), F('2030-01-08', 800, 310), F('2030-01-10', 400, 200), F('2029-11-01', 1000, 200)]);
assert.equal(fc.n, 2); assert.equal(fc.block, 305); assert.deepEqual([...fc.k5], [1555, 1585]);
assert.ok(fc.k10[0] > fc.k5[0] * 2.1 && fc.k10[1] > fc.k10[0]);
assert.equal(fcst([F('2030-01-15', 1000, 300)]), null, 'une seule séance : pas de projection');
assert.equal(run('rangeText')([1196, 1260]), "20'00 – 21'00");

// synchronisation Garmin à la demande : faux dépôt GitHub, sans attente
async function garminCase({ sugAt = Infinity, answer, news = [], ms = 0, askStatus = [201] }) {
  const calls = [], shas = [];
  let id = null, now = Date.parse('2030-01-14T10:00:00Z');
  const enc = (d) => ({ sha: 's' + calls.length, content: Buffer.from(JSON.stringify(d)).toString('base64') });
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body });
  ctx.Date = class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
  ctx.fakeFetch = async (url, o = {}) => {
    const name = url.split('/').pop(); calls.push((o.method || 'GET') + ' ' + name);
    if (o.method === 'PUT') { const b = JSON.parse(o.body); shas.push(b.sha); const st = askStatus.length > 1 ? askStatus.shift() : askStatus[0]; if (st < 300) id = JSON.parse(Buffer.from(b.content, 'base64')).id; return reply(st, { message: '' }); }
    if (name === 'garmin-demande.json') return reply(200, enc({ id: 'x' }));
    if (name === 'garmin-etat.json') { const a = answer(id, calls.filter((c) => c === 'GET garmin-etat.json').length); if (a === 'coupure') throw new (run('TypeError'))('réseau'); return a ? reply(200, enc(a)) : reply(404); }
    if (name === 'runs.json') return reply(200, enc({ runs: [ef('2030-01-10'), ...news] }));
    if (name === 'suggestion.json' && calls.filter((c) => c === 'GET suggestion.json').length >= sugAt) return reply(200, enc({ forDate: '2030-01-15', type: 'ef', title: 'Footing', basedOnRunId: '2030-01-13T10:00' }));
    return reply(404);
  };
  ctx.oldRun = ef('2030-01-10'); ctx.wait = async () => { now += ms || 5000; };
  await run(`(async () => { fetch = fakeFetch; currentTab = 'test'; sync.cfg = { repo: 'a/b', token: 'x' }; garminSync.busy = false; runs.list = [oldRun]; runs.sha = null; await syncGarmin(wait); })()`);
  return { text: run('garminSync.text'), bad: run('garminSync.bad'), busy: run('garminSync.busy'), sug: run('runs.sug'), n: run('runs.list.length'), calls, shas };
}
(async () => {
  run('var currentTab');
  let g = await garminCase({ answer: (id, n) => (n < 3 ? { id: '2030-01-01T00:00:00.000Z', ok: true } : { id, ok: true }), news: [ef('2030-01-13')] });
  assert.match(g.text, /^1 nouvelle course reçue/); assert.equal(g.n, 2); assert.equal(g.busy, false);
  assert.equal(g.calls.filter((c) => c === 'GET garmin-etat.json').length, 3, 'une ancienne réponse ne compte pas');
  assert.ok(g.shas[0], 'fichier existant : remplacé avec son sha');
  g = await garminCase({ answer: (id) => ({ id, ok: true }) });
  assert.match(g.text, /^Aucune nouvelle course/); assert.equal(g.bad, false);
  g = await garminCase({ answer: (id) => ({ id, ok: false }), news: [ef('2030-01-13')] });
  assert.match(g.text, /a échoué/); assert.equal(g.bad, true); assert.equal(g.n, 1);
  // nouvelle course : l'app attend l'analyse de Claude, puis la montre ; sans réponse, elle rend la main
  g = await garminCase({ answer: (id) => ({ id, ok: true, analyse: true }), news: [ef('2030-01-13')], sugAt: 4 });
  assert.match(g.text, /^1 nouvelle course reçue\. Analyse et prochaine séance à jour/); assert.equal(g.sug.title, 'Footing'); assert.equal(g.bad, false);
  g = await garminCase({ answer: (id) => ({ id, ok: true, analyse: true }), news: [ef('2030-01-13')] });
  assert.match(g.text, /pas encore prête/); assert.equal(g.busy, false); assert.equal(g.n, 2);
  g = await garminCase({ answer: () => null });
  assert.match(g.text, /Pas de réponse/); assert.equal(g.busy, false, 'le bouton redevient utilisable');
  g = await garminCase({ answer: (id, n) => (n === 1 ? 'coupure' : { id, ok: true }) });
  assert.match(g.text, /^Aucune nouvelle course/, 'coupure passagère tolérée');
  g = await garminCase({ answer: (id) => ({ id, ok: true }), ms: 36e5 });
  assert.match(g.text, /^Aucune nouvelle course/, 'retour après une longue mise en veille');
  g = await garminCase({ answer: (id) => ({ id, ok: true }), askStatus: [409, 201] });
  assert.equal(g.shas.length, 2, 'écriture concurrente : réessayée'); assert.equal(g.bad, false);
  g = await garminCase({ answer: () => null, askStatus: [401] });
  assert.match(g.text, /Jeton invalide/); assert.equal(g.bad, true);
  // passer la séance : retenue seulement si le dépôt l'a bien enregistrée, relue à la synchro
  const skipCase = async (status) => { let put = null;
    ctx.fakeFetch = async (url, o = {}) => { if (o.method === 'PUT') { put = JSON.parse(Buffer.from(JSON.parse(o.body).content, 'base64')); return { ok: status < 300, status, json: async () => ({ message: '' }) }; }
      return put && url.endsWith('seance-passee.json') ? { ok: true, status: 200, json: async () => ({ sha: 's', content: Buffer.from(JSON.stringify(put)).toString('base64') }) } : { ok: false, status: 404, json: async () => ({}) }; };
    await run(`(async () => { fetch = fakeFetch; toast = refreshView = () => {}; runs.skip = null; await setSkip('2030-01-14'); })()`);
    return { put, skip: run('runs.skip'), busy: run('skipBusy') }; };
  assert.deepEqual(await skipCase(401), { put: { day: '2030-01-14' }, skip: null, busy: false }, 'échec : rien ne change');
  assert.equal((await skipCase(201)).skip, '2030-01-14');
  run('runs.skip = null'); await run('fetchRuns()'); assert.equal(run('runs.skip'), '2030-01-14', 'relue depuis le dépôt');
  // ---------- nutrition ----------
  const J = (x) => JSON.parse(JSON.stringify(x));
  const food = (u, over) => ({ d: '2030-01-14', m: 1, n: 'Riz', q: 150, v: [145, 3, 32, 0.5], u, ...over });
  const cleanNutri = (x) => J(run('cleanNutri')(x)), mergeNutri = (a, b) => J(run('mergeNutri')(a, b));
  assert.deepEqual(cleanNutri('n\'importe quoi'), { goals: null, log: {}, foods: {}, favs: {}, plats: {} });
  assert.deepEqual(Object.keys(cleanNutri({ log: { ok: food(1), 'a b': food(1), jour: food(1, { d: 'hier' }), repas: food(1, { m: 9 }), poids: food(1, { q: -5 }), kcal: food(1, { v: [null, 1, 1, 1] }), del: { x: 1, u: 2, n: 'reste' } } }).log), ['ok', 'del']);
  assert.deepEqual(cleanNutri({ log: { a: food(1, { v: [145, null, 320, 0] }) } }).log.a.v, [145, null, null, 0], 'macro absente ou impossible : inconnue, pas 0');
  assert.equal(cleanNutri({ goals: { k: 0, u: 1 } }).goals, null);
  const m1 = cleanNutri({ goals: { k: 2000, u: 5 }, log: { a: food(1), b: { x: 1, u: 9 } } }), m2 = cleanNutri({ goals: { k: 2100, u: 6 }, log: { b: food(3), c: food(4) } });
  for (const m of [mergeNutri(m1, m2), mergeNutri(m2, m1)]) {
    assert.deepEqual(Object.keys(m.log).sort(), ['a', 'b', 'c']); assert.equal(m.log.b.x, 1, 'supprimé : ne revient pas'); assert.equal(m.goals.k, 2100);
  }
  assert.deepEqual(J(run('nutriTotal')([food(1), food(1, { q: 100, v: [100, null, 10, 1] })])), { k: 317.5, p: 4.5, g: 58, l: 1.75, miss: true });
  // recherche dans la vraie liste
  const list = JSON.parse(fs.readFileSync(path.join(root, 'data/aliments.json'), 'utf8'));
  assert.ok(list.length > 3000 && list.every((f) => f.length === 5 && typeof f[0] === 'string' && f[1] >= 0 && f[1] <= 1000 && f.slice(2).every((v) => v === null || (v >= 0 && v <= 100))));
  ctx.rawFoods = list; run('foods = rawFoods.map((f) => ({ n: f[0], v: f.slice(1), w: foodWords(f[0]) }))');
  const find = (q) => J(run('searchFoods')(run('foods'), q)).map((f) => f.n);
  for (const q of ['œufs', 'riz blanc cuit', 'poulet', 'bananes', 'flocons d’avoine', 'pates cuites', 'saumon', 'lentilles']) assert.ok(find(q).length, q);
  assert.deepEqual(find('œuf').sort(), find('oeufs').sort()); assert.match(find('lait')[0], /^Lait\b/); assert.match(find('pâtes')[0], /^Pâtes/); assert.ok(!find('riz').some((n) => /^chorizo/i.test(n))); assert.match(find('riz')[0], /^Riz/); assert.deepEqual(find(' '), []); assert.deepEqual(find('zzzz'), []); assert.match(find('poulet filet cuit')[0], /^Poulet, filet/);
  if (process.env.VOIR) for (const q of process.env.VOIR.split(',')) console.log(q, '->', find(q).slice(0, 4));
  // synchro : fichier absent, rien à écrire, écriture concurrente refusionnée, échec signalé
  const nutriCase = async (local, remote, { status = [201], during } = {}) => {
    const puts = []; let n = 0; ctx.localDoc0 = local;
    ctx.fakeFetch = async (url, o = {}) => {
      assert.ok(url.endsWith('/contents/nutrition.json'), url);
      if (o.method === 'PUT') { const st = status[Math.min(puts.length, status.length - 1)]; puts.push({ sha: JSON.parse(o.body).sha, doc: JSON.parse(Buffer.from(JSON.parse(o.body).content, 'base64')) });
        if (st === 409 && during) remote = during; return { ok: st < 300, status: st, json: async () => ({ message: '' }) }; }
      n++; return remote ? { ok: true, status: 200, json: async () => ({ sha: 's' + n, content: Buffer.from(JSON.stringify(remote)).toString('base64') }) } : { ok: false, status: 404, json: async () => ({}) };
    };
    const err = await run(`(async () => { fetch = fakeFetch; toast = refreshView = () => {}; sync.cfg = { repo: 'x/y', token: 't' }; nutri.doc = cleanNutri(localDoc0); try { await syncNutri(); } catch (e) { return e.status; } })()`);
    return { puts, err, log: Object.keys(run('nutri.doc.log')).sort() };
  };
  let s = await nutriCase({ log: { a: food(1) } }, null);
  assert.equal(s.puts.length, 1); assert.equal(s.puts[0].sha, undefined, 'premier envoi : fichier créé');
  s = await nutriCase({ log: {} }, null); assert.equal(s.puts.length, 0, 'journal vide : pas de commit');
  s = await nutriCase({ log: { a: food(1) } }, { log: { a: food(1) } }); assert.equal(s.puts.length, 0, 'identique : pas de commit');
  s = await nutriCase({ log: { a: food(1) } }, { log: {} }, { status: [409, 200], during: { log: { b: food(2) } } });
  assert.deepEqual(Object.keys(s.puts[1].doc.log).sort(), ['a', 'b'], 'écriture concurrente : rien n\'est perdu'); assert.deepEqual(s.log, ['a', 'b']);
  s = await nutriCase({ log: { a: food(1) } }, null, { status: [403] }); assert.equal(s.err, 403, 'échec remonté à runSync'); assert.deepEqual(s.log, ['a']);
  // export puis import
  const back = run(`store.load(); nutri.doc = cleanNutri({ goals: { k: 2000, u: 1 }, log: { a: ${JSON.stringify(food(1))} } }); parseBackup(JSON.stringify(buildBackup())).nutrition`);
  assert.deepEqual(J(back), J(run('nutri.doc')), 'aller-retour de la sauvegarde');
  // ---------- scan ----------
  const cleanCode = run('cleanCode');
  assert.equal(cleanCode('3017620422003'), '3017620422003'); assert.equal(cleanCode(' 3017 6204 22003 '), '3017620422003');
  assert.equal(cleanCode('036000291452'), '0036000291452', 'code américain à 12 chiffres'); assert.equal(cleanCode('96385074'), '96385074', 'code court');
  for (const bad of ['3017620422004', '123', '', '30176204220031', 'abcdefgh', '../../x']) assert.equal(cleanCode(bad), null, bad);
  assert.equal(run('isStoreCode')('2000000000008'), true); assert.equal(run('isStoreCode')('20000011'), false);
  const off = (p) => J(run('offFood')('3017620422003', { product: p }));
  const nuts = { 'energy-kcal_100g': 539, energy_100g: 2252, proteins_100g: 6.3, carbohydrates_100g: '57.5', fat_100g: 30.9 };
  assert.deepEqual(off({ product_name: 'Spread', product_name_fr: 'Pâte à tartiner', brands: 'Marque, Autre', serving_quantity: '15', nutriments: nuts }), { c: '3017620422003', n: 'Pâte à tartiner · Marque', v: [539, 6.3, 57.5, 30.9], q: 15 });
  assert.equal(off({ product_name: 'Marque noisette', brands: 'Marque', nutriments: nuts }).n, 'Marque noisette', 'marque non répétée');
  assert.deepEqual(off({ product_name: 'X', nutriments: { energy_100g: 418.4, proteins_100g: 500, fat_100g: '' } }).v, [100, null, null, null], 'kJ convertis, valeur impossible ou vide : inconnue');
  assert.deepEqual(off({ product_name: 'X' }).v, [null, null, null, null]);
  for (const j of [null, {}, { status: 0 }, { product: 'x' }]) assert.equal(run('offFood')('3017620422003', j), null);
  const odd = run('oddFood'); assert.equal(odd([539, 6.3, 57.5, 30.9]), false); assert.equal(odd([2252, 6.3, 57.5, 30.9]), true, 'kJ pris pour des kcal'); assert.equal(odd([100, null, 10, 1]), false); assert.equal(odd([59, 10, 4, 0]), false);
  const look = async (status, body) => { ctx.fakeFetch = async (url, o) => { assert.match(url, /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/3017620422003\.json\?/); assert.equal(o.credentials, 'omit'); return { ok: status < 300, status, json: async () => body }; }; ctx.AbortSignal = AbortSignal; return run(`(async () => { fetch = fakeFetch; try { return await fetchProduct('3017620422003'); } catch (e) { return e.message; } })()`); };
  assert.equal(await look(404), null); assert.equal(await look(200, { status: 0 }), null); assert.equal(await look(503), 'HTTP 503'); assert.equal((await look(200, { product: { product_name: 'X', nutriments: nuts } })).v[0], 539);
  // produits gardés : nettoyage, fusion, suppression, recherche, lien depuis le journal
  const prod = (u, over) => ({ n: 'Yaourt maison', v: [60, 4, 5, 3], q: 125, u, ...over });
  const docA = cleanNutri({ log: { a: food(1, { c: '3017620422003' }), b: food(1, { c: '../x' }) }, foods: { 3017620422003: prod(1), bad: prod(1, { v: [] }), del: { x: 1, u: 4 } } });
  assert.deepEqual(Object.keys(docA.foods).sort(), ['3017620422003', 'del']); assert.equal(docA.log.a.c, '3017620422003'); assert.equal('c' in docA.log.b, false);
  const docB = cleanNutri({ foods: { 3017620422003: prod(2, { v: [70, 4, 5, 3] }), del: prod(3) } });
  for (const m of [mergeNutri(docA, docB), mergeNutri(docB, docA)]) { assert.equal(m.foods['3017620422003'].v[0], 70, 'correction la plus récente'); assert.equal(m.foods.del.x, 1); }
  ctx.docA = docA; run('nutri.doc = docA');
  assert.equal(run("nutri.food('del')"), null); assert.equal(run("nutri.food('inconnu')"), null);
  assert.equal(run("searchFoods([...foods, ...nutri.foodList()], 'yaourt')[0].n"), 'Yaourt maison', 'mes produits en premier');
  assert.deepEqual(J(run('parseBackup(JSON.stringify(buildBackup())).nutrition')), docA, 'produits dans la sauvegarde');
  s = await nutriCase({ log: {}, foods: { p1: prod(1) } }, { log: { b: food(2) }, foods: { p2: prod(1) } }, { status: [200] });
  assert.deepEqual(Object.keys(s.puts[0].doc.foods).sort(), ['p1', 'p2']); assert.ok(s.puts[0].doc.log.b);
  // le lecteur fourni lit un code dessiné ici (barres EAN-13 de 3017620422003)
  vm.runInContext(fs.readFileSync(path.join(root, 'vendor/zxing/zxing.js'), 'utf8') + ';globalThis.ZX = ZXingWASM;', Object.assign(ctx, { WebAssembly, URL, TextDecoder, TextEncoder, performance, Uint8ClampedArray }));
  ctx.wasmBytes = fs.readFileSync(path.join(root, 'vendor/zxing/zxing_reader.wasm'));
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'], R = L.map((b) => b.replace(/./g, (x) => 1 - x)), G = R.map((b) => [...b].reverse().join(''));
  const d = [...'3017620422003'].map(Number), par = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL'][d[0]];
  const bits = '0'.repeat(12) + '101' + d.slice(1, 7).map((x, i) => (par[i] === 'L' ? L : G)[x]).join('') + '01010' + d.slice(7).map((x) => R[x]).join('') + '101' + '0'.repeat(12);
  const iw = bits.length * 3, ih = 120, px = new Uint8ClampedArray(iw * ih * 4).fill(255);
  for (let y = 10; y < ih - 10; y++) for (let x = 0; x < iw; x++) if (bits[Math.floor(x / 3)] === '1') px.fill(0, (y * iw + x) * 4, (y * iw + x) * 4 + 3);
  ctx.img = { data: px, width: iw, height: ih, colorSpace: 'srgb' };
  const read = await run(`(async () => { await ZX.prepareZXingModule({ overrides: { wasmBinary: wasmBytes }, fireImmediately: true }); return ZX.readBarcodes(img, { formats: ['EAN13', 'EAN8', 'UPCA'], maxNumberOfSymbols: 1, tryHarder: true }); })()`);
  assert.equal(read[0] && cleanCode(read[0].text), '3017620422003', 'lecture du code-barres');
  // objectifs : le reste après les protéines se partage en % entre glucides et lipides
  assert.equal(run('goalRest(2000, 100)'), 1600); assert.equal(run('goalRest(2000, null)'), null); assert.equal(run('goalRest(300, 100)'), -100);
  assert.deepEqual(J(run('goalGrams(1600, 50)')), { g: 200, l: 89 }); assert.deepEqual(J(run('goalGrams(1600, 100)')), { g: 400, l: 0 }); assert.deepEqual(J(run('goalGrams(0, 40)')), { g: 0, l: 0 });
  // ---------- recettes (données inventées) : 500 g, 1000 kcal, 50 P, 100 G, 40 L ----------
  const ing = (n, q, v, over) => ({ n, q, v, ...over }), items = [ing('A', 400, [150, 10, 20, 3]), ing('B', 100, [400, 10, 20, 28])];
  const share = (r, i) => J(run('shareFood')({ n: 'Plat', items, ...r }, i)), eat = (r, i) => J(run('nutriTotal')([share(r, i)]));
  assert.deepEqual(share({ s: [1, 1, 1, 1] }, 2), { n: 'Plat', q: 125, v: [200, 10, 20, 8] });
  assert.deepEqual(eat({ s: [1, 1, 1, 1] }, 0), { k: 250, p: 12.5, g: 25, l: 10, miss: false });
  assert.deepEqual([0, 1].map((i) => eat({ s: [300, 100] }, i).k), [750, 250], 'parts pesées : au prorata');
  for (const s of [[1, 1, 1], [210, 340, 95.5]]) assert.ok(Math.abs(s.map((_, i) => eat({ s }, i).k).reduce((a, b) => a + b) - 1000) < 0.5, 'les parts font tout le plat');
  const missing = J(run('shareFood')({ n: 'P', items: [items[0], ing('C', 100, [10, null, 1, 1])], s: [1] }, 0));
  assert.equal(missing.w, 1); assert.equal(J(run('nutriTotal')([missing])).miss, true, 'valeur manquante signalée jusque dans le total du jour');
  const ate = (...l) => Object.fromEntries(l.map((i, n) => ['e' + n, { r: 'r1', i, u: 1 }])), left = (s, log, o) => J(run('sharesLeft')({ id: 'r1', s, o }, log));
  assert.deepEqual(left([1, 1, 1], {}), [0, 1, 2]); assert.deepEqual(left([1, 1, 1], ate(0)), [1, 2]); assert.deepEqual(left([1, 1], ate(0, 1)), [], 'terminée');
  assert.deepEqual(left([1, 1], { e0: { x: 1, u: 2 }, e1: { r: 'autre', i: 0 } }), [0, 1], 'entrée supprimée ou autre recette : part disponible');
  assert.deepEqual(left([300, 200, 100], ate(1)), [0, 2]); assert.deepEqual(left([1, 1, 1], ate(0), [1]), [2], 'part retirée sans le journal');
  assert.equal(left([1, 1, 1], ate(3)).length, 2, '4 parts ramenées à 3 : celle déjà mangée compte'); assert.equal(left([1, 1], ate(0, 0)).length, 0, 'même part notée sur deux appareils');
  const rec = J(run('recentFoods')({ a: food(1), b: food(5, { q: 80 }), c: food(3, { n: 'Pain' }), d: food(9, { n: 'Plat', r: 'r1', i: 0 }), e: { x: 1, u: 10 }, f: food(4, { n: 'Favori' }) }, ['Favori']));
  assert.deepEqual(rec.map((f) => [f.n, f.q]), [['Riz', 80], ['Pain', 150]], 'récents : sans doublon, sans part de recette, dernière quantité');
  ctx.docR = cleanNutri({ log: { a: food(3, { n: 'Yaourt', c: 'p1', q: 90 }), b: food(2, { n: 'Parti', c: 'p2' }) }, foods: { p1: prod(5, { v: [70, 4, 5, 3] }), p2: { x: 1, u: 6 } } }); run('nutri.doc = docR');
  assert.deepEqual(J(run('recentList()')).map((f) => [f.c, f.q, f.v[0]]), [['p1', 90, 70]], 'récents : valeurs corrigées, produit supprimé absent');
  const plat = (u, over) => ({ n: 'Plat', items, s: [1, 1], u, ...over });
  const docP = cleanNutri({ log: { a: food(1, { r: 'r1', i: 1, w: 1 }), b: food(1, { r: 'r1', i: 99 }) }, favs: { Riz: food(1), ['x'.repeat(201)]: food(1) },
    plats: { r1: plat(1, { o: [0, 'x'] }), repas: plat(1, { s: undefined }), vide: plat(1, { items: [] }), faux: plat(1, { items: [items[0], { n: 'B' }] }), parts: plat(1, { s: [1, 0] }), trop: plat(1, { s: Array(51).fill(1) }) } });
  assert.deepEqual(Object.keys(docP.plats).sort(), ['r1', 'repas'], 'plat abîmé : ignoré en entier'); assert.deepEqual(docP.plats.r1.o, [0]); assert.equal('s' in docP.plats.repas, false);
  assert.deepEqual([docP.log.a.r, docP.log.a.i, docP.log.a.w, docP.log.b.r], ['r1', 1, 1, undefined]); assert.deepEqual(Object.keys(docP.favs), ['Riz']);
  assert.deepEqual(cleanNutri(docP), docP, 'relire ne change rien');
  for (const m of [mergeNutri(docP, cleanNutri({ plats: { r1: { x: 1, u: 2 } }, favs: { Pain: food(2) } })), mergeNutri(cleanNutri({ plats: { r1: { x: 1, u: 2 } }, favs: { Pain: food(2) } }), docP)]) { assert.equal(m.plats.r1.x, 1); assert.deepEqual(Object.keys(m.favs).sort(), ['Pain', 'Riz']); }
  ctx.docP = docP; run('nutri.doc = docP'); assert.deepEqual(J(run('parseBackup(JSON.stringify(buildBackup())).nutrition')), docP, 'recettes dans la sauvegarde');
  assert.deepEqual(J(run('plats.usable()')).map((p) => p.id), ['repas'], 'plus de part : la recette n\'est plus proposée'); assert.deepEqual(J(run("findPlats('plat')")).map((p) => p.id), ['repas'], 'ni dans la recherche');
  s = await nutriCase({ log: {}, plats: { r1: plat(2) } }, { log: {}, plats: { r2: plat(1) } }, { status: [200] }); assert.deepEqual(Object.keys(s.puts[0].doc.plats).sort(), ['r1', 'r2']);
  // ---------- conseils de charge ----------
  run(`for (const [id, equipment] of [['t_bar', 'barbell'], ['t_db', 'dumbbell'], ['t_mach', 'machine']]) lib.byId[id] = { id, equipment, primaryMuscles: ['chest'] };
    store.data = { sessions: [], templates: [], activeId: null, gear: cleanGear(null), tombstones: { templates: {}, sessions: {}, weights: {} } };`);
  // list : [charge, reps] de la plus ancienne à la plus récente
  const hist = (ex, list) => { ctx.L = list; ctx.X = ex; run(`store.data.sessions = L.map(([kg, reps], i) => ({ id: 's' + i, name: 'S', start: 1e12 + i * 864e5, end: 1e12 + i * 864e5 + 36e5, exercises: [{ exId: X, sets: reps.map((r) => ({ kg, reps: r, done: true })) }] }))`); };
  const sug = (ex, list, reps = '8-12') => { hist(ex, list); ctx.T = reps; return J(run('suggestNext(X, T, {}, null)')); };
  const three = (kg, a, b, c) => [[kg, a], [kg, b], [kg, c]];
  let adv = sug('t_bar', three(60, [8, 8, 8], [9, 9, 9], [10, 10, 10])); assert.deepEqual([adv.kg, adv.reps], [60, 11], 'progrès en reps : pas un blocage');
  adv = sug('t_bar', three(60, [8, 8, 8], [8, 8, 8], [8, 8, 8])); assert.equal(adv.kg, 55, 'vrai blocage'); assert.match(adv.why, /Bloqué 3 .*55 kg/);
  assert.equal(sug('t_bar', [[60, [8, 8]], [60, [9, 9]], [60, [8, 8]], [60, [9, 9]]]).kg, 55, 'aller-retour sans nouveau record : blocage');
  for (const [ex, kg, want] of [['t_db', 10, 8], ['t_mach', 10, 7.5], ['t_mach', 5, 2.5], ['t_mach', 2.5, 2.5], ['t_bar', 20, 20], ['t_bar', 22.5, 20]]) assert.equal(sug(ex, three(kg, [8, 7], [8, 7], [8, 7])).kg, want, 'décharge ' + ex + ' ' + kg);
  for (const [ex, kg, want] of [['t_db', 9, 11], ['t_db', 10, 12], ['t_mach', 61, 63.5], ['t_bar', 60, 62.5]]) { adv = sug(ex, [[kg, [12, 12]]]); assert.equal(adv.kg, want, 'hausse ' + ex + ' ' + kg); assert.ok(adv.why.includes('+' + run('fmtNum')(want - kg) + ' kg'), adv.why); }
  assert.deepEqual(J(run("plateSplit(82.5, 20)")), { side: [25, 5, 1.25], kg: 82.5 });
  const warm = J(run("warmupSets(100, 't_bar')")); assert.equal(warm[0].kg, 20); assert.ok(warm.every((x, i) => x.kg < 100 && (!i || x.kg > warm[i - 1].kg)), 'échauffement : montée, sous la charge de travail');
  hist('t_bar', [[60, [8]], [62.5, [8]]]); assert.equal(run('prFlags(store.data.sessions[1])').size, 1, 'record battu'); assert.equal(run('prFlags(store.data.sessions[0])').size, 0, 'première fois : pas de record annoncé');

  // ---------- données abîmées ----------
  for (const [txt, want] of [['2 500', 2500], ['2\u202f500', 2500], ['80,5', 80.5], ['80,', 80], ['0', 0], ['12abc', null], ['1.234,5', null], ['', null], ['-', null]]) assert.equal(run('parseNum')(txt), want, 'nombre : ' + txt);
  ctx.bad = { app: 'muscu', version: 1, data: { templates: [], sessions: [{ id: 'z', name: 'Z', start: 1, end: 2, exercises: [{ exId: 'a', sets: [null, 'x', { kg: 50, reps: 8, done: true }, { kg: 'lourd', reps: 8, done: true }] }] }] } };
  assert.deepEqual(J(run('parseBackup(JSON.stringify(bad)).sessions[0].exercises[0].sets')), [{ kg: 50, reps: 8, done: true }, { kg: null, reps: 8, done: true }], 'séries abîmées');
  assert.deepEqual(J(run("cleanGroups({ a: { kind: 'superset', rounds: 60, rest: 0, work: 40, minutes: 130 } }).a")), { kind: 'superset', mode: 'classique', rounds: 50, rest: 0, work: 40, minutes: 120 }, 'hors limites : ramené à la limite');
  const disk = { k: '{"coupé', ok: '{"a":1}' };
  ctx.localStorage.getItem = (k) => disk[k] ?? null; ctx.localStorage.setItem = (k, v) => { disk[k] = v; };
  assert.equal(run("loadJson('k')"), null); assert.equal(disk['k.illisible'], '{"coupé', 'original gardé'); assert.deepEqual(J(run("loadJson('ok')")), { a: 1 }); assert.equal(disk['ok.illisible'], undefined);
  run('toast = () => {}; refreshView = () => {}; syncSoon = () => {};');
  assert.equal(run("nutri.put('q1', null)"), true); ctx.localStorage.setItem = () => { throw new Error('plein'); }; assert.equal(run("nutri.put('q1', null)"), false, 'stockage plein : pas de « Ajouté »');
  ctx.localStorage.getItem = () => null; ctx.localStorage.setItem = noop;
  // déconnexion pendant une synchro : pas d'exception
  run("sync.cfg = { repo: 'a/b', token: 'x' }; sync.busy = false;"); ctx.fakeFetch = async () => { run('sync.cfg = null'); return { ok: false, status: 404, json: async () => ({}) }; };
  const realFetch = ctx.fetch; ctx.fetch = (...a) => ctx.fakeFetch(...a); assert.equal(await run('runSync()'), false); assert.equal(run('sync.busy'), false); ctx.fetch = realFetch;
  // même jour : course du matin avant la muscu du soir
  ctx.T0 = new Date(2030, 0, 2, 19).getTime(); run("store.data.sessions = [{ id: 'm', name: 'M', start: T0, end: T0 + 36e5, exercises: [] }]; runs.list = [cleanRun({ id: '1', start: '2030-01-02T07:00', title: 'Ville', kind: 'ef', km: 5, durationSec: 1800 })];");
  assert.deepEqual(J(run("recapItems(dayNum('2030-01-02')).sort((a, b) => a.t - b.t).map((x) => x.sport)")), ['Course', 'Muscu']);

  // tous les fichiers de la page sont dans le cache hors ligne, et existent
  const assets = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/const ASSETS = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g).map((a) => a.slice(1, -1));
  for (const a of assets) assert.ok(fs.existsSync(path.join(root, a)), a);
  for (const [, a] of fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/<script src="([^"]+)"/g)) assert.ok(assets.includes(a), a);
  console.log('OK : toutes les vérifications passent');
})().catch((e) => { console.error(e); process.exit(1); });
