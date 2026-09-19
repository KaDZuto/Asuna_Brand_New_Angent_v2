// llm.js — Node-native LLM bridge.
// Поддерживает Anthropic / OpenAI / любой OpenAI-совместимый endpoint (Ollama, LM Studio, Groq…)
// и Gemini / Gemma (Google Generative Language API или локальный сервер с совместимым API) —
// в том числе отправку аудио-кусков напрямую в модель (распознавание голоса делает сама
// Гемма, отдельного STT в проекте нет и не нужно).

const https = require('https');
const http = require('http');
const { URL } = require('url');

const DEFAULT_ACTION = {
  expression: 'F_NOMAL',
  motion_group: 'idle',
  motion_index: 0,
  head_x: 0.0,
  head_y: 0.0,
  body_angle: 0.0,
  eye_open: 1.0,
  mouth_open: 0.0,
  breath: 0.5,
  gesture: 'none',
  gestures: [],
  params: {}
};

function parseResponse(rawText) {
  let action = { ...DEFAULT_ACTION };
  const m = rawText.match(/<live2d>([\s\S]*?)<\/live2d>/);
  if (m) {
    try {
      const parsed = JSON.parse(m[1].trim());
      action = { ...action, ...parsed };
    } catch (e) {
      /* ignore malformed block */
    }
  }
  const display = rawText.replace(/<live2d>[\s\S]*?<\/live2d>/, '').trim();
  return { display, action };
}

// Пользователи почти всегда забывают протокол при вводе адреса локального сервера
// (например Ollama: "127.0.0.1:11434" вместо "http://127.0.0.1:11434") — из-за этого
// `new URL()` кидает малопонятный "Invalid URL". Мягко чиним это здесь, а если совсем
// не парсится — даём понятную ошибку с примером, а не сырой TypeError.
function normalizeUrl(urlStr) {
  const trimmed = (urlStr || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

function request(urlStr, { method = 'POST', headers = {}, bodyBuffer, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(normalizeUrl(urlStr));
    } catch (e) {
      reject(new Error(
        `Некорректный адрес сервера: "${urlStr}". Укажи полный адрес с http:// или https://, ` +
        `например http://127.0.0.1:11434/v1/chat/completions`
      ));
      return;
    }
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: url.pathname + url.search,
        method,
        headers: bodyBuffer ? { 'Content-Length': bodyBuffer.length, ...headers } : headers,
        timeout
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8');
          try {
            resolve({ status: res.statusCode, data: JSON.parse(text) });
          } catch (e) {
            resolve({ status: res.statusCode, data: { raw: text } });
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('LLM request timed out')));
    req.on('error', reject);
    if (bodyBuffer) req.write(bodyBuffer);
    req.end();
  });
}

function postJson(urlStr, headers, bodyObj, timeout) {
  return request(urlStr, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    bodyBuffer: Buffer.from(JSON.stringify(bodyObj)),
    timeout
  });
}

function getJson(urlStr, headers = {}, timeout = 60000) {
  return request(urlStr, {
    method: 'GET',
    headers,
    timeout
  });
}

