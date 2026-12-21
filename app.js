/* =====================================================================
   Cuisine & Courses — Édition Magazine Familial
   Thermomix TM6 (manuel, Wi-Fi coupé) & Ninja Foodi MAX SmartLid OL750EU
   ===================================================================== */

const STORAGE_KEY = 'cuisine_courses_pwa_v1';
const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'];
const DAYS_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven'];
const STORES = ['NaturéO', 'Costco', 'Picard', 'Dépannage'];
const FRIDGE_CHIPS = [
  'Potimarron', 'Poulet', 'Saumon', 'Brocoli', 'Lentilles corail',
  'Courgette', 'Cabillaud', 'Patate douce', 'Bœuf', 'Dinde', 'Épinards', 'Riz'
];

const FALLBACK_RECIPES = [
  {
    id: 'r1',
    image: 'https://images.unsplash.com/photo-1695459003933-4a1b59009355?auto=format&fit=crop&w=1100&q=82',
    title: 'Poulet rôti & velouté de potimarron',
    activeTimeMin: 20,
    totalTimeMin: 25,
    servings: '2 adultes + 1 enfant (2 ans)',
    devices: ['TM6', 'OL750EU'],
    source: 'Maison',
    isFavorite: true,
    defrostTip: 'Si vos blancs de poulet sont congelés, passez-les au frigo ce matin.',
    toddlerNote: 'Prélever le velouté nature avant de saler. Couper le poulet en petits dés moelleux.',
    ingredients: [
      { name: 'Potimarron bio', qty: 600, unit: 'g', store: 'NaturéO', aisle: 'Fruits & Légumes' },
      { name: 'Blancs de poulet', qty: 450, unit: 'g', store: 'Costco', aisle: 'Viandes' }
    ],
    steps: [
      {
        title: 'Ouvrir l’appli en ligne pour afficher vos 8 recettes',
        bullets: ['Cette vue directe depuis un dossier local ne charge pas encore le fichier de recettes complet.']
      }
    ]
  }
];

const defaultState = {
  activeTab: 'tonight',
  selectedDayIndex: getDefaultWeekdayIndex(),
  tonightView: 'step',
  currentStep: 0,
  ingredientsOpen: false,
  fridgeOpen: false,
  weeklyPlan: ['r1', 'r2', 'r3', 'r4', 'r5'],
  userRecipes: [],
  favoriteOverrides: {},
  fridgeSelected: ['Potimarron', 'Poulet', 'Saumon', 'Brocoli'],
  recipeSearch: '',
  recipeFilter: 'all',
  coursesFilterStore: 'all',
  checkedIngredients: {},
  checkedTonightIngs: {},
  checkedHardware: {},
  extraCourses: [],
  addMode: 'manual',
  brief: {
    enabled: true,
    time: '09:00',
    days: [0, 1, 2, 3, 4],
    workerUrl: ''
  }
};

let baseRecipes = [];
let state = loadState();
let timerIntervals = {};
let timerState = {};
let wakeLockObj = null;
let wakeLockWanted = false;
let deferredInstallPrompt = null;
let swRegistration = null;

function getDefaultWeekdayIndex() {
  const jsDay = new Date().getDay();
  if (jsDay >= 1 && jsDay <= 5) return jsDay - 1;
  return 0;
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
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
}

function allRecipes() {
  const merged = [...state.userRecipes, ...baseRecipes];
  return merged.map((r) => ({
    ...r,
    image: r.image || '',
    isFavorite: Object.prototype.hasOwnProperty.call(state.favoriteOverrides, r.id)
      ? !!state.favoriteOverrides[r.id]
      : !!r.isFavorite
  }));
}

function getRecipeById(id) {
  const list = allRecipes();
  return list.find((r) => r.id === id) || list[0];
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsAttr(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '&quot;')
    .replace(/\n/g, ' ');
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function renderDishPhoto(recipe, altPrefix = '') {
  if (!recipe || !recipe.image) {
    const word = (recipe && recipe.title ? recipe.title.split(' ')[0] : 'Maison');
    return `<div class="photo-fallback">${escapeHtml(word)}</div>`;
  }
  return `<img src="${escapeHtml(recipe.image)}" alt="${escapeHtml((altPrefix ? altPrefix + ' — ' : '') + (recipe.title || 'Plat'))}" loading="lazy" onerror="this.outerHTML='<div class=&quot;photo-fallback&quot;>Maison</div>'" />`;
}

function showToast(msg, icon = '·') {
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
    if ('vibrate' in navigator) navigator.vibrate([220, 100, 220, 100, 280]);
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
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.48);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.52);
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
    showToast('Écran libre de se mettre en veille');
  } else {
    wakeLockWanted = true;
    await requestWakeLock();
    updateWakeLockUI();
    showToast('Écran maintenu allumé pour la cuisine');
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLockWanted) requestWakeLock();
});

