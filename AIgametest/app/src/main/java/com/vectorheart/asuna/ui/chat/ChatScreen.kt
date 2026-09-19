@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.vectorheart.asuna.ui.chat

import android.Manifest
import android.content.pm.PackageManager
import android.util.Log
import android.webkit.WebView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Badge
import androidx.compose.material3.TextButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.ui.zIndex
import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.ContextCompat
import com.vectorheart.asuna.llm.LlmClient
import com.vectorheart.asuna.stt.SttEngine
import com.vectorheart.asuna.tts.TtsEngine
import com.vectorheart.asuna.ui.avatar.AsunaJsBridge
import com.vectorheart.asuna.ui.avatar.AvatarWebView
import com.vectorheart.asuna.avatar.TiltSensor
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

enum class PttState { Idle, Listening, Thinking, Speaking }

@EntryPoint
@InstallIn(SingletonComponent::class)
interface ChatScreenEntryPoint {
    fun llmClient(): LlmClient
    fun sttEngine(): SttEngine
    fun ttsEngine(): TtsEngine
    fun tiltSensor(): TiltSensor
}

// Структура одного сообщения в чате
private data class ChatMessage(
    val id: Long,
    val text: String,
    val isUser: Boolean,
    val timestamp: Long = System.currentTimeMillis(),
    val status: String = ""  // "" / "sending" / "error"
)

// Ключи SharedPreferences для сохранения настроек LLM
private const val KEY_API_KEY      = "api_key"
private const val KEY_API_TYPE     = "api_type"
private const val KEY_MODEL        = "model"
private const val KEY_BASE_URL     = "base_url"
private const val KEY_AVATAR_MODEL = "avatar_model"

// Дефолты — подставляются при первом запуске (или после очистки данных приложения).
// Ключ не хранится в коде: он подставляется в BuildConfig из local.properties
// (см. app/build.gradle.kts -> openrouter.api.key), который не попадает в git.
private val DEFAULT_API_KEY = com.vectorheart.asuna.BuildConfig.OPENROUTER_API_KEY
private const val DEFAULT_MODEL   = "google/gemma-4-31b-it:free"

// Размер окна истории для долгосрочной памяти (количество пар user/asuna)
private const val MEMORY_WINDOW = 20

private val AVAILABLE_MODELS = listOf(
    "asuna_01","asuna_02","asuna_03","asuna_04","asuna_05","asuna_06","asuna_07","asuna_08","asuna_09",
    "asuna_12","asuna_13","asuna_14","asuna_15","asuna_16","asuna_17","asuna_18","asuna_19",
    "asuna_20","asuna_21","asuna_22","asuna_23","asuna_24","asuna_25","asuna_26","asuna_27","asuna_28","asuna_29",
    "asuna_30","asuna_31","asuna_33","asuna_34","asuna_35","asuna_36","asuna_37","asuna_38","asuna_39",
    "asuna_40","asuna_41","asuna_43","asuna_44","asuna_45","asuna_46","asuna_47","asuna_48","asuna_49",
    "asuna_50","asuna_51","asuna_52","asuna_53","asuna_54","asuna_55","asuna_56"
)

