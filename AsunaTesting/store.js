const fs = require('fs');
const path = require('path');

// Настройки этого приложения — сознательно намного короче, чем у основной
// Asuna VectorHeart: нет памяти, календаря, инструментов, модулей — только то,
// что реально используется в тренажёре знакомств.
const DEFAULTS = {
  currentModel: 'asuna_01',
  scale: 1.0,
  alwaysOnTop: true,
  visibleOnAllWorkspaces: true,
  windowX: null,
  windowY: null,
  llm: {
    apiType: 'anthropic',      // 'anthropic' | 'openai' | 'openai-compatible' | 'gemini'
    apiKey: '',
    model: '',
    baseUrl: ''
  },
  audio: {
    micDeviceId: '',
    ttsServerUrl: 'http://127.0.0.1:8009',
    ttsSpeaker: 'baya',
    rvcEnabled: true,
    autoSpeak: true,
    vadThreshold: 0.03,
    vadSilenceMs: 900,
    vadMinSpeechMs: 250,
    bargeIn: false
  },
  // Локальная Ollama — автозапуск при старте приложения, если хочешь гонять
  // тренажёр полностью локально без облачного API-ключа.
  ollama: {
    autoStart: true,
    host: 'http://127.0.0.1:11434',
    model: 'gemma3n',
    keepAliveMinutes: 30
  },
  dockOpen: true,
  dockTab: 'chat'
};

class Store {
  constructor(userDataPath) {
    this.userDataPath = userDataPath;
    this.file = path.join(userDataPath, 'pickup-settings.json');
    this.data = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULTS),
        ...parsed,
        llm: { ...DEFAULTS.llm, ...(parsed.llm || {}) },
        audio: { ...DEFAULTS.audio, ...(parsed.audio || {}) },
        ollama: { ...DEFAULTS.ollama, ...(parsed.ollama || {}) }
      };
    } catch (e) {
      return structuredClone(DEFAULTS);
    }
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('Failed to persist settings:', e);
    }
  }

  get(key) { return this.data[key]; }
  set(key, value) { this.data[key] = value; this.save(); }
  patch(obj) { this.data = { ...this.data, ...obj }; this.save(); }
  all() { return this.data; }
}

module.exports = { Store, DEFAULTS };
