// Onglet Nutrition : journal du jour (calories, protéines, glucides, lipides), objectifs, recherche dans la table Ciqual.
// Gardé sous sa propre clé et dans nutrition.json du dépôt de synchro, jamais dans data.json : une ancienne version de l'app
// réécrit data.json avec les seuls champs qu'elle connaît, elle effacerait donc le journal.
//   goals : { k, p, g, l, u } ou null
//   log   : { id: { d: 'AAAA-MM-JJ', m: repas 0-3, n: nom, q: grammes, v: [kcal, p, g, l] pour 100 g, u } } ; supprimé = { x: 1, u }
// Le nom et les valeurs sont copiés dans l'entrée : le passé ne bouge pas si la table d'aliments change.
// shortcut: tout le journal tient dans un fichier et dans le localStorage (≈ 0,6 Mo par an) ; découper par année vers 3 Mo.
const NUTRI_KEY = 'muscu.nutri';
const NUTRI_FILE = 'nutrition.json';
const MEALS = ['Petit-déjeuner', 'Déjeuner', 'Dîner', 'Collation'];
const MACROS = [['k', 'Calories', 'kcal'], ['p', 'Protéines', 'g'], ['g', 'Glucides', 'g'], ['l', 'Lipides', 'g']];

// ---------- données (fonctions pures ; cleanNutri filtre ce qui vient du dépôt ou d'un fichier) ----------
function cleanNutri(x) {
  const out = { goals: null, log: {} };
  if (!x || typeof x !== 'object') return out;
  const o = x.goals;
  if (o && Number.isFinite(o.u) && fin(o.k, 1, 20000)) out.goals = { k: o.k, p: fin(o.p, 0, 2000), g: fin(o.g, 0, 2000), l: fin(o.l, 0, 2000), u: o.u };
  for (const [id, e] of Object.entries(x.log && typeof x.log === 'object' ? x.log : {})) {
    if (!/^[\w-]{1,40}$/.test(id) || id === '__proto__' || !e || !Number.isFinite(e.u)) continue;
    if (e.x) { out.log[id] = { x: 1, u: e.u }; continue; }
    if (!cleanDay(e.d) || ![0, 1, 2, 3].includes(e.m) || typeof e.n !== 'string' || !fin(e.q, 0.1, 5000) || !Array.isArray(e.v) || fin(e.v[0], 0, 1000) == null) continue;
    out.log[id] = { d: e.d, m: e.m, n: e.n.slice(0, 200), q: e.q, v: [e.v[0], ...[1, 2, 3].map((i) => fin(e.v[i], 0, 100))], u: e.u };
  }
  return out;
}
// par entrée, le plus récent gagne (une suppression est une entrée comme une autre) ; à égalité, a (local)
function mergeNutri(a, b) {
  const log = { ...b.log };
  for (const [id, e] of Object.entries(a.log)) if (!log[id] || e.u >= log[id].u) log[id] = e;
  return { goals: !b.goals || (a.goals && a.goals.u >= b.goals.u) ? a.goals : b.goals, log };
}
// total d'une liste d'entrées ; miss : une macro au moins est inconnue, le total est donc un minimum
function nutriTotal(entries) {
  const t = { k: 0, p: 0, g: 0, l: 0, miss: false };
  for (const e of entries) MACROS.forEach(([key], i) => { if (e.v[i] == null) t.miss = true; else t[key] += e.v[i] * e.q / 100; });
  return t;
}

const nutri = {
  doc: cleanNutri(null),
  load() { try { this.doc = cleanNutri(JSON.parse(localStorage.getItem(NUTRI_KEY))); } catch (e) {} },
  save() {
    try { localStorage.setItem(NUTRI_KEY, JSON.stringify(this.doc)); return true; }
    catch (e) { toast('Stockage plein : ton journal n\'est PAS enregistré sur cet appareil.'); return false; }
  },
  day: (d) => Object.entries(nutri.doc.log).filter(([, e]) => e.d === d).map(([id, e]) => ({ id, ...e })),
  // écrit une entrée (null : la supprime), puis synchronise
  put(id, e) { this.doc.log[id] = e ? { ...e, u: Date.now() } : { x: 1, u: Date.now() }; this.changed(); },
  changed() { this.save(); syncSoon(4000); refreshView(); }, // 4 s : plusieurs aliments d'un même repas partent ensemble
};
nutri.load();