@Composable
fun ChatScreen(
    onNavigateToSettings: () -> Unit = {},
    onNavigateToCalendar: () -> Unit = {},
    onNavigateToMedia: () -> Unit = {},
    onNavigateToLiveVision: () -> Unit = {},
    onOpenChatLog: () -> Unit = {}
) {
    val context = LocalContext.current
    val coroutineScope = rememberCoroutineScope()

    val entryPoint = remember {
        EntryPointAccessors.fromApplication(context.applicationContext, ChatScreenEntryPoint::class.java)
    }
    val llmClient = remember { entryPoint.llmClient() }
    val sttEngine = remember { entryPoint.sttEngine() }
    val ttsEngine = remember { entryPoint.ttsEngine() }
    val tiltSensor = remember { entryPoint.tiltSensor() }

    // SharedPreferences для сохранения настроек (объявляем до использования в remember)
    val prefs = remember {
        context.getSharedPreferences("asuna_settings", Context.MODE_PRIVATE)
    }

    // --- Загрузка сохранённых настроек из SharedPreferences ---
    // Дефолты: google/gemma-4-31b-it:free на OpenRouter (у пользователя уже есть ключ OpenRouter)
    var apiKey by remember { mutableStateOf(prefs.getString(KEY_API_KEY, DEFAULT_API_KEY)) }
    var apiType by remember { mutableStateOf(prefs.getString(KEY_API_TYPE, "openai-compatible") ?: "openai-compatible") }
    var model by remember { mutableStateOf<String?>(prefs.getString(KEY_MODEL, DEFAULT_MODEL)) }
    var baseUrl by remember { mutableStateOf(prefs.getString(KEY_BASE_URL, "https://openrouter.ai/api/v1") ?: "https://openrouter.ai/api/v1") }
    // OpenRouter: google/gemma-4-31b-it:free, google/gemini-2.0-flash-exp:free, meta-llama/llama-3.3-70b-instruct:free
    var currentAvatarModel by remember { mutableStateOf(prefs.getString(KEY_AVATAR_MODEL, "asuna_01") ?: "asuna_01") }

    // Chat log (долгосрочная память текущей сессии)
    var chatLog by remember { mutableStateOf(listOf<ChatMessage>()) }
    var nextMsgId by remember { mutableStateOf(0L) }

    // --- Авто-сохранение настроек при изменении ---
    LaunchedEffect(apiKey)    { prefs.edit().putString(KEY_API_KEY, apiKey).apply() }
    LaunchedEffect(apiType)   { prefs.edit().putString(KEY_API_TYPE, apiType).apply() }
    LaunchedEffect(model)     { prefs.edit().putString(KEY_MODEL, model).apply() }
    LaunchedEffect(baseUrl)   { prefs.edit().putString(KEY_BASE_URL, baseUrl).apply() }
    LaunchedEffect(currentAvatarModel) { prefs.edit().putString(KEY_AVATAR_MODEL, currentAvatarModel).apply() }
    var pttState by remember { mutableStateOf(PttState.Idle) }
    var hasMicPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                    PackageManager.PERMISSION_GRANTED
        )
    }
    var webView by remember { mutableStateOf<WebView?>(null) }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var recognizedText by remember { mutableStateOf("") }
    var showSettingsSheet by remember { mutableStateOf(false) }
    var showModelSheet by remember { mutableStateOf(false) }
    var showChatSheet by remember { mutableStateOf(false) }
    var textInputValue by remember { mutableStateOf("") }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted -> hasMicPermission = granted }

    DisposableEffect(Unit) {
        ttsEngine.init()
        onDispose { ttsEngine.destroy() }
    }

    LaunchedEffect(Unit) {
        ttsEngine.mouthLevel.collectLatest { level ->
            webView?.evaluateJavascript(
                "window.vh && window.vh.emitMouth && window.vh.emitMouth($level);",
                null
            )
        }
    }

    LaunchedEffect(Unit) {
        ttsEngine.events.collectLatest { ev ->
            when (ev) {
                is TtsEngine.Event.Start -> pttState = PttState.Speaking
                is TtsEngine.Event.Done -> pttState = PttState.Idle
                is TtsEngine.Event.Error -> pttState = PttState.Idle
            }
        }
    }

    // Tilt physics: отправляем данные акселерометра в WebView.
    // Там tilt-physics.js маппит их на PARAM_BODY_ANGLE_X/Y/Z + PARAM_BREATH.
    DisposableEffect(Unit) {
        if (tiltSensor.isAvailable()) {
            tiltSensor.start()
        }
        onDispose { tiltSensor.stop() }
    }
    LaunchedEffect(Unit) {
        tiltSensor.tilt.collectLatest { data ->
            val js = "window.vh && window.vh.emitTilt && window.vh.emitTilt({" +
                    "x:" + data.x + ",y:" + data.y + ",z:" + data.z +
                    ",isBouncing:" + data.isBouncing + "});"
            webView?.evaluateJavascript(js, null)
        }
    }

    fun applyActionToAvatar(action: LlmClient.Action) {
        Log.d(TAG, "applyActionToAvatar: ${action.expression} motion=${action.motion_group}/${action.motion_index}")
        val actionJson = Json.encodeToString(
            JsonObject.serializer(),
            JsonObject(mapOf(
                "expression" to JsonPrimitive(action.expression),
                "motion_group" to JsonPrimitive(action.motion_group),
                "motion_index" to JsonPrimitive(action.motion_index),
                "head_x" to JsonPrimitive(action.head_x),
                "head_y" to JsonPrimitive(action.head_y),
                "body_angle" to JsonPrimitive(action.body_angle),
                "eye_open" to JsonPrimitive(action.eye_open),
                "mouth_open" to JsonPrimitive(action.mouth_open),
                "breath" to JsonPrimitive(action.breath)
            ))
        )
        webView?.evaluateJavascript(
            "window.vh && window.vh.emitReact && window.vh.emitReact(" + actionJson + ");",
            null
        )
    }

    fun switchAvatarModel(newModel: String) {
        currentAvatarModel = newModel
        // Tell JS to load the new model
        webView?.evaluateJavascript(
            "window.vh && window.vh.emitModel && window.vh.emitModel('$newModel');",
            null
        )
        statusMessage = "Model: $newModel"
    }

    fun sendToLlm(text: String) {
        Log.d(TAG, "sendToLlm START: text=$text apiKey=${apiKey?.take(8)}... apiType=$apiType baseUrl=$baseUrl")
        if (apiKey.isNullOrBlank() && apiType == "openai") {
            val errMsg = "API key not set - open Settings (gear)"
            statusMessage = errMsg
            pttState = PttState.Idle
            Log.w(TAG, "sendToLlm: no API key, aborting")
            chatLog = chatLog + ChatMessage(nextMsgId++, "⚠ $errMsg", isUser = false, status = "error")
            return
        }

        // Долгосрочная память: берём последние MEMORY_WINDOW завершённых пар (user, asuna)
        // Только сообщения со статусом "" (без sending/error) идут в историю.
        val history = chatLog
            .filter { it.status.isEmpty() }
            .toList()  // фиксируем снимок на момент отправки
            .takeLast(MEMORY_WINDOW * 2)
            .map { (if (it.isUser) "user" else "assistant") to it.text }

        // Добавляем сообщения в чат-лог
        val userMsg = ChatMessage(nextMsgId++, text, isUser = true, status = "sent")
        val asunaMsg = ChatMessage(nextMsgId++, "⏳ Думаю...", isUser = false, status = "sending")
        chatLog = chatLog + userMsg + asunaMsg
        statusMessage = "→ $text"
        pttState = PttState.Thinking

        coroutineScope.launch {
            try {
                Log.d(TAG, "Calling llmClient.callLLM (history=${history.size} msgs)...")
                val raw = llmClient.callLLM(
                    userMessage = text,
                    history = history,
                    apiKey = apiKey?.takeIf { it.isNotBlank() },
                    apiType = apiType,
                    model = model,
                    baseUrl = baseUrl
                )
                Log.d(TAG, "LLM raw: " + raw.take(300))
                val parsed = llmClient.parseResponse(raw)
                Log.d(TAG, "LLM parsed: display=${parsed.display}")
                applyActionToAvatar(parsed.action)
                chatLog = chatLog.dropLast(1) + asunaMsg.copy(text = parsed.display, status = "")
                statusMessage = "💬 ${parsed.display.take(50)}"
                ttsEngine.speak(parsed.display)
                Log.d(TAG, "TTS speak DONE")
            } catch (e: Exception) {
                Log.e(TAG, "LLM call FAILED: ${e.message}", e)
                val errText = "❌ " + (e.message?.take(80) ?: "unknown")
                chatLog = chatLog.dropLast(1) + asunaMsg.copy(text = errText, status = "error")
                statusMessage = errText
                pttState = PttState.Idle
            }
        }
    }

    fun clearChatLog() {
        chatLog = emptyList()
    }


    LaunchedEffect(Unit) {
        sttEngine.results.collectLatest { res ->
            when (res) {
                is SttEngine.Result.Partial -> {
                    recognizedText = res.text
                    Log.d(TAG, "STT Final: ${res.text} -> calling sendToLlm")
                    statusMessage = "\u00ab${res.text}\u00bb"
                }
                is SttEngine.Result.Final -> {
                    recognizedText = res.text
                    statusMessage = "Recognized: \u00ab${res.text}\u00bb"
                    sendToLlm(res.text)
                }
                is SttEngine.Result.Error -> {
                    statusMessage = "STT: " + res.message
                    pttState = PttState.Idle
                }
            }
        }
    }

    val bridge = remember {
        AsunaJsBridge(
            onMouthLevel = { },
            onAvatarReact = { },
            onSendVoice = { base64 ->
                Log.d(TAG, "voice received: " + base64.length + " base64 chars")
                pttState = PttState.Idle
            },
            onSendTouch = { zone -> Log.d(TAG, "touch: " + zone) },
            onOpenControl = { onOpenChatLog() },
            onHideWindow = { },
            onQuit = { }
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(
                        MaterialTheme.colorScheme.background,
                        MaterialTheme.colorScheme.surface,
                        MaterialTheme.colorScheme.background
                    )
                )
            )
    ) {
        AvatarWebView(
            bridge = bridge,
            modifier = Modifier.fillMaxSize(),
            onWebViewCreated = { wv -> webView = wv }
        )

        // ===== Компактная верхняя панель: только распознанная речь =====
        // Скрывается при PTT Idle если текста нет
        if (recognizedText.isNotEmpty() || pttState != PttState.Idle) {
            Surface(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 12.dp, start = 16.dp, end = 16.dp)
                    .fillMaxWidth()
                    .alpha(0.95f)
                    .zIndex(10f),
                shape = MaterialTheme.shapes.large,
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.92f),
                tonalElevation = 3.dp
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    // Маленький индикатор состояния
                    val (indicator, stateColor) = when (pttState) {
                        PttState.Idle -> ("OK" to MaterialTheme.colorScheme.outline)
                        PttState.Listening -> ("REC" to MaterialTheme.colorScheme.tertiary)
                        PttState.Thinking -> ("THINK" to MaterialTheme.colorScheme.primary)
                        PttState.Speaking -> ("SND" to MaterialTheme.colorScheme.secondary)
                    }
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = stateColor,
                        modifier = Modifier.padding(end = 8.dp)
                    ) {
                        Text(
                            indicator,
                            color = MaterialTheme.colorScheme.surface,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                        )
                    }
                    Text(
                        text = recognizedText.ifEmpty { when (pttState) {
                            PttState.Idle -> "Ready - press and hold mic to talk"
                            PttState.Listening -> "Listening..."
                            PttState.Thinking -> "Thinking..."
                            PttState.Speaking -> "Speaking..."
                        } },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1
                    )
                }
            }
        }

        // ===== Кнопка истории чата (FAB) - на правом боку =====
        if (chatLog.isNotEmpty()) {
            FloatingActionButton(
                onClick = { showChatSheet = true },
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .padding(end = 12.dp, top = 80.dp, bottom = 0.dp)
                    .zIndex(10f),
                containerColor = MaterialTheme.colorScheme.primaryContainer,
                contentColor = MaterialTheme.colorScheme.onPrimaryContainer
            ) {
                Badge(containerColor = MaterialTheme.colorScheme.tertiary) {
                    Text("${'$'}{chatLog.size}", fontSize = 10.sp)
                }
            }
        }

        // Bottom nav bar (поверх WebView, zIndex 20)

        // Bottom nav bar (поверх WebView, zIndex 20)
        BottomBar(
            currentModel = currentAvatarModel,
            onPttDown = {
                if (!hasMicPermission) {
                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                } else {
                    recognizedText = ""
                    pttState = PttState.Listening
                    sttEngine.startListening()
                }
            },
            onPttUp = {
                if (pttState == PttState.Listening) {
                    pttState = PttState.Thinking
                    sttEngine.stopListening()
                }
            },
            onSettingsClick = { showSettingsSheet = true },
            onModelClick = { showModelSheet = true },
            onChatClick = { showChatSheet = true },
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .zIndex(20f)
        )
    }

    // ============= Settings sheet =============
    if (showSettingsSheet) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { showSettingsSheet = false },
            sheetState = sheetState
        ) {
            SettingsSheetContent(
                apiType = apiType,
                onApiTypeChange = { apiType = it },
                model = model ?: "",
                onModelChange = { model = it.ifBlank { null } },
                baseUrl = baseUrl ?: "",
                onBaseUrlChange = { baseUrl = it },
                apiKey = apiKey ?: "",
                onApiKeyChange = { apiKey = it },
                onClose = { showSettingsSheet = false }
            )
        }
    }

    // ============= Chat sheet (история + поле ввода) =============
    if (showChatSheet) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { showChatSheet = false },
            sheetState = sheetState
        ) {
            ChatSheetContent(
                messages = chatLog,
                textValue = textInputValue,
                onTextValueChange = { textInputValue = it },
                onSend = {
                    if (textInputValue.isNotBlank()) {
                        Log.d(TAG, "ChatSheet: sending")
                        val toSend = textInputValue
                        textInputValue = ""
                        showChatSheet = false
                        sendToLlm(toSend)
                    }
                },
                onClear = { clearChatLog() },
                onClose = { showChatSheet = false }
            )
        }
    }

        // ============= Model sheet =============
    if (showModelSheet) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { showModelSheet = false },
            sheetState = sheetState
        ) {
            ModelSheetContent(
                currentModel = currentAvatarModel,
                onModelSelect = { m ->
                    switchAvatarModel(m)
                    showModelSheet = false
                }
            )
        }
    }
}

