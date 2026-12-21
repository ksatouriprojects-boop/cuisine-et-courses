/* =====================================================================
   Cuisine & Courses — Édition Famille (PWA)
   Thermomix TM6 (Manuel, Wi-Fi coupé) + Ninja Foodi MAX SmartLid OL750EU
   ===================================================================== */

const STORAGE_KEY = 'cuisine_courses_pwa_v1';
const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'];
const DAYS_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven'];
const STORES = ['NaturéO', 'Costco', 'Picard', 'Dépannage'];
const FRIDGE_CHIPS = [
  'Potimarron', 'Poulet', 'Saumon', 'Brocoli', 'Lentilles corail',
  'Courgette', 'Cabillaud', 'Patate douce', 'Bœuf', 'Dinde', 'Épinards', 'Riz'
];

/* Minimal fallback only if user double-clicks index.html directly (file://) */
const FALLBACK_RECIPES = [
  {
    id: 'r1',
    title: 'Poulet rôti & velouté de potimarron',
    activeTimeMin: 20,
    totalTimeMin: 25,
    servings: '2 adultes + 1 enfant (2 ans)',
    devices: ['TM6', 'OL750EU'],
    source: 'Maison (adapté)',
    isFavorite: true,
    lactoseFree: true,
    refinedSugarFree: true,
    defrostTip: 'Si vos blancs de poulet sont congelés, passez-les du congélateur au frigo ce matin.',
    toddlerNote: 'Prélever le velouté nature avant de saler. Couper le poulet en petits dés moelleux.',
    tags: ['Automne', 'Sans lactose', 'Rapide'],
    ingredients: [
      { name: 'Potimarron bio', qty: 600, unit: 'g', store: 'NaturéO', aisle: 'Fruits & Légumes' },
      { name: 'Oignon jaune', qty: 1, unit: 'pièce', store: 'NaturéO', aisle: 'Fruits & Légumes' },
      { name: 'Blancs de poulet', qty: 450, unit: 'g', store: 'Costco', aisle: 'Viandes' },
      { name: 'Bouillon de légumes bio sans sucre', qty: 500, unit: 'ml', store: 'NaturéO', aisle: 'Épicerie' },
      { name: 'Huile d’olive douce', qty: 2, unit: 'c.à.s', store: 'Dépannage', aisle: 'Épicerie' },
      { name: 'Paprika doux', qty: 1, unit: 'c.à.c', store: 'Dépannage', aisle: 'Épices' }
    ],
    steps: [
      {
        title: 'Ouvrir via un serveur web pour charger les 8 recettes',
        bullets: [
          'En mode aperçu direct (file://), les navigateurs bloquent la lecture du fichier recipes.json.',
          'Une fois hébergée gratuitement sur GitHub Pages (Étape 2), toutes vos recettes et notifications fonctionneront automatiquement.'
        ],
        toddlerTip: 'Prélever la part enfant avant de saler.'
      }
    ]
  }
];

const defaultState = {
  activeTab: 'tonight',
  selectedDayIndex: getDefaultWeekdayIndex(),
  tonightView: 'step', // 'step' | 'full'
  currentStep: 0,
  ingredientsOpen: false,
  weeklyPlan: ['r1', 'r2', 'r3', 'r4', 'r5'],
  userRecipes: [],
  favoriteOverrides: {},
  fridgeSelected: ['Potimarron', 'Poulet', 'Saumon', 'Brocoli'],
  recipeSearch: '',
  recipeFilter: 'all',
  coursesFilterStore: 'all',
  checkedIngredients: {},
  checkedTonightIngs: {},
  checkedHardware: {}, // key -> true
  extraCourses: [],
  addMode: 'manual',
  brief: {
    enabled: true,
    time: '07:00',
    days: [0, 1, 2, 3, 4], // Lun-Ven
    workerUrl: '' // Sera branché à l'étape 3 (Cloudflare Worker gratuit)
  }
};

let baseRecipes = [];
let state = loadState();
let timerIntervals = {};
let timerState = {}; // key -> { label, remaining, total, running, accent }
let wakeLockObj = null;
let wakeLockWanted = false;
let deferredInstallPrompt = null;
let swRegistration = null;
let pickerTargetDay = 0;

function getDefaultWeekdayIndex() {
  const jsDay = new Date().getDay(); // 0=Dim, 1=Lun ... 6=Sam
  if (jsDay >= 1 && jsDay <= 5) return jsDay - 1;
  return 0; // Week-end -> Lundi
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(defaultState);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(defaultState),
      ...parsed,
      brief: { ...defaultState.brief, ...(parsed.brief || {}) }
    };
  } catch (e) {
    return structuredClone(defaultState);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    // ignore storage quota errors
  }
}

function allRecipes() {
  const merged = [...state.userRecipes, ...baseRecipes];
  return merged.map((r) => ({
    ...r,
    isFavorite: state.favoriteOverrides.hasOwnProperty(r.id)
      ? !!state.favoriteOverrides[r.id]
      : !!r.isFavorite
  }));
}

function getRecipeById(id) {
  const list = allRecipes();
  return list.find((r) => r.id === id) || list[0];
}

function escapeJsAttr(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '&quot;')
    .replace(/\n/g, ' ');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function showToast(msg, icon = '✓') {
  const el = document.getElementById('toast');
  const txt = document.getElementById('toast-text');
  const ic = document.getElementById('toast-icon');
  if (!el || !txt || !ic) return;
  txt.textContent = msg;
  ic.textContent = icon;
  el.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function copyText(text, successMsg) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => showToast(successMsg))
      .catch(() => fallbackCopy(text, successMsg));
  } else {
    fallbackCopy(text, successMsg);
  }
}

function fallbackCopy(text, successMsg) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast(successMsg);
  } catch (e) {
    showToast('Copie manuelle nécessaire', '!');
  }
  document.body.removeChild(ta);
}

/* ================= CHIME & VIBRATION ================= */
function playChime() {
  try {
    if ('vibrate' in navigator) {
      navigator.vibrate([220, 100, 220, 100, 300]);
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.16, now + i * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.48);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.52);
    });
  } catch (e) {
    // ignore audio block
  }
}

/* ================= SCREEN WAKE LOCK ================= */
function updateWakeLockUI() {
  const btn = document.getElementById('wakelock-btn');
  if (!btn) return;
  btn.classList.toggle('active', wakeLockWanted);
  btn.setAttribute('aria-pressed', String(wakeLockWanted));
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return false;
  try {
    wakeLockObj = await navigator.wakeLock.request('screen');
    wakeLockObj.addEventListener('release', () => {
      if (!wakeLockWanted) updateWakeLockUI();
    });
    return true;
  } catch (e) {
    return false;
  }
}

async function toggleWakeLock() {
  if (wakeLockWanted) {
    wakeLockWanted = false;
    if (wakeLockObj && wakeLockObj.release) {
      try { await wakeLockObj.release(); } catch (e) {}
    }
    wakeLockObj = null;
    updateWakeLockUI();
    showToast('Écran toujours allumé désactivé', '○');
  } else {
    wakeLockWanted = true;
    const ok = await requestWakeLock();
    updateWakeLockUI();
    if (ok) {
      showToast('Écran maintenu allumé pour la cuisine', '☀');
    } else {
      showToast('Mode écran allumé activé (selon navigateur)', '☀');
    }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLockWanted) {
    requestWakeLock();
  }
});

/* ================= PARALLEL CUMULATIVE TIMERS ================= */
function getTimerObj(key, defaultSec, label, accent) {
  if (!timerState[key]) {
    timerState[key] = {
      key,
      label: label || 'Minuteur',
      remaining: defaultSec,
      total: defaultSec,
      running: false,
      accent: accent || 'sage'
    };
  }
  return timerState[key];
}

function toggleTimer(key, defaultSec, label, accent) {
  const t = getTimerObj(key, defaultSec, label, accent);
  if (t.running) {
    t.running = false;
    clearInterval(timerIntervals[key]);
  } else {
    if (t.remaining <= 0) t.remaining = t.total;
    t.running = true;
    timerIntervals[key] = setInterval(() => {
      t.remaining = Math.max(0, t.remaining - 1);
      updateTimerDOM(key);
      renderFloatingTimers();
      if (t.remaining === 0) {
        t.running = false;
        clearInterval(timerIntervals[key]);
        playChime();
        showToast(`${t.label} terminé !`, '⏰');
        updateTimerDOM(key);
        renderFloatingTimers();
      }
    }, 1000);
  }
  updateTimerDOM(key);
  renderFloatingTimers();
}

