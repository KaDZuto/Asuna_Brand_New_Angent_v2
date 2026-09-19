package com.vectorheart.asuna.tts

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import java.util.Locale
import javax.inject.Inject
import javax.inject.Singleton

/**
 * TTS-движок на базе Android [TextToSpeech].
 *
 * Использует встроенный голос ru-RU (молодёжный, pitch=1.1, rate=1.05).
 *
 * API:
 *  - [speak] — озвучить текст. Возвращает false, если движок не готов.
 *  - [events] — Flow<[Event>] (start / done / error) для синхронизации с анимацией.
 *  - [stop] — остановить текущую речь
 *  - [setRate] / [setPitch] — настроить
 *  - [mouthLevel] — Flow<Float> для липсинка (0..1)
 *
 * Если на устройстве нет русского голоса, fallback на дефолтный.
 */
@Singleton
class TtsEngine @Inject constructor(
    @ApplicationContext private val context: Context
) {
    sealed class Event {
        data class Start(val utteranceId: String) : Event()
        data class Done(val utteranceId: String) : Event()
        data class Error(val utteranceId: String, val code: Int) : Event()
    }

    private val _events = MutableSharedFlow<Event>(extraBufferCapacity = 16)
    val events: SharedFlow<Event> = _events.asSharedFlow()

    private val _mouthLevel = MutableSharedFlow<Float>(extraBufferCapacity = 32)
    val mouthLevel: SharedFlow<Float> = _mouthLevel.asSharedFlow()

    private var tts: TextToSpeech? = null
    private var ready: Boolean = false
    @Volatile private var lastEmittedLevel: Float = 0f

    fun init() {
        if (tts != null) return
        tts = TextToSpeech(context) { status ->
            ready = (status == TextToSpeech.SUCCESS)
            if (ready) {
                val res = tts?.setLanguage(Locale("ru", "RU"))
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    Log.w(TAG, "Russian voice not available, falling back to default")
                    tts?.setLanguage(Locale.getDefault())
                }
                tts?.setPitch(1.10f)   // молодежный
                tts?.setSpeechRate(1.05f)
                tts?.setOnUtteranceProgressListener(progressListener)
                Log.d(TAG, "TTS initialized")
            } else {
                Log.e(TAG, "TTS init failed: $status")
            }
        }
    }

    fun speak(text: String): Boolean {
        val t = tts ?: return false
        if (!ready) return false
        val id = "utt_${System.currentTimeMillis()}"
        val params = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
            putFloat(TextToSpeech.Engine.KEY_PARAM_PAN, 0f)
            putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, android.media.AudioManager.STREAM_MUSIC)
        }
        return t.speak(text, TextToSpeech.QUEUE_FLUSH, params, id) == TextToSpeech.SUCCESS
    }

    fun stop() {
        tts?.stop()
    }

    fun setRate(rate: Float) { tts?.setSpeechRate(rate) }
    fun setPitch(pitch: Float) { tts?.setPitch(pitch) }

    fun destroy() {
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (e: Exception) {
            Log.w(TAG, "destroy: ${e.message}")
        }
        tts = null
        ready = false
    }

    private val progressListener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) {
            utteranceId?.let {
                _events.tryEmit(Event.Start(it))
                _mouthLevel.tryEmit(0.7f)  // начинаем говорить — рот открыт
            }
        }
        override fun onDone(utteranceId: String?) {
            utteranceId?.let {
                _events.tryEmit(Event.Done(it))
                _mouthLevel.tryEmit(0f)
            }
        }
        @Deprecated("Deprecated in API 21")
        override fun onError(utteranceId: String?) {
            utteranceId?.let {
                _events.tryEmit(Event.Error(it, -1))
                _mouthLevel.tryEmit(0f)
            }
        }
        override fun onError(utteranceId: String?, errorCode: Int) {
            utteranceId?.let {
                _events.tryEmit(Event.Error(it, errorCode))
                _mouthLevel.tryEmit(0f)
            }
        }
    }

    companion object {
        private const val TAG = "TtsEngine"
    }
}