private const val TAG = "ChatScreen"

@Composable
private fun PttStatusChip(state: PttState, modifier: Modifier = Modifier) {
    val (text, color) = when (state) {
        PttState.Idle -> "Idle" to MaterialTheme.colorScheme.onBackground
        PttState.Listening -> "Listening..." to MaterialTheme.colorScheme.tertiary
        PttState.Thinking -> "Thinking..." to MaterialTheme.colorScheme.primary
        PttState.Speaking -> "Speaking..." to MaterialTheme.colorScheme.secondary
    }
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(8.dp),
        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.7f),
        tonalElevation = 2.dp
    ) {
        Text(
            text = text,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = color
        )
    }
}

@Composable
private fun BottomBar(
    currentModel: String,
    onPttDown: () -> Unit,
    onPttUp: () -> Unit,
    onSettingsClick: () -> Unit,
    onModelClick: () -> Unit,
    onChatClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 18.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically
        ) {
                        NavButton(icon = Icons.Default.Chat, onClick = onChatClick, contentDesc = "Chat history", size = 40)
            NavButton(icon = Icons.Default.SwapHoriz, onClick = onModelClick, contentDesc = "Change model: $currentModel", size = 38)
            PttButton(onDown = onPttDown, onUp = onPttUp)
            NavButton(icon = Icons.Default.Settings, onClick = onSettingsClick, contentDesc = "Settings", size = 38)
        }
    }
}

