package com.antigravity.remote.data

import android.net.Uri
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * HTTP client for communicating with the local Gemini Antigravity bridge server.
 */
class BridgeApiClient {

    private val etagCache = ConcurrentHashMap<String, String>()

    private val client = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(12, TimeUnit.SECONDS)
        .build()

    private val uploadClient = client.newBuilder()
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(45, TimeUnit.SECONDS)
        .build()

    // Never retry non-idempotent / sensitive commands on unknown connection outcome.
    private val mutationClient = client.newBuilder()
        .retryOnConnectionFailure(false)
        .build()

    private val uploadMutationClient = uploadClient.newBuilder()
        .retryOnConnectionFailure(false)
        .build()

    fun normalizeBaseUrl(raw: String): String? =
        ConnectionReliability.normalizeAndValidateUrl(raw)

    suspend fun checkHealth(baseUrl: String, token: String): ConnectionStatus =
        withContext(Dispatchers.IO) {
            val normalizedUrl = normalizeBaseUrl(baseUrl)
                ?: return@withContext ConnectionStatus(
                    kind = ConnectionStateKind.ERROR,
                    label = "Bağlantı hatası",
                    detail = "Geçerli bir HTTPS veya yerel sunucu adresi girin (örn. ${SettingsStorage.PLACEHOLDER_BASE_URL}).",
                )

            val request = Request.Builder()
                .url("$normalizedUrl/health")
                .get()
                .applyAuthHeaders(token)
                .build()

            val startedNs = System.nanoTime()
            try {
                client.newCall(request).execute().use { response ->
                    val latencyMs = ((System.nanoTime() - startedNs) / 1_000_000L).coerceAtLeast(1L)
                    val bodyText = response.body?.string().orEmpty()
                    when {
                        response.code == 401 -> {
                            val json = parseJsonObject(bodyText)
                            val code = json.optNonNullString("code")
                            if (code == "TOKEN_EXPIRED" || code == "SESSION_REVOKED") {
                                ConnectionStatus(
                                    kind = ConnectionStateKind.EXPIRED_SESSION,
                                    label = "Oturum süresi doldu",
                                    detail = "Güvenlik nedeniyle oturum sonlandı. PC'de QR okutarak yeniden bağlanın.",
                                    latencyMs = latencyMs,
                                )
                            } else {
                                ConnectionStatus(
                                    kind = ConnectionStateKind.TOKEN_REQUIRED,
                                    label = "Token gerekli",
                                    detail = "Köprü sunucusu geçerli bir token istiyor (401).",
                                    latencyMs = latencyMs,
                                )
                            }
                        }

                        response.code == 429 -> ConnectionStatus(
                            kind = ConnectionStateKind.ERROR,
                            label = "Çok fazla deneme (429)",
                            detail = extractServerError(bodyText) ?: "Geçici hız sınırı uygulandı.",
                            latencyMs = latencyMs,
                        )

                        !response.isSuccessful -> ConnectionStatus(
                            kind = ConnectionStateKind.ERROR,
                            label = "Bağlantı hatası",
                            detail = "Sunucu HTTP ${response.code} döndürdü.",
                            latencyMs = latencyMs,
                        )

                        else -> {
                            val json = parseJsonObject(bodyText)
                            val workspacePath = json?.optString("workspacePath", "")?.takeIf { it.isNotBlank() }
                            val healthProjects = parseStringArray(json?.optJSONArray("projects"))
                            ConnectionStatus(
                                kind = ConnectionStateKind.CONNECTED,
                                label = "Bağlandı",
                                detail = "Köprü sunucusu erişilebilir durumda (${latencyMs} ms).",
                                workspacePath = workspacePath,
                                healthProjects = healthProjects,
                                latencyMs = latencyMs,
                            )
                        }
                    }
                }
            } catch (e: IOException) {
                ConnectionStatus(
                    kind = ConnectionStateKind.ERROR,
                    label = "Bağlantı hatası",
                    detail = formatNetworkError(e),
                )
            }
        }

    suspend fun fetchWindows(baseUrl: String, token: String): WindowsResult =
        withContext(Dispatchers.IO) {
            val normalizedUrl = normalizeBaseUrl(baseUrl)
                ?: return@withContext WindowsResult.Error("Geçersiz sunucu adresi.")

            val request = Request.Builder()
                .url("$normalizedUrl/windows")
                .get()
                .applyAuthHeaders(token)
                .build()

            try {
                client.newCall(request).execute().use { response ->
                    val bodyText = response.body?.string().orEmpty()
                    when {
                        response.code == 401 -> WindowsResult.Unauthorized
                        response.code == 404 || response.code == 405 || response.code == 501 ->
                            WindowsResult.EndpointUnavailable

                        !response.isSuccessful -> WindowsResult.Error(
                            extractServerError(bodyText)
                                ?: "Pencereler alınamadı (HTTP ${response.code}).",
                        )

                        else -> WindowsResult.Success(parseWindowsPayload(bodyText))
                    }
                }
            } catch (e: IOException) {
                WindowsResult.Error(formatNetworkError(e))
            }
        }

    suspend fun fetchProjects(baseUrl: String, token: String): ProjectsResult =
        withContext(Dispatchers.IO) {
            val normalizedUrl = normalizeBaseUrl(baseUrl)
                ?: return@withContext ProjectsResult.Error("Geçersiz sunucu adresi.")

            val request = Request.Builder()
                .url("$normalizedUrl/projects")
                .get()
                .applyAuthHeaders(token)
                .build()

            try {
                client.newCall(request).execute().use { response ->
                    val bodyText = response.body?.string().orEmpty()
                    when {
                        response.code == 401 -> ProjectsResult.Unauthorized
                        !response.isSuccessful -> ProjectsResult.Error(
                            extractServerError(bodyText)
                                ?: "Projeler alınamadı (HTTP ${response.code}).",
                        )

                        else -> ProjectsResult.Success(parseProjectsPayload(bodyText))
                    }
                }
            } catch (e: IOException) {
                ProjectsResult.Error(formatNetworkError(e))
            }
        }

