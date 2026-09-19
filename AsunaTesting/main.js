// main.js — Asuna Pickup Trainer: отдельное самостоятельное приложение.
//
// Это НЕ облегчённая версия основной Asuna VectorHeart — это целенаправленно
// урезанный форк без долгосрочной памяти, без календаря, без инструментов/
// tool-calling, без smalltalk и screenwatch. Единственная задача приложения —
// тренажёр знакомств: каждый запуск (или клик "новый сценарий") генерирует
// случайное место/ситуацию/характер, и дальше идёт чистый ролевой диалог.
// Ничего из истории диалога никогда не пишется на диск.

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, globalShortcut, shell, nativeImage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');
const { Store } = require('./store');
const { callLLM, parseResponse, generatePickupScenario, buildPickupSystemPrompt, fetchModels } = require('./llm');

let petWin = null;
let controlWin = null;
let tray = null;
let store = null;
let models = [];
let ttsProcess = null;
let ollamaProcess = null;
let quitting = false;

const RES = path.join(__dirname, 'resources');
const SERVER_DIR = path.join(__dirname, 'server');

// Состояние сцены живёт ТОЛЬКО в памяти процесса — не в Store (который пишется
// на диск), и обнуляется при каждом запуске/новом сценарии.
let scene = { scenario: null, history: [] };

// ───────────────────────── модели (внешность) ─────────────────────────

function loadModelsManifest() {
  try {
    const raw = fs.readFileSync(path.join(RES, 'models_manifest.json'), 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    const dir = path.join(RES, 'models');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => fs.existsSync(path.join(dir, name, `${name}.model.json`)))
      .map((id) => ({ id, expressions: 0, motions: 0 }));
  }
}

// ───────────────────────── окно питомца (стол) ─────────────────────────

function createPetWindow() {
  const primary = screen.getPrimaryDisplay();
  const workArea = primary.workArea;
  const winWidth = 340;
  const winHeight = 620;

  const savedX = store.get('windowX');
  const savedY = store.get('windowY');
  let x = Number.isFinite(savedX) ? savedX : workArea.x + workArea.width - winWidth - 40;
  let y = Number.isFinite(savedY) ? savedY : workArea.y + workArea.height - winHeight - 40;

  const fitsAnyDisplay = screen.getAllDisplays().some((d) => {
    const b = d.bounds;
    return x + winWidth > b.x && x < b.x + b.width && y + winHeight > b.y && y < b.y + b.height;
  });
  if (!fitsAnyDisplay) {
    x = workArea.x + workArea.width - winWidth - 40;
    y = workArea.y + workArea.height - winHeight - 40;
  }

  petWin = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x,
    y,
    minWidth: 200,
    minHeight: 320,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: true,
    alwaysOnTop: store.get('alwaysOnTop'),
    skipTaskbar: false,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  petWin.setAlwaysOnTop(store.get('alwaysOnTop'), 'screen-saver');
  petWin.setVisibleOnAllWorkspaces(store.get('visibleOnAllWorkspaces'), { visibleOnFullScreen: true });
  petWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  petWin.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    const tag = level >= 2 ? '[pet:error]' : level === 1 ? '[pet:warn]' : '[pet]';
    console.log(`${tag} ${message}${line ? ` (${sourceId?.split(/[\\/]/).pop()}:${line})` : ''}`);
  });
  petWin.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] Окно питомца упало (render-process-gone):', details.reason);
  });

  petWin.on('moved', () => {
    const [wx, wy] = petWin.getPosition();
    store.patch({ windowX: wx, windowY: wy });
  });

  petWin.on('close', (e) => {
    // Памяти сохранять нечего — просто выходим целиком, без "режима сна".
    if (!quitting) {
      e.preventDefault();
      forceQuit();
    }
  });

  petWin.on('closed', () => { petWin = null; });
}

// ───────────────────────── окно управления (сцена/чат/настройки) ─────────────────────────

function createControlWindow(focusTab) {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.show();
    controlWin.focus();
    if (focusTab) controlWin.webContents.send('control:focusTab', focusTab);
    return controlWin;
  }

  controlWin = new BrowserWindow({
    width: 460,
    height: 720,
    minWidth: 380,
    minHeight: 480,
    resizable: true,
    title: 'Asuna Pickup Trainer',
    backgroundColor: '#f1e9d3',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  controlWin.loadFile(path.join(__dirname, 'renderer', 'control.html'));
  controlWin.webContents.once('did-finish-load', () => {
    if (focusTab) controlWin.webContents.send('control:focusTab', focusTab);
  });
  controlWin.on('closed', () => { controlWin = null; });
  return controlWin;
}

// ───────────────────────── трей ─────────────────────────

function buildTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? path.join(__dirname, 'build', 'icon.png') : icon);
  tray.setToolTip('Asuna Pickup Trainer');
  refreshTrayMenu();
  tray.on('click', () => {
    if (!petWin) return;
    petWin.isVisible() ? petWin.hide() : petWin.show();
  });
}