@Composable
private fun NavButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    onClick: () -> Unit,
    contentDesc: String,
    size: Int = 40
) {
    val s = size.dp
    Box(
        modifier = Modifier
            .size(s)
            .background(color = MaterialTheme.colorScheme.surface.copy(alpha = 0.65f), shape = CircleShape)
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        val down = awaitPointerEvent()
                        val change = down.changes.firstOrNull()
                        if (change != null && change.pressed && !down.changes.any { it.isConsumed }) {
                            down.changes.forEach { it.consume() }
                            onClick()
                            while (true) {
                                val ev = awaitPointerEvent()
                                if (ev.changes.firstOrNull()?.pressed == false) {
                                    ev.changes.forEach { it.consume() }
                                    break
                                }
                            }
                        }
                    }
                }
            },
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDesc,
            tint = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.size((size * 0.55f).dp)
        )
    }
}

@Composable
private fun PttButton(onDown: () -> Unit, onUp: () -> Unit) {
    Box(
        modifier = Modifier
            .size(60.dp)
            .background(color = MaterialTheme.colorScheme.primary, shape = CircleShape)
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        val down = awaitPointerEvent()
                        if (down.changes.firstOrNull()?.pressed == true) {
                            onDown()
                            while (true) {
                                val ev = awaitPointerEvent()
                                if (ev.changes.firstOrNull()?.pressed == false) {
                                    onUp()
                                    break
                                }
                            }
                        }
                    }
                }
            },
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = "\uD83C\uDF99",
            fontSize = 26.sp,
            color = MaterialTheme.colorScheme.onPrimary
        )
    }
}

