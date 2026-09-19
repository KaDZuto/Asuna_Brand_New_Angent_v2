/* global PIXI */
(async () => {
  const state = {
    settings: null,
    models: [],
    currentModel: null,
    pixiApp: null,
    live2dModel: null,
    currentManifest: { expressions: [], motions: {} }
  };

  const cfg = await window.vh.init();
  state.settings = cfg.settings;
  state.models = cfg.models;

  // ─────────────────────────── липсинк ───────────────────────────
  // Раньше рот открывался один раз при получении action.mouth_open и тут же
  // "захлопывался" обратно — потому что Cubism2 сама каждый кадр прогоняет
  // параметры текущей motion/idle-анимации и перетирает разовый setParamFloat.
  // Решение: держим live-уровень громкости (шлёт окно чата, пока играет TTS)
  // и накатываем его КАЖДЫЙ кадр, ПОСЛЕ внутреннего апдейта модели (LOW priority
  // в тикере PIXI гарантирует такой порядок).
  //
  // ВАЖНО: объявляем mouthLevel ДО initPixi()/await loadModel() — тикер PIXI может
  // дёрнуть наш колбэк уже на первом кадре, пока идёт await, и если mouthLevel в
  // этот момент ещё не инициализирована (TDZ у let/const), тикер падает с
  // ReferenceError и — что хуже — вместе с этим намертво стопорится весь общий
  // rAF-луп PIXI, потому что следующий requestAnimationFrame просто не успевает
  // запланироваться. Итог — персонаж никогда не появляется, экран замирает пустым.
  let mouthLevel = 0;
  window.vh.onMouthLevel((level) => { mouthLevel = Math.max(0, Math.min(1, level || 0)); });

  // ─────────────────────────── Motion Engine ───────────────────────────
  // Процедурный движок жестов (motion-engine.js/gestures.js) — накатывает
  // временные кривые параметров каждый кадр, слоями поверх родной .mtn-анимации.
  // Аксессоры обращаются к state.live2dModel ДИНАМИЧЕСКИ (а не через захваченный
  // на момент создания core), поэтому один и тот же engine переживает смену модели.
  function coreParamSet(paramId, value) {
    try {
      const core = state.live2dModel?.internalModel?.coreModel;
      if (core?.setParamFloat) core.setParamFloat(paramId, value);
    } catch (e) { /* у модели нет такого параметра — не критично */ }
  }
  function coreParamGet(paramId) {
    try {
      const core = state.live2dModel?.internalModel?.coreModel;
      if (core?.getParamFloat) return core.getParamFloat(paramId);
    } catch (e) { /* noop */ }
    return null;
  }
  const motionEngine = new MotionEngine(coreParamSet, coreParamGet);
  state.motionEngine = motionEngine;
  state.capabilities = null; // Set<paramId>, заполняется в loadModel() при загрузке каждой модели

  applyPinIcon();
  initPixi();
  await loadModel(state.settings.currentModel || state.models[0]?.id);
  window.vh.avatarReact({ action: { expression: 'F_NOMAL' } });
  wireToolbar();
  wirePetZoneDrag();

  window.vh.onModelSet((id) => loadModel(id));
  window.vh.onSettingsSync((s) => {
    state.settings = s;
    applyPinIcon();
    layoutModel();
  });
  window.vh.onAvatarReact((payload) => {
    applyAction(payload.action);
  });

  startIdleDrift();

  // ─────────────────────────── живой idle ───────────────────────────
  // Вместо голого чередования IDLING/IDLING_02/IDLING_03 добавляем изредка
  // едва заметные микродвижения (взгляд в сторону, лёгкий наклон головы) —
  // слой 'idle' в движке, самый нижний приоритет, поэтому любой настоящий
  // жест (層 'gesture') или ответ LLM (層 'facial') его тут же перекрывает.
  // Не трогает моргание/дыхание — это уже честно отрабатывает сама .mtn.
  const IDLE_DRIFT_GESTURES = ['look_left', 'look_right', 'tilt_head_left', 'tilt_head_right', 'look_up'];
  function startIdleDrift() {
    const scheduleNext = () => {
      const delayMs = 6000 + Math.random() * 9000; // раз в 6-15 сек
      setTimeout(() => {
        try {
          if (state.live2dModel && !state.motionEngine.isLayerBusy('gesture') && document.visibilityState !== 'hidden') {
            const name = IDLE_DRIFT_GESTURES[Math.floor(Math.random() * IDLE_DRIFT_GESTURES.length)];
            const spec = buildGestureSpec(name, { intensity: 0.25 + Math.random() * 0.2, speed: 0.7 }, state.capabilities);
            if (spec) { spec.layer = 'idle'; state.motionEngine.play(spec); }
          }
        } finally {
          scheduleNext();
        }
      }, delayMs);
    };
    scheduleNext();
  }

  // ─────────────────────────── PIXI / Live2D ───────────────────────────
  function initPixi() {
    state.pixiApp = new PIXI.Application({
      view: document.getElementById('live2d-canvas'),
      autoStart: true,
      resizeTo: document.getElementById('petZone'),
      transparent: true,
      antialias: true,
      backgroundAlpha: 0,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true
    });

    document.getElementById('petZone').addEventListener('mousemove', (e) => {
      if (state.live2dModel) state.live2dModel.focus(e.clientX, e.clientY);
    });

    // LOW priority = выполнится после внутреннего апдейта Live2D-модели на этом же
    // тике, поэтому наши значения не будут тут же перезатёрты анимацией/физикой.
    state.pixiApp.ticker.add(() => {
      if (!state.live2dModel) return;
      if (mouthLevel > 0.001) coreParamSet('PARAM_MOUTH_OPEN_Y', mouthLevel);
      motionEngine.update(performance.now());
    }, null, PIXI.UPDATE_PRIORITY.LOW);
  }

  async function loadModel(modelId) {
    if (!modelId) return;
    const chipLabel = document.getElementById('chipLabel');
    chipLabel.textContent = 'ЗАГРУЗКА…';

    if (state.live2dModel) {
      state.pixiApp.stage.removeChild(state.live2dModel);
      state.live2dModel.destroy({ children: true, texture: true, baseTexture: true });
      state.live2dModel = null;
    }

    const modelPath = `../resources/models/${modelId}/${modelId}.model.json`;
    try {
      const model = await PIXI.live2d.Live2DModel.from(modelPath);
      state.live2dModel = model;
      state.currentModel = modelId;

      model.anchor.set(0.5, 0.5);
      layoutModel();
      model.autoInteract = true;
      state.pixiApp.stage.addChild(model);

      await parseManifest(modelPath);
      chipLabel.textContent = modelId.toUpperCase().replace('ASUNA_', 'ASUNA ');
      buildCapabilities();
    } catch (err) {
      console.error('Live2D load error', err);
      chipLabel.textContent = 'ОШИБКА ЗАГРУЗКИ';
    }
  }

  // Аудит параметров ЗАГРУЖЕННОЙ модели — какие из параметров, нужных жестам,
  // у неё реально есть (getParamIndex возвращает -1, если параметра нет).
  // На всех 52 моделях Asuna в этом проекте набор идентичен (см.
  // audit_params.js / resources/models/_capability_audit.json), но эта проверка
  // не завязана на конкретную модель и одинаково корректно отработает для любой
  // будущей модели с урезанным/другим ригом — недостающие жесты просто тихо
  // не будут доступны вместо падения или искажения меша.
  function buildCapabilities() {
    const core = state.live2dModel?.internalModel?.coreModel;
    state.capabilities = new Set();
    if (!core?.getParamIndex) return;
    const check = new Set(['PARAM_ANGLE_X', 'PARAM_ANGLE_Y', 'PARAM_ANGLE_Z', 'PARAM_MOUTH_OPEN_Y', 'PARAM_EYE_L_OPEN', 'PARAM_EYE_R_OPEN']);
    for (const g of Object.values(GESTURES)) g.requires.forEach((p) => check.add(p));
    for (const p of check) {
      try { if (core.getParamIndex(p) !== -1) state.capabilities.add(p); } catch (e) { /* noop */ }
    }
    const unavailable = GESTURE_NAMES.filter((n) => n !== 'small_jump' && !isGestureAvailable(n, state.capabilities));
    if (unavailable.length) console.warn('[app] Модель', state.currentModel, '— недоступны жесты:', unavailable.join(', '));
  }

  function layoutModel() {
    if (!state.live2dModel || !state.pixiApp) return;
    const scalePct = (state.settings.scale || 1);
    const screenW = state.pixiApp.screen.width;
    const screenH = state.pixiApp.screen.height;
    state.live2dModel.position.set(screenW / 2, screenH / 2 + screenH * 0.06);
    const baseScale = (screenH * 0.86) / state.live2dModel.height;
    state.live2dModel.scale.set(baseScale * scalePct);
  }

  window.addEventListener('resize', () => layoutModel());

  async function parseManifest(manifestUrl) {
    state.currentManifest = { expressions: [], motions: {} };
    try {
      const res = await fetch(manifestUrl);
      const json = await res.json();
      if (json.expressions) {
        json.expressions.forEach((exp, index) => {
          state.currentManifest.expressions.push({ raw: exp.name || '', index });
        });
      }
      if (json.motions) state.currentManifest.motions = json.motions;
    } catch (e) {
      console.warn('Manifest parse failed', e);
    }
  }

  function playRandomReaction() {
    const groups = Object.keys(state.currentManifest.motions || {});
    if (!groups.length) return;
    const g = groups[Math.floor(Math.random() * groups.length)];
    const list = state.currentManifest.motions[g];
    if (!list || !list.length) return;
    const idx = Math.floor(Math.random() * list.length);
    state.live2dModel?.motion?.(g, idx);
    const exprCount = state.currentManifest.expressions.length;
    if (exprCount) {
      const ei = Math.floor(Math.random() * exprCount);
      state.live2dModel?.expression?.(ei);
    }
  }

  function applyAction(action) {
    if (!action || !state.live2dModel) return;
    const idx = state.currentManifest.expressions.findIndex(
      (e) => e.raw.replace('.exp.json', '') === action.expression
    );
    if (idx >= 0) state.live2dModel.expression?.(idx);
    if (action.motion_group !== undefined && action.motion_index !== undefined) {
      state.live2dModel.motion?.(action.motion_group, action.motion_index);
    }

    // Базовая поза на этот ход (head_x/head_y/body_angle/eye_open) — идёт слоем
    // 'facial', НЕПРЕРЫВНО применяется каждый кадр движком (а не один раз, как
    // было раньше) — раньше её тут же перетирала собственная idle/mtn-анимация
    // модели ровно так же, как это было с ртом до фикса липсинка.
    const facialTracks = [];
    if (typeof action.head_x === 'number') facialTracks.push({ param: 'PARAM_ANGLE_X', phases: [{ to: action.head_x * 30, duration: 380, easing: 'easeInOut', hold: true }] });
    if (typeof action.head_y === 'number') facialTracks.push({ param: 'PARAM_ANGLE_Y', phases: [{ to: action.head_y * 30, duration: 380, easing: 'easeInOut', hold: true }] });
    if (typeof action.body_angle === 'number') facialTracks.push({ param: 'PARAM_ANGLE_Z', phases: [{ to: action.body_angle, duration: 380, easing: 'easeInOut', hold: true }] });
    if (typeof action.eye_open === 'number') {
      facialTracks.push({ param: 'PARAM_EYE_L_OPEN', phases: [{ to: action.eye_open, duration: 200, easing: 'easeInOut', hold: true }] });
      facialTracks.push({ param: 'PARAM_EYE_R_OPEN', phases: [{ to: action.eye_open, duration: 200, easing: 'easeInOut', hold: true }] });
    }
    if (facialTracks.length) state.motionEngine.play({ layer: 'facial', tracks: facialTracks });

    // Рот — отдельная история: во время TTS им рулит липсинк (см. initPixi),
    // здесь только статичная базовая позиция на случай, если TTS сейчас не играет.
    if (typeof action.mouth_open === 'number') coreParamSet('PARAM_MOUTH_OPEN_Y', action.mouth_open);

    // Эскейп-хэтч: произвольные Cubism2-параметры от LLM (params) — тоже теперь
    // непрерывно удерживаются движком (слой 'explicit', наивысший приоритет —
    // перекрывает даже активный жест), а не выставляются один раз.
    if (action.params && typeof action.params === 'object') {
      const explicitTracks = Object.entries(action.params)
        .filter(([paramId, value]) => paramId && typeof value === 'number')
        .map(([paramId, value]) => ({ param: paramId, phases: [{ to: value, duration: 250, easing: 'easeInOut', hold: true }] }));
      if (explicitTracks.length) state.motionEngine.play({ layer: 'explicit', tracks: explicitTracks });
    }

    // ── Gesture / Pose API ──────────────────────────────────────────────
    // Основной способ подвигать персонажа для LLM — семантические жесты
    // (gestures.js), а не сырые параметры. action.gestures — массив (можно
    // несколько одновременно, например "помаши и наклони голову"), action.gesture —
    // старое поле для одного жеста (плюс специальный "jump", не через движок).
    const gestureCalls = Array.isArray(action.gestures) ? action.gestures.slice(0, 4) : [];
    if (action.gesture && action.gesture !== 'none' && action.gesture !== 'jump') {
      gestureCalls.push({ name: action.gesture });
    }
    for (const call of gestureCalls) {
      if (!call || !call.name) continue;
      const spec = buildGestureSpec(call.name, {
        side: call.side,
        intensity: typeof call.intensity === 'number' ? call.intensity : undefined,
        speed: typeof call.speed === 'number' ? call.speed : undefined
      }, state.capabilities);
      if (spec) state.motionEngine.play(spec);
      else console.warn('[app] Жест недоступен на этой модели или неизвестен:', call.name);
    }

    if (action.gesture === 'jump') playJumpGesture();
  }

  // "Прыжок" — экспериментальный жест, который LLM может попросить через
  // <live2d>{"gesture":"jump"}</live2d>. Реализован программным твином позиции
  // спрайта (а не через Cubism-параметры), поэтому гарантированно работает на
  // ЛЮБОЙ модели, независимо от того, что у неё есть в риге.
  let jumpBusy = false;
  function playJumpGesture() {
    if (!state.live2dModel || !state.pixiApp || jumpBusy) return;
    jumpBusy = true;
    const model = state.live2dModel;
    const baseY = model.position.y;
    const peakOffset = state.pixiApp.screen.height * 0.10;
    const upMs = 220, downMs = 260;
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 2); // easeOutQuad вверх, обратный — вниз

    function frame(now) {
      const elapsed = now - t0;
      if (elapsed <= upMs) {
        const p = ease(elapsed / upMs);
        model.position.y = baseY - peakOffset * p;
      } else if (elapsed <= upMs + downMs) {
        const p = ease((elapsed - upMs) / downMs);
        model.position.y = baseY - peakOffset * (1 - p);
      } else {
        model.position.y = baseY;
        jumpBusy = false;
        return;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  // ─────────────────────────── мини-панель ───────────────────────────

  function applyPinIcon() {
    document.getElementById('btnPin').classList.toggle('active', !!state.settings.alwaysOnTop);
  }

  function wireToolbar() {
    document.getElementById('btnOpenControl').onclick = () => window.vh.openControl();
    document.getElementById('btnHide').onclick = () => window.vh.hideWindow();
    document.getElementById('btnQuit').onclick = () => window.vh.quit();
    document.getElementById('btnPin').onclick = () => {
      const next = !state.settings.alwaysOnTop;
      state.settings.alwaysOnTop = next;
      window.vh.toggleAlwaysOnTop(next);
      applyPinIcon();
    };

    // Голосовой ввод
  }

  // ─────────────────────────── драг окна ───────────────────────────
  function wirePetZoneDrag() {
    const zone = document.getElementById('petZone');
    let dragging = false;
    let moved = false;
    let lastX = 0, lastY = 0;

    zone.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      lastX = e.screenX;
      lastY = e.screenY;
      zone.setPointerCapture(e.pointerId);
      zone.classList.add('dragging');
    });

    zone.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.screenX - lastX;
      const dy = e.screenY - lastY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        moved = true;
        window.vh.dragWindow(dx, dy);
        lastX = e.screenX;
        lastY = e.screenY;
      }
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      zone.classList.remove('dragging');
      if (!moved) playRandomReaction();
    };
    zone.addEventListener('pointerup', endDrag);
    zone.addEventListener('pointercancel', endDrag);
  }

  // Для диагностики через DevTools (трей → "Диагностика"): например
  // window.__vh.applyAction({gestures:[{name:'wave',side:'right'}]})
  window.__vh = { applyAction, state, GESTURE_NAMES };
})();
