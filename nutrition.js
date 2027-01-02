// Onglet Nutrition : journal du jour (calories, protéines, glucides, lipides), objectifs, recherche dans la table Ciqual.
// Gardé sous sa propre clé et dans nutrition.json du dépôt de synchro, jamais dans data.json : une ancienne version de l'app
// réécrit data.json avec les seuls champs qu'elle connaît, elle effacerait donc le journal.
//   goals : { k, p, g, l, u } ou null
//   log   : { id: { d: 'AAAA-MM-JJ', m: repas 0-3, n: nom, q: grammes, v: [kcal, p, g, l] pour 100 g, c: produit (facultatif), u } } ; supprimé = { x: 1, u }
//           part de recette : r: recette, i: numéro de la part, w: 1 si une valeur manque
//   foods : { c: { n, v, q: portion proposée, u } } ; mes produits, scannés ou saisis ; c = code-barres ou identifiant court
//   favs  : { produit ou nom : aliment } ; plats : { id: { n, items: [aliments], s: [taille des parts] (recette), o: [parts retirées], u } } (recipes.js)
// Le nom et les valeurs sont copiés dans l'entrée : le passé ne bouge pas si la table d'aliments change.
// shortcut: tout le journal tient dans un fichier et dans le localStorage (≈ 0,6 Mo par an) ; découper par année vers 3 Mo.
const NUTRI_KEY = 'muscu.nutri';
const NUTRI_FILE = 'nutrition.json';
const MEALS = ['Petit-déjeuner', 'Déjeuner', 'Dîner', 'Collation'];
const MACROS = [['k', 'Calories', 'kcal'], ['p', 'Protéines', 'g'], ['g', 'Glucides', 'g'], ['l', 'Lipides', 'g']];

// ---------- données (fonctions pures ; cleanNutri filtre ce qui vient du dépôt ou d'un fichier) ----------
function cleanNutri(x) {
  const out = { goals: null, log: {}, foods: {}, favs: {}, plats: {} };
  if (!x || typeof x !== 'object') return out;
  const o = x.goals;
  if (o && Number.isFinite(o.u) && fin(o.k, 1, 20000)) out.goals = { k: o.k, p: fin(o.p, 0, 2000), g: fin(o.g, 0, 2000), l: fin(o.l, 0, 2000), u: o.u };
  const isId = (id) => typeof id === 'string' && /^[\w-]{1,40}$/.test(id) && id !== '__proto__';
  const isPart = (i) => Number.isInteger(i) && i >= 0 && i < 50;
  const cleanFood = (e) => (!e || typeof e.n !== 'string' || !fin(e.q, 0.1, 5000) || !Array.isArray(e.v) || fin(e.v[0], 0, 1000) == null ? null
    : { n: e.n.slice(0, 200), q: e.q, v: [e.v[0], ...[1, 2, 3].map((i) => fin(e.v[i], 0, 100))] });
  const code = (e) => isId(e.c) && { c: e.c };
  for (const part of ['log', 'foods', 'favs', 'plats']) {
    for (const [id, e] of Object.entries(x[part] && typeof x[part] === 'object' ? x[part] : {})) {
      if (!(part === 'favs' ? id.length <= 200 && id !== '__proto__' : isId(id)) || !e || !Number.isFinite(e.u)) continue;
      if (e.x) { out[part][id] = { x: 1, u: e.u }; continue; }
      if (part === 'plats') {
        const items = (Array.isArray(e.items) ? e.items : []).slice(0, 100).map((x) => { const f = cleanFood(x); return f && { ...f, ...code(x) }; });
        if (typeof e.n !== 'string' || !items.length || items.includes(null)) continue; // un ingrédient perdu fausserait les parts
        if (e.s !== undefined && (!Array.isArray(e.s) || !e.s.length || e.s.length > 50 || e.s.some((s) => !fin(s, 0.1, 20000)))) continue;
        const o = Array.isArray(e.o) ? e.o.filter(isPart) : [];
        out.plats[id] = { n: e.n.slice(0, 200), items, ...(e.s && { s: e.s }), ...(o.length && { o }), u: e.u };
        continue;
      }
      const base = cleanFood(e), food = base && { ...base, u: e.u };
      if (!food) continue;
      if (part === 'foods') out.foods[id] = food;
      else if (part === 'favs') out.favs[id] = { ...food, ...code(e) };
      else if (cleanDay(e.d) && [0, 1, 2, 3].includes(e.m)) out.log[id] = { d: e.d, m: e.m, ...food, ...code(e), ...(isId(e.r) && isPart(e.i) && { r: e.r, i: e.i }), ...(e.w === 1 && { w: 1 }) };
    }
  }
  return out;
}
// par entrée, le plus récent gagne (une suppression est une entrée comme une autre) ; à égalité, a (local)
function mergeNutri(a, b) {
  const merge = (x, y) => {
    const out = { ...y };
    for (const [id, e] of Object.entries(x)) if (!out[id] || e.u >= out[id].u) out[id] = e;
    return out;
  };
  return { goals: !b.goals || (a.goals && a.goals.u >= b.goals.u) ? a.goals : b.goals, log: merge(a.log, b.log), foods: merge(a.foods, b.foods), favs: merge(a.favs, b.favs), plats: merge(a.plats, b.plats) };
}
// total d'une liste d'entrées ; miss : une macro au moins est inconnue, le total est donc un minimum
function nutriTotal(entries) {
  const t = { k: 0, p: 0, g: 0, l: 0, miss: false };
  for (const e of entries) { if (e.w) t.miss = true; MACROS.forEach(([key], i) => { if (e.v[i] == null) t.miss = true; else t[key] += e.v[i] * e.q / 100; }); }
  return t;
}