@Composable
private fun SettingsSheetContent(
    apiType: String,
    onApiTypeChange: (String) -> Unit,
    model: String,
    onModelChange: (String) -> Unit,
    baseUrl: String,
    onBaseUrlChange: (String) -> Unit,
    apiKey: String,
    onApiKeyChange: (String) -> Unit,
    onClose: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(20.dp)
    ) {
        Text(
            "LLM Settings",
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold
        )
        Spacer(Modifier.height(16.dp))

        Text("Provider", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            listOf(
                "openai-compatible" to "OpenRouter/Ollama",
                "openai" to "OpenAI",
                "anthropic" to "Anthropic",
                "gemini" to "Gemini"
            ).forEach { (id, label) ->
                ChipToggle(
                    selected = apiType == id,
                    label = label,
                    onClick = { onApiTypeChange(id) }
                )
            }
        }

        Spacer(Modifier.height(16.dp))
        Text("Base URL", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
        OutlinedTextField(
            value = baseUrl,
            onValueChange = onBaseUrlChange,
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("https://openrouter.ai/api/v1") },
            singleLine = true
        )

        Spacer(Modifier.height(12.dp))
        Text("Model ID", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
        OutlinedTextField(
            value = model,
            onValueChange = onModelChange,
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("anthropic/claude-3.5-sonnet") },
            singleLine = true
        )

        Spacer(Modifier.height(12.dp))
        Text("API Key", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
        OutlinedTextField(
            value = apiKey,
            onValueChange = onApiKeyChange,
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("sk-or-...") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password)
        )

        Spacer(Modifier.height(20.dp))
        Button(
            onClick = onClose,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Done")
        }
    }
}

