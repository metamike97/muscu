// Recettes, repas enregistrés, favoris, récents et bilan 7 jours de l'onglet Nutrition (données : nutrition.js).
// Une recette est un « plat » avec des parts (s) ; un repas enregistré est un plat sans parts.
// Les parts mangées ne sont pas comptées à part : ce sont les entrées du journal qui citent la recette (r) et la part (i).
// Supprimer l'entrée rend donc la part, sans compteur à corriger.

// ---------- calculs (fonctions pures) ----------
const round2 = (v) => Math.round(v * 100) / 100;
const evenShares = (s) => s.every((x) => x === s[0]);
// une part, sous la forme d'un aliment du journal : q = poids cru correspondant, v = valeurs pour 100 g crus ; w : une valeur manque, c'est un minimum
function shareFood(r, i) {
  const t = nutriTotal(r.items), weight = sum(r.items.map((e) => e.q));
  return { n: r.n, q: round2(weight * r.s[i] / sum(r.s)), v: MACROS.map(([key]) => round2(t[key] / weight * 100)), ...(t.miss && { w: 1 }) };
}
// numéros des parts encore disponibles ; o : parts retirées sans passer par le journal
function sharesLeft(r, log) {
  const used = [...(r.o || []), ...Object.values(log).filter((e) => e.r === r.id).map((e) => e.i)];
  const free = r.s.map((_, i) => i).filter((i) => !used.includes(i));
  return evenShares(r.s) ? free.slice(0, Math.max(0, r.s.length - used.length)) : free; // parts égales : seul le nombre compte
}
const foodKey = (f) => f.c || f.n;
// derniers aliments notés, sans doublon, avec leur dernière quantité ; skip : clés à ne pas proposer
function recentFoods(log, skip, max = 12) {
  const seen = new Set(skip), out = [];
  for (const e of Object.values(log).filter((x) => !x.x && !x.r).sort((a, b) => b.u - a.u)) {
    if (seen.has(foodKey(e))) continue;
    seen.add(foodKey(e));
    out.push({ n: e.n, q: e.q, v: e.v, ...(e.c && { c: e.c }) });
    if (out.length === max) break;
  }
  return out;
}

// ---------- accès aux données ----------
const plats = {
  // les valeurs d'un produit corrigé depuis remplacent celles copiées dans le plat
  get(id) {
    const p = nutri.doc.plats[id];
    return p && !p.x ? { id, ...p, items: p.items.map((e) => ({ ...e, v: ((e.c && nutri.food(e.c)) || e).v })) } : null;
  },
  list: () => Object.keys(nutri.doc.plats).map(plats.get).filter(Boolean).sort((a, b) => b.u - a.u),
  left: (p) => sharesLeft(p, nutri.doc.log),
  // null : supprime ; les entrées du journal gardent leurs valeurs
  put(id, p) { nutri.doc.plats[id] = p ? { n: p.n, items: p.items, ...(p.s && { s: p.s }), ...(p.o && p.o.length && { o: p.o }), u: Date.now() } : { x: 1, u: Date.now() }; return nutri.changed(); },
  // ce qu'on peut ajouter à un repas : repas enregistrés, et recettes qui ont encore une part
  usable: () => plats.list().filter((p) => !p.s || plats.left(p).length),
};
const favs = {
  has: (f) => { const e = nutri.doc.favs[foodKey(f)]; return !!e && !e.x; },
  list: () => Object.values(nutri.doc.favs).filter((e) => !e.x).map((e) => (e.c && nutri.food(e.c)) || e).sort((a, b) => a.n.localeCompare(b.n, 'fr')),
  toggle(f) { nutri.doc.favs[foodKey(f)] = favs.has(f) ? { x: 1, u: Date.now() } : { n: f.n, q: f.q || 100, v: f.v, ...(f.c && { c: f.c }), u: Date.now() }; nutri.changed(); },
};

// récents à proposer : un produit supprimé disparaît, un produit corrigé prend ses nouvelles valeurs
const recentList = () => recentFoods(nutri.doc.log, favs.list().map(foodKey), 40).filter((f) => !f.c || nutri.food(f.c)).slice(0, 12).map((f) => (f.c ? { ...f, ...nutri.food(f.c), q: f.q } : f));