    suspend fun uploadFile(
        baseUrl: String,
        token: String,
        filename: String,
        mimeType: String,
        dataBase64: String,
    ): UploadResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext UploadResult.Error("Geçersiz sunucu adresi.")

        val payload = JSONObject().apply {
            put("filename", filename)
            put("mimeType", mimeType)
            put("dataBase64", dataBase64)
        }

        val request = Request.Builder()
            .url("$normalizedUrl/uploads")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .header("Idempotency-Key", UUID.randomUUID().toString())
            .applyAuthHeaders(token)
            .build()

        try {
            uploadMutationClient.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> UploadResult.Unauthorized
                    !response.isSuccessful -> UploadResult.Error(
                        extractServerError(bodyText)
                            ?: "Dosya yüklenemedi (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val savedPath = json.optNonNullString("path")
                        val relativePath = json.optNonNullString("relativePath") ?: savedPath.orEmpty()
                        val savedName = json.optNonNullString("filename") ?: filename
                        val savedMime = json.optNonNullString("mimeType") ?: mimeType
                        val id = json.optNonNullString("id") ?: savedName
                        if (savedPath == null) {
                            UploadResult.Error("Sunucu geçersiz yükleme yanıtı döndürdü.")
                        } else {
                            UploadResult.Success(
                                UploadedAttachment(
                                    id = id,
                                    path = savedPath,
                                    relativePath = relativePath,
                                    filename = savedName,
                                    mimeType = savedMime,
                                ),
                            )
                        }
                    }
                }
            }
        } catch (e: IOException) {
            UploadResult.Error(formatNetworkError(e))
        }
    }

    suspend fun dispatchTask(
        baseUrl: String,
        token: String,
        window: AntigravityWindow?,
        projectName: String,
        instruction: String,
        fallbackDefaultProject: String,
        conversationId: String? = null,
        conversationTitle: String? = null,
        contextItems: List<String> = emptyList(),
        attachments: List<UploadedAttachment> = emptyList(),
    ): DispatchResult = withContext(Dispatchers.IO) {
        val cleanInstruction = instruction.trim()
        if (cleanInstruction.isEmpty() && attachments.isEmpty()) {
            return@withContext DispatchResult.Error("Lütfen gönderilecek bir talimat yazın veya dosya ekleyin.")
        }

        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext DispatchResult.Error("Geçersiz sunucu adresi.")

        val cleanContext = contextItems.map { it.trim() }.filter { it.isNotEmpty() }
        val shortTitle = if (cleanInstruction.isNotEmpty()) {
            deriveShortTitle(cleanInstruction)
        } else {
            attachments.firstOrNull()?.filename ?: "Ek dosya"
        }
        val resolvedProject = projectName.trim()
            .ifBlank { fallbackDefaultProject.trim() }
            .ifBlank { "gemini-antigravity-mcp" }

        val dispatchPayload = JSONObject().apply {
            if (cleanInstruction.isNotEmpty()) {
                put("instruction", cleanInstruction)
                put("prompt", cleanInstruction)
            }
            put("title", shortTitle)
            put("projectName", resolvedProject)
            if (window != null) {
                put("windowId", window.id)
                put("windowTitle", window.title)
                window.pid?.let { put("pid", it) }
            }
            conversationId?.trim()?.takeIf { it.isNotEmpty() }?.let {
                put("conversationId", it)
            }
            conversationTitle?.trim()?.takeIf { it.isNotEmpty() }?.let {
                put("conversationTitle", it)
            }
            if (cleanContext.isNotEmpty()) {
                put("contextItems", JSONArray(cleanContext))
            }
            if (attachments.isNotEmpty()) {
                val arr = JSONArray()
                attachments.forEach { att ->
                    arr.put(
                        JSONObject().apply {
                            put("path", att.path)
                            put("mimeType", att.mimeType)
                        },
                    )
                }
                put("attachments", arr)
            }
        }

        val dispatchRequest = Request.Builder()
            .url("$normalizedUrl/windows/dispatch")
            .post(dispatchPayload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .header("Idempotency-Key", UUID.randomUUID().toString())
            .applyAuthHeaders(token)
            .build()

        var shouldFallbackToTasks = false
        try {
            mutationClient.newCall(dispatchRequest).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> return@withContext DispatchResult.Unauthorized
                    response.code == 409 -> {
                        val json = parseJsonObject(bodyText)
                        val activeTitle = json.optNonNullString("activeWindowTitle")
                        val errorMsg = extractServerError(bodyText)
                            ?: "PC'de farklı sohbet açık. Yanlış sohbete yazılmaması için gönderim iptal edildi."
                        return@withContext DispatchResult.ConversationMismatch(
                            message = errorMsg,
                            activeWindowTitle = activeTitle,
                        )
                    }

                    response.code == 404 || response.code == 405 || response.code == 501 ||
                        (window == null && response.code == 400) -> {
                        shouldFallbackToTasks = true
                    }

                    response.isSuccessful -> {
                        val json = parseJsonObject(bodyText)
                        val taskId = json?.optString("taskId", "")?.takeIf { it.isNotBlank() }
                            ?: json?.optString("id", "")?.takeIf { it.isNotBlank() }
                            ?: json?.optString("dispatchId", "")?.takeIf { it.isNotBlank() }
                            ?: "ok"
                        val windowTitle = json.optNonNullString("windowTitle")
                            ?: window?.title
                        val workspacePath = json.optNonNullString("workspacePath")
                        val detail = json.optNonNullString("message")
                        return@withContext DispatchResult.Success(
                            taskId = taskId,
                            targetWindowTitle = windowTitle,
                            workspacePath = workspacePath,
                            usedFallback = false,
                            detailMessage = detail,
                        )
                    }

                    else -> {
                        return@withContext DispatchResult.Error(
                            extractServerError(bodyText)
                                ?: "Gönderim başarısız (HTTP ${response.code}).",
                        )
                    }
                }
            }
        } catch (e: IOException) {
            return@withContext DispatchResult.Error(formatNetworkError(e))
        }

        if (!shouldFallbackToTasks) {
            return@withContext DispatchResult.Error("Gönderim tamamlanamadı.")
        }

        // Fallback to POST /tasks matching QueueTaskSchema in src/queue.ts
        val taskPayload = JSONObject().apply {
            put("projectName", resolvedProject)
            put("title", shortTitle)
            put("prompt", cleanInstruction.ifBlank { shortTitle })
            put("priority", "normal")
        }

        val tasksRequest = Request.Builder()
            .url("$normalizedUrl/tasks")
            .post(taskPayload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .applyAuthHeaders(token)
            .build()

        try {
            client.newCall(tasksRequest).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> DispatchResult.Unauthorized
                    response.isSuccessful -> {
                        val json = parseJsonObject(bodyText)
                        val taskId = json?.optString("taskId", "")?.takeIf { it.isNotBlank() } ?: "ok"
                        val workspacePath = json?.optString("workspacePath", "")?.takeIf { it.isNotBlank() }
                        DispatchResult.Success(
                            taskId = taskId,
                            targetWindowTitle = window?.title,
                            workspacePath = workspacePath,
                            usedFallback = true,
                        )
                    }

                    else -> DispatchResult.Error(
                        extractServerError(bodyText)
                            ?: "Görev kuyruğa eklenemedi (HTTP ${response.code}).",
                    )
                }
            }
        } catch (e: IOException) {
            DispatchResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchConversations(
        baseUrl: String,
        token: String,
        useEtag: Boolean = true,
    ): ConversationsResult =
        withContext(Dispatchers.IO) {
            val normalizedUrl = normalizeBaseUrl(baseUrl)
                ?: return@withContext ConversationsResult.Error("Geçersiz sunucu adresi.")

            val url = "$normalizedUrl/conversations"
            val requestBuilder = Request.Builder()
                .url(url)
                .get()
                .applyAuthHeaders(token)

            if (useEtag) {
                etagCache[url]?.let { cachedEtag ->
                    requestBuilder.header("If-None-Match", cachedEtag)
                }
            }

            try {
                client.newCall(requestBuilder.build()).execute().use { response ->
                    if (response.code == 304) {
                        return@withContext ConversationsResult.NotModified
                    }
                    val bodyText = response.body?.string().orEmpty()
                    when {
                        response.code == 401 -> ConversationsResult.Unauthorized
                        !response.isSuccessful -> ConversationsResult.Error(
                            extractServerError(bodyText)
                                ?: "Sohbet listesi alınamadı (HTTP ${response.code}).",
                        )

                        else -> {
                            response.header("ETag")?.takeIf { it.isNotBlank() }?.let { etag ->
                                etagCache[url] = etag
                            }
                            ConversationsResult.Success(parseConversationsPayload(bodyText))
                        }
                    }
                }
            } catch (e: IOException) {
                ConversationsResult.Error(formatNetworkError(e))
            }
        }

    suspend fun fetchConversationMessages(
        baseUrl: String,
        token: String,
        conversationId: String,
        limit: Int = 25,
        offset: Int = 0,
        useEtag: Boolean = true,
    ): ConversationMessagesResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext ConversationMessagesResult.Error("Geçersiz sunucu adresi.")

        val encodedId = Uri.encode(conversationId)
        val safeLimit = limit.coerceIn(1, 200)
        val safeOffset = offset.coerceAtLeast(0)
        val url = "$normalizedUrl/conversations/$encodedId?limit=$safeLimit&offset=$safeOffset"
        val requestBuilder = Request.Builder()
            .url(url)
            .get()
            .applyAuthHeaders(token)

        if (useEtag) {
            etagCache[url]?.let { cachedEtag ->
                requestBuilder.header("If-None-Match", cachedEtag)
            }
        }

        try {
            client.newCall(requestBuilder.build()).execute().use { response ->
                if (response.code == 304) {
                    return@withContext ConversationMessagesResult.NotModified
                }
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> ConversationMessagesResult.Unauthorized
                    response.code == 404 -> {
                        etagCache.remove(url)
                        ConversationMessagesResult.NotFound
                    }
                    !response.isSuccessful -> ConversationMessagesResult.Error(
                        extractServerError(bodyText)
                            ?: "Sohbet mesajları alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        response.header("ETag")?.takeIf { it.isNotBlank() }?.let { etag ->
                            etagCache[url] = etag
                        }
                        val json = parseJsonObject(bodyText)
                        val resolvedId = json?.optString("id", "")?.takeIf { it.isNotBlank() }
                            ?: conversationId
                        val parsedMessages = parseConversationMessagesPayload(json)
                        val total = json?.optInt("total", parsedMessages.size) ?: parsedMessages.size
                        val hasMore = json?.optBoolean("hasMore", false) ?: false
                        val pendingApproval = json?.optJSONObject("pendingApproval")?.let {
                            parsePendingApprovalObject(it)
                        }
                        ConversationMessagesResult.Success(
                            id = resolvedId,
                            messages = parsedMessages,
                            total = total.coerceAtLeast(parsedMessages.size),
                            hasMore = hasMore,
                            pendingApproval = pendingApproval,
                        )
                    }
                }
            }
        } catch (e: IOException) {
            ConversationMessagesResult.Error(formatNetworkError(e))
        }
    }

    suspend fun switchConversation(
        baseUrl: String,
        token: String,
        processId: Int?,
        conversationTitle: String,
    ): SwitchConversationResult = withContext(Dispatchers.IO) {
        val cleanTitle = conversationTitle.trim()
        if (cleanTitle.isEmpty()) {
            return@withContext SwitchConversationResult.Error("Sohbet başlığı boş.")
        }

        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext SwitchConversationResult.Error("Geçersiz sunucu adresi.")

        val payload = JSONObject().apply {
            if (processId != null && processId > 0) {
                put("processId", processId)
            }
            put("conversationTitle", cleanTitle)
        }

        val request = Request.Builder()
            .url("$normalizedUrl/windows/switch-conversation")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .applyAuthHeaders(token)
            .build()

        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> SwitchConversationResult.Unauthorized
                    response.code == 405 || response.code == 501 ->
                        SwitchConversationResult.EndpointUnavailable

                    response.code == 404 -> {
                        val json = parseJsonObject(bodyText)
                        val activeTitle = json.optNonNullString("activeWindowTitle")
                        val resolvedPid = json?.let {
                            if (it.has("processId") && !it.isNull("processId")) {
                                it.optInt("processId", -1).takeIf { pid -> pid > 0 }
                            } else {
                                null
                            }
                        }
                        SwitchConversationResult.Error(
                            message = extractServerError(bodyText)
                                ?: "Açık Antigravity penceresi bulunamadı.",
                            activeWindowTitle = activeTitle,
                            processId = resolvedPid,
                        )
                    }

                    !response.isSuccessful -> SwitchConversationResult.Error(
                        extractServerError(bodyText)
                            ?: "Sohbet değiştirilemedi (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val ok = json?.optBoolean("ok", true) ?: true
                        val activeTitle = json.optNonNullString("activeWindowTitle")
                        val resolvedPid = json?.let {
                            if (it.has("processId") && !it.isNull("processId")) {
                                it.optInt("processId", -1).takeIf { pid -> pid > 0 }
                            } else {
                                null
                            }
                        }
                        val switched = json?.optBoolean("switched", true) ?: true
                        if (ok) {
                            SwitchConversationResult.Success(
                                activeWindowTitle = activeTitle,
                                processId = resolvedPid,
                                switched = switched,
                            )
                        } else {
                            SwitchConversationResult.Error(
                                message = extractServerError(bodyText)
                                    ?: "Sohbet pencere kenar çubuğunda bulunamadı.",
                                activeWindowTitle = activeTitle,
                                processId = resolvedPid,
                            )
                        }
                    }
                }
            }
        } catch (e: IOException) {
            SwitchConversationResult.Error(formatNetworkError(e))
        }
    }

    private fun Request.Builder.applyAuthHeaders(token: String): Request.Builder {
        val cleanToken = token.trim()
        if (cleanToken.isNotEmpty()) {
            header("x-bridge-token", cleanToken)
            header("Authorization", "Bearer $cleanToken")
        }
        return this
    }

    private fun deriveShortTitle(instruction: String): String {
        val firstLine = instruction.lineSequence()
            .map { it.trim() }
            .firstOrNull { it.isNotEmpty() }
            ?: instruction.trim()
        return if (firstLine.length <= 72) {
            firstLine
        } else {
            firstLine.take(69).trimEnd() + "..."
        }
    }

    private fun parseWindowsPayload(bodyText: String): List<AntigravityWindow> {
        val trimmed = bodyText.trim()
        if (trimmed.isEmpty()) return emptyList()

        val array = when {
            trimmed.startsWith("[") -> parseJsonArray(trimmed)
            else -> {
                val obj = parseJsonObject(trimmed)
                obj?.optJSONArray("windows")
                    ?: obj?.optJSONArray("items")
                    ?: obj?.optJSONArray("data")
            }
        } ?: return emptyList()

        return buildList {
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                val title = item.optNonNullString("title")
                    ?: item.optNonNullString("windowTitle")
                    ?: item.optNonNullString("name")
                    ?: "Antigravity Penceresi #${i + 1}"

                val pid = when {
                    item.has("pid") && !item.isNull("pid") -> item.optInt("pid", -1).takeIf { it > 0 }
                    item.has("processId") && !item.isNull("processId") ->
                        item.optInt("processId", -1).takeIf { it > 0 }
                    else -> null
                }

                val id = firstNonBlank(
                    item.optString("id", ""),
                    item.optString("windowId", ""),
                    item.optString("hwnd", ""),
                    item.optString("handle", ""),
                    pid?.toString() ?: "",
                ) ?: "window-$i"

                val processName = firstNonBlank(
                    item.optString("processName", ""),
                    item.optString("appName", ""),
                )

                val isActive = item.optBoolean("active", false) ||
                    item.optBoolean("isActive", false) ||
                    item.optBoolean("focused", false)

                add(
                    AntigravityWindow(
                        id = id,
                        title = title,
                        pid = pid,
                        processName = processName,
                        isActive = isActive,
                    ),
                )
            }
        }
    }

    private fun parseProjectsPayload(bodyText: String): List<BridgeProject> {
        val json = parseJsonObject(bodyText) ?: return emptyList()
        val array = json.optJSONArray("projects") ?: return emptyList()
        return buildList {
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i)
                if (obj != null) {
                    val name = obj.optString("name", "").trim()
                    if (name.isNotEmpty()) {
                        add(
                            BridgeProject(
                                name = name,
                                path = obj.optString("path", "").trim().takeIf { it.isNotEmpty() },
                                source = obj.optString("source", "").trim().takeIf { it.isNotEmpty() },
                            ),
                        )
                    }
                } else {
                    val name = array.optString(i, "").trim()
                    if (name.isNotEmpty()) {
                        add(BridgeProject(name = name))
                    }
                }
            }
        }
    }

    private fun parseStringArray(array: JSONArray?): List<String> {
        if (array == null) return emptyList()
        return buildList {
            for (i in 0 until array.length()) {
                val value = array.optString(i, "").trim()
                if (value.isNotEmpty()) add(value)
            }
        }
    }

    private fun parseConversationsPayload(bodyText: String): List<ConversationSummary> {
        val json = parseJsonObject(bodyText) ?: return emptyList()
        val array = json.optJSONArray("conversations") ?: return emptyList()
        return buildList {
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i) ?: continue
                val id = obj.optString("id", "").trim()
                if (id.isEmpty()) continue
                val title = obj.optString("title", "").trim().ifEmpty { id }
                val updatedAt = obj.optString("updatedAt", "").trim()
                val messageCount = obj.optInt("messageCount", 0).coerceAtLeast(0)
                add(
                    ConversationSummary(
                        id = id,
                        title = title,
                        updatedAt = updatedAt,
                        messageCount = messageCount,
                    ),
                )
            }
        }
    }

    private fun parseConversationMessagesPayload(json: JSONObject?): List<ChatMessage> {
        val array = json?.optJSONArray("messages") ?: return emptyList()
        return buildList {
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i) ?: continue
                val role = obj.optString("role", "").trim().lowercase()
                val text = obj.optString("text", "").trim()
                if ((role == "user" || role == "assistant") && text.isNotEmpty()) {
                    val timestamp = if (obj.isNull("timestamp")) {
                        null
                    } else {
                        obj.optString("timestamp", "").trim().takeIf { it.isNotEmpty() }
                    }
                    val id = obj.optString("id", "").trim().ifEmpty {
                        "$i-$role-${timestamp.orEmpty()}-${text.hashCode()}"
                    }
                    add(
                        ChatMessage(
                            id = id,
                            role = role,
                            text = text,
                            timestamp = timestamp,
                        ),
                    )
                }
            }
        }
    }

    suspend fun fetchPendingApproval(
        baseUrl: String,
        token: String,
        processId: Int? = null,
        force: Boolean = false,
    ): PendingApprovalResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext PendingApprovalResult.Error("Geçersiz sunucu adresi.")

        val queryParts = buildList {
            if (processId != null && processId > 0) add("processId=$processId")
            if (force) add("force=1")
        }
        val querySuffix = if (queryParts.isNotEmpty()) "?${queryParts.joinToString("&")}" else ""
        val request = Request.Builder()
            .url("$normalizedUrl/windows/pending-approvals$querySuffix")
            .get()
            .applyAuthHeaders(token)
            .build()

        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> PendingApprovalResult.Unauthorized
                    !response.isSuccessful -> PendingApprovalResult.Error(
                        extractServerError(bodyText)
                            ?: "Onay durumu alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val parsed = json?.let { parsePendingApprovalObject(it) } ?: PendingApproval()
                        PendingApprovalResult.Success(parsed)
                    }
                }
            }
        } catch (e: IOException) {
            PendingApprovalResult.Error(formatNetworkError(e))
        }
    }

    suspend fun sendApprovalAction(
        baseUrl: String,
        token: String,
        action: ApprovalAction,
        processId: Int? = null,
    ): ApprovalActionResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext ApprovalActionResult.Error("Geçersiz sunucu adresi.")

        val payload = JSONObject().apply {
            put("actionLabel", action.label)
            put("actionId", action.id)
            if (processId != null && processId > 0) {
                put("processId", processId)
            }
        }
        val request = Request.Builder()
            .url("$normalizedUrl/windows/approval-action")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .header("Idempotency-Key", UUID.randomUUID().toString())
            .applyAuthHeaders(token)
            .build()

        try {
            mutationClient.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> ApprovalActionResult.Unauthorized
                    !response.isSuccessful && response.code != 409 -> ApprovalActionResult.Error(
                        extractServerError(bodyText)
                            ?: "Onay işlemi gönderilemedi (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val ok = json?.optBoolean("ok", response.isSuccessful) ?: response.isSuccessful
                        val clickedLabel = json.optNonNullString("clickedLabel")
                        val pending = json?.optJSONObject("pendingApproval")?.let {
                            parsePendingApprovalObject(it)
                        } ?: PendingApproval()
                        val err = json.optNonNullString("error")
                        ApprovalActionResult.Success(
                            ok = ok,
                            clickedLabel = clickedLabel,
                            pendingApproval = pending,
                            error = err,
                        )
                    }
                }
            }
        } catch (e: IOException) {
            ApprovalActionResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchComposerState(
        baseUrl: String,
        token: String,
        processId: Int? = null,
    ): ComposerStateResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext ComposerStateResult.Error("Geçersiz sunucu adresi.")

        val querySuffix = if (processId != null && processId > 0) "?processId=$processId" else ""
        val request = Request.Builder()
            .url("$normalizedUrl/windows/composer-state$querySuffix")
            .get()
            .applyAuthHeaders(token)
            .build()

        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> ComposerStateResult.Unauthorized
                    !response.isSuccessful -> ComposerStateResult.Error(
                        extractServerError(bodyText)
                            ?: "Model/izin durumu alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val parsed = json?.let { parseComposerStateObject(it) } ?: ComposerState()
                        ComposerStateResult.Success(parsed)
                    }
                }
            }
        } catch (e: IOException) {
            ComposerStateResult.Error(formatNetworkError(e))
        }
    }

    suspend fun setComposerModel(
        baseUrl: String,
        token: String,
        model: String,
        processId: Int? = null,
    ): ComposerUpdateResult = postComposerMutation(
        baseUrl = baseUrl,
        token = token,
        endpoint = "/windows/set-model",
        payload = JSONObject().apply {
            put("model", model.trim())
            if (processId != null && processId > 0) {
                put("processId", processId)
            }
        },
    )

    suspend fun exchangePairCode(
        baseUrl: String,
        pairCode: String,
        deviceId: String? = null,
    ): PairExchangeResult = withContext(Dispatchers.IO) {
        val cleanCode = pairCode.trim()
        if (cleanCode.isEmpty()) {
            return@withContext PairExchangeResult.Error("Geçersiz eşleştirme kodu.")
        }

        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext PairExchangeResult.Error("Geçersiz veya güvensiz sunucu adresi.")

        val payload = JSONObject().apply {
            put("pairCode", cleanCode)
            put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(80))
            deviceId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("deviceId", it) }
        }

        val request = Request.Builder()
            .url("$normalizedUrl/pair/exchange")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .build()

        try {
            mutationClient.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 429 -> {
                        val retryHeader = response.header("Retry-After")?.toIntOrNull()
                        val json = parseJsonObject(bodyText)
                        val retrySec = retryHeader ?: json?.optInt("retryAfterSeconds", 900) ?: 900
                        val msg = extractServerError(bodyText)
                            ?: "Çok fazla başarısız deneme. Lütfen $retrySec sn sonra tekrar deneyin."
                        PairExchangeResult.RateLimited(retrySec, msg)
                    }

                    !response.isSuccessful -> {
                        PairExchangeResult.Error(
                            extractServerError(bodyText)
                                ?: "Eşleştirme başarısız (HTTP ${response.code}).",
                        )
                    }

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val token = json.optNonNullString("token")
                        val expiresAt = json.optNonNullString("expiresAt")
                        val sessionId = json.optNonNullString("sessionId")
                        val returnedDeviceId = json.optNonNullString("deviceId")
                        if (token == null) {
                            PairExchangeResult.Error("Sunucu geçersiz oturum anahtarı döndürdü.")
                        } else {
                            PairExchangeResult.Success(
                                token = token,
                                expiresAt = expiresAt,
                                sessionId = sessionId,
                                deviceId = returnedDeviceId,
                            )
                        }
                    }
                }
            }
        } catch (e: IOException) {
            PairExchangeResult.Error(formatNetworkError(e))
        }
    }

    suspend fun setPermissionMode(
        baseUrl: String,
        token: String,
        mode: String,
        processId: Int? = null,
    ): ComposerUpdateResult = postComposerMutation(
        baseUrl = baseUrl,
        token = token,
        endpoint = "/windows/set-permission-mode",
        payload = JSONObject().apply {
            put("mode", mode.trim())
            if (processId != null && processId > 0) {
                put("processId", processId)
            }
        },
    )

    private suspend fun postComposerMutation(
        baseUrl: String,
        token: String,
        endpoint: String,
        payload: JSONObject,
    ): ComposerUpdateResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext ComposerUpdateResult.Error("Geçersiz sunucu adresi.")

        val request = Request.Builder()
            .url("$normalizedUrl$endpoint")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .applyAuthHeaders(token)
            .build()

        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> ComposerUpdateResult.Unauthorized
                    response.code == 403 -> ComposerUpdateResult.Forbidden(
                        "Bu mod güvenlik nedeniyle varsayılan olarak kapalı. PC'deki .env dosyasından açabilirsiniz.",
                    )
                    !response.isSuccessful && response.code != 409 -> ComposerUpdateResult.Error(
                        extractServerError(bodyText)
                            ?: "Ayar güncellenemedi (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val ok = json?.optBoolean("ok", response.isSuccessful) ?: response.isSuccessful
                        val stateObj = json?.optJSONObject("state")
                        val parsedState = stateObj?.let { parseComposerStateObject(it) } ?: ComposerState()
                        val err = json.optNonNullString("error")
                        ComposerUpdateResult.Success(
                            ok = ok,
                            state = parsedState,
                            error = err,
                        )
                    }
                }
            }
        } catch (e: IOException) {
            ComposerUpdateResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchWorkspaceTree(
        baseUrl: String,
        token: String,
        query: String = "",
        type: String = "all",
        limit: Int = 50,
    ): WorkspaceTreeResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext WorkspaceTreeResult.Error("Geçersiz sunucu adresi.")

        val encodedQuery = Uri.encode(query.trim())
        val safeType = when (type.lowercase()) {
            "files", "folders" -> type.lowercase()
            else -> "all"
        }
        val safeLimit = limit.coerceIn(1, 150)
        val request = Request.Builder()
            .url("$normalizedUrl/workspace/tree?query=$encodedQuery&type=$safeType&limit=$safeLimit")
            .get()
            .applyAuthHeaders(token)
            .build()

        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> WorkspaceTreeResult.Unauthorized
                    !response.isSuccessful -> WorkspaceTreeResult.Error(
                        extractServerError(bodyText)
                            ?: "Dosya ağacı alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        val array = json?.optJSONArray("items")
                        val items = buildList {
                            if (array != null) {
                                for (i in 0 until array.length()) {
                                    val obj = array.optJSONObject(i) ?: continue
                                    val itemPath = obj.optString("path", "").trim()
                                    val name = obj.optString("name", "").trim()
                                    val itemType = obj.optString("type", "file").trim()
                                    if (itemPath.isNotEmpty()) {
                                        add(
                                            WorkspaceTreeItem(
                                                path = itemPath,
                                                name = name.ifEmpty { itemPath },
                                                type = itemType,
                                            ),
                                        )
                                    }
                                }
                            }
                        }
                        val truncated = json?.optBoolean("truncated", false) ?: false
                        WorkspaceTreeResult.Success(items = items, truncated = truncated)
                    }
                }
            }
        } catch (e: IOException) {
            WorkspaceTreeResult.Error(formatNetworkError(e))
        }
    }

    private fun parsePendingApprovalObject(json: JSONObject): PendingApproval {
        val hasPending = json.optBoolean("hasPending", false)
        val title = json.optNonNullString("title")
        val commandPreview = json.optNonNullString("commandPreview")
        val array = json.optJSONArray("actions")
        val actions = buildList {
            if (array != null) {
                for (i in 0 until array.length()) {
                    val item = array.optJSONObject(i) ?: continue
                    val label = item.optString("label", "").trim()
                    if (label.isEmpty()) continue
                    val id = item.optString("id", "").trim().ifEmpty { label.lowercase() }
                    val style = item.optString("style", "primary").trim()
                    add(ApprovalAction(id = id, label = label, style = style))
                }
            }
        }
        return PendingApproval(
            hasPending = hasPending && actions.isNotEmpty(),
            title = title,
            commandPreview = commandPreview,
            actions = actions,
        )
    }

    private fun parseComposerStateObject(json: JSONObject): ComposerState {
        val currentModel = json.optNonNullString("currentModel")
            ?: ComposerState.DEFAULT_MODELS.first()
        val availableModels = parseStringArray(json.optJSONArray("availableModels"))
            .ifEmpty { ComposerState.DEFAULT_MODELS }
        val permissionMode = json.optNonNullString("permissionMode") ?: "Default"
        val availableModes = parseStringArray(json.optJSONArray("availableModes"))
            .ifEmpty { ComposerState.DEFAULT_PERMISSION_MODES }
        val detected = json.optBoolean("detectedFromWindow", false)
        return ComposerState(
            currentModel = currentModel,
            availableModels = availableModels,
            permissionMode = permissionMode,
            availableModes = availableModes,
            detectedFromWindow = detected,
        )
    }

    private fun JSONObject?.optNonNullString(key: String): String? {
        if (this == null || !has(key) || isNull(key)) return null
        val value = optString(key, "").trim()
        return value.takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
    }

    private fun parseJsonObject(raw: String): JSONObject? = try {
        if (raw.isBlank()) null else JSONObject(raw)
    } catch (_: Exception) {
        null
    }

    private fun parseJsonArray(raw: String): JSONArray? = try {
        if (raw.isBlank()) null else JSONArray(raw)
    } catch (_: Exception) {
        null
    }

    private fun extractServerError(bodyText: String): String? {
        val obj = parseJsonObject(bodyText) ?: return null
        return firstNonBlank(
            obj.optString("error", ""),
            obj.optString("message", ""),
        )
    }

    private fun firstNonBlank(vararg values: String): String? =
        values.firstOrNull { it.isNotBlank() }?.trim()

    private fun formatNetworkError(error: IOException): String = when (error) {
        is SocketTimeoutException -> "Bağlantı zaman aşımına uğradı. PC ve telefonun aynı ağda olduğunu kontrol edin."
        is ConnectException -> "Sunucuya bağlanılamadı. Köprü sunucusunun çalıştığını ve port 3847'nin açık olduğunu doğrulayın."
        is UnknownHostException -> "Sunucu adresi çözümlenemedi. IP adresini kontrol edin."
        else -> error.message?.takeIf { it.isNotBlank() } ?: "Ağ hatası oluştu."
    }

    suspend fun fetchAgentStatus(
        baseUrl: String,
        token: String,
        processId: Int? = null,
    ): AgentStatusResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext AgentStatusResult.Error("Geçersiz sunucu adresi.")
        val query = if (processId != null && processId > 0) "?processId=$processId" else ""
        val request = Request.Builder()
            .url("$normalizedUrl/agent/status$query")
            .get()
            .applyAuthHeaders(token)
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> AgentStatusResult.Unauthorized
                    !response.isSuccessful -> AgentStatusResult.Error(
                        extractServerError(bodyText) ?: "Ajan durumu alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText) ?: JSONObject()
                        val latest = json.optJSONObject("latestTask")
                        AgentStatusResult.Success(
                            AgentActivityStatus(
                                state = json.optString("state", "idle"),
                                stateLabel = json.optString("stateLabel", "Hazır"),
                                workspaceName = json.optString("workspaceName", ""),
                                branch = json.optNonNullString("branch"),
                                changedFileCount = json.optInt("changedFileCount", 0),
                                activeConversationTitle = json.optNonNullString("activeConversationTitle"),
                                latestTaskTitle = latest.optNonNullString("title"),
                                latestTaskStatus = latest.optNonNullString("status"),
                                checkedAt = json.optNonNullString("checkedAt"),
                            ),
                        )
                    }
                }
            }
        } catch (e: IOException) {
            AgentStatusResult.Error(formatNetworkError(e))
        }
    }

    suspend fun stopGeneration(
        baseUrl: String,
        token: String,
        processId: Int? = null,
    ): StopGenerationResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext StopGenerationResult.Error("Geçersiz sunucu adresi.")
        val payload = JSONObject().apply {
            if (processId != null && processId > 0) put("processId", processId)
        }
        val request = Request.Builder()
            .url("$normalizedUrl/windows/stop")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
            .applyAuthHeaders(token)
            .build()
        try {
            mutationClient.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> StopGenerationResult.Unauthorized
                    !response.isSuccessful && response.code != 409 -> StopGenerationResult.Error(
                        extractServerError(bodyText) ?: "Durdurma komutu başarısız (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText)
                        StopGenerationResult.Success(
                            ok = json?.optBoolean("ok", response.isSuccessful) ?: response.isSuccessful,
                            clickedLabel = json.optNonNullString("clickedLabel"),
                            error = json.optNonNullString("error"),
                        )
                    }
                }
            }
        } catch (e: IOException) {
            StopGenerationResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchGitStatus(
        baseUrl: String,
        token: String,
    ): GitStatusResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext GitStatusResult.Error("Geçersiz sunucu adresi.")
        val request = Request.Builder()
            .url("$normalizedUrl/workspace/git-status")
            .get()
            .applyAuthHeaders(token)
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> GitStatusResult.Unauthorized
                    !response.isSuccessful -> GitStatusResult.Error(
                        extractServerError(bodyText) ?: "Git durumu alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText) ?: JSONObject()
                        val filesArr = json.optJSONArray("changedFiles")
                        val files = buildList {
                            if (filesArr != null) {
                                for (i in 0 until filesArr.length()) {
                                    val obj = filesArr.optJSONObject(i) ?: continue
                                    val p = obj.optString("path", "").trim()
                                    if (p.isNotEmpty()) {
                                        add(ChangedFileItem(path = p, status = obj.optString("status", "M")))
                                    }
                                }
                            }
                        }
                        GitStatusResult.Success(
                            GitStatusInfo(
                                isGitRepo = json.optBoolean("isGitRepo", false),
                                workspaceName = json.optString("workspaceName", ""),
                                branch = json.optNonNullString("branch"),
                                changedFiles = files,
                                stagedCount = json.optInt("stagedCount", 0),
                                unstagedCount = json.optInt("unstagedCount", 0),
                                untrackedCount = json.optInt("untrackedCount", 0),
                            ),
                        )
                    }
                }
            }
        } catch (e: IOException) {
            GitStatusResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchGitDiff(
        baseUrl: String,
        token: String,
        filePath: String? = null,
    ): GitDiffResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext GitDiffResult.Error("Geçersiz sunucu adresi.")
        val query = if (!filePath.isNullOrBlank()) "?path=${Uri.encode(filePath.trim())}" else ""
        val request = Request.Builder()
            .url("$normalizedUrl/workspace/git-diff$query")
            .get()
            .applyAuthHeaders(token)
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> GitDiffResult.Unauthorized
                    !response.isSuccessful -> GitDiffResult.Error(
                        extractServerError(bodyText) ?: "Git diff alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText) ?: JSONObject()
                        GitDiffResult.Success(
                            GitDiffInfo(
                                isGitRepo = json.optBoolean("isGitRepo", false),
                                filePath = json.optNonNullString("filePath"),
                                diff = json.optString("diff", ""),
                                truncated = json.optBoolean("truncated", false),
                            ),
                        )
                    }
                }
            }
        } catch (e: IOException) {
            GitDiffResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchTaskHistory(
        baseUrl: String,
        token: String,
        limit: Int = 30,
    ): TaskHistoryResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext TaskHistoryResult.Error("Geçersiz sunucu adresi.")
        val request = Request.Builder()
            .url("$normalizedUrl/tasks?limit=$limit")
            .get()
            .applyAuthHeaders(token)
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> TaskHistoryResult.Unauthorized
                    !response.isSuccessful -> TaskHistoryResult.Error(
                        extractServerError(bodyText) ?: "Görev geçmişi alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText) ?: JSONObject()
                        val arr = json.optJSONArray("tasks")
                        val list = buildList {
                            if (arr != null) {
                                for (i in 0 until arr.length()) {
                                    val obj = arr.optJSONObject(i) ?: continue
                                    val id = obj.optString("id", "").trim()
                                    val title = obj.optString("title", "").trim()
                                    if (id.isNotEmpty() && title.isNotEmpty()) {
                                        add(
                                            TaskHistoryItem(
                                                id = id,
                                                status = obj.optString("status", "pending"),
                                                projectName = obj.optString("projectName", ""),
                                                title = title,
                                                createdAt = obj.optString("createdAt", ""),
                                                completedAt = obj.optNonNullString("completedAt"),
                                            ),
                                        )
                                    }
                                }
                            }
                        }
                        TaskHistoryResult.Success(list)
                    }
                }
            }
        } catch (e: IOException) {
            TaskHistoryResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchSessions(
        baseUrl: String,
        token: String,
    ): SessionsResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext SessionsResult.Error("Geçersiz sunucu adresi.")
        val request = Request.Builder()
            .url("$normalizedUrl/auth/sessions")
            .get()
            .applyAuthHeaders(token)
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> SessionsResult.Unauthorized
                    !response.isSuccessful -> SessionsResult.Error(
                        extractServerError(bodyText) ?: "Oturum listesi alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText) ?: JSONObject()
                        val arr = json.optJSONArray("sessions")
                        val list = buildList {
                            if (arr != null) {
                                for (i in 0 until arr.length()) {
                                    val obj = arr.optJSONObject(i) ?: continue
                                    val id = obj.optString("id", "").trim()
                                    if (id.isNotEmpty()) {
                                        add(
                                            DeviceSessionInfo(
                                                id = id,
                                                deviceId = obj.optString("deviceId", ""),
                                                deviceName = obj.optString("deviceName", "Cihaz"),
                                                createdAt = obj.optString("createdAt", ""),
                                                expiresAt = obj.optString("expiresAt", ""),
                                                lastUsedAt = obj.optString("lastUsedAt", ""),
                                                status = obj.optString("status", "active"),
                                            ),
                                        )
                                    }
                                }
                            }
                        }
                        SessionsResult.Success(
                            sessions = list,
                            currentSessionId = json.optNonNullString("currentSessionId"),
                        )
                    }
                }
            }
        } catch (e: IOException) {
            SessionsResult.Error(formatNetworkError(e))
        }
    }

    suspend fun revokeSession(
        baseUrl: String,
        token: String,
        sessionId: String,
    ): SessionsResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext SessionsResult.Error("Geçersiz sunucu adresi.")
        val encoded = Uri.encode(sessionId.trim())
        val request = Request.Builder()
            .url("$normalizedUrl/auth/sessions/$encoded/revoke")
            .post("{}".toRequestBody(JSON_MEDIA_TYPE))
            .applyAuthHeaders(token)
            .build()
        try {
            mutationClient.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> SessionsResult.Unauthorized
                    !response.isSuccessful -> SessionsResult.Error(
                        extractServerError(bodyText) ?: "Oturum iptal edilemedi (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText) ?: JSONObject()
                        val arr = json.optJSONArray("sessions")
                        val list = buildList {
                            if (arr != null) {
                                for (i in 0 until arr.length()) {
                                    val obj = arr.optJSONObject(i) ?: continue
                                    val id = obj.optString("id", "").trim()
                                    if (id.isNotEmpty()) {
                                        add(
                                            DeviceSessionInfo(
                                                id = id,
                                                deviceId = obj.optString("deviceId", ""),
                                                deviceName = obj.optString("deviceName", "Cihaz"),
                                                createdAt = obj.optString("createdAt", ""),
                                                expiresAt = obj.optString("expiresAt", ""),
                                                lastUsedAt = obj.optString("lastUsedAt", ""),
                                                status = obj.optString("status", "active"),
                                            ),
                                        )
                                    }
                                }
                            }
                        }
                        SessionsResult.Success(sessions = list)
                    }
                }
            }
        } catch (e: IOException) {
            SessionsResult.Error(formatNetworkError(e))
        }
    }

    suspend fun fetchBridgeLogs(
        baseUrl: String,
        token: String,
        limit: Int = 60,
    ): BridgeLogsResult = withContext(Dispatchers.IO) {
        val normalizedUrl = normalizeBaseUrl(baseUrl)
            ?: return@withContext BridgeLogsResult.Error("Geçersiz sunucu adresi.")
        val request = Request.Builder()
            .url("$normalizedUrl/logs?limit=$limit")
            .get()
            .applyAuthHeaders(token)
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val bodyText = response.body?.string().orEmpty()
                when {
                    response.code == 401 -> BridgeLogsResult.Unauthorized
                    !response.isSuccessful -> BridgeLogsResult.Error(
                        extractServerError(bodyText) ?: "Kayıtlar alınamadı (HTTP ${response.code}).",
                    )

                    else -> {
                        val json = parseJsonObject(bodyText) ?: JSONObject()
                        val arr = json.optJSONArray("entries")
                        val entries = buildList {
                            if (arr != null) {
                                for (i in 0 until arr.length()) {
                                    val obj = arr.optJSONObject(i) ?: continue
                                    add(
                                        AuditLogEntry(
                                            id = obj.optInt("id", i),
                                            timestamp = obj.optString("timestamp", ""),
                                            event = obj.optString("event", ""),
                                            ip = obj.optString("ip", ""),
                                            method = obj.optNonNullString("method"),
                                            path = obj.optNonNullString("path"),
                                            status = if (obj.has("status") && !obj.isNull("status")) obj.optInt("status") else null,
                                            detail = obj.optNonNullString("detail"),
                                        ),
                                    )
                                }
                            }
                        }
                        BridgeLogsResult.Success(entries)
                    }
                }
            }
        } catch (e: IOException) {
            BridgeLogsResult.Error(formatNetworkError(e))
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