@Composable
private fun ModelSheetContent(
    currentModel: String,
    onModelSelect: (String) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(20.dp)
    ) {
        Text(
            "Choose avatar model",
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold
        )
        Spacer(Modifier.height(4.dp))
        Text(
            "Current: $currentModel | 52 models",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f)
        )
        Spacer(Modifier.height(12.dp))

        // Показываем модели в 3 колонки для компактности
        val rows = AVAILABLE_MODELS.chunked(4)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            rows.forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    row.forEach { id ->
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp)
                                .background(
                                    color = if (id == currentModel) MaterialTheme.colorScheme.primary
                                            else MaterialTheme.colorScheme.surfaceVariant,
                                    shape = RoundedCornerShape(8.dp)
                                )
                                .pointerInput(id) {
                                    awaitPointerEventScope {
                                        while (true) {
                                            val ev = awaitPointerEvent()
                                            if (ev.changes.firstOrNull()?.pressed == true) {
                                                ev.changes.forEach { it.consume() }
                                                onModelSelect(id)
                                                break
                                            }
                                        }
                                    }
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                id.removePrefix("asuna_"),
                                color = if (id == currentModel) MaterialTheme.colorScheme.onPrimary
                                        else MaterialTheme.colorScheme.onSurfaceVariant,
                                fontWeight = if (id == currentModel) FontWeight.Bold else FontWeight.Normal,
                                fontSize = 13.sp
                            )
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(20.dp))
    }
}

