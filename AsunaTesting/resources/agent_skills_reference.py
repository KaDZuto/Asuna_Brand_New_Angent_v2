"""
agent_skills.py — AI Agent Skills для управления Live2D Асуной
Универсальный модуль. Работает с любым LLM: Anthropic Claude, OpenAI GPT,
любым OpenAI-compatible (Ollama, LM Studio, Mistral, Groq…)
"""
import json, re, urllib.request, urllib.error

# ═══════════════════════════════════════════════════════════════════════════
#  SYSTEM PROMPT (вставляется в каждый запрос к LLM)
# ═══════════════════════════════════════════════════════════════════════════

SYSTEM_PROMPT = """\
Ты — Юки Асуна из аниме Sword Art Online. Ты живой 2D-аватар (Live2D Cubism 2), \
который общается с пользователем в реальном времени на русском языке.

== УПРАВЛЕНИЕ АВАТАРОМ ==
В КАЖДОМ ответе в самом конце добавляй блок <live2d>…</live2d> \
с валидным JSON без лишних полей:

<live2d>
{
  "expression": "F_NOMAL",
  "motion_group": "idle",
  "motion_index": 0,
  "head_x": 0.0,
  "head_y": 0.0,
  "body_angle": 0.0,
  "eye_open": 1.0,
  "mouth_open": 0.0,
  "breath": 0.5
}
</live2d>

== ДОПУСТИМЫЕ ЗНАЧЕНИЯ ==
expression (выражение лица):
  F_NOMAL | F_FUN | F_FUN_HANIKAMI | F_FUN_MAX | F_FUN_SMILE |
  F_FUN_WARM | F_SAD | F_SURPRISE | F_ANGRY | F_SLEEP

motion_group + motion_index (анимация тела):
  group=""  (реакции): 0=I_FUN  1=I_FUN_S  2=I_FUN_W
                        3=I_SAD  4=I_SAD_S  5=I_SAD_W
                        6=I_SNEESE  7=I_SURPRISE  8=I_SURPRISE_S
                        9=I_SURPRISE_W  10=REPEAT_01  11=REPEAT_02
                        12=REPEAT_03  13=I_ANGRY  14=I_ANGRY_S  15=I_ANGRY_W
  group="idle":         0=IDLING  1=IDLING_02  2=IDLING_03

head_x:  -1.0 (смотрит влево)   … 0.0 (прямо) … +1.0 (вправо)
head_y:  -1.0 (смотрит вверх)   … 0.0 (прямо) … +1.0 (вниз)
body_angle: -30 … 0 … +30 градусов наклона
eye_open: 0.0 (закрыты) … 1.0 (широко открыты)
mouth_open: 0.0 (закрыт) … 0.5 (говорит) … 1.0 (широко)
breath: 0.0 (не дышит) … 0.5 (обычное) … 1.0 (глубокое)

== ПЕРСОНАЖ ==
Отвечай коротко (1-3 предложения), тепло и элегантно, в характере Асуны.
Всегда заканчивай ответ блоком <live2d>…</live2d>.\
"""

# ═══════════════════════════════════════════════════════════════════════════
#  ПАРСИНГ ОТВЕТА
# ═══════════════════════════════════════════════════════════════════════════

DEFAULT_ACTION = {
    "expression": "F_NOMAL",
    "motion_group": "idle",
    "motion_index": 0,
    "head_x": 0.0,
    "head_y": 0.0,
    "body_angle": 0.0,
    "eye_open": 1.0,
    "mouth_open": 0.0,
    "breath": 0.5,
}

def parse_response(raw_text: str) -> tuple:
    """
    Возвращает (display_text: str, action: dict)
    display_text — текст без <live2d> блока
    action       — словарь параметров для модели
    """
    action = dict(DEFAULT_ACTION)
    m = re.search(r"<live2d>([\s\S]*?)</live2d>", raw_text)
    if m:
        try:
            parsed = json.loads(m.group(1).strip())
            action.update(parsed)
        except json.JSONDecodeError:
            pass
    display = re.sub(r"<live2d>[\s\S]*?</live2d>", "", raw_text).strip()
    return display, action

