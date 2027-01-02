// Lecture d'un tableau nutritionnel à partir de son texte (« Numériser du texte » de l'iPhone).
// Renvoie 0 à 3 propositions { v: [kcal, protéines, glucides, lipides] pour 100 g, lead }, la plus vraisemblable d'abord ;
// lead : avance de la première sur la deuxième (≥ 0,03 : nette).
// Le texte mélange souvent lignes et colonnes. On s'appuie donc sur l'ordre légal des valeurs (lipides, saturés, glucides,
// sucres, fibres, protéines), et on ne garde que ce qui retombe sur les calories : 9 × lipides + 4 × glucides + 4 × protéines.
// Mesuré le 02/01/2027 sur 34 photos lues par le lecteur d'Apple : 16 justes d'emblée, 1 fausse, 8 justes parmi les choix, 9 sans réponse utile.
// shortcut: réglages trouvés sur ces photos ; les revoir si trop d'étiquettes échouent.
function readLabel(text) {
  const t = String(text).slice(0, 6000).toLowerCase().replace(/(\d)\s*[.,]\s*(\d)/g, '$1.$2').replace(/\bo\.(\d)/g, '0.$1');
  const nums = (re) => [...t.matchAll(re)].map((m) => +m[1]);
  const all = nums(/(\d+(?:\.\d+)?)/g), close = (a, b, tol) => Math.abs(a - b) <= tol;
  let kcals = [...new Set([...nums(/(\d{1,3}(?:\.\d+)?)\s*[/(]?\s*kcal/g), ...all.filter((k) => k >= 10 && k <= 930 && all.some((j) => j > 40 && close(j / 4.184, k, Math.max(1.2, k * 0.015))))])].filter((k) => k <= 930);
  const named = nums(/(\d{1,3}(?:\.\d+)?)\s*[/(]?\s*kcal/g);
  kcals = kcals.filter((k) => named.includes(k) || !all.some((n) => n >= 10 && close(k / 4.184, n, 0.6))); // c'est une valeur en kJ
  // colonne « portion » écartée quand le texte cite sa taille (pot de 140 g : 81 kcal = 57 × 1,4)
  const size = (k, o) => all.some((n) => n !== 100 && close(n, 100 * o / k, Math.max(1.3, 4 * o / k)));
  kcals = kcals.filter((o) => !kcals.some((k) => k !== o && size(k, o) && !size(o, k)));
  const g = [...t.matchAll(/(\d{1,3}(?:\.\d{1,2})?)(?![\d.])\s*(%|kj|kcal|mg|ml|µg|ug|cl)?/g)].filter((m) => !m[2] && !/(pour|par|de|env\w*\.?|portions?|tranches?|biscuit|cookie|per|\()\s*$/.test(t.slice(Math.max(0, m.index - 12), m.index))).map((m) => +m[1]).filter((v) => v < 100).slice(0, 80);
  const fibres = /fibre|fiber|vezel|ballast/.test(t);
  // indice de plus : le nombre écrit juste après le nom de la ligne
  const after = (re) => { const m = t.match(new RegExp('(?:' + re + ')[^\\d]{0,14}?[\\s.:<|]+(\\d{1,3}(?:\\.\\d+)?)(?!\\s*(?:%|kj|kcal))')); return m && !/sel|sucre|satur|fibre|[a-zé]{6}/.test(m[0].replace(new RegExp(re), '')) ? +m[1] : null; };
  const hint = { p: after('prot[ée]ines?|protein'), c: after('glucides?|carbohydrates?'), f: after('grasses?|lipides?|\\bfat\\b') };
  const polyols = /polyol/.test(t), found = [];
  for (const [rank, k] of kcals.entries()) {
    // autre colonne (portion) : mêmes valeurs multipliées par r ; k est « pour 100 g » si la portion citée vaut 100 × r
    const others = kcals.filter((o) => o !== k).map((o) => ({ r: o / k, cited: all.some((n) => n !== 100 && close(n, 100 * o / k, Math.max(1.3, 4 * o / k))) }));
    for (let i = 0; i < g.length; i++) for (const d of [1, 2, 3, 4]) { const f = g[i], s = g[i + d]; if (s > f || s == null) continue;
      for (let j = i + d + 1; j < Math.min(g.length, i + 4 * d + 8); j++) for (const e of [1, 2, 3, 4]) { const c = g[j], su = g[j + e]; if (su == null || su > c || f + c > 101) continue;
        for (let m = j + e + 1; m < Math.min(g.length, j + 4 * e + 8); m++) { const p = g[m]; if (f + c + p > 101) continue;
          const base = 9 * f + 4 * c + 4 * p, fi = fibres ? g[m - e] : 0;
          let gap = Math.min(Math.abs(base - k), fi ? Math.abs(base + 2 * fi - k) : 1e9);
          if (polyols) for (const w of g.slice(j + e + 1, m)) if (w > 1 && w <= c) gap = Math.min(gap, Math.abs(base + 2 * fi - 1.6 * w - k));
          if (gap > Math.max(5, k * 0.05)) continue;
          let proof = 0, cited = false;
          for (const o of others) { const n = [f, s, c, su, p].filter((v) => v > 0 && g.some((w) => w !== v && close(w, v * o.r, Math.max(0.06, v * o.r * 0.04)))).length; if (n > proof) { proof = n; cited = o.cited; } }
          const regular = (j === i + 2 * d) + (e === d) + (m === j + (fibres ? 3 : 2) * e);
          const score = gap / Math.max(60, k) * 2 - proof * 0.05 - regular * 0.04 - (cited && proof > 2 ? 0.1 : 0) + rank * 0.04 - (c >= p ? 0.01 : 0) - ((hint.p === p) + (hint.c === c) + (hint.f === f)) * 0.05;
          found.push({ score, v: [k, p, c, f] });
        } } } }
  // propositions distinctes, de la plus à la moins vraisemblable
  const uniq = [];
  for (const x of found.sort((a, b) => a.score - b.score)) if (!uniq.some((u) => String(u.v) === String(x.v))) uniq.push(x);
  return uniq.slice(0, 3).map((u) => ({ v: u.v, lead: (uniq[1] ? uniq[1].score : 9) - uniq[0].score }));
}