@Composable
private fun ChipToggle(selected: Boolean, label: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .height(36.dp)
            .background(
                color = if (selected) MaterialTheme.colorScheme.primary
                        else MaterialTheme.colorScheme.surfaceVariant,
                shape = RoundedCornerShape(18.dp)
            )
            .padding(horizontal = 12.dp)
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        val ev = awaitPointerEvent()
                        if (ev.changes.firstOrNull()?.pressed == true) {
                            ev.changes.forEach { it.consume() }
                            onClick()
                            break
                        }
                    }
                }
            },
        contentAlignment = Alignment.Center
    ) {
        Text(
            label,
            color = if (selected) MaterialTheme.colorScheme.onPrimary
                    else MaterialTheme.colorScheme.onSurfaceVariant,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            fontSize = 12.sp
        )
    }
}


@Composable
private fun ChatSheetContent(
    messages: List<ChatMessage>,
    textValue: String,
    onTextValueChange: (String) -> Unit,
    onSend: () -> Unit,
    onClear: () -> Unit,
    onClose: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(16.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                "Chat with Asuna (${'$'}{messages.size})",
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold
            )
            Row {
                TextButton(onClick = onClear, enabled = messages.isNotEmpty()) {
                    Text("Clear")
                }
                TextButton(onClick = onClose) {
                    Text("Close")
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        // История сообщений
        LazyColumn(
            modifier = Modifier
                .fillMaxWidth()
                .height(400.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            items(messages) { msg ->
                ChatMessageBubble(msg)
            }
        }
        Spacer(Modifier.height(8.dp))
        // Поле ввода
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            OutlinedTextField(
                value = textValue,
                onValueChange = onTextValueChange,
                modifier = Modifier.weight(1f),
                placeholder = { Text("Type a message...") },
                maxLines = 3
            )
            Spacer(Modifier.width(8.dp))
            Button(
                onClick = onSend,
                enabled = textValue.isNotBlank()
            ) {
                Text("Send")
            }
        }
    }
}
@Composable
private fun ChatMessageBubble(msg: ChatMessage) {
    val bgColor = when {
        msg.status == "error" -> MaterialTheme.colorScheme.errorContainer
        msg.isUser -> MaterialTheme.colorScheme.primaryContainer
        else -> MaterialTheme.colorScheme.secondaryContainer
    }
    val textColor = when {
        msg.status == "error" -> MaterialTheme.colorScheme.onErrorContainer
        msg.isUser -> MaterialTheme.colorScheme.onPrimaryContainer
        else -> MaterialTheme.colorScheme.onSecondaryContainer
    }
    val align = if (msg.isUser) Alignment.End else Alignment.Start

    Box(
        modifier = Modifier.fillMaxWidth(),
        contentAlignment = if (msg.isUser) Alignment.CenterEnd else Alignment.CenterStart
    ) {
        Column(
            modifier = Modifier
                .background(bgColor, shape = RoundedCornerShape(10.dp))
                .padding(horizontal = 10.dp, vertical = 6.dp),
            horizontalAlignment = align
        ) {
            if (!msg.isUser) {
                Text(
                    text = if (msg.status == "sending") "⏳ Asuna думает..." else "🤖 Asuna",
                    style = MaterialTheme.typography.labelSmall,
                    color = textColor.copy(alpha = 0.7f),
                    fontWeight = FontWeight.Bold
                )
            } else {
                Text(
                    text = "👤 Ты",
                    style = MaterialTheme.typography.labelSmall,
                    color = textColor.copy(alpha = 0.7f),
                    fontWeight = FontWeight.Bold
                )
            }
            Text(
                text = msg.text,
                style = MaterialTheme.typography.bodySmall,
                color = textColor
            )
        }
    }
}
