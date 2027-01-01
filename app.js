/* =====================================================================
   Cuisine — Assistant pratique TM6 (manuel) & Ninja Foodi OL750EU
   ===================================================================== */

const STORAGE_KEY = 'cuisine_courses_pwa_v2';
const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const DAYS_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const MAX_PEOPLE = 6;
// Thèmes, dans l'ordre d'affichage. Une recette est rangée sous son premier thème.
const THEMES = ['Quotidien', 'Équilibré', 'Soupes', 'Végétarien', 'Cuisine française', 'Tunisie', 'Thaïlande', 'Corée', 'Cuisines du monde', 'Desserts & goûters'];
const NO_THEME = 'Mes recettes';
const UNITS = ['g', 'kg', 'ml', 'cl', 'L', 'pièce', 'pièces', 'c.à.s', 'c.à.c', 'gousse', 'boîte', 'bouquet', 'tranches', 'feuilles', 'pincée', 'u'];
const REST_ID = '__rest__';

const FALLBACK_RECIPES = [
  {
    id: 'r2',
    image: 'photos/r2.webp',
    title: 'Saumon doré & purée de brocoli coco',
    activeTimeMin: 18,
    totalTimeMin: 25,
    servings: '3 personnes',
    devices: ['TM6', 'OL750EU'],
    source: 'Maison',
    isFavorite: true,
    defrostTip: 'Si le saumon est congelé, passez-le au frigo ce matin.',
    ingredients: [
      { name: 'Brocoli frais', qty: 400, unit: 'g' },
      { name: 'Pavés de saumon', qty: 3, unit: 'pièces' }
    ],
    steps: [
      {
        title: 'Ouvrir en ligne pour charger vos recettes',
        bullets: ['Le fichier recipes.json complet n’est pas accessible depuis un dossier local (file://).']
      }
    ]
  }
];

function getTodayIndex() {
  const d = new Date().getDay(); // 0=Dim .. 6=Sam
  return d === 0 ? 6 : d - 1;
}

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

const defaultState = {
  activeTab: 'tonight',
  selectedDayIndex: getTodayIndex(),
  lastOpenDate: '', // jour de la dernière ouverture, pour revenir sur « aujourd’hui »
  cooking: false, // écran de cuisson ouvert
  cookingId: null, // plat en cuisson, même s’il n’est pas au menu
  currentStep: 0,
  stepFor: null, // plat auquel currentStep se rapporte
  defaultPeople: null, // « toute la semaine pour N » ; null = quantités d’origine
  peopleFor: {}, // nombre de personnes choisi pour un plat, par recette
  fridgeOpen: false,
  weeklyPlan: ['r2', 'r6', 'r12', 'r38', 'r10', REST_ID, REST_ID],
  userRecipes: [],
  recipeOverrides: {}, // edits to base recipes keyed by id
  favoriteOverrides: {},
  fridgeSelected: [], // ce qu’il y a dans le frigo, écrit à la main
  recipeSearch: '',
  recipeFilter: 'all',
  recipeTheme: 'all',
  fridgeUnchecked: {}, // courses décochées à la main alors que le frigo les couvre
  checkedIngredients: {}, // clé -> quantité déjà achetée (true pour les anciennes données)
  checkedTonightIngs: {},
  checkedHardware: {},
  extraCourses: [], // { id, name, qty, unit }
  timers: {}, // persisted Date.now()-based timers
  settings: {
    compactDevices: true, // Mode habitué : checklists repliées
    autoWakeLock: true,
    briefTime: '09:00',
    briefEnabled: true
  }
};

let baseRecipes = [];
let state = loadState();
let timerTickHandle = null;
let wakeLockObj = null;
let wakeLockWanted = false;
let deferredInstallPrompt = null;
let swRegistration = null;
let editorDraft = null;
let editorEditingId = null;

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return deepClone(defaultState);
    const parsed = JSON.parse(raw);
    const merged = {
      ...deepClone(defaultState),
      ...parsed,
      settings: { ...defaultState.settings, ...(parsed.settings || {}) },
      timers: parsed.timers && typeof parsed.timers === 'object' ? parsed.timers : {}
    };
    // Ancienne sélection d'exemple du frigo, jamais choisie par personne
    if (!Array.isArray(merged.fridgeSelected) || merged.fridgeSelected.join() === 'Potimarron,Poulet,Saumon,Brocoli') merged.fridgeSelected = [];
    // Ensure weeklyPlan always has 7 entries
    if (!Array.isArray(merged.weeklyPlan) || merged.weeklyPlan.length < 7) {
      const wp = Array.isArray(merged.weeklyPlan) ? merged.weeklyPlan.slice(0, 7) : [];
      while (wp.length < 7) wp.push(wp.length < 5 ? (defaultState.weeklyPlan[wp.length] || 'r2') : REST_ID);
      merged.weeklyPlan = wp;
    }
    return merged;
  } catch (e) {
    return deepClone(defaultState);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    showToast('Mémoire de l’appareil pleine : modification non gardée');
  }
}

// Un nouveau jour a commencé : « Ce soir » revient sur le plat du jour,
// sauf si un minuteur tourne encore (cuisson en cours passé minuit).
function syncTodaySelection() {
  const today = getTodayKey();
  if (state.lastOpenDate === today) return false;
  if (Object.values(state.timers).some((t) => t.running && getTimerRemaining(t) > 0)) return false;
  state.lastOpenDate = today;
  state.selectedDayIndex = getTodayIndex();
  state.currentStep = 0;
  state.cooking = false;
  saveState();
  return true;
}

/* ================= RECIPES DATA ================= */
function allRecipes() {
  const baseWithOverrides = baseRecipes.map((r) => {
    const ov = state.recipeOverrides[r.id];
    if (!ov) return r;
    // Fiche modifiée avant l'arrivée des photos : garder celle de la recette d'origine
    const image = ov.image && !ov.image.includes('images.unsplash.com') ? ov.image : r.image;
    return { ...r, ...ov, id: r.id, image };
  });
  const merged = [...state.userRecipes, ...baseWithOverrides];
  return merged.map((r) => ({
    ...r,
    image: r.image || '',
    devices: Array.isArray(r.devices) ? r.devices : [],
    themes: Array.isArray(r.themes) ? r.themes.filter((t) => THEMES.includes(t)) : [],
    ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
    steps: Array.isArray(r.steps) ? r.steps : [],
    isFavorite: Object.prototype.hasOwnProperty.call(state.favoriteOverrides, r.id)
      ? !!state.favoriteOverrides[r.id]
      : !!r.isFavorite
  }));
}

function mainTheme(r) {
  return r.themes[0] || NO_THEME;
}

// [{ theme, recipes }] dans l'ordre des thèmes, recettes personnelles d'abord
function groupByTheme(recipes) {
  return [NO_THEME, ...THEMES]
    .map((theme) => ({ theme, recipes: recipes.filter((r) => mainTheme(r) === theme) }))
    .filter((g) => g.recipes.length);
}

function getRecipeById(id) {
  if (!id || id === REST_ID) return null;
  return allRecipes().find((r) => r.id === id) || null;
}

function isUserRecipe(id) {
  return String(id || '').startsWith('u_');
}

/* ================= HELPERS ================= */
// Minuscules, sans accents ni ligatures : « epinards » trouve « Épinards »
function searchText(str) {
  return String(str ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '&quot;')
    .replace(/\n/g, ' ');
}

function formatQty(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '';
  const factor = Math.abs(n) < 10 ? 100 : 10;
  return String(Math.round(n * factor) / factor).replace('.', ',');
}

/* ================= NOMBRE DE PERSONNES ================= */
function clampPeople(n) {
  return Math.min(MAX_PEOPLE, Math.max(1, Math.round(Number(n)) || 1));
}

// Nombre de personnes pour lequel la recette est écrite
function basePeople(r) {
  return Math.max(1, Math.round(Number(r.people || parseInt(r.servings, 10))) || 3);
}

function peopleOf(r) {
  return clampPeople(state.peopleFor[r.id] || state.defaultPeople || basePeople(r));
}

function peopleScale(r) {
  return peopleOf(r) / basePeople(r);
}

function peopleLabel(n) {
  return `${n} personne${n > 1 ? 's' : ''}`;
}

// « 24 pièces », « 4 pains » : ce que donne la recette, si ce n'est pas un nombre de personnes
function yieldLabel(r) {
  const m = String(r.servings || '').match(/^(\d+) (?!personne|portion)(.+)$/);
  if (!m) return '';
  const n = Math.max(1, Math.round(Number(m[1]) * peopleScale(r)));
  return `${n} ${n > 1 ? m[2] : m[2].replace(/s$/, '')}`;
}

function setPeople(id, n) {
  state.peopleFor[id] = clampPeople(n);
  refreshPeople();
}

function setDefaultPeople(value) {
  state.defaultPeople = value ? clampPeople(value) : null;
  state.peopleFor = {};
  refreshPeople();
}

function refreshPeople() {
  const focusId = document.activeElement?.id;
  saveState();
  renderActiveTab();
  updateCoursesBadges();
  const isOpen = (modalId) => !document.getElementById(modalId).classList.contains('hidden');
  if (isOpen('modal-ingredients')) renderIngredientsModalContent();
  if (isOpen('modal-recipe-detail')) renderRecipeDetailBody();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
}

function renderPeopleStepper(r, place) {
  const n = peopleOf(r);
  const id = escapeAttr(r.id);
  const extra = yieldLabel(r);
  return `
    <div class="people" role="group" aria-label="Nombre de personnes">
      <button type="button" id="people-less-${place}" onclick="setPeople('${id}', ${n - 1})" ${n <= 1 ? 'disabled' : ''} aria-label="Une personne de moins">−</button>
      <span class="people-count tabular" aria-live="polite">${peopleLabel(n)}${extra ? `<small>${escapeHtml(extra)}</small>` : ''}</span>
      <button type="button" id="people-more-${place}" onclick="setPeople('${id}', ${n + 1})" ${n >= MAX_PEOPLE ? 'disabled' : ''} aria-label="Une personne de plus">+</button>
    </div>
  `;
}

// Les temps et la contenance des appareils ne suivent pas les quantités
function peopleNote(r) {
  const k = peopleScale(r);
  if (k >= 1.5) return 'Grande quantité : cuisez en plusieurs fois si besoin. Ne dépassez ni le repère 2,2 L du bol TM6, ni le repère MAX de la cuve Ninja. Les temps affichés restent ceux de la recette d’origine : prolongez si nécessaire.';
  if (k <= 0.5) return 'Petite quantité : les temps affichés restent ceux de la recette d’origine. Surveillez, la cuisson peut être plus rapide.';
  return '';
}

function renderPeopleNote(r) {
  const note = peopleNote(r);
  return note ? `<p class="people-note">${note}</p>` : '';
}

const FRACTIONS = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];

function fractionText(n) {
  const whole = Math.floor(n + 0.001);
  const f = FRACTIONS.find(([v]) => Math.abs(n - whole - v) < 0.01);
  return f ? `${whole || ''}${f[1]}` : formatQty(n);
}

function roundToFraction(n) {
  if (n >= 3) return Math.round(n * 2) / 2;
  const whole = Math.floor(n);
  const steps = [...(whole ? [0] : []), ...FRACTIONS.map(([v]) => v), 1];
  return whole + steps.reduce((a, b) => (Math.abs(n - whole - b) < Math.abs(n - whole - a) ? b : a));
}

// Ce qui ne se coupe pas : on arrondit à l'unité
const WHOLE_NAMES = /oeuf|pave|feuille|brick|tortilla|pain|pique|cuisse|merguez|laurier|entier|garni|clou|os a moelle/;

// Quantité adaptée, arrondie à ce qu'on peut vraiment peser ou mesurer
function scaleQty(qty, unit, k, name = '') {
  if (k === 1) return qty;
  const n = qty * k;
  const u = String(unit || '').trim().toLowerCase();
  if (['g', 'ml'].includes(u)) return n >= 50 ? Math.round(n / 5) * 5 : n >= 10 ? Math.round(n) : Math.max(0.5, Math.round(n * 2) / 2);
  if (['kg', 'l'].includes(u)) return Math.round(n * 200) / 200;
  if (u === 'cl') return Math.max(0.5, Math.round(n * 2) / 2);
  if (['feuilles', 'tranches', 'pincée', 'gousse'].includes(u) || WHOLE_NAMES.test(searchText(name))) return Math.max(1, Math.round(n));
  if (u.startsWith('c.')) return roundToFraction(n);
  return n < 1 ? roundToFraction(n) : Math.round(n * 2) / 2;
}

function scaledQtyText(qty, unit, scale = 1, name = '') {
  if (qty === '' || qty === null || qty === undefined) return '';
  const n = Number(qty);
  if (!Number.isFinite(n)) return `${qty} ${unit || ''}`.trim();
  const scaled = scaleQty(n, unit, scale, name);
  const u = (unit || '').trim();
  if (u === 'g' && scaled >= 1000) return `${formatQty(scaled / 1000)} kg`;
  if (u === 'ml' && scaled >= 1000) return `${formatQty(scaled / 1000)} L`;
  if (u === 'kg' && scaled < 1) return `${formatQty(scaled * 1000)} g`;
  if (u === 'L' && scaled < 1) return `${formatQty(scaled * 1000)} ml`;
  if (!u || u === 'u') return formatQty(scaled);
  if (u === 'pièce' || u === 'pièces') return `${fractionText(scaled)} ${scaled >= 2 ? 'pièces' : 'pièce'}`;
  if (['gousse', 'bouquet', 'pincée'].includes(u)) return `${fractionText(scaled)} ${u}${scaled >= 2 ? 's' : ''}`;
  return `${['g', 'kg', 'ml', 'cl', 'L'].includes(u) ? formatQty(scaled) : fractionText(scaled)} ${u}`;
}

// Eau de vapeur, contenance des appareils, cuillère par ravioli : ne dépend pas du nombre de personnes
const FIXED_AFTER = /^ d’eau, poser|^ (?:d’)?eau(?: froide)? (?:\(bol\)|dans le bol|versés au fond|au fond|dans la cuve(?: 7,5 L)?(?:,|$))|^ bombée/;
const FIXED_BEFORE = /(?:cuve|crousti|repère|au moins) $/i;
const TEXT_QTY = /(\d+(?:,\d+)?) (kg|g|ml|cl|L|c\. à s\.|c\. à c\.|c\.à\.s|c\.à\.c)(?![\wÀ-ÿ])/g;
const TEXT_COUNT = /(\d+) (oignon|carotte|poireau|bouquet|œuf)[sx]?(?: (haché|entier)s?)?(?![\wÀ-ÿ])/g;

// Adapte les quantités écrites dans une consigne. `counts` : autres nombres à
// adapter dans cette recette (« 12 boulettes »), écrits tels quels.
function scaleText(text, k, counts = []) {
  let out = String(text ?? '');
  if (k === 1) return out;
  out = out.replace(TEXT_QTY, (all, num, unit, at) => {
    if (FIXED_BEFORE.test(out.slice(0, at)) || FIXED_AFTER.test(out.slice(at + all.length))) return all;
    const n = Number(num.replace(',', '.'));
    if (unit === 'L') return scaledQtyText(n * 1000, 'ml', k);
    if (unit === 'kg') return scaledQtyText(n * 1000, 'g', k);
    return scaledQtyText(n, unit, k);
  });
  out = out.replace(TEXT_COUNT, (all, num, noun, adj) => {
    const n = scaleQty(Number(num), 'pièce', k, noun);
    const end = n >= 2 ? 's' : '';
    return `${fractionText(n)} ${noun}${noun === 'poireau' && end ? 'x' : end}${adj ? ` ${adj}${end}` : ''}`;
  });
  counts.forEach((phrase) => {
    const n = Math.max(1, Math.round(parseInt(phrase.match(/\d+/)[0], 10) * k));
    let next = phrase.replace(/\d+/, n);
    if (n === 1) next = next.replace(/([a-zà-ÿœ]{3,}(?<!puit))s(?![a-zà-ÿ])/g, '$1');
    out = out.replace(phrase, next === 'Diviser en 1' ? 'Garder en une seule boule' : next);
  });
  return out;
}

function liquidMl(text) {
  return [...text.matchAll(/(\d+(?:,\d+)?) (ml|L)(?![\wÀ-ÿ])/g)]
    .reduce((sum, m) => sum + Number(m[1].replace(',', '.')) * (m[2] === 'L' ? 1000 : 1), 0);
}