// appelé par runSync ; relit et refusionne si un autre appareil a écrit entre-temps
async function syncNutri() {
  let merged;
  for (let attempt = 0; ; attempt++) {
    const f = await readRepoJson(NUTRI_FILE);
    const remote = cleanNutri(f && f.doc());
    merged = mergeNutri(nutri.doc, remote);
    if (canon(merged) === canon(remote)) break;
    try { await writeRemote(merged, f && f.sha, NUTRI_FILE, 'Nutrition'); break; }
    catch (e) { if (!e.conflict || attempt >= 3) throw e; }
  }
  nutri.doc = mergeNutri(nutri.doc, merged); // le journal a pu changer pendant les appels réseau
  if (canon(nutri.doc) !== canon(merged)) sync.pending = true;
  nutri.save();
}

// ---------- recherche d'aliments ----------
let foods = null; // [[nom, kcal, p, g, l], …] ; chargé à la première recherche
async function loadFoods() {
  if (foods) return;
  const r = await fetch('data/aliments.json');
  if (!r.ok) throw new Error('aliments');
  foods = (await r.json()).map((f) => ({ n: f[0], v: f.slice(1), w: foodWords(f[0]) }));
}
const foodWords = (s) => norm(s).replace(/œ/g, 'oe').split(/[^a-z0-9]+/).filter(Boolean);
// chaque mot tapé doit commencer un mot du nom (« riz » ne trouve pas « chorizo ») ; pluriel ignoré.
// Aucun nom n'a tous les mots : ceux qui en ont le plus (.partial), d'abord avec le premier mot tapé. Ordre : mot exact (« lait » avant « laitue »), place dans le nom, valeur moyenne de l'aliment, nom court.
const stem = (w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w);
function searchFoods(list, query) {
  const tokens = foodWords(query).filter((t) => t.length > 1);
  if (!tokens.length) return [];
  const gap = (w, t) => (w === t ? 0 : stem(w) === stem(t) ? 1 : w.startsWith(stem(t)) ? 2 : 3);
  const rows = list.map((f) => {
    const gaps = tokens.map((t) => Math.min(...f.w.map((w) => gap(w, t))));
    return { f, gaps, miss: gaps.filter((g) => g === 3).length, at: f.w.findIndex((w) => gap(w, tokens[0]) === gaps[0]), avg: f.n.includes('(aliment moyen)') ? 0 : 1 };
  });
  const miss = Math.min(...rows.map((r) => r.miss));
  if (miss === tokens.length) return [];
  const out = rows.filter((r) => r.miss === miss)
    .sort((a, b) => (a.gaps[0] === 3) - (b.gaps[0] === 3) || sum(a.gaps) - sum(b.gaps) || a.at - b.at || a.avg - b.avg || a.f.w.length - b.f.w.length || a.f.n.localeCompare(b.f.n, 'fr'))
    .map((r) => r.f);
  out.partial = miss > 0;
  return out;
}

// ---------- affichage ----------
let nutriDay = null; // null : aujourd'hui (suit le changement de jour)
const kcalText = (v) => fmtInt(v) + ' kcal';
const macroText = (v, q = 100) => 'P ' + gText(v[1], q) + ' · G ' + gText(v[2], q) + ' · L ' + gText(v[3], q);
const gText = (v, q) => (v == null ? '?' : fmtNum(round1(v * q / 100)) + ' g');

