const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vh', {
  // ─────── общее / инициализация ───────
  init: () => ipcRenderer.invoke('init:get'),
  patchSettings: (patch) => ipcRenderer.invoke('settings:patch', patch),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // ─────── окно питомца ───────
  dragWindow: (dx, dy) => ipcRenderer.invoke('window:drag', { dx, dy }),
  setWindowSize: (width, height) => ipcRenderer.invoke('window:setSize', { width, height }),
  toggleAlwaysOnTop: (value) => ipcRenderer.invoke('window:toggleAlwaysOnTop', value),
  hideWindow: () => ipcRenderer.invoke('window:hide'),
  quit: () => ipcRenderer.invoke('window:quit'),
  setCurrentModel: (id) => ipcRenderer.invoke('model:setCurrent', id),
  getAvailableMotions: () => ipcRenderer.invoke('model:getMotions'),
  getAvailableEmotions: () => ipcRenderer.invoke('model:getEmotions'),

  // ─────── окно управления ───────
  openControl: (tab) => ipcRenderer.invoke('control:open', tab),
  closeControl: () => ipcRenderer.invoke('control:close'),
  getAvailableLLMModels: (params) => ipcRenderer.invoke('llm:getModels', params),

  // ─────── аватар: реакция (текст + live2d action), окно чата -> окно питомца ───────
  avatarReact: (payload) => ipcRenderer.invoke('avatar:react', payload),
  onAvatarReact: (cb) => ipcRenderer.on('avatar:react', (_e, payload) => cb(payload)),

  // ─────── липсинк: уровень громкости TTS, окно чата -> окно питомца (каждый кадр) ───────
  sendMouthLevel: (level) => ipcRenderer.send('mouth:level', level),
  onMouthLevel: (cb) => ipcRenderer.on('mouth:level', (_e, level) => cb(level)),

  // ─────── сцена (тренажёр знакомств) — единственный режим этого приложения ───────
  sceneStart: () => ipcRenderer.invoke('scene:start'),
  sceneReroll: () => ipcRenderer.invoke('scene:reroll'),
  sceneCurrent: () => ipcRenderer.invoke('scene:current'),
  sceneChat: (userMessage) => ipcRenderer.invoke('scene:chat', { userMessage }),
  sceneHelp: () => ipcRenderer.invoke('scene:help'),
  sceneEvaluate: () => ipcRenderer.invoke('scene:evaluate'),

  // ─────── события из main ───────
  onModelSet: (cb) => ipcRenderer.on('model:set', (_e, id) => cb(id)),
  onSettingsSync: (cb) => ipcRenderer.on('settings:sync', (_e, s) => cb(s)),
  onFocusTab: (cb) => ipcRenderer.on('control:focusTab', (_e, tab) => cb(tab))
});
