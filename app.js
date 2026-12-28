/* =====================================================================
   Cuisine — Assistant pratique TM6 (manuel) & Ninja Foodi OL750EU
   ===================================================================== */

const STORAGE_KEY = 'cuisine_courses_pwa_v2';
const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const DAYS_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const STORES = ['NaturéO', 'Costco', 'Picard', 'Dépannage'];
// Thèmes, dans l'ordre d'affichage. Une recette est rangée sous son premier thème.
const THEMES = ['Quotidien', 'Équilibré', 'Soupes', 'Végétarien', 'Cuisine française', 'Tunisie', 'Thaïlande', 'Corée', 'Cuisines du monde', 'Desserts & goûters'];
const NO_THEME = 'Mes recettes';
const UNITS = ['g', 'kg', 'ml', 'cl', 'L', 'pièce', 'pièces', 'c.à.s', 'c.à.c', 'gousse', 'boîte', 'bouquet', 'tranches', 'feuilles', 'pincée', 'u'];
const FRIDGE_CHIPS = [
  'Potimarron', 'Poulet', 'Saumon', 'Brocoli', 'Lentilles corail',
  'Courgette', 'Cabillaud', 'Patate douce', 'Bœuf', 'Dinde', 'Épinards', 'Riz'
];
const REST_ID = '__rest__';