function modelSubmenu() {
  return models.map((m) => ({
    label: m.id,
    type: 'radio',
    checked: store.get('currentModel') === m.id,
    click: () => {
      store.set('currentModel', m.id);
      petWin?.webContents.send('model:set', m.id);
    }
  }));
}

function refreshTrayMenu() {
  const menu = Menu.buildFromTemplate([
    { label: 'Asuna Pickup Trainer', enabled: false },
    { type: 'separator' },
    {
      label: petWin?.isVisible() ? 'Скрыть' : 'Показать',
      click: () => { if (petWin) { petWin.isVisible() ? petWin.hide() : petWin.show(); refreshTrayMenu(); } }
    },
    { label: 'Открыть панель', click: () => createControlWindow() },
    { type: 'separator' },
    { label: 'Модель', submenu: modelSubmenu() },
    { type: 'separator' },
    { label: 'Диагностика (DevTools)', click: () => petWin?.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: 'Выход', click: () => forceQuit() }
  ]);
  tray.setContextMenu(menu);
}

// ───────────────────────── TTS-сервер (Silero) ─────────────────────────

function pickPythonCmd() {
  const cudaPython = process.env.RVC_SERVER_PYTHON || 'C:\\RVC\\RVC\\.venv\\Scripts\\python.exe';
  if (process.platform === 'win32' && fs.existsSync(cudaPython)) return cudaPython;
  const venvPy = process.platform === 'win32'
    ? path.join(SERVER_DIR, 'venv', 'Scripts', 'python.exe')
    : path.join(SERVER_DIR, 'venv', 'bin', 'python');
  if (fs.existsSync(venvPy)) return venvPy;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function checkServerHealth(url) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/health`, { timeout: 1500 }, (res) => { resolve(res.statusCode === 200); res.resume(); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function ensureTtsServer() {
  const url = store.get('audio')?.ttsServerUrl || 'http://127.0.0.1:8009';
  if (await checkServerHealth(url)) return;

  const scriptPath = path.join(SERVER_DIR, 'tts_server.py');
  if (!fs.existsSync(scriptPath)) {
    console.warn('[main] tts_server.py не найден — TTS сервер не будет запущен автоматически.');
    return;
  }

  const py = pickPythonCmd();
  try {
    ttsProcess = spawn(py, [scriptPath], {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        SILERO_SPEAKER: store.get('audio')?.ttsSpeaker || 'baya',
        SILERO_DEVICE: 'cuda',
        WHISPER_DEVICE: 'cpu',
        RVC_PYTHON: py,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8'
      },
      stdio: 'pipe'
    });
    ttsProcess.stdout.on('data', (d) => process.stdout.write(`[tts] ${d}`));
    ttsProcess.stderr.on('data', (d) => process.stderr.write(`[tts] ${d}`));
    ttsProcess.on('error', (err) => {
      console.error('[main] tts_server не запустился:', err.message);
      console.error('[main] Запусти его вручную: server/run_server.bat (Windows) или server/run_server.sh');
      ttsProcess = null;
    });
    ttsProcess.on('exit', (code) => { console.log(`[main] tts_server завершился с кодом ${code}`); ttsProcess = null; });
  } catch (e) {
    console.error('[main] Не удалось запустить tts_server.py автоматически:', e.message);
  }
}

function stopTtsServer() {
  if (ttsProcess && !ttsProcess.killed) { try { ttsProcess.kill(); } catch (e) { /* noop */ } }
  ttsProcess = null;
}

// ───────────────────────── Ollama (опционально, для локального LLM) ─────────────────────────

function checkOllamaHealth(host) {
  return new Promise((resolve) => {
    const req = http.get(`${host}/api/version`, { timeout: 1500 }, (res) => { resolve(res.statusCode === 200); res.resume(); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function warmupOllamaModel(host, model, keepAliveMinutes) {
  return new Promise((resolve) => {
    try {
      const body = Buffer.from(JSON.stringify({ model, prompt: '', stream: false, keep_alive: `${Math.max(1, keepAliveMinutes || 30)}m` }));
      const url = new URL(`${host}/api/generate`);
      const req = http.request(
        { hostname: url.hostname, port: url.port, path: url.pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': body.length }, timeout: 120000 },
        (res) => { res.resume(); res.on('end', resolve); }
      );
      req.on('error', () => resolve());
      req.on('timeout', () => { req.destroy(); resolve(); });
      req.write(body);
      req.end();
    } catch (e) { resolve(); }
  });
}

async function ensureOllama() {
  const cfg = store.get('ollama') || {};
  if (!cfg.autoStart) return;
  const host = cfg.host || 'http://127.0.0.1:11434';
  if (!(await checkOllamaHealth(host))) {
    try {
      ollamaProcess = spawn('ollama', ['serve'], { stdio: 'pipe' });
      ollamaProcess.stdout?.on('data', (d) => process.stdout.write(`[ollama] ${d}`));
      ollamaProcess.stderr?.on('data', (d) => process.stderr.write(`[ollama] ${d}`));
      ollamaProcess.on('error', (err) => {
        console.error('[main] Не удалось запустить "ollama serve":', err.message);
        ollamaProcess = null;
      });
      ollamaProcess.on('exit', (code) => { console.log(`[main] ollama serve завершился с кодом ${code}`); ollamaProcess = null; });
      await new Promise((r) => setTimeout(r, 2500));
    } catch (e) {
      console.error('[main] Не удалось запустить "ollama serve":', e.message);
      return;
    }
  }
  warmupOllamaModel(host, cfg.model || 'gemma3n', cfg.keepAliveMinutes).catch(() => {});
}

function stopOllama() {
  if (ollamaProcess && !ollamaProcess.killed) { try { ollamaProcess.kill(); } catch (e) { /* noop */ } }
  ollamaProcess = null;
}

function forceQuit() {
  quitting = true;
  stopTtsServer();
  stopOllama();
  app.quit();
}

// ───────────────────────── жизненный цикл приложения ─────────────────────────

app.whenReady().then(async () => {
  store = new Store(app.getPath('userData'));
  models = loadModelsManifest();
  if (!models.find((m) => m.id === store.get('currentModel')) && models.length) {
    store.set('currentModel', models[0].id);
  }

  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    if (permission === 'media' || permission === 'microphone') return callback(true);
    callback(false);
  });

  createPetWindow();
  buildTray();
  ensureTtsServer();
  ensureOllama();

  globalShortcut.register('CommandOrControl+Shift+A', () => {
    if (!petWin) return;
    petWin.isVisible() ? petWin.hide() : petWin.show();
    refreshTrayMenu();
  });
  globalShortcut.register('CommandOrControl+Shift+C', () => createControlWindow());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createPetWindow();
  });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') forceQuit(); });
app.on('will-quit', () => { globalShortcut.unregisterAll(); stopTtsServer(); stopOllama(); });

// ───────────────────────── IPC: общее ─────────────────────────

ipcMain.handle('init:get', () => ({ settings: store.all(), models, resourcesBase: RES }));

ipcMain.handle('settings:patch', (_e, patch) => {
  store.patch(patch);
  petWin?.webContents.send('settings:sync', store.all());
  controlWin?.webContents.send('settings:sync', store.all());
  return store.all();
});
ipcMain.handle('llm:getModels', async (_e, { provider }) => {
  const llmCfg = store.get('llm');
  return await fetchModels({
    apiType: provider || llmCfg.apiType,
    apiKey: llmCfg.apiKey,
    baseUrl: llmCfg.baseUrl
  });
});

// ───────────────────────── IPC: окно питомца ─────────────────────────

ipcMain.handle('window:drag', (_e, { dx, dy }) => {
  if (!petWin) return;
  const [x, y] = petWin.getPosition();
  petWin.setPosition(Math.round(x + dx), Math.round(y + dy));
});
ipcMain.handle('window:setSize', (_e, { width, height }) => petWin?.setSize(Math.round(width), Math.round(height)));
ipcMain.handle('window:toggleAlwaysOnTop', (_e, value) => {
  store.set('alwaysOnTop', value);
  petWin?.setAlwaysOnTop(value, 'screen-saver');
  refreshTrayMenu();
});
ipcMain.handle('window:hide', () => petWin?.hide());
ipcMain.handle('window:quit', () => forceQuit());

ipcMain.handle('control:open', (_e, tab) => createControlWindow(tab));
ipcMain.handle('control:close', () => controlWin?.close());
ipcMain.handle('model:setCurrent', (_e, id) => {
  store.set('currentModel', id);
  petWin?.webContents.send('model:set', id);
  refreshTrayMenu();
});
ipcMain.handle('model:getMotions', () => {
  const modelId = store.get('currentModel');
  if (!modelId) return [];
  try {
    const modelDir = path.join(RES, 'models', modelId);
    const mtnDir = path.join(modelDir, 'mtn');
    const manifestPath = path.join(modelDir, `${modelId}.model.json`);

    if (!fs.existsSync(mtnDir)) return [];

    const files = fs.readdirSync(mtnDir).filter(f => f.endsWith('.mtn'));
    let manifest = {};
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    } catch (e) {
      console.warn('[main] Could not read manifest, motions will be unmapped');
    }

    const motions = [];
    for (const file of files) {
      const name = path.basename(file, '.mtn');
      let group = 'unknown';
      let index = -1;

      if (manifest.motions) {
        for (const [g, list] of Object.entries(manifest.motions)) {
          const idx = list.findIndex(m => path.basename(m.file, '.mtn') === name);
          if (idx !== -1) {
            group = g;
            index = idx;
            break;
          }
        }
      }

      motions.push({
        group,
        index,
        name
      });
    }
    return motions;
  } catch (e) {
    console.error('[main] Error reading motions:', e);
    return [];
  }
});
ipcMain.handle('model:getEmotions', () => {
  const modelId = store.get('currentModel');
  if (!modelId) return [];
  const expDir = path.join(RES, 'models', modelId, 'exp');
  if (!fs.existsSync(expDir)) return [];
  return fs.readdirSync(expDir)
    .filter(f => f.endsWith('.exp.json'))
    .map(f => f.replace('.exp.json', ''));
});
ipcMain.handle('shell:openExternal', (_e, url) => shell.openExternal(url));

// ───────────────────────── аватар: реакция + липсинк ─────────────────────────

ipcMain.handle('avatar:react', (_e, payload) => { petWin?.webContents.send('avatar:react', payload); });
ipcMain.on('mouth:level', (_e, level) => { petWin?.webContents.send('mouth:level', typeof level === 'number' ? level : 0); });

// ───────────────────────── Сцена (тренажёр знакомств) ─────────────────────────
// Это ЕДИНСТВЕННЫЙ режим работы приложения — никакого переключателя не нужно.
// История диалога живёт только в `scene` (память процесса) — при выходе из
// приложения или запросе нового сценария бесследно исчезает.

ipcMain.handle('scene:start', () => {
  scene = { scenario: generatePickupScenario(), history: [] };
  return scene.scenario;
});

ipcMain.handle('scene:reroll', () => {
  scene = { scenario: generatePickupScenario(), history: [] };
  return scene.scenario;
});

ipcMain.handle('scene:current', () => scene.scenario);

ipcMain.handle('scene:help', async () => {
  if (!scene.scenario) return { ok: false, error: 'Сцена не запущена' };
  const llmCfg = store.get('llm');
  try {
    const prompt = `Ты — эксперт по социальным навыкам и психологии общения. Пользователь застрял в сценарии знакомства: ${JSON.stringify(scene.scenario)}. История диалога: ${JSON.stringify(scene.history)}. Дай краткий, полезный совет о том, в каком направлении пользователю стоит развивать разговор, чтобы улучшить взаимодействие и расположить к себе девушку. НЕ ПИШИ конкретные фразы, которые должен сказать пользователь. Будь кратким, поддерживающим и говори на русском языке.`;
    const raw = await callLLM({
      userMessage: prompt,
      history: [],
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt: 'Ты — профессиональный коуч по социальным навыкам.'
    });
    return { ok: true, display: raw };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('scene:evaluate', async () => {
  if (!scene.scenario) return { ok: false, error: 'Сцена не запущена' };
  const llmCfg = store.get('llm');
  try {
    const prompt = `Проанализируй выступление пользователя в этом сценарии знакомства. Сценарий: ${JSON.stringify(scene.scenario)}. Полный диалог: ${JSON.stringify(scene.history)}. Оцени подход пользователя, его харизму, умение слушать и итоговый результат. Оценка должна быть честной, но ободряющей. Поставь итоговый балл (например, 7/10). Ответ напиши на русском языке. Структура: Краткий разбор сильных и слабых сторон $\rightarrow$ Итоговый балл.`;
    const raw = await callLLM({
      userMessage: prompt,
      history: [],
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt: 'Ты — строгий, но справедливый судья социального взаимодействия.'
    });
    return { ok: true, display: raw };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('scene:chat', async (_e, { userMessage }) => {
  if (!scene.scenario) scene.scenario = generatePickupScenario();
  const llmCfg = store.get('llm');
  try {
    const systemPrompt = buildPickupSystemPrompt(scene.scenario);
    const raw = await callLLM({
      userMessage,
      history: scene.history,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt
    });
    const { display, action } = parseResponse(raw);
    scene.history.push({ role: 'user', content: userMessage });
    scene.history.push({ role: 'assistant', content: raw });
    if (scene.history.length > 24) scene.history = scene.history.slice(-24);
    return { ok: true, display, action };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});
