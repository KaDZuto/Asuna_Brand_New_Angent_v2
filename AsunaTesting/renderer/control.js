(async () => {
  const state = {
    settings: null,
    models: [],
    isDialogueMode: false,
    ttsQueue: [],
    ttsPlaying: false,
    scenario: null
  };

  const cfg = await window.vh.init();
  state.settings = cfg.settings;
  state.models = cfg.models;

  wireTabs();
  buildModelGrid();
  buildEmotionGrid();
  buildMotionGrid();
  applySettingsToUI();
  wireChat();
  wireSettings();
  await setupMicSelect();
  wireDialogue();

  window.vh.onSettingsSync((s) => {
    state.settings = s;
    applySettingsToUI();
  });
  window.vh.onFocusTab((tab) => selectTab(tab));

  // Сразу генерируем первый сценарий при запуске — приложение открывается
  // готовым к сцене, а не с пустым экраном.
  await startNewScenario();

  // ─────────────────────────── вкладки ───────────────────────────
  function wireTabs() {
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => selectTab(tab.dataset.tab));
    });
  }
  function selectTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === name));
  }

  // ─────────────────────────── внешность (выбор модели) ───────────────────────────
  function buildModelGrid() {
    const grid = document.getElementById('modelGrid');
    grid.innerHTML = '';
    state.models.forEach((m) => {
      const btn = document.createElement('button');
      btn.className = 'mbtn';
      btn.dataset.id = m.id;
      btn.textContent = m.id.replace('asuna_', '#');
      if (m.id === state.settings.currentModel) btn.classList.add('active');
      btn.onclick = () => {
        state.settings.currentModel = m.id;
        window.vh.setCurrentModel(m.id);
        document.querySelectorAll('#modelGrid .mbtn').forEach((b) => b.classList.toggle('active', b.dataset.id === m.id));
        buildEmotionGrid();
        buildMotionGrid();
      };
      grid.appendChild(btn);
    });
    document.getElementById('modelSearch').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      grid.querySelectorAll('.mbtn').forEach((b) => {
        b.style.display = b.dataset.id.toLowerCase().includes(q) ? '' : 'none';
      });
    });
  }

  async function buildMotionGrid() {
    const grid = document.getElementById('motionGrid');
    if (!grid) return;
    grid.innerHTML = 'Загрузка...';
    try {
      const motions = await window.vh.getAvailableMotions();
      grid.innerHTML = '';
      if (!motions || !motions.length) {
        grid.innerHTML = '<div class="hint">Анимации не найдены для этой модели.</div>';
        return;
      }
      motions.forEach((m) => {
        const btn = document.createElement('button');
        btn.className = 'mbtn';
        btn.textContent = m.name.replace(/_/g, ' ').toLowerCase();
        btn.onclick = () => {
          window.vh.avatarReact({
            action: {
              motion_group: m.group,
              motion_index: m.index
            }
          });
        };
        grid.appendChild(btn);
      });
    } catch (e) {
      grid.innerHTML = `<div class="hint">Ошибка загрузки анимаций: ${e.message}</div>`;
    }
  }

  // ─────────────────────────── сцена (единственный режим приложения) ───────────────────────────
  async function startNewScenario() {
    const btn = document.getElementById('btnPickupReroll');
    btn.disabled = true;
    btn.textContent = 'Придумываю сцену…';
    try {
      state.scenario = await window.vh.sceneReroll();
      renderScenarioBanner();
      document.getElementById('chatLog').innerHTML = '';
      appendChatMsg('a', 'Новая сцена началась. Твой ход — подойди и заговори.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Новый сценарий';
    }
  }

  function renderScenarioBanner() {
    const el = document.getElementById('pickupScenarioText');
    if (!state.scenario) { el.textContent = ''; return; }
    el.textContent = `Место: ${state.scenario.location}. Ситуация: ${state.scenario.situation}. Настроение: ${state.scenario.mood}.`;
  }

  document.getElementById('btnPickupReroll').onclick = startNewScenario;

  // ─────────────────────────── чат: текст ───────────────────────────
  function wireChat() {
    document.getElementById('chatSend').onclick = sendTextChat;
    document.getElementById('chatInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendTextChat();
    });
    document.getElementById('btnPickupHelp').onclick = async () => {
      const typing = appendTyping();
      const res = await window.vh.sceneHelp();
      typing.remove();
      if (res.ok) appendSystemMsg(res.display);
      else appendChatMsg('err', `Ошибка: ${res.error}`);
    };
    document.getElementById('btnPickupFinish').onclick = async () => {
      const typing = appendTyping();
      const res = await window.vh.sceneEvaluate();
      typing.remove();
      if (res.ok) appendSystemMsg(res.display);
      else appendChatMsg('err', `Ошибка: ${res.error}`);
    };
  }

  function appendSystemMsg(text) {
    const log = document.getElementById('chatLog');
    const div = document.createElement('div');
    div.className = 'msg msg-sys';
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  async function sendTextChat() {
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    appendChatMsg('u', text);

    const typing = appendTyping();
    const res = await window.vh.sceneChat(text);
    typing.remove();
    handleChatResult(res);
  }

  function handleChatResult(res) {
    if (!res.ok) {
      appendChatMsg('err', `Ошибка: ${res.error}`);
      return;
    }
    appendChatMsg('a', res.display || '…');
    window.vh.avatarReact({ action: res.action, text: res.display });
    if (state.settings.audio?.autoSpeak && res.display) enqueueTts(res.display);
  }

  function appendChatMsg(kind, text) {
    const log = document.getElementById('chatLog');
    const div = document.createElement('div');
    div.className = `msg msg-${kind}`;
    if (kind === 'a') div.innerHTML = '<span class="who">Asuna</span>';
    if (kind === 'u') div.innerHTML = '<span class="who">Вы</span>';
    div.appendChild(document.createTextNode(text));
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  function appendTyping() {
    const log = document.getElementById('chatLog');
    const div = document.createElement('div');
    div.className = 'msg msg-a';
    div.innerHTML = '<span class="who">Asuna</span>…думает…';
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  // ─────────────────────────── микрофон: выбор устройства ───────────────────────────
  async function setupMicSelect() {
    const select = document.getElementById('micSelect');
    try {
      const tmpStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      tmpStream.getTracks().forEach((t) => t.stop());
    } catch (e) {
      select.innerHTML = '<option value="">Микрофон недоступен</option>';
      console.warn('getUserMedia (init) failed', e);
      return;
    }
    await refreshMicList();
    navigator.mediaDevices.addEventListener('devicechange', refreshMicList);
    select.onchange = () => {
      window.vh.patchSettings({ audio: { ...state.settings.audio, micDeviceId: select.value } });
    };
  }

  async function refreshMicList() {
    const select = document.getElementById('micSelect');
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === 'audioinput');
    select.innerHTML = '';
    mics.forEach((d, i) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Микрофон ${i + 1}`;
      select.appendChild(opt);
    });
    if (state.settings.audio?.micDeviceId && mics.some((m) => m.deviceId === state.settings.audio.micDeviceId)) {
      select.value = state.settings.audio.micDeviceId;
    }
  }

  // ─────────────────────────── запись голоса -> Whisper -> текст ───────────────────────────
  async function handleRecordedAudioFromBlob(blob) {
    const status = document.getElementById('recStatus');
    if (!blob.size) { status.textContent = ''; return; }

    status.textContent = 'распознаю голос…';
    const placeholder = appendChatMsg('u', '…распознаю голос…');
    let text = '';
    try {
      text = await transcribeAudio(blob);
    } catch (e) {
      placeholder.remove();
      appendChatMsg('err', `Не удалось распознать голос локально: ${e.message || e}. Проверь, что сервер запущен (server/run_server.bat) и в него подтянулся Whisper.`);
      status.textContent = '';
      return;
    }
    placeholder.remove();
    if (!text) { status.textContent = ''; return; }
    appendChatMsg('u', text);

    const typing = appendTyping();
    const res = await window.vh.sceneChat(text);
    typing.remove();
    status.textContent = '';
    handleChatResult(res);
  }

  async function transcribeAudio(blob) {
    const base = (state.settings.audio?.ttsServerUrl || 'http://127.0.0.1:8009').replace(/\/$/, '');
    const form = new FormData();
    form.append('audio', blob, 'voice.webm');
    form.append('language', 'ru');
    const resp = await fetch(`${base}/stt`, { method: 'POST', body: form });
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      throw new Error(`STT сервер вернул ${resp.status}${detail ? ': ' + detail.slice(0, 160) : ''}`);
    }
    const json = await resp.json();
    return (json.text || '').trim();
  }

  // ─────────────────────────── VAD (Voice Activity Detection) ───────────────────────────
  // Один клик — голосовой режим включён и остаётся включённым: сама слышит начало и
  // конец каждой фразы и отправляет автоматически, пока не выключишь. Замьючена на время
  // TTS-ответа Асуны (иначе голос из динамиков попадает обратно в микрофон) и на время
  // обработки предыдущей фразы (STT+LLM).
  let dialogueStream = null;
  let vadContext = null;
  let vadAnalyser = null;
  let vadInterval = null;
  let vadRecorder = null;
  let vadChunks = [];
  let vadIsSpeaking = false;
  let vadSilenceStart = null;
  let vadSpeechStart = null;
  state.vadProcessing = false;

  async function startVAD() {
    const micId = document.getElementById('micSelect').value;
    try {
      dialogueStream = await navigator.mediaDevices.getUserMedia({
        audio: micId
          ? { deviceId: { exact: micId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
          : { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });

      vadContext = new (window.AudioContext || window.webkitAudioContext)();
      if (vadContext.state === 'suspended') await vadContext.resume();
      const source = vadContext.createMediaStreamSource(dialogueStream);
      vadAnalyser = vadContext.createAnalyser();
      // Времянная область + RMS вместо усреднения частотных бинов: голос концентрируется
      // в первых ~15-20 бинах из 128 при типичном fftSize=256, так что усреднение по ВСЕМ
      // бинам (включая пустые высокие частоты) сильно занижало показания громкости и делало
      // порог непредсказуемым. RMS по сырой waveform — стандартный, надёжный способ.
      vadAnalyser.fftSize = 2048;
      source.connect(vadAnalyser);

      const dataArray = new Uint8Array(vadAnalyser.fftSize);
      vadIsSpeaking = false;
      vadSilenceStart = null;
      vadSpeechStart = null;

      function readRms() {
        vadAnalyser.getByteTimeDomainData(dataArray);
        let sumSquares = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const v = (dataArray[i] - 128) / 128;
          sumSquares += v * v;
        }
        return Math.sqrt(sumSquares / dataArray.length);
      }

      // Автокалибровка: меряем фоновый шум комнаты/микрофона первые ~800мс перед тем,
      // как вообще начать реагировать — фиксированный порог из настроек одинаково плохо
      // работает и в тихой комнате с тихим микрофоном (никогда не срабатывает), и в
      // шумной (фон никогда не опускается ниже порога — запись не останавливается сама).
      let calibrating = true;
      let noiseFloor = 0.01;
      const calibrationSamples = [];
      document.getElementById('recStatus').textContent = 'калибрую тишину…';
      setTimeout(() => {
        if (calibrationSamples.length) {
          calibrationSamples.sort((a, b) => a - b);
          noiseFloor = calibrationSamples[Math.floor(calibrationSamples.length * 0.7)];
        }
        calibrating = false;
        console.log('[VAD] калибровка завершена, фоновый шум ≈', noiseFloor.toFixed(4));
        document.getElementById('recStatus').textContent = 'слушаю…';
      }, 800);

      // Раньше порог считался ОДИН раз при старте и дальше не менялся весь сеанс —
      // если фон менялся (музыка, вентилятор, кто-то зашёл в комнату), порог оставался
      // прежним. Теперь noiseFloor медленно дрейфует вслед за реальным фоном всё время
      // работы VAD, но обновляется ТОЛЬКО по замерам во время подтверждённой тишины
      // (никогда — во время речи), чтобы не "съесть" голос пользователя.
      const NOISE_EMA_ALPHA = 0.02;

      // Барж-ин: перебить Асуну голосом, пока она говорит через TTS. Выключен по
      // умолчанию — без честного AEC голос из динамиков может просочиться в микрофон
      // и вызвать ложное срабатывание. Включается тумблером в Настройках; порог для
      // него всегда заметно выше обычного и требует более длинного устойчивого сигнала.
      let bargeSpeechStart = null;

      let debugTick = 0;
      vadInterval = setInterval(() => {
        const bargeInEnabled = !!state.settings.audio?.bargeIn;

        if (state.vadProcessing) {
          vadIsSpeaking = false;
          vadSilenceStart = null;
          vadSpeechStart = null;
          bargeSpeechStart = null;
          if (vadRecorder && vadRecorder.state === 'recording') vadRecorder.stop();
          document.getElementById('recStatus').textContent = 'распознаю и думаю…';
          return;
        }

        if (state.ttsPlaying) {
          if (!bargeInEnabled) {
            vadIsSpeaking = false;
            vadSilenceStart = null;
            vadSpeechStart = null;
            if (vadRecorder && vadRecorder.state === 'recording') vadRecorder.stop();
            document.getElementById('recStatus').textContent = 'Асуна отвечает…';
            return;
          }
          const volume = readRms();
          const bargeThreshold = Math.max(state.settings.audio?.vadThreshold || 0.03, noiseFloor * 1.8 + 0.008) * 2.2;
          const bargeMinMs = 450;
          if (volume > bargeThreshold) {
            if (!bargeSpeechStart) bargeSpeechStart = Date.now();
            else if (Date.now() - bargeSpeechStart >= bargeMinMs) {
              console.log('[VAD] barge-in: пользователь перебил Асуну');
              stopTts();
              bargeSpeechStart = null;
              vadIsSpeaking = true;
              vadSpeechStart = Date.now();
              vadSilenceStart = null;
              document.getElementById('recStatus').textContent = 'слышу тебя…';
            }
          } else {
            bargeSpeechStart = null;
          }
          return;
        }

        const volume = readRms();

        if (calibrating) {
          calibrationSamples.push(volume);
          return;
        }

        const userThreshold = state.settings.audio?.vadThreshold || 0.03;
        // Эффективный порог = фон + запас, но не ниже того, что задал пользователь в
        // настройках — так регулировка слайдером продолжает работать как "минимум",
        // а автокалибровка подстраивается под конкретную комнату сверху этого минимума.
        const threshold = Math.max(userThreshold, noiseFloor * 1.8 + 0.008);
        const silenceMs = state.settings.audio?.vadSilenceMs ?? 900;
        const minSpeechMs = state.settings.audio?.vadMinSpeechMs ?? 250;

        debugTick++;
        if (debugTick % 25 === 0) { // раз в ~2 сек, чтобы не спамить консоль
          console.log(`[VAD] громкость=${volume.toFixed(4)} порог=${threshold.toFixed(4)} шумфон=${noiseFloor.toFixed(4)} говорит=${vadIsSpeaking}`);
        }

        if (volume > threshold) {
          vadSilenceStart = null;
          if (!vadIsSpeaking) {
            vadIsSpeaking = true;
            vadSpeechStart = Date.now();
            document.getElementById('recStatus').textContent = 'слышу тебя…';
          } else if (vadSpeechStart && Date.now() - vadSpeechStart >= minSpeechMs) {
            startVADRecording();
          }
        } else if (vadIsSpeaking) {
          if (!vadSilenceStart) vadSilenceStart = Date.now();
          if (Date.now() - vadSilenceStart > silenceMs) {
            vadIsSpeaking = false;
            vadSpeechStart = null;
            stopVADRecording();
          }
        } else {
          noiseFloor = noiseFloor * (1 - NOISE_EMA_ALPHA) + volume * NOISE_EMA_ALPHA;
          document.getElementById('recStatus').textContent = 'слушаю…';
        }
      }, 80);
    } catch (e) {
      console.error('VAD start failed', e);
      toggleDialogueMode(false);
    }
  }

  function startVADRecording() {
    if (vadRecorder && vadRecorder.state === 'recording') return;
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    vadRecorder = new MediaRecorder(dialogueStream, { mimeType });
    vadChunks = [];
    vadRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) vadChunks.push(e.data); };
    vadRecorder.onstop = async () => {
      const blob = new Blob(vadChunks, { type: mimeType });
      state.vadProcessing = true;
      try {
        await handleRecordedAudioFromBlob(blob);
      } finally {
        state.vadProcessing = false;
      }
    };
    vadRecorder.start();
    document.getElementById('recStatus').textContent = 'записываю фразу…';
  }

  function stopVADRecording() {
    if (vadRecorder && vadRecorder.state === 'recording') vadRecorder.stop();
  }

  async function toggleDialogueMode(enabled) {
    state.isDialogueMode = enabled;
    if (enabled) {
      document.getElementById('btnDialogue').classList.add('recording');
      document.querySelector('#btnDialogue .rec-label').textContent = 'Голос вкл (клик = выкл)';
      document.getElementById('recStatus').textContent = 'слушаю…';
      await startVAD();
    } else {
      document.getElementById('btnDialogue').classList.remove('recording');
      document.querySelector('#btnDialogue .rec-label').textContent = 'Голос выкл';
      document.getElementById('recStatus').textContent = '';
      if (vadInterval) clearInterval(vadInterval);
      if (vadRecorder && vadRecorder.state === 'recording') vadRecorder.stop();
      if (vadContext) vadContext.close();
      if (dialogueStream) { dialogueStream.getTracks().forEach((t) => t.stop()); dialogueStream = null; }
      vadInterval = null;
      vadContext = null;
    }
  }

  function wireDialogue() {
    document.getElementById('btnDialogue').onclick = () => toggleDialogueMode(!state.isDialogueMode);
  }

  // ─────────────────────────── TTS: эквалайзер (Web Audio API) ───────────────────────────
  const eq = { ctx: null, analyser: null, data: null, bars: null, raf: null };

  function ensureEqualizer(audioEl) {
    if (eq.ctx) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      eq.ctx = new Ctx();
      const source = eq.ctx.createMediaElementSource(audioEl);
      eq.analyser = eq.ctx.createAnalyser();
      eq.analyser.fftSize = 64;
      eq.analyser.smoothingTimeConstant = 0.75;
      source.connect(eq.analyser);
      eq.analyser.connect(eq.ctx.destination);
      eq.data = new Uint8Array(eq.analyser.frequencyBinCount);
      eq.bars = Array.from(document.querySelectorAll('#ttsEqualizer span'));
    } catch (e) {
      console.warn('Equalizer unavailable:', e.message);
    }
  }

  function startEqualizer() {
    const el = document.getElementById('ttsEqualizer');
    el.classList.add('playing');
    if (!eq.analyser) return;
    if (eq.ctx.state === 'suspended') eq.ctx.resume().catch(() => {});
    const barCount = eq.bars.length;
    const step = () => {
      eq.analyser.getByteFrequencyData(eq.data);
      let sum = 0;
      for (let i = 0; i < barCount; i++) {
        const bin = Math.floor((i / barCount) * (eq.data.length * 0.6));
        const v = eq.data[bin] / 255;
        sum += v;
        eq.bars[i].style.height = `${Math.max(8, Math.round(v * 100))}%`;
      }
      const mouthLevel = Math.min(1, (sum / barCount) * 1.6);
      window.vh.sendMouthLevel(mouthLevel);
      eq.raf = requestAnimationFrame(step);
    };
    step();
  }

  function stopEqualizer() {
    const el = document.getElementById('ttsEqualizer');
    el.classList.remove('playing');
    if (eq.raf) cancelAnimationFrame(eq.raf);
    eq.raf = null;
    if (eq.bars) eq.bars.forEach((b) => (b.style.height = '8%'));
    window.vh.sendMouthLevel(0);
  }

  function enqueueTts(text) {
    state.ttsQueue.push(text);
    if (!state.ttsPlaying) playNextTts();
  }

  async function playNextTts() {
    if (!state.ttsQueue.length) { state.ttsPlaying = false; return; }
    state.ttsPlaying = true;
    const chunk = state.ttsQueue.shift();
    const player = document.getElementById('ttsPlayer');
    const status = document.getElementById('recStatus');
    try {
      const url = `${(state.settings.audio?.ttsServerUrl || 'http://127.0.0.1:8009').replace(/\/$/, '')}/tts`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: chunk,
          speaker: state.settings.audio?.ttsSpeaker || 'baya',
          rvc: state.settings.audio?.rvcEnabled !== false
        })
      });
      if (!resp.ok) throw new Error(`TTS сервер вернул ${resp.status}`);
      const audioBlob = await resp.blob();
      const objUrl = URL.createObjectURL(audioBlob);
      player.src = objUrl;
      ensureEqualizer(player);
      status.textContent = 'говорит…';
      startEqualizer();
      await new Promise((resolve) => {
        // Сохраняем resolve отдельно от onended/onerror, чтобы barge-in (stopTts)
        // мог оборвать ожидание немедленно.
        state.ttsAbortCurrent = resolve;
        player.onended = resolve;
        player.onerror = resolve;
        player.play().catch(resolve);
      });
      state.ttsAbortCurrent = null;
      stopEqualizer();
      URL.revokeObjectURL(objUrl);
    } catch (e) {
      console.warn('TTS playback failed', e);
      stopEqualizer();
      status.textContent = 'TTS недоступен';
      setTimeout(() => { status.textContent = ''; }, 2000);
    }
    playNextTts();
  }

  // Барж-ин: пользователь перебил Асуну голосом посреди ответа.
  function stopTts() {
    state.ttsQueue = [];
    const player = document.getElementById('ttsPlayer');
    try {
      player.onended = null;
      player.onerror = null;
      player.pause();
    } catch (e) { /* noop */ }
    if (state.ttsAbortCurrent) {
      const resolve = state.ttsAbortCurrent;
      state.ttsAbortCurrent = null;
      resolve();
    }
    stopEqualizer();
    state.ttsPlaying = false;
  }

  // ─────────────────────────── настройки ───────────────────────────
  async function updateModelList() {
    const select = document.getElementById('setModel');
    if (!select) return;
    const provider = document.getElementById('setApiType').value;

    select.disabled = true;
    const current = select.value;

    try {
      const models = await window.vh.getAvailableLLMModels({ provider });
      if (!models) throw new Error('Сервер не вернул список моделей');

      select.innerHTML = '';
      models.forEach(m => {
        const opt = document.createElement('option');
        opt.value = m;
        opt.textContent = m;
        if (m === current) opt.selected = true;
        select.appendChild(opt);
      });

      if (!models.includes(current)) {
        const opt = document.createElement('option');
        opt.value = current;
        opt.textContent = current || 'Не указана';
        opt.selected = true;
        select.prepend(opt);
      }
    } catch (e) {
      console.error('Failed to update model list:', e);
      // Fallback: just put the current model back
      select.innerHTML = `<option value="${current}">${current || 'Ошибка загрузки'}</option>`;
    } finally {
      select.disabled = false;
    }
  }

  function wireSettings() {
    document.getElementById('setApiType').onchange = async (e) => {
      const show = (e.target.value === 'openai-compatible' || e.target.value === 'gemini');
      document.getElementById('baseUrlField').style.display = show ? 'flex' : 'none';
      document.getElementById('baseUrlHint').style.display = show ? 'block' : 'none';
      await updateModelList();
    };
    document.getElementById('setSave').onclick = () => {
      const llm = {
        apiType: document.getElementById('setApiType').value,
        apiKey: document.getElementById('setApiKey').value.trim(),
        model: document.getElementById('setModel').value.trim(),
        baseUrl: document.getElementById('setBaseUrl').value.trim()
      };
      state.settings.llm = llm;
      window.vh.patchSettings({ llm });
      flashSaved(document.getElementById('setSave'));
    };

    document.getElementById('setTtsUrl').onchange = (e) => {
      state.settings.audio = { ...state.settings.audio, ttsServerUrl: e.target.value.trim() };
      window.vh.patchSettings({ audio: state.settings.audio });
    };
    document.getElementById('setTtsSpeaker').onchange = (e) => {
      state.settings.audio = { ...state.settings.audio, ttsSpeaker: e.target.value.trim() || 'baya' };
      window.vh.patchSettings({ audio: state.settings.audio });
    };
    document.getElementById('toggleRvc').onchange = (e) => {
      state.settings.audio = { ...state.settings.audio, rvcEnabled: e.target.checked };
      window.vh.patchSettings({ audio: state.settings.audio });
    };
    document.getElementById('setVadThreshold').oninput = (e) => {
      const val = parseFloat(e.target.value);
      document.getElementById('vadVal').textContent = val.toFixed(2);
      state.settings.audio = { ...state.settings.audio, vadThreshold: val };
    };
    document.getElementById('setVadThreshold').onchange = () => window.vh.patchSettings({ audio: state.settings.audio });
    document.getElementById('setVadSilence').oninput = (e) => {
      const val = parseInt(e.target.value, 10);
      document.getElementById('vadSilenceVal').textContent = val;
      state.settings.audio = { ...state.settings.audio, vadSilenceMs: val };
    };
    document.getElementById('setVadSilence').onchange = () => window.vh.patchSettings({ audio: state.settings.audio });
    document.getElementById('toggleAutoSpeak').onchange = (e) => {
      state.settings.audio = { ...state.settings.audio, autoSpeak: e.target.checked };
      window.vh.patchSettings({ audio: state.settings.audio });
    };
    document.getElementById('toggleBargeIn').onchange = (e) => {
      state.settings.audio = { ...state.settings.audio, bargeIn: e.target.checked };
      window.vh.patchSettings({ audio: state.settings.audio });
    };
    document.getElementById('btnTestTts').onclick = () => enqueueTts('Привет! Это проверка моего голоса.');

    document.getElementById('toggleAOT').onchange = (e) => {
      state.settings.alwaysOnTop = e.target.checked;
      window.vh.toggleAlwaysOnTop(e.target.checked);
    };
    document.getElementById('scaleRange').oninput = (e) => {
      const pct = Number(e.target.value);
      document.getElementById('scaleVal').textContent = pct + '%';
      state.settings.scale = pct / 100;
    };
    document.getElementById('scaleRange').onchange = () => window.vh.patchSettings({ scale: state.settings.scale });

    document.getElementById('setOllamaSave').onclick = () => {
      const ollama = {
        autoStart: document.getElementById('toggleOllamaAuto').checked,
        host: document.getElementById('setOllamaHost').value.trim() || 'http://127.0.0.1:11434',
        model: document.getElementById('setOllamaModel').value.trim() || 'gemma3n',
        keepAliveMinutes: state.settings.ollama?.keepAliveMinutes || 30
      };
      state.settings.ollama = ollama;
      window.vh.patchSettings({ ollama });
      flashSaved(document.getElementById('setOllamaSave'));
    };
  }

  function flashSaved(btn) {
    const old = btn.textContent;
    btn.textContent = 'Сохранено ✓';
    setTimeout(() => (btn.textContent = old), 1300);
  }

  function applySettingsToUI() {
    document.getElementById('toggleAOT').checked = !!state.settings.alwaysOnTop;
    document.getElementById('setApiType').value = state.settings.llm?.apiType || 'anthropic';
    document.getElementById('setApiKey').value = state.settings.llm?.apiKey || '';
    document.getElementById('setBaseUrl').value = state.settings.llm?.baseUrl || '';
    { const showBaseUrl = (state.settings.llm?.apiType === 'openai-compatible' || state.settings.llm?.apiType === 'gemini');
      document.getElementById('baseUrlField').style.display = showBaseUrl ? 'flex' : 'none';
      document.getElementById('baseUrlHint').style.display = showBaseUrl ? 'block' : 'none'; }
    updateModelList();

    document.getElementById('setTtsUrl').value = state.settings.audio?.ttsServerUrl || 'http://127.0.0.1:8009';
    document.getElementById('setTtsSpeaker').value = state.settings.audio?.ttsSpeaker || 'baya';
    document.getElementById('toggleRvc').checked = state.settings.audio?.rvcEnabled !== false;
    const vadT = state.settings.audio?.vadThreshold || 0.03;
    document.getElementById('setVadThreshold').value = vadT;
    document.getElementById('vadVal').textContent = vadT.toFixed(2);
    const vadS = state.settings.audio?.vadSilenceMs ?? 900;
    document.getElementById('setVadSilence').value = vadS;
    document.getElementById('vadSilenceVal').textContent = vadS;
    document.getElementById('toggleAutoSpeak').checked = state.settings.audio?.autoSpeak !== false;
    document.getElementById('toggleBargeIn').checked = !!state.settings.audio?.bargeIn;

    const pct = Math.round((state.settings.scale || 1) * 100);
    document.getElementById('scaleRange').value = pct;
    document.getElementById('scaleVal').textContent = pct + '%';

    document.getElementById('toggleOllamaAuto').checked = state.settings.ollama?.autoStart !== false;
    document.getElementById('setOllamaHost').value = state.settings.ollama?.host || 'http://127.0.0.1:11434';
    document.getElementById('setOllamaModel').value = state.settings.ollama?.model || 'gemma3n';
  }
})();
