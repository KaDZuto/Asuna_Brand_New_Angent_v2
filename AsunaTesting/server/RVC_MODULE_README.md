# RVC-модуль голоса Асуны

## Что делает модуль

Приложение сохраняет два независимых процесса:

1. **Ollama** (`127.0.0.1:11434`) генерирует текст ответа LLM.
2. **Silero** (`127.0.0.1:8009`) превращает текст в аудио.
3. **RVC** опционально меняет тембр уже готового Silero-аудио на голос Асуны.

RVC не заменяет Ollama и не обращается к Ollama. Автозапуск Ollama в
`server/run_server.bat` сохранён.

## Переключатель

Откройте в приложении `Панель управления -> Настройки -> Голос`.

- **Использовать RVC для голоса Асуны: включено**: Silero -> RVC -> воспроизведение.
- **Выключено**: Silero -> воспроизведение без RVC.

Настройка сохраняется в `pickup-settings.json` Electron. Каждый TTS-запрос
передаёт её серверу полем `rvc`:

```json
{
  "text": "Привет!",
  "speaker": "baya",
  "rvc": true
}
```

## Файлы модуля

В `server/rvc_runtime` находятся компактный RVC runtime, HuBERT, RMVPE,
предобученная модель `Asuna_YuukiAsuna.pth` от MahdeenSky, индекс `Asuna_YuukiAsuna_v2.index`
и локальный FFmpeg с DLL. Источник модели:
`https://huggingface.co/MahdeenSky/MahdeenSkyRVC`.
Полный список файлов и точных относительных путей находится в
`server/RVC_RUNTIME_MANIFEST.txt`.
Сервер использует CUDA-интерпретатор `C:\RVC\RVC\.venv\Scripts\python.exe`.
В нём установлен `torch 2.7.1+cu118`; поэтому Silero и RVC работают на GTX 1660 Ti.
Старый `server/venv` с `torch+cpu` для запуска сервера больше не используется.

Пути можно переопределить переменными окружения:

```bat
set RVC_ENABLED=1
set RVC_ROOT=C:\path\to\AsunaTesting\server\rvc_runtime
set RVC_MODEL_PATH=C:\path\to\Asuna.pth
set RVC_INDEX_PATH=C:\path\to\Asuna.index
set RVC_INDEX_RATE=0.75
set RVC_PITCH=-4
set RVC_PROTECT=0.5
```

Для текущей модели Yuuki Asuna рекомендованный профиль: `pitch=-4`,
`index-rate=0.75`, `protect=0.5`. Нулевой pitch оставляет голос слишком высоким
и может давать детский оттенок на голосе Silero `baya`; значение `protect=0.5`
бережёт согласные и уменьшает шипение.

Если RVC недоступен или завершается с ошибкой, сервер возвращает обычный
Silero-аудиопоток и пишет причину в консоль `[tts_server]`.

## Запуск

Запускайте `server/run_server.bat`. Скрипт сначала проверяет/запускает Ollama,
затем запускает Silero TTS через CUDA Python. Whisper намеренно оставлен на CPU,
чтобы не занимать VRAM во время синтеза.

В логе запуска должно быть:

```text
[run_server] Использую CUDA: C:\RVC\RVC\.venv\Scripts\python.exe
[tts_server] Silero модель загружена ... устройство: cuda
```

Проверка Silero:

```powershell
Invoke-WebRequest http://127.0.0.1:8009/health
```

Если появляется `WinError 10048`, сервер уже запущен на порту `8009`.
Закрывать второй экземпляр не нужно: `run_server.bat` теперь проверяет `/health`
и не запускает дубликат. Если уже запущен старый CPU-сервер, остановите его
клавишами `Ctrl+C` в его окне и запустите `run_server.bat` заново; нужен ответ
`"device":"cuda"`.

Проверка без RVC:

```powershell
$body = '{"text":"Проверка Silero","rvc":false}'
Invoke-WebRequest -Uri http://127.0.0.1:8009/tts -Method Post -ContentType 'application/json' -Body $body -OutFile "$env:TEMP\silero.wav"
```

## Инструкция для другой нейросети

Работай только с каталогом `C:\Users\Alexius\Downloads\Asuna_PT_TEST\AsunaTesting`.
Не удаляй и не отключай автозапуск Ollama: он нужен приложению для локальной LLM.

Для изменения RVC:

1. UI находится в `renderer/control.html` и `renderer/control.js`.
2. Настройки хранятся в `store.js` внутри `audio.rvcEnabled`.
3. TTS-запрос формируется в `renderer/control.js`, endpoint `POST /tts`.
4. Серверный контракт описан классом `TtsRequest` в `server/tts_server.py`.
5. При `rvc: false` нельзя вызывать `apply_rvc`.
6. При `rvc: true` вызывается локальный `python -m infer.cli` из
   `server/rvc_runtime` с `--f0-method rmvpe`.
7. Не добавляй второй RVC-вызов в Electron или renderer: конверсия должна быть
   ровно один раз на один TTS-запрос.
8. После изменений проверь `node --check renderer/control.js`,
   `node --check main.js` и `python -m py_compile server/tts_server.py`.

Ollama и RVC имеют разные адреса и задачи: `11434` только LLM, `8009` только
Silero TTS/STT и RVC post-processing.