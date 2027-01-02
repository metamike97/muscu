// Point d'entrée : onglets et affichage.
let currentTab = 'aujourdhui';

function refreshView() {
  const view = document.getElementById('view');
  document.querySelectorAll('#tabs button').forEach((b) => { const on = b.dataset.tab === currentTab; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (currentTab === 'aujourdhui') renderToday(view);
  else if (currentTab === 'muscu') renderMuscu(view);
  else if (currentTab === 'course') renderCourse(view);
  else if (currentTab === 'nutrition') renderNutrition(view);
  else if (currentTab === 'progres') renderProgressTab(view);
  else renderSettings(view);
}

function showTab(name) {
  currentTab = name;
  window.scrollTo(0, 0);
  refreshView();
}

document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
// Safari iOS n'applique :active (retour visuel à l'appui) que si la page écoute les touchers
document.addEventListener('touchstart', () => {}, { passive: true });

// Hors ligne : le service worker est actif sur le site publié.
// En local (localhost) il est désactivé pour ne pas servir de vieux fichiers pendant le développement ; ajouter ?sw=1 pour le tester.
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && (!isLocal || location.search.includes('sw=1'))) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// Demande au navigateur de ne pas purger les données (Safari peut l'ignorer)
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

store.load();
lib.ready.then(() => {
  lib.refreshCustoms(); // exercices perso + noms corrigés par l'utilisateur -> recherche
  refreshView();
  // reprise automatique d'une séance en cours (ex. app rouverte après fermeture)
  const a = store.data.activeId && sessionById(store.data.activeId);
  if (a) openSession(a.id);
  syncSoon(500); // synchronisation au démarrage (si activée)
}, () => setChildren(document.getElementById('view'), h('div', { class: 'pad' },
  h('h1', {}, 'Chargement impossible'),
  h('p', { class: 'muted' }, 'La liste d\'exercices n\'a pas pu être lue. Vérifie ta connexion. Tes données ne sont pas touchées.'),
  h('button', { class: 'btn primary wide', onclick: () => location.reload() }, 'Réessayer'))));