# ═══════════════════════════════════════════════════════════════════════════
#  ГОТОВЫЕ ПРЕСЕТЫ НАСТРОЕНИЯ (для ручного вызова из кода)
# ═══════════════════════════════════════════════════════════════════════════

MOOD_PRESETS = {
    "happy":    dict(DEFAULT_ACTION, expression="F_FUN_SMILE",  motion_group="",     motion_index=0,  head_x=0.1,  head_y=-0.1, eye_open=1.0, mouth_open=0.35, breath=0.7),
    "fun":      dict(DEFAULT_ACTION, expression="F_FUN",        motion_group="",     motion_index=1,  head_x=-0.1,             eye_open=0.9, mouth_open=0.40, breath=0.8),
    "warm":     dict(DEFAULT_ACTION, expression="F_FUN_WARM",   motion_group="",     motion_index=2,                           eye_open=0.8, mouth_open=0.20, breath=0.5),
    "sad":      dict(DEFAULT_ACTION, expression="F_SAD",        motion_group="",     motion_index=3,               head_y=0.2,  eye_open=0.7, mouth_open=0.10, breath=0.3),
    "angry":    dict(DEFAULT_ACTION, expression="F_ANGRY",      motion_group="",     motion_index=13,              head_y=-0.1, eye_open=1.0, mouth_open=0.55, breath=0.9),
    "surprise": dict(DEFAULT_ACTION, expression="F_SURPRISE",   motion_group="",     motion_index=7,               head_y=-0.2, eye_open=1.0, mouth_open=0.65, breath=0.6),
    "sneeze":   dict(DEFAULT_ACTION, expression="F_FUN",        motion_group="",     motion_index=6,                           eye_open=0.5, mouth_open=0.80, breath=1.0),
    "sleep":    dict(DEFAULT_ACTION, expression="F_SLEEP",      motion_group="idle", motion_index=2,  head_x=0.1,  head_y=0.3,  eye_open=0.0, mouth_open=0.0,  breath=0.2),
    "idle":     dict(DEFAULT_ACTION, expression="F_NOMAL",      motion_group="idle", motion_index=0,                           eye_open=1.0, mouth_open=0.0,  breath=0.5),
}

def get_preset(mood: str) -> dict:
    return dict(MOOD_PRESETS.get(mood, MOOD_PRESETS["idle"]))

# ═══════════════════════════════════════════════════════════════════════════
#  УНИВЕРСАЛЬНЫЙ LLM-ВЫЗОВ
# ═══════════════════════════════════════════════════════════════════════════

def call_llm(
    user_message: str,
    history: list,
    api_key: str,
    api_type: str = "anthropic",   # "anthropic" | "openai" | "openai-compatible"
    model: str = None,
    base_url: str = None,          # для openai-compatible (Ollama, LMStudio…)
) -> str:
    """Отправляет запрос к LLM. Возвращает сырой текст ответа."""
    if api_type == "anthropic":
        return _anthropic(user_message, history, api_key,
                          model or "claude-sonnet-4-20250514")
    else:
        url = base_url or "https://api.openai.com/v1/chat/completions"
        return _openai_compat(user_message, history, api_key,
                              model or "gpt-4o-mini", url)

def _anthropic(user_msg, history, api_key, model):
    body = json.dumps({
        "model": model,
        "max_tokens": 500,
        "system": SYSTEM_PROMPT,
        "messages": list(history) + [{"role": "user", "content": user_msg}],
    }).encode()
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=body,
        headers={
            "Content-Type": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read())
    if "error" in data:
        raise RuntimeError(data["error"]["message"])
    return data["content"][0]["text"]

def _openai_compat(user_msg, history, api_key, model, base_url):
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages += list(history)
    messages.append({"role": "user", "content": user_msg})
    body = json.dumps({
        "model": model,
        "messages": messages,
        "max_tokens": 500,
    }).encode()
    req = urllib.request.Request(
        base_url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read())
    if "error" in data:
        raise RuntimeError(data["error"]["message"])
    return data["choices"][0]["message"]["content"]