// calories annoncées loin de celles des macros (4/4/9), ou plus de 100 g de macros dans 100 g : sans doute une erreur de saisie.
// L'alcool et les fibres créent aussi un écart : c'est un avertissement, pas un refus.
function oddFood([k, p, g, l]) {
  if (k == null || [p, g, l].includes(null)) return false;
  const calc = 4 * p + 4 * g + 9 * l;
  return p + g + l > 105 || Math.abs(calc - k) > Math.max(40, 0.25 * k);
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const nutri = {
  doc: cleanNutri(null),
  load() { this.doc = cleanNutri(loadJson(NUTRI_KEY)); },
  save() {
    try { localStorage.setItem(NUTRI_KEY, JSON.stringify(this.doc)); return true; }
    catch (e) { toast('Stockage plein : ton journal n\'est PAS enregistré sur cet appareil.'); return false; }
  },
  day: (d) => Object.entries(nutri.doc.log).filter(([, e]) => e.d === d).map(([id, e]) => ({ id, ...e })),
  food: (c) => { const f = nutri.doc.foods[c]; return f && !f.x ? { c, n: f.n, v: f.v, q: f.q } : null; },
  foodList: () => Object.keys(nutri.doc.foods).map(nutri.food).filter(Boolean).map((f) => ({ ...f, w: foodWords(f.n) })),
  // enregistre un produit (null : le supprime ; le journal garde ses valeurs)
  putFood(c, f) { this.doc.foods[c] = f ? { n: f.n, v: f.v, q: f.q || 100, u: Date.now() } : { x: 1, u: Date.now() }; if (!f && this.doc.favs[c]) this.doc.favs[c] = { x: 1, u: Date.now() }; this.changed(); },
  // écrit une entrée (null : la supprime), puis synchronise
  put(id, e) { this.doc.log[id] = e ? { ...e, u: Date.now() } : { x: 1, u: Date.now() }; return this.changed(); },
  // -> false si l'appareil n'a pas pu enregistrer : l'alerte est affichée, ne pas la remplacer par un message de réussite
  changed() { const ok = this.save(); syncSoon(4000); refreshView(); return ok; }, // 4 s : plusieurs aliments d'un même repas partent ensemble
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
// Aucun nom n'a tous les mots : ceux qui en ont le plus (.partial), d'abord avec le premier mot tapé. Ordre : mot exact (« lait » avant « laitue »), place dans le nom, valeur moyenne de l'aliment, nom court ; mes produits avant la table.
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
    .sort((a, b) => (a.gaps[0] === 3) - (b.gaps[0] === 3) || !a.f.c - !b.f.c || sum(a.gaps) - sum(b.gaps) || a.at - b.at || a.avg - b.avg || a.f.w.length - b.f.w.length || a.f.n.localeCompare(b.f.n, 'fr'))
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
          h('span', { class: 'grow' }, e.n, h('span', { class: 'muted small' }, (e.r ? '1 part' : fmtNum(e.q) + ' g') + ' · ' + macroText(e.v, e.q))),
          h('span', { class: 'food-k' }, kcalText(e.v[0] * e.q / 100)))),
        h('div', { class: 'row between' },
          h('button', { class: 'btn sm food-add', 'aria-label': 'Ajouter un aliment : ' + name, onclick: () => openFoodSearch({ day, meal: m }) }, '+ Ajouter'),
          list.filter((e) => !e.r).length > 1 && h('button', { class: 'btn sm food-add', onclick: () => saveMeal(list, m) }, 'Enregistrer ce repas')));
    }),
    h('button', { class: 'btn wide', onclick: () => openPlats({ day, meal: mealNow() }) }, 'Recettes et repas enregistrés'),
    weekCard(day, today, (d, jump) => { nutriDay = d >= today ? null : d; renderNutrition(root); if (jump) scrollTo(0, 0); }),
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