function renderNutrition(root) {
  const today = dayKeyOf(Date.now()), day = nutriDay || today;
  const entries = nutri.day(day), total = nutriTotal(entries), goals = nutri.doc.goals;
  const noon = dayNoon(day);
  const go = (delta) => { const k = dayKeyOf(noon + delta * 864e5); nutriDay = k >= today ? null : k; renderNutrition(root); };
  const label = day === today ? "Aujourd'hui" : new Date(noon).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  root.replaceChildren(h('div', { class: 'pad' },
    h('h1', {}, 'Nutrition'),
    h('div', { class: 'row between cal-nav' },
      h('button', { class: 'btn', 'aria-label': 'Jour précédent', onclick: () => go(-1) }, '‹'),
      h('b', { class: 'cal-title' }, label.charAt(0).toUpperCase() + label.slice(1)),
      h('button', { class: 'btn', 'aria-label': 'Jour suivant', disabled: day === today, onclick: () => go(1) }, '›')),
    totalCard(total, goals),
    MEALS.map((name, m) => {
      const list = entries.filter((e) => e.m === m).sort((a, b) => a.u - b.u);
      return h('div', { class: 'card' },
        h('div', { class: 'row between' }, h('b', {}, name), list.length > 0 && h('span', { class: 'muted' }, kcalText(nutriTotal(list).k))),
        list.map((e) => h('button', { class: 'food-row', onclick: () => openPortion(e, { id: e.id, day, meal: m }) },
          h('span', { class: 'grow' }, e.n, h('span', { class: 'muted small' }, fmtNum(e.q) + ' g · ' + macroText(e.v, e.q))),
          h('span', { class: 'food-k' }, kcalText(e.v[0] * e.q / 100)))),
        h('button', { class: 'btn sm food-add', 'aria-label': 'Ajouter un aliment : ' + name, onclick: () => openFoodSearch(day, m) }, '+ Ajouter'));
    }),
    sync.on && sync.cfg.lastError && h('p', { class: 'err small', role: 'status' }, 'Dernière sauvegarde en ligne échouée. ' + sync.cfg.lastError + ' Ton journal reste sur cet appareil.'),
    !sync.on && h('p', { class: 'muted small' }, 'La synchronisation est coupée : ton journal reste seulement sur cet appareil.')));
}

function totalCard(total, goals) {
  const left = goals && Math.round(goals.k - total.k);
  return h('div', { class: 'card' },
    h('div', { class: 'row between' },
      h('div', {}, h('div', { class: 'food-total' }, kcalText(total.k)),
        h('div', { class: 'muted' }, !goals ? 'Aucun objectif fixé' : 'sur ' + kcalText(goals.k) + (left >= 0 ? ' · reste ' + fmtInt(left) : ' · ' + fmtInt(-left) + ' au-dessus'))),
      h('button', { class: 'btn sm', onclick: openGoals }, goals ? 'Objectifs' : 'Fixer')),
    MACROS.map(([key, label, unit]) => {
      const goal = goals && goals[key];
      if (key === 'k' && !goal) return null;
      const text = fmtInt(total[key]) + (goal ? ' / ' + fmtInt(goal) : '') + (key === 'k' ? '' : ' ' + unit);
      return h('div', { class: 'wk macro' }, h('span', { class: 'wk-l' }, label),
        h('div', { class: 'wk-bar', role: 'img', 'aria-label': goal ? Math.round(total[key] / goal * 100) + ' % de l\'objectif' : 'Pas d\'objectif' },
          goal > 0 && h('div', { class: 'wk-fill', style: 'width:' + Math.min(100, total[key] / goal * 100) + '%' })),
        h('b', { class: 'wk-n' }, text));
    }),
    total.miss && h('p', { class: 'muted small' }, 'Une valeur manque pour au moins un aliment (« ? ») : le total réel est un peu plus haut.'));
}

function openFoodSearch(day, meal) {
  const ov = overlay();
  const list = h('div'), info = h('p', { class: 'muted' }, 'Chargement…');
  const q = h('input', { type: 'search', placeholder: 'Riz blanc cuit, poulet, banane…', 'aria-label': 'Chercher un aliment', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, oninput: render });
  function render() {
    if (!foods) return;
    const res = searchFoods(foods, q.value);
    info.textContent = !q.value.trim() ? 'Valeurs pour 100 g. Choisis « cru » ou « cuit » selon le moment où tu pèses.'
      : !res.length ? 'Aucun aliment trouvé. Essaie un mot plus simple.' : (res.partial ? 'Rien avec tous ces mots. Proches : ' : '') + res.length + ' résultat' + (res.length > 1 ? 's' : '') + (res.length > 60 ? ', les 60 premiers sont affichés' : '');
    setChildren(list, res.length > 0 && h('div', { class: 'card' }, res.slice(0, 60).map((f) => h('button', { class: 'food-row', onclick: () => openPortion({ n: f.n, v: f.v, q: 100 }, { day, meal, onSaved: () => { q.value = ''; render(); ov.el.scrollTop = 0; } }) },
      h('span', { class: 'grow' }, f.n, h('span', { class: 'muted small' }, macroText(f.v))),
      h('span', { class: 'food-k' }, kcalText(f.v[0]))))));
  }
  ov.el.append(
    h('div', { class: 'libhead' },
      h('div', { class: 'row between' }, h('b', { class: 'grow' }, 'Ajouter · ' + MEALS[meal]), h('button', { class: 'btn', onclick: () => ov.close() }, 'Terminé')),
      q, info),
    h('div', { class: 'pad' }, list, h('p', { class: 'muted small' }, 'Source : table Ciqual 2025, Anses.')));
  loadFoods().then(render, () => { info.textContent = 'La liste d\'aliments n\'a pas pu être chargée. Vérifie ta connexion, puis rouvre cette page.'; });
}