// Étapes de la recette, prêtes à afficher pour le nombre de personnes choisi
function scaledSteps(r) {
  const k = peopleScale(r);
  if (k === 1) return r.steps;
  const counts = Array.isArray(r.scaleAlso) ? r.scaleAlso : [];
  const fit = (t) => (t ? scaleText(t, k, counts) : t);
  const device = (d) => d && {
    ...d,
    ingredient: fit(d.ingredient),
    liquid: fit(d.liquid),
    accessory: fit(d.accessory),
    checklist: Array.isArray(d.checklist) ? d.checklist.map(fit) : d.checklist
  };
  return r.steps.map((s) => {
    const ninja = device(s.ninja);
    if (ninja && k < 1 && /OBLIGATOIRE/.test(ninja.liquid || '') && liquidMl(ninja.liquid) < 250) {
      ninja.liquid += '. Minimum 250 ml en tout : complétez avec de l’eau si besoin.';
    }
    return { ...s, title: fit(s.title), bullets: (s.bullets || []).map(fit), tm6: device(s.tm6), ninja };
  });
}

// Les plats qui mijotent annoncent aussi leur durée totale
function timeLabel(r) {
  const active = r.activeTimeMin || r.totalTimeMin;
  const total = r.totalTimeMin || active;
  if (total >= 120) return `${active} min actif · ${formatQty(total / 60)} h en tout`;
  return total - active >= 10 ? `${active} min actif · ${total} min en tout` : `${active} min actif`;
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function renderPhoto(recipe, { large = false, eager = false } = {}) {
  if (!recipe || !recipe.image) {
    const initials = (recipe && recipe.title ? recipe.title.split(/\s+/).slice(0, 2).map((w) => w[0]).join('') : '').toUpperCase();
    return `<span class="dish-fallback">${escapeHtml(initials)}</span>`;
  }
  // Les photos de l'appli existent aussi en petit format, pour les vignettes
  const src = large ? recipe.image : recipe.image.replace(/^photos\/(?=r\d)/, 'photos/p/');
  return `<img class="dish-photo" src="${escapeHtml(src)}" alt="" ${eager ? '' : 'loading="lazy"'} decoding="async" draggable="false" onerror="this.outerHTML='<span class=&quot;dish-fallback&quot;></span>'" />`;
}

function showToast(msg, action = null) {
  const el = document.getElementById('toast');
  const txt = document.getElementById('toast-text');
  const btn = document.getElementById('toast-action');
  if (!el || !txt) return;
  txt.textContent = msg;
  document.getElementById('toast-face').innerHTML = mascot(action ? 'wow' : 'happy', 44);
  btn.classList.toggle('hidden', !action);
  btn.textContent = action ? action.label : '';
  btn.onclick = action ? () => { el.classList.remove('show'); action.run(); } : null;
  el.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove('show'), action ? 5000 : 2400);
}

async function shareOrCopy(text, title = 'Cuisine', copyMsg = 'Copié') {
  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(copyMsg);
      return;
    } catch (e) {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast(copyMsg);
  } catch (e) {
    showToast('Copie manuelle nécessaire');
  }
  document.body.removeChild(ta);
}

/* ================= CHIME ================= */
let audioCtx = null;

// Les navigateurs mobiles bloquent le son tant que l'utilisateur n'a pas touché
// la page : on prépare l'audio au premier toucher pour que la fin du minuteur sonne.
function unlockAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
  } catch (e) {}
}
document.addEventListener('click', unlockAudio, true);

function playChime() {
  try {
    if ('vibrate' in navigator) navigator.vibrate([220, 100, 220, 100, 300]);
    unlockAudio();
    const ctx = audioCtx;
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, now + i * 0.13);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.13 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.13 + 0.44);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.13);
      osc.stop(now + i * 0.13 + 0.48);
    });
  } catch (e) {}
}

/* ================= WAKE LOCK ================= */
function updateWakeLockUI() {
  const btn = document.getElementById('wakelock-btn');
  if (!btn) return;
  btn.classList.toggle('active', wakeLockWanted);
  btn.setAttribute('aria-pressed', String(wakeLockWanted));
}

async function acquireWakeLock() {
  if (!('wakeLock' in navigator)) return false;
  try {
    if (wakeLockObj) return true;
    wakeLockObj = await navigator.wakeLock.request('screen');
    wakeLockObj.addEventListener('release', () => {
      wakeLockObj = null;
      if (!wakeLockWanted) updateWakeLockUI();
    });
    return true;
  } catch (e) {
    return false;
  }
}

async function releaseWakeLock() {
  if (wakeLockObj && wakeLockObj.release) {
    try { await wakeLockObj.release(); } catch (e) {}
  }
  wakeLockObj = null;
}

async function autoAcquireWakeLock() {
  // Page encore masquée : la demande sera refaite au retour à l'écran
  wakeLockWanted = (await acquireWakeLock()) || document.hidden;
  updateWakeLockUI();
}

async function setAutoWakeLock(enabled) {
  state.settings.autoWakeLock = enabled;
  saveState();
  if (enabled) {
    if (isCooking()) await autoAcquireWakeLock();
  } else {
    wakeLockWanted = false;
    await releaseWakeLock();
    updateWakeLockUI();
  }
}

async function toggleWakeLock() {
  if (wakeLockWanted) {
    wakeLockWanted = false;
    await releaseWakeLock();
    updateWakeLockUI();
    showToast('Veille autorisée');
  } else {
    wakeLockWanted = await acquireWakeLock();
    updateWakeLockUI();
    showToast(wakeLockWanted ? 'Écran maintenu allumé' : 'Impossible de garder l’écran allumé ici');
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (wakeLockWanted) acquireWakeLock();
    syncRunningTimers();
    if (syncTodaySelection()) renderAll();
  }
});

/* ================= PERSISTENT TIMERS (Date.now()) ================= */
function getTimerRemaining(t) {
  if (!t) return 0;
  if (t.running && t.endAt) {
    return Math.max(0, (t.endAt - Date.now()) / 1000);
  }
  return Math.max(0, Number(t.remainingSec) || 0);
}

function ensureTimer(key, defaultSec, label, accent) {
  const known = state.timers[key];
  // Durée modifiée dans la recette : un minuteur jamais lancé doit la suivre
  const untouched = known && !known.running && !known.done && known.remainingSec === known.totalSec;
  if (!known || (untouched && (known.defaultSec ?? known.totalSec) !== defaultSec)) {
    state.timers[key] = {
      key,
      label: label || 'Minuteur',
      totalSec: defaultSec,
      defaultSec,
      remainingSec: defaultSec,
      endAt: null,
      running: false,
      done: false,
      accent: accent || 'tm6'
    };
  }
  return state.timers[key];
}

function startTimerTicker() {
  const hasRunning = Object.values(state.timers).some((t) => t.running);
  if (hasRunning && !timerTickHandle) {
    timerTickHandle = setInterval(syncRunningTimers, 500);
  } else if (!hasRunning && timerTickHandle) {
    clearInterval(timerTickHandle);
    timerTickHandle = null;
  }
}

function syncRunningTimers() {
  let changed = false;
  Object.values(state.timers).forEach((t) => {
    if (t.running) {
      const rem = getTimerRemaining(t);
      if (rem <= 0) {
        t.running = false;
        t.remainingSec = 0;
        t.endAt = null;
        t.done = true;
        changed = true;
        playChime();
        showToast(`${t.label} terminé`);
      }
      updateTimerDOM(t.key);
    }
  });
  if (changed) {
    saveState();
    startTimerTicker();
  }
  renderFloatingTimers();
}

function toggleTimer(key, defaultSec, label, accent) {
  const t = ensureTimer(key, defaultSec, label, accent);
  if (t.running) {
    t.remainingSec = getTimerRemaining(t);
    t.endAt = null;
    t.running = false;
  } else {
    if (t.done || getTimerRemaining(t) <= 0) {
      t.remainingSec = t.totalSec;
      t.done = false;
    }
    t.endAt = Date.now() + t.remainingSec * 1000;
    t.running = true;
  }
  saveState();
  updateTimerDOM(key);
  renderFloatingTimers();
  startTimerTicker();
}

function resetTimer(key, defaultSec, label, accent) {
  state.timers[key] = {
    key,
    label: label || 'Minuteur',
    totalSec: defaultSec,
    defaultSec,
    remainingSec: defaultSec,
    endAt: null,
    running: false,
    done: false,
    accent: accent || 'tm6'
  };
  saveState();
  updateTimerDOM(key);
  renderFloatingTimers();
  startTimerTicker();
}

function dismissTimer(key) {
  const t = state.timers[key];
  if (t) {
    // Remet aussi à zéro le minuteur affiché dans l'étape
    const initial = t.defaultSec || t.totalSec;
    Object.assign(t, { totalSec: initial, remainingSec: initial, endAt: null, running: false, done: false });
    updateTimerDOM(key);
    delete state.timers[key];
  }
  saveState();
  renderFloatingTimers();
  startTimerTicker();
}

function addTimerMinute(key, deltaSec, defaultSec, label, accent) {
  const t = ensureTimer(key, defaultSec, label, accent);
  const current = getTimerRemaining(t);
  const next = Math.max(0, current + deltaSec);
  t.totalSec = Math.max(t.totalSec, next);
  t.remainingSec = next;
  t.done = false;
  if (t.running) {
    t.endAt = Date.now() + next * 1000;
  }
  saveState();
  updateTimerDOM(key);
  renderFloatingTimers();
}

function updateTimerDOM(key) {
  const t = state.timers[key];
  if (!t) return;
  const rem = getTimerRemaining(t);
  const disp = document.getElementById(`timer-disp-${key}`);
  const btn = document.getElementById(`timer-btn-${key}`);
  const bar = document.getElementById(`timer-bar-${key}`);
  if (disp) {
    disp.textContent = formatMMSS(rem);
    disp.classList.toggle('done', t.done);
  }
  if (btn) {
    btn.textContent = t.running ? 'Pause' : (t.done || rem <= 0 ? 'Relancer' : 'Démarrer');
  }
  if (bar) {
    const pct = t.totalSec > 0 ? Math.min(100, ((t.totalSec - rem) / t.totalSec) * 100) : 0;
    bar.style.width = `${pct}%`;
  }
}

function renderFloatingTimers() {
  const wrap = document.getElementById('floating-timers');
  if (!wrap) return;
  const active = Object.values(state.timers).filter((t) => {
    const rem = getTimerRemaining(t);
    return t.running || t.done || (rem > 0 && rem < t.totalSec);
  });
  if (!active.length) {
    wrap.classList.add('hidden');
    wrap.innerHTML = '';
    return;
  }
  wrap.classList.remove('hidden');
  // Ne reconstruire les boutons que s'ils changent : sinon un appui qui tombe
  // pendant le rafraîchissement (toutes les 500 ms) est perdu.
  const signature = JSON.stringify(active.map((t) => [t.key, t.label, t.running, t.done]));
  if (wrap.dataset.signature === signature && wrap.children.length === active.length) {
    active.forEach((t, i) => {
      wrap.children[i].querySelector('.ft-clock').textContent = formatMMSS(getTimerRemaining(t));
    });
    return;
  }
  wrap.dataset.signature = signature;
  wrap.innerHTML = active.map((t) => {
    const rem = getTimerRemaining(t);
    return `
      <div class="float-timer ${t.done ? 'done' : ''}">
        <button type="button" class="ft-open" onclick="openTimerStep('${escapeAttr(t.key)}')">${escapeHtml(t.label)}</button>
        <span class="ft-clock">${t.done ? '00:00' : formatMMSS(rem)}</span>
        ${t.done
          ? `<button type="button" onclick="dismissTimer('${escapeAttr(t.key)}')">OK</button>`
          : `<button type="button" onclick="toggleTimer('${escapeAttr(t.key)}', ${t.totalSec}, '${escapeAttr(t.label)}', '${t.accent}')">${t.running ? 'Pause' : 'Reprendre'}</button>`
        }
      </div>
    `;
  }).join('');
}

// Toucher un minuteur ramène à l'étape de la recette qui l'a lancé
function openTimerStep(key) {
  const m = key.match(/^(.+)_s(\d+)_(?:tm6|ninja)$/);
  if (!m || !getRecipeById(m[1])) return;
  openLayers().forEach((layer) => closeModal(layer.id));
  startCooking(m[1]);
  goToStep(Number(m[2]));
}

/* ================= NAVIGATION & MODALS ================= */
const ICONS = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>',
  cards: '<rect x="8" y="3" width="12" height="16" rx="2.5"/><path d="M4.5 6.5v11A3.5 3.5 0 0 0 8 21h7"/>',
  swap: '<path d="M4 8h14l-3.5-3.5"/><path d="M20 16H6l3.5 3.5"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  snow: '<path d="M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17"/>',
  basket: '<path d="M3 9h18l-2 11H5L3 9z"/><path d="m8 9 4-6 4 6"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  back: '<path d="M15 4l-8 8 8 8"/>',
  check: '<path d="M4 12.5 10 18 20 6"/>',
  share: '<path d="M12 15V3M7.5 7 12 3l4.5 4"/><path d="M5 12v8h14v-8"/>',
  fridge: '<rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M5 9.5h14M9 5.5v1.5M9 13v3"/>'
};

function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

// Onigiri, la mascotte : une boulette de riz au bandeau rouge, qui change d'humeur
const MOODS = {
  happy: '<path d="M30 54q6-8 12 0M58 54q6-8 12 0" class="l"/><path d="M42 61h16q-1 10-8 10t-8-10z" fill="#D9202E" class="l"/>',
  hungry: '<circle cx="36" cy="53" r="5.5" class="k"/><circle cx="64" cy="53" r="5.5" class="k"/><circle cx="34.2" cy="51" r="2" fill="#fff"/><circle cx="62.2" cy="51" r="2" fill="#fff"/><path d="M43 62q7 7 14 0" class="l"/><path d="M57 63q5 2 3 7-4 2-6-3z" fill="#F0606B" class="t"/>',
  wow: '<path d="M36 44l2.4 6 6 2.4-6 2.4-2.4 6-2.4-6-6-2.4 6-2.4zM64 44l2.4 6 6 2.4-6 2.4-2.4 6-2.4-6-6-2.4 6-2.4z" fill="#FFD21F" class="t"/><ellipse cx="50" cy="66" rx="6" ry="6.5" fill="#D9202E" class="l"/>',
  sleep: '<path d="M30 53q6 6 12 0M58 53q6 6 12 0" class="l"/><ellipse cx="50" cy="65" rx="4" ry="3.2" fill="#D9202E" class="t"/>',
  cold: '<path d="M30 48l9 5-9 5M70 48l-9 5 9 5" class="l"/><path d="M41 66l4.500-3 4.500 3 4.500-3 4.500 3" class="l"/><path d="M84 44q7 10 0 14-7-4 0-14z" fill="#8FD3F4" class="t"/>'
};

function mascot(mood = 'happy', size = 92) {
  const cold = mood === 'cold';
  return `<svg class="mascot" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
    <path d="M50 7C59 7 65 14 71 25L93 66C100 80 93 92 78 92H22C7 92 0 80 7 66L29 25C35 14 41 7 50 7Z" fill="${cold ? '#E6F6FF' : '#FFFFFF'}" class="o"/>
    <path d="M63 13q5 5 8 12l22 41c7 14 0 26-15 26H66q22-6 14-26z" fill="${cold ? '#B9E3F7' : '#F4DDE1'}"/>
    <path d="M35 71h30v21H35z" fill="#1F3B2E" class="l"/>
    <path d="M78 30l13-7-3 10 9 3-15 5z" fill="#B3141F" class="l"/>
    <path d="M25 30q25 11 50 0l5 9q-30 14-60 0z" fill="#E8232F" class="l"/><circle cx="50" cy="40" r="4.5" fill="#fff"/>
    <ellipse cx="25" cy="63" rx="5.5" ry="3.5" fill="#FF9AA5"/><ellipse cx="75" cy="63" rx="5.5" ry="3.5" fill="#FF9AA5"/>
    ${MOODS[mood]}
  </svg>`;
}

// La mascotte dit quelque chose dans une bulle
function says(mood, text, cls = '') {
  return `<div class="says ${cls}">${mascot(mood)}<p class="bubble">${escapeHtml(text)}</p></div>`;
}

// Une pleine page de manga, un instant : ne bloque jamais les touches
function splash(japanese, french) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = document.getElementById('splash');
  el.innerHTML = `<div class="splash-rays"></div><div class="splash-word"><span class="jp" lang="ja">${japanese}</span><span>${french}</span></div>`;
  el.classList.add('hidden');
  void el.offsetWidth; // relance l'animation
  el.classList.remove('hidden');
  clearTimeout(splash.timer);
  splash.timer = setTimeout(() => el.classList.add('hidden'), 950);
}