const mealNow = (hour = new Date().getHours()) => (hour < 11 ? 0 : hour < 15 ? 1 : hour < 18 ? 3 : 2);
function mealPicker(meal) {
  const el = h('div', { class: 'seg' });
  const draw = () => setChildren(el, ['Matin', 'Midi', 'Soir', 'Collation'].map((l, i) => h('button', { class: 'seg-b' + (meal === i ? ' on' : ''), 'aria-pressed': String(meal === i), 'aria-label': MEALS[i], onclick: () => { meal = i; draw(); } }, l)));
  draw();
  return { el, value: () => meal };
}

// target : { day, meal } pour le journal, ou { pick(aliment) } pour choisir un ingrédient
function openFoodSearch(target) {
  const ov = overlay();
  const list = h('div'), info = h('p', { class: 'muted' }, 'Chargement…');
  const q = h('input', { type: 'search', placeholder: 'Riz blanc cuit, poulet, banane…', 'aria-label': 'Chercher un aliment', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, oninput: render });
  const ctx = { ...target, onSaved: () => { q.value = ''; render(); ov.el.scrollTop = 0; }, onFav: () => render() };
  function render() {
    const found = ctx.pick ? [] : findPlats(q.value);
    if (!q.value.trim()) setChildren(list, quickLists(ctx)); // disponible même si la table n'est pas chargée
    if (!foods) return;
    const res = searchFoods([...nutri.foodList(), ...foods], q.value);
    info.textContent = !q.value.trim() ? 'Valeurs pour 100 g. Choisis « cru » ou « cuit » selon le moment où tu pèses.'
      : !res.length ? (found.length ? '' : 'Aucun aliment trouvé. Essaie un mot plus simple.') : (res.partial ? 'Rien avec tous ces mots. Proches : ' : '') + res.length + ' résultat' + (res.length > 1 ? 's' : '') + (res.length > 60 ? ', les 60 premiers sont affichés' : '');
    if (q.value.trim()) setChildren(list, listCard('Recettes et repas', found.map((p) => platRow(p, ctx))), res.length > 0 && h('div', { class: 'card' }, res.slice(0, 60).map((f) => h('button', { class: 'food-row', onclick: () => openPortion({ n: f.n, v: f.v, q: f.q || 100, c: f.c }, ctx) },
      h('span', { class: 'grow' }, f.n, h('span', { class: 'muted small' }, (f.c ? 'Mon produit · ' : '') + macroText(f.v))),
      h('span', { class: 'food-k' }, kcalText(f.v[0]))))));
  }
  ov.el.append(
    h('div', { class: 'libhead' },
      h('div', { class: 'row between' }, h('b', { class: 'grow' }, ctx.pick ? 'Ajouter un aliment' : 'Ajouter · ' + MEALS[ctx.meal]), h('button', { class: 'btn', onclick: () => ov.close() }, 'Terminé')),
      q,
      h('div', { class: 'row food-tools' },
        h('button', { class: 'btn primary grow', onclick: () => scanFood(ctx) }, 'Scanner'),
        h('button', { class: 'btn grow', onclick: () => openFoodForm({ n: q.value.trim() }, (f) => openPortion(f, ctx)) }, 'Saisir'),
        !ctx.pick && h('button', { class: 'btn grow', onclick: () => openPlats(ctx) }, 'Recettes')),
      info),
    h('div', { class: 'pad' }, list, h('p', { class: 'muted small' }, 'Source : table Ciqual 2025, Anses.')));
  render();
  loadFoods().then(render, () => { info.textContent = 'La liste d\'aliments n\'a pas pu être chargée. Vérifie ta connexion, puis rouvre cette page.'; });
}