// ---------- listes ----------
const count = (n, word) => n + ' ' + word + (n > 1 ? 's' : '');
const platSub = (p) => (p.s ? (plats.left(p).length ? 'Reste ' + plats.left(p).length + ' sur ' + count(p.s.length, 'part') : 'Terminée · ' + count(p.s.length, 'part')) : count(p.items.length, 'aliment'));
const platRow = (p, ctx) => h('button', { class: 'food-row', onclick: () => openPlat(p.id, ctx) },
  h('span', { class: 'grow' }, p.n, h('span', { class: 'muted small' }, platSub(p))),
  h('span', { class: 'food-k' }, p.s && !evenShares(p.s) ? 'Au choix' : kcalText(nutriTotal(p.items).k / (p.s ? p.s.length : 1))));
const foodRow = (f, ctx) => h('button', { class: 'food-row', onclick: () => openPortion({ n: f.n, v: f.v, q: f.q || 100, c: f.c }, ctx) },
  h('span', { class: 'grow' }, f.n, h('span', { class: 'muted small' }, fmtNum(f.q) + ' g · ' + macroText(f.v, f.q))),
  h('span', { class: 'food-k' }, kcalText(f.v[0] * f.q / 100)));
const listCard = (title, rows) => rows.length > 0 && h('div', { class: 'card' }, h('b', {}, title), rows);

// proposé avant toute recherche ; ctx.pick : on choisit un ingrédient, donc pas de plat
function quickLists(ctx) {
  const usable = ctx.pick ? [] : plats.usable(), fav = favs.list();
  return [
    listCard('Recettes en cours', usable.filter((p) => p.s).map((p) => platRow(p, ctx))),
    listCard('Favoris', fav.map((f) => foodRow(f, ctx))),
    listCard('Repas enregistrés', usable.filter((p) => !p.s).map((p) => platRow(p, ctx))),
    listCard('Récents', recentList().map((f) => foodRow(f, ctx)))];
}
function findPlats(query) {
  const tokens = foodWords(query);
  return tokens.length ? plats.usable().filter((p) => { const w = foodWords(p.n); return tokens.every((t) => w.some((x) => x.startsWith(stem(t)))); }) : [];
}

// toutes les recettes et tous les repas enregistrés ; les recettes terminées seulement depuis l'onglet, pas en ajoutant à un repas (ctx.onSaved)
function openPlats(ctx) {
  const ov = overlay(), body = h('div');
  const sub = { ...ctx, onSaved: () => { draw(); if (ctx.onSaved) ctx.onSaved(); } };
  function draw() {
    const all = plats.list(), recipes = all.filter((p) => p.s), rows = (l) => l.map((p) => platRow(p, sub));
    setChildren(body,
      listCard('En cours', rows(recipes.filter((p) => plats.left(p).length))),
      listCard('Repas enregistrés', rows(all.filter((p) => !p.s))),
      !ctx.onSaved && listCard('Terminées', rows(recipes.filter((p) => !plats.left(p).length))),
      !recipes.length && h('p', { class: 'muted' }, 'Une recette additionne ses ingrédients, puis partage le total entre les parts. Elle reste proposée tant qu\'il reste une part.'),
      all.length === recipes.length && h('p', { class: 'muted' }, 'Pour enregistrer un repas, note ses aliments dans le journal, puis touche « Enregistrer ce repas ».'));
  }
  draw();
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow' }, 'Recettes et repas'), h('button', { class: 'btn', onclick: () => ov.close() }, 'Fermer')),
    h('button', { class: 'btn primary wide', onclick: () => openPlatForm({ n: '', items: [], s: [1, 1, 1, 1] }, (id) => { sub.onSaved(); openPlat(id, sub); }) }, 'Nouvelle recette'),
    body));
}