function jp(word) {
  return `<span class="jp" lang="ja" aria-hidden="true">${word}</span>`;
}

function switchTab(tabId) {
  leaveCookingScreen();
  state.activeTab = tabId;
  saveState();
  renderNavigation();
  renderActiveTab();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function updateCoursesBadges() {
  const count = getConsolidatedGroceries().filter((i) => !isCourseChecked(i)).length;
  ['nav-courses-badge-desktop', 'nav-courses-badge-mobile'].forEach((id) => {
    const badge = document.getElementById(id);
    if (!badge) return;
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count === 0);
  });
}

function renderNavigation() {
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === state.activeTab;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
  const activePanel = document.getElementById(`tab-${state.activeTab}`);
  if (activePanel) activePanel.classList.remove('hidden');

  document.body.dataset.tab = state.activeTab; // chaque onglet a son papier
  document.body.classList.toggle('is-cooking', isCooking());
  updateCoursesBadges();
}

function openLayers() {
  return Array.from(document.querySelectorAll('.modal-backdrop:not(.hidden)'));
}

// Le bouton « retour » du téléphone ferme d'abord la fiche ou la cuisson ouverte,
// au lieu de quitter l'appli : une entrée d'historique sert de cran d'arrêt.
function holdBackButton() {
  if (!history.state || !history.state.layer) history.pushState({ layer: true }, '');
}

function openModal(id) {
  const m = document.getElementById(id);
  if (!m) return;
  // Toujours au-dessus de la fiche déjà ouverte
  m.style.zIndex = String(100 + openLayers().filter((other) => other !== m).length);
  m.classList.remove('hidden');
  const body = m.querySelector('.modal-body');
  if (body) body.scrollTop = 0;
  document.body.classList.add('has-layer');
  holdBackButton();
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.add('hidden');
  document.body.classList.toggle('has-layer', openLayers().length > 0);
}

function closeTopLayer() {
  const top = openLayers().sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0];
  // Une recette en cours de saisie ne se ferme que par ses boutons
  if (top && top.id === 'modal-recipe-editor') return true;
  if (top) closeModal(top.id);
  else if (isCooking()) quitCooking();
  else return false;
  return true;
}

window.addEventListener('popstate', () => {
  if (closeTopLayer() && (openLayers().length || isCooking())) holdBackButton();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeTopLayer();
});

/* ================= TAB 1 : CE SOIR ================= */
// Le plat en cuisson, sinon le plat prévu le jour affiché
function tonightRecipe() {
  return (state.cooking && getRecipeById(state.cookingId)) || getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
}

function isCooking() {
  return state.activeTab === 'tonight' && state.cooking && !!tonightRecipe();
}

function selectTonightDay(idx) {
  state.selectedDayIndex = idx;
  saveState();
  renderTonight();
  renderNavigation();
}

function startCooking(id = state.weeklyPlan[state.selectedDayIndex]) {
  if (!getRecipeById(id)) return;
  if (state.stepFor !== id) state.currentStep = 0;
  state.stepFor = id;
  state.cookingId = id;
  state.activeTab = 'tonight';
  state.cooking = true;
  saveState();
  renderNavigation();
  renderTonight();
  window.scrollTo({ top: 0, behavior: 'auto' });
  holdBackButton();
  if (state.settings.autoWakeLock) autoAcquireWakeLock();
  if (!state.currentStep) splash('いただきます！', 'C’est parti !');
}

// Quitte l'écran de cuisson sans perdre l'étape en cours
function leaveCookingScreen() {
  if (!state.cooking) return;
  state.cooking = false;
  // Un minuteur qui tourne ne sonne que si l'écran reste allumé
  if (wakeLockWanted && !Object.values(state.timers).some((t) => t.running)) {
    wakeLockWanted = false;
    releaseWakeLock();
  }
}