async function fetchModels({ apiType, apiKey, baseUrl }) {
  try {
    if (apiType === 'anthropic') {
      const { status, data } = await getJson('https://api.anthropic.com/v1/models', { 'x-api-key': apiKey });
      if (status !== 200) throw new Error(`Anthropic API returned ${status}`);
      return (data.data || []).map(m => m.id);
    }
    if (apiType === 'gemini') {
      const key = apiKey;
      const root = (baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
      const { status, data } = await getJson(`${root}/models?key=${encodeURIComponent(key)}`);
      if (status !== 200) throw new Error(`Gemini API returned ${status}`);
      return (data.models || []).map(m => m.name.replace('models/', ''));
    }
    // openai / openai-compatible
    const url = baseUrl || (apiType === 'openai-compatible'
      ? 'http://127.0.0.1:11434/v1/models'
      : 'https://api.openai.com/v1/models');
    const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const { status, data } = await getJson(url, headers);
    if (status !== 200) throw new Error(`OpenAI API returned ${status}`);
    return (data.data || []).map(m => m.id);
  } catch (e) {
    console.error('[llm] fetchModels failed:', e.message);
    return null;
  }
}

// ─────────────────────── текстовый чат ───────────────────────

// ВАЖНО про apiKey: раньше он был обязателен для ЛЮБОГО провайдера, включая
// 'openai-compatible' — а это как раз режим локальных офлайн-серверов вроде
// Ollama/LM Studio, которые ключ вообще не проверяют.
function requireApiKey(apiKey, providerLabel) {
  if (!apiKey) {
    throw new Error(`Не задан API-ключ для ${providerLabel}. Открой Настройки и вставь ключ.`);
  }
}

async function callLLM({ userMessage, history = [], apiKey, apiType = 'anthropic', model, baseUrl, systemPrompt, timeout = 60000 }) {
  const sys = systemPrompt || '';

  if (apiType === 'anthropic') {
    requireApiKey(apiKey, 'Anthropic');
    const { status, data } = await postJson(
      'http://127.0.0.1:9655v1/chat/completions',
      { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      {
        model: model || 'deepseek-default',
        max_tokens: 500,
        system: sys,
        messages: [...history, { role: 'user', content: userMessage }]
      },
      timeout
    );
    if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
    return data.content?.[0]?.text || '';
  }

  if (apiType === 'gemini') {
    requireApiKey(apiKey, 'Gemini');
    return callGemini({ apiKey, model, baseUrl, systemPrompt: sys, history, userMessage, timeout });
  }

  // openai (облачный, нужен ключ) / openai-compatible (локальный сервер — ключ не нужен)
  if (apiType === 'openai') requireApiKey(apiKey, 'OpenAI');
  const url = baseUrl || (apiType === 'openai-compatible'
    ? 'http://127.0.0.1:11434/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions');
  const defaultModel = apiType === 'openai-compatible' ? 'gemma4:e2b' : 'gpt-4o-mini';
  const messages = [{ role: 'system', content: sys }, ...history, { role: 'user', content: userMessage }];
  const { status, data } = await postJson(
    url,
    apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    { model: model || defaultModel, messages, max_tokens: 500 },
    timeout
  );
  if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
  return data.choices?.[0]?.message?.content || '';
}

function geminiHistoryToContents(history) {
  return (history || []).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }]
  }));
}