const FALLBACK_RECIPES = [
  {
    id: 'r1',
    image: 'https://images.unsplash.com/photo-1695459003933-4a1b59009355?auto=format&fit=crop&w=1100&q=82',
    title: 'Poulet rôti & velouté de potimarron',
    activeTimeMin: 20,
    totalTimeMin: 25,
    servings: '3 personnes',
    devices: ['TM6', 'OL750EU'],
    source: 'Maison',
    isFavorite: true,
    defrostTip: 'Si les blancs de poulet sont congelés, passez-les au frigo ce matin.',
    ingredients: [
      { name: 'Potimarron bio', qty: 600, unit: 'g', store: 'NaturéO' },
      { name: 'Blancs de poulet', qty: 450, unit: 'g', store: 'Costco' }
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
  tonightView: 'step',
  currentStep: 0,
  servingsScale: 1,
  fridgeOpen: false,
  weeklyPlan: ['r1', 'r2', 'r3', 'r4', 'r5', REST_ID, REST_ID],
  userRecipes: [],
  recipeOverrides: {}, // edits to base recipes keyed by id
  favoriteOverrides: {},
  fridgeSelected: ['Potimarron', 'Poulet', 'Saumon', 'Brocoli'],
  recipeSearch: '',
  recipeFilter: 'all',
  recipeTheme: 'all',
  coursesFilterStore: 'all',
  checkedIngredients: {}, // clé -> quantité déjà achetée (true pour les anciennes données)
  checkedTonightIngs: {},
  checkedHardware: {},
  extraCourses: [], // { id, name, qty, unit, store }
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
    // Ensure weeklyPlan always has 7 entries
    if (!Array.isArray(merged.weeklyPlan) || merged.weeklyPlan.length < 7) {
      const wp = Array.isArray(merged.weeklyPlan) ? merged.weeklyPlan.slice(0, 7) : [];
      while (wp.length < 7) wp.push(wp.length < 5 ? (defaultState.weeklyPlan[wp.length] || 'r1') : REST_ID);
      merged.weeklyPlan = wp;
    }
    return merged;
  } catch (e) {
    return deepClone(defaultState);
  }
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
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
  saveState();
  return true;
}

/* ================= RECIPES DATA ================= */
function allRecipes() {
  const baseWithOverrides = baseRecipes.map((r) => {
    const ov = state.recipeOverrides[r.id];
    const src = ov ? { ...r, ...ov, id: r.id } : r;
    return src;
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

function scaledQtyText(qty, unit, scale = state.servingsScale) {
  if (qty === '' || qty === null || qty === undefined) return '';
  const n = Number(qty);
  if (!Number.isFinite(n)) return `${qty} ${unit || ''}`.trim();
  const scaled = n * scale;
  const u = (unit || '').trim();
  if (u === 'g' && scaled >= 1000) return `${formatQty(scaled / 1000)} kg`;
  if (u === 'ml' && scaled >= 1000) return `${formatQty(scaled / 1000)} L`;
  if (!u || u === 'u') return formatQty(scaled);
  if (u === 'pièce' || u === 'pièces') return `${formatQty(scaled)} ${scaled >= 2 ? 'pièces' : 'pièce'}`;
  return `${formatQty(scaled)} ${u}`;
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

function renderPhoto(recipe, alt = '') {
  if (!recipe || !recipe.image) {
    const initials = (recipe && recipe.title ? recipe.title.split(/\s+/).slice(0, 2).map((w) => w[0]).join('') : 'CC').toUpperCase();
    return `<div class="dish-fallback">${escapeHtml(initials)}</div>`;
  }
  return `<img class="dish-photo" src="${escapeHtml(recipe.image)}" alt="${escapeHtml(alt || recipe.title || 'Plat')}" loading="lazy" onerror="this.outerHTML='<div class=&quot;dish-fallback&quot;>Plat</div>'" />`;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  const txt = document.getElementById('toast-text');
  if (!el || !txt) return;
  txt.textContent = msg;
  el.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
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
    if (state.activeTab === 'tonight') await autoAcquireWakeLock();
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
        <span>${escapeHtml(t.label)}</span>
        <span class="ft-clock">${t.done ? '00:00' : formatMMSS(rem)}</span>
        ${t.done
          ? `<button type="button" onclick="dismissTimer('${escapeAttr(t.key)}')">OK</button>`
          : `<button type="button" onclick="toggleTimer('${escapeAttr(t.key)}', ${t.totalSec}, '${escapeAttr(t.label)}', '${t.accent}')">${t.running ? 'Pause' : 'Reprendre'}</button>`
        }
      </div>
    `;
  }).join('');
}

/* ================= NAVIGATION & MODALS ================= */
function switchTab(tabId) {
  state.activeTab = tabId;
  saveState();
  renderNavigation();
  renderActiveTab();
  if (tabId === 'tonight' && state.settings.autoWakeLock) {
    autoAcquireWakeLock();
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function updateCoursesBadges() {
  const count = getConsolidatedGroceries().filter((i) => !isCourseChecked(i)).length;
  const desktop = document.getElementById('nav-courses-badge-desktop');
  const mobile = document.getElementById('nav-courses-badge-mobile');
  if (desktop) {
    desktop.textContent = String(count);
    desktop.classList.toggle('hidden', count === 0);
  }
  if (mobile) {
    mobile.textContent = String(count);
    mobile.classList.toggle('hidden', count === 0);
  }
}

function renderNavigation() {
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
  const activePanel = document.getElementById(`tab-${state.activeTab}`);
  if (activePanel) activePanel.classList.remove('hidden');

  const showStepBar = state.activeTab === 'tonight'
    && state.tonightView === 'step'
    && !!getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
  document.body.classList.toggle('has-step-bar', showStepBar);

  updateCoursesBadges();
}

function openModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.remove('hidden');
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.add('hidden');
}

/* ================= TAB 1 : CE SOIR ================= */
function selectTonightDay(idx) {
  state.selectedDayIndex = idx;
  state.currentStep = 0;
  saveState();
  renderTonight();
  renderNavigation();
}

function setTonightView(mode) {
  state.tonightView = mode;
  saveState();
  renderTonight();
  renderNavigation();
}

function setServingsScale(scale) {
  state.servingsScale = scale;
  saveState();
  renderTonight();
}

function stepChange(delta) {
  const recipe = getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
  if (!recipe || !recipe.steps.length) return;
  const next = state.currentStep + delta;
  if (next >= 0 && next < recipe.steps.length) {
    state.currentStep = next;
    saveState();
    renderTonight();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function finishMeal() {
  const recipe = getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
  if (recipe) {
    // Repartir d'une fiche vierge la prochaine fois
    const prefix = `${recipe.id}_`;
    [state.checkedTonightIngs, state.checkedHardware].forEach((checks) => {
      Object.keys(checks).filter((k) => k.startsWith(prefix)).forEach((k) => delete checks[k]);
    });
  }
  state.currentStep = 0;
  saveState();
  renderTonight();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  playChime();
  showToast('Plat terminé');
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
  const recipe = getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
  const titleEl = document.getElementById('ing-modal-title');
  const body = document.getElementById('ing-modal-body');
  if (!recipe || !body) return;
  if (titleEl) titleEl.textContent = `${recipe.title} (×${formatQty(state.servingsScale)})`;

  body.innerHTML = `
    <div class="row-between">
      <span class="muted">Portions :</span>
      <div class="portions-row">
        ${[0.5, 1, 1.5, 2].map((s) => `
          <button type="button" class="${state.servingsScale === s ? 'active' : ''}"
            onclick="setServingsScale(${s});renderIngredientsModalContent();">×${String(s).replace('.', ',')}</button>
        `).join('')}
      </div>
    </div>
    <div>
      ${recipe.ingredients.map((ing) => {
        const k = `${recipe.id}_${ing.name.toLowerCase()}`;
        const checked = !!state.checkedTonightIngs[k];
        return `
          <div class="ing-row">
            <label class="ing-check">
              <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleTonightIng('${escapeAttr(k)}');this.nextElementSibling.classList.toggle('done',this.checked);" />
              <span class="ing-name ${checked ? 'done' : ''}">${escapeHtml(ing.name)}</span>
            </label>
            <span class="ing-qty">${escapeHtml(scaledQtyText(ing.qty, ing.unit))}</span>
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

function renderTonight() {
  const el = document.getElementById('tab-tonight');
  const dayName = DAYS[state.selectedDayIndex];
  const recipe = getRecipeById(state.weeklyPlan[state.selectedDayIndex]);

  const dayPills = DAYS_SHORT.map((d, i) => `
    <button type="button" class="pill ${i === state.selectedDayIndex ? 'active' : ''}" onclick="selectTonightDay(${i})">${d}</button>
  `).join('');

  if (!recipe) {
    el.innerHTML = `
      <div class="scroll-pills">${dayPills}</div>
      <div class="card rest-card">
        <h2 class="page-title">${dayName} — Restes / Libre</h2>
        <p class="muted">Rien de planifié pour ce soir.</p>
        <div class="row-wrap" style="justify-content:center;">
          <button type="button" class="btn btn-primary" onclick="openMealPicker(${state.selectedDayIndex})">Choisir un plat</button>
          <button type="button" class="btn" onclick="switchTab('week')">Voir la semaine</button>
        </div>
      </div>
    `;
    return;
  }

  const totalSteps = Math.max(1, recipe.steps.length);
  const safeIdx = Math.min(state.currentStep, totalSteps - 1);
  state.currentStep = safeIdx;
  const step = recipe.steps[safeIdx] || { title: 'Préparation', bullets: [] };
  const progressPct = Math.round(((safeIdx + 1) / totalSteps) * 100);

  let bodyHtml = '';
  if (state.tonightView === 'step') {
    const hasBoth = step.tm6 && step.ninja;
    const keyPrefix = `${recipe.id}_s${safeIdx}`;
    bodyHtml = `
      <div class="card step-card">
        <div>
          <div class="step-meta-row">
            <span class="step-counter">Étape ${safeIdx + 1} sur ${totalSteps}</span>
            <button type="button" class="btn btn-sm" onclick="openIngredientsModal()">Ingrédients (${recipe.ingredients.length})</button>
          </div>
          <div class="step-progress"><div class="step-progress-fill" style="width:${progressPct}%"></div></div>
        </div>

        <h3 class="step-title">${escapeHtml(step.title)}</h3>

        ${step.bullets && step.bullets.length ? `
          <ul class="step-list">
            ${step.bullets.map((b, i) => `<li><span class="step-num">${i + 1}</span><span>${escapeHtml(b)}</span></li>`).join('')}
          </ul>
        ` : ''}

        ${(step.tm6 || step.ninja) ? `
          <div class="devices-grid ${hasBoth ? 'cols-2' : ''}">
            ${renderTm6Card(step.tm6, keyPrefix)}
            ${renderNinjaCard(step.ninja, keyPrefix)}
          </div>
        ` : ''}

      </div>

      <div class="step-bar">
        <div class="step-bar-inner">
          <div class="step-bar-left">
            <button type="button" class="btn btn-lg" onclick="stepChange(-1)" ${safeIdx === 0 ? 'disabled' : ''}>← Préc.</button>
          </div>
          <div class="step-bar-mid">${safeIdx + 1} / ${totalSteps}</div>
          <div class="step-bar-right">
            ${safeIdx === totalSteps - 1
              ? `<button type="button" class="btn btn-tm6 btn-lg" onclick="finishMeal()">Terminer ✓</button>`
              : `<button type="button" class="btn btn-primary btn-lg" onclick="stepChange(1)">Suivant →</button>`
            }
          </div>
        </div>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="card" style="padding:16px;">
        <div class="row-between" style="margin-bottom:8px;">
          <h3 style="margin:0;font-size:1rem;">Ingrédients</h3>
          <span class="muted">×${formatQty(state.servingsScale)}</span>
        </div>
        ${recipe.ingredients.map((ing) => {
          const k = `${recipe.id}_${ing.name.toLowerCase()}`;
          const checked = !!state.checkedTonightIngs[k];
          return `
            <div class="ing-row">
              <label class="ing-check">
                <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleTonightIng('${escapeAttr(k)}');this.nextElementSibling.classList.toggle('done',this.checked);" />
                <span class="ing-name ${checked ? 'done' : ''}">${escapeHtml(ing.name)}</span>
              </label>
              <span class="ing-qty">${escapeHtml(scaledQtyText(ing.qty, ing.unit))}</span>
            </div>
          `;
        }).join('')}
      </div>

      <div class="card" style="padding:6px 16px;">
        ${recipe.steps.map((s, idx) => `
          <div class="overview-step">
            <h4 class="overview-step-title"><span class="step-num">${idx + 1}</span>${escapeHtml(s.title)}</h4>
            <ul class="step-list" style="font-size:0.95rem;gap:6px;">
              ${(s.bullets || []).map((b) => `<li><span>·</span><span>${escapeHtml(b)}</span></li>`).join('')}
            </ul>
            ${(s.tm6 || s.ninja) ? `
              <div class="row-wrap" style="margin-top:8px;">
                ${s.tm6 ? `<span class="tag tag-tm6 tabular">TM6 : ${escapeHtml(s.tm6.time)} · ${escapeHtml(s.tm6.temp)} · ${escapeHtml(s.tm6.speed)}${s.tm6.reverse ? ' ↺' : ''}</span>` : ''}
                ${s.ninja ? `<span class="tag tag-ninja tabular">Ninja : ${escapeHtml(s.ninja.program)} · ${escapeHtml(s.ninja.tempOrPressure)} · ${escapeHtml(s.ninja.time)}</span>` : ''}
              </div>
            ` : ''}
          </div>
        `).join('')}
      </div>
    `;
  }

  el.innerHTML = `
    <div class="tonight-top">
      <div class="row-between">
        <div class="scroll-pills" style="flex:1;min-width:0;">${dayPills}</div>
        <div class="segmented">
          <button type="button" class="${state.tonightView === 'step' ? 'active' : ''}" onclick="setTonightView('step')">Étapes</button>
          <button type="button" class="${state.tonightView === 'full' ? 'active' : ''}" onclick="setTonightView('full')">Tout</button>
        </div>
      </div>

      <div class="card dish-banner">
        <div class="dish-banner-thumb">${renderPhoto(recipe, dayName)}</div>
        <div style="min-width:0;">
          <div class="row-wrap" style="gap:6px;margin-bottom:4px;">
            <span class="tag tag-neutral tabular">${timeLabel(recipe)}</span>
            ${recipe.devices.includes('TM6') ? '<span class="tag tag-tm6">TM6</span>' : ''}
            ${recipe.devices.includes('OL750EU') ? '<span class="tag tag-ninja">Ninja</span>' : ''}
          </div>
          <h2 class="dish-banner-title">${escapeHtml(recipe.title)}</h2>
        </div>
        <div class="dish-banner-actions">
          <div class="portions-row" title="Multiplier les quantités">
            ${[0.5, 1, 1.5, 2].map((s) => `
              <button type="button" class="${state.servingsScale === s ? 'active' : ''}" onclick="setServingsScale(${s})">×${String(s).replace('.', ',')}</button>
            `).join('')}
          </div>
          <button type="button" class="btn-link" onclick="openMealPicker(${state.selectedDayIndex})">Changer de plat</button>
        </div>
      </div>

      ${recipe.defrostTip ? `<div class="defrost-bar"><span>❄</span><span>${escapeHtml(recipe.defrostTip)}</span></div>` : ''}
    </div>

    ${bodyHtml}
  `;
}

/* ================= TAB 2 : SEMAINE ================= */
function toggleFridgeChip(chip) {
  const idx = state.fridgeSelected.indexOf(chip);
  if (idx >= 0) state.fridgeSelected.splice(idx, 1);
  else state.fridgeSelected.push(chip);
  saveState();
  renderWeek();
}

function autoProposeWeek() {
  // Dîners de semaine : ni desserts, ni accompagnements, ni plats de plus d'une heure
  const pool = allRecipes().filter((r) => !r.course && (r.totalTimeMin || 0) <= 60);
  if (!pool.length) return;
  const scored = pool.map((r) => {
    const hay = searchText(`${r.title} ${r.ingredients.map((i) => i.name).join(' ')}`);
    const matches = state.fridgeSelected.filter((c) => hay.includes(searchText(c))).length;
    return { id: r.id, score: matches + (r.isFavorite ? 0.5 : 0) + Math.random() * 0.25 };
  }).sort((a, b) => b.score - a.score);

  for (let i = 0; i < 5; i++) {
    state.weeklyPlan[i] = scored[i % scored.length].id;
  }
  state.currentStep = 0;
  saveState();
  renderWeek();
  updateCoursesBadges();
  showToast('Menu lun–ven proposé');
}

function shareWeeklyMenu() {
  const lines = ['MENU DE LA SEMAINE'];
  DAYS.forEach((d, idx) => {
    const r = getRecipeById(state.weeklyPlan[idx]);
    lines.push(`• ${d} : ${r ? `${r.title} (${timeLabel(r)})` : 'Restes / Libre'}`);
  });
  shareOrCopy(lines.join('\n'), 'Menu de la semaine', 'Menu copié');
}

function openMealPicker(dayIdx) {
  const titleEl = document.getElementById('picker-title');
  const list = document.getElementById('picker-list');
  if (titleEl) titleEl.textContent = `Dîner du ${DAYS[dayIdx]}`;
  const currentId = state.weeklyPlan[dayIdx];

  list.innerHTML = `
    <button type="button" class="picker-item ${currentId === REST_ID ? 'selected' : ''}" onclick="setDayRecipe(${dayIdx}, '${REST_ID}')">
      <div class="picker-thumb"><div class="dish-fallback">R</div></div>
      <div>
        <strong style="display:block;font-size:0.95rem;">Restes / Libre</strong>
        <span class="muted">Rien à cuisiner ce jour-là</span>
      </div>
      <span class="tag tag-neutral">${currentId === REST_ID ? 'Choisi' : 'Choisir'}</span>
    </button>
    <input id="picker-search" type="search" class="input" placeholder="Rechercher un plat, un thème, un ingrédient…" oninput="filterPicker(this.value)" />
    ${groupByTheme(allRecipes()).map((g) => `
      <section class="picker-group">
        <h4 class="theme-title">${escapeHtml(g.theme)}</h4>
        ${g.recipes.map((r) => `
      <button type="button" data-search="${escapeHtml(searchText(`${r.title} ${r.themes.join(' ')} ${r.ingredients.map((x) => x.name).join(' ')}`))}" class="picker-item ${currentId === r.id ? 'selected' : ''}" onclick="setDayRecipe(${dayIdx}, '${escapeAttr(r.id)}')">
        <div class="picker-thumb">${renderPhoto(r)}</div>
        <div style="min-width:0;">
          <strong style="display:block;font-size:0.95rem;">${escapeHtml(r.title)}</strong>
          <span class="muted tabular">${timeLabel(r)} · ${r.devices.join(' + ')}</span>
        </div>
        <span class="tag ${currentId === r.id ? 'tag-tm6' : 'tag-neutral'}">${currentId === r.id ? 'Choisi' : 'Choisir'}</span>
      </button>
    `).join('')}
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
  state.weeklyPlan[dayIdx] = recipeId;
  if (dayIdx === state.selectedDayIndex) state.currentStep = 0;
  saveState();
  closeModal('modal-picker');
  renderActiveTab();
  renderNavigation();
  showToast(`${DAYS[dayIdx]} mis à jour`);
}

function renderWeek() {
  const el = document.getElementById('tab-week');
  const todayIdx = getTodayIndex();

  el.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">Semaine</h2>
        <p class="page-sub">Planifiez vos dîners du lundi au dimanche.</p>
      </div>
      <div class="row-wrap">
        <button type="button" class="btn btn-sm" onclick="state.fridgeOpen=!state.fridgeOpen;saveState();renderWeek();">
          ${state.fridgeOpen ? 'Fermer frigo' : 'Selon mon frigo'}
        </button>
        <button type="button" class="btn btn-sm" onclick="shareWeeklyMenu()">Partager</button>
      </div>
    </div>

    ${state.fridgeOpen ? `
      <div class="card fridge-panel">
        <span class="muted">Cochez ce que vous avez déjà :</span>
        <div class="row-wrap">
          ${FRIDGE_CHIPS.map((c) => {
            const active = state.fridgeSelected.includes(c);
            return `<button type="button" class="pill ${active ? 'active-tm6' : ''}" onclick="toggleFridgeChip('${escapeAttr(c)}')">${active ? '✓ ' : ''}${escapeHtml(c)}</button>`;
          }).join('')}
        </div>
        <div>
          <button type="button" class="btn btn-tm6 btn-sm" onclick="autoProposeWeek()">Proposer lundi–vendredi</button>
        </div>
      </div>
    ` : ''}

    <div class="card week-list">
      ${DAYS.map((day, idx) => {
        const r = getRecipeById(state.weeklyPlan[idx]);
        const isToday = idx === todayIdx;
        return `
          <div class="week-row ${isToday ? 'is-today' : ''}">
            <div class="week-thumb">${r ? renderPhoto(r, day) : '<div class="dish-fallback">R</div>'}</div>
            <div style="min-width:0;">
              <div class="week-day">${day}${isToday ? ' · Aujourd’hui' : ''}</div>
              <div class="week-title">${r ? escapeHtml(r.title) : 'Restes / Libre'}</div>
              <div class="week-meta tabular">
                ${r ? `${timeLabel(r)} · ${r.devices.join(' + ')}` : 'Aucun plat prévu'}
              </div>
            </div>
            <div class="row" style="gap:6px;">
              <button type="button" class="btn btn-sm" onclick="openMealPicker(${idx})">Changer</button>
              ${r ? `<button type="button" class="btn btn-primary btn-sm" onclick="state.selectedDayIndex=${idx};state.currentStep=0;switchTab('tonight');">Cuisiner</button>` : ''}
            </div>
          </div>
        `;
      }).join('')}
    </div>

    <div class="row-between">
      <span class="muted">Ingrédients consolidés automatiquement par magasin.</span>
      <button type="button" class="btn btn-primary" onclick="switchTab('courses')">Voir les courses →</button>
    </div>
  `;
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
    grid.innerHTML = `<p class="muted" style="grid-column:1/-1;padding:24px 0;text-align:center;">Aucune recette trouvée.</p>`;
    return;
  }

  // Un thème choisi : liste simple. Sinon, une section par thème.
  const groups = state.recipeTheme === 'all'
    ? groupByTheme(filtered)
    : [{ theme: state.recipeTheme, recipes: filtered }];
  grid.innerHTML = groups.map((g) => `
    <h3 class="theme-title">${escapeHtml(g.theme)} <span class="muted tabular">${g.recipes.length}</span></h3>
    ${g.recipes.map(renderRecipeCard).join('')}
  `).join('');
}

function renderRecipeCard(r) {
  return `
    <article class="card recipe-card">
      ${r.image ? `<button type="button" class="recipe-card-img" onclick="openRecipeDetail('${escapeAttr(r.id)}')">
        ${renderPhoto(r)}
      </button>` : ''}
      <div class="recipe-card-body">
        <div class="recipe-card-head">
          <button type="button" class="recipe-card-title" onclick="openRecipeDetail('${escapeAttr(r.id)}')">${escapeHtml(r.title)}</button>
          <button type="button" class="fav-btn ${r.isFavorite ? 'active' : ''}" onclick="toggleFavorite('${escapeAttr(r.id)}')" aria-label="Favori">
            ${r.isFavorite ? '♥' : '♡'}
          </button>
        </div>
        <div class="recipe-card-foot">
          <div class="row-wrap" style="gap:4px;">
            <span class="tag tag-neutral tabular">${timeLabel(r)}</span>
            ${r.devices.includes('TM6') ? '<span class="tag tag-tm6">TM6</span>' : ''}
            ${r.devices.includes('OL750EU') ? '<span class="tag tag-ninja">Ninja</span>' : ''}
          </div>
          <button type="button" class="btn btn-sm" onclick="openRecipeDetail('${escapeAttr(r.id)}')">Ouvrir</button>
        </div>
      </div>
    </article>
  `;
}

function setRecipeTheme(theme) {
  state.recipeTheme = theme;
  saveState();
  document.querySelectorAll('#recipe-theme-pills .pill').forEach((p) => p.classList.toggle('active', p.dataset.theme === theme));
  renderRecipesGridOnly();
}

function toggleFavorite(id) {
  const r = getRecipeById(id);
  if (!r) return;
  state.favoriteOverrides[id] = !r.isFavorite;
  saveState();
  renderRecipesGridOnly();
}

function renderRecipes() {
  const el = document.getElementById('tab-recipes');
  const filters = [
    { k: 'all', label: 'Toutes' },
    { k: 'fast', label: '≤ 25 min' },
    { k: 'both', label: 'TM6 + Ninja' },
    { k: 'tm6', label: 'TM6' },
    { k: 'ninja', label: 'Ninja' },
    { k: 'fav', label: 'Favoris' }
  ];
  const recipes = allRecipes();
  const themes = ['all', ...(recipes.some((r) => !r.themes.length) ? [NO_THEME] : []), ...THEMES.filter((t) => recipes.some((r) => r.themes.includes(t)))];
  if (!themes.includes(state.recipeTheme)) state.recipeTheme = 'all';

  el.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">Recettes</h2>
        <p class="page-sub" id="recipes-count"></p>
      </div>
      <button type="button" class="btn btn-primary" onclick="openRecipeEditor(null)">+ Ajouter</button>
    </div>

    <div class="recipes-toolbar">
      <input id="recipe-search-input" type="search" class="input" value="${escapeHtml(state.recipeSearch)}"
        oninput="state.recipeSearch=this.value;renderRecipesGridOnly();"
        placeholder="Rechercher un plat ou un ingrédient…" />
      <div class="scroll-pills" id="recipe-theme-pills" aria-label="Thèmes">
        ${themes.map((t) => `
          <button type="button" class="pill ${state.recipeTheme === t ? 'active' : ''}" data-theme="${escapeHtml(t)}"
            onclick="setRecipeTheme(this.dataset.theme)">${t === 'all' ? 'Tous les thèmes' : escapeHtml(t)}</button>
        `).join('')}
      </div>
      <div class="scroll-pills" id="recipe-filter-pills">
        ${filters.map((f) => `
          <button type="button" class="pill ${state.recipeFilter === f.k ? 'active' : ''}" data-filter="${f.k}"
            onclick="state.recipeFilter='${f.k}';document.querySelectorAll('#recipe-filter-pills .pill').forEach(p=>p.classList.toggle('active',p.dataset.filter==='${f.k}'));renderRecipesGridOnly();">
            ${f.label}
          </button>
        `).join('')}
      </div>
    </div>

    <div id="recipes-grid" class="recipes-grid"></div>
  `;

  renderRecipesGridOnly();
}

/* ================= RECIPE DETAIL MODAL (NE REMPLACE PAS LE MENU SANS DEMANDER) ================= */
function openRecipeDetail(id) {
  const r = getRecipeById(id);
  if (!r) return;
  document.getElementById('detail-kicker').textContent = `${[mainTheme(r), r.servings, timeLabel(r), r.devices.join(' + ')].filter(Boolean).join(' · ')}`;
  document.getElementById('detail-title').textContent = r.title;

  const isUser = isUserRecipe(r.id);
  const hasOverride = !!state.recipeOverrides[r.id];

  document.getElementById('recipe-detail-body').innerHTML = `
    ${r.image ? `<div class="detail-img">${renderPhoto(r)}</div>` : ''}

    <div class="row-wrap">
      <select id="assign-day-select" class="select" style="width:auto;min-width:130px;">
        ${DAYS.map((d, i) => `<option value="${i}" ${i === state.selectedDayIndex ? 'selected' : ''}>${d}</option>`).join('')}
      </select>
      <button type="button" class="btn btn-primary" onclick="assignRecipeToSelectedDay('${escapeAttr(r.id)}', true)">Cuisiner ce jour</button>
      <button type="button" class="btn" onclick="assignRecipeToSelectedDay('${escapeAttr(r.id)}', false)">Planifier</button>
    </div>

    ${r.defrostTip ? `<div class="defrost-bar"><span>❄</span><span>${escapeHtml(r.defrostTip)}</span></div>` : ''}

    <div>
      <h4 style="margin:0 0 6px;font-size:0.95rem;">Ingrédients (${r.ingredients.length})</h4>
      ${r.ingredients.map((ing) => `
        <div class="ing-row">
          <span class="ing-name">${escapeHtml(ing.name)}</span>
          <span class="ing-qty">${escapeHtml(scaledQtyText(ing.qty, ing.unit, 1))} <span class="muted">(${escapeHtml(ing.store || 'Dépannage')})</span></span>
        </div>
      `).join('')}
    </div>

    <div>
      <h4 style="margin:0 0 6px;font-size:0.95rem;">Étapes (${r.steps.length})</h4>
      ${r.steps.map((s, idx) => `
        <div class="overview-step">
          <strong style="display:block;margin-bottom:4px;">${idx + 1}. ${escapeHtml(s.title)}</strong>
          ${(s.bullets || []).map((b) => `<p class="muted" style="color:var(--text-2);margin:2px 0;">· ${escapeHtml(b)}</p>`).join('')}
          ${(s.tm6 || s.ninja) ? `
            <div class="row-wrap" style="margin-top:6px;">
              ${s.tm6 ? `<span class="tag tag-tm6 tabular">TM6 : ${escapeHtml(s.tm6.time)} · ${escapeHtml(s.tm6.temp)} · ${escapeHtml(s.tm6.speed)}</span>` : ''}
              ${s.ninja ? `<span class="tag tag-ninja tabular">Ninja : ${escapeHtml(s.ninja.program)} · ${escapeHtml(s.ninja.time)}</span>` : ''}
            </div>
          ` : ''}
        </div>
      `).join('')}
    </div>

    <div class="row-between" style="border-top:1px solid var(--border);padding-top:12px;">
      <div class="row-wrap">
        <button type="button" class="btn btn-sm" onclick="closeModal('modal-recipe-detail');openRecipeEditor('${escapeAttr(r.id)}');">Modifier</button>
        <button type="button" class="btn btn-sm" onclick="duplicateRecipe('${escapeAttr(r.id)}')">Dupliquer</button>
      </div>
      ${isUser
        ? `<button type="button" class="btn btn-sm btn-danger" onclick="deleteUserRecipe('${escapeAttr(r.id)}')">Supprimer</button>`
        : (hasOverride ? `<button type="button" class="btn btn-sm" onclick="resetRecipeOverride('${escapeAttr(r.id)}')">Rétablir l’original</button>` : '')
      }
    </div>
  `;
  openModal('modal-recipe-detail');
}

function assignRecipeToSelectedDay(recipeId, openNow) {
  const dayIdx = Number(document.getElementById('assign-day-select')?.value ?? state.selectedDayIndex);
  state.weeklyPlan[dayIdx] = recipeId;
  if (dayIdx === state.selectedDayIndex) state.currentStep = 0;
  saveState();
  closeModal('modal-recipe-detail');
  updateCoursesBadges();
  if (openNow) {
    state.selectedDayIndex = dayIdx;
    state.currentStep = 0;
    switchTab('tonight');
  } else {
    showToast(`Ajoutée au ${DAYS[dayIdx]}`);
    if (state.activeTab === 'week') renderWeek();
  }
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
      ingredients: [{ name: '', qty: '', unit: 'g', store: 'NaturéO' }],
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
  const img = document.getElementById('ed-image');
  const defrost = document.getElementById('ed-defrost');
  const theme = document.getElementById('ed-theme');
  const hasTm6 = document.getElementById('ed-dev-tm6');
  const hasNinja = document.getElementById('ed-dev-ninja');

  if (title) editorDraft.title = title.value;
  if (active) {
    editorDraft.activeTimeMin = Math.max(1, parseInt(active.value, 10) || 20);
    editorDraft.totalTimeMin = Math.max(editorDraft.activeTimeMin, editorDraft.totalTimeMin || editorDraft.activeTimeMin);
  }
  if (img) editorDraft.image = img.value;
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

function edAddIng() {
  syncEditorHeaderFields();
  editorDraft.ingredients.push({ name: '', qty: '', unit: 'g', store: 'NaturéO' });
  renderRecipeEditorBody();
}

function edRemoveIng(idx) {
  syncEditorHeaderFields();
  editorDraft.ingredients.splice(idx, 1);
  if (!editorDraft.ingredients.length) {
    editorDraft.ingredients.push({ name: '', qty: '', unit: 'g', store: 'NaturéO' });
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
      <label class="field-label">Lien photo (optionnel)</label>
      <input id="ed-image" class="input" type="url" value="${escapeHtml(d.image || '')}" placeholder="https://..." />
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
          <select class="select editor-ing-store" onchange="editorDraft.ingredients[${i}].store=this.value">
            ${STORES.map((s) => `<option value="${s}" ${(ing.store || 'NaturéO') === s ? 'selected' : ''}>${s}</option>`).join('')}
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
      unit: i.unit || 'u',
      store: STORES.includes(i.store) ? i.store : 'NaturéO'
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
    servings: editorDraft.servings || '3 personnes',
    devices: editorDraft.devices.length ? editorDraft.devices : ['TM6'],
    image: (editorDraft.image || '').trim(),
    defrostTip: (editorDraft.defrostTip || '').trim(),
    themes: editorDraft.themes || [],
    ingredients: cleanIngredients.length ? cleanIngredients : [{ name: 'Ingrédient principal', qty: 1, unit: 'u', store: 'NaturéO' }],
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
function isCourseChecked(item) {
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
    r.ingredients.forEach((ing) => {
      const unitRaw = (ing.unit || '').trim().toLowerCase();
      // Normalize g/kg and ml/L for merging
      let qty = Number(ing.qty) || 0; // 0 = sans quantité précisée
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
          store: STORES.includes(ing.store) ? ing.store : 'Dépannage',
          days: [DAYS_SHORT[dayIdx]],
          isExtra: false
        });
      } else {
        const existing = map.get(key);
        existing.qty += qty;
        if (!existing.days.includes(DAYS_SHORT[dayIdx])) existing.days.push(DAYS_SHORT[dayIdx]);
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
      store: STORES.includes(ex.store) ? ex.store : 'Dépannage',
      days: ['Ajout'],
      isExtra: true
    });
  });

  return Array.from(map.values());
}

function toggleCourseCheck(key, inputEl) {
  const item = getConsolidatedGroceries().find((i) => i.key === key);
  const nowChecked = item ? !isCourseChecked(item) : false;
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
  const store = document.getElementById('extra-course-store')?.value || 'Dépannage';
  const name = (inp?.value || '').trim();
  if (!name) return;
  state.extraCourses.push({
    id: `ex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    ...parseQtyInput(qtyInp?.value),
    store
  });
  saveState();
  renderCourses();
  // Garder le magasin choisi et le clavier ouvert pour enchaîner les ajouts
  document.getElementById('extra-course-store').value = store;
  document.getElementById('extra-course-name').focus();
  updateCoursesBadges();
  showToast(`${name} ajouté`);
}

function shareGroceryList(onlyStore = null) {
  const items = getConsolidatedGroceries().filter((i) => !isCourseChecked(i));
  const stores = onlyStore ? [onlyStore] : STORES;
  const lines = [onlyStore ? onlyStore.toUpperCase() : 'LISTE DE COURSES'];
  let count = 0;

  stores.forEach((st) => {
    const stItems = items.filter((i) => i.store === st);
    if (!stItems.length) return;
    if (!onlyStore) lines.push('', `${st}`);
    stItems.forEach((i) => {
      count++;
      const q = scaledQtyText(i.qty || '', i.unit, 1);
      lines.push(`- ${i.name}${q ? ` (${q})` : ''}`);
    });
  });

  if (!count) return showToast('Tout est déjà coché');
  shareOrCopy(lines.join('\n'), 'Liste de courses', onlyStore ? `Liste ${onlyStore} copiée` : 'Liste copiée');
}

function renderCourses() {
  const el = document.getElementById('tab-courses');
  const items = getConsolidatedGroceries();
  const total = items.length;
  const done = items.filter((i) => isCourseChecked(i)).length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  const storePills = ['all', ...STORES].map((st) => {
    const count = st === 'all' ? items.length : items.filter((i) => i.store === st).length;
    return `
      <button type="button" class="pill ${state.coursesFilterStore === st ? 'active' : ''}"
        onclick="state.coursesFilterStore='${st}';renderCourses();">
        ${st === 'all' ? 'Tous' : st} (${count})
      </button>
    `;
  }).join('');

  const storesToShow = state.coursesFilterStore === 'all' ? STORES : [state.coursesFilterStore];
  const cardsHtml = storesToShow.map((st) => {
    const stItems = items.filter((i) => i.store === st);
    if (!stItems.length) return '';
    return `
      <div class="card store-card">
        <div class="store-head">
          <h3 class="store-name">${st}</h3>
          <button type="button" class="btn-link" style="font-size:0.8rem;" onclick="shareGroceryList('${st}')">Copier</button>
        </div>
        <div>
          ${stItems.map((item) => {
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
                  <span class="ing-qty">${escapeHtml(scaledQtyText(item.qty || '', item.unit, 1))}</span>
                  ${item.isExtra && item.extraId ? `<button type="button" class="icon-btn danger" style="width:28px;height:28px;font-size:0.82rem;" onclick="removeExtraCourse('${escapeAttr(item.extraId)}')" aria-label="Supprimer">✕</button>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');

  el.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">Courses</h2>
        <p class="page-sub tabular" id="courses-progress-label">${done} / ${total} cochés</p>
      </div>
      <button type="button" class="btn btn-primary" onclick="shareGroceryList()">Partager / Copier</button>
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
      <div>
        <label class="field-label">Magasin</label>
        <select id="extra-course-store" class="select">
          ${STORES.map((s) => `<option value="${s}">${s}</option>`).join('')}
        </select>
      </div>
      <button type="button" class="btn btn-primary" onclick="addExtraCourse()">Ajouter</button>
    </div>

    <div class="row-between">
      <div class="scroll-pills">${storePills}</div>
      <div class="row-wrap">
        ${done > 0 ? `<button type="button" class="btn btn-sm" onclick="uncheckAllCourses()">Tout décocher</button>` : ''}
        ${state.extraCourses.length > 0 ? `<button type="button" class="btn btn-sm btn-danger" onclick="clearExtraCourses()">Vider ajouts</button>` : ''}
      </div>
    </div>

    <div class="stores-grid">${cardsHtml || '<p class="muted">Aucun article pour ce filtre.</p>'}</div>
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
          <span class="muted">Empêche la veille sur l’onglet « Ce soir »</span>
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
  const opts = { body, icon: './icons/icon-192.png', badge: './icons/icon-192.png', data: { url: `./index.html?tab=tonight&day=${todayIdx}` } };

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
  if (day === 'today') {
    state.selectedDayIndex = getTodayIndex();
    state.currentStep = 0;
  } else if (day !== null && !Number.isNaN(Number(day))) {
    state.selectedDayIndex = Math.max(0, Math.min(6, Number(day)));
    state.currentStep = 0;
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

  if (state.activeTab === 'tonight' && state.settings.autoWakeLock) {
    autoAcquireWakeLock();
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    try {
      swRegistration = await navigator.serviceWorker.register('./sw.js');
    } catch (e) {}
  }
});