function quitCooking() {
  leaveCookingScreen();
  saveState();
  renderNavigation();
  renderTonight();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function goToStep(idx) {
  const recipe = tonightRecipe();
  if (!recipe || idx < 0 || idx >= recipe.steps.length) return;
  state.currentStep = idx;
  saveState();
  renderTonight();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function stepChange(delta) {
  goToStep(state.currentStep + delta);
}

function finishMeal() {
  const recipe = tonightRecipe();
  if (recipe) {
    // Repartir d'une fiche vierge la prochaine fois
    const prefix = `${recipe.id}_`;
    [state.checkedTonightIngs, state.checkedHardware].forEach((checks) => {
      Object.keys(checks).filter((k) => k.startsWith(prefix)).forEach((k) => delete checks[k]);
    });
  }
  state.currentStep = 0;
  quitCooking();
  playChime();
  splash('ごちそうさま！', 'À table !');
  showToast('Plat terminé, bon appétit !');
}

function toggleTonightIng(key) {
  state.checkedTonightIngs[key] = !state.checkedTonightIngs[key];
  saveState();
  const modalBody = document.getElementById('ing-modal-body');
  if (modalBody && !document.getElementById('modal-ingredients').classList.contains('hidden')) {
    renderIngredientsModalContent();
  }
}

function toggleHardwareCheck(key) {
  state.checkedHardware[key] = !state.checkedHardware[key];
  saveState();
}

function renderIngredientsModalContent() {
  const recipe = tonightRecipe();
  const titleEl = document.getElementById('ing-modal-title');
  const body = document.getElementById('ing-modal-body');
  if (!recipe || !body) return;
  if (titleEl) titleEl.textContent = recipe.title;

  body.innerHTML = `
    ${renderPeopleStepper(recipe, 'ing')}
    ${renderPeopleNote(recipe)}
    <div>
      ${recipe.ingredients.map((ing) => {
        const k = `${recipe.id}_${ing.name.toLowerCase()}`;
        const checked = !!state.checkedTonightIngs[k];
        return `
          <div class="ing-row">
            <label class="ing-check">
              <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleTonightIng('${escapeAttr(k)}');" />
              <span class="ing-name ${checked ? 'done' : ''}">${escapeHtml(ing.name)}</span>
            </label>
            <span class="ing-qty">${escapeHtml(scaledQtyText(ing.qty, ing.unit, peopleScale(recipe), ing.name))}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function openIngredientsModal() {
  renderIngredientsModalContent();
  openModal('modal-ingredients');
}

function renderTimerWidget(key, sec, label, accent) {
  const t = ensureTimer(key, sec, label, accent);
  const rem = getTimerRemaining(t);
  const pct = t.totalSec > 0 ? Math.min(100, ((t.totalSec - rem) / t.totalSec) * 100) : 0;
  const btnCls = accent === 'ninja' ? 'btn-ninja' : 'btn-tm6';
  return `
    <div class="timer-widget">
      <div class="timer-row">
        <span id="timer-disp-${key}" class="timer-clock ${t.done ? 'done' : ''}">${formatMMSS(rem)}</span>
        <div class="row" style="gap:6px;">
          <button type="button" id="timer-btn-${key}" class="btn btn-sm ${btnCls}"
            onclick="toggleTimer('${escapeAttr(key)}', ${sec}, '${escapeAttr(label)}', '${accent}')">
            ${t.running ? 'Pause' : (t.done || rem <= 0 ? 'Relancer' : 'Démarrer')}
          </button>
          <button type="button" class="btn btn-sm" title="+1 minute"
            onclick="addTimerMinute('${escapeAttr(key)}', 60, ${sec}, '${escapeAttr(label)}', '${accent}')">+1m</button>
          <button type="button" class="btn btn-sm" title="Réinitialiser"
            onclick="resetTimer('${escapeAttr(key)}', ${sec}, '${escapeAttr(label)}', '${accent}')">↺</button>
        </div>
      </div>
      <div class="timer-bar-bg">
        <div id="timer-bar-${key}" class="timer-bar-fill ${accent}" style="width:${pct}%"></div>
      </div>
    </div>
  `;
}

function renderChecklistDetails(prefixKey, title, items) {
  if (!items || !items.length) return '';
  const openAttr = state.settings.compactDevices ? '' : 'open';
  return `
    <details class="check-details" ${openAttr}>
      <summary>${escapeHtml(title)} (${items.length})</summary>
      <div class="check-list">
        ${items.map((text, idx) => {
          const key = `${prefixKey}_${idx}`;
          const checked = !!state.checkedHardware[key];
          return `
            <label class="check-item ${checked ? 'done' : ''}">
              <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleHardwareCheck('${escapeAttr(key)}');this.parentElement.classList.toggle('done',this.checked);" />
              <span>${escapeHtml(text)}</span>
            </label>
          `;
        }).join('')}
      </div>
    </details>
  `;
}

function renderSmartLidSlider(pos) {
  const active = (pos || 'right').toLowerCase();
  return `
    <div class="slider-track" aria-label="Position du curseur SmartLid">
      <div class="slider-pos ${active === 'left' ? 'active pos-left' : ''}">
        <strong>Gauche</strong>
        Autocuiseur
      </div>
      <div class="slider-pos ${active === 'center' ? 'active pos-center' : ''}">
        <strong>Centre</strong>
        Combi-vapeur
      </div>
      <div class="slider-pos ${active === 'right' ? 'active pos-right' : ''}">
        <strong>Droite</strong>
        Air Fry / Cuiseur
      </div>
    </div>
  `;
}

function renderTm6Card(tm6, keyPrefix) {
  if (!tm6) return '';
  return `
    <div class="device-card tm6">
      <div class="device-head">
        <h4 class="device-title">Thermomix TM6</h4>
        <span class="device-sub">Manuel · Wi-Fi coupé</span>
      </div>

      <div class="metrics-grid">
        <div class="metric-box">
          <span class="metric-label">Temps</span>
          <span class="metric-val">${escapeHtml(tm6.time || '—')}</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Temp.</span>
          <span class="metric-val">${escapeHtml(tm6.temp || '—')}</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Vitesse</span>
          <span class="metric-val">${escapeHtml(tm6.speed || '—')}</span>
        </div>
      </div>

      ${tm6.reverse ? `<span class="reverse-badge">↺ Sens inverse</span>` : ''}
      ${tm6.ingredient ? `<p class="device-detail"><strong>Bol :</strong> ${escapeHtml(tm6.ingredient)}</p>` : ''}
      ${tm6.timerSec ? renderTimerWidget(`${keyPrefix}_tm6`, tm6.timerSec, 'TM6', 'tm6') : ''}
      ${renderChecklistDetails(`${keyPrefix}_tm6chk`, 'Vérifications', tm6.checklist)}
    </div>
  `;
}

function renderNinjaCard(ninja, keyPrefix) {
  if (!ninja) return '';
  const warnWait = ninja.slider === 'center' || ninja.slider === 'left';
  return `
    <div class="device-card ninja">
      <div class="device-head">
        <h4 class="device-title">Ninja OL750EU</h4>
        <span class="device-sub">${escapeHtml(ninja.program || 'SmartLid')}</span>
      </div>

      ${renderSmartLidSlider(ninja.slider)}

      <div class="metrics-grid cols-2">
        <div class="metric-box">
          <span class="metric-label">Temp. / Pression</span>
          <span class="metric-val">${escapeHtml(ninja.tempOrPressure || '—')}</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Temps</span>
          <span class="metric-val">${escapeHtml(ninja.time || '—')}</span>
        </div>
      </div>

      ${ninja.accessory ? `<p class="device-detail"><strong>Accessoire :</strong> ${escapeHtml(ninja.accessory)}</p>` : ''}
      ${ninja.liquid ? `<p class="device-detail"><strong>Liquide :</strong> ${escapeHtml(ninja.liquid)}</p>` : ''}
      ${ninja.releaseOrWait ? `<div class="${warnWait ? 'device-alert' : 'device-detail'}">${warnWait ? '' : '<strong>Ouverture :</strong> '}${escapeHtml(ninja.releaseOrWait)}</div>` : ''}
      ${ninja.probeNote ? `<p class="device-detail"><strong>Thermosonde :</strong> ${escapeHtml(ninja.probeNote)}</p>` : ''}
      ${ninja.timerSec ? renderTimerWidget(`${keyPrefix}_ninja`, ninja.timerSec, 'Ninja', 'ninja') : ''}
      ${renderChecklistDetails(`${keyPrefix}_ninjachk`, 'Vérifications', ninja.checklist)}
    </div>
  `;
}

function deviceTags(r) {
  return `${r.devices.includes('TM6') ? '<span class="tag tag-tm6">TM6</span>' : ''}${r.devices.includes('OL750EU') ? '<span class="tag tag-ninja">Ninja</span>' : ''}`;
}

function renderDayStrip() {
  const todayIdx = getTodayIndex();
  return `
    <div class="day-strip" aria-label="Les dîners de la semaine">
      ${DAYS_SHORT.map((d, i) => {
        const r = getRecipeById(state.weeklyPlan[i]);
        return `
          <button type="button" class="day-tile ${i === state.selectedDayIndex ? 'active' : ''} ${i === todayIdx ? 'is-today' : ''}"
            onclick="selectTonightDay(${i})" aria-label="${DAYS[i]} : ${escapeHtml(r ? r.title : 'restes ou libre')}" aria-pressed="${i === state.selectedDayIndex}">
            <span class="day-plate">${r ? renderPhoto(r) : mascot('sleep', 60)}</span>
            <span class="day-name">${d}</span>
          </button>
        `;
      }).join('')}
    </div>
  `;
}

function renderTonight() {
  const el = document.getElementById('tab-tonight');
  const recipe = tonightRecipe();
  if (isCooking()) {
    el.innerHTML = renderCookingScreen(recipe);
    updateWakeLockUI();
    return;
  }

  const dayIdx = state.selectedDayIndex;
  const isToday = dayIdx === getTodayIndex();
  const dayName = DAYS[dayIdx];
  const started = !!recipe && state.stepFor === recipe.id && state.currentStep > 0;

  el.innerHTML = `
    ${recipe ? `
      <div class="hero">
        <button type="button" class="hero-photo" onclick="openRecipeDetail('${escapeAttr(recipe.id)}')" aria-label="Voir la fiche : ${escapeHtml(recipe.title)}">
          ${renderPhoto(recipe, { large: true })}
        </button>
        <div class="hero-text">
          <p class="caption">${isToday ? `${dayName}, ce soir` : `${dayName} soir`}${jp('今夜のごはん')}</p>
          <h2 class="hero-title">${escapeHtml(recipe.title)}</h2>
          <p class="hero-meta">${icon('clock', 17)}<span class="tabular">${timeLabel(recipe)}</span>${deviceTags(recipe)}</p>
          ${renderPeopleStepper(recipe, 'home')}
          <button type="button" class="btn btn-go" onclick="startCooking()">${icon('play', 22)}${started ? `Reprendre à l’étape ${state.currentStep + 1}` : 'Cuisiner'}</button>
          <div class="hero-actions">
            <button type="button" class="btn" onclick="openIngredientsModal()">${icon('basket')}Ingrédients (${recipe.ingredients.length})</button>
            <button type="button" class="btn" onclick="openDeck(${dayIdx})">${icon('cards')}Autre idée</button>
          </div>
        </div>
      </div>
      ${recipe.defrostTip ? says('cold', scaleText(recipe.defrostTip, peopleScale(recipe)), 'says-cold') : ''}
    ` : `
      <div class="rest-card">
        <p class="caption">${isToday ? `${dayName}, ce soir` : `${dayName} soir`}</p>
        ${mascot('sleep', 170)}
        <h2 class="hero-title">Rien de prévu</h2>
        <p class="muted">Restes au frigo, ou une envie à trouver en images.</p>
        <button type="button" class="btn btn-go" onclick="openDeck(${dayIdx})">${icon('cards', 22)}Trouver une idée</button>
        <button type="button" class="btn-link" onclick="openMealPicker(${dayIdx})">Choisir dans la liste</button>
      </div>
    `}

    <section class="home-block">
      <h3 class="block-title">Cette semaine</h3>
      ${renderDayStrip()}
    </section>
  `;
}

/* ================= ÉCRAN DE CUISSON ================= */
function renderCookingScreen(recipe) {
  const totalSteps = Math.max(1, recipe.steps.length);
  const safeIdx = Math.min(state.currentStep, totalSteps - 1);
  state.currentStep = safeIdx;
  const steps = scaledSteps(recipe);
  const step = steps[safeIdx] || { title: 'Préparation', bullets: [] };
  const keyPrefix = `${recipe.id}_s${safeIdx}`;

  return `
    <div class="cook-top">
      <button type="button" class="icon-btn on-dark" onclick="quitCooking()" aria-label="Quitter la cuisson">${icon('close')}</button>
      <button type="button" class="cook-dish" onclick="openRecipeDetail('${escapeAttr(recipe.id)}')">
        <span class="cook-thumb">${renderPhoto(recipe)}</span>
        <span class="cook-name">${escapeHtml(recipe.title)}</span>
      </button>
      <button id="wakelock-btn" type="button" class="icon-pill" onclick="toggleWakeLock()" aria-pressed="false" title="Garder l’écran allumé">
        <span class="pill-dot" aria-hidden="true"></span>Écran
      </button>
    </div>

    <div class="step-dots" aria-label="Étapes">
      ${steps.map((s, i) => `<button type="button" class="${i < safeIdx ? 'past' : ''} ${i === safeIdx ? 'active' : ''}" onclick="goToStep(${i})" aria-label="Étape ${i + 1} : ${escapeHtml(s.title)}"></button>`).join('')}
    </div>

    <div class="step-body">
      <div class="step-meta-row">
        <span class="step-counter"><b data-n="${safeIdx + 1}" aria-hidden="true"></b><span>Étape ${safeIdx + 1} sur ${totalSteps}</span></span>
        <button type="button" class="btn btn-sm btn-ghost" onclick="openIngredientsModal()">${icon('basket', 17)}Ingrédients, ${peopleOf(recipe)} pers.</button>
      </div>
      <h2 class="step-title">${escapeHtml(step.title)}</h2>
      ${step.bullets && step.bullets.length ? `
        <ul class="step-list">
          ${step.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
        </ul>
      ` : ''}
      ${(step.tm6 || step.ninja) ? `
        ${renderPeopleNote(recipe)}
        <div class="devices-grid ${step.tm6 && step.ninja ? 'cols-2' : ''}">
          ${renderTm6Card(step.tm6, keyPrefix)}
          ${renderNinjaCard(step.ninja, keyPrefix)}
        </div>
      ` : ''}
    </div>

    <div class="step-bar">
      <div class="step-bar-inner">
        <button type="button" class="btn btn-lg btn-ghost" onclick="stepChange(-1)" ${safeIdx === 0 ? 'disabled' : ''} aria-label="Étape précédente">${icon('back')}</button>
        ${safeIdx === totalSteps - 1
          ? `<button type="button" class="btn btn-go step-next" onclick="finishMeal()">${icon('check', 22)}Terminer</button>`
          : '<button type="button" class="btn btn-go step-next" onclick="stepChange(1)">Étape suivante</button>'
        }
      </div>
    </div>
  `;
}

/* ================= CHOISIR À L'IMAGE (UNE PHOTO À LA FOIS) ================= */
const DECK_FILTERS = [
  { k: 'all', label: 'Tout', test: () => true },
  { k: 'fast', label: '≤ 25 min', test: (r) => (r.totalTimeMin || r.activeTimeMin) <= 25 },
  { k: 'light', label: 'Équilibré', test: (r) => r.themes.includes('Équilibré') },
  { k: 'world', label: 'Voyage', test: (r) => r.themes.some((t) => ['Tunisie', 'Thaïlande', 'Corée', 'Cuisines du monde'].includes(t)) },
  { k: 'fav', label: 'Favoris', test: (r) => r.isFavorite }
];
let deck = { dayIdx: 0, filter: 'all', ids: [], pos: 0 };

function openDeck(dayIdx) {
  deck.dayIdx = dayIdx;
  setDeckFilter('all');
  openModal('modal-deck');
}

function setDeckFilter(key) {
  const filter = DECK_FILTERS.find((f) => f.k === key) || DECK_FILTERS[0];
  const planned = state.weeklyPlan[deck.dayIdx];
  const ids = allRecipes().filter((r) => !r.course && r.id !== planned && filter.test(r)).map((r) => r.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  deck = { ...deck, filter: filter.k, ids, pos: 0 };
  renderDeck();
}

function deckWhen() {
  return deck.dayIdx === getTodayIndex() ? 'Ce soir' : DAYS[deck.dayIdx];
}

function renderDeckCard(r, isTop) {
  return `
    <article class="deck-card ${isTop ? 'is-top' : ''}" ${isTop ? '' : 'aria-hidden="true"'}>
      ${renderPhoto(r, { large: true, eager: true })}
      <span class="stamp stamp-yes" aria-hidden="true">${jp('うまい！')}Miam</span><span class="stamp stamp-no" aria-hidden="true">${jp('また今度')}Pas ce soir</span>
      <div class="deck-caption">
        <h3>${escapeHtml(r.title)}</h3>
        <p><span class="tabular">${timeLabel(r)}</span> · ${escapeHtml(mainTheme(r))}</p>
      </div>
    </article>
  `;
}

function renderDeck() {
  const body = document.getElementById('deck-body');
  const current = getRecipeById(deck.ids[deck.pos]);
  const next = getRecipeById(deck.ids[deck.pos + 1]);
  body.innerHTML = `
    <div class="deck-top">
      <h3 class="deck-title">${escapeHtml(deckWhen())}, on mange quoi&nbsp;?</h3>
      <button type="button" class="icon-btn on-dark" onclick="closeModal('modal-deck')" aria-label="Fermer">${icon('close')}</button>
    </div>
    <div class="scroll-pills" id="deck-filters">
      ${DECK_FILTERS.map((f) => `<button type="button" class="pill on-dark ${deck.filter === f.k ? 'active' : ''}" onclick="setDeckFilter('${f.k}')">${f.label}</button>`).join('')}
    </div>
    <div class="deck-stack">
      ${current ? `${next ? renderDeckCard(next, false) : ''}${renderDeckCard(current, true)}` : `
        <div class="deck-empty">
          ${mascot(deck.ids.length ? 'wow' : 'sleep', 130)}
          <p>${deck.ids.length ? 'Vous avez tout vu.' : 'Aucun plat ici pour l’instant.'}</p>
          <button type="button" class="btn" onclick="setDeckFilter('${deck.ids.length ? deck.filter : 'all'}')">${deck.ids.length ? 'Recommencer' : 'Voir tous les plats'}</button>
        </div>
      `}
    </div>
    ${current ? `
      <div class="deck-actions">
        <button type="button" class="btn btn-lg btn-ghost" onclick="deckAnswer(false)">Une autre</button>
        <button type="button" class="btn btn-lg btn-ghost" onclick="openRecipeDetail('${escapeAttr(current.id)}')">La fiche</button>
        <button type="button" class="btn btn-go" onclick="deckAnswer(true)">On mange ça</button>
      </div>
    ` : ''}
  `;
  const top = body.querySelector('.deck-card.is-top');
  if (top) enableSwipe(top);
}

function deckAnswer(accepted) {
  const id = deck.ids[deck.pos];
  if (!id) return;
  if (accepted) {
    closeModal('modal-deck');
    planRecipe(deck.dayIdx, id);
    return;
  }
  const card = document.querySelector('.deck-card.is-top');
  if (card) card.classList.add('gone');
  deck.pos += 1;
  setTimeout(renderDeck, card ? 160 : 0);
}

// Glisser la photo : à gauche, une autre ; à droite, on la garde
function enableSwipe(card) {
  let startX = null;
  let dx = 0;
  card.addEventListener('pointerdown', (e) => {
    startX = e.clientX;
    dx = 0;
    card.setPointerCapture(e.pointerId);
    card.classList.add('dragging');
  });
  card.addEventListener('pointermove', (e) => {
    if (startX === null) return;
    dx = e.clientX - startX;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 28}deg)`;
    card.style.setProperty('--yes', Math.min(1, Math.max(0, dx / 90)));
    card.style.setProperty('--no', Math.min(1, Math.max(0, -dx / 90)));
  });
  const release = () => {
    if (startX === null) return;
    startX = null;
    card.classList.remove('dragging');
    if (Math.abs(dx) > 90) {
      card.style.setProperty('--exit', dx > 0 ? '1' : '-1');
      deckAnswer(dx > 0);
    } else {
      card.style.transform = '';
      card.style.setProperty('--yes', 0);
      card.style.setProperty('--no', 0);
    }
  };
  card.addEventListener('pointerup', release);
  card.addEventListener('pointercancel', () => { dx = 0; release(); });
}

/* ================= TAB 2 : SEMAINE ================= */
// Le frigo s'écrit : les premières lettres suffisent, l'appli propose la suite.
// Chaque ingrédient de recette reçoit un nom court (« Blancs de poulet » → « Poulet »).
const FOOD_FAMILIES = [
  [/(poulet)/, 'Poulet'], [/boeuf|rumsteck|bavette|paleron/, 'Bœuf'], [/boeuf hache/, 'Bœuf haché'], [/agneau/, 'Agneau'], [/\bveau\b/, 'Veau'],
  [/canard/, 'Canard'], [/dinde/, 'Dinde'], [/merguez/, 'Merguez'], [/saumon/, 'Saumon'], [/cabillaud/, 'Cabillaud'], [/\bthon\b/, 'Thon'],
  [/saumon|cabillaud|\bthon\b/, 'Poisson'], [/crevette/, 'Crevettes'], [/^riz\b/, 'Riz'], [/^pommes de terre/, 'Pommes de terre'],
  [/^patates? douces?/, 'Patate douce'], [/potiron|butternut/, 'Potimarron'], [/^brocoli/, 'Brocoli'], [/epinard/, 'Épinards'],
  [/penne|tagliatelle|spaghetti|coquillette|petites pates/, 'Pâtes'], [/^nouilles|vermicelle/, 'Nouilles'], [/semoule|couscous/, 'Semoule'],
  [/^champignon/, 'Champignons'], [/^poivron/, 'Poivron'], [/^tomates/, 'Tomates'], [/^citron (jaune|vert)/, 'Citron'], [/^olives/, 'Olives'],
  [/^lentilles/, 'Lentilles'], [/^haricots/, 'Haricots'], [/^pois chiches/, 'Pois chiches'], [/^petits pois/, 'Petits pois'], [/^chou\b/, 'Chou'],
  [/parmesan|emmental|mozzarella/, 'Fromage râpé'], [/^creme/, 'Crème'], [/^oignon/, 'Oignons'], [/^basilic/, 'Basilic'], [/^farine/, 'Farine'], [/^chocolat/, 'Chocolat'], [/^pain\b/, 'Pain']
];
const FOOD_PREPARED = /^(bouillon|graisse|huile|vinaigre|sauce|fecule|farine de pois|nuoc)/; // pas l'aliment lui-même
const FOOD_DETAILS = /\s*(\(.*?\)|sans sucre ajouté|sans précuisson|crues? décortiquées|en (fins? |fines |gros )?(morceaux|lamelles|lanières|dés|grains)|non salées?|à braiser|à chair ferme|à l’huile|à potage|à risotto|cuit de la veille|désossés|avec os|\d+ ?%|T\d+|\b(bio|frais|fraîche|doux|moulue?|surgelés|cuits|entier|entière|hachés|rassis|moyen|épaisse|râpée?|séchées?|sèches?|crue|rondes|liquide|branche|grillées)\b)/gi;
// Assaisonnements et fonds de placard : utiles, mais ils ne décident pas du plat
const FOOD_STAPLE = /^(ail|oignon|echalote|huile|beurre|sel|gros sel|sucre|farine|miel|curry|cumin|paprika|harissa|tabel|ras el|curcuma|cannelle|herbes|laurier|bouquet|persil|coriandre|gingembre|sauce|nuoc|vinaigre|bouillon|concentre|fecule|levure|graines|moutarde|origan|garam|clous|noix de muscade|citron|pates? de|piment|cebette|thym|gochujang|capres|chapelure|pate de|ketchup)/;
const FOOD_IGNORED = /^(sel|gros sel|piques)\b/;
let foodCache = { from: null, list: [] };

function foodKey(str) {
  return searchText(str).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map((w) => w.replace(/(?<=..)[sx]$/, '')).join(' ');
}

function isStaple(label) {
  return FOOD_STAPLE.test(searchText(label));
}

function shortFood(name) {
  if (/risotto/i.test(name)) return 'Riz à risotto';
  return name.replace(FOOD_DETAILS, '').replace(/\s+/g, ' ').trim() || name;
}

function foodLabels(name) {
  const raw = searchText(name);
  const short = shortFood(name);
  const labels = FOOD_PREPARED.test(raw) ? [] : FOOD_FAMILIES.filter(([test]) => test.test(raw)).map(([, label]) => label);
  // « Blancs de poulet » est déjà rangé sous « Poulet » : le morceau exact reste proposé aussi
  return [...labels.filter((l) => foodKey(l) !== foodKey(short)), short];
}

// Tous les aliments connus des recettes, avec le nombre de plats qui les utilisent
function knownFoods() {
  const recipes = allRecipes();
  const from = recipes.map((r) => r.id + r.ingredients.length + r.title).join();
  if (foodCache.from === from) return foodCache.list;
  const foods = new Map();
  recipes.forEach((r) => {
    new Map(r.ingredients.flatMap((i) => foodLabels(i.name)).map((l) => [foodKey(l), l])).forEach((label, key) => {
      if (FOOD_IGNORED.test(searchText(label))) return;
      if (!foods.has(key)) foods.set(key, { key, label, count: 0, staple: isStaple(label) });
      foods.get(key).count += 1;
    });
  });
  foodCache = { from, list: [...foods.values()] };
  return foodCache.list;
}

function suggestFoods(typed) {
  const q = searchText(typed).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!q) return [];
  const taken = state.fridgeSelected.map(foodKey);
  const rank = (f) => {
    const label = searchText(f.label).replace(/[^a-z0-9]+/g, ' ');
    return label === q ? 0 : label.startsWith(q) ? 1 : label.includes(` ${q}`) ? 2 : 9;
  };
  return knownFoods()
    .filter((f) => !taken.includes(f.key) && rank(f) < 9)
    .sort((a, b) => rank(a) - rank(b) || Number(a.staple) - Number(b.staple) || b.count - a.count || a.label.length - b.label.length)
    .slice(0, 5);
}

// Mots trop larges pour cocher une course : avoir du poisson ne dit pas qu'on a du saumon
const FOOD_VAGUE = ['Poisson', 'Haricots', 'Chou', 'Tomates', 'Nouilles'].map(foodKey);

// L'ingrédient du frigo qui correspond à celui de la recette, s'il y en a un
function fridgeMatch(name, exact = false) {
  const keys = foodLabels(name).map(foodKey);
  const own = keys[keys.length - 1]; // le nom précis, après les noms de famille
  return state.fridgeSelected.find((item) => {
    const key = foodKey(item);
    if (exact && (FOOD_VAGUE.includes(key) || (key === 'riz' && /risotto/.test(searchText(name))))) return own === key;
    if (keys.includes(key)) return true;
    // Mot inconnu des recettes : on le cherche tel quel au début des mots
    return !knownFoods().some((f) => f.key === key) && ` ${foodKey(name)}`.includes(` ${key}`);
  });
}

// Ce que ce plat prend dans le frigo
function fridgeUsed(recipe) {
  return [...new Set(recipe.ingredients.map((i) => fridgeMatch(i.name)).filter(Boolean))];
}

// L'ingrédient sans lequel ce n'est plus ce plat : la viande ou le poisson, sinon celui du titre
const FOOD_MAIN = /poulet|boeuf|rumsteck|bavette|paleron|agneau|\bveau\b|canard|dinde|merguez|saumon|cabillaud|\bthon\b|crevette/;
function mainIngredient(recipe) {
  const real = recipe.ingredients.filter((i) => !isStaple(i.name) && !FOOD_PREPARED.test(searchText(i.name)));
  const title = ` ${foodKey(recipe.title)} `;
  return real.find((i) => FOOD_MAIN.test(searchText(i.name)))
    || real.find((i) => foodLabels(i.name).some((l) => title.includes(` ${foodKey(l)} `)))
    || real[0];
}

// Les plats proches du frigo, du plus complet au moins complet
function fridgeDishes() {
  return allRecipes().filter((r) => !r.course).map((r) => {
    const used = fridgeUsed(r).filter((f) => !isStaple(f));
    const lacking = r.ingredients.filter((i) => !fridgeMatch(i.name) && !FOOD_IGNORED.test(searchText(i.name)));
    const missing = lacking.filter((i) => !isStaple(i.name)).map((i) => shortFood(i.name));
    const unsure = r.ingredients.filter((i) => fridgeMatch(i.name) && !fridgeMatch(i.name, true));
    const main = mainIngredient(r);
    return {
      recipe: r,
      used,
      missing,
      toCheck: [...unsure, ...lacking.filter((i) => isStaple(i.name))].map((i) => shortFood(i.name)),
      hasMain: !main || !!fridgeMatch(main.name),
      closeness: used.length / (used.length + missing.length)
    };
  }).filter((d) => d.used.length)
    .sort((a, b) => Number(b.hasMain) - Number(a.hasMain) || b.closeness - a.closeness || b.used.length - a.used.length || a.toCheck.length - b.toCheck.length);
}

function toggleFridge() {
  state.fridgeOpen = !state.fridgeOpen;
  saveState();
  renderWeek();
  if (state.fridgeOpen) document.getElementById('fridge-input').focus();
}

function addFridgeItem(text) {
  const key = foodKey(text);
  if (!key) return;
  const known = knownFoods().find((f) => f.key === key);
  const label = known ? known.label : text.trim().charAt(0).toUpperCase() + text.trim().slice(1);
  if (!state.fridgeSelected.some((f) => foodKey(f) === key)) state.fridgeSelected.push(label);
  // Noté de nouveau : il compte à nouveau dans les courses
  getConsolidatedGroceries().filter((i) => fridgeMatch(i.name, true) === label).forEach((i) => delete state.fridgeUnchecked[i.key]);
  saveState();
  const input = document.getElementById('fridge-input');
  input.value = '';
  input.focus();
  fridgePick = -1;
  renderFridgeSuggestions();
  renderFridgeItems();
}

function removeFridgeItem(idx) {
  state.fridgeSelected.splice(idx, 1);
  saveState();
  renderFridgeItems();
}

function emptyFridge() {
  const previous = state.fridgeSelected;
  const apply = (items) => {
    state.fridgeSelected = items;
    saveState();
    if (document.getElementById('fridge-items')) renderFridgeItems();
    updateCoursesBadges();
  };
  apply([]);
  showToast('Frigo vidé', { label: 'Annuler', run: () => apply(previous) });
}

let fridgePick = -1; // suggestion choisie aux flèches du clavier

function onFridgeInput(input) {
  fridgePick = -1;
  // « poulet, riz, » ou une liste collée : chaque virgule valide un ingrédient
  const parts = input.value.split(/[,;\n]/);
  if (parts.length > 1) {
    const rest = parts.pop().trimStart();
    parts.forEach((p) => {
      const exact = knownFoods().some((f) => f.key === foodKey(p));
      addFridgeItem(exact ? p : (suggestFoods(p)[0] || { label: p }).label);
    });
    input.value = rest;
  }
  renderFridgeSuggestions();
}

function onFridgeKey(e) {
  const list = suggestFoods(e.target.value);
  if (e.key === 'Enter') {
    e.preventDefault();
    const typed = e.target.value;
    if (!typed.trim()) { // champ vide : la liste est finie
      e.target.blur();
      openFridgeDishes();
      return;
    }
    const exact = knownFoods().some((f) => f.key === foodKey(typed));
    const choice = list[fridgePick] || (exact ? null : list[0]);
    addFridgeItem(choice ? choice.label : typed);
  } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) {
    e.preventDefault();
    fridgePick = (fridgePick + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    renderFridgeSuggestions();
  } else if (e.key === 'Backspace' && !e.target.value && state.fridgeSelected.length) {
    removeFridgeItem(state.fridgeSelected.length - 1);
  }
}

function renderFridgeSuggestions() {
  const input = document.getElementById('fridge-input');
  const box = document.getElementById('fridge-suggest');
  const typed = input.value.trim();
  const list = suggestFoods(typed);
  input.setAttribute('aria-expanded', String(list.length > 0));
  if (fridgePick >= 0) input.setAttribute('aria-activedescendant', `food-${fridgePick}`);
  else input.removeAttribute('aria-activedescendant');
  // Garder le clavier ouvert : le doigt sur une proposition ne retire pas le focus
  box.innerHTML = list.map((f, i) => {
    const at = searchText(f.label).indexOf(searchText(typed));
    const same = at >= 0 && searchText(f.label).length === f.label.length;
    const name = same
      ? `${escapeHtml(f.label.slice(0, at))}<mark>${escapeHtml(f.label.slice(at, at + typed.length))}</mark>${escapeHtml(f.label.slice(at + typed.length))}`
      : escapeHtml(f.label);
    return `<button type="button" id="food-${i}" role="option" tabindex="-1" aria-selected="${i === fridgePick}" class="suggest-item" data-food="${escapeHtml(f.label)}"
      onpointerdown="event.preventDefault()" onclick="addFridgeItem(this.dataset.food)"><span>${name}</span><small>${f.count} plat${f.count > 1 ? 's' : ''}</small></button>`;
  }).join('') || (typed ? `<p class="suggest-none">Aucune recette avec « ${escapeHtml(typed)} ».</p>` : '');
}

function renderFridgeItems() {
  const box = document.getElementById('fridge-items');
  const dishes = fridgeDishes();
  const ready = dishes.filter((d) => d.hasMain).length;
  box.innerHTML = state.fridgeSelected.map((f, i) => `
    <button type="button" class="fridge-item" onclick="removeFridgeItem(${i})" aria-label="Retirer ${escapeHtml(f)}">${escapeHtml(f)}${icon('close', 14)}</button>`).join('')
    + (state.fridgeSelected.length > 1 ? '<button type="button" class="btn-link" onclick="emptyFridge()">Tout enlever</button>' : '');
  document.getElementById('fridge-says').textContent = !state.fridgeSelected.length ? 'Qu’est-ce qu’il y a dans le frigo ?'
    : ready ? `${ready} plat${ready > 1 ? 's' : ''} possible${ready > 1 ? 's' : ''} avec ça !`
      : dishes.length ? 'Il me manque l’ingrédient principal, mais j’ai des pistes.' : 'Pas de dîner avec ça. Ajoutez une viande, un poisson ou un légume.';
  const go = document.getElementById('fridge-go');
  go.disabled = !dishes.length;
  go.textContent = ready ? `Terminé, voir ${ready > 1 ? `les ${ready} plats` : 'le plat'}` : 'Terminé, voir les plats';
  updateCoursesBadges();
}

function renderFridgePanel() {
  return `
    <div class="card fridge-panel">
      <div class="says">
        ${mascot('hungry')}
        <p class="bubble" id="fridge-says" aria-live="polite"></p>
      </div>
      <div class="suggest">
        <input id="fridge-input" type="text" class="input input-search" role="combobox" aria-autocomplete="list" aria-controls="fridge-suggest" aria-expanded="false"
          aria-label="Ajouter un ingrédient du frigo" placeholder="Écrivez : pou, car, riz…" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done"
          oninput="onFridgeInput(this)" onkeydown="onFridgeKey(event)" />
        <div id="fridge-suggest" class="suggest-list" role="listbox" aria-label="Ingrédients proposés"></div>
      </div>
      <div id="fridge-items" class="row-wrap"></div>
      <button type="button" id="fridge-go" class="btn btn-go" onclick="openFridgeDishes()"></button>
      <div>
        <button type="button" class="btn" onclick="autoProposeWeek()">Proposer lundi à vendredi</button>
        <p class="muted fridge-auto">Sans choisir : remplace les cinq dîners de la semaine.</p>
      </div>
    </div>
  `;
}

/* ---------- Les plats proches du frigo, à poser soi-même sur un jour ---------- */
let fridgeShowAll = false; // montrer aussi ceux où manque l'ingrédient principal

function openFridgeDishes() {
  const dishes = fridgeDishes();
  if (!dishes.length) return;
  fridgeShowAll = !dishes[0].hasMain;
  renderFridgeDishes();
  openModal('modal-fridge');
}

function renderFridgeWeek() {
  document.getElementById('fridge-week').innerHTML = DAYS_SHORT.map((d, i) => {
    const r = getRecipeById(state.weeklyPlan[i]);
    return `
      <span class="day-tile ${i === getTodayIndex() ? 'is-today' : ''}" role="img" aria-label="${DAYS[i]} : ${escapeHtml(r ? r.title : 'libre')}">
        <span class="day-plate">${r ? renderPhoto(r) : mascot('sleep', 60)}</span>
        <span class="day-name">${d}</span>
      </span>`;
  }).join('');
  document.querySelectorAll('#fridge-dishes [data-dish]').forEach((btn) => {
    const on = state.weeklyPlan[btn.dataset.day] === btn.dataset.dish;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

function renderFridgeDish({ recipe: r, used, missing, toCheck }) {
  return `
    <article class="fridge-dish">
      <button type="button" class="fridge-dish-open" onclick="openRecipeDetail('${escapeAttr(r.id)}')" aria-label="Voir la fiche : ${escapeHtml(r.title)}">
        <span class="fridge-dish-photo">${renderPhoto(r)}</span>
        <span class="fridge-dish-text">
          <span class="week-title">${escapeHtml(r.title)}</span>
          <span class="muted tabular">${timeLabel(r)}</span>
        </span>
      </button>
      <div class="fridge-dish-list">
        <p class="have">${icon('check', 17)}<span><b>Au frigo :</b> ${escapeHtml(used.join(', '))}</span></p>
        <p class="lack">${icon(missing.length ? 'basket' : 'check', 17)}<span>${missing.length ? `<b>Il manque :</b> ${escapeHtml(missing.join(', '))}` : '<b>Il ne manque rien</b> d’essentiel'}</span></p>
        ${toCheck.length ? `<p class="muted">À vérifier chez vous : ${escapeHtml(toCheck.join(', '))}</p>` : ''}
      </div>
      <div class="plan-days-row" aria-label="Mettre au menu">
        ${DAYS_SHORT.map((d, i) => `<button type="button" class="pill" data-dish="${escapeHtml(r.id)}" data-day="${i}" onclick="planFromFridge(${i}, this.dataset.dish)" aria-label="${DAYS[i]}">${d}</button>`).join('')}
      </div>
    </article>
  `;
}

function renderFridgeDishes() {
  const dishes = fridgeDishes();
  const ready = dishes.filter((d) => d.hasMain);
  const others = dishes.filter((d) => !d.hasMain);
  document.getElementById('fridge-dishes').innerHTML = `
    ${ready.length ? `${says('hungry', 'Touchez un jour pour y mettre le plat.')}${ready.map(renderFridgeDish).join('')}` : ''}
    ${!others.length ? '' : fridgeShowAll ? `
      <h3 class="block-title">Il manque l’ingrédient principal</h3>
      ${others.map(renderFridgeDish).join('')}
    ` : `<button type="button" class="btn btn-full btn-wrap" onclick="fridgeShowAll=true;renderFridgeDishes()">${others.length} autre${others.length > 1 ? 's' : ''}, sans l’ingrédient principal</button>`}
  `;
  renderFridgeWeek();
}

// Toucher le jour pose le plat ; le toucher encore le retire
function planFromFridge(dayIdx, recipeId) {
  planRecipe(dayIdx, state.weeklyPlan[dayIdx] === recipeId ? REST_ID : recipeId);
}

function leaveFridgeDishes(tab) {
  closeModal('modal-fridge');
  state.fridgeOpen = false;
  switchTab(tab);
}

function autoProposeWeek() {
  // Dîners de semaine : ni desserts, ni accompagnements, ni plats de plus d'une heure
  const pool = allRecipes().filter((r) => !r.course && (r.totalTimeMin || 0) <= 60)
    .map((r) => ({ id: r.id, used: fridgeUsed(r), bonus: (r.isFavorite ? 0.3 : 0) + Math.random() * 0.25 }));
  if (!pool.length) return;
  const previous = [...state.weeklyPlan];
  const times = {}; // un ingrédient déjà pris compte moins, pour vider tout le frigo et varier
  const score = (r) => r.bonus + r.used.reduce((sum, k) => sum + (isStaple(k) ? 0.15 : 1) * 0.5 ** (times[k] || 0), 0);
  const rest = [...pool];
  let withFridge = 0;
  for (let i = 0; i < 5; i++) {
    if (!rest.length) rest.push(...pool);
    rest.sort((a, b) => score(b) - score(a));
    const best = rest.shift();
    if (best.used.some((k) => !isStaple(k))) withFridge++;
    best.used.forEach((k) => { times[k] = (times[k] || 0) + 1; });
    state.weeklyPlan[i] = best.id;
  }
  saveState();
  renderWeek();
  document.querySelector('.week-grid').scrollIntoView({ block: 'start' });
  updateCoursesBadges();
  const message = !state.fridgeSelected.length ? 'Menu proposé de lundi à vendredi'
    : withFridge ? `${withFridge} dîner${withFridge > 1 ? 's' : ''} sur 5 avec votre frigo` : 'Aucun plat rapide avec ce frigo : voici d’autres idées';
  showToast(message, {
    label: 'Annuler',
    run: () => {
      state.weeklyPlan = previous;
      saveState();
      renderActiveTab();
      updateCoursesBadges();
    }
  });
}

function shareWeeklyMenu() {
  const lines = ['MENU DE LA SEMAINE'];
  DAYS.forEach((d, idx) => {
    const r = getRecipeById(state.weeklyPlan[idx]);
    lines.push(`• ${d} : ${r ? `${r.title} (${timeLabel(r)}, ${peopleLabel(peopleOf(r))})` : 'Restes / Libre'}`);
  });
  shareOrCopy(lines.join('\n'), 'Menu de la semaine', 'Menu copié');
}

// Met un plat au menu d'un jour ; le message permet de revenir en arrière
function planRecipe(dayIdx, recipeId) {
  const previous = state.weeklyPlan[dayIdx];
  const apply = (id) => {
    state.weeklyPlan[dayIdx] = id;
    saveState();
    renderActiveTab();
    renderNavigation();
    if (!document.getElementById('modal-fridge').classList.contains('hidden')) renderFridgeWeek();
  };
  apply(recipeId);
  showToast(`${DAYS[dayIdx]} mis à jour`, previous === recipeId ? null : { label: 'Annuler', run: () => apply(previous) });
}

function openMealPicker(dayIdx) {
  const titleEl = document.getElementById('picker-title');
  const list = document.getElementById('picker-list');
  if (titleEl) titleEl.textContent = `Dîner du ${DAYS[dayIdx].toLowerCase()}`;
  const currentId = state.weeklyPlan[dayIdx];

  list.innerHTML = `
    <div class="picker-top">
      <input id="picker-search" type="search" class="input" placeholder="Un plat, un thème, un ingrédient…" aria-label="Rechercher un plat" oninput="filterPicker(this.value)" />
      <button type="button" class="btn" onclick="closeModal('modal-picker');openDeck(${dayIdx})">${icon('cards')}Choisir en images</button>
      <button type="button" class="btn ${currentId === REST_ID ? 'btn-primary' : ''}" onclick="setDayRecipe(${dayIdx}, '${REST_ID}')">Restes / Libre</button>
    </div>
    ${groupByTheme(allRecipes()).map((g) => `
      <section class="picker-group">
        <h4 class="theme-title">${escapeHtml(g.theme)}</h4>
        <div class="picker-grid">
          ${g.recipes.map((r) => `
            <button type="button" data-search="${escapeHtml(searchText(`${r.title} ${r.themes.join(' ')} ${r.ingredients.map((x) => x.name).join(' ')}`))}"
              class="picker-item ${currentId === r.id ? 'selected' : ''}" onclick="setDayRecipe(${dayIdx}, '${escapeAttr(r.id)}')">
              <span class="picker-thumb">${renderPhoto(r)}</span>
              <span class="picker-name">${escapeHtml(r.title)}</span>
              <span class="muted tabular">${timeLabel(r)}</span>
            </button>
          `).join('')}
        </div>
      </section>
    `).join('')}
  `;
  openModal('modal-picker');
}

function filterPicker(value) {
  const q = searchText(value.trim());
  document.querySelectorAll('#picker-list .picker-group').forEach((group) => {
    let visible = 0;
    group.querySelectorAll('.picker-item').forEach((el) => {
      const match = el.dataset.search.includes(q);
      el.classList.toggle('hidden', !match);
      if (match) visible++;
    });
    group.classList.toggle('hidden', !visible);
  });
}

function setDayRecipe(dayIdx, recipeId) {
  closeModal('modal-picker');
  planRecipe(dayIdx, recipeId);
}

// Même nombre de personnes pour tous les plats
function renderPeopleSelect() {
  return `
    <label class="people-all">
      <span>Tous les plats pour</span>
      <select id="people-all" class="select" onchange="setDefaultPeople(this.value)">
        <option value="">Quantités d’origine</option>
        ${Array.from({ length: MAX_PEOPLE }, (_, i) => `<option value="${i + 1}" ${state.defaultPeople && clampPeople(state.defaultPeople) === i + 1 ? 'selected' : ''}>${peopleLabel(i + 1)}</option>`).join('')}
      </select>
    </label>
  `;
}

function renderWeek() {
  const el = document.getElementById('tab-week');
  const todayIdx = getTodayIndex();

  el.innerHTML = `
    <div class="page-head">
      <h2 class="page-title">La semaine${jp('献立')}</h2>
      <div class="row">
        <button type="button" class="btn" aria-expanded="${state.fridgeOpen}" onclick="toggleFridge()">
          ${icon('fridge')}${state.fridgeOpen ? 'Fermer le frigo' : 'Selon mon frigo'}
        </button>
        <button type="button" class="icon-btn" onclick="shareWeeklyMenu()" aria-label="Partager le menu" title="Partager le menu">${icon('share')}</button>
      </div>
    </div>

    ${renderPeopleSelect()}

    ${state.fridgeOpen ? renderFridgePanel() : ''}

    <div class="week-grid">
      ${DAYS.map((day, idx) => {
        const r = getRecipeById(state.weeklyPlan[idx]);
        const isToday = idx === todayIdx;
        // Deux cases par bande, séparées par une coupe en biais
        const side = isToday ? '' : ((idx - (idx > todayIdx ? 1 : 0)) % 2 ? 'cut-right' : 'cut-left');
        const used = r && state.fridgeOpen ? fridgeUsed(r) : [];
        return `
          <article class="week-card ${isToday ? 'is-today' : side} ${r ? '' : 'is-free'}">
            <button type="button" class="week-photo" onclick="${r ? `openRecipeDetail('${escapeAttr(r.id)}')` : `openMealPicker(${idx})`}">
              ${r ? renderPhoto(r, { large: isToday }) : `<span class="free-panel">${mascot('sleep', 104)}</span>`}
              <span class="week-day">${day}${isToday ? ', aujourd’hui' : ''}</span>
            </button>
            <div class="week-foot">
              <div class="week-title">${r ? escapeHtml(r.title) : 'Restes / Libre'}</div>
              ${r ? `<div class="muted tabular">${timeLabel(r)} · ${peopleOf(r)} pers.</div>` : ''}
              ${used.length ? `<div class="from-fridge">${icon('fridge', 15)}${escapeHtml(used.join(', '))}</div>` : ''}
              <button type="button" class="btn btn-sm" onclick="openMealPicker(${idx})">${r ? 'Changer' : 'Choisir'}</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>

    <button type="button" class="btn btn-lg btn-full" onclick="switchTab('courses')">${icon('basket')}Voir la liste de courses</button>
  `;
  if (state.fridgeOpen) renderFridgeItems();
}

/* ================= TAB 3 : RECETTES (RECHERCHE SANS PERTE DE FOCUS) ================= */
function getFilteredRecipes() {
  const q = searchText(state.recipeSearch.trim());
  return allRecipes().filter((r) => {
    if (q) {
      const hay = searchText(`${r.title} ${r.themes.join(' ')} ${r.ingredients.map((i) => i.name).join(' ')}`);
      if (!hay.includes(q)) return false;
    }
    if (state.recipeTheme === NO_THEME && r.themes.length) return false;
    if (THEMES.includes(state.recipeTheme) && !r.themes.includes(state.recipeTheme)) return false;
    if (state.recipeFilter === 'fast' && (r.totalTimeMin || r.activeTimeMin) > 25) return false;
    if (state.recipeFilter === 'both' && r.devices.length < 2) return false;
    if (state.recipeFilter === 'tm6' && !(r.devices.length === 1 && r.devices[0] === 'TM6')) return false;
    if (state.recipeFilter === 'ninja' && !(r.devices.length === 1 && r.devices[0] === 'OL750EU')) return false;
    if (state.recipeFilter === 'fav' && !r.isFavorite) return false;
    return true;
  });
}

function renderRecipesGridOnly() {
  const grid = document.getElementById('recipes-grid');
  const countEl = document.getElementById('recipes-count');
  const filtered = getFilteredRecipes();
  if (countEl) countEl.textContent = `${filtered.length} recette${filtered.length > 1 ? 's' : ''}`;
  if (!grid) return;

  if (!filtered.length) {
    grid.innerHTML = `
      <div class="empty-note">
        ${mascot('cold', 110)}
        <p>Aucune recette ne correspond.</p>
        <button type="button" class="btn" onclick="clearRecipeFilters()">Tout afficher</button>
      </div>`;
    return;
  }

  // Sans recherche ni filtre : une rangée de photos par thème. Sinon, une grille.
  const browsing = state.recipeTheme === 'all' && state.recipeFilter === 'all' && !state.recipeSearch.trim();
  grid.innerHTML = browsing
    ? groupByTheme(filtered).map((g) => `
      <section class="theme-row">
        <div class="theme-head">
          <h3 class="theme-title">${escapeHtml(g.theme)} <span class="muted tabular">${g.recipes.length}</span></h3>
          <button type="button" class="btn-link" data-theme="${escapeHtml(g.theme)}" onclick="setRecipeTheme(this.dataset.theme)">Tout voir</button>
        </div>
        <div class="photo-rail">${g.recipes.map(renderRecipeCard).join('')}</div>
      </section>
    `).join('')
    : `<div class="photo-grid">${filtered.map(renderRecipeCard).join('')}</div>`;
}

function renderRecipeCard(r) {
  return `
    <article class="recipe-card">
      <button type="button" class="recipe-open" onclick="openRecipeDetail('${escapeAttr(r.id)}')">
        <span class="recipe-photo">${renderPhoto(r)}</span>
        <span class="recipe-card-title">${escapeHtml(r.title)}</span>
        <span class="recipe-meta"><span class="tabular">${timeLabel(r)}</span>${deviceTags(r)}</span>
      </button>
      <button type="button" class="fav-btn ${r.isFavorite ? 'active' : ''}" onclick="toggleFavorite('${escapeAttr(r.id)}', this)" aria-pressed="${r.isFavorite}" aria-label="Favori : ${escapeHtml(r.title)}">${r.isFavorite ? '♥' : '♡'}</button>
    </article>
  `;
}

function setRecipeTheme(theme) {
  state.recipeTheme = theme;
  saveState();
  renderRecipes();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function setRecipeFilter(filter) {
  state.recipeFilter = filter;
  saveState();
  document.querySelectorAll('#recipe-filter-pills .pill').forEach((p) => p.classList.toggle('active', p.dataset.filter === filter));
  renderRecipesGridOnly();
}

function clearRecipeFilters() {
  state.recipeSearch = '';
  state.recipeFilter = 'all';
  setRecipeTheme('all');
}

function toggleFavorite(id, btn) {
  const r = getRecipeById(id);
  if (!r) return;
  const nowFavorite = !r.isFavorite;
  state.favoriteOverrides[id] = nowFavorite;
  saveState();
  if (state.recipeFilter === 'fav') {
    renderRecipesGridOnly();
  } else if (btn) {
    // Ne pas reconstruire la page : les rangées reviendraient au début
    btn.classList.toggle('active', nowFavorite);
    btn.setAttribute('aria-pressed', String(nowFavorite));
    btn.textContent = nowFavorite ? '♥' : '♡';
  }
}

function renderRecipes() {
  const el = document.getElementById('tab-recipes');
  const filters = [
    { k: 'all', label: 'Toutes' },
    { k: 'fast', label: '≤ 25 min' },
    { k: 'fav', label: '♥ Favoris' },
    { k: 'both', label: 'TM6 + Ninja' },
    { k: 'tm6', label: 'TM6 seul' },
    { k: 'ninja', label: 'Ninja seul' }
  ];
  const recipes = allRecipes();
  const themes = ['all', ...(recipes.some((r) => !r.themes.length) ? [NO_THEME] : []), ...THEMES.filter((t) => recipes.some((r) => r.themes.includes(t)))];
  if (!themes.includes(state.recipeTheme)) state.recipeTheme = 'all';
  const bubblePhoto = (t) => recipes.find((r) => r.image && (t === 'all' || (t === NO_THEME ? !r.themes.length : r.themes.includes(t) && (mainTheme(r) === t || t === 'Végétarien'))));

  el.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">Recettes${jp('料理')}</h2>
        <p class="page-sub" id="recipes-count"></p>
      </div>
      <button type="button" class="btn" onclick="openRecipeEditor(null)">+ Ajouter</button>
    </div>

    <input id="recipe-search-input" type="search" class="input input-search" value="${escapeHtml(state.recipeSearch)}"
      oninput="state.recipeSearch=this.value;renderRecipesGridOnly();" aria-label="Rechercher une recette"
      placeholder="Un plat ou un ingrédient…" />

    <div class="theme-bubbles" id="recipe-theme-pills" aria-label="Thèmes">
      ${themes.map((t) => `
        <button type="button" class="theme-bubble ${state.recipeTheme === t ? 'active' : ''}" data-theme="${escapeHtml(t)}"
          onclick="setRecipeTheme(this.dataset.theme)" aria-pressed="${state.recipeTheme === t}">
          <span class="bubble-photo">${t === 'all' ? icon('book', 26) : renderPhoto(bubblePhoto(t) || null)}</span>
          <span class="bubble-name">${t === 'all' ? 'Tout' : escapeHtml(t)}</span>
        </button>
      `).join('')}
    </div>
    <div class="scroll-pills" id="recipe-filter-pills" aria-label="Filtres">
      ${filters.map((f) => `
        <button type="button" class="pill ${state.recipeFilter === f.k ? 'active' : ''}" data-filter="${f.k}" onclick="setRecipeFilter('${f.k}')">${f.label}</button>
      `).join('')}
    </div>

    <div id="recipes-grid"></div>
  `;

  const activeBubble = el.querySelector('.theme-bubble.active');
  if (activeBubble) activeBubble.parentElement.scrollLeft = activeBubble.offsetLeft - 60;
  renderRecipesGridOnly();
}

/* ================= FICHE RECETTE ================= */
let detailId = null;

function openRecipeDetail(id) {
  if (!getRecipeById(id)) return;
  detailId = id;
  renderRecipeDetailBody();
  openModal('modal-recipe-detail');
}

function renderRecipeDetailBody() {
  const r = getRecipeById(detailId);
  if (!r) return;
  const k = peopleScale(r);
  document.getElementById('detail-title').textContent = r.title;

  const isUser = isUserRecipe(r.id);
  const hasOverride = !!state.recipeOverrides[r.id];

  document.getElementById('recipe-detail-body').innerHTML = `
    <div class="detail-photo">${renderPhoto(r, { large: true })}</div>
    <div class="detail-intro">
      <p class="caption">${escapeHtml(mainTheme(r))}</p>
      <h2 class="hero-title">${escapeHtml(r.title)}</h2>
      <p class="hero-meta">${icon('clock', 17)}<span class="tabular">${timeLabel(r)}</span>${deviceTags(r)}</p>
      ${renderPeopleStepper(r, 'detail')}
      <button type="button" class="btn btn-go btn-full" onclick="cookRecipeNow('${escapeAttr(r.id)}')">${icon('play', 22)}Cuisiner maintenant</button>
      <div class="plan-days">
        <span class="muted">Mettre au menu :</span>
        <div class="plan-days-row">
          ${DAYS_SHORT.map((d, i) => `<button type="button" class="pill ${state.weeklyPlan[i] === r.id ? 'active' : ''}" onclick="planFromDetail(${i}, '${escapeAttr(r.id)}', this)" aria-label="${DAYS[i]}" aria-pressed="${state.weeklyPlan[i] === r.id}">${d}</button>`).join('')}
        </div>
      </div>
    </div>

    ${r.defrostTip ? says('cold', scaleText(r.defrostTip, k), 'says-cold') : ''}

    <section>
      <h3 class="block-title">Ingrédients pour ${peopleLabel(peopleOf(r))}</h3>
      ${renderPeopleNote(r)}
      <div class="ing-columns">
        ${r.ingredients.map((ing) => `
          <div class="ing-row">
            <span class="ing-name">${escapeHtml(ing.name)}</span>
            <span class="ing-qty">${escapeHtml(scaledQtyText(ing.qty, ing.unit, k, ing.name))}</span>
          </div>
        `).join('')}
      </div>
    </section>

    <section>
      <h3 class="block-title">Les étapes</h3>
      <ol class="overview">
        ${scaledSteps(r).map((s) => `
          <li class="overview-step">
            <h4>${escapeHtml(s.title)}</h4>
            ${(s.bullets || []).map((b) => `<p>${escapeHtml(b)}</p>`).join('')}
            ${(s.tm6 || s.ninja) ? `
              <div class="row-wrap">
                ${s.tm6 ? `<span class="tag tag-tm6 tabular">TM6 : ${escapeHtml(s.tm6.time)} · ${escapeHtml(s.tm6.temp)} · ${escapeHtml(s.tm6.speed)}${s.tm6.reverse ? ' ↺' : ''}</span>` : ''}
                ${s.ninja ? `<span class="tag tag-ninja tabular">Ninja : ${escapeHtml(s.ninja.program)} · ${escapeHtml(s.ninja.tempOrPressure)} · ${escapeHtml(s.ninja.time)}</span>` : ''}
              </div>
            ` : ''}
          </li>
        `).join('')}
      </ol>
    </section>

    <div class="detail-tools">
      <button type="button" class="btn btn-sm" onclick="closeModal('modal-recipe-detail');openRecipeEditor('${escapeAttr(r.id)}');">Modifier</button>
      <button type="button" class="btn btn-sm" onclick="duplicateRecipe('${escapeAttr(r.id)}')">Dupliquer</button>
      ${isUser
        ? `<button type="button" class="btn btn-sm btn-danger" onclick="deleteUserRecipe('${escapeAttr(r.id)}')">Supprimer</button>`
        : (hasOverride ? `<button type="button" class="btn btn-sm" onclick="resetRecipeOverride('${escapeAttr(r.id)}')">Rétablir l’original</button>` : '')
      }
    </div>

  `;
}

// Cuisiner un plat ne change pas le menu de la semaine
function cookRecipeNow(id) {
  openLayers().forEach((m) => closeModal(m.id));
  startCooking(id);
}

function planFromDetail(dayIdx, recipeId, btn) {
  planRecipe(dayIdx, state.weeklyPlan[dayIdx] === recipeId ? REST_ID : recipeId);
  const planned = state.weeklyPlan[dayIdx] === recipeId;
  btn.classList.toggle('active', planned);
  btn.setAttribute('aria-pressed', String(planned));
}

function duplicateRecipe(id) {
  const r = getRecipeById(id);
  if (!r) return;
  const copy = deepClone(r);
  copy.id = `u_${Date.now()}`;
  copy.title = `${r.title} (copie)`;
  copy.isFavorite = false;
  state.userRecipes.unshift(copy);
  saveState();
  closeModal('modal-recipe-detail');
  renderActiveTab();
  showToast('Recette dupliquée');
}

function deleteUserRecipe(id) {
  if (!confirm('Supprimer cette recette ?')) return;
  state.userRecipes = state.userRecipes.filter((r) => r.id !== id);
  state.weeklyPlan = state.weeklyPlan.map((wid) => (wid === id ? REST_ID : wid));
  saveState();
  closeModal('modal-recipe-detail');
  renderActiveTab();
  updateCoursesBadges();
  showToast('Recette supprimée');
}

function resetRecipeOverride(id) {
  delete state.recipeOverrides[id];
  saveState();
  closeModal('modal-recipe-detail');
  renderActiveTab();
  updateCoursesBadges();
  showToast('Recette d’origine rétablie');
}

/* ================= RECIPE EDITOR (FORMULAIRE STRUCTURÉ) ================= */
function openRecipeEditor(id) {
  const existing = id ? getRecipeById(id) : null;
  editorEditingId = existing ? existing.id : null;

  if (existing) {
    editorDraft = deepClone(existing);
  } else {
    editorDraft = {
      title: '',
      activeTimeMin: 20,
      totalTimeMin: 25,
      devices: ['TM6', 'OL750EU'],
      image: '',
      defrostTip: '',
      themes: [],
      ingredients: [{ name: '', qty: '', unit: 'g' }],
      steps: [{ title: 'Préparation', bullets: [''], tm6: null, ninja: null }]
    };
  }

  document.getElementById('editor-kicker').textContent = existing ? 'Modification' : 'Nouvelle fiche';
  document.getElementById('editor-title').textContent = existing ? existing.title : 'Ajouter une recette';
  renderRecipeEditorBody();
  openModal('modal-recipe-editor');
}

function syncEditorHeaderFields() {
  if (!editorDraft) return;
  const title = document.getElementById('ed-title');
  const active = document.getElementById('ed-active');
  const people = document.getElementById('ed-people');
  const defrost = document.getElementById('ed-defrost');
  const theme = document.getElementById('ed-theme');
  const hasTm6 = document.getElementById('ed-dev-tm6');
  const hasNinja = document.getElementById('ed-dev-ninja');

  if (title) editorDraft.title = title.value;
  if (active) {
    editorDraft.activeTimeMin = Math.max(1, parseInt(active.value, 10) || 20);
    editorDraft.totalTimeMin = Math.max(editorDraft.activeTimeMin, editorDraft.totalTimeMin || editorDraft.activeTimeMin);
  }
  if (people) editorDraft.people = Math.min(20, basePeople({ people: people.value }));
  if (defrost) editorDraft.defrostTip = defrost.value;
  if (theme) {
    // Garder les thèmes secondaires, seul le thème principal est modifiable
    const others = (editorDraft.themes || []).slice(1).filter((t) => t !== theme.value);
    editorDraft.themes = theme.value ? [theme.value, ...others] : [];
  }
  if (hasTm6 || hasNinja) {
    const devs = [];
    if (hasTm6?.checked) devs.push('TM6');
    if (hasNinja?.checked) devs.push('OL750EU');
    editorDraft.devices = devs.length ? devs : ['TM6'];
  }
}

// La photo est réduite avant d'être gardée sur l'appareil (environ 60 Ko)
async function edSetPhoto(file) {
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const width = 800;
    const height = 600;
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(
      bitmap,
      (width - bitmap.width * scale) / 2, (height - bitmap.height * scale) / 2,
      bitmap.width * scale, bitmap.height * scale
    );
    syncEditorHeaderFields();
    editorDraft.image = canvas.toDataURL('image/jpeg', 0.7);
    renderRecipeEditorBody();
  } catch (e) {
    showToast('Cette photo ne peut pas être lue');
  }
}

function edRemovePhoto() {
  syncEditorHeaderFields();
  // Une recette de l'appli retrouve sa photo d'origine
  const base = baseRecipes.find((r) => r.id === editorEditingId);
  editorDraft.image = base && base.image !== editorDraft.image ? base.image : '';
  renderRecipeEditorBody();
}

function edAddIng() {
  syncEditorHeaderFields();
  editorDraft.ingredients.push({ name: '', qty: '', unit: 'g' });
  renderRecipeEditorBody();
}

function edRemoveIng(idx) {
  syncEditorHeaderFields();
  editorDraft.ingredients.splice(idx, 1);
  if (!editorDraft.ingredients.length) {
    editorDraft.ingredients.push({ name: '', qty: '', unit: 'g' });
  }
  renderRecipeEditorBody();
}

function edAddStep() {
  syncEditorHeaderFields();
  editorDraft.steps.push({ title: '', bullets: [''], tm6: null, ninja: null });
  renderRecipeEditorBody();
}

function edRemoveStep(idx) {
  syncEditorHeaderFields();
  editorDraft.steps.splice(idx, 1);
  if (!editorDraft.steps.length) {
    editorDraft.steps.push({ title: 'Préparation', bullets: [''], tm6: null, ninja: null });
  }
  renderRecipeEditorBody();
}

function edToggleStepDevice(idx, dev) {
  syncEditorHeaderFields();
  const s = editorDraft.steps[idx];
  if (!s) return;
  if (dev === 'tm6') {
    s.tm6 = s.tm6 ? null : { time: '15 min', temp: '100 °C', speed: 'V1', reverse: false, ingredient: '', timerSec: 900, checklist: ['Wi-Fi du TM6 coupé', 'Couvercle fermé + gobelet doseur'] };
  } else {
    s.ninja = s.ninja ? null : { slider: 'right', program: 'Frire sans huile', tempOrPressure: '190 °C', time: '15 min', accessory: 'Cuve 7,5 L + panier Crousti 4,7 L', liquid: 'Aucun liquide', releaseOrWait: '', timerSec: 900, checklist: ['Position du curseur SmartLid vérifiée', 'Bouchon de la thermosonde remis'] };
  }
  renderRecipeEditorBody();
}

function parseMinutesToSec(str) {
  const txt = String(str || '').trim().toLowerCase();
  if (/^\d+$/.test(txt)) return parseInt(txt, 10) * 60;
  const hours = txt.match(/(\d+)\s*h(?:eures?)?\s*(\d+)?/);
  const min = txt.match(/(\d+)\s*min(?:utes?)?\s*(?:(\d+)\s*$)?/);
  const sec = txt.match(/(\d+)\s*s(?:ec|econdes?)?\b/);
  let total = 0;
  if (hours) total += parseInt(hours[1], 10) * 3600;
  if (min) total += parseInt(min[1], 10) * 60;
  else if (hours && hours[2]) total += parseInt(hours[2], 10) * 60;
  if (sec) total += parseInt(sec[1], 10);
  else if (min && min[2]) total += parseInt(min[2], 10);
  return total;
}

function renderRecipeEditorBody() {
  const body = document.getElementById('recipe-editor-body');
  if (!body || !editorDraft) return;
  const d = editorDraft;

  body.innerHTML = `
    <div>
      <label class="field-label">Nom du plat</label>
      <input id="ed-title" class="input" type="text" value="${escapeHtml(d.title)}" placeholder="Ex : Filet mignon & carottes" />
    </div>

    <div class="form-grid-2">
      <div>
        <label class="field-label" for="ed-people">Quantités pour (personnes)</label>
        <input id="ed-people" class="input tabular" type="number" min="1" max="20" value="${basePeople(d)}" />
      </div>
      <div>
        <label class="field-label">Temps actif (min)</label>
        <input id="ed-active" class="input tabular" type="number" min="5" max="180" value="${escapeHtml(d.activeTimeMin || 20)}" />
      </div>
      <div>
        <label class="field-label">Appareils</label>
        <div class="row" style="height:40px;gap:16px;">
          <label class="row" style="gap:6px;cursor:pointer;">
            <input id="ed-dev-tm6" type="checkbox" ${d.devices.includes('TM6') ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--tm6);" />
            <span style="font-weight:600;color:var(--tm6);">TM6</span>
          </label>
          <label class="row" style="gap:6px;cursor:pointer;">
            <input id="ed-dev-ninja" type="checkbox" ${d.devices.includes('OL750EU') ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--ninja);" />
            <span style="font-weight:600;color:var(--ninja);">Ninja</span>
          </label>
        </div>
      </div>
    </div>

    <div class="form-grid-2">
      <div>
        <label class="field-label">Décongélation / anticipation (optionnel)</label>
        <input id="ed-defrost" class="input" type="text" value="${escapeHtml(d.defrostTip || '')}" placeholder="Ex : Sortir le poulet ce matin" />
      </div>
      <div>
        <label class="field-label">Thème</label>
        <select id="ed-theme" class="select">
          <option value="">${NO_THEME}</option>
          ${THEMES.map((t) => `<option value="${t}" ${(d.themes || [])[0] === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
      </div>
    </div>

    <div>
      <span class="field-label">Photo du plat</span>
      <div class="editor-photo">
        <span class="editor-photo-view">${renderPhoto(d)}</span>
        <label class="btn btn-sm">Prendre ou choisir une photo
          <input id="ed-photo-file" type="file" accept="image/*" class="visually-hidden" onchange="edSetPhoto(this.files[0])" />
        </label>
        ${d.image ? '<button type="button" class="btn btn-sm" onclick="edRemovePhoto()">Retirer</button>' : ''}
      </div>
    </div>

    <div class="editor-section">
      <div class="row-between">
        <strong style="font-size:0.95rem;">Ingrédients</strong>
        <button type="button" class="btn btn-sm" onclick="edAddIng()">+ Ligne</button>
      </div>
      ${d.ingredients.map((ing, i) => `
        <div class="editor-ing-row">
          <input class="input" type="text" placeholder="Ingrédient" value="${escapeHtml(ing.name || '')}"
            oninput="editorDraft.ingredients[${i}].name=this.value" />
          <input class="input tabular" type="number" step="any" placeholder="Qté" value="${escapeHtml(ing.qty ?? '')}"
            oninput="editorDraft.ingredients[${i}].qty=this.value" />
          <select class="select" onchange="editorDraft.ingredients[${i}].unit=this.value">
            ${(UNITS.includes(ing.unit || 'g') ? UNITS : [...UNITS, ing.unit]).map((u) => `<option value="${escapeHtml(u)}" ${(ing.unit || 'g') === u ? 'selected' : ''}>${escapeHtml(u)}</option>`).join('')}
          </select>
          <button type="button" class="icon-btn danger" onclick="edRemoveIng(${i})" aria-label="Retirer">✕</button>
        </div>
      `).join('')}
    </div>

    <div class="editor-section">
      <div class="row-between">
        <strong style="font-size:0.95rem;">Étapes</strong>
        <button type="button" class="btn btn-sm" onclick="edAddStep()">+ Étape</button>
      </div>
      ${d.steps.map((s, idx) => `
        <div class="editor-step-card">
          <div class="row-between">
            <strong style="font-size:0.84rem;color:var(--text-muted);">Étape ${idx + 1}</strong>
            <div class="row" style="gap:6px;">
              <button type="button" class="btn btn-sm ${s.tm6 ? 'btn-tm6' : ''}" onclick="edToggleStepDevice(${idx}, 'tm6')">TM6</button>
              <button type="button" class="btn btn-sm ${s.ninja ? 'btn-ninja' : ''}" onclick="edToggleStepDevice(${idx}, 'ninja')">Ninja</button>
              <button type="button" class="icon-btn danger" onclick="edRemoveStep(${idx})" aria-label="Supprimer l'étape">✕</button>
            </div>
          </div>
          <input class="input" type="text" placeholder="Titre de l’étape" value="${escapeHtml(s.title || '')}"
            oninput="editorDraft.steps[${idx}].title=this.value" />
          <textarea class="textarea" placeholder="Consignes (1 action par ligne)"
            oninput="editorDraft.steps[${idx}].bullets=this.value.split('\\n')">${escapeHtml((s.bullets || []).join('\n'))}</textarea>

          ${s.tm6 ? `
            <div class="device-card tm6" style="padding:10px;gap:8px;">
              <strong style="font-size:0.78rem;color:var(--tm6);">Réglages TM6</strong>
              <div class="form-grid-2" style="gap:8px;">
                <input class="input" type="text" placeholder="Temps (ex: 15 min)" value="${escapeHtml(s.tm6.time || '')}"
                  oninput="editorDraft.steps[${idx}].tm6.time=this.value;editorDraft.steps[${idx}].tm6.timerSec=parseMinutesToSec(this.value);" />
                <input class="input" type="text" placeholder="Temp. (ex: 100 °C)" value="${escapeHtml(s.tm6.temp || '')}"
                  oninput="editorDraft.steps[${idx}].tm6.temp=this.value" />
                <input class="input" type="text" placeholder="Vitesse (ex: V1)" value="${escapeHtml(s.tm6.speed || '')}"
                  oninput="editorDraft.steps[${idx}].tm6.speed=this.value" />
                <label class="row" style="gap:6px;font-size:0.84rem;cursor:pointer;">
                  <input type="checkbox" ${s.tm6.reverse ? 'checked' : ''} onchange="editorDraft.steps[${idx}].tm6.reverse=this.checked" style="width:18px;height:18px;accent-color:var(--tm6);" />
                  Sens inverse (↺)
                </label>
              </div>
            </div>
          ` : ''}

          ${s.ninja ? `
            <div class="device-card ninja" style="padding:10px;gap:8px;">
              <strong style="font-size:0.78rem;color:var(--ninja);">Réglages Ninja OL750EU</strong>
              <div class="form-grid-2" style="gap:8px;">
                <select class="select" onchange="editorDraft.steps[${idx}].ninja.slider=this.value">
                  <option value="right" ${s.ninja.slider === 'right' ? 'selected' : ''}>Curseur Droite (Air Fry)</option>
                  <option value="center" ${s.ninja.slider === 'center' ? 'selected' : ''}>Curseur Centre (Combi-vapeur)</option>
                  <option value="left" ${s.ninja.slider === 'left' ? 'selected' : ''}>Curseur Gauche (Autocuiseur)</option>
                </select>
                <input class="input" type="text" placeholder="Programme (ex: Air Fry)" value="${escapeHtml(s.ninja.program || '')}"
                  oninput="editorDraft.steps[${idx}].ninja.program=this.value" />
                <input class="input" type="text" placeholder="Temp. / Pression (ex: 190 °C)" value="${escapeHtml(s.ninja.tempOrPressure || '')}"
                  oninput="editorDraft.steps[${idx}].ninja.tempOrPressure=this.value" />
                <input class="input" type="text" placeholder="Temps (ex: 12 min)" value="${escapeHtml(s.ninja.time || '')}"
                  oninput="editorDraft.steps[${idx}].ninja.time=this.value;editorDraft.steps[${idx}].ninja.timerSec=parseMinutesToSec(this.value);" />
              </div>
              <input class="input" type="text" placeholder="Attente / ouverture (optionnel)" value="${escapeHtml(s.ninja.releaseOrWait || '')}"
                oninput="editorDraft.steps[${idx}].ninja.releaseOrWait=this.value" />
            </div>
          ` : ''}
        </div>
      `).join('')}
    </div>

    <div class="row-between" style="padding-top:8px;">
      <button type="button" class="btn" onclick="closeModal('modal-recipe-editor')">Annuler</button>
      <button type="button" class="btn btn-primary" onclick="saveRecipeFromEditor()">Enregistrer</button>
    </div>
  `;
}

function saveRecipeFromEditor() {
  syncEditorHeaderFields();
  const title = (editorDraft.title || '').trim();
  if (!title) {
    showToast('Ajoutez un nom de plat');
    return;
  }

  const cleanIngredients = editorDraft.ingredients
    .filter((i) => (i.name || '').trim())
    .map((i) => ({
      name: i.name.trim(),
      qty: Number(i.qty) || '', // sans quantité : « sel », « poivre »…
      unit: i.unit || 'u'
    }));

  const cleanSteps = editorDraft.steps
    .map((s) => ({
      ...s,
      title: (s.title || '').trim(),
      bullets: (s.bullets || []).map((b) => String(b).trim()).filter(Boolean)
    }))
    .filter((s) => s.title || s.bullets.length || s.tm6 || s.ninja)
    .map((s) => ({ ...s, title: s.title || 'Étape' }));

  const payload = {
    title,
    activeTimeMin: editorDraft.activeTimeMin || 20,
    totalTimeMin: editorDraft.totalTimeMin || editorDraft.activeTimeMin || 20,
    people: basePeople(editorDraft),
    servings: yieldLabel({ ...editorDraft, id: '' }) ? editorDraft.servings : peopleLabel(basePeople(editorDraft)),
    devices: editorDraft.devices.length ? editorDraft.devices : ['TM6'],
    image: (editorDraft.image || '').trim(),
    defrostTip: (editorDraft.defrostTip || '').trim(),
    themes: editorDraft.themes || [],
    ingredients: cleanIngredients.length ? cleanIngredients : [{ name: 'Ingrédient principal', qty: 1, unit: 'u' }],
    steps: cleanSteps.length ? cleanSteps : [{ title: 'Préparation', bullets: ['Préparer et cuire.'] }]
  };

  if (editorEditingId) {
    if (isUserRecipe(editorEditingId)) {
      const idx = state.userRecipes.findIndex((r) => r.id === editorEditingId);
      if (idx >= 0) state.userRecipes[idx] = { ...state.userRecipes[idx], ...payload };
    } else {
      state.recipeOverrides[editorEditingId] = payload;
    }
    showToast('Recette modifiée');
  } else {
    state.userRecipes.unshift({
      id: `u_${Date.now()}`,
      source: 'Maison',
      isFavorite: false,
      ...payload
    });
    showToast('Recette ajoutée');
  }

  saveState();
  closeModal('modal-recipe-editor');
  renderActiveTab();
  updateCoursesBadges();
}

/* ================= TAB 4 : COURSES ================= */
function normalizeNameKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/s\b/g, '');
}

// Déjà acheté, et en quantité suffisante pour le menu actuel
// Déjà au frigo : coché d'office, sauf si on l'a décoché à la main
function isInFridge(item) {
  return !item.isExtra && !state.fridgeUnchecked[item.key] && !!fridgeMatch(item.name, true);
}

function isCourseChecked(item) {
  if (isInFridge(item)) return true;
  const bought = state.checkedIngredients[item.key];
  if (typeof bought === 'number') return item.qty <= bought + 0.001;
  return !!bought;
}

// « 2 paquets » → 2 + paquets ; « 1,5 » → 1.5 ; « 500g » → 500 + g
function parseQtyInput(str) {
  const txt = String(str || '').trim();
  if (!txt) return { qty: 1, unit: 'u' };
  const m = txt.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
  if (!m) return { qty: '', unit: '', note: txt };
  return { qty: Number(m[1].replace(',', '.')), unit: m[2] || 'u' };
}

function getConsolidatedGroceries() {
  const map = new Map();

  state.weeklyPlan.forEach((rid, dayIdx) => {
    const r = getRecipeById(rid);
    if (!r) return;
    const k = peopleScale(r);
    r.ingredients.forEach((ing) => {
      const unitRaw = (ing.unit || '').trim().toLowerCase();
      // Normalize g/kg and ml/L for merging
      let qty = (Number(ing.qty) || 0) * k; // 0 = sans quantité précisée
      let unit = ing.unit || '';
      let unitKey = unitRaw;
      if (unitRaw === 'kg') { qty *= 1000; unit = 'g'; unitKey = 'g'; }
      else if (unitRaw === 'l') { qty *= 1000; unit = 'ml'; unitKey = 'ml'; }
      else if (unitRaw === 'cl') { qty *= 10; unit = 'ml'; unitKey = 'ml'; }
      else if (unitRaw === 'pièce' || unitRaw === 'pièces') { unit = 'pièce'; unitKey = 'piece'; }

      const key = `${normalizeNameKey(ing.name)}__${unitKey}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          name: ing.name,
          qty,
          unit,
          days: [DAYS_SHORT[dayIdx]],
          recipeIds: [r.id],
          isExtra: false
        });
      } else {
        const existing = map.get(key);
        existing.qty += qty;
        if (!existing.days.includes(DAYS_SHORT[dayIdx])) existing.days.push(DAYS_SHORT[dayIdx]);
        if (!existing.recipeIds.includes(r.id)) existing.recipeIds.push(r.id);
      }
    });
  });

  state.extraCourses.forEach((ex) => {
    const extraId = ex.id || `ex_${normalizeNameKey(ex.name)}`;
    map.set(extraId, {
      key: extraId,
      extraId: ex.id,
      name: ex.note ? `${ex.name} (${ex.note})` : ex.name,
      qty: Number(ex.qty) || 0,
      unit: ex.unit || 'u',
      days: ['Ajouté'],
      recipeIds: [],
      isExtra: true
    });
  });

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

// À l'achat, on arrondit au-dessus : un demi-oignon s'achète entier
function groceryQtyText(item) {
  if (!item.qty) return '';
  if (item.isExtra) return scaledQtyText(item.qty, item.unit);
  const q = Math.round(item.qty * 1000) / 1000;
  if (['g', 'ml'].includes(item.unit)) return scaledQtyText(Number.isInteger(q) ? q : Math.ceil(q / 5) * 5, item.unit);
  if (item.unit.startsWith('c.')) return scaledQtyText(Number.isInteger(q) ? q : roundToFraction(q), item.unit);
  return scaledQtyText(Math.ceil(q), item.unit);
}

function toggleCourseCheck(key, inputEl) {
  const item = getConsolidatedGroceries().find((i) => i.key === key);
  const nowChecked = item ? !isCourseChecked(item) : false;
  if (item && !item.isExtra && fridgeMatch(item.name, true)) {
    // L'article change de liste : « à acheter » ou « déjà au frigo »
    if (nowChecked) delete state.fridgeUnchecked[key];
    else state.fridgeUnchecked[key] = true;
    delete state.checkedIngredients[key];
    saveState();
    renderCourses();
    updateCoursesBadges();
    return;
  }
  if (nowChecked) state.checkedIngredients[key] = item.qty || true;
  else delete state.checkedIngredients[key];
  saveState();
  if (inputEl) {
    const nameEl = inputEl.parentElement.querySelector('.ing-name');
    if (nameEl) nameEl.classList.toggle('done', nowChecked);
    updateCoursesProgressOnly();
    updateCoursesBadges();
  } else {
    renderCourses();
    updateCoursesBadges();
  }
}

function updateCoursesProgressOnly() {
  const items = getConsolidatedGroceries();
  const total = items.length;
  const done = items.filter((i) => isCourseChecked(i)).length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const fill = document.getElementById('courses-progress-fill');
  const label = document.getElementById('courses-progress-label');
  if (fill) fill.style.width = `${pct}%`;
  if (label) label.textContent = `${done} / ${total} cochés`;
}

function uncheckAllCourses() {
  getConsolidatedGroceries().filter(isInFridge).forEach((i) => { state.fridgeUnchecked[i.key] = true; });
  state.checkedIngredients = {};
  saveState();
  renderCourses();
  updateCoursesBadges();
  showToast('Cases décochées');
}

function clearExtraCourses() {
  if (!confirm('Supprimer tous les produits ajoutés manuellement ?')) return;
  state.extraCourses = [];
  saveState();
  renderCourses();
  updateCoursesBadges();
  showToast('Ajouts supprimés');
}

function removeExtraCourse(extraId) {
  state.extraCourses = state.extraCourses.filter((e) => e.id !== extraId);
  delete state.checkedIngredients[extraId];
  saveState();
  renderCourses();
  updateCoursesBadges();
}

function addExtraCourse() {
  const inp = document.getElementById('extra-course-name');
  const qtyInp = document.getElementById('extra-course-qty');
  const name = (inp?.value || '').trim();
  if (!name) return;
  state.extraCourses.push({
    id: `ex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    ...parseQtyInput(qtyInp?.value)
  });
  saveState();
  renderCourses();
  // Garder le clavier ouvert pour enchaîner les ajouts
  document.getElementById('extra-course-name').focus();
  updateCoursesBadges();
  showToast(`${name} ajouté`);
}

function shareGroceryList() {
  const items = getConsolidatedGroceries().filter((i) => !isCourseChecked(i));
  if (!items.length) return showToast('Tout est déjà coché');
  const lines = items.map((i) => {
    const q = groceryQtyText(i);
    return `- ${i.name}${q ? ` (${q})` : ''}`;
  });
  shareOrCopy(['LISTE DE COURSES', '', ...lines].join('\n'), 'Liste de courses', 'Liste copiée');
}

function renderCourses() {
  const el = document.getElementById('tab-courses');
  const items = getConsolidatedGroceries();
  const total = items.length;
  const done = items.filter((i) => isCourseChecked(i)).length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  const row = (item) => {
    const checked = isCourseChecked(item);
    return `
      <div class="ing-row">
        <label class="ing-check">
          <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleCourseCheck('${escapeAttr(item.key)}', this)" />
          <div style="min-width:0;">
            <div class="ing-name ${checked ? 'done' : ''}">${escapeHtml(item.name)}</div>
            <div class="ing-sub">${item.days.join(', ')}</div>
          </div>
        </label>
        <div class="row" style="gap:6px;">
          <span class="for-dishes" aria-hidden="true">${item.recipeIds.slice(0, 3).map((id) => `<span>${renderPhoto(getRecipeById(id))}</span>`).join('')}</span>
          <span class="ing-qty">${escapeHtml(groceryQtyText(item))}</span>
          ${item.isExtra && item.extraId ? `<button type="button" class="icon-btn danger" style="width:28px;height:28px;font-size:0.82rem;" onclick="removeExtraCourse('${escapeAttr(item.extraId)}')" aria-label="Supprimer">✕</button>` : ''}
        </div>
      </div>
    `;
  };
  const atHome = items.filter(isInFridge);
  const toBuy = items.filter((i) => !isInFridge(i));
  const listHtml = items.length ? `
    ${toBuy.length ? `<div class="card grocery-list">${toBuy.map(row).join('')}</div>` : says('happy', 'Tout est déjà au frigo !')}
    ${atHome.length ? `
      <section>
        <h3 class="block-title">Déjà au frigo</h3>
        <p class="muted at-home-note">Décochez ce qu’il faut quand même acheter.</p>
        <div class="card grocery-list">${atHome.map(row).join('')}</div>
      </section>
    ` : ''}
  ` : says('sleep', 'Rien à acheter : ajoutez un plat à la semaine.');

  el.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">Courses${jp('買い物')}</h2>
        <p class="page-sub tabular" id="courses-progress-label">${done} / ${total} cochés</p>
      </div>
      <button type="button" class="btn" onclick="shareGroceryList()">${icon('share')}Partager</button>
    </div>

    <div class="progress-track"><div id="courses-progress-fill" class="progress-fill" style="width:${pct}%"></div></div>

    <div class="card quick-add-card">
      <div>
        <label class="field-label">Ajouter un produit</label>
        <input id="extra-course-name" class="input" type="text" placeholder="Ex : Bananes, pain, lait…"
          onkeydown="if(event.key==='Enter') addExtraCourse();" />
      </div>
      <div>
        <label class="field-label">Qté</label>
        <input id="extra-course-qty" class="input" type="text" placeholder="1"
          onkeydown="if(event.key==='Enter') addExtraCourse();" />
      </div>
      <button type="button" class="btn btn-primary" onclick="addExtraCourse()">Ajouter</button>
    </div>

    <div class="row-between">
      ${renderPeopleSelect()}
      <div class="row-wrap">
        ${done > 0 ? `<button type="button" class="btn btn-sm" onclick="uncheckAllCourses()">Tout décocher</button>` : ''}
        ${state.extraCourses.length > 0 ? `<button type="button" class="btn btn-sm btn-danger" onclick="clearExtraCourses()">Vider ajouts</button>` : ''}
      </div>
    </div>

    ${listHtml}
  `;
}

/* ================= SETTINGS MODAL ================= */
function openSettingsModal() {
  const todayRecipe = getRecipeById(state.weeklyPlan[getTodayIndex()]);
  document.getElementById('settings-body').innerHTML = `
    <div>
      <label class="setting-row">
        <div>
          <strong style="display:block;">Mode habitué</strong>
          <span class="muted">Replie les vérifications répétitives TM6 / Ninja</span>
        </div>
        <input type="checkbox" ${state.settings.compactDevices ? 'checked' : ''}
          onchange="state.settings.compactDevices=this.checked;saveState();renderActiveTab();" />
      </label>

      <label class="setting-row">
        <div>
          <strong style="display:block;">Écran allumé auto</strong>
          <span class="muted">Empêche la veille pendant la cuisson</span>
        </div>
        <input type="checkbox" ${state.settings.autoWakeLock ? 'checked' : ''}
          onchange="setAutoWakeLock(this.checked)" />
      </label>

      <div class="setting-row" style="flex-direction:column;align-items:stretch;gap:10px;">
        <div class="row-between">
          <div>
            <strong style="display:block;">Rappel du matin (${escapeHtml(state.settings.briefTime)})</strong>
            <span class="muted">${todayRecipe ? `${escapeHtml(todayRecipe.title)} — ${escapeHtml(todayRecipe.defrostTip || 'Rien à décongeler')}` : 'Restes / Libre aujourd’hui'}</span>
          </div>
        </div>
        <div class="row-wrap">
          <button type="button" class="btn btn-sm" onclick="testLocalNotification()">Tester la notification</button>
          ${deferredInstallPrompt ? `<button type="button" class="btn btn-sm btn-primary" onclick="promptInstallPwa()">Installer l’appli</button>` : ''}
        </div>
      </div>

      <div class="setting-row">
        <div>
          <strong style="display:block;">Sauvegarde des recettes</strong>
          <span class="muted">Télécharger toutes vos fiches en JSON</span>
        </div>
        <button type="button" class="btn btn-sm" onclick="downloadRecipesJson()">Exporter</button>
      </div>

      <div class="setting-row">
        <div>
          <strong style="display:block;">Images des plats</strong>
          <span class="muted">Plats dessinés en style manga pour cette appli.</span>
        </div>
      </div>

      <div class="setting-row">
        <div>
          <strong style="display:block;color:var(--danger);">Réinitialiser</strong>
          <span class="muted">Efface vos recettes ajoutées ou modifiées, le menu et les courses</span>
        </div>
        <button type="button" class="btn btn-sm btn-danger" onclick="resetAllLocalData()">Réinitialiser</button>
      </div>
    </div>
  `;
  openModal('modal-settings');
}

async function promptInstallPwa() {
  if (!deferredInstallPrompt) {
    showToast('Menu navigateur → Installer l’application');
    return;
  }
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  openSettingsModal();
}

async function testLocalNotification() {
  if (!('Notification' in window)) return showToast('Notifications indisponibles');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return showToast('Notifications non autorisées');

  const todayIdx = getTodayIndex();
  const r = getRecipeById(state.weeklyPlan[todayIdx]);
  const title = r ? `Ce soir : ${r.title}` : 'Cuisine : rien de prévu ce soir';
  const body = r ? `${timeLabel(r)} · ${r.defrostTip || 'Rien à décongeler.'}` : 'Choisissez un plat dans la semaine.';
  const opts = { body, icon: './icons/onigiri-192.png', badge: './icons/onigiri-192.png', data: { url: `./index.html?tab=tonight&day=${todayIdx}` } };

  if (swRegistration && swRegistration.showNotification) await swRegistration.showNotification(title, opts);
  else new Notification(title, opts);
  showToast('Notification envoyée');
}

function downloadRecipesJson() {
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString().slice(0, 10),
    recipes: allRecipes()
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'recipes.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('recipes.json téléchargé');
}

function resetAllLocalData() {
  if (!confirm('Tout effacer sur cet appareil ? Vos recettes ajoutées ou modifiées, le menu et les courses seront perdus. Pensez à exporter vos recettes avant.')) return;
  clearInterval(timerTickHandle);
  timerTickHandle = null;
  state = deepClone(defaultState);
  saveState();
  closeModal('modal-settings');
  renderAll();
  showToast('Données réinitialisées');
}

/* ================= BOOTSTRAP ================= */
function renderActiveTab() {
  if (state.activeTab === 'tonight') renderTonight();
  else if (state.activeTab === 'week') renderWeek();
  else if (state.activeTab === 'recipes') renderRecipes();
  else if (state.activeTab === 'courses') renderCourses();
}

function renderAll() {
  renderNavigation();
  renderActiveTab();
  renderFloatingTimers();
  updateWakeLockUI();
  startTimerTicker();
}

function applyUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  const day = params.get('day');
  if (tab && ['tonight', 'week', 'recipes', 'courses'].includes(tab)) {
    state.activeTab = tab;
  }
  if (tab && tab !== 'tonight') state.cooking = false;
  if (day === 'today') {
    state.selectedDayIndex = getTodayIndex();
    state.cooking = false;
  } else if (day !== null && !Number.isNaN(Number(day))) {
    state.selectedDayIndex = Math.max(0, Math.min(6, Number(day)));
    state.cooking = false;
  }
}

async function loadRecipesJson() {
  const notice = document.getElementById('env-notice');
  try {
    const res = await fetch('./recipes.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    baseRecipes = Array.isArray(data.recipes) ? data.recipes : [];
    if (notice) notice.classList.add('hidden');
  } catch (e) {
    baseRecipes = FALLBACK_RECIPES;
    if (notice) {
      notice.classList.remove('hidden');
      notice.textContent = 'Ouverture locale détectée : utilisez la version en ligne pour charger toutes les recettes.';
    }
  }
}

// Garder les vignettes et les photos de la semaine sur l'appareil, pour le hors-ligne
async function cachePhotosOffline() {
  const ready = await navigator.serviceWorker.ready;
  const photos = baseRecipes.map((r) => r.image).filter((src) => /^photos\/r\d/.test(src));
  const planned = photos.filter((src) => state.weeklyPlan.some((id) => src === `photos/${id}.webp`));
  ready.active.postMessage({
    type: 'cache-photos',
    urls: [...planned, ...photos.map((src) => src.replace('photos/', 'photos/p/'))]
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

window.addEventListener('DOMContentLoaded', async () => {
  syncTodaySelection();
  applyUrlParams();
  await loadRecipesJson();
  renderAll();
  syncRunningTimers();

  if (isCooking()) {
    holdBackButton();
    if (state.settings.autoWakeLock) autoAcquireWakeLock();
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    try {
      swRegistration = await navigator.serviceWorker.register('./sw.js');
      cachePhotosOffline();
    } catch (e) {}
  }
});