// quantité et repas d'un aliment ; ctx.id : entrée déjà au journal (modifier ou supprimer) ; ctx.pick(aliment) : ingrédient d'un plat, ctx.remove : l'enlever ;
// food.r : part de recette, sa quantité ne se change pas ; food.off : fiche venue d'Open Food Facts
function openPortion(food, ctx) {
  const ov = overlay(), meal = mealPicker(ctx.meal);
  const grams = h('input', { type: 'text', inputMode: 'decimal', value: fmtNum(food.q), autocomplete: 'off', oninput: preview, onfocus: (e) => e.target.select() });
  const out = h('div', { 'aria-live': 'polite' });
  const quantity = () => food.r ? food.q : fin(parseNum(grams.value), 0.1, 5000);
  function preview() {
    const q = quantity();
    setChildren(out, h('div', { class: 'food-total' }, q ? kcalText(food.v[0] * q / 100) : '—'), h('div', { class: 'muted' }, q ? macroText(food.v, q) : 'Entre une quantité entre 0,1 et 5 000 g'));
  }
  const star = h('button', { class: 'btn sm', onclick: () => { if (food.off) nutri.putFood(food.c, food); favs.toggle(food); drawStar(); if (ctx.onFav) ctx.onFav(); } });
  function drawStar() { star.textContent = favs.has(food) ? '★ Favori' : '☆ Favori'; star.setAttribute('aria-pressed', String(favs.has(food))); }
  const fix = () => openFoodForm(food, (f) => {
    ov.close();
    if (!f && ctx.onSaved) ctx.onSaved();
    if (f) openPortion({ ...food, ...f, off: false, q: quantity() || food.q }, { ...ctx, meal: meal.value() });
  });
  const save = () => {
    const q = quantity();
    if (!q) return toast('Quantité invalide');
    if (food.off) nutri.putFood(food.c, food); // gardé : le prochain scan marche sans réseau
    const item = { n: food.n, q, v: food.v, ...(food.c && { c: food.c }) };
    let ok = true;
    if (ctx.pick) ctx.pick(item);
    else ok = nutri.put(ctx.id || newId(), { d: ctx.day, m: meal.value(), ...item, ...(food.r && { r: food.r, i: food.i }), ...(food.w && { w: 1 }) });
    if (ok) toast(ctx.id || ctx.edit ? 'Modifié' : 'Ajouté');
    ov.close();
    if (ctx.onSaved) ctx.onSaved();
  };
  grams.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  preview(); drawStar();
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow food-h' }, food.n), h('button', { class: 'btn', onclick: () => ov.close() }, 'Annuler')),
    h('div', { class: 'card' }, food.r ? h('p', { class: 'muted' }, '1 part de recette') : h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Quantité (g, ou ml pour une boisson)'), grams), out, !food.r && h('div', { class: 'food-add' }, star)),
    food.c && h('div', { class: 'card' },
      h('div', {}, 'Pour 100 g : ' + kcalText(food.v[0]), h('div', { class: 'muted small' }, macroText(food.v))),
      oddFood(food.v) && h('p', { class: 'err small' }, 'Ces valeurs semblent incohérentes : compare-les avec l\'étiquette.'),
      food.off && h('p', { class: 'muted small' }, 'Fiche remplie par des volontaires sur ', h('a', { href: 'https://fr.openfoodfacts.org/produit/' + food.c, target: '_blank', rel: 'noopener noreferrer' }, 'Open Food Facts'), ' (licence ODbL). Compare avec l\'étiquette la première fois.'),
      h('button', { class: 'btn sm', onclick: fix }, 'Corriger les valeurs')),
    !ctx.pick && meal.el,
    h('button', { class: 'btn primary wide', onclick: save }, ctx.id || ctx.edit ? 'Enregistrer' : ctx.pick ? 'Ajouter' : 'Ajouter au journal'),
    ctx.remove && h('button', { class: 'btn danger wide', onclick: () => { ctx.remove(); ov.close(); } }, 'Retirer'),
    ctx.id && h('button', { class: 'btn danger wide', onclick: () => { if (confirm(food.r ? 'Supprimer cette part du journal ?' + (plats.get(food.r) ? ' Elle redevient disponible dans la recette.' : '') : 'Supprimer cet aliment du journal ?')) { nutri.put(ctx.id, null); ov.close(); } } }, 'Supprimer')));
}

