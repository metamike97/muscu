// Scan d'un code-barres et fiche produit Open Food Facts. L'image de la caméra est lue sur l'appareil ;
// seul le numéro du code-barres est envoyé à Open Food Facts.
// Le lecteur (vendor/zxing) est dans le cache hors ligne : un produit déjà gardé se scanne sans réseau.

// numéro valide (clé de contrôle comprise), ou null ; un code américain à 12 chiffres devient un code à 13 chiffres
function cleanCode(s) {
  let c = String(s).replace(/\s/g, '');
  if (c.length === 12) c = '0' + c;
  if (!/^(\d{8}|\d{13})$/.test(c)) return null;
  const total = [...c].reverse().reduce((t, d, i) => t + d * (i % 2 ? 3 : 1), 0);
  return total % 10 === 0 ? c : null;
}
// code propre à un magasin (rayon à la coupe, prix ou poids inclus) : le même numéro désigne un autre produit ailleurs
const isStoreCode = (c) => c.length === 13 && c[0] === '2';

// fiche d'Open Food Facts → { c, n, v, q } ; v[0] null si les calories manquent ; null si le produit est inconnu.
// Fiches remplies par des volontaires : tout est revérifié ici.
function offFood(code, j) {
  const p = j && j.product;
  if (!p || typeof p !== 'object') return null;
  const str = (x) => (typeof x === 'string' ? x.trim() : ''), num = (x) => (x == null || x === '' ? NaN : Number(x));
  const nu = p.nutriments || {}, name = str(p.product_name_fr) || str(p.product_name), brand = str(p.brands).split(',')[0].trim();
  const kcal = fin(num(nu['energy-kcal_100g']), 0, 1000) ?? fin(num(nu['energy_100g']) / 4.184, 0, 1000); // energy : en kJ
  const r = (v) => (v == null ? null : Math.round(v * 100) / 100);
  return {
    c: code,
    n: (name && brand && !norm(name).includes(norm(brand)) ? name + ' · ' + brand : name || brand).slice(0, 200),
    v: [kcal == null ? null : Math.round(kcal), ...['proteins_100g', 'carbohydrates_100g', 'fat_100g'].map((k) => r(fin(num(nu[k]), 0, 100)))],
    q: fin(num(p.serving_quantity), 1, 1000) || 100,
  };
}
// shortcut: v2 est annoncée « dépréciée, encore prise en charge » mais son format est figé ; passer à v3 si elle disparaît
async function fetchProduct(code) {
  const r = await fetch('https://world.openfoodfacts.org/api/v2/product/' + code + '.json?fields=product_name,product_name_fr,brands,serving_quantity,nutriments',
    { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return offFood(code, await r.json());
}

let zxingReady = null;
function loadZxing() {
  return zxingReady = zxingReady || new Promise((resolve, reject) => {
    const s = h('script', { src: 'vendor/zxing/zxing.js' });
    s.onload = s.onerror = () => {
      s.remove();
      if (typeof ZXingWASM === 'undefined') return reject(new Error('zxing')); // fichier absent du cache et réseau coupé
      ZXingWASM.prepareZXingModule({ overrides: { locateFile: (f) => 'vendor/zxing/' + f }, fireImmediately: true }).then(resolve, reject);
    };
    document.head.append(s);
  }).catch((e) => { zxingReady = null; throw e; });
}

const cameraError = (e) => (e && e.name === 'NotAllowedError' ? 'L\'accès à la caméra est refusé. Autorise-le dans les réglages de l\'iPhone (Safari, Appareil photo), ou tape le numéro ci-dessous.'
  : e && (e.message === 'zxing' || e.name === 'RuntimeError' || e.name === 'TypeError') ? 'Le lecteur n\'a pas pu être chargé. Vérifie ta connexion, ou tape le numéro ci-dessous.'
    : 'La caméra n\'est pas disponible. Tape le numéro ci-dessous.');

const SCAN_SIZES = [1, 0.85, 0.75, 0.6]; // parts de la taille de l'image

// ouvre la caméra ; onCode(code) reçoit un numéro valide, l'écran est alors déjà fermé et la caméra éteinte
function openScanner(onCode) {
  const ov = overlay();
  let stream = null, timer = null, open = true, size = 0;
  const seen = {}; // code lu → taille d'image où il l'a été
  const video = h('video', { class: 'scan-video', muted: true, autoplay: true, 'aria-hidden': 'true' });
  video.muted = true; video.playsInline = true; video.setAttribute('playsinline', ''); // sans cela, iOS passe la vidéo en plein écran
  const info = h('p', { class: 'muted', role: 'status' }, 'Ouverture de la caméra…');
  const input = h('input', { type: 'text', inputMode: 'numeric', autocomplete: 'off', placeholder: '3017620422003', onkeydown: (e) => { if (e.key === 'Enter') typed(); } });
  const done = (code) => { if (open) { ov.close(); onCode(code); } };
  const typed = () => { const c = cleanCode(input.value); if (c) done(c); else toast('Numéro invalide : recopie les 8 ou 13 chiffres sous le code-barres'); };
  const hidden = () => { if (document.hidden) ov.close(); }; // iOS coupe la caméra en arrière-plan
  document.addEventListener('visibilitychange', hidden);
  ov.onClose(() => {
    open = false; clearTimeout(timer);
    document.removeEventListener('visibilitychange', hidden);
    if (stream) stream.getTracks().forEach((t) => t.stop());
  });
  ov.el.append(h('div', { class: 'pad' },
    h('div', { class: 'row between' }, h('h1', { class: 'grow' }, 'Scanner'), h('button', { class: 'btn', onclick: () => ov.close() }, 'Annuler')),
    h('div', { class: 'scan-box' }, video), info,
    h('div', { class: 'card' }, h('label', { class: 'field' }, h('span', { class: 'muted' }, 'Ou tape le numéro sous le code-barres'), input),
      h('button', { class: 'btn wide', onclick: typed }, 'Chercher ce numéro'))));

  const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  async function read() {
    if (!open) return;
    try {
      const w = video.videoWidth, hh = video.videoHeight;
      if (w) {
        // quatre tailles d'image à tour de rôle : chacune lit des codes que les autres manquent
        size = (size + 1) % SCAN_SIZES.length;
        canvas.width = Math.round(w * SCAN_SIZES[size]); canvas.height = Math.round(hh * canvas.width / w);
        g.drawImage(video, 0, 0, canvas.width, canvas.height);
        const res = await ZXingWASM.readBarcodes(g.getImageData(0, 0, canvas.width, canvas.height), { formats: ['EAN13', 'EAN8', 'UPCA'], maxNumberOfSymbols: 1, tryHarder: true });
        const code = res[0] && cleanCode(res[0].text);
        // une lecture fausse se répète à la même taille : il faut l'accord de deux tailles différentes
        if (code && code in seen && seen[code] !== size) return done(code);
        if (code) seen[code] = size;
      }
    } catch (e) { info.textContent = cameraError(e); return; }
    timer = setTimeout(read, 50);
  }
  (async () => {
    try {
      const ready = loadZxing();
      ready.catch(() => {}); // l'erreur est traitée plus bas, même si la caméra échoue avant
      if (!navigator.mediaDevices) throw new Error('camera');
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (!open) return s.getTracks().forEach((t) => t.stop()); // fermé pendant la demande d'autorisation
      stream = s; video.srcObject = s;
      await video.play();
      await ready;
      info.textContent = 'Place le code-barres dans l\'image, puis recule jusqu\'à ce que les barres soient nettes.';
      read();
    } catch (e) { if (open) info.textContent = cameraError(e); }
  })();
}

// scan complet : produit déjà connu de l'app, sinon Open Food Facts, sinon saisie à la main
function scanFood(ctx) {
  openScanner(async (code) => {
    const known = nutri.food(code);
    if (known) return openPortion(known, ctx);
    if (isStoreCode(code)) { toast('Code propre au magasin : entre les valeurs de l\'étiquette'); return openFoodForm({}, (f) => openPortion(f, ctx)); }
    const wait = overlay();
    let cancelled = false;
    wait.onClose(() => { cancelled = true; });
    wait.el.append(h('div', { class: 'pad' }, h('div', { class: 'row between' }, h('h1', { class: 'grow' }, 'Recherche…'), h('button', { class: 'btn', onclick: () => wait.close() }, 'Annuler')), h('p', { class: 'muted', role: 'status' }, 'Code ' + code)));
    let food = null, msg = 'Produit inconnu : entre les valeurs de l\'étiquette';
    try { food = await fetchProduct(code); } catch (e) { msg = 'Open Food Facts ne répond pas : entre les valeurs de l\'étiquette, ou réessaie plus tard'; }
    if (cancelled) return;
    wait.close();
    if (food && food.n && food.v[0] != null) return openPortion({ ...food, off: true }, ctx);
    toast(food ? 'Fiche incomplète : complète avec l\'étiquette' : msg);
    openFoodForm(food || { c: code }, (f) => openPortion(f, ctx));
  });
}