/* ================= PARALLEL TIMERS ================= */
function getTimerObj(key, defaultSec, label, accent) {
  if (!timerState[key]) {
    timerState[key] = { key, label: label || 'Minuteur', remaining: defaultSec, total: defaultSec, running: false, accent: accent || 'sage' };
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
        showToast(`${t.label} terminé`);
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
  timerState[key] = { key, label: label || 'Minuteur', remaining: defaultSec, total: defaultSec, running: false, accent: accent || 'sage' };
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
    <div class="floating-timer-item">
      <span>${escapeHtml(t.label)}</span>
      <span class="ft-time">${formatMMSS(t.remaining)}</span>
      <button type="button" onclick="toggleTimer('${escapeJsAttr(t.key)}', ${t.total}, '${escapeJsAttr(t.label)}', '${t.accent}')">
        ${t.running ? 'Pause' : 'Reprendre'}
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
  document.querySelectorAll('.nav-link').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
  const activePanel = document.getElementById(`tab-${state.activeTab}`);
  if (activePanel) activePanel.classList.remove('hidden');

  const consolidated = getConsolidatedGroceries();
  const uncheckedCount = consolidated.filter((i) => !state.checkedIngredients[i.key]).length;
  const badge = document.getElementById('nav-courses-badge');
  if (badge) badge.textContent = uncheckedCount > 0 ? uncheckedCount : '';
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
    const stepEl = document.getElementById('active-step-anchor');
    if (stepEl) stepEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  showToast('Bon appétit en famille');
}

function renderTimerWidget(key, sec, label, accent) {
  const t = getTimerObj(key, sec, label, accent);
  const pct = t.total > 0 ? ((t.total - t.remaining) / t.total) * 100 : 0;
  const safeLabel = escapeJsAttr(label);
  return `
    <div class="timer-box">
      <div class="timer-top">
        <span id="timer-disp-${key}" class="timer-digits">${formatMMSS(t.remaining)}</span>
        <div class="timer-actions">
          <button type="button" id="timer-btn-${key}" class="timer-btn-main ${accent}"
            onclick="toggleTimer('${escapeJsAttr(key)}', ${sec}, '${safeLabel}', '${accent}')">
            ${t.running ? 'Pause' : (t.remaining === 0 ? 'Relancer' : 'Démarrer')}
          </button>
          <button type="button" class="timer-btn-text" title="+1 minute"
            onclick="addTimerMinute('${escapeJsAttr(key)}', 60, ${sec}, '${safeLabel}', '${accent}')">+1m</button>
          <button type="button" class="timer-btn-text" title="Réinitialiser"
            onclick="resetTimer('${escapeJsAttr(key)}', ${sec}, '${safeLabel}', '${accent}')">↺</button>
        </div>
      </div>
      <div class="timer-track">
        <div id="timer-bar-${key}" class="timer-fill ${accent}" style="width:${pct}%"></div>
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
            <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleHardwareCheck('${escapeJsAttr(key)}')" />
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
    <div class="slider-diagram">
      <p class="slider-caption">Curseur SmartLid</p>
      <div class="slider-rail">
        <div class="slider-stop ${active === 'left' ? 'active stop-left' : ''}">
          <span>Gauche</span>
          Autocuiseur
        </div>
        <div class="slider-stop ${active === 'center' ? 'active stop-center' : ''}">
          <span>Centre</span>
          Combi-vapeur
        </div>
        <div class="slider-stop ${active === 'right' ? 'active stop-right' : ''}">
          <span>Droite</span>
          Friteuse / Cuiseur
        </div>
      </div>
    </div>
  `;
}

function renderTm6Sheet(tm6, keyPrefix) {
  if (!tm6) return '';
  return `
    <div class="device-sheet device-tm6">
      <div class="device-head">
        <h4 class="device-name">Thermomix TM6</h4>
        <span class="device-mode">Manuel · Wi-Fi coupé</span>
      </div>

      ${tm6.ingredient ? `
        <div class="spec-note">
          <strong>Dans le bol</strong>
          ${escapeHtml(tm6.ingredient)}
        </div>
      ` : ''}

      <div class="specs-row">
        <div>
          <span class="spec-label">Temps</span>
          <span class="spec-val">${escapeHtml(tm6.time || '—')}</span>
        </div>
        <div>
          <span class="spec-label">Temp.</span>
          <span class="spec-val">${escapeHtml(tm6.temp || '—')}</span>
        </div>
        <div>
          <span class="spec-label">Vitesse</span>
          <span class="spec-val">${escapeHtml(tm6.speed || '—')}</span>
        </div>
      </div>

      ${tm6.reverse
        ? '<div class="reverse-callout">↺ Activer le sens inverse</div>'
        : '<div class="muted-text" style="font-size:0.82rem;">Sens normal (couteaux standards)</div>'}

      ${renderChecklist(`${keyPrefix}_tm6chk`, 'Avant de lancer', tm6.checklist)}
      ${tm6.timerSec ? renderTimerWidget(`${keyPrefix}_tm6`, tm6.timerSec, 'TM6', 'sage') : ''}
    </div>
  `;
}

function renderNinjaSheet(ninja, keyPrefix) {
  if (!ninja) return '';
  const waitHighlight = ninja.slider === 'center' || ninja.slider === 'left';
  return `
    <div class="device-sheet device-ninja">
      <div class="device-head">
        <h4 class="device-name">Ninja OL750EU</h4>
        <span class="device-mode">SmartLid</span>
      </div>

      ${renderSmartLidSlider(ninja.slider)}

      ${ninja.accessory ? `
        <div class="spec-note">
          <strong>Accessoire</strong>
          ${escapeHtml(ninja.accessory)}
        </div>
      ` : ''}
      ${ninja.liquid ? `
        <div class="spec-note">
          <strong>Liquide dans la cuve</strong>
          ${escapeHtml(ninja.liquid)}
        </div>
      ` : ''}
      ${ninja.program ? `
        <div class="spec-note">
          <strong>Programme</strong>
          ${escapeHtml(ninja.program)}
        </div>
      ` : ''}

      <div class="specs-row cols-2">
        <div>
          <span class="spec-label">Temp. / Pression</span>
          <span class="spec-val">${escapeHtml(ninja.tempOrPressure || '—')}</span>
        </div>
        <div>
          <span class="spec-label">Temps</span>
          <span class="spec-val">${escapeHtml(ninja.time || '—')}</span>
        </div>
      </div>

      ${ninja.releaseOrWait ? `
        <div class="${waitHighlight ? 'spec-alert' : 'spec-note'}">
          ${waitHighlight ? '' : '<strong>Ouverture</strong>'}
          ${escapeHtml(ninja.releaseOrWait)}
        </div>
      ` : ''}

      ${ninja.probeNote ? `
        <div class="spec-note">
          <strong>Thermosonde</strong>
          ${escapeHtml(ninja.probeNote)}
        </div>
      ` : ''}

      ${renderChecklist(`${keyPrefix}_ninjachk`, 'Avant de lancer', ninja.checklist)}
      ${ninja.timerSec ? renderTimerWidget(`${keyPrefix}_ninja`, ninja.timerSec, 'OL750EU', 'terra') : ''}
    </div>
  `;
}

function renderTonight() {
  const el = document.getElementById('tab-tonight');
  const recipe = getRecipeById(state.weeklyPlan[state.selectedDayIndex] || 'r1');
  if (!recipe) {
    el.innerHTML = '<p class="muted-text">Chargement du carnet…</p>';
    return;
  }

  const safeStepIdx = Math.min(state.currentStep, recipe.steps.length - 1);
  state.currentStep = safeStepIdx;
  const step = recipe.steps[safeStepIdx];
  const totalSteps = recipe.steps.length;
  const progressPct = Math.round(((safeStepIdx + 1) / totalSteps) * 100);

  const dayTabs = DAYS_SHORT.map((d, i) => `
    <button type="button" class="underline-tab ${i === state.selectedDayIndex ? 'active' : ''}"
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

  let bodyHtml = '';
  if (state.tonightView === 'step') {
    const hasBoth = step.tm6 && step.ninja;
    const keyPrefix = `${recipe.id}_s${safeStepIdx}`;
    const devicesHtml = (step.tm6 || step.ninja) ? `
      <div class="devices-grid ${hasBoth ? 'two-col' : ''}">
        ${renderTm6Sheet(step.tm6, keyPrefix)}
        ${renderNinjaSheet(step.ninja, keyPrefix)}
      </div>
    ` : '';

    bodyHtml = `
      <div id="active-step-anchor" class="step-section">
        <div>
          <div class="step-header" style="margin-bottom:10px;">
            <span class="step-number">Étape ${String(safeStepIdx + 1).padStart(2, '0')} <span>/ ${String(totalSteps).padStart(2, '0')}</span></span>
            <span class="muted-text" style="font-size:0.8rem;">${escapeHtml(recipe.title)}</span>
          </div>
          <div class="step-progress-line">
            <div class="step-progress-fill" style="width:${progressPct}%"></div>
          </div>
        </div>

        <h3 class="step-headline">${escapeHtml(step.title)}</h3>

        <ul class="step-bullets">
          ${(step.bullets || []).map((b, i) => `
            <li>
              <span class="step-bullet-mark">${i + 1}.</span>
              <span>${escapeHtml(b)}</span>
            </li>
          `).join('')}
        </ul>

        ${devicesHtml}

        <div class="toddler-margin">
          <span class="toddler-margin-label">Pour notre 2 ans</span>
          <p>${escapeHtml(step.toddlerTip || recipe.toddlerNote)}</p>
        </div>

        <div class="step-footer">
          <button type="button" class="btn-outline btn-lg" onclick="stepChange(-1)" ${safeStepIdx === 0 ? 'disabled' : ''}>
            ← Précédent
          </button>
          ${safeStepIdx === totalSteps - 1 ? `
            <button type="button" class="btn-solid btn-sage btn-lg" onclick="finishMeal()">
              Bon appétit
            </button>
          ` : `
            <button type="button" class="btn-solid btn-lg" onclick="stepChange(1)">
              Suivant →
            </button>
          `}
        </div>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="ingredients-drawer">
        <h3 class="drawer-heading">Sur le plan de travail</h3>
        <div class="ing-grid">${ingHtml}</div>
      </div>

      <div>
        ${recipe.steps.map((s, idx) => `
          <div class="overview-step">
            <h4 class="overview-step-title"><span>${String(idx + 1).padStart(2, '0')}</span>${escapeHtml(s.title)}</h4>
            <ul class="step-bullets" style="font-size:1rem;gap:8px;">
              ${(s.bullets || []).map((b) => `<li><span class="step-bullet-mark">·</span><span>${escapeHtml(b)}</span></li>`).join('')}
            </ul>
            ${(s.tm6 || s.ninja) ? `
              <p class="muted-text" style="margin-top:10px;font-size:0.84rem;">
                ${s.tm6 ? `<strong>TM6</strong> ${escapeHtml(s.tm6.time)} · ${escapeHtml(s.tm6.temp)} · ${escapeHtml(s.tm6.speed)}${s.tm6.reverse ? ' ↺' : ''}` : ''}
                ${s.tm6 && s.ninja ? ' &nbsp;|&nbsp; ' : ''}
                ${s.ninja ? `<strong>OL750EU</strong> ${escapeHtml(s.ninja.program)} · ${escapeHtml(s.ninja.time)}` : ''}
              </p>
            ` : ''}
          </div>
        `).join('')}
      </div>

      <div class="toddler-margin">
        <span class="toddler-margin-label">Pour notre 2 ans</span>
        <p>${escapeHtml(recipe.toddlerNote)}</p>
      </div>
    `;
  }

  el.innerHTML = `
    <div class="tonight-topbar">
      <div class="day-tabs">${dayTabs}</div>
      <div class="wrap-row" style="gap:16px;">
        <button type="button" class="filter-tag ${state.tonightView === 'step' ? 'active' : ''}" onclick="setTonightView('step')">Pas-à-pas</button>
        <button type="button" class="filter-tag ${state.tonightView === 'full' ? 'active' : ''}" onclick="setTonightView('full')">Recette entière</button>
      </div>
    </div>

    <div class="tonight-hero">
      <div class="hero-photo-frame">
        ${renderDishPhoto(recipe, DAYS[state.selectedDayIndex])}
      </div>
      <div class="hero-copy">
        <span class="eyebrow">${DAYS[state.selectedDayIndex]} · ${recipe.activeTimeMin || recipe.totalTimeMin} min actif</span>
        <h2 class="hero-title">${escapeHtml(recipe.title)}</h2>
        <p class="hero-meta">${recipe.devices.join(' & ')} · ${escapeHtml(recipe.servings || '2 adultes + 1 enfant')}</p>
        ${recipe.defrostTip ? `<p class="hero-defrost">${escapeHtml(recipe.defrostTip)}</p>` : ''}
        <div class="hero-actions">
          ${state.tonightView === 'step' ? `
            <button type="button" class="btn-text" onclick="state.ingredientsOpen=!state.ingredientsOpen;saveState();renderTonight();">
              ${state.ingredientsOpen ? 'Masquer les ingrédients' : `Ingrédients (${recipe.ingredients.length})`}
            </button>
          ` : ''}
          <button type="button" class="btn-text" onclick="openMealPicker(${state.selectedDayIndex})">
            Changer de plat
          </button>
        </div>
      </div>
    </div>

    ${state.ingredientsOpen && state.tonightView === 'step' ? `
      <div class="ingredients-drawer">
        <h3 class="drawer-heading">Sur le plan de travail</h3>
        <div class="ing-grid">${ingHtml}</div>
      </div>
    ` : ''}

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
  const pool = allRecipes();
  if (!pool.length) return;
  const scored = pool.map((r) => {
    const hay = `${r.title} ${(r.ingredients || []).map((i) => i.name).join(' ')}`.toLowerCase();
    const matches = state.fridgeSelected.filter((c) => hay.includes(c.toLowerCase())).length;
    return { id: r.id, score: matches + (r.isFavorite ? 0.5 : 0) + Math.random() * 0.25 };
  });
  scored.sort((a, b) => b.score - a.score);
  state.weeklyPlan = Array.from({ length: 5 }, (_, i) => scored[i % scored.length].id);
  state.selectedDayIndex = getDefaultWeekdayIndex();
  state.currentStep = 0;
  saveState();
  renderWeek();
  renderNavigation();
  showToast('Nouveau menu de la semaine composé');
}

function openMealPicker(dayIdx) {
  document.getElementById('picker-day-name').textContent = DAYS[dayIdx];
  const list = document.getElementById('picker-list');
  list.innerHTML = allRecipes().map((r) => `
    <button type="button" class="picker-row" onclick="setDayRecipe(${dayIdx}, '${escapeJsAttr(r.id)}')">
      <div class="picker-thumb">${renderDishPhoto(r)}</div>
      <div>
        <span class="picker-title">${escapeHtml(r.title)}</span>
        <span class="muted-text" style="font-size:0.78rem;">${r.activeTimeMin || r.totalTimeMin} min · ${r.devices.join(' & ')}</span>
      </div>
      <span class="eyebrow" style="color:${state.weeklyPlan[dayIdx] === r.id ? 'var(--sage-dark)' : 'var(--terra)'};">
        ${state.weeklyPlan[dayIdx] === r.id ? 'Choisi' : 'Choisir'}
      </span>
    </button>
  `).join('');
  openModal('modal-picker');
}

function setDayRecipe(dayIdx, recipeId) {
  state.weeklyPlan[dayIdx] = recipeId;
  saveState();
  closeModal('modal-picker');
  renderAll();
  showToast(`${DAYS[dayIdx]} mis à jour`);
}

function renderWeek() {
  const el = document.getElementById('tab-week');
  const rowsHtml = DAYS.map((day, idx) => {
    const r = getRecipeById(state.weeklyPlan[idx]);
    if (!r) return '';
    return `
      <div class="week-item">
        <div class="week-thumb">${renderDishPhoto(r, day)}</div>
        <div style="min-width:0;">
          <span class="week-day">${day}</span>
          <h3 class="week-dish-title">${escapeHtml(r.title)}</h3>
          <p class="week-meta">${r.activeTimeMin || r.totalTimeMin} min actif · ${r.devices.join(' & ')}</p>
          ${r.defrostTip ? `<p class="week-defrost">${escapeHtml(r.defrostTip)}</p>` : ''}
        </div>
        <div class="week-actions">
          <button type="button" class="btn-text" onclick="openMealPicker(${idx})">Changer</button>
          <button type="button" class="btn-outline btn-sm" onclick="state.selectedDayIndex=${idx};state.currentStep=0;switchTab('tonight');">Cuisiner →</button>
        </div>
      </div>
    `;
  }).join('');

  el.innerHTML = `
    <div class="row-between" style="align-items:flex-end;">
      <div>
        <span class="eyebrow">Lundi à vendredi</span>
        <h2 class="page-title">La table de la semaine</h2>
      </div>
      <button type="button" class="btn-text" onclick="state.fridgeOpen=!state.fridgeOpen;saveState();renderWeek();">
        ${state.fridgeOpen ? 'Fermer le frigo' : 'Selon ce que j’ai au frigo +'}
      </button>
    </div>

    ${state.fridgeOpen ? `
      <div class="fridge-drawer">
        <p class="muted-text">Cochez les ingrédients que vous avez déjà sous la main :</p>
        <div class="wrap-row" style="gap:16px;">
          ${FRIDGE_CHIPS.map((chip) => {
            const active = state.fridgeSelected.includes(chip);
            return `<button type="button" class="filter-tag ${active ? 'active-sage' : ''}" onclick="toggleFridgeChip('${escapeJsAttr(chip)}')">${active ? '✓ ' : ''}${escapeHtml(chip)}</button>`;
          }).join('')}
        </div>
        <div>
          <button type="button" class="btn-solid btn-sage btn-sm" onclick="autoProposeWeek()">Composer les 5 dîners</button>
        </div>
      </div>
    ` : '<hr class="hairline" />'}

    <div class="week-list">${rowsHtml}</div>

    <div class="row-between" style="padding-top:8px;">
      <p class="muted-text">Les ingrédients de vos cinq dîners sont déjà regroupés par magasin.</p>
      <button type="button" class="btn-solid" onclick="switchTab('courses')">Voir la liste de courses →</button>
    </div>
  `;
}

/* ================= TAB 3 : RECETTES (GALERIE MAGAZINE) ================= */
function toggleFavorite(id) {
  const r = getRecipeById(id);
  state.favoriteOverrides[id] = !r.isFavorite;
  saveState();
  renderRecipes();
}

function deleteUserRecipe(id) {
  state.userRecipes = state.userRecipes.filter((r) => r.id !== id);
  const fallbackId = allRecipes()[0]?.id || 'r1';
  state.weeklyPlan = state.weeklyPlan.map((wid) => (wid === id ? fallbackId : wid));
  saveState();
  renderRecipes();
  renderNavigation();
  showToast('Recette retirée du carnet');
}

function downloadRecipesJson() {
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString().slice(0, 10),
    devices: {
      tm6: { label: 'Thermomix TM6', mode: 'Manuel uniquement (Wi-Fi coupé)' },
      ninja: { label: 'Ninja Foodi MAX SmartLid', model: 'OL750EU' }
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
  showToast('Fichier recipes.json téléchargé');
}

function renderRecipes() {
  const el = document.getElementById('tab-recipes');
  const pool = allRecipes();
  const filters = [
    { k: 'all', label: 'Toutes' },
    { k: 'fast', label: '≤ 25 min' },
    { k: 'both', label: 'TM6 & OL750EU' },
    { k: 'tm6', label: 'TM6' },
    { k: 'ninja', label: 'OL750EU' },
    { k: 'fav', label: 'Favoris' }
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
    <article class="recipe-tile">
      <button type="button" class="recipe-tile-img" onclick="state.weeklyPlan[state.selectedDayIndex]='${escapeJsAttr(r.id)}';state.currentStep=0;switchTab('tonight');">
        ${renderDishPhoto(r)}
      </button>
      <div class="recipe-tile-head">
        <button type="button" class="recipe-tile-title" onclick="state.weeklyPlan[state.selectedDayIndex]='${escapeJsAttr(r.id)}';state.currentStep=0;switchTab('tonight');">
          ${escapeHtml(r.title)}
        </button>
        <button type="button" class="fav-icon ${r.isFavorite ? 'is-fav' : ''}" onclick="toggleFavorite('${escapeJsAttr(r.id)}')" aria-label="Favori">
          ${r.isFavorite ? '♥' : '♡'}
        </button>
      </div>
      <div class="row-between" style="gap:8px;">
        <p class="recipe-tile-meta">${r.activeTimeMin || r.totalTimeMin} min actif · ${r.devices.join(' & ')}</p>
        ${String(r.id).startsWith('u_') ? `<button type="button" class="btn-text" style="font-size:0.76rem;" onclick="deleteUserRecipe('${escapeJsAttr(r.id)}')">Retirer</button>` : ''}
      </div>
    </article>
  `).join('');

  el.innerHTML = `
    <div class="row-between" style="align-items:flex-end;">
      <div>
        <span class="eyebrow">${pool.length} recettes de famille</span>
        <h2 class="page-title">Le carnet de recettes</h2>
      </div>
      <button type="button" class="btn-solid" onclick="setAddMode('manual');openModal('modal-add-recipe');">+ Ajouter</button>
    </div>

    <div class="recipes-toolbar">
      <div class="recipes-toolbar-row">
        <div style="flex:1;max-width:360px;">
          <input type="text" class="input" value="${escapeHtml(state.recipeSearch)}"
            oninput="state.recipeSearch=this.value;renderRecipes();"
            placeholder="Rechercher un plat, un ingrédient…" />
        </div>
        <div class="scroll-row">
          ${filters.map((f) => `
            <button type="button" class="filter-tag ${state.recipeFilter === f.k ? 'active' : ''}"
              onclick="state.recipeFilter='${f.k}';renderRecipes();">${f.label}</button>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="recipes-grid">
      ${cards || '<p class="muted-text" style="grid-column:1/-1;">Aucune recette ne correspond à cette recherche.</p>'}
    </div>

    <div style="padding-top:16px;border-top:1px solid var(--rule);display:flex;justify-content:flex-end;">
      <button type="button" class="btn-text" onclick="downloadRecipesJson()">Sauvegarder le fichier de recettes</button>
    </div>
  `;
}

function setAddMode(mode) {
  state.addMode = mode;
  document.querySelectorAll('#modal-add-recipe .underline-tab').forEach((b) => {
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
            <option value="both">TM6 &amp; OL750EU</option>
            <option value="tm6">TM6 seul</option>
            <option value="ninja">OL750EU seul</option>
          </select>
        </div>
      </div>
      <div class="form-grid-2">
        <div>
          <label class="field-label">Curseur SmartLid</label>
          <select id="man-slider" class="select">
            <option value="right">Droite — Friteuse / Cuiseur</option>
            <option value="center">Centre — Combi-vapeur (5 min d’attente)</option>
            <option value="left">Gauche — Autocuiseur</option>
          </select>
        </div>
        <div>
          <label class="field-label">Accessoire OL750EU</label>
          <select id="man-acc" class="select">
            <option>Cuve 7,5 L + panier Crousti 4,7 L</option>
            <option>Cuve 7,5 L seule</option>
            <option>Cuve 7,5 L + grille basse + plat multi-usage</option>
            <option>Cuve 7,5 L + grille haute</option>
          </select>
        </div>
      </div>
      <div>
        <label class="field-label">Ingrédients (1 par ligne : Nom | Qté | Unité | Magasin)</label>
        <textarea id="man-ings" class="textarea" placeholder="Carottes bio | 500 | g | NaturéO&#10;Blancs de poulet | 400 | g | Costco"></textarea>
        <p class="field-hint">Magasins : NaturéO, Costco, Picard, Dépannage</p>
      </div>
      <div>
        <label class="field-label">Adaptation 2 ans</label>
        <input id="man-toddler" class="input" type="text" placeholder="Ex : Prélever avant de saler, couper en petits dés." />
      </div>
      <div>
        <label class="field-label">À anticiper le matin</label>
        <input id="man-defrost" class="input" type="text" placeholder="Ex : Sortir le poulet du congélateur ce matin." />
      </div>
      <button type="button" class="btn-solid btn-full" onclick="saveManualRecipe()">Ajouter au carnet</button>
    `;
  } else if (state.addMode === 'cookomix') {
    body.innerHTML = `
      <p class="muted-text" style="color:var(--ink-soft);">Collez un lien Cookomix ci-dessous pour préparer la demande à m’envoyer : je rédigerai la fiche complète adaptée au TM6 manuel, à l’OL750EU et à votre enfant de 2 ans.</p>
      <div>
        <label class="field-label">Lien Cookomix</label>
        <input id="cookomix-url" class="input" type="url" placeholder="https://www.cookomix.com/recettes/..." />
      </div>
      <button type="button" class="btn-solid btn-sage btn-full" onclick="copyCookomixPrompt()">Copier la demande</button>
    `;
  } else {
    body.innerHTML = `
      <p class="muted-text" style="color:var(--ink-soft);">Décrivez une envie ou une photo de plat : je vous écrirai la recette complète prête à cuisiner.</p>
      <div>
        <label class="field-label">Votre envie</label>
        <textarea id="idea-text" class="textarea" placeholder="Ex : Un parmentier de poisson doux avec des poireaux, sans crème."></textarea>
      </div>
      <button type="button" class="btn-solid btn-sage btn-full" onclick="copyIdeaPrompt()">Copier la demande</button>
    `;
  }
}

function copyCookomixPrompt() {
  const url = (document.getElementById('cookomix-url')?.value || '').trim();
  if (!url) return showToast('Collez d’abord un lien Cookomix', '!');
  copyText(`Ajoute cette recette Cookomix dans recipes.json (TM6 manuel sans Wi-Fi, Ninja OL750EU guidé physiquement, sans lactose lourd, sans sucre raffiné, Adaptation 2 ans, ingrédients NaturéO/Costco/Picard/Dépannage, rappel décongélation 9 h) : ${url}`, 'Demande copiée');
}

function copyIdeaPrompt() {
  const idea = (document.getElementById('idea-text')?.value || '').trim();
  if (!idea) return showToast('Écrivez votre envie', '!');
  copyText(`Crée cette nouvelle recette dans recipes.json (TM6 manuel sans Wi-Fi, Ninja OL750EU guidé physiquement, 25-30 min actif max, sans lactose lourd, sans sucre raffiné, Adaptation 2 ans, ingrédients NaturéO/Costco/Picard/Dépannage, rappel décongélation 9 h) : ${idea}`, 'Demande copiée');
}

function saveManualRecipe() {
  const title = (document.getElementById('man-title')?.value || '').trim();
  if (!title) return showToast('Ajoutez un nom de plat', '!');
  const activeTimeMin = parseInt(document.getElementById('man-time')?.value || '25', 10);
  const devVal = document.getElementById('man-dev')?.value || 'both';
  const devices = devVal === 'both' ? ['TM6', 'OL750EU'] : (devVal === 'tm6' ? ['TM6'] : ['OL750EU']);
  const slider = document.getElementById('man-slider')?.value || 'right';
  const accessory = document.getElementById('man-acc')?.value || 'Cuve 7,5 L + panier Crousti 4,7 L';
  const toddlerNote = (document.getElementById('man-toddler')?.value || '').trim() || 'Prélever avant de saler.';
  const defrostTip = (document.getElementById('man-defrost')?.value || '').trim() || 'Rien à décongeler.';
  const rawIngs = (document.getElementById('man-ings')?.value || '').trim();

  const ingredients = rawIngs
    ? rawIngs.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
        const parts = line.split('|').map((p) => p.trim());
        return {
          name: parts[0] || 'Ingrédient',
          qty: parseFloat(parts[1]) || 1,
          unit: parts[2] || 'u',
          store: STORES.includes(parts[3]) ? parts[3] : 'NaturéO',
          aisle: 'Famille'
        };
      })
    : [{ name: 'Légumes de saison', qty: 400, unit: 'g', store: 'NaturéO', aisle: 'Fruits & Légumes' }];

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
      checklist: ['Position du curseur vérifiée', 'Accessoire en place', 'Bouchon thermosonde remis']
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
    defrostTip,
    toddlerNote,
    ingredients,
    steps: [
      { title: 'Préparation', bullets: ['Laver et couper les ingrédients.'], toddlerTip: toddlerNote },
      cookingStep,
      { title: 'Service', bullets: ['Servir chaud.'], toddlerTip: toddlerNote }
    ]
  });

  saveState();
  closeModal('modal-add-recipe');
  renderRecipes();
  renderNavigation();
  showToast('Recette ajoutée au carnet');
}

/* ================= TAB 4 : COURSES ================= */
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
  showToast('Liste remise à zéro');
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
  let text = onlyStore ? `${onlyStore.toUpperCase()}\n` : 'LISTE DE COURSES\n';
  let count = 0;
  stores.forEach((st) => {
    const stItems = items.filter((i) => i.store === st);
    if (stItems.length) {
      if (!onlyStore) text += `\n— ${st} —\n`;
      stItems.forEach((i) => {
        count++;
        const qtyStr = i.unit ? ` (${i.qty} ${i.unit})` : '';
        text += `· ${i.name}${qtyStr}\n`;
      });
    }
  });
  if (!count) return showToast('Tout est déjà coché');
  copyText(text.trim(), onlyStore ? `Liste ${onlyStore} copiée` : 'Liste copiée pour Bring!');
}

function showJsonLdModal() {
  const r = getRecipeById(state.weeklyPlan[state.selectedDayIndex]);
  if (!r) return;
  const obj = {
    '@context': 'https://schema.org/',
    '@type': 'Recipe',
    name: r.title,
    totalTime: `PT${r.totalTimeMin || r.activeTimeMin}M`,
    recipeIngredient: (r.ingredients || []).map((i) => `${i.qty} ${i.unit} ${i.name}`.trim()),
    recipeInstructions: (r.steps || []).map((s) => ({ '@type': 'HowToStep', name: s.title, text: (s.bullets || []).join(' ') }))
  };
  document.getElementById('jsonld-content').textContent = JSON.stringify(obj, null, 2);
  openModal('modal-jsonld');
}

function copyJsonLd() {
  copyText(document.getElementById('jsonld-content').textContent, 'Format JSON-LD copié');
}

function renderCourses() {
  const el = document.getElementById('tab-courses');
  const items = getConsolidatedGroceries();
  const total = items.length;
  const done = items.filter((i) => state.checkedIngredients[i.key]).length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  const storeTabs = ['all', ...STORES].map((st) => {
    const count = st === 'all' ? items.length : items.filter((i) => i.store === st).length;
    return `
      <button type="button" class="filter-tag ${state.coursesFilterStore === st ? 'active' : ''}"
        onclick="state.coursesFilterStore='${st}';renderCourses();">
        ${st === 'all' ? 'Tous' : st} (${count})
      </button>
    `;
  }).join('');

  const storesToShow = state.coursesFilterStore === 'all' ? STORES : [state.coursesFilterStore];
  const storeSections = storesToShow.map((st) => {
    const stItems = items.filter((i) => i.store === st);
    if (!stItems.length) return '';
    return `
      <div>
        <div class="row-between" style="padding-bottom:8px;border-bottom:1.5px solid var(--ink);">
          <h3 class="store-title" style="margin:0;">${st}</h3>
          <button type="button" class="btn-text" style="font-size:0.78rem;" onclick="copyBringList('${st}')">Copier</button>
        </div>
        <div>
          ${stItems.map((item) => {
            const checked = !!state.checkedIngredients[item.key];
            return `
              <label class="ing-row">
                <div class="ing-left">
                  <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleCourseCheck('${escapeJsAttr(item.key)}')" />
                  <div>
                    <div class="ing-name ${checked ? 'checked' : ''}">${escapeHtml(item.name)}</div>
                    <p class="ing-meta">${item.days.join(' · ')}</p>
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
    <div class="courses-head">
      <div>
        <span class="eyebrow">Bring! · ${done} sur ${total} cochés</span>
        <h2 class="page-title">La liste du marché</h2>
      </div>
      <div class="wrap-row">
        <button type="button" class="btn-solid" onclick="copyBringList()">Copier la liste</button>
      </div>
    </div>

    <div class="progress-line"><div class="progress-fill" style="width:${pct}%"></div></div>

    <div class="quick-add-row">
      <div>
        <label class="field-label">Ajouter un produit</label>
        <input id="extra-course-name" class="input" type="text" placeholder="Ex : Bananes bio, pain au levain…"
          onkeydown="if(event.key==='Enter') addExtraCourse();" />
      </div>
      <div>
        <label class="field-label">Magasin</label>
        <select id="extra-course-store" class="select">
          ${STORES.map((s) => `<option value="${s}">${s}</option>`).join('')}
        </select>
      </div>
      <button type="button" class="btn-outline" onclick="addExtraCourse()">Ajouter</button>
    </div>

    <div class="row-between" style="padding-bottom:8px;border-bottom:1px solid var(--rule);">
      <div class="scroll-row">${storeTabs}</div>
      ${done > 0 || state.extraCourses.length > 0 ? '<button type="button" class="btn-text" onclick="clearCheckedCourses()">Tout décocher</button>' : ''}
    </div>

    <div class="stores-grid">${storeSections}</div>

    <div style="padding-top:16px;border-top:1px solid var(--rule);display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;">
      <p class="muted-text" style="font-size:0.82rem;">En magasin, gardez simplement Bring! : la liste fusionne les doublons de vos cinq dîners.</p>
      <button type="button" class="btn-text" style="font-size:0.8rem;" onclick="showJsonLdModal()">Export Schema.org</button>
    </div>
  `;
}

/* ================= TAB 5 : BRIEF 9 H ================= */
function updateBriefSetting(field, value) {
  state.brief[field] = value;
  saveState();
  renderBrief();
}

function toggleBriefDay(dayIdx) {
  const days = new Set(state.brief.days || [0, 1, 2, 3, 4]);
  if (days.has(dayIdx)) days.delete(dayIdx);
  else days.add(dayIdx);
  state.brief.days = Array.from(days).sort((a, b) => a - b);
  saveState();
  renderBrief();
}

async function promptInstallPwa() {
  if (!deferredInstallPrompt) {
    showToast('Sur Chrome Android : ⋮ → Installer l’application');
    return;
  }
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  renderBrief();
}

async function testLocalNotification() {
  if (!('Notification' in window)) {
    return showToast('Notifications indisponibles sur ce navigateur');
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return showToast('Autorisez les notifications dans le navigateur');

  const todayIdx = getDefaultWeekdayIndex();
  const r = getRecipeById(state.weeklyPlan[todayIdx]);
  const title = `Ce soir : ${r.title}`;
  const body = `${r.activeTimeMin || r.totalTimeMin} min actif · ${r.defrostTip || 'Rien à décongeler.'}`;
  const opts = {
    body,
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    data: { url: `./index.html?tab=tonight&day=${todayIdx}` }
  };

  if (swRegistration && swRegistration.showNotification) {
    await swRegistration.showNotification(title, opts);
  } else {
    new Notification(title, opts);
  }
  showToast('Notification envoyée');
  renderBrief();
}

function resetAllLocalData() {
  if (!confirm('Réinitialiser vos choix locaux (menu, cases cochées, préférences) ?')) return;
  Object.values(timerIntervals).forEach(clearInterval);
  timerIntervals = {};
  timerState = {};
  state = structuredClone(defaultState);
  saveState();
  renderAll();
  showToast('Préférences remises à neuf');
}

function renderBrief() {
  const el = document.getElementById('tab-brief');
  const todayIdx = getDefaultWeekdayIndex();
  const todayRecipe = getRecipeById(state.weeklyPlan[todayIdx]);

  el.innerHTML = `
    <div>
      <span class="eyebrow">Chaque matin</span>
      <h2 class="page-title">Le petit mot de ${escapeHtml(state.brief.time)}</h2>
      <p class="page-lead">Pour savoir dès le café ce qu’on mange ce soir — et penser à sortir ce qui est au congélateur.</p>
    </div>

    <div class="brief-layout">
      <div>
        <label class="setting-row">
          <div>
            <strong style="display:block;font-size:0.96rem;">Rappel du matin</strong>
            <span class="muted-text">Plat du soir et décongélation</span>
          </div>
          <input type="checkbox" ${state.brief.enabled ? 'checked' : ''} onchange="updateBriefSetting('enabled', this.checked)" />
        </label>

        <div class="setting-row">
          <label class="field-label" style="margin:0;">Heure souhaitée</label>
          <input type="time" class="input" style="max-width:130px;text-align:right;border-bottom:none;"
            value="${escapeHtml(state.brief.time)}"
            onchange="updateBriefSetting('time', this.value || '09:00')" />
        </div>

        <div class="setting-row" style="flex-wrap:wrap;">
          <span class="field-label" style="margin:0;">Jours</span>
          <div class="wrap-row" style="gap:16px;">
            ${DAYS_SHORT.map((d, i) => `
              <button type="button" class="filter-tag ${(state.brief.days || []).includes(i) ? 'active-sage' : ''}"
                onclick="toggleBriefDay(${i})">${d}</button>
            `).join('')}
          </div>
        </div>

        <div class="wrap-row" style="padding-top:24px;">
          <button type="button" class="btn-solid" onclick="testLocalNotification()">Tester la notification</button>
          <button type="button" class="btn-outline" onclick="promptInstallPwa()">
            ${deferredInstallPrompt ? 'Installer sur l’écran d’accueil' : 'Installer sur Android'}
          </button>
        </div>

        <p class="muted-text" style="margin-top:20px;font-size:0.82rem;line-height:1.55;">
          L’envoi automatique quand l’application est complètement fermée est prévu pour la prochaine version (V2), lorsque vous aurez envie de l’activer.
        </p>
      </div>

      <div>
        <div class="notif-preview-card">
          ${todayRecipe && todayRecipe.image ? `<img class="notif-preview-img" src="${escapeHtml(todayRecipe.image)}" alt="${escapeHtml(todayRecipe.title)}" />` : ''}
          <div class="notif-preview-body">
            <span class="eyebrow">${escapeHtml(state.brief.time)} · Aujourd’hui</span>
            <strong style="font-family:var(--serif);font-size:1.3rem;font-weight:500;line-height:1.2;">${escapeHtml(todayRecipe?.title || 'Dîner de ce soir')}</strong>
            <p class="muted-text" style="font-size:0.88rem;line-height:1.45;">
              ${todayRecipe?.activeTimeMin || 25} min actif · ${escapeHtml(todayRecipe?.defrostTip || 'Rien à décongeler.')}
            </p>
            <div style="padding-top:6px;">
              <button type="button" class="btn-text" onclick="state.selectedDayIndex=${todayIdx};state.currentStep=0;switchTab('tonight');">
                Ouvrir « Ce soir » →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div style="padding-top:16px;border-top:1px solid var(--rule);display:flex;justify-content:flex-end;">
      <button type="button" class="btn-text" style="font-size:0.8rem;" onclick="resetAllLocalData()">Réinitialiser mes préférences</button>
    </div>
  `;
}

/* ================= BOOTSTRAP ================= */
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
    state.selectedDayIndex = Math.max(0, Math.min(4, Number(day)));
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
      notice.textContent = 'Aperçu local détecté : ouvrez l’adresse en ligne pour charger vos 8 recettes complètes.';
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
    } catch (e) {}
  }
});