// saisie ou correction d'un produit, valeurs pour 100 g ; done(produit), ou done(null) s'il a été supprimé
function openFoodForm(food, done) {
  const ov = overlay(), v = food.v || [], stored = food.c && nutri.food(food.c);
  const name = h('input', { type: 'text', value: food.n || '', maxLength: 200, autocomplete: 'off' });
  const check = h('p', { class: 'muted small', 'aria-live': 'polite' });
  const inputs = MACROS.map((_, i) => h('input', { type: 'text', inputMode: 'decimal', value: fmtNum(v[i]), autocomplete: 'off', oninput: compare }));
  const values = () => inputs.map((el) => parseNum(el.value));
  function compare() {
    check.className = oddFood(values()) ? 'err small' : 'muted small';
    check.textContent = oddFood(values()) ? 'Les calories ne correspondent pas aux macros. Vérifie que tu as lu les kcal (pas les kJ) et la colonne « pour 100 g ».' : 'Recopie la colonne « pour 100 g » (ou 100 ml). Laisse vide ce qui n\'est pas indiqué.';
  }
  const save = () => {
    if (!name.value.trim()) return toast('Donne un nom au produit');
    const out = [];
    for (const [i, [, label]] of MACROS.entries()) {
      const raw = inputs[i].value.trim(), n = fin(parseNum(raw), 0, i ? 100 : 1000);
      if (n == null && (raw || !i)) return toast(label + ' : valeur invalide');
      out.push(n);
    }
    const c = food.c || newId(), f = { c, n: name.value.trim(), v: out, q: food.q || 100 };
    nutri.putFood(c, f);
    ov.close();
    done(f);
  };
  compare();
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow' }, stored ? 'Corriger' : 'Nouveau produit'), h('button', { class: 'btn', onclick: () => ov.close() }, 'Annuler')),
    h('div', { class: 'card goals' }, h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Nom'), name),
      MACROS.map(([, label, unit], i) => h('label', { class: 'field' }, h('span', { class: 'muted' }, label + ' (' + unit + ' pour 100 g)'), inputs[i])), check),
    h('button', { class: 'btn primary wide', onclick: save }, 'Enregistrer'),
    stored && h('button', { class: 'btn danger wide', onclick: () => { if (confirm('Supprimer ce produit de ta liste ? Ton journal ne change pas.')) { nutri.putFood(food.c, null); ov.close(); done(null); } } }, 'Supprimer de mes produits')));
}

// calories laissées aux glucides et aux lipides une fois les protéines déduites (4 kcal/g), ou null si l'une des deux manque
const goalRest = (k, p) => (k == null || p == null ? null : k - 4 * p);
// share : % de ce reste donné aux glucides (4 kcal/g), le complément aux lipides (9 kcal/g) → grammes
const goalGrams = (rest, share) => ({ g: Math.round(rest * share / 400), l: Math.round(rest * (100 - share) / 900) });