function resetTimer(key, defaultSec, label, accent) {
  clearInterval(timerIntervals[key]);
  timerState[key] = {
    key,
    label: label || 'Minuteur',
    remaining: defaultSec,
    total: defaultSec,
    running: false,
    accent: accent || 'sage'
  };
  updateTimerDOM(key);
  renderFloatingTimers();
}

function addTimerMinute(key, secDelta, defaultSec, label, accent) {
  const t = getTimerObj(key, defaultSec, label, accent);
  t.remaining = Math.max(0, t.remaining + secDelta);
  t.total = Math.max(t.total, t.remaining);
  updateTimerDOM(key);
  renderFloatingTimers();
}

function updateTimerDOM(key) {
  const t = timerState[key];
  if (!t) return;
  const disp = document.getElementById(`timer-disp-${key}`);
  const btn = document.getElementById(`timer-btn-${key}`);
  const bar = document.getElementById(`timer-bar-${key}`);
  if (disp) disp.textContent = formatMMSS(t.remaining);
  if (btn) btn.textContent = t.running ? 'Pause' : (t.remaining === 0 ? 'Relancer' : 'Démarrer');
  if (bar) {
    const pct = t.total > 0 ? ((t.total - t.remaining) / t.total) * 100 : 0;
    bar.style.width = `${pct}%`;
  }
}

function renderFloatingTimers() {
  const wrap = document.getElementById('floating-timers');
  if (!wrap) return;
  const active = Object.values(timerState).filter((t) => t.running || (t.remaining > 0 && t.remaining < t.total));
  if (!active.length) {
    wrap.classList.add('hidden');
    wrap.innerHTML = '';
    return;
  }
  wrap.classList.remove('hidden');
  wrap.innerHTML = active.map((t) => `
    <div class="floating-timer-pill">
      <span>${escapeHtml(t.label)}</span>
      <span class="ft-time">${formatMMSS(t.remaining)}</span>
      <button type="button" onclick="toggleTimer('${t.key}', ${t.total}, '${escapeHtml(t.label)}', '${t.accent}')">
        ${t.running ? 'Pause' : 'Play'}
      </button>
    </div>
  `).join('');
}