// ---------- ajouter un plat au journal ----------
function openPlat(id, ctx) {
  const ov = overlay(), body = h('div', { class: 'pad' }), meal = mealPicker(ctx.meal);
  let part = null;
  const saved = () => { if (ctx.onSaved) ctx.onSaved(); };
  const log = (entries) => {
    for (const e of entries) nutri.doc.log[newId()] = { d: ctx.day, m: meal.value(), ...e, u: Date.now() };
    if (nutri.changed()) toast(entries.length > 1 ? entries.length + ' aliments ajoutés' : 'Ajouté');
    ov.close(); saved();
  };
  const edit = (p) => openPlatForm(p, () => { draw(); saved(); }, id);
  const remove = (p) => { if (confirm('Supprimer « ' + p.n + ' » ? Ton journal ne change pas.')) { plats.put(id, null); ov.close(); saved(); } };
  const redo = (p) => openPlatForm({ n: p.n, items: p.items, s: p.s }, (next) => { plats.put(id, null); ov.close(); saved(); openPlat(next, ctx); });
  const setGone = (p, o) => { plats.put(id, { ...p, o }); draw(); saved(); };

  function draw() {
    const p = plats.get(id);
    const left = p.s ? plats.left(p) : [];
    if (!left.includes(part)) part = left.length ? left[0] : null;
    const shown = p.s ? (part == null ? null : [shareFood(p, part)]) : p.items, t = shown && nutriTotal(shown), gone = p.o || [];
    setChildren(body,
      h('div', { class: 'row between' }, h('h1', { class: 'grow food-h' }, p.n), h('button', { class: 'btn', onclick: () => ov.close() }, 'Annuler')),
      h('div', { class: 'card' },
        p.s && h('p', { class: 'muted', role: 'status' }, left.length ? platSub(p) : 'Toutes les parts sont consommées : la recette n\'est plus proposée dans les repas.'),
        p.s && !evenShares(p.s) && h('div', { class: 'chips' }, left.map((i) => h('button', { class: 'chip' + (i === part ? ' on' : ''), 'aria-pressed': String(i === part), onclick: () => { part = i; draw(); } }, 'Part ' + (i + 1) + ' · ' + kcalText(nutriTotal([shareFood(p, i)]).k)))),
        t && h('div', { class: 'food-total' }, kcalText(t.k)),
        t && h('div', { class: 'muted' }, (p.s ? '1 part · ' : '') + macroText([0, t.p, t.g, t.l])),
        t && t.miss && h('p', { class: 'muted small' }, 'Une valeur manque pour au moins un aliment : le total réel est un peu plus haut.')),
      shown && meal.el,
      shown && h('button', { class: 'btn primary wide', onclick: () => log(p.s ? [{ ...shown[0], r: id, i: part }] : p.items) }, p.s ? 'Ajouter cette part au journal' : 'Ajouter au journal'),
      p.s && !left.length && h('button', { class: 'btn primary wide', onclick: () => redo(p) }, 'Refaire cette recette'),
      h('div', { class: 'card' }, h('b', {}, p.s ? 'Ingrédients' : 'Aliments'),
        p.items.map((e) => h('div', { class: 'food-row' }, h('span', { class: 'grow' }, e.n), h('span', { class: 'muted' }, fmtNum(e.q) + ' g')))),
      part != null && h('button', { class: 'btn wide', onclick: () => setGone(p, [...gone, part]) }, 'Part mangée par un autre ou jetée'),
      gone.length > 0 && h('button', { class: 'btn wide', onclick: () => setGone(p, gone.slice(0, -1)) }, 'Remettre une part retirée (' + gone.length + ')'),
      h('button', { class: 'btn wide', onclick: () => edit(p) }, 'Modifier'),
      h('button', { class: 'btn danger wide', onclick: () => remove(p) }, 'Supprimer'));
  }
  draw();
  ov.el.append(body);
}