// Les cases se répondent : calories et protéines fixent le reste ; un % ou un grammage fixe la répartition, et le reste suit.
function openGoals() {
  const ov = overlay(), cur = nutri.doc.goals || {};
  const check = h('p', { class: 'muted', 'aria-live': 'polite' });
  const box = (value, oninput) => h('input', { type: 'text', inputMode: 'decimal', value: fmtNum(value), autocomplete: 'off', oninput, onfocus: (e) => e.target.select() });
  const inputs = { k: box(cur.k, () => link()), p: box(cur.p, () => link()), g: box(cur.g, () => fromGrams('g', 4)), l: box(cur.l, () => fromGrams('l', 9)) };
  const pct = { g: box(null, () => fromPct('g')), l: box(null, () => fromPct('l')) };
  const val = (el) => parseNum(el.value), rest = () => goalRest(val(inputs.k), val(inputs.p));
  let share = cur.g != null && cur.l != null && cur.g + cur.l > 0 ? 400 * cur.g / (4 * cur.g + 9 * cur.l) : null; // % des glucides, null : pas encore choisi
  const set = (el, v, typing) => { if (el !== typing) el.value = fmtNum(v); }; // jamais la case en cours de saisie
  const showPct = (typing) => { const g = share == null ? null : Math.round(share); set(pct.g, g, typing); set(pct.l, g == null ? null : 100 - g, typing); };
  // recalcule tout ce qui découle de la répartition
  function link(typing) {
    const r = rest();
    if (r != null && r >= 0 && share != null) {
      const ok = share >= 0 && share <= 100, x = ok ? goalGrams(r, share) : { g: null, l: null };
      set(inputs.g, x.g, typing); set(inputs.l, x.l, typing);
      if (!ok) for (const el of Object.values(pct)) set(el, null, typing); // une seule case reste remplie : celle à corriger
    }
    explain();
  }
  function fromPct(key) {
    const v = val(pct[key]);
    share = v == null ? null : key === 'g' ? v : 100 - v;
    set(pct[key === 'g' ? 'l' : 'g'], v == null ? null : round1(100 - v), pct[key]);
    if (share == null) { inputs.g.value = inputs.l.value = ''; }
    link(pct[key]);
  }
  function fromGrams(key, kcal) {
    const v = val(inputs[key]), r = rest();
    if (r == null || r <= 0) return explain(); // sans calories ni protéines, les grammes restent libres
    const part = v == null ? null : 100 * v * kcal / r;
    share = part == null ? null : key === 'g' ? part : 100 - part;
    showPct();
    if (share == null) inputs[key === 'g' ? 'l' : 'g'].value = '';
    link(inputs[key]);
  }
  const problem = () => {
    const r = rest();
    if (r != null && r < 0) return 'Les protéines dépassent à elles seules les calories.';
    if (r != null && share != null && (share < 0 || share > 100)) return 'Cette valeur dépasse les ' + kcalText(r) + ' qui restent après les protéines.';
    return null;
  };
  function explain() {
    const r = rest(), bad = problem(), ready = r != null && r >= 0;
    for (const el of Object.values(pct)) el.disabled = !ready;
    const g = val(inputs.g), l = val(inputs.l), gap = ready && g != null && l != null ? Math.round(4 * g + 9 * l - r) : 0; // anciens objectifs, saisis sans ce calcul
    check.className = bad ? 'err' : 'muted';
    check.textContent = bad || (r == null ? 'Entre les calories et les protéines pour répartir le reste. Seules les calories sont obligatoires.'
      : 'Protéines : ' + kcalText(4 * val(inputs.p)) + '. Reste ' + kcalText(r) + ' à répartir entre glucides et lipides.' + (Math.abs(gap) > 20 ? ' Les grammes ci-dessous font ' + kcalText(Math.abs(gap)) + (gap > 0 ? ' de trop' : ' de moins') + ' : touche un pourcentage et ressaisis-le pour les ajuster.' : ''));
  }
  const save = () => {
    if (problem()) return toast(problem());
    const goals = { u: Date.now() };
    for (const [key, label] of MACROS) {
      const raw = inputs[key].value.trim(), v = fin(parseNum(raw), key === 'k' ? 1 : 0, key === 'k' ? 20000 : 2000);
      if (v == null && (raw || key === 'k')) return toast(label + ' : valeur invalide');
      goals[key] = v;
    }
    nutri.doc.goals = goals;
    if (nutri.changed()) toast('Objectifs enregistrés');
    ov.close();
  };
  const field = (label, el) => h('label', { class: 'field' }, h('span', { class: 'muted' }, label), el);
  showPct(); explain(); // les objectifs déjà enregistrés s'affichent tels quels
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow' }, 'Objectifs'), h('button', { class: 'btn', onclick: () => ov.close() }, 'Annuler')),
    h('div', { class: 'card goals' }, field('Calories (kcal par jour)', inputs.k), field('Protéines (g par jour)', inputs.p), check),
    h('div', { class: 'card goals' }, h('b', {}, 'Répartition du reste'),
      h('div', { class: 'split' }, field('Glucides (%)', pct.g), field('Glucides (g)', inputs.g), field('Lipides (%)', pct.l), field('Lipides (g)', inputs.l))),
    h('button', { class: 'btn primary wide', onclick: save }, 'Enregistrer')));
}
