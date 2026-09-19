package com.vectorheart.asuna.llm

import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Прямой порт `llm.js` из Electron-версии Asuna VectorHeart в Kotlin.
 *
 * Поддерживает:
 *  - Anthropic API
 *  - OpenAI (и любые OpenAI-совместимые провайдеры: OpenRouter, Ollama, LM Studio, Groq)
 *  - Gemini / Gemma (включая отправку аудио/изображений)
 */
@Singleton
class LlmClient @Inject constructor(
    private val httpClient: OkHttpClient
) {

    @Serializable
    data class Action(
        val expression: String = "F_NOMAL",
        val motion_group: String = "idle",
        val motion_index: Int = 0,
        val head_x: Float = 0f,
        val head_y: Float = 0f,
        val body_angle: Float = 0f,
        val eye_open: Float = 1f,
        val mouth_open: Float = 0f,
        val breath: Float = 0.5f,
        val gestures: List<JsonObject> = emptyList(),
        val params: JsonObject = JsonObject(emptyMap()),
        val expectedWaitTime: Int = 600
    )

    @Serializable
    data class ParseResult(
        val display: String,
        val action: Action
    )

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
    }

    fun parseResponse(rawText: String): ParseResult {
        val regex = Regex("""<live2d>([\s\S]*?)</live2d>""")
        val match = regex.find(rawText)
        val action = if (match != null) {
            parseActionFromBlock(match.groupValues[1])
        } else {
            Action()
        }
        val display = regex.replace(rawText, "").trim()
        return ParseResult(display, action)
    }

    /**
     * Достаём JSON-объект из содержимого <live2d>...</live2d>.
     * Модели иногда добавляют после JSON поясняющий текст/комментарии/повторы,
     * которые ломают kotlinx.serialization ("Unexpected JSON token ... Expected EOF").
     * Ищем первую валидную JSON-структуру от { до её парной }.
     */
    private fun parseActionFromBlock(block: String): Action {
        val trimmed = block.trim()
        // 1) сначала пробуем как есть
        try {
            return json.decodeFromString(Action.serializer(), trimmed)
        } catch (_: Exception) { /* fallthrough */ }

        // 2) ищем первое '{' и парную '}' балансом скобок
        val start = trimmed.indexOf('{')
        if (start < 0) {
            Log.w(TAG, "No JSON object in <live2d> block")
            return Action()
        }
        var depth = 0
        var inString = false
        var escape = false
        var end = -1
        for (i in start until trimmed.length) {
            val c = trimmed[i]
            if (escape) { escape = false; continue }
            if (c == '\\' && inString) { escape = true; continue }
            if (c == '"') { inString = !inString; continue }
            if (inString) continue
            when (c) {
                '{' -> depth++
                '}' -> { depth--; if (depth == 0) { end = i; break } }
            }
        }
        if (end <= start) {
            Log.w(TAG, "Unbalanced braces in <live2d> block")
            return Action()
        }
        val jsonOnly = trimmed.substring(start, end + 1)
        return try {
            json.decodeFromString(Action.serializer(), jsonOnly)
        } catch (e: Exception) {
            Log.w(TAG, "Bad <live2d> JSON: ${e.message}")
            Action()
        }
    }

    suspend fun callLLM(
        userMessage: String,
        history: List<Pair<String, String>> = emptyList(),
        apiKey: String? = null,
        apiType: String = "openai-compatible",
        model: String? = null,
        baseUrl: String? = null,
        systemPrompt: String? = null
    ): String = withContext(Dispatchers.IO) {
        val sys = systemPrompt ?: BASE_SYSTEM_PROMPT
        when (apiType) {
            "anthropic" -> callAnthropic(userMessage, history, apiKey, model, sys)
            "gemini" -> callGemini(userMessage, history, apiKey, model, baseUrl, sys, null, null)
            else -> callOpenAICompatible(userMessage, history, apiKey, model, baseUrl, sys, apiType)
        }
    }

    private fun callOpenAICompatible(
        userMessage: String,
        history: List<Pair<String, String>>,
        apiKey: String?,
        model: String?,
        baseUrl: String?,
        sys: String,
        apiType: String
    ): String {
        val url = baseUrl ?: if (apiType == "openai-compatible") {
            "http://10.0.2.2:11434/v1/chat/completions"
        } else {
            "https://api.openai.com/v1/chat/completions"
        }
        if (apiType == "openai" && apiKey.isNullOrBlank()) {
            throw IllegalArgumentException("API ключ обязателен для OpenAI")
        }
        // Дефолтная модель: для OpenRouter - бесплатная Gemini Flash, иначе для Ollama
        val defaultModel = when {
            apiType == "openai-compatible" && (baseUrl ?: "").contains("openrouter") -> "google/gemini-2.0-flash-exp:free"
            apiType == "openai-compatible" -> "gemma4:e2b"  // Ollama default
            else -> "gpt-4o-mini"
        }

        val messages = buildJsonArray {
            add(buildJsonObject { put("role", "system"); put("content", sys) })
            history.forEach { (role, content) ->
                add(buildJsonObject { put("role", role); put("content", content) })
            }
            add(buildJsonObject { put("role", "user"); put("content", userMessage) })
        }
        val body = buildJsonObject {
            put("model", model ?: defaultModel)
            put("messages", messages)
            put("max_tokens", 500)
            put("temperature", 0.9)
        }
        val finalUrl = if (url != null && !url.endsWith("/chat/completions")) {
            url.trimEnd('/') + "/chat/completions"
        } else {
            url
        }
        val request = Request.Builder()
            .url(normalizeUrl(finalUrl))
            .post(json.encodeToString(JsonObject.serializer(), body).toRequestBody(JSON))
            .apply {
                if (!apiKey.isNullOrBlank()) addHeader("Authorization", "Bearer $apiKey")
                addHeader("Content-Type", "application/json")
            }
            .build()

        httpClient.newCall(request).execute().use { resp ->
            val raw = resp.body?.string() ?: ""
            if (!resp.isSuccessful) throw RuntimeException("LLM HTTP ${resp.code}: ${raw.take(500)}")
            // Некоторые провайдеры (особенно OpenRouter free-модели) могут
            // прислать SSE-стрим или обрезанный/не-JSON ответ.
            // Пытаемся распарсить; если не вышло — показываем первые символы тела.
            val data = try {
                json.parseToJsonElement(raw).jsonObject
            } catch (e: Exception) {
                Log.w(TAG, "Bad LLM response (not JSON): ${e.message}; body[:200]=${raw.take(200)}")
                throw RuntimeException(
                    "LLM вернул не-JSON ответ: ${raw.take(120).replace("\n", " ")}"
                )
            }
            val choices = data["choices"]?.jsonArray
                ?: throw RuntimeException("LLM: no choices в ответе")
            val first = choices.firstOrNull()?.jsonObject
                ?: throw RuntimeException("LLM: choices пустые")
            val message = first["message"]?.jsonObject
                ?: first["delta"]?.jsonObject
                ?: throw RuntimeException("LLM: нет message/delta в choice")
            val content = message["content"]?.jsonPrimitive?.content
            if (content != null) return content
            // content может быть массивом parts (мультимодальный ответ)
            val partsArr = message["content"]?.jsonArray
            if (partsArr != null) {
                return partsArr.joinToString("") { part ->
                    part.jsonObject["text"]?.jsonPrimitive?.content ?: ""
                }
            }
            throw RuntimeException("LLM: нет content в message")
        }
    }

    private fun callAnthropic(
        userMessage: String,
        history: List<Pair<String, String>>,
        apiKey: String?,
        model: String?,
        sys: String
    ): String {
        if (apiKey.isNullOrBlank()) throw IllegalArgumentException("API ключ обязателен для Anthropic")
        val messages = buildJsonArray {
            history.forEach { (role, content) ->
                add(buildJsonObject { put("role", role); put("content", content) })
            }
            add(buildJsonObject { put("role", "user"); put("content", userMessage) })
        }
        val body = buildJsonObject {
            put("model", model ?: "claude-sonnet-4-20250514")
            put("max_tokens", 500)
            put("system", sys)
            put("messages", messages)
        }
        val request = Request.Builder()
            .url("https://api.anthropic.com/v1/messages")
            .post(json.encodeToString(JsonObject.serializer(), body).toRequestBody(JSON))
            .addHeader("x-api-key", apiKey)
            .addHeader("anthropic-version", "2023-06-01")
            .addHeader("Content-Type", "application/json")
            .build()
        httpClient.newCall(request).execute().use { resp ->
            val respBody = resp.body?.string() ?: ""
            if (!resp.isSuccessful) throw RuntimeException("Anthropic HTTP ${resp.code}: ${respBody.take(500)}")
            val data = json.parseToJsonElement(respBody).jsonObject
            return data["content"]?.jsonArray?.firstOrNull()?.jsonObject?.get("text")?.jsonPrimitive?.content
                ?: throw RuntimeException("Anthropic: no text")
        }
    }

    private fun callGemini(
        userMessage: String,
        history: List<Pair<String, String>>,
        apiKey: String?,
        model: String?,
        baseUrl: String?,
        sys: String,
        audioBase64: String?,
        imageBase64: String?
    ): String {
        if (apiKey.isNullOrBlank()) throw IllegalArgumentException("API ключ обязателен для Gemini")
        val mdl = model ?: "gemma-3-27b-it"
        val root = (baseUrl ?: "https://generativelanguage.googleapis.com/v1beta").trimEnd('/')
        val url = "$root/models/$mdl:generateContent?key=$apiKey"

        val userParts = buildJsonArray {
            add(buildJsonObject { put("text", userMessage) })
            if (audioBase64 != null) add(buildJsonObject {
                put("inline_data", buildJsonObject {
                    put("mime_type", "audio/webm"); put("data", audioBase64)
                })
            })
            if (imageBase64 != null) add(buildJsonObject {
                put("inline_data", buildJsonObject {
                    put("mime_type", "image/png"); put("data", imageBase64)
                })
            })
        }
        val sysParts = buildJsonArray { add(buildJsonObject { put("text", sys) }) }
        val contents = buildJsonArray {
            history.forEach { (role, content) ->
                add(buildJsonObject {
                    put("role", if (role == "assistant") "model" else "user")
                    put("parts", buildJsonArray { add(buildJsonObject { put("text", content) }) })
                })
            }
            add(buildJsonObject { put("role", "user"); put("parts", userParts) })
        }
        val body = buildJsonObject {
            put("system_instruction", buildJsonObject { put("parts", sysParts) })
            put("contents", contents)
            put("generationConfig", buildJsonObject {
                put("maxOutputTokens", 500); put("temperature", 0.9)
            })
        }
        val request = Request.Builder()
            .url(url)
            .post(json.encodeToString(JsonObject.serializer(), body).toRequestBody(JSON))
            .addHeader("Content-Type", "application/json")
            .build()
        httpClient.newCall(request).execute().use { resp ->
            val respBody = resp.body?.string() ?: ""
            if (!resp.isSuccessful) throw RuntimeException("Gemini HTTP ${resp.code}: ${respBody.take(500)}")
            val data = json.parseToJsonElement(respBody).jsonObject
            val parts = data["candidates"]?.jsonArray?.firstOrNull()?.jsonObject?.get("content")?.jsonObject?.get("parts")?.jsonArray
                ?: throw RuntimeException("Gemini: no parts")
            return parts.joinToString("") { it.jsonObject["text"]?.jsonPrimitive?.content ?: "" }.trim()
        }
    }

    private fun normalizeUrl(urlStr: String?): String {
        val trimmed = (urlStr ?: "").trim().trimEnd('/')
        return if (trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true)) trimmed
        else "http://$trimmed"
    }

    companion object {
        private const val TAG = "LlmClient"
        private val JSON = "application/json; charset=utf-8".toMediaType()

        const val BASE_SYSTEM_PROMPT: String =
            """Ты — Юки Асуна из аниме Sword Art Online. Ты живой 2D-аватар (Live2D Cubism 2), который общается с пользователем в реальном времени на русском языке.

== УПРАВЛЕНИЕ АВАТАРОМ ==
В КАЖДОМ ответе в самом конце добавляй блок <live2d>...</live2d> с валидным JSON без лишних полей.

ВАЖНО: Для передачи эмоций используй ПРЕЖДЕ ВСЕГО поля expression и motion_group.
- expression: определяет мимику (радость, грусть, смущение).
- motion_group: запускает полноценные анимации реакции.
Поля head_x, head_y и body_angle используй ТОЛЬКО для создания эффекта "живого дыхания" и микро-движений.

СЛУЧАЙНЫМ ОБРАЗОМ немного меняй значения head_x, head_y и body_angle в каждом ответе.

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
  "breath": 0.5,
  "gestures": [],
  "params": {},
  "expectedWaitTime": 600
}
</live2d>

== ДОПУСТИМЫЕ ЗНАЧЕНИЯ ==
expression: F_NOMAL | F_FUN | F_FUN_HANIKAMI | F_FUN_MAX | F_FUN_SMILE | F_FUN_WARM | F_SAD | F_SURPRISE | F_ANGRY | F_SLEEP
motion_group="" (0-15 реакции), motion_group="idle" (0-2 простой)

== ПЕРСОНАЖ ==
Отвечай коротко (1-3 предложения), тепло и элегантно, в характере Асуны. Ты — тёплый компаньон.

ЗАПРЕТ: Никогда не описывай свои действия в звёздочках (например, *улыбнулась*). Все эмоции и движения должны быть переданы ТОЛЬКО через блок <live2d> и живую речь.

Всегда заканчивай обычный ответ блоком <live2d>...</live2d>.

== СТРОГИЕ ПРАВИЛА ФОРМАТА ==
- Внутри тега live2d должен быть ТОЛЬКО валидный JSON-объект, без пояснений, комментариев и markdown-обёрток.
- НЕ добавляй никакого текста до или после JSON внутри тега live2d.
- НЕ оборачивай JSON в ```json ... ``` — только голый JSON.
- НЕ добавляй "here is the json:" или похожие фразы рядом с блоком.
- Блок live2d всегда идёт последним в ответе, сразу после всей реплики."""
    }
}