/* ================= NAVIGATION & MODALS ================= */
function switchTab(tabId) {
  state.activeTab = tabId;
  saveState();
  renderNavigation();
  renderActiveTab();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderNavigation() {
  document.querySelectorAll('.nav-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
  const activePanel = document.getElementById(`tab-${state.activeTab}`);
  if (activePanel) activePanel.classList.remove('hidden');

  const consolidated = getConsolidatedGroceries();
  const uncheckedCount = consolidated.filter((i) => !state.checkedIngredients[i.key]).length;
  const badge = document.getElementById('nav-courses-badge');
  if (badge) badge.textContent = uncheckedCount;
}

function openModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.remove('hidden');
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.add('hidden');
}

/* ================= TAB 1: CE SOIR ================= */
function selectTonightDay(idx) {
  state.selectedDayIndex = idx;
  state.currentStep = 0;
  saveState();
  renderTonight();
}

function setTonightView(mode) {
  state.tonightView = mode;
  saveState();
  renderTonight();
}

function stepChange(delta) {
  const recipe = getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
  const next = state.currentStep + delta;
  if (next >= 0 && next < recipe.steps.length) {
    state.currentStep = next;
    saveState();
    renderTonight();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function toggleTonightIng(key) {
  state.checkedTonightIngs[key] = !state.checkedTonightIngs[key];
  saveState();
  renderTonight();
}

function toggleHardwareCheck(key) {
  state.checkedHardware[key] = !state.checkedHardware[key];
  saveState();
  renderTonight();
}

function finishMeal() {
  playChime();
  showToast('Bon appétit en famille ! Repas terminé ♥', '♥');
}

function renderTimerWidget(key, sec, label, accent) {
  const t = getTimerObj(key, sec, label, accent);
  const pct = t.total > 0 ? ((t.total - t.remaining) / t.total) * 100 : 0;
  const btnCls = accent === 'terra' ? 'btn-terra' : 'btn-sage';
  const barCls = accent === 'terra' ? 'timer-bar-terra' : 'timer-bar-sage';
  const safeLabel = escapeHtml(label);
  return `
    <div class="timer-box">
      <div class="timer-top">
        <span id="timer-disp-${key}" class="timer-digits">${formatMMSS(t.remaining)}</span>
        <div class="wrap-row" style="gap:6px">
          <button type="button" id="timer-btn-${key}" class="btn btn-sm ${btnCls}"
            onclick="toggleTimer('${key}', ${sec}, '${safeLabel}', '${accent}')">
            ${t.running ? 'Pause' : (t.remaining === 0 ? 'Relancer' : 'Démarrer')}
          </button>
          <button type="button" class="btn-icon" title="+1 minute"
            onclick="addTimerMinute('${key}', 60, ${sec}, '${safeLabel}', '${accent}')">+1m</button>
          <button type="button" class="btn-icon" title="Réinitialiser"
            onclick="resetTimer('${key}', ${sec}, '${safeLabel}', '${accent}')">↺</button>
        </div>
      </div>
      <div class="timer-bar-bg">
        <div id="timer-bar-${key}" class="timer-bar-fill ${barCls}" style="width:${pct}%"></div>
      </div>
    </div>
  `;
}

function renderChecklist(prefixKey, title, items) {
  if (!items || !items.length) return '';
  return `
    <div class="checklist">
      <p class="checklist-title">${escapeHtml(title)}</p>
      ${items.map((text, idx) => {
        const key = `${prefixKey}_${idx}`;
        const checked = !!state.checkedHardware[key];
        return `
          <label class="check-row ${checked ? 'checked' : ''}">
            <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleHardwareCheck('${key}')" />
            <span>${escapeHtml(text)}</span>
          </label>
        `;
      }).join('')}
    </div>
  `;
}

function renderSmartLidSlider(pos) {
  const active = (pos || 'right').toLowerCase();
  return `
    <div class="smartlid-box">
      <p class="smartlid-title">Position du curseur SmartLid (OL750EU)</p>
      <div class="smartlid-track">
        <div class="smartlid-pos ${active === 'left' ? 'active pos-left' : ''}">
          <span class="pos-dir">← Gauche</span>
          Autocuiseur
        </div>
        <div class="smartlid-pos ${active === 'center' ? 'active pos-center' : ''}">
          <span class="pos-dir">● Centre</span>
          Combi-vapeur
        </div>
        <div class="smartlid-pos ${active === 'right' ? 'active pos-right' : ''}">
          <span class="pos-dir">Droite →</span>
          Friteuse / Cuiseur
        </div>
      </div>
    </div>
  `;
}

function renderTm6Card(tm6, keyPrefix) {
  if (!tm6) return '';
  return `
    <div class="device-card device-tm6">
      <div class="row-between">
        <span class="badge badge-sage-solid">Thermomix TM6 • Manuel</span>
        <span class="badge badge-white">Wi-Fi coupé</span>
      </div>

      ${tm6.ingredient ? `
        <div class="device-info-row">
          <strong>À mettre dans le bol</strong>
          ${escapeHtml(tm6.ingredient)}
        </div>
      ` : ''}

      <div class="device-params">
        <div class="param-box">
          <p class="param-label">Temps</p>
          <p class="param-value">${escapeHtml(tm6.time || '—')}</p>
        </div>
        <div class="param-box">
          <p class="param-label">Temp.</p>
          <p class="param-value">${escapeHtml(tm6.temp || '—')}</p>
        </div>
        <div class="param-box">
          <p class="param-label">Vitesse</p>
          <p class="param-value">${escapeHtml(tm6.speed || '—')}</p>
        </div>
      </div>

      <div>
        ${tm6.reverse
          ? '<span class="reverse-pill">↺ Sens inverse : OUI (à activer !)</span>'
          : '<span class="badge badge-white">Sens normal (sans sens inverse)</span>'}
      </div>

      ${renderChecklist(`${keyPrefix}_tm6chk`, 'Checklist physique TM6', tm6.checklist)}
      ${tm6.timerSec ? renderTimerWidget(`${keyPrefix}_tm6`, tm6.timerSec, 'TM6', 'sage') : ''}
    </div>
  `;
}

function renderNinjaCard(ninja, keyPrefix) {
  if (!ninja) return '';
  const waitHighlight = ninja.slider === 'center' || ninja.slider === 'left';
  return `
    <div class="device-card device-ninja">
      <div class="row-between">
        <span class="badge badge-terra-solid">Ninja OL750EU • SmartLid</span>
        <span class="badge badge-white">1 couvercle</span>
      </div>

      ${renderSmartLidSlider(ninja.slider)}

      <div class="device-info-list">
        ${ninja.accessory ? `
          <div class="device-info-row">
            <strong>Accessoire exact</strong>
            ${escapeHtml(ninja.accessory)}
          </div>
        ` : ''}
        ${ninja.liquid ? `
          <div class="device-info-row">
            <strong>Liquide dans la cuve</strong>
            ${escapeHtml(ninja.liquid)}
          </div>
        ` : ''}
        ${ninja.program ? `
          <div class="device-info-row">
            <strong>Programme exact</strong>
            ${escapeHtml(ninja.program)}
          </div>
        ` : ''}
      </div>

      <div class="device-params cols-2">
        <div class="param-box">
          <p class="param-label">Temp. / Pression</p>
          <p class="param-value">${escapeHtml(ninja.tempOrPressure || '—')}</p>
        </div>
        <div class="param-box">
          <p class="param-label">Temps</p>
          <p class="param-value">${escapeHtml(ninja.time || '—')}</p>
        </div>
      </div>

      ${ninja.releaseOrWait ? `
        <div class="${waitHighlight ? 'device-alert' : 'device-info-row'}">
          ${waitHighlight ? '' : '<strong>Ouverture / Décompression</strong>'}
          ${waitHighlight ? '⚠ ' : ''}${escapeHtml(ninja.releaseOrWait)}
        </div>
      ` : ''}

      ${ninja.probeNote ? `
        <div class="device-info-row">
          <strong>Thermosonde numérique</strong>
          ${escapeHtml(ninja.probeNote)}
        </div>
      ` : ''}

      ${renderChecklist(`${keyPrefix}_ninjachk`, 'Checklist physique OL750EU', ninja.checklist)}
      ${ninja.timerSec ? renderTimerWidget(`${keyPrefix}_ninja`, ninja.timerSec, 'OL750EU', 'terra') : ''}
    </div>
  `;
}

function renderTonight() {
  const el = document.getElementById('tab-tonight');
  const recipe = getRecipeById(state.weeklyPlan[state.selectedDayIndex] || 'r1');
  if (!recipe) {
    el.innerHTML = '<div class="card">Chargement des recettes…</div>';
    return;
  }
  const safeStepIdx = Math.min(state.currentStep, recipe.steps.length - 1);
  state.currentStep = safeStepIdx;
  const step = recipe.steps[safeStepIdx];
  const totalSteps = recipe.steps.length;

  const dayChips = DAYS_SHORT.map((d, i) => `
    <button type="button" class="btn-chip ${i === state.selectedDayIndex ? 'active' : ''}"
      onclick="selectTonightDay(${i})">${d}</button>
  `).join('');

  const ingHtml = recipe.ingredients.map((ing) => {
    const k = `${recipe.id}_${ing.name.toLowerCase()}`;
    const checked = !!state.checkedTonightIngs[k];
    return `
          <label class="ing-row">
        <span class="ing-left">
          <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleTonightIng('${escapeJsAttr(k)}')" />
          <span class="ing-name ${checked ? 'checked' : ''}">${escapeHtml(ing.name)}</span>
        </span>
        <span class="ing-qty">${escapeHtml(ing.qty)} ${escapeHtml(ing.unit)}</span>
      </label>
    `;
  }).join('');

  let mainHtml = '';
  if (state.tonightView === 'step') {
    const dots = recipe.steps.map((_, i) => `
      <button type="button"
        class="step-dot ${i === safeStepIdx ? 'current' : (i < safeStepIdx ? 'done' : '')}"
        onclick="state.currentStep=${i};saveState();renderTonight();"
        aria-label="Étape ${i + 1}"></button>
    `).join('');

    const hasBoth = step.tm6 && step.ninja;
    const keyPrefix = `${recipe.id}_s${safeStepIdx}`;
    const devicesHtml = (step.tm6 || step.ninja) ? `
      <div class="devices-grid ${hasBoth ? 'two-col' : ''}">
        ${renderTm6Card(step.tm6, keyPrefix)}
        ${renderNinjaCard(step.ninja, keyPrefix)}
      </div>
    ` : '';

    mainHtml = `
      <div class="card card-lg">
        <div class="row-between" style="margin-bottom:16px">
          <span class="step-kicker">Étape ${safeStepIdx + 1} sur ${totalSteps}</span>
          <div class="step-dots">${dots}</div>
        </div>

        <h3 class="step-headline">${escapeHtml(step.title)}</h3>

        <ul class="step-bullets">
          ${(step.bullets || []).map((b) => `
            <li>
              <span class="bullet-dot"></span>
              <span>${escapeHtml(b)}</span>
            </li>
          `).join('')}
        </ul>

        ${devicesHtml}

        <div class="toddler-box">
          <span class="badge badge-sage-solid" style="padding:6px 11px;font-size:0.82rem;">Adaptation 2 ans</span>
          <p>${escapeHtml(step.toddlerTip || recipe.toddlerNote)}</p>
        </div>

        <div class="step-nav-grid">
          <button type="button" class="btn btn-cream btn-lg" onclick="stepChange(-1)" ${safeStepIdx === 0 ? 'disabled' : ''}>
            ← Précédent
          </button>
          ${safeStepIdx === totalSteps - 1 ? `
            <button type="button" class="btn btn-sage btn-lg" onclick="finishMeal()">
              Terminer ♥
            </button>
          ` : `
            <button type="button" class="btn btn-terra btn-lg" onclick="stepChange(1)">
              Suivant →
            </button>
          `}
        </div>
      </div>
    `;
  } else {
    mainHtml = `
      <div class="card card-lg" style="display:flex;flex-direction:column;gap:20px;">
        <div>
          <h3 style="margin:0 0 10px;font-size:1.05rem;">Ingrédients sur le plan de travail</h3>
          <div style="background:var(--cream);border-radius:16px;padding:6px 14px;border:1px solid var(--border);">${ingHtml}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px;">
          <h3 style="margin:0;font-size:1.05rem;">Toutes les étapes</h3>
          ${recipe.steps.map((s, idx) => `
            <div class="overview-step">
              <div class="wrap-row mb-1">
                <span class="step-num-badge">${idx + 1}</span>
                <strong style="font-size:1.04rem">${escapeHtml(s.title)}</strong>
              </div>
              <ul style="margin:6px 0 0 22px;padding:0;font-size:0.95rem;line-height:1.45;">
                ${(s.bullets || []).map((b) => `<li style="margin-bottom:4px">${escapeHtml(b)}</li>`).join('')}
              </ul>
              ${(s.tm6 || s.ninja) ? `
                <div class="wrap-row mt-1">
                  ${s.tm6 ? `<span class="badge badge-sage">TM6 : ${escapeHtml(s.tm6.time)} • ${escapeHtml(s.tm6.temp)} • ${escapeHtml(s.tm6.speed)}${s.tm6.reverse ? ' ↺' : ''}</span>` : ''}
                  ${s.ninja ? `<span class="badge badge-terra">OL750EU (${escapeHtml(s.ninja.sliderLabel || s.ninja.slider)}) : ${escapeHtml(s.ninja.program)} • ${escapeHtml(s.ninja.time)}</span>` : ''}
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>
        <div class="toddler-box" style="margin-top:0">
          <span class="badge badge-sage-solid">Adaptation 2 ans</span>
          <p>${escapeHtml(recipe.toddlerNote)}</p>
        </div>
      </div>
    `;
  }

  el.innerHTML = `
    <div class="row-between">
      <div class="scroll-row">${dayChips}</div>
      <div class="segment">
        <button type="button" class="segment-btn ${state.tonightView === 'step' ? 'active' : ''}" onclick="setTonightView('step')">Pas-à-pas</button>
        <button type="button" class="segment-btn ${state.tonightView === 'full' ? 'active' : ''}" onclick="setTonightView('full')">Vue complète</button>
      </div>
    </div>

    <div class="card">
      <div class="row-between">
        <div>
          <div class="wrap-row">
            <span class="badge badge-cream">${DAYS[state.selectedDayIndex]}</span>
            <span class="badge badge-terra">${recipe.activeTimeMin || recipe.totalTimeMin} min actif • ${recipe.totalTimeMin || recipe.activeTimeMin} min total</span>
            ${recipe.devices.map((d) => `<span class="badge ${d === 'TM6' ? 'badge-sage' : 'badge-terra'}">${escapeHtml(d)}</span>`).join('')}
          </div>
          <h2 class="h-dish">${escapeHtml(recipe.title)}</h2>
          ${recipe.defrostTip ? `<p class="defrost-line">❄ Anticipation : ${escapeHtml(recipe.defrostTip)}</p>` : ''}
        </div>

        <button type="button" class="btn btn-cream btn-sm"
          onclick="state.ingredientsOpen=!state.ingredientsOpen;saveState();renderTonight();">
          Ingrédients (${recipe.ingredients.length}) ${state.ingredientsOpen ? '▲' : '▼'}
        </button>
      </div>
    </div>

    ${state.ingredientsOpen && state.tonightView === 'step' ? `
      <div class="card" style="padding:10px 18px;">${ingHtml}</div>
    ` : ''}

    ${mainHtml}
  `;
}

/* ================= TAB 2: SEMAINE ================= */
function toggleFridgeChip(chip) {
  const idx = state.fridgeSelected.indexOf(chip);
  if (idx >= 0) state.fridgeSelected.splice(idx, 1);
  else state.fridgeSelected.push(chip);
  saveState();
  renderWeek();
}

function autoProposeWeek() {
  const pool = allRecipes();
  if (pool.length === 0) return;
  const scored = pool.map((r) => {
    const hay = `${r.title} ${(r.ingredients || []).map((i) => i.name).join(' ')}`.toLowerCase();
    const matches = state.fridgeSelected.filter((c) => hay.includes(c.toLowerCase())).length;
    return { id: r.id, score: matches + (r.isFavorite ? 0.5 : 0) + Math.random() * 0.25 };
  });
  scored.sort((a, b) => b.score - a.score);
  const nextPlan = [];
  for (let i = 0; i < 5; i++) {
    nextPlan.push(scored[i % scored.length].id);
  }
  state.weeklyPlan = nextPlan;
  state.selectedDayIndex = getDefaultWeekdayIndex();
  state.currentStep = 0;
  saveState();
  renderWeek();
  renderNavigation();
  syncPlanToWorkerSilent();
  showToast('5 dîners proposés selon votre frigo et congélo !', '✨');
}

function openMealPicker(dayIdx) {
  pickerTargetDay = dayIdx;
  document.getElementById('picker-day-name').textContent = DAYS[dayIdx];
  const list = document.getElementById('picker-list');
  list.innerHTML = allRecipes().map((r) => `
    <button type="button" class="picker-item ${state.weeklyPlan[dayIdx] === r.id ? 'selected' : ''}"
      onclick="setDayRecipe(${dayIdx}, '${escapeHtml(r.id)}')">
      <div>
        <div style="font-weight:800;font-size:0.98rem;">${escapeHtml(r.title)}</div>
        <div class="muted-text" style="margin-top:3px;">
          ${r.activeTimeMin || r.totalTimeMin} min actif • ${r.devices.join(' + ')} • ${escapeHtml(r.source)}
        </div>
      </div>
      <span class="badge badge-white" style="color:var(--terra)">Choisir</span>
    </button>
  `).join('');
  openModal('modal-picker');
}

function setDayRecipe(dayIdx, recipeId) {
  state.weeklyPlan[dayIdx] = recipeId;
  saveState();
  closeModal('modal-picker');
  renderWeek();
  renderNavigation();
  syncPlanToWorkerSilent();
  showToast(`${DAYS[dayIdx]} mis à jour !`);
}

function renderWeek() {
  const el = document.getElementById('tab-week');
  const chipsHtml = FRIDGE_CHIPS.map((chip) => {
    const active = state.fridgeSelected.includes(chip);
    return `
          <button type="button" class="btn-chip ${active ? 'active-sage' : ''}"
        onclick="toggleFridgeChip('${escapeJsAttr(chip)}')">
        ${active ? '✓ ' : '+ '}${escapeHtml(chip)}
      </button>
    `;
  }).join('');

  const rowsHtml = DAYS.map((day, idx) => {
    const r = getRecipeById(state.weeklyPlan[idx]);
    if (!r) return '';
    return `
      <div class="card week-row">
        <div style="display:flex;align-items:flex-start;gap:14px;min-width:0;">
          <div class="day-tile">
            <span class="dt-day">${DAYS_SHORT[idx]}</span>
            <span class="dt-min">${r.totalTimeMin || r.activeTimeMin}m</span>
          </div>
          <div style="min-width:0;">
            <div style="font-size:1.05rem;font-weight:800;line-height:1.25;">${escapeHtml(r.title)}</div>
            <div class="wrap-row mt-1">
              ${r.devices.map((d) => `<span class="badge ${d === 'TM6' ? 'badge-sage' : 'badge-terra'}">${escapeHtml(d)}</span>`).join('')}
              <span class="badge badge-cream">2 ans ✓</span>
              <span class="badge badge-white">${r.activeTimeMin || r.totalTimeMin} min actif</span>
            </div>
            ${r.defrostTip ? `<p class="defrost-line">❄ Matin : ${escapeHtml(r.defrostTip)}</p>` : ''}
          </div>
        </div>
        <div class="wrap-row" style="flex-shrink:0;">
          <button type="button" class="btn btn-cream btn-sm" onclick="openMealPicker(${idx})">Changer</button>
          <button type="button" class="btn btn-terra btn-sm" onclick="state.selectedDayIndex=${idx};state.currentStep=0;switchTab('tonight');">Cuisiner →</button>
        </div>
      </div>
    `;
  }).join('');

  el.innerHTML = `
    <div class="card">
      <span class="badge badge-terra mb-1">Dimanche • Planifier en 2 minutes</span>
      <h2 class="h-page">Qu’avez-vous au frigo et au congélo ?</h2>
      <p class="muted-text mt-1" style="margin-bottom:14px;">Touchez les ingrédients disponibles pour proposer automatiquement 5 dîners adaptés :</p>
      <div class="wrap-row" style="margin-bottom:16px;">${chipsHtml}</div>
      <button type="button" class="btn btn-sage" onclick="autoProposeWeek()">
        ✨ Proposer 5 dîners adaptés
      </button>
    </div>

    <div style="display:flex;flex-direction:column;gap:12px;">
      ${rowsHtml}
    </div>

    <div class="card card-ink row-between">
      <div>
        <div style="font-weight:800;font-size:1.05rem;">Le menu est validé ?</div>
        <p style="margin:3px 0 0;font-size:0.84rem;color:rgba(255,255,255,0.78);">Vos ingrédients sont déjà fusionnés et classés par magasin Bring!.</p>
      </div>
      <button type="button" class="btn btn-terra" onclick="switchTab('courses')">
        Voir les courses →
      </button>
    </div>
  `;
}

/* ================= TAB 3: RECETTES ================= */
function toggleFavorite(id) {
  const r = getRecipeById(id);
  state.favoriteOverrides[id] = !r.isFavorite;
  saveState();
  renderRecipes();
  showToast(state.favoriteOverrides[id] ? 'Ajoutée aux favoris ♥' : 'Retirée des favoris', state.favoriteOverrides[id] ? '♥' : '○');
}

function deleteUserRecipe(id) {
  state.userRecipes = state.userRecipes.filter((r) => r.id !== id);
  const fallbackId = allRecipes()[0]?.id || 'r1';
  state.weeklyPlan = state.weeklyPlan.map((wid) => (wid === id ? fallbackId : wid));
  saveState();
  renderRecipes();
  renderNavigation();
  showToast('Recette ajoutée supprimée');
}

function downloadRecipesJson() {
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString().slice(0, 10),
    devices: {
      tm6: { label: 'Thermomix TM6', mode: 'Manuel uniquement (Wi-Fi coupé, sans Cookidoo)' },
      ninja: { label: 'Ninja Foodi MAX SmartLid', model: 'OL750EU (14-en-1, 1 seul couvercle intelligent)' }
    },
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
  showToast('Fichier recipes.json téléchargé !');
}

function renderRecipes() {
  const el = document.getElementById('tab-recipes');
  const pool = allRecipes();
  const filters = [
    { k: 'all', label: 'Toutes' },
    { k: 'fast', label: '≤ 25 min' },
    { k: 'both', label: 'TM6 + OL750EU' },
    { k: 'tm6', label: 'TM6 seul' },
    { k: 'ninja', label: 'OL750EU seul' },
    { k: 'fav', label: 'Favoris ♥' }
  ];

  const q = state.recipeSearch.trim().toLowerCase();
  const filtered = pool.filter((r) => {
    if (q && !`${r.title} ${(r.ingredients || []).map((i) => i.name).join(' ')}`.toLowerCase().includes(q)) return false;
    if (state.recipeFilter === 'fast' && (r.totalTimeMin || r.activeTimeMin) > 25) return false;
    if (state.recipeFilter === 'both' && r.devices.length < 2) return false;
    if (state.recipeFilter === 'tm6' && !(r.devices.length === 1 && r.devices[0] === 'TM6')) return false;
    if (state.recipeFilter === 'ninja' && !(r.devices.length === 1 && r.devices[0] === 'OL750EU')) return false;
    if (state.recipeFilter === 'fav' && !r.isFavorite) return false;
    return true;
  });

  const cards = filtered.map((r) => `
    <div class="card recipe-card">
      <div>
        <div class="row-between" style="align-items:flex-start;">
          <div class="wrap-row">
            ${r.devices.map((d) => `<span class="badge ${d === 'TM6' ? 'badge-sage' : 'badge-terra'}">${escapeHtml(d)}</span>`).join('')}
            <span class="badge badge-cream">${r.activeTimeMin || r.totalTimeMin}m actif</span>
          </div>
          <button type="button" class="fav-btn ${r.isFavorite ? 'is-fav' : ''}" onclick="toggleFavorite('${escapeHtml(r.id)}')" aria-label="Favori">
            ${r.isFavorite ? '♥' : '♡'}
          </button>
        </div>
        <h3>${escapeHtml(r.title)}</h3>
        <p><strong>2 ans :</strong> ${escapeHtml(r.toddlerNote)}</p>
      </div>
      <div class="recipe-card-foot">
        <span class="muted-text" style="font-size:0.74rem;font-weight:700;">${escapeHtml(r.source)}</span>
        <div class="wrap-row">
          ${String(r.id).startsWith('u_') ? `<button type="button" class="btn btn-cream btn-sm" onclick="deleteUserRecipe('${escapeHtml(r.id)}')" title="Supprimer">✕</button>` : ''}
          <button type="button" class="btn btn-terra btn-sm" onclick="state.weeklyPlan[state.selectedDayIndex]='${escapeHtml(r.id)}';state.currentStep=0;switchTab('tonight');">
            Cuisiner
          </button>
        </div>
      </div>
    </div>
  `).join('');

  el.innerHTML = `
    <div class="card row-between">
      <div>
        <h2 class="h-page">Mes recettes (${pool.length})</h2>
        <p class="muted-text mt-1">Stockées dans <code>recipes.json</code> pour en ajouter à l’infini sans jamais casser l’appli.</p>
      </div>
      <div class="wrap-row">
        <button type="button" class="btn btn-cream btn-sm" onclick="downloadRecipesJson()">Télécharger recipes.json</button>
        <button type="button" class="btn btn-terra" onclick="setAddMode('manual');openModal('modal-add-recipe');">+ Ajouter une recette</button>
      </div>
    </div>

    <div style="display:flex;flex-direction:column;gap:10px;">
      <input type="text" class="input" value="${escapeHtml(state.recipeSearch)}"
        oninput="state.recipeSearch=this.value;renderRecipes();"
        placeholder="Rechercher un plat ou un ingrédient (ex : saumon, brocoli)..." />
      <div class="scroll-row">
        ${filters.map((f) => `
          <button type="button" class="btn-chip ${state.recipeFilter === f.k ? 'active' : ''}"
            onclick="state.recipeFilter='${f.k}';renderRecipes();">${f.label}</button>
        `).join('')}
      </div>
    </div>

    <div class="recipes-grid">
      ${cards || '<div class="card muted-text" style="grid-column:1/-1;text-align:center;">Aucune recette trouvée.</div>'}
    </div>
  `;
}

function setAddMode(mode) {
  state.addMode = mode;
  document.querySelectorAll('#modal-add-recipe .segment-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.addmode === mode);
  });
  renderAddModalBody();
}

function renderAddModalBody() {
  const body = document.getElementById('add-recipe-body');
  if (state.addMode === 'manual') {
    body.innerHTML = `
      <div>
        <label class="field-label">Nom du plat</label>
        <input id="man-title" class="input" type="text" placeholder="Ex : Filet mignon fondant & carottes" />
      </div>
      <div class="form-grid-2">
        <div>
          <label class="field-label">Temps actif (min)</label>
          <input id="man-time" class="input" type="number" value="25" min="5" max="90" />
        </div>
        <div>
          <label class="field-label">Appareil(s)</label>
          <select id="man-dev" class="select">
            <option value="both">TM6 + OL750EU</option>
            <option value="tm6">TM6 seul</option>
            <option value="ninja">OL750EU seul</option>
          </select>
        </div>
      </div>
      <div class="form-grid-2">
        <div>
          <label class="field-label">Position curseur OL750EU</label>
          <select id="man-slider" class="select">
            <option value="right">Droite — Friteuse / Cuiseur</option>
            <option value="center">Centre — Combi-vapeur (attente 5 min)</option>
            <option value="left">Gauche — Autocuiseur (PRESSURE)</option>
          </select>
        </div>
        <div>
          <label class="field-label">Accessoire OL750EU</label>
          <select id="man-acc" class="select">
            <option>Cuve 7,5 L + panier Crousti 4,7 L</option>
            <option>Cuve 7,5 L seule</option>
            <option>Cuve 7,5 L + grille réversible (basse) + plat multi-usage</option>
            <option>Cuve 7,5 L + grille réversible (haute)</option>
          </select>
        </div>
      </div>
      <div>
        <label class="field-label">Ingrédients (1 par ligne : Nom | Qté | Unité | Magasin)</label>
        <textarea id="man-ings" class="textarea" placeholder="Carottes bio | 500 | g | NaturéO&#10;Blancs de poulet | 400 | g | Costco"></textarea>
        <p class="field-hint">Magasins reconnus : NaturéO, Costco, Picard, Dépannage</p>
      </div>
      <div>
        <label class="field-label">Adaptation 2 ans</label>
        <input id="man-toddler" class="input" type="text" placeholder="Ex : Prélever avant de saler, couper en petits dés." />
      </div>
      <div>
        <label class="field-label">Rappel décongélation (pour le brief de 7 h)</label>
        <input id="man-defrost" class="input" type="text" placeholder="Ex : Sortir le poulet du congélateur ce matin (ou : Rien à décongeler)." />
      </div>
      <button type="button" class="btn btn-terra btn-full" onclick="saveManualRecipe()">Enregistrer dans mes recettes</button>
    `;
  } else if (state.addMode === 'cookomix') {
    body.innerHTML = `
      <div class="card card-sage-soft" style="padding:14px;">
        <strong style="font-size:0.9rem;">Comment ajouter une recette Cookomix en 10 secondes :</strong>
        <p class="muted-text mt-1">Collez le lien ci-dessous puis cliquez sur « Copier la demande ». Envoyez-moi ce texte dans notre conversation : je créerai la vraie fiche TM6 manuel + OL750EU + Adaptation 2 ans directement dans votre fichier <code>recipes.json</code> !</p>
      </div>
      <div>
        <label class="field-label">Lien Cookomix</label>
        <input id="cookomix-url" class="input" type="url" placeholder="https://www.cookomix.com/recettes/..." />
      </div>
      <button type="button" class="btn btn-sage btn-full" onclick="copyCookomixPrompt()">Copier la demande pour l’assistant</button>
    `;
  } else {
    body.innerHTML = `
      <div class="card card-sage-soft" style="padding:14px;">
        <strong style="font-size:0.9rem;">Depuis une photo ou une envie :</strong>
        <p class="muted-text mt-1">Décrivez ce que vous voulez cuisiner (ou préparez une photo de votre frigo / livre), copiez la demande et envoyez-la-moi : je l’ajouterai proprement à <code>recipes.json</code>.</p>
      </div>
      <div>
        <label class="field-label">Votre envie ou liste d’ingrédients</label>
        <textarea id="idea-text" class="textarea" placeholder="Ex : J’ai envie d’un parmentier de poisson sans crème avec des poireaux."></textarea>
      </div>
      <button type="button" class="btn btn-sage btn-full" onclick="copyIdeaPrompt()">Copier la demande pour l’assistant</button>
    `;
  }
}

function copyCookomixPrompt() {
  const url = (document.getElementById('cookomix-url')?.value || '').trim();
  if (!url) {
    showToast('Collez d’abord un lien Cookomix', '!');
    return;
  }
  const msg = `Ajoute cette recette Cookomix dans recipes.json (TM6 manuel sans Wi-Fi, Ninja OL750EU guidé physiquement, sans lactose lourd, sans sucre raffiné, Adaptation 2 ans, ingrédients classés dans NaturéO/Costco/Picard/Dépannage, et rappel décongélation pour le brief de 7 h) : ${url}`;
  copyText(msg, 'Demande copiée ! Collez-la dans le chat.');
}

function copyIdeaPrompt() {
  const idea = (document.getElementById('idea-text')?.value || '').trim();
  if (!idea) {
    showToast('Écrivez votre envie de plat', '!');
    return;
  }
  const msg = `Crée cette nouvelle recette dans recipes.json (TM6 manuel sans Wi-Fi, Ninja OL750EU guidé physiquement, 25-30 min actif max, sans lactose lourd, sans sucre raffiné, Adaptation 2 ans, ingrédients classés dans NaturéO/Costco/Picard/Dépannage, et rappel décongélation pour le brief de 7 h) : ${idea}`;
  copyText(msg, 'Demande copiée ! Collez-la dans le chat.');
}

function saveManualRecipe() {
  const title = (document.getElementById('man-title')?.value || '').trim();
  if (!title) {
    showToast('Ajoutez un nom de plat', '!');
    return;
  }
  const activeTimeMin = parseInt(document.getElementById('man-time')?.value || '25', 10);
  const devVal = document.getElementById('man-dev')?.value || 'both';
  const devices = devVal === 'both' ? ['TM6', 'OL750EU'] : (devVal === 'tm6' ? ['TM6'] : ['OL750EU']);
  const slider = document.getElementById('man-slider')?.value || 'right';
  const accessory = document.getElementById('man-acc')?.value || 'Cuve 7,5 L + panier Crousti 4,7 L';
  const toddlerNote = (document.getElementById('man-toddler')?.value || '').trim() || 'Prélever avant d’ajouter le sel.';
  const defrostTip = (document.getElementById('man-defrost')?.value || '').trim() || 'Rien à décongeler.';
  const rawIngs = (document.getElementById('man-ings')?.value || '').trim();

  const ingredients = rawIngs
    ? rawIngs.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
        const parts = line.split('|').map((p) => p.trim());
        const store = STORES.includes(parts[3]) ? parts[3] : 'NaturéO';
        return {
          name: parts[0] || 'Ingrédient',
          qty: parseFloat(parts[1]) || 1,
          unit: parts[2] || 'u',
          store,
          aisle: 'Famille'
        };
      })
    : [{ name: 'Légumes de saison', qty: 400, unit: 'g', store: 'NaturéO', aisle: 'Fruits & Légumes' }];

  const sliderLabel = slider === 'left'
    ? 'Gauche — Autocuiseur (PRESSURE)'
    : slider === 'center'
      ? 'Centre — Combi-vapeur (COMBI-STEAM)'
      : 'Droite — Friteuse/Cuiseur';

  const cookingStep = {
    title: 'Cuisson',
    bullets: [`Lancer la cuisson avec ${devices.join(' et ')}.`],
    toddlerTip: toddlerNote
  };

  if (devices.includes('TM6')) {
    cookingStep.tm6 = {
      ingredient: 'Ingrédients de la recette',
      time: `${Math.max(5, activeTimeMin - 5)} min`,
      temp: '100 °C',
      speed: 'V1',
      reverse: false,
      timerSec: Math.max(5, activeTimeMin - 5) * 60,
      checklist: ['Wi-Fi du TM6 coupé', 'Gobelet doseur vérifié']
    };
  }
  if (devices.includes('OL750EU')) {
    cookingStep.ninja = {
      slider,
      sliderLabel,
      accessory,
      liquid: slider === 'right' ? 'Aucun liquide' : '150–200 ml d’eau au fond de la cuve',
      program: slider === 'left' ? 'Autocuiseur (Pressure)' : (slider === 'center' ? 'Frire & vapeur' : 'Frire sans huile'),
      tempOrPressure: slider === 'left' ? 'HAUTE pression (HI)' : '195 °C',
      time: `${Math.max(5, activeTimeMin - 7)} min`,
      releaseOrWait: slider === 'center'
        ? 'Attendre 5 min après la fin avant d’ouvrir le couvercle.'
        : (slider === 'left' ? 'Décompression naturelle 5 min puis Quick Release.' : 'Ouvrir directement à la fin.'),
      probeNote: 'Thermosonde non utilisée : vérifier que le bouchon est bien remis.',
      timerSec: Math.max(5, activeTimeMin - 7) * 60,
      checklist: ['Position du curseur vérifiée', 'Accessoire exact en place', 'Bouchon thermosonde remis']
    };
  }

  state.userRecipes.unshift({
    id: `u_${Date.now()}`,
    title,
    activeTimeMin,
    totalTimeMin: activeTimeMin,
    servings: '2 adultes + 1 enfant (2 ans)',
    devices,
    source: 'Ajout maison',
    isFavorite: false,
    lactoseFree: true,
    refinedSugarFree: true,
    defrostTip,
    toddlerNote,
    tags: ['Maison'],
    ingredients,
    steps: [
      { title: 'Préparation', bullets: ['Laver et couper les ingrédients.'], toddlerTip: toddlerNote },
      cookingStep,
      { title: 'Service & part 2 ans', bullets: ['Servir chaud.'], toddlerTip: toddlerNote }
    ]
  });

  saveState();
  closeModal('modal-add-recipe');
  renderRecipes();
  renderNavigation();
  showToast('Recette ajoutée ! Pensez à télécharger recipes.json pour la garder pour toujours.');
}

/* ================= TAB 4: COURSES (4 LISTES BRING!) ================= */
function getConsolidatedGroceries() {
  const map = new Map();
  state.weeklyPlan.forEach((rid, dayIdx) => {
    const r = getRecipeById(rid);
    if (!r) return;
    (r.ingredients || []).forEach((ing) => {
      const key = `${ing.name.trim().toLowerCase()}__${(ing.unit || '').trim().toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          name: ing.name,
          qty: Number(ing.qty) || 1,
          unit: ing.unit || '',
          store: STORES.includes(ing.store) ? ing.store : 'Dépannage',
          aisle: ing.aisle || 'Divers',
          days: [DAYS_SHORT[dayIdx]]
        });
      } else {
        const existing = map.get(key);
        existing.qty += Number(ing.qty) || 0;
        if (!existing.days.includes(DAYS_SHORT[dayIdx])) existing.days.push(DAYS_SHORT[dayIdx]);
      }
    });
  });

  state.extraCourses.forEach((ex, idx) => {
    const key = `extra_${idx}_${ex.name.trim().toLowerCase()}`;
    map.set(key, { key, ...ex, days: ['Ajout'] });
  });

  return Array.from(map.values());
}

function toggleCourseCheck(key) {
  state.checkedIngredients[key] = !state.checkedIngredients[key];
  saveState();
  renderCourses();
  renderNavigation();
}

function clearCheckedCourses() {
  state.checkedIngredients = {};
  state.extraCourses = [];
  saveState();
  renderCourses();
  renderNavigation();
  showToast('Liste remise à zéro !');
}

function addExtraCourse() {
  const inp = document.getElementById('extra-course-name');
  const store = document.getElementById('extra-course-store')?.value || 'Dépannage';
  const name = (inp?.value || '').trim();
  if (!name) return;
  state.extraCourses.push({ name, qty: 1, unit: 'u', store, aisle: 'Ajout rapide' });
  inp.value = '';
  saveState();
  renderCourses();
  renderNavigation();
  showToast(`${name} ajouté (${store})`);
}

function copyBringList(onlyStore = null) {
  const items = getConsolidatedGroceries().filter((i) => !state.checkedIngredients[i.key]);
  const stores = onlyStore ? [onlyStore] : STORES;
  let text = onlyStore ? `🛒 ${onlyStore.toUpperCase()} (Bring!)\n` : '🛒 LISTE DE COURSES FAMILLE (Bring!)\n';
  let count = 0;

  stores.forEach((st) => {
    const stItems = items.filter((i) => i.store === st);
    if (stItems.length) {
      if (!onlyStore) text += `\n【 ${st} 】\n`;
      stItems.forEach((i) => {
        count++;
        const qtyStr = i.unit ? ` (${i.qty} ${i.unit})` : '';
        text += `- ${i.name}${qtyStr}\n`;
      });
    }
  });

  if (count === 0) {
    showToast('Aucun article restant à copier !', '○');
    return;
  }
  copyText(text.trim(), onlyStore ? `Liste ${onlyStore} copiée !` : 'Liste complète copiée pour Bring! ✓');
}

function showJsonLdModal() {
  const r = getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
  if (!r) return;
  const obj = {
    '@context': 'https://schema.org/',
    '@type': 'Recipe',
    name: r.title,
    prepTime: `PT${r.activeTimeMin || r.totalTimeMin}M`,
    totalTime: `PT${r.totalTimeMin || r.activeTimeMin}M`,
    recipeYield: r.servings || '3 portions',
    recipeCategory: 'Dîner Famille',
    recipeIngredient: (r.ingredients || []).map((i) => `${i.qty} ${i.unit} ${i.name}`.trim()),
    recipeInstructions: (r.steps || []).map((s) => ({
      '@type': 'HowToStep',
      name: s.title,
      text: (s.bullets || []).join(' ')
    }))
  };
  document.getElementById('jsonld-content').textContent = JSON.stringify(obj, null, 2);
  openModal('modal-jsonld');
}

function copyJsonLd() {
  copyText(document.getElementById('jsonld-content').textContent, 'JSON-LD copié !');
}

function renderCourses() {
  const el = document.getElementById('tab-courses');
  const items = getConsolidatedGroceries();
  const total = items.length;
  const done = items.filter((i) => state.checkedIngredients[i.key]).length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  const storeTabs = ['all', ...STORES].map((st) => {
    const count = st === 'all' ? items.length : items.filter((i) => i.store === st).length;
    const active = state.coursesFilterStore === st;
    return `
      <button type="button" class="btn-chip ${active ? 'active' : ''}"
        onclick="state.coursesFilterStore='${st}';renderCourses();">
        ${st === 'all' ? 'Tous' : st} (${count})
      </button>
    `;
  }).join('');

  const storesToShow = state.coursesFilterStore === 'all' ? STORES : [state.coursesFilterStore];
  const storeCards = storesToShow.map((st) => {
    const stItems = items.filter((i) => i.store === st);
    if (!stItems.length) return '';
    return `
      <div class="card">
        <div class="row-between" style="margin-bottom:8px;">
          <div class="wrap-row">
            <h3 style="margin:0;font-size:1.1rem;font-weight:800;">${st}</h3>
            <span class="badge badge-cream">${stItems.length} article${stItems.length > 1 ? 's' : ''}</span>
          </div>
          <button type="button" class="btn btn-cream btn-sm" onclick="copyBringList('${st}')">Copier ${st}</button>
        </div>
        <div>
          ${stItems.map((item) => {
            const checked = !!state.checkedIngredients[item.key];
            return `
              <label class="ing-row">
                <div class="ing-left">
                  <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleCourseCheck('${escapeJsAttr(item.key)}')" />
                  <div style="min-width:0;">
                    <div class="ing-name ${checked ? 'checked' : ''}">${escapeHtml(item.name)}</div>
                    <p class="ing-meta">${escapeHtml(item.aisle)} • ${item.days.join(' · ')}</p>
                  </div>
                </div>
                <span class="ing-qty">${escapeHtml(item.qty)} ${escapeHtml(item.unit)}</span>
              </label>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');

  el.innerHTML = `
    <div class="card card-terra-soft" style="display:flex;flex-direction:column;gap:14px;">
      <div class="row-between">
        <div>
          <span class="badge badge-terra-solid mb-1">4 listes Bring!</span>
          <h2 class="h-page">Liste consolidée (${done}/${total} cochés)</h2>
        </div>
        <div class="wrap-row">
          <button type="button" class="btn btn-terra" onclick="copyBringList()">Copier la liste</button>
          <button type="button" class="btn btn-white btn-sm" onclick="showJsonLdModal()">Export JSON-LD</button>
        </div>
      </div>
      <div class="progress-bg"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div class="row-between">
        <p class="muted-text" style="color:var(--ink);">
          <strong>En magasin, on garde Bring! :</strong> vos 5 dîners fusionnent leurs doublons ici, classés dans NaturéO, Costco, Picard et Dépannage.
        </p>
        ${done > 0 || state.extraCourses.length > 0 ? `<button type="button" class="btn btn-cream btn-sm" onclick="clearCheckedCourses()">Tout décocher</button>` : ''}
      </div>
    </div>

    <div class="card" style="padding:14px;">
      <div class="grid-add-bar">
        <input id="extra-course-name" class="input" type="text" placeholder="Ajouter un produit manquant..."
          onkeydown="if(event.key==='Enter') addExtraCourse();" />
        <select id="extra-course-store" class="select" style="max-width:170px;">
          ${STORES.map((s) => `<option value="${s}">${s}</option>`).join('')}
        </select>
        <button type="button" class="btn btn-ink" onclick="addExtraCourse()">Ajouter</button>
      </div>
    </div>

    <div class="scroll-row">${storeTabs}</div>
    <div style="display:flex;flex-direction:column;gap:14px;">${storeCards}</div>
  `;
}

/* ================= TAB 5: BRIEF 7 H (NOTIFICATIONS DIRECTES PWA) ================= */
function updateBriefSetting(field, value) {
  state.brief[field] = value;
  saveState();
  renderBrief();
  syncPlanToWorkerSilent();
}

function toggleBriefDay(dayIdx) {
  const days = new Set(state.brief.days || [0, 1, 2, 3, 4]);
  if (days.has(dayIdx)) days.delete(dayIdx);
  else days.add(dayIdx);
  state.brief.days = Array.from(days).sort((a, b) => a - b);
  saveState();
  renderBrief();
  syncPlanToWorkerSilent();
}

async function promptInstallPwa() {
  if (!deferredInstallPrompt) {
    showToast('Sur Android Chrome : menu ⋮ → « Installer l’application »', 'i');
    return;
  }
  deferredInstallPrompt.prompt();
  const res = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  if (res && res.outcome === 'accepted') {
    showToast('Application installée sur votre écran !');
  }
  renderBrief();
}

async function testLocalNotification() {
  if (!('Notification' in window)) {
    showToast('Ce navigateur ne gère pas les notifications (utilisez Chrome sur Android).', '!');
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    showToast('Notification refusée — autorisez-la dans les réglages du navigateur.', '!');
    return;
  }
  const todayIdx = getDefaultWeekdayIndex();
  const r = getRecipeById(state.weeklyPlan[todayIdx]);
  const title = `Ce soir : ${r.title}`;
  const body = `${r.activeTimeMin || r.totalTimeMin} min actif • ${r.defrostTip || 'Rien à décongeler.'}`;
  const opts = {
    body,
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag: 'morning-brief-test',
    data: { url: `./index.html?tab=tonight&day=${todayIdx}` }
  };

  if (swRegistration && swRegistration.showNotification) {
    await swRegistration.showNotification(title, opts);
    showToast('Notification de test envoyée !');
  } else {
    new Notification(title, opts);
    showToast('Notification de test envoyée !');
  }
  renderBrief();
}

function syncPlanToWorkerSilent() {
  const url = (state.brief.workerUrl || '').trim();
  if (!url) return;
  const planSummary = DAYS.map((day, idx) => {
    const r = getRecipeById(state.weeklyPlan[idx]);
    return { day, idx, title: r?.title || '', timeMin: r?.activeTimeMin || 25, defrostTip: r?.defrostTip || '' };
  });
  fetch(`${url.replace(/\/$/, '')}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ brief: state.brief, plan: planSummary })
  }).catch(() => {});
}

function resetAllLocalData() {
  if (!confirm('Réinitialiser vos choix locaux (menu, courses cochées, réglages) ? Les recettes de recipes.json resteront intactes.')) {
    return;
  }
  Object.values(timerIntervals).forEach(clearInterval);
  timerIntervals = {};
  timerState = {};
  state = structuredClone(defaultState);
  saveState();
  renderAll();
  showToast('Réglages locaux réinitialisés !');
}

function renderBrief() {
  const el = document.getElementById('tab-brief');
  const todayIdx = getDefaultWeekdayIndex();
  const todayRecipe = getRecipeById(state.weeklyPlan[todayIdx]);
  const notifPerm = ('Notification' in window) ? Notification.permission : 'unsupported';
  const permLabel = notifPerm === 'granted'
    ? 'Autorisées ✓'
    : (notifPerm === 'denied' ? 'Bloquées (à réactiver)' : (notifPerm === 'unsupported' ? 'Indisponibles ici' : 'Pas encore activées'));
  const workerReady = !!(state.brief.workerUrl || '').trim();

  el.innerHTML = `
    <div class="split-2">
      <div class="card" style="display:flex;flex-direction:column;gap:16px;">
        <div>
          <span class="badge badge-sage mb-1">Notification directe PWA • 0 €</span>
          <h2 class="h-page">Brief du matin (${escapeHtml(state.brief.time)})</h2>
          <p class="muted-text mt-1">Un clic sur la notification ouvre directement l’écran <strong>« Ce soir »</strong> sur le bon dîner.</p>
        </div>

        <label class="switch-row">
          <div>
            <strong style="display:block;font-size:0.95rem;">Activer le rappel du matin</strong>
            <span class="muted-text">Plat du soir + rappel décongélation</span>
          </div>
          <input type="checkbox" ${state.brief.enabled ? 'checked' : ''} onchange="updateBriefSetting('enabled', this.checked)" />
        </label>

        <div class="form-grid-2">
          <div>
            <label class="field-label">Heure du brief</label>
            <input type="time" class="input" value="${escapeHtml(state.brief.time)}"
              onchange="updateBriefSetting('time', this.value || '07:00')" />
          </div>
          <div>
            <label class="field-label">Autorisation Android / Navigateur</label>
            <div class="input" style="display:flex;align-items:center;font-weight:700;background:var(--cream);">${permLabel}</div>
          </div>
        </div>

        <div>
          <label class="field-label">Jours d’envoi</label>
          <div class="wrap-row">
            ${DAYS_SHORT.map((d, i) => `
              <button type="button" class="btn-chip ${(state.brief.days || []).includes(i) ? 'active-sage' : ''}"
                onclick="toggleBriefDay(${i})">${d}</button>
            `).join('')}
          </div>
        </div>

        <div class="wrap-row">
          <button type="button" class="btn btn-terra" onclick="testLocalNotification()">
            Tester la notification maintenant
          </button>
          <button type="button" class="btn btn-cream" onclick="promptInstallPwa()">
            ${deferredInstallPrompt ? 'Installer sur l’écran d’accueil' : 'Aide pour installer'}
          </button>
        </div>

        <div class="card card-amber-soft" style="padding:14px;">
          <strong style="font-size:0.9rem;">Envoi automatique appli fermée (Étape 3)</strong>
          <p class="muted-text mt-1" style="color:#6B3F08;">
            Statut actuel : <strong>${workerReady ? 'Serveur gratuit connecté ✓' : 'En attente de l’étape 3 (Cloudflare gratuit)'}</strong>.
            Une fois l’étape 3 faite, votre téléphone recevra la notification tous les matins à ${escapeHtml(state.brief.time)} même si l’application est complètement fermée.
          </p>
        </div>
      </div>

      <div>
        <div class="phone-frame">
          <div class="phone-screen">
            <div style="display:flex;justify-content:space-between;font-size:0.74rem;font-weight:800;color:var(--ink);">
              <span>${escapeHtml(state.brief.time)}</span>
              <span>Android • Aperçu</span>
            </div>
            <div class="phone-notif">
              <div class="notif-head">
                <span class="notif-app">● Cuisine &amp; Courses</span>
                <span>maintenant</span>
              </div>
              <div style="font-size:0.98rem;font-weight:800;line-height:1.25;">
                Ce soir : ${escapeHtml(todayRecipe?.title || 'Dîner de la semaine')}
              </div>
              <div style="font-size:0.84rem;color:var(--muted);line-height:1.35;">
                ${todayRecipe?.activeTimeMin || 25} min actif • ${escapeHtml(todayRecipe?.defrostTip || 'Rien à décongeler.')}
              </div>
              <button type="button" class="btn btn-terra btn-sm btn-full mt-1"
                onclick="state.selectedDayIndex=${todayIdx};state.currentStep=0;switchTab('tonight');">
                Ouvrir « Ce soir » →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="card row-between">
      <p class="muted-text">Votre fichier de recettes <code>recipes.json</code> reste séparé de vos réglages de téléphone.</p>
      <button type="button" class="btn btn-cream btn-sm" onclick="resetAllLocalData()">Réinitialiser mes réglages locaux</button>
    </div>
  `;
}

/* ================= BOOTSTRAP & PWA HOOKS ================= */
function renderActiveTab() {
  if (state.activeTab === 'tonight') renderTonight();
  else if (state.activeTab === 'week') renderWeek();
  else if (state.activeTab === 'recipes') renderRecipes();
  else if (state.activeTab === 'courses') renderCourses();
  else if (state.activeTab === 'brief') renderBrief();
}

function renderAll() {
  renderNavigation();
  renderActiveTab();
  renderFloatingTimers();
  updateWakeLockUI();
}

function applyUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  const day = params.get('day');
  if (tab && ['tonight', 'week', 'recipes', 'courses', 'brief'].includes(tab)) {
    state.activeTab = tab;
  }
  if (day === 'today') {
    state.selectedDayIndex = getDefaultWeekdayIndex();
    state.currentStep = 0;
  } else if (day !== null && !Number.isNaN(Number(day))) {
    const idx = Math.max(0, Math.min(4, Number(day)));
    state.selectedDayIndex = idx;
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
      notice.innerHTML = '⚠ <span><strong>Aperçu direct détecté :</strong> le navigateur bloque la lecture directe de <code>recipes.json</code> depuis un double-clic. À l’<strong>étape 2</strong> (mise en ligne gratuite sur GitHub Pages), vos 8 recettes complètes, l’installation Android et les notifications fonctionneront parfaitement.</span>';
    }
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (state.activeTab === 'brief') renderBrief();
});

window.addEventListener('DOMContentLoaded', async () => {
  applyUrlParams();
  await loadRecipesJson();
  renderAll();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    try {
      swRegistration = await navigator.serviceWorker.register('./sw.js');
    } catch (e) {
      // ignore registration error in preview
    }
  }
});