// ---------- créer ou modifier un plat ----------
// done(id) après l'enregistrement ; sans id, un nouveau plat est créé
function openPlatForm(plat, done, id = newId()) {
  const ov = overlay(), items = plat.items.map((e) => ({ ...e })), recipe = !!plat.s, before = JSON.stringify(plat.items);
  let even = !recipe || evenShares(plat.s), touched = false;
  const touch = () => { touched = true; preview(); };
  const name = h('input', { type: 'text', value: plat.n, maxLength: 200, placeholder: recipe ? 'Chili, lasagnes, pancakes…' : '', autocomplete: 'off', oninput: () => { touched = true; } });
  const list = h('div'), total = h('div', { 'aria-live': 'polite' }), seg = h('div', { class: 'seg' }), sizes = h('div'), each = h('div', { class: 'muted', 'aria-live': 'polite' });
  const number = h('input', { type: 'text', inputMode: 'numeric', value: recipe ? String(plat.s.length) : '', autocomplete: 'off', oninput: () => { resize(); touch(); }, onfocus: (e) => e.target.select() });
  let weights = []; // [{ input, out }] des parts personnalisées
  const addWeight = (v) => {
    const out = h('span', { class: 'muted small' });
    weights.push({ out, input: h('input', { type: 'text', inputMode: 'decimal', value: fmtNum(v), autocomplete: 'off', oninput: touch }) });
  };
  if (recipe) for (const v of plat.s) addWeight(even ? null : v);
  const parts = () => { const n = parseNum(number.value); return Number.isInteger(n) ? fin(n, 1, 50) : null; };
  // parts prêtes à enregistrer, ou null si une valeur manque
  const shares = () => {
    const n = parts();
    if (!n) return null;
    if (even) return Array(n).fill(1);
    const s = weights.slice(0, n).map((w) => fin(parseNum(w.input.value), 0.1, 20000));
    return s.includes(null) ? null : s;
  };
  function resize() {
    const n = parts();
    if (!n) return;
    while (weights.length < n) addWeight(null);
    setChildren(sizes, !even && weights.slice(0, n).map((w, i) => h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Part ' + (i + 1) + ' (g) ', w.out), w.input)));
  }
  function preview() {
    const t = nutriTotal(items), s = recipe && shares();
    setChildren(total, h('div', { class: 'food-total' }, kcalText(t.k)), h('div', { class: 'muted' }, macroText([0, t.p, t.g, t.l]) + (recipe ? ' pour tout le plat' : '')),
      t.miss && h('p', { class: 'muted small' }, 'Une valeur manque pour au moins un aliment : le total réel est un peu plus haut.'));
    if (!recipe) return;
    const r = s && items.length && { n: '', items, s }, text = (i) => { const x = nutriTotal([shareFood(r, i)]); return kcalText(x.k) + ' · ' + macroText([0, x.p, x.g, x.l]); };
    weights.forEach((w, i) => { w.out.textContent = r && !even && i < s.length ? '· ' + text(i) : ''; });
    each.textContent = !parts() ? 'Entre un nombre de parts entre 1 et 50.' : even ? (r ? 'Chaque part : ' + text(0) : '') : 'Pèse chaque part une fois le plat prêt. Ensemble, elles doivent faire tout le plat.';
  }
  function drawItems() {
    setChildren(list, items.map((e, i) => h('button', { class: 'food-row', onclick: () => openPortion(e, {
      edit: true, pick: (f) => { items[i] = f; touched = true; drawItems(); }, remove: () => { items.splice(i, 1); touched = true; drawItems(); } }) },
    h('span', { class: 'grow' }, e.n, h('span', { class: 'muted small' }, fmtNum(e.q) + ' g · ' + macroText(e.v, e.q))),
    h('span', { class: 'food-k' }, kcalText(e.v[0] * e.q / 100)))));
    preview();
  }
  function drawSeg() {
    setChildren(seg, [['Parts égales', true], ['Personnalisées', false]].map(([label, v]) => h('button', { class: 'seg-b' + (even === v ? ' on' : ''), 'aria-pressed': String(even === v), onclick: () => { even = v; drawSeg(); resize(); touch(); } }, label)));
  }
  const save = () => {
    if (!name.value.trim()) return toast('Donne un nom ' + (recipe ? 'à la recette' : 'au repas'));
    if (!items.length) return toast('Ajoute au moins un aliment');
    const s = recipe ? shares() : null;
    if (recipe && !s) return toast(parts() ? 'Entre le poids de chaque part' : 'Nombre de parts invalide');
    const p = { n: name.value.trim(), items, ...(s && { s, o: plat.o }) };
    if (s && s.some((_, i) => !fin(shareFood(p, i).q, 0.1, 5000))) return toast('Une part doit peser entre 0,1 g et 5 kg : vérifie les quantités');
    if (plats.put(id, p)) toast('Enregistré');
    ov.close();
    done(id);
  };
  const cancel = () => { if ((!touched && JSON.stringify(items) === before) || confirm('Abandonner tes modifications ?')) ov.close(); };
  drawSeg(); resize(); drawItems();
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow' }, recipe ? 'Recette' : 'Repas'), h('button', { class: 'btn', onclick: cancel }, 'Annuler')),
    h('div', { class: 'card goals' }, h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Nom'), name)),
    h('div', { class: 'card' }, h('b', {}, recipe ? 'Ingrédients' : 'Aliments'), list,
      h('button', { class: 'btn sm food-add', onclick: () => openFoodSearch({ pick: (f) => { if (items.length >= 100) return toast('100 aliments au plus'); items.push(f); touched = true; drawItems(); } }) }, '+ Ajouter'), total),
    recipe && h('div', { class: 'card goals' }, h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Nombre de parts'), number), seg, sizes, each),
    h('button', { class: 'btn primary wide', onclick: save }, 'Enregistrer')));
}

// enregistre les aliments d'un repas du journal ; une part de recette n'en fait pas partie, elle ne se mange qu'une fois
function saveMeal(entries, meal) {
  const items = entries.filter((e) => !e.r).map((e) => ({ n: e.n, q: e.q, v: e.v, ...(e.c && { c: e.c }) }));
  const name = (prompt('Nom du repas :' + (items.length < entries.length ? ' (sans les parts de recette)' : ''), MEALS[meal]) || '').trim().slice(0, 200);
  if (!name) return;
  if (plats.put(newId(), { n: name, items })) toast('Repas enregistré');
}

// ---------- 7 derniers jours ----------
let weekMacro = 0;
// une barre par jour jusqu'au jour affiché ; un jour sans rien de noté n'est pas un zéro
function weekCard(day, today, go) {
  const [key, label, unit] = MACROS[weekMacro], goal = nutri.doc.goals && nutri.doc.goals[key];
  const days = Array.from({ length: 7 }, (_, i) => dayKeyOf(dayNoon(day) - (6 - i) * 864e5)).map((d) => { const e = nutri.day(d); return { d, v: e.length ? nutriTotal(e)[key] : null, miss: weekMacro > 0 && e.some((x) => x.w || x.v[weekMacro] == null) }; });
  const known = days.filter((x) => x.v != null), full = known.filter((x) => x.d !== today);
  if (!known.length) return null;
  const top = Math.max(goal || 0, ...known.map((x) => x.v), 1), text = (v) => fmtInt(v) + ' ' + unit;
  return h('div', { class: 'card' }, h('b', {}, '7 jours'),
    h('div', { class: 'seg' }, MACROS.map(([, l], i) => h('button', { class: 'seg-b' + (i === weekMacro ? ' on' : ''), 'aria-pressed': String(i === weekMacro), onclick: () => { weekMacro = i; go(day); } }, l))),
    days.map(({ d, v }) => { const name = new Date(dayNoon(d)).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }); return h('button', { class: 'wk macro week-row', 'aria-label': name + ' : ' + (v == null ? 'rien de noté' : text(v)) + '. Ouvrir ce jour', onclick: () => go(d, true) },
      h('span', { class: 'wk-l' }, name),
      h('span', { class: 'wk-bar' }, v != null && h('span', { class: 'wk-fill', style: 'width:' + v / top * 100 + '%' }), goal > 0 && h('span', { class: 'wk-goal', style: 'left:' + goal / top * 100 + '%' })),
      h('span', { class: v == null ? 'wk-n muted' : 'wk-n' }, v == null ? '—' : text(v))); }),
    h('p', { class: 'muted small' }, (full.length ? 'Moyenne : ' + text(sum(full.map((x) => x.v)) / full.length) + ' sur ' + count(full.length, 'jour') + ' noté' + (full.length > 1 ? 's' : '') + (known.length > full.length ? ', sans aujourd\'hui' : '') + '.' : '') + (goal > 0 ? ' Trait : objectif actuel de ' + text(goal) + '.' : ''),
      known.some((x) => x.miss) && ' Des valeurs manquent : certains totaux sont des minimums.'));
}