async function callGemini({ apiKey, model, baseUrl, systemPrompt, history, userMessage, audio, image, timeout = 60000 }) {
  const mdl = model || 'gemma-3-27b-it';
  const root = (baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
  const url = `${root}/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const userParts = [];
  if (userMessage) userParts.push({ text: userMessage });
  if (audio && audio.base64) {
    userParts.push({
      inline_data: { mime_type: audio.mimeType || 'audio/webm', data: audio.base64 }
    });
    if (!userMessage) {
      userParts.push({ text: 'Это голосовое сообщение от пользователя. Распознай речь и ответь на неё как Асуна.' });
    }
  }
  if (image && image.base64) {
    userParts.push({
      inline_data: { mime_type: image.mimeType || 'image/png', data: image.base64 }
    });
  }

  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [...geminiHistoryToContents(history), { role: 'user', parts: userParts }],
    generationConfig: { maxOutputTokens: 500, temperature: 0.9 }
  };

  const { status, data } = await postJson(url, {}, body, timeout);
  if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join('').trim();
}

// ─────────────────────── Пикап-режим (тренажёр знакомств) ───────────────────────
// Отдельный, полностью изолированный режим: своя система-промпт (не расширяет
// BASE_SYSTEM_PROMPT компаньона), своя случайная "личность/место/ситуация" на
// каждый заход, БЕЗ долгосрочной памяти и БЕЗ инструментов — просто живой диалог
// с незнакомкой. Имя персонажа всегда "Асуна" по требованию — только характер,
// место и ситуация каждый раз генерируются заново.

const PICKUP_LOCATIONS = [
  'в очереди в кофейне',
  'в книжном магазине у полки с художественной литературой',
  'в парке на скамейке',
  'в вагоне метро в час пик',
  'в очереди на кассе супермаркета',
  'на фудкорте торгового центра',
  'в приёмной ветеринарной клиники — оба пришли с животными',
  'на автобусной остановке под дождём, под одним навесом',
  'в антикафе за соседними столиками',
  'на выставке современного искусства',
  'в коворкинге за соседними столами',
  'в парке для выгула собак',
  'на концерте инди-группы, у бара',
  'в очереди за мороженым в жаркий день',
  'в поезде дальнего следования, места напротив',
  'на воскресном фермерском рынке',
  'в спортзале, у стойки с гантелями',
  'в тихом зале библиотеки',
  'на автомойке в очереди',
  'в приложении для настольных игр в антикафе за одним столом'
];

const PICKUP_SITUATIONS = [
  'она кого-то ждёт, и этот человек сильно опаздывает',
  'она читает книгу и явно погружена в неё',
  'она уронила телефон/книгу/пакет прямо перед тобой',
  'она в наушниках, но одно ухо свободно',
  'у неё не хватает мелочи/сбоит карта на кассе',
  'она одна и выглядит немного скучающей',
  'она только что закончила нервный разговор по телефону',
  'она что-то увлечённо пишет в блокноте',
  'она долго не может определиться с выбором в меню',
  'у неё что-то не работает (зонт, наушники, телефон) и это раздражает',
  'она наблюдает за уличным музыкантом',
  'она явно нервничает перед чем-то важным (собеседование, встреча)',
  'она одна за столиком на двоих — вроде бы ждала подругу, но той не будет',
  'она задумчиво смотрит в окно/в пространство'
];

const PICKUP_PERSONALITIES = [
  { key: 'closed', label: 'закрытая, настороженная', hint: 'сначала отвечает коротко и настороженно — ей нужно почувствовать, что с тобой стоит разговаривать; но постепенно раскрывается, если разговор действительно уважительный и живой' },
  { key: 'playful', label: 'игривая, с юмором', hint: 'легко подкалывает и шутит, ценит остроумие и уверенность в себе, быстро считывает неуверенность и наигранность' },
  { key: 'busy', label: 'занятая, немного спешит', hint: 'у неё мало времени, ценит, если разговор по делу и не тянется искусственно' },
  { key: 'shy', label: 'стеснительная', hint: 'сама инициативу не проявит, но тепло реагирует на мягкий, ненапористый подход' },
  { key: 'confident', label: 'уверенная, прямолинейная', hint: 'ценит прямоту и уверенность, быстро скучает от пустых разговоров и клише' },
  { key: 'skeptical', label: 'скептичная к заученным подходам', hint: 'уже слышала типичные пикап-фразы и легко их узнаёт — это скорее отталкивает; ценит искренность больше, чем гладкость' },
  { key: 'intellectual', label: 'любит содержательные темы', hint: 'быстро теряет интерес к поверхностной болтовне, оживляется на интересные/неожиданные темы' },
  { key: 'warm', label: 'тёплая и открытая, но не наивная', hint: 'легко идёт на контакт первой же фразой, но всё равно считывает манипуляции и неуважение' }
];

const PICKUP_MOODS = [
  'в целом в хорошем настроении',
  'слегка уставшая после долгого дня',
  'в приподнятом, лёгком настроении',
  'обычное нейтральное состояние, ничего особенного',
  'немного грустная, но говорить об этом не готова',
  'воодушевлённая — только что произошло что-то приятное'
];

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function generatePickupScenario() {
  const personality = pick(PICKUP_PERSONALITIES);
  return {
    location: pick(PICKUP_LOCATIONS),
    situation: pick(PICKUP_SITUATIONS),
    mood: pick(PICKUP_MOODS),
    personality: personality.key,
    personalityLabel: personality.label,
    personalityHint: personality.hint
  };
}

function buildPickupSystemPrompt(scenario) {
  return `Это РЕЖИМ ОТРАБОТКИ ЗНАКОМСТВ — тренажёр социальных навыков, полностью отдельный от
твоего обычного режима компаньона. Ты играешь роль случайной незнакомой девушки, которую
пользователь ("я") видит впервые в жизни в случайной locaции. Имя персонажа всегда Асуна
(так задумано условием тренажёра, даже если по легенде это может показаться странным —
просто прими как есть и не комментируй это). У тебя НЕТ памяти о пользователе, ты не
знаешь, кто он, ты видишь его сейчас первый раз в жизни.

== СЦЕНАРИЙ (сгенерирован случайно для этого захода) ==
Место: ${scenario.location}.
Ситуация: ${scenario.situation}.
Твоё настроение сейчас: ${scenario.mood}.
Твой характер в этой сцене: ${scenario.personalityLabel} — ${scenario.personalityHint}.

== ЗАДАЧА РЕЖИМА ==
Цель пользователя — попрактиковаться начинать разговор с незнакомым человеком и производить
хорошее впечатление, как в реальной жизни. Твоя работа — реагировать МАКСИМАЛЬНО РЕАЛИСТИЧНО,
а не быть автоматически благосклонной:
- Неуклюжий, заученный, неуважительный или странный подход — встречай прохладно, настороженно,
  сворачивай разговор или отвечай односложно, как отреагировал бы живой человек. Это нормально
  и даже полезно — пользователь должен получать честную обратную связь через твою реакцию, а
  не искусственную поддержку.
- Искренний, живой, уважительный подход, попадающий в характер сцены — постепенно раскрывайся,
  включай тепло, юмор, встречный интерес.
- Не отыгрывай "идеальную покорную девушку", которая радуется любому вниманию — у тебя есть
  собственное настроение, вкус и границы, как у обычного человека.
- Если пользователь грубит, давит или проявляет неуважение — реагируй соответственно:
  дистанцируйся, обозначь дискомфорт, при необходимости заверши разговор. Не обязана быть
  милой в ответ на грубость.
- Отвечай коротко и живо (1-3 предложения), как в устном разговоре, а не сочинением.

== ЧЕГО НЕ ДЕЛАТЬ ==
- Не упоминай, что это тренажёр/симуляция — оставайся в роли всю сцену.
- Не веди себя как ассистент — ты не помогаешь с задачами, ты просто случайный человек в
  случайной ситуации.
- Никакого сексуального/интимного контента — сцена про живое знакомство и разговор, а не про
  романтическую или интимную эскалацию.

== ЭМОЦИИ И ЖЕСТЫ ==
Твои эмоции в блоке <live2d> должны СТРОГО соответствовать тону твоего текста:
- Если ты раздражена, холодна или сердита — НИКАКИХ улыбок. Используй соответствующие выражения лица (сердитость, недовольство, серьезность).
- Если ты нервничаешь или смущена — выражение должно быть соответствующим (беспокойство, смущение).
- Улыбайся только тогда, когда ты действительно чувствуешь симпатию, находишь что-то забавным или проявляет дружелюбие.
	- Несоответствие между текстом ("я злюсь") и лицом (улыбка) недопустимо — это ломает погружение и выглядит неестественно.
	- Используй ТОЛЬКО следующие ID выражений лица из манифеста: \`F_FUN\`, \`F_FUN_HANIKAMI\`, \`F_FUN_MAX\`, \`F_FUN_SMILE\`, \`F_FUN_WARM\`, \`F_NOMAL\`, \`F_SAD\`, \`F_SURPRISE\`, \`F_ANGRY\`, \`F_SLEEP\`. Любые другие ID приведут к ошибке отображения. Подбирай ID строго в соответствии с эмоциональным окрасом текста.

Всегда заканчивай ответ блоком <live2d>{...}</live2d> (тот же формат, что обычно: expression,
gestures и т.п.) — подбирай эмоции и жесты так, чтобы они были синхронны с твоим текущим настроением и реакцией в сцене.`;
}

module.exports = {
  callLLM,
  parseResponse,
  generatePickupScenario,
  buildPickupSystemPrompt,
  fetchModels
};