// quantité et repas d'un aliment ; ctx.id : entrée déjà au journal (modifier ou supprimer)
function openPortion(food, ctx) {
  const ov = overlay();
  let meal = ctx.meal;
  const grams = h('input', { type: 'text', inputMode: 'decimal', value: fmtNum(food.q), autocomplete: 'off', oninput: preview, onfocus: (e) => e.target.select() });
  const out = h('div', { 'aria-live': 'polite' }), seg = h('div', { class: 'seg' });
  const quantity = () => fin(parseNum(grams.value), 0.1, 5000);
  function preview() {
    const q = quantity();
    setChildren(out, h('div', { class: 'food-total' }, q ? kcalText(food.v[0] * q / 100) : '—'), h('div', { class: 'muted' }, q ? macroText(food.v, q) : 'Entre une quantité entre 0,1 et 5 000 g'));
  }
  function meals() {
    setChildren(seg, ['Matin', 'Midi', 'Soir', 'Collation'].map((l, i) => h('button', { class: 'seg-b' + (meal === i ? ' on' : ''), 'aria-pressed': String(meal === i), 'aria-label': MEALS[i], onclick: () => { meal = i; meals(); } }, l)));
  }
  const save = () => {
    const q = quantity();
    if (!q) return toast('Quantité invalide');
    nutri.put(ctx.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 7), { d: ctx.day, m: meal, n: food.n, q, v: food.v });
    toast(ctx.id ? 'Modifié' : 'Ajouté');
    ov.close();
    if (ctx.onSaved) ctx.onSaved();
  };
  grams.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  preview(); meals();
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow food-h' }, food.n), h('button', { class: 'btn', onclick: () => ov.close() }, 'Annuler')),
    h('div', { class: 'card' }, h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Quantité (g)'), grams), out),
    seg,
    h('button', { class: 'btn primary wide', onclick: save }, ctx.id ? 'Enregistrer' : 'Ajouter au journal'),
    ctx.id && h('button', { class: 'btn danger wide', onclick: () => { if (confirm('Supprimer cet aliment du journal ?')) { nutri.put(ctx.id, null); ov.close(); } } }, 'Supprimer')));
}

function openGoals() {
  const ov = overlay(), cur = nutri.doc.goals || {};
  const inputs = {}, check = h('p', { class: 'muted', 'aria-live': 'polite' });
  // 4 kcal par g de protéines et de glucides, 9 par g de lipides : signale des objectifs qui ne collent pas entre eux
  const compare = () => {
    const [k, p, g, l] = MACROS.map(([key]) => parseNum(inputs[key].value));
    check.textContent = [p, g, l].includes(null) ? 'Seules les calories sont obligatoires.' : 'Tes macros font ' + kcalText(4 * p + 4 * g + 9 * l) + (k ? ', pour un objectif de ' + kcalText(k) : '') + '.';
  };
  for (const [key] of MACROS) inputs[key] = h('input', { type: 'text', inputMode: 'decimal', value: fmtNum(cur[key]), autocomplete: 'off', oninput: compare });
  const save = () => {
    const goals = { u: Date.now() };
    for (const [key, label] of MACROS) {
      const raw = inputs[key].value.trim(), v = fin(parseNum(raw), key === 'k' ? 1 : 0, key === 'k' ? 20000 : 2000);
      if (v == null && (raw || key === 'k')) return toast(label + ' : valeur invalide');
      goals[key] = v;
    }
    nutri.doc.goals = goals;
    nutri.changed();
    toast('Objectifs enregistrés');
    ov.close();
  };
  compare();
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow' }, 'Objectifs'), h('button', { class: 'btn', onclick: () => ov.close() }, 'Annuler')),
    h('div', { class: 'card goals' }, MACROS.map(([key, label, unit]) => h('label', { class: 'field' }, h('span', { class: 'muted' }, label + ' (' + unit + ' par jour)'), inputs[key])), check),
    h('button', { class: 'btn primary wide', onclick: save }, 'Enregistrer')));
}
