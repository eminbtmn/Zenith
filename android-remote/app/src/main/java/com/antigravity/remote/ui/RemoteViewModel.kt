package com.antigravity.remote.ui

import android.app.Application
import android.net.Uri
import androidx.compose.runtime.Immutable
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.antigravity.remote.data.AgentActivityStatus
import com.antigravity.remote.data.AgentStatusResult
import com.antigravity.remote.data.AntigravityWindow
import com.antigravity.remote.data.ApprovalAction
import com.antigravity.remote.data.ApprovalActionResult
import com.antigravity.remote.data.AttachmentMediaHelper
import com.antigravity.remote.data.AuditLogEntry
import com.antigravity.remote.data.BridgeApiClient
import com.antigravity.remote.data.BridgeLogsResult
import com.antigravity.remote.data.BridgeProject
import com.antigravity.remote.data.ChatMessage
import com.antigravity.remote.data.ComposerState
import com.antigravity.remote.data.ComposerStateResult
import com.antigravity.remote.data.ComposerUpdateResult
import com.antigravity.remote.data.ConnectionReliability
import com.antigravity.remote.data.ConnectionStateKind
import com.antigravity.remote.data.ConnectionStatus
import com.antigravity.remote.data.ConversationMessagesResult
import com.antigravity.remote.data.ConversationSummary
import com.antigravity.remote.data.ConversationsResult
import com.antigravity.remote.data.DeviceSessionInfo
import com.antigravity.remote.data.DispatchResult
import com.antigravity.remote.data.GitDiffInfo
import com.antigravity.remote.data.GitDiffResult
import com.antigravity.remote.data.GitStatusInfo
import com.antigravity.remote.data.GitStatusResult
import com.antigravity.remote.data.NetworkMonitor
import com.antigravity.remote.data.PairExchangeResult
import com.antigravity.remote.data.PendingApproval
import com.antigravity.remote.data.PendingApprovalResult
import com.antigravity.remote.data.PendingAttachmentChip
import com.antigravity.remote.data.ProjectsResult
import com.antigravity.remote.data.SessionsResult
import com.antigravity.remote.data.SettingsStorage
import com.antigravity.remote.data.StopGenerationResult
import com.antigravity.remote.data.SwitchConversationResult
import com.antigravity.remote.data.TaskHistoryItem
import com.antigravity.remote.data.TaskHistoryResult
import com.antigravity.remote.data.UploadResult
import com.antigravity.remote.data.WindowsResult
import com.antigravity.remote.data.WorkspaceTreeItem
import com.antigravity.remote.data.WorkspaceTreeResult
import java.util.UUID
import com.antigravity.remote.ui.theme.AppThemeMode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

enum class RemoteTab {
    CHAT,
    DISPATCH,
    CONNECTION,
}

@Immutable
data class DispatchFeedback(
    val isSuccess: Boolean,
    val title: String,
    val message: String,
    val taskId: String? = null,
    val targetWindowTitle: String? = null,
    val workspacePath: String? = null,
)

@Immutable
data class RemoteUiState(
    val selectedTab: RemoteTab = RemoteTab.CHAT,
    val baseUrl: String = SettingsStorage.DEFAULT_BASE_URL,
    val bridgeToken: String = "",
    val showToken: Boolean = false,
    val connectionStatus: ConnectionStatus = ConnectionStatus(
        kind = ConnectionStateKind.CHECKING,
        label = "Kontrol ediliyor",
    ),
    val isTestingConnection: Boolean = false,
    val windows: List<AntigravityWindow> = emptyList(),
    val selectedWindowId: String? = null,
    val isLoadingWindows: Boolean = false,
    val windowsNotice: String? = null,
    val windowsEndpointAvailable: Boolean = true,
    val projects: List<BridgeProject> = emptyList(),
    val recentProjects: List<String> = emptyList(),
    val projectName: String = "",
    val instruction: String = "",
    val isSending: Boolean = false,
    val feedback: DispatchFeedback? = null,
    val conversations: List<ConversationSummary> = emptyList(),
    val isLoadingConversations: Boolean = false,
    val conversationsError: String? = null,
    val selectedConversationId: String? = null,
    val isNewChatDraft: Boolean = false,
    val chatMessages: List<RenderedChatMessage> = emptyList(),
    val isLoadingMessages: Boolean = false,
    val isLoadingOlderMessages: Boolean = false,
    val hasMoreMessages: Boolean = false,
    val totalMessagesCount: Int = 0,
    val isSwitchingConversation: Boolean = false,
    val messagesError: String? = null,
    val isPollingReplies: Boolean = false,
    val pollingSecondsRemaining: Int = 0,
    val scrollToBottomTrigger: Int = 0,
    val qrScanError: String? = null,
) {
    val selectedWindow: AntigravityWindow?
        get() = windows.firstOrNull { it.id == selectedWindowId }

    val selectedConversation: ConversationSummary?
        get() = conversations.firstOrNull { it.id == selectedConversationId }

    val quickProjectNames: List<String>
        get() = buildList {
            val seen = HashSet<String>()
            fun addUnique(name: String) {
                val clean = name.trim()
                if (clean.isNotEmpty() && seen.add(clean.lowercase())) {
                    add(clean)
                }
            }
            projects.forEach { addUnique(it.name) }
            connectionStatus.healthProjects.forEach { addUnique(it) }
            recentProjects.forEach { addUnique(it) }
        }
}

class RemoteViewModel(application: Application) : AndroidViewModel(application) {

    private data class CachedConversation(
        val messages: List<RenderedChatMessage>,
        val total: Int,
        val hasMore: Boolean,
    )

    private val storage = SettingsStorage(application)
    private val api = BridgeApiClient()
    private val notifications = ZenithNotifications(application)
    private val networkMonitor = NetworkMonitor(application)
    private var pollingJob: Job? = null
    private var switchConversationJob: Job? = null
    private var messagesFetchJob: Job? = null
    private var olderMessagesJob: Job? = null
    private var prefetchJob: Job? = null
    private var themeReRenderJob: Job? = null
    private var approvalWatcherJob: Job? = null
    private var workspaceSearchJob: Job? = null
    private var heartbeatJob: Job? = null
    private var reconnectJob: Job? = null
    private var wasConnectedPreviously: Boolean = false
    private var lastNotifiedApprovalTitle: String? = null
    private var lastKnownAgentState: String = "idle"

    private val conversationCache = object : LinkedHashMap<String, CachedConversation>(12, 0.75f, true) {
        override fun removeEldestEntry(
            eldest: MutableMap.MutableEntry<String, CachedConversation>?,
        ): Boolean = size > MAX_CACHED_CONVERSATIONS
    }

    private val _uiState = MutableStateFlow(
        RemoteUiState(
            baseUrl = storage.baseUrl,
            bridgeToken = storage.bridgeToken,
            recentProjects = storage.getRecentProjects(),
            projectName = storage.lastProjectName,
        ),
    )
    val uiState: StateFlow<RemoteUiState> = _uiState.asStateFlow()

    private val _chatInput = MutableStateFlow("")
    val chatInput: StateFlow<String> = _chatInput.asStateFlow()

    private val _themeMode = MutableStateFlow(storage.themeMode)
    val themeMode: StateFlow<AppThemeMode> = _themeMode.asStateFlow()

    private val _contextItems = MutableStateFlow<List<String>>(emptyList())
    val contextItems: StateFlow<List<String>> = _contextItems.asStateFlow()

    private val _attachments = MutableStateFlow<List<PendingAttachmentChip>>(emptyList())
    val attachments: StateFlow<List<PendingAttachmentChip>> = _attachments.asStateFlow()

    private val _composerState = MutableStateFlow(ComposerState())
    val composerState: StateFlow<ComposerState> = _composerState.asStateFlow()

    private val _isUpdatingComposer = MutableStateFlow(false)
    val isUpdatingComposer: StateFlow<Boolean> = _isUpdatingComposer.asStateFlow()

    private val _workspaceTreeItems = MutableStateFlow<List<WorkspaceTreeItem>>(emptyList())
    val workspaceTreeItems: StateFlow<List<WorkspaceTreeItem>> = _workspaceTreeItems.asStateFlow()

    private val _isLoadingWorkspaceTree = MutableStateFlow(false)
    val isLoadingWorkspaceTree: StateFlow<Boolean> = _isLoadingWorkspaceTree.asStateFlow()

    private val _pendingApproval = MutableStateFlow(PendingApproval())
    val pendingApproval: StateFlow<PendingApproval> = _pendingApproval.asStateFlow()

    private val _isExecutingApproval = MutableStateFlow(false)
    val isExecutingApproval: StateFlow<Boolean> = _isExecutingApproval.asStateFlow()

    private var resolvedIsDark: Boolean = storage.themeMode != AppThemeMode.LIGHT

    private val _isChatScrolling = MutableStateFlow(false)

    val isOnline: StateFlow<Boolean> = networkMonitor.isOnline

    private val _biometricEnabled = MutableStateFlow(storage.biometricEnabled)
    val biometricEnabled: StateFlow<Boolean> = _biometricEnabled.asStateFlow()

    private val _sessionExpiresAt = MutableStateFlow(storage.sessionExpiresAt)
    val sessionExpiresAt: StateFlow<String> = _sessionExpiresAt.asStateFlow()

    private val _agentStatus = MutableStateFlow(AgentActivityStatus())
    val agentStatus: StateFlow<AgentActivityStatus> = _agentStatus.asStateFlow()

    private val _isStoppingGeneration = MutableStateFlow(false)
    val isStoppingGeneration: StateFlow<Boolean> = _isStoppingGeneration.asStateFlow()

    private val _gitStatus = MutableStateFlow(GitStatusInfo())
    val gitStatus: StateFlow<GitStatusInfo> = _gitStatus.asStateFlow()

    private val _gitDiff = MutableStateFlow<GitDiffInfo?>(null)
    val gitDiff: StateFlow<GitDiffInfo?> = _gitDiff.asStateFlow()

    private val _isLoadingGit = MutableStateFlow(false)
    val isLoadingGit: StateFlow<Boolean> = _isLoadingGit.asStateFlow()

    private val _taskHistory = MutableStateFlow<List<TaskHistoryItem>>(emptyList())
    val taskHistory: StateFlow<List<TaskHistoryItem>> = _taskHistory.asStateFlow()

    private val _sessions = MutableStateFlow<List<DeviceSessionInfo>>(emptyList())
    val sessions: StateFlow<List<DeviceSessionInfo>> = _sessions.asStateFlow()

    private val _currentSessionId = MutableStateFlow<String?>(null)
    val currentSessionId: StateFlow<String?> = _currentSessionId.asStateFlow()

    private val _bridgeLogs = MutableStateFlow<List<AuditLogEntry>>(emptyList())
    val bridgeLogs: StateFlow<List<AuditLogEntry>> = _bridgeLogs.asStateFlow()

    init {
        networkMonitor.start {
            viewModelScope.launch {
                val kind = _uiState.value.connectionStatus.kind
                if (kind == ConnectionStateKind.OFFLINE ||
                    kind == ConnectionStateKind.ERROR ||
                    kind == ConnectionStateKind.RECONNECTING
                ) {
                    testConnectionAndRefresh(silent = true)
                }
            }
        }
        viewModelScope.launch {
            networkMonitor.isOnline.collect { online ->
                if (!online) {
                    reconnectJob?.cancel()
                    _uiState.update {
                        it.copy(
                            isTestingConnection = false,
                            connectionStatus = ConnectionStatus(
                                kind = ConnectionStateKind.OFFLINE,
                                label = "Çevrimdışı",
                                detail = "Ağ bağlantısı yok. Bağlantı geldiğinde otomatik devam edilecek.",
                            ),
                        )
                    }
                }
            }
        }
        testConnectionAndRefresh()
        startHeartbeatLoop()
    }

    override fun onCleared() {
        networkMonitor.stop()
        pollingJob?.cancel()
        switchConversationJob?.cancel()
        messagesFetchJob?.cancel()
        olderMessagesJob?.cancel()
        prefetchJob?.cancel()
        themeReRenderJob?.cancel()
        approvalWatcherJob?.cancel()
        workspaceSearchJob?.cancel()
        heartbeatJob?.cancel()
        reconnectJob?.cancel()
        super.onCleared()
    }

    fun setThemeMode(mode: AppThemeMode) {
        storage.themeMode = mode
        _themeMode.value = mode
    }

    fun toggleLightDark(currentlyDark: Boolean) {
        setThemeMode(if (currentlyDark) AppThemeMode.LIGHT else AppThemeMode.DARK)
    }

    fun onResolvedDarkThemeChanged(isDark: Boolean) {
        if (resolvedIsDark == isDark) return
        resolvedIsDark = isDark
        conversationCache.clear()

        val snapshot = _uiState.value
        val currentMessages = snapshot.chatMessages
        val activeConvId = snapshot.selectedConversationId
        if (currentMessages.isEmpty()) return

        themeReRenderJob?.cancel()
        themeReRenderJob = viewModelScope.launch {
            val reRendered = withContext(Dispatchers.Default) {
                currentMessages.map { old ->
                    buildRenderedChatMessage(
                        ChatMessage(
                            id = old.id,
                            role = old.role,
                            text = old.rawText,
                            timestamp = null,
                        ),
                        isDark = isDark,
                    ).copy(formattedTime = old.formattedTime)
                }
            }
            _uiState.update { state ->
                if (state.selectedConversationId != activeConvId) {
                    state
                } else {
                    state.copy(chatMessages = reRendered)
                }
            }
        }
    }

    fun startNewChatDraft() {
        messagesFetchJob?.cancel()
        olderMessagesJob?.cancel()
        _uiState.update {
            it.copy(
                selectedTab = RemoteTab.CHAT,
                selectedConversationId = null,
                isNewChatDraft = true,
                chatMessages = emptyList(),
                isLoadingMessages = false,
                isLoadingOlderMessages = false,
                hasMoreMessages = false,
                totalMessagesCount = 0,
                messagesError = null,
                feedback = null,
            )
        }
    }

    fun selectTab(tab: RemoteTab) {
        _uiState.update { it.copy(selectedTab = tab) }
    }

    fun onBaseUrlChange(value: String) {
        storage.baseUrl = value
        _uiState.update { it.copy(baseUrl = value) }
    }

    fun resetDefaultBaseUrl() {
        val defaultUrl = SettingsStorage.DEFAULT_BASE_URL
        storage.baseUrl = defaultUrl
        _uiState.update { it.copy(baseUrl = defaultUrl) }
    }

    fun onBridgeTokenChange(value: String) {
        storage.bridgeToken = value
        _uiState.update { it.copy(bridgeToken = value) }
    }

    fun toggleTokenVisibility() {
        _uiState.update { it.copy(showToken = !it.showToken) }
    }

    fun selectWindow(windowId: String) {
        _uiState.update { it.copy(selectedWindowId = windowId) }
    }

    fun onProjectNameChange(value: String) {
        _uiState.update { it.copy(projectName = value) }
    }

    fun selectProjectChip(name: String) {
        storage.lastProjectName = name
        _uiState.update { it.copy(projectName = name) }
    }

    fun onInstructionChange(value: String) {
        _uiState.update { it.copy(instruction = value) }
    }

    fun onChatInputChange(value: String) {
        _chatInput.value = value
    }

    fun onChatScrollStateChanged(isScrolling: Boolean) {
        _isChatScrolling.value = isScrolling
    }

    fun clearFeedback() {
        _uiState.update { it.copy(feedback = null) }
    }

    fun clearQrScanError() {
        _uiState.update { it.copy(qrScanError = null) }
    }

    fun onQrScanError(message: String) {
        _uiState.update {
            it.copy(qrScanError = "QR tarama hatası: $message")
        }
    }

    fun handleQrScanPayload(rawPayload: String?) {
        val raw = rawPayload?.trim().orEmpty()
        if (raw.isEmpty()) {
            _uiState.update {
                it.copy(qrScanError = "Geçersiz QR kod. Zenith eşleştirme QR kodunu okutun.")
            }
            return
        }

        try {
            val json = JSONObject(raw)
            val rawUrl = json.optString("url", "").trim().trimEnd('/')
            val cleanUrl = api.normalizeBaseUrl(rawUrl)
            if (cleanUrl.isNullOrBlank()) {
                _uiState.update {
                    it.copy(qrScanError = "Geçersiz QR kod: geçerli bir sunucu adresi bulunamadı.")
                }
                return
            }

            val cleanPairCode = json.optString("pairCode", "").trim()
            val cleanToken = json.optString("token", "").trim()

            if (cleanPairCode.isNotEmpty()) {
                storage.baseUrl = cleanUrl
                _uiState.update {
                    it.copy(
                        baseUrl = cleanUrl,
                        qrScanError = null,
                        isTestingConnection = true,
                    )
                }
                viewModelScope.launch {
                    when (val result = api.exchangePairCode(cleanUrl, cleanPairCode, deviceId = storage.deviceId)) {
                        is PairExchangeResult.Success -> {
                            storage.bridgeToken = result.token
                            storage.sessionExpiresAt = result.expiresAt.orEmpty()
                            _sessionExpiresAt.value = result.expiresAt.orEmpty()
                            _uiState.update {
                                it.copy(
                                    bridgeToken = result.token,
                                    qrScanError = null,
                                )
                            }
                            testConnectionAndRefresh()
                        }

                        is PairExchangeResult.RateLimited -> {
                            _uiState.update {
                                it.copy(
                                    isTestingConnection = false,
                                    qrScanError = result.message,
                                )
                            }
                        }

                        is PairExchangeResult.Error -> {
                            _uiState.update {
                                it.copy(
                                    isTestingConnection = false,
                                    qrScanError = result.message,
                                )
                            }
                        }
                    }
                }
            } else if (cleanToken.isNotEmpty()) {
                storage.baseUrl = cleanUrl
                storage.bridgeToken = cleanToken
                _uiState.update {
                    it.copy(
                        baseUrl = cleanUrl,
                        bridgeToken = cleanToken,
                        qrScanError = null,
                    )
                }
                testConnectionAndRefresh()
            } else {
                _uiState.update {
                    it.copy(qrScanError = "Geçersiz QR kod: pairCode veya token bulunamadı.")
                }
            }
        } catch (_: Exception) {
            _uiState.update {
                it.copy(qrScanError = "Geçersiz QR kod. Beklenen JSON formatı okunamadı.")
            }
        }
    }

    fun testConnectionAndRefresh() {
        testConnectionAndRefresh(silent = false)
    }

    private fun testConnectionAndRefresh(silent: Boolean) {
        viewModelScope.launch {
            if (!networkMonitor.isOnline.value) {
                _uiState.update {
                    it.copy(
                        isTestingConnection = false,
                        connectionStatus = ConnectionStatus(
                            kind = ConnectionStateKind.OFFLINE,
                            label = "Çevrimdışı",
                            detail = "İnternet veya yerel ağ bağlantısı bekleniyor.",
                        ),
                    )
                }
                return@launch
            }

            val currentUrl = _uiState.value.baseUrl
            val currentToken = _uiState.value.bridgeToken

            if (!silent) {
                _uiState.update {
                    it.copy(
                        isTestingConnection = true,
                        connectionStatus = ConnectionStatus(
                            kind = ConnectionStateKind.CHECKING,
                            label = "Kontrol ediliyor",
                        ),
                    )
                }
            }

            val health = api.checkHealth(currentUrl, currentToken)
            _uiState.update { state ->
                val defaultProject = state.projectName.ifBlank {
                    health.healthProjects.firstOrNull().orEmpty()
                }
                state.copy(
                    isTestingConnection = false,
                    connectionStatus = health,
                    projectName = defaultProject,
                )
            }

            when (health.kind) {
                ConnectionStateKind.CONNECTED -> {
                    reconnectJob?.cancel()
                    wasConnectedPreviously = true
                    val windowsDeferred = async { loadWindowsInternal(currentUrl, currentToken) }
                    val projectsDeferred = async { loadProjectsInternal(currentUrl, currentToken) }
                    val composerDeferred = async { loadComposerStateInternal(currentUrl, currentToken) }
                    val conversationsDeferred = async {
                        loadConversationsInternal(currentUrl, currentToken, silent = silent)
                    }
                    val agentDeferred = async { refreshAgentStatusInternal(currentUrl, currentToken) }
                    val gitDeferred = async { refreshGitStatusInternal(currentUrl, currentToken) }
                    val historyDeferred = async { refreshTaskHistoryInternal(currentUrl, currentToken) }
                    windowsDeferred.await()
                    projectsDeferred.await()
                    composerDeferred.await()
                    conversationsDeferred.await()
                    agentDeferred.await()
                    gitDeferred.await()
                    historyDeferred.await()
                    startApprovalWatcher()
                }

                ConnectionStateKind.EXPIRED_SESSION -> {
                    reconnectJob?.cancel()
                    if (wasConnectedPreviously) {
                        notifications.notifyConnectionError(
                            "Oturum Süresi Doldu",
                            "Yeniden bağlanmak için PC terminalindeki yeni QR kodu okutun.",
                        )
                    }
                    wasConnectedPreviously = false
                }

                ConnectionStateKind.ERROR -> {
                    if (wasConnectedPreviously) {
                        notifications.notifyConnectionError(
                            "Bağlantı Koptu",
                            health.detail ?: "Köprü sunucusuna ulaşılamıyor.",
                        )
                        wasConnectedPreviously = false
                    }
                    scheduleReconnect()
                }

                else -> {
                    // TOKEN_REQUIRED, OFFLINE, CHECKING, RECONNECTING handled directly
                }
            }
        }
    }

    private fun startHeartbeatLoop() {
        heartbeatJob?.cancel()
        heartbeatJob = viewModelScope.launch {
            while (true) {
                delay(20_000L)
                if (!networkMonitor.isOnline.value) continue
                val snapshot = _uiState.value
                if (snapshot.connectionStatus.kind != ConnectionStateKind.CONNECTED) continue
                if (_isChatScrolling.value) {
                    _isChatScrolling.first { !it }
                }

                val health = api.checkHealth(snapshot.baseUrl, snapshot.bridgeToken)
                when (health.kind) {
                    ConnectionStateKind.CONNECTED -> {
                        _uiState.update { state ->
                            if (state.connectionStatus.kind == ConnectionStateKind.CONNECTED) {
                                state.copy(connectionStatus = health)
                            } else {
                                state
                            }
                        }
                        refreshAgentStatusInternal(
                            snapshot.baseUrl,
                            snapshot.bridgeToken,
                            snapshot.selectedWindow?.pid,
                        )
                    }

                    ConnectionStateKind.EXPIRED_SESSION -> {
                        wasConnectedPreviously = false
                        _uiState.update { it.copy(connectionStatus = health) }
                        notifications.notifyConnectionError(
                            "Oturum Süresi Doldu",
                            "Güvenlik nedeniyle oturum sonlandı. QR ile tekrar bağlanın.",
                        )
                    }

                    ConnectionStateKind.TOKEN_REQUIRED -> {
                        wasConnectedPreviously = false
                        _uiState.update { it.copy(connectionStatus = health) }
                    }

                    ConnectionStateKind.ERROR -> {
                        if (wasConnectedPreviously) {
                            notifications.notifyConnectionError(
                                "Bağlantı Koptu",
                                health.detail ?: "Köprü sunucusuna ulaşılamıyor.",
                            )
                            wasConnectedPreviously = false
                        }
                        _uiState.update { it.copy(connectionStatus = health) }
                        scheduleReconnect()
                    }

                    else -> Unit
                }
            }
        }
    }

    private fun scheduleReconnect() {
        if (reconnectJob?.isActive == true) return
        if (!networkMonitor.isOnline.value) return
        reconnectJob = viewModelScope.launch {
            var attempt = 1
            while (attempt <= 12) {
                if (!networkMonitor.isOnline.value) break
                val delayMs = ConnectionReliability.computeBackoffWithJitterMs(attempt)
                _uiState.update { state ->
                    if (state.connectionStatus.kind == ConnectionStateKind.CONNECTED ||
                        state.connectionStatus.kind == ConnectionStateKind.EXPIRED_SESSION ||
                        state.connectionStatus.kind == ConnectionStateKind.TOKEN_REQUIRED
                    ) {
                        state
                    } else {
                        state.copy(
                            connectionStatus = ConnectionStatus(
                                kind = ConnectionStateKind.RECONNECTING,
                                label = "Yeniden bağlanıyor ($attempt)",
                                detail = "${delayMs / 1000.0} sn içinde köprüye tekrar bağlanılıyor...",
                            ),
                        )
                    }
                }
                delay(delayMs)
                if (!networkMonitor.isOnline.value) break
                val snapshot = _uiState.value
                val health = api.checkHealth(snapshot.baseUrl, snapshot.bridgeToken)
                if (health.kind == ConnectionStateKind.CONNECTED) {
                    testConnectionAndRefresh(silent = true)
                    break
                }
                if (health.kind == ConnectionStateKind.EXPIRED_SESSION ||
                    health.kind == ConnectionStateKind.TOKEN_REQUIRED
                ) {
                    _uiState.update { it.copy(connectionStatus = health) }
                    break
                }
                attempt += 1
            }
        }
    }

    fun refreshWindows() {
        viewModelScope.launch {
            val state = _uiState.value
            loadWindowsInternal(state.baseUrl, state.bridgeToken)
        }
    }

    fun refreshConversations() {
        viewModelScope.launch {
            val state = _uiState.value
            loadConversationsInternal(state.baseUrl, state.bridgeToken, silent = false)
        }
    }

    fun selectConversation(conversationId: String) {
        messagesFetchJob?.cancel()
        olderMessagesJob?.cancel()

        val selectedConv = _uiState.value.conversations.firstOrNull { it.id == conversationId }
        val cached = conversationCache[conversationId]
        _uiState.update {
            it.copy(
                selectedConversationId = conversationId,
                isNewChatDraft = false,
                selectedTab = RemoteTab.CHAT,
                chatMessages = cached?.messages ?: emptyList(),
                isLoadingMessages = cached == null,
                hasMoreMessages = cached?.hasMore ?: false,
                totalMessagesCount = cached?.total ?: 0,
                isLoadingOlderMessages = false,
                messagesError = null,
                feedback = null,
            )
        }
        refreshSelectedConversationMessages(silent = cached != null)
        if (selectedConv != null) {
            switchRemoteConversationInBackground(selectedConv.id, selectedConv.title)
        }
    }

    fun refreshSelectedConversationMessages(silent: Boolean = false) {
        val state = _uiState.value
        val conversationId = state.selectedConversationId ?: return
        messagesFetchJob?.cancel()
        messagesFetchJob = viewModelScope.launch {
            loadConversationMessagesInternal(
                baseUrl = state.baseUrl,
                token = state.bridgeToken,
                conversationId = conversationId,
                silent = silent,
            )
        }
    }

    private suspend fun loadWindowsInternal(baseUrl: String, token: String) {
        _uiState.update { it.copy(isLoadingWindows = true, windowsNotice = null) }
        when (val result = api.fetchWindows(baseUrl, token)) {
            is WindowsResult.Success -> {
                val validWindows = result.windows.filter { isRealAntigravityWindow(it) }
                _uiState.update { state ->
                    val previousWindow = state.selectedWindowId?.let { prevId ->
                        state.windows.firstOrNull { it.id == prevId }
                    }
                    val preservedByPid = previousWindow?.pid?.let { prevPid ->
                        validWindows.firstOrNull { it.pid == prevPid }?.id
                    }
                    val preservedById = if (previousWindow?.pid == null) {
                        state.selectedWindowId?.takeIf { id ->
                            validWindows.any { it.id == id }
                        }
                    } else {
                        null
                    }
                    val autoSelected = preservedByPid
                        ?: preservedById
                        ?: validWindows.firstOrNull { it.isActive }?.id
                        ?: validWindows.firstOrNull()?.id

                    state.copy(
                        isLoadingWindows = false,
                        windows = validWindows,
                        selectedWindowId = autoSelected,
                        windowsEndpointAvailable = true,
                        windowsNotice = if (validWindows.isEmpty()) {
                            "Açık Antigravity penceresi bulunamadı."
                        } else {
                            null
                        },
                    )
                }
            }

            WindowsResult.EndpointUnavailable -> {
                _uiState.update {
                    it.copy(
                        isLoadingWindows = false,
                        windows = emptyList(),
                        selectedWindowId = null,
                        windowsEndpointAvailable = false,
                        windowsNotice = "Sunucuda /windows uç noktası yok; görevler /tasks kuyruğuna gönderilecek.",
                    )
                }
            }

            WindowsResult.Unauthorized -> {
                _uiState.update {
                    it.copy(
                        isLoadingWindows = false,
                        connectionStatus = ConnectionStatus(
                            kind = ConnectionStateKind.TOKEN_REQUIRED,
                            label = "Token gerekli",
                            detail = "Pencereleri listelemek için geçerli bir Köprü Tokeni girin.",
                        ),
                    )
                }
            }

            is WindowsResult.Error -> {
                _uiState.update {
                    it.copy(
                        isLoadingWindows = false,
                        windowsNotice = result.message,
                    )
                }
            }
        }
    }

    private suspend fun loadProjectsInternal(baseUrl: String, token: String) {
        when (val result = api.fetchProjects(baseUrl, token)) {
            is ProjectsResult.Success -> {
                _uiState.update { state ->
                    val currentProject = state.projectName.ifBlank {
                        result.projects.firstOrNull()?.name.orEmpty()
                    }
                    state.copy(
                        projects = result.projects,
                        projectName = currentProject,
                    )
                }
            }

            ProjectsResult.Unauthorized -> {
                _uiState.update {
                    it.copy(
                        connectionStatus = ConnectionStatus(
                            kind = ConnectionStateKind.TOKEN_REQUIRED,
                            label = "Token gerekli",
                            detail = "Projeleri okumak için Köprü Tokeni gerekiyor.",
                        ),
                    )
                }
            }

            is ProjectsResult.Error -> {
                // Keep existing healthProjects/recentProjects silently if /projects fails.
            }
        }
    }

    private suspend fun loadConversationsInternal(
        baseUrl: String,
        token: String,
        silent: Boolean,
    ) {
        if (!silent) {
            _uiState.update { it.copy(isLoadingConversations = true, conversationsError = null) }
        }
        val hasExistingConversations = _uiState.value.conversations.isNotEmpty()
        when (val result = api.fetchConversations(baseUrl, token, useEtag = hasExistingConversations)) {
            is ConversationsResult.Success -> {
                var idToLoad: String? = null
                _uiState.update { state ->
                    val preservedId = state.selectedConversationId?.takeIf { id ->
                        result.conversations.any { it.id == id }
                    }
                    val resolvedId = if (state.isNewChatDraft) {
                        null
                    } else {
                        preservedId ?: result.conversations.firstOrNull()?.id
                    }
                    if (resolvedId != null && (resolvedId != state.selectedConversationId || !silent)) {
                        idToLoad = resolvedId
                    }
                    state.copy(
                        isLoadingConversations = false,
                        conversations = result.conversations,
                        conversationsError = null,
                        selectedConversationId = resolvedId,
                    )
                }
                idToLoad?.let { targetId ->
                    val cached = conversationCache[targetId]
                    if (cached != null && _uiState.value.chatMessages.isEmpty()) {
                        _uiState.update { state ->
                            if (state.selectedConversationId == targetId) {
                                state.copy(
                                    chatMessages = cached.messages,
                                    totalMessagesCount = cached.total,
                                    hasMoreMessages = cached.hasMore,
                                    isLoadingMessages = false,
                                )
                            } else {
                                state
                            }
                        }
                    }
                    messagesFetchJob?.cancel()
                    val job = viewModelScope.launch {
                        loadConversationMessagesInternal(
                            baseUrl = baseUrl,
                            token = token,
                            conversationId = targetId,
                            silent = silent || cached != null,
                        )
                    }
                    messagesFetchJob = job
                    job.join()
                }
                val resolvedAfterLoad = _uiState.value.selectedConversationId
                prefetchTopConversationsInBackground(
                    baseUrl = baseUrl,
                    token = token,
                    conversations = result.conversations,
                    excludeId = resolvedAfterLoad,
                )
            }

            ConversationsResult.NotModified -> {
                if (!silent) {
                    _uiState.update {
                        it.copy(
                            isLoadingConversations = false,
                            conversationsError = null,
                        )
                    }
                }
            }

            ConversationsResult.Unauthorized -> {
                _uiState.update {
                    it.copy(
                        isLoadingConversations = false,
                        conversationsError = "Sohbet geçmişi için token gerekli.",
                    )
                }
            }

            is ConversationsResult.Error -> {
                _uiState.update {
                    it.copy(
                        isLoadingConversations = false,
                        conversationsError = result.message,
                    )
                }
            }
        }
    }

    private suspend fun renderMessagesOffMain(
        messages: List<ChatMessage>,
        existingById: Map<String, RenderedChatMessage>,
    ): List<RenderedChatMessage> = withContext(Dispatchers.Default) {
        val isDark = resolvedIsDark
        val result = ArrayList<RenderedChatMessage>(messages.size)
        for (i in messages.lastIndex downTo 0) {
            val msg = messages[i]
            val reused = existingById[msg.id]?.takeIf {
                it.rawText == msg.text && it.role == msg.role && it.isDarkTheme == isDark
            }
            result.add(reused ?: buildRenderedChatMessage(msg, isDark = isDark))
        }
        result
    }

    private suspend fun loadConversationMessagesInternal(
        baseUrl: String,
        token: String,
        conversationId: String,
        silent: Boolean,
    ) {
        if (!silent) {
            _uiState.update { it.copy(isLoadingMessages = true, messagesError = null) }
        }
        val preExistingList = if (_uiState.value.selectedConversationId == conversationId) {
            _uiState.value.chatMessages
        } else {
            conversationCache[conversationId]?.messages.orEmpty()
        }
        when (
            val result = api.fetchConversationMessages(
                baseUrl = baseUrl,
                token = token,
                conversationId = conversationId,
                limit = PAGE_SIZE,
                offset = 0,
                useEtag = preExistingList.isNotEmpty(),
            )
        ) {
            is ConversationMessagesResult.Success -> {
                val existingList = if (_uiState.value.selectedConversationId == conversationId) {
                    _uiState.value.chatMessages
                } else {
                    conversationCache[conversationId]?.messages.orEmpty()
                }
                val existingById = existingList.associateBy { it.id }
                val latestNewestFirst = renderMessagesOffMain(result.messages, existingById)

                if (silent && _isChatScrolling.value) {
                    _isChatScrolling.first { !it }
                }

                var cachedEntry: CachedConversation? = null
                _uiState.update { state ->
                    if (state.selectedConversationId != conversationId) {
                        state
                    } else if (silent && state.chatMessages.size > PAGE_SIZE) {
                        val seenIds = latestNewestFirst.mapTo(HashSet(latestNewestFirst.size)) { it.id }
                        val preservedOlder = state.chatMessages.filter { it.id !in seenIds }
                        val merged = latestNewestFirst + preservedOlder
                        val hasMore = merged.size < result.total
                        cachedEntry = CachedConversation(
                            messages = merged,
                            total = result.total,
                            hasMore = hasMore,
                        )
                        state.copy(
                            isLoadingMessages = false,
                            messagesError = null,
                            chatMessages = merged,
                            totalMessagesCount = result.total,
                            hasMoreMessages = hasMore,
                        )
                    } else {
                        cachedEntry = CachedConversation(
                            messages = latestNewestFirst,
                            total = result.total,
                            hasMore = result.hasMore,
                        )
                        state.copy(
                            isLoadingMessages = false,
                            messagesError = null,
                            chatMessages = latestNewestFirst,
                            totalMessagesCount = result.total,
                            hasMoreMessages = result.hasMore,
                        )
                    }
                }
                cachedEntry?.let { entry ->
                    conversationCache[conversationId] = entry
                }
                result.pendingApproval?.let { approval ->
                    _pendingApproval.value = approval
                }
            }

            ConversationMessagesResult.NotModified -> {
                if (!silent) {
                    _uiState.update { state ->
                        if (state.selectedConversationId != conversationId) {
                            state
                        } else {
                            state.copy(
                                isLoadingMessages = false,
                                messagesError = null,
                            )
                        }
                    }
                }
            }

            ConversationMessagesResult.Unauthorized -> {
                _uiState.update {
                    if (it.selectedConversationId != conversationId) {
                        it
                    } else {
                        it.copy(
                            isLoadingMessages = false,
                            messagesError = "Mesajları okumak için Köprü Tokeni gerekiyor.",
                        )
                    }
                }
            }

            ConversationMessagesResult.NotFound -> {
                conversationCache.remove(conversationId)
                _uiState.update {
                    if (it.selectedConversationId != conversationId) {
                        it
                    } else {
                        it.copy(
                            isLoadingMessages = false,
                            chatMessages = emptyList(),
                            hasMoreMessages = false,
                            totalMessagesCount = 0,
                            messagesError = "Sohbet kaydı bulunamadı.",
                        )
                    }
                }
            }

            is ConversationMessagesResult.Error -> {
                if (!silent) {
                    _uiState.update {
                        if (it.selectedConversationId != conversationId) {
                            it
                        } else {
                            it.copy(
                                isLoadingMessages = false,
                                messagesError = result.message,
                            )
                        }
                    }
                }
            }
        }
    }

    fun loadOlderMessages() {
        val snapshot = _uiState.value
        val conversationId = snapshot.selectedConversationId ?: return
        if (!snapshot.hasMoreMessages || snapshot.isLoadingOlderMessages || snapshot.isLoadingMessages) {
            return
        }

        olderMessagesJob?.cancel()
        olderMessagesJob = viewModelScope.launch {
            _uiState.update { it.copy(isLoadingOlderMessages = true) }
            val result = api.fetchConversationMessages(
                baseUrl = snapshot.baseUrl,
                token = snapshot.bridgeToken,
                conversationId = conversationId,
                limit = PAGE_SIZE,
                offset = snapshot.chatMessages.size,
                useEtag = false,
            )
            when (result) {
                is ConversationMessagesResult.Success -> {
                    val existingById = _uiState.value.chatMessages.associateBy { it.id }
                    val olderNewestFirst = renderMessagesOffMain(result.messages, existingById)
                    var updatedCache: CachedConversation? = null
                    _uiState.update { state ->
                        if (state.selectedConversationId != conversationId) {
                            state.copy(isLoadingOlderMessages = false)
                        } else {
                            val seenIds = state.chatMessages.mapTo(HashSet(state.chatMessages.size)) { it.id }
                            val uniqueOlder = olderNewestFirst.filter { it.id !in seenIds }
                            val merged = state.chatMessages + uniqueOlder
                            val hasMore = result.hasMore && merged.size < result.total
                            updatedCache = CachedConversation(
                                messages = merged,
                                total = result.total,
                                hasMore = hasMore,
                            )
                            state.copy(
                                isLoadingOlderMessages = false,
                                chatMessages = merged,
                                totalMessagesCount = result.total,
                                hasMoreMessages = hasMore,
                            )
                        }
                    }
                    updatedCache?.let { entry ->
                        conversationCache[conversationId] = entry
                    }
                }

                else -> {
                    _uiState.update { it.copy(isLoadingOlderMessages = false) }
                }
            }
        }
    }

    fun addContextItem(rawPath: String) {
        val clean = rawPath.trim()
        if (clean.isEmpty()) return
        val formatted = if (clean.startsWith("@") || clean.startsWith("/")) clean else "@$clean"
        _contextItems.update { current ->
            if (current.any { it.equals(formatted, ignoreCase = true) }) {
                current
            } else {
                current + formatted
            }
        }
    }

    fun removeContextItem(item: String) {
        _contextItems.update { current -> current.filterNot { it == item } }
    }

    fun attachLocalUri(uri: Uri, isImage: Boolean) {
        val localId = UUID.randomUUID().toString()
        val initialChip = PendingAttachmentChip(
            localId = localId,
            displayName = if (isImage) "Görsel hazırlanıyor..." else "Dosya hazırlanıyor...",
            mimeType = if (isImage) "image/jpeg" else "application/octet-stream",
            isImage = isImage,
            thumbnail = null,
            isUploading = true,
        )
        _attachments.update { it + initialChip }

        viewModelScope.launch {
            val prepared = try {
                AttachmentMediaHelper.prepareFromUri(getApplication(), uri, isImage)
            } catch (t: Throwable) {
                val msg = t.message?.takeIf { it.isNotBlank() } ?: "Dosya hazırlanamadı."
                _attachments.update { list ->
                    list.map { chip ->
                        if (chip.localId == localId) {
                            chip.copy(
                                displayName = if (isImage) "Görsel hatası" else "Dosya hatası",
                                isUploading = false,
                                error = msg,
                            )
                        } else {
                            chip
                        }
                    }
                }
                return@launch
            }

            _attachments.update { list ->
                list.map { chip ->
                    if (chip.localId == localId) {
                        chip.copy(
                            displayName = prepared.filename,
                            mimeType = prepared.mimeType,
                            isImage = prepared.isImage,
                            thumbnail = prepared.thumbnail,
                            isUploading = true,
                            error = null,
                        )
                    } else {
                        chip
                    }
                }
            }

            val state = _uiState.value
            val result = api.uploadFile(
                baseUrl = state.baseUrl,
                token = state.bridgeToken,
                filename = prepared.filename,
                mimeType = prepared.mimeType,
                dataBase64 = prepared.dataBase64,
            )

            _attachments.update { list ->
                list.map { chip ->
                    if (chip.localId != localId) {
                        chip
                    } else {
                        when (result) {
                            is UploadResult.Success -> chip.copy(
                                isUploading = false,
                                uploaded = result.attachment,
                                error = null,
                            )

                            UploadResult.Unauthorized -> chip.copy(
                                isUploading = false,
                                error = "Token gerekli",
                            )

                            is UploadResult.Error -> chip.copy(
                                isUploading = false,
                                error = result.message,
                            )
                        }
                    }
                }
            }
        }
    }

    fun removeAttachment(localId: String) {
        _attachments.update { current -> current.filterNot { it.localId == localId } }
    }

    fun insertSlashCommand(command: String) {
        val clean = command.trim()
        if (clean.isEmpty()) return
        val normalized = if (clean.startsWith("/")) clean else "/$clean"
        val current = _chatInput.value
        _chatInput.value = when {
            current.isBlank() -> "$normalized "
            current.startsWith(normalized) -> current
            else -> "$normalized $current"
        }
    }

    fun appendVoiceText(recognized: String) {
        val clean = recognized.trim()
        if (clean.isEmpty()) return
        val current = _chatInput.value
        _chatInput.value = if (current.isBlank()) {
            clean
        } else if (current.endsWith(" ") || current.endsWith("\n")) {
            "$current$clean"
        } else {
            "$current $clean"
        }
    }

    fun searchWorkspaceTree(query: String, type: String = "all") {
        val state = _uiState.value
        workspaceSearchJob?.cancel()
        workspaceSearchJob = viewModelScope.launch {
            if (query.isNotBlank()) {
                delay(180L)
            }
            _isLoadingWorkspaceTree.value = true
            when (
                val res = api.fetchWorkspaceTree(
                    baseUrl = state.baseUrl,
                    token = state.bridgeToken,
                    query = query,
                    type = type,
                    limit = 50,
                )
            ) {
                is WorkspaceTreeResult.Success -> {
                    _workspaceTreeItems.value = res.items
                }

                WorkspaceTreeResult.Unauthorized -> {
                    _workspaceTreeItems.value = emptyList()
                }

                is WorkspaceTreeResult.Error -> {
                    _workspaceTreeItems.value = emptyList()
                }
            }
            _isLoadingWorkspaceTree.value = false
        }
    }

    fun refreshComposerState() {
        val state = _uiState.value
        viewModelScope.launch {
            loadComposerStateInternal(
                baseUrl = state.baseUrl,
                token = state.bridgeToken,
                processId = state.selectedWindow?.pid,
            )
        }
    }

    fun selectModel(model: String) {
        val state = _uiState.value
        viewModelScope.launch {
            _isUpdatingComposer.value = true
            when (
                val result = api.setComposerModel(
                    baseUrl = state.baseUrl,
                    token = state.bridgeToken,
                    model = model,
                    processId = state.selectedWindow?.pid,
                )
            ) {
                is ComposerUpdateResult.Success -> {
                    _composerState.value = result.state
                    if (!result.ok && !result.error.isNullOrBlank()) {
                        _uiState.update {
                            it.copy(
                                feedback = DispatchFeedback(
                                    isSuccess = false,
                                    title = "Model Değiştirilemedi",
                                    message = result.error,
                                ),
                            )
                        }
                    }
                }

                ComposerUpdateResult.Unauthorized -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Token Gerekli (401)",
                                message = "Model değiştirmek için Köprü Tokenini kontrol edin.",
                            ),
                        )
                    }
                }

                is ComposerUpdateResult.Forbidden -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "İşlem Kısıtlı (403)",
                                message = result.message,
                            ),
                        )
                    }
                }

                is ComposerUpdateResult.Error -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Model Hatası",
                                message = result.message,
                            ),
                        )
                    }
                }
            }
            _isUpdatingComposer.value = false
        }
    }

    fun selectPermissionMode(mode: String) {
        val state = _uiState.value
        viewModelScope.launch {
            _isUpdatingComposer.value = true
            when (
                val result = api.setPermissionMode(
                    baseUrl = state.baseUrl,
                    token = state.bridgeToken,
                    mode = mode,
                    processId = state.selectedWindow?.pid,
                )
            ) {
                is ComposerUpdateResult.Success -> {
                    _composerState.value = result.state
                    if (!result.ok && !result.error.isNullOrBlank()) {
                        _uiState.update {
                            it.copy(
                                feedback = DispatchFeedback(
                                    isSuccess = false,
                                    title = "İzin Modu Değiştirilemedi",
                                    message = result.error,
                                ),
                            )
                        }
                    }
                }

                ComposerUpdateResult.Unauthorized -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Token Gerekli (401)",
                                message = "İzin modunu değiştirmek için Köprü Tokenini kontrol edin.",
                            ),
                        )
                    }
                }

                is ComposerUpdateResult.Forbidden -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Mod Kısıtlı (403)",
                                message = result.message,
                            ),
                        )
                    }
                }

                is ComposerUpdateResult.Error -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "İzin Modu Hatası",
                                message = result.message,
                            ),
                        )
                    }
                }
            }
            _isUpdatingComposer.value = false
        }
    }

    fun triggerApprovalAction(action: ApprovalAction) {
        if (_isExecutingApproval.value) return
        val state = _uiState.value
        viewModelScope.launch {
            _isExecutingApproval.value = true
            when (
                val result = api.sendApprovalAction(
                    baseUrl = state.baseUrl,
                    token = state.bridgeToken,
                    action = action,
                    processId = state.selectedWindow?.pid,
                )
            ) {
                is ApprovalActionResult.Success -> {
                    _pendingApproval.value = result.pendingApproval
                    if (!result.ok && !result.error.isNullOrBlank()) {
                        _uiState.update {
                            it.copy(
                                feedback = DispatchFeedback(
                                    isSuccess = false,
                                    title = "Onay İşlemi Başarısız",
                                    message = result.error,
                                ),
                            )
                        }
                    } else if (result.ok) {
                        refreshSelectedConversationMessages(silent = true)
                    }
                }

                ApprovalActionResult.Unauthorized -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Token Gerekli (401)",
                                message = "Onay işlemi için Köprü Tokenini kontrol edin.",
                            ),
                        )
                    }
                }

                is ApprovalActionResult.Error -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Onay Hatası",
                                message = result.message,
                            ),
                        )
                    }
                }
            }
            _isExecutingApproval.value = false
        }
    }

    private suspend fun loadComposerStateInternal(
        baseUrl: String,
        token: String,
        processId: Int? = _uiState.value.selectedWindow?.pid,
    ) {
        when (val result = api.fetchComposerState(baseUrl, token, processId)) {
            is ComposerStateResult.Success -> {
                _composerState.value = result.state
            }

            else -> {
                // Keep defaults / last confirmed composer state silently
            }
        }
    }

    private fun startApprovalWatcher() {
        approvalWatcherJob?.cancel()
        approvalWatcherJob = viewModelScope.launch {
            while (true) {
                delay(4_000L)
                if (_isChatScrolling.value) {
                    _isChatScrolling.first { !it }
                }
                val snapshot = _uiState.value
                if (snapshot.connectionStatus.kind != ConnectionStateKind.CONNECTED ||
                    snapshot.selectedTab != RemoteTab.CHAT
                ) {
                    continue
                }
                val result = api.fetchPendingApproval(
                    baseUrl = snapshot.baseUrl,
                    token = snapshot.bridgeToken,
                    processId = snapshot.selectedWindow?.pid,
                    force = false,
                )
                if (result is PendingApprovalResult.Success) {
                    _pendingApproval.value = result.pending
                    if (result.pending.hasPending) {
                        val signature = "${result.pending.title.orEmpty()}|${result.pending.commandPreview.orEmpty()}"
                        if (signature != lastNotifiedApprovalTitle) {
                            lastNotifiedApprovalTitle = signature
                            notifications.notifyPendingApproval(
                                result.pending.title ?: "Onay Bekleniyor",
                                result.pending.commandPreview,
                            )
                        }
                    } else {
                        lastNotifiedApprovalTitle = null
                    }
                }
            }
        }
    }

    fun sendChatMessage() {
        val text = _chatInput.value
        dispatchInstructionInternal(
            rawInstruction = text,
            clearChatInput = true,
            clearDispatchInput = false,
            includeContextItems = true,
        )
    }

    fun sendQuickAction(actionText: String) {
        dispatchInstructionInternal(
            rawInstruction = actionText,
            clearChatInput = false,
            clearDispatchInput = false,
            includeContextItems = false,
        )
    }

    fun sendInstruction() {
        val text = _uiState.value.instruction
        dispatchInstructionInternal(
            rawInstruction = text,
            clearChatInput = false,
            clearDispatchInput = true,
            includeContextItems = false,
        )
    }

    private fun dispatchInstructionInternal(
        rawInstruction: String,
        clearChatInput: Boolean,
        clearDispatchInput: Boolean,
        includeContextItems: Boolean = false,
    ) {
        val state = _uiState.value
        val cleanInstruction = rawInstruction.trim()
        val readyAttachments = if (includeContextItems) {
            _attachments.value.mapNotNull { it.uploaded }
        } else {
            emptyList()
        }
        val hasUploadingAttachment = includeContextItems && _attachments.value.any { it.isUploading }

        if (hasUploadingAttachment) {
            _uiState.update {
                it.copy(
                    feedback = DispatchFeedback(
                        isSuccess = false,
                        title = "Yükleme sürüyor",
                        message = "Eklenen dosya hala PC'ye yükleniyor, lütfen kısa bir süre bekleyin.",
                    ),
                )
            }
            return
        }

        if (cleanInstruction.isEmpty() && readyAttachments.isEmpty()) {
            _uiState.update {
                it.copy(
                    feedback = DispatchFeedback(
                        isSuccess = false,
                        title = "Talimat boş",
                        message = "Lütfen göndermeden önce bir talimat yazın veya dosya ekleyin.",
                    ),
                )
            }
            return
        }

        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isSending = true,
                    feedback = null,
                    scrollToBottomTrigger = it.scrollToBottomTrigger + 1,
                )
            }

            if (_uiState.value.selectedWindow == null && _uiState.value.windowsEndpointAvailable) {
                loadWindowsInternal(state.baseUrl, state.bridgeToken)
            }

            val latestState = _uiState.value
            val fallbackDefaultProject = latestState.quickProjectNames.firstOrNull().orEmpty()
            val attachedContext = if (includeContextItems) _contextItems.value else emptyList()
            val result = api.dispatchTask(
                baseUrl = latestState.baseUrl,
                token = latestState.bridgeToken,
                window = latestState.selectedWindow,
                projectName = latestState.projectName,
                instruction = cleanInstruction,
                fallbackDefaultProject = fallbackDefaultProject,
                conversationId = latestState.selectedConversation?.id,
                conversationTitle = latestState.selectedConversation?.title,
                contextItems = attachedContext,
                attachments = readyAttachments,
            )

            when (result) {
                is DispatchResult.Success -> {
                    val usedProject = state.projectName.trim()
                        .ifBlank { fallbackDefaultProject }
                        .ifBlank { "gemini-antigravity-mcp" }
                    val updatedRecent = storage.recordRecentProject(usedProject)

                    val targetLabel = result.targetWindowTitle
                        ?: if (result.usedFallback) "/tasks kuyruğu (yedek)" else "Seçili Antigravity penceresi"

                    val msg = buildString {
                        if (result.usedFallback) {
                            append("Görev /tasks kuyruğuna eklendi.")
                        } else {
                            append("Talimat pencereye iletildi.")
                        }
                        result.detailMessage?.let {
                            append("\n")
                            append(it)
                        }
                    }

                    if (clearChatInput) {
                        _chatInput.value = ""
                    }
                    if (includeContextItems && attachedContext.isNotEmpty()) {
                        _contextItems.value = emptyList()
                    }
                    if (includeContextItems && readyAttachments.isNotEmpty()) {
                        _attachments.update { current -> current.filterNot { it.uploaded != null } }
                    }
                    _uiState.update {
                        it.copy(
                            isSending = false,
                            instruction = if (clearDispatchInput) "" else it.instruction,
                            projectName = usedProject,
                            recentProjects = updatedRecent,
                            connectionStatus = if (it.connectionStatus.kind != ConnectionStateKind.CONNECTED) {
                                it.connectionStatus.copy(
                                    kind = ConnectionStateKind.CONNECTED,
                                    label = "Bağlandı",
                                )
                            } else {
                                it.connectionStatus
                            },
                            feedback = DispatchFeedback(
                                isSuccess = true,
                                title = "Gönderim Başarılı",
                                message = msg,
                                taskId = result.taskId,
                                targetWindowTitle = targetLabel,
                                workspacePath = result.workspacePath,
                            ),
                        )
                    }

                    startReplyPolling()
                }

                DispatchResult.Unauthorized -> {
                    _uiState.update {
                        it.copy(
                            isSending = false,
                            connectionStatus = ConnectionStatus(
                                kind = ConnectionStateKind.TOKEN_REQUIRED,
                                label = "Token gerekli",
                                detail = "Yetkisiz erişim (401). Lütfen Köprü Tokenini kontrol edin.",
                            ),
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Token Gerekli (401)",
                                message = "Köprü Tokeni eksik veya hatalı. Bağlantı sekmesinden tokeni güncelleyin.",
                            ),
                        )
                    }
                }

                is DispatchResult.ConversationMismatch -> {
                    pollingJob?.cancel()
                    pollingJob = null
                    _uiState.update {
                        it.copy(
                            isSending = false,
                            isPollingReplies = false,
                            pollingSecondsRemaining = 0,
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Farklı Sohbet Açık",
                                message = result.message,
                                targetWindowTitle = result.activeWindowTitle,
                            ),
                        )
                    }
                }

                is DispatchResult.Error -> {
                    _uiState.update {
                        it.copy(
                            isSending = false,
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Gönderim Hatası",
                                message = result.message,
                            ),
                        )
                    }
                }
            }
        }
    }

    private fun startReplyPolling() {
        pollingJob?.cancel()
        pollingJob = viewModelScope.launch {
            try {
                for (remaining in 30 downTo 1) {
                    _uiState.update {
                        it.copy(
                            isPollingReplies = true,
                            pollingSecondsRemaining = remaining,
                        )
                    }
                    delay(1_000L)
                    if ((30 - remaining + 1) % 3 == 0) {
                        if (_isChatScrolling.value) {
                            _isChatScrolling.first { !it }
                        }
                        val snapshot = _uiState.value
                        val activeId = snapshot.selectedConversationId
                        if (activeId != null) {
                            loadConversationMessagesInternal(
                                baseUrl = snapshot.baseUrl,
                                token = snapshot.bridgeToken,
                                conversationId = activeId,
                                silent = true,
                            )
                        } else {
                            loadConversationsInternal(
                                baseUrl = snapshot.baseUrl,
                                token = snapshot.bridgeToken,
                                silent = true,
                            )
                        }
                    }
                }
            } finally {
                _uiState.update {
                    it.copy(
                        isPollingReplies = false,
                        pollingSecondsRemaining = 0,
                    )
                }
            }
        }
    }

    private fun switchRemoteConversationInBackground(
        conversationId: String,
        conversationTitle: String,
    ) {
        switchConversationJob?.cancel()
        switchConversationJob = viewModelScope.launch {
            _uiState.update { it.copy(isSwitchingConversation = true) }
            try {
                val initial = _uiState.value
                if (initial.selectedWindow == null && initial.windowsEndpointAvailable) {
                    loadWindowsInternal(initial.baseUrl, initial.bridgeToken)
                }

                val snapshot = _uiState.value
                val targetWindow = snapshot.selectedWindow
                when (
                    val result = api.switchConversation(
                        baseUrl = snapshot.baseUrl,
                        token = snapshot.bridgeToken,
                        processId = targetWindow?.pid,
                        conversationTitle = conversationTitle,
                    )
                ) {
                    is SwitchConversationResult.Success -> {
                        applyActiveWindowTitleUpdate(
                            conversationId = conversationId,
                            activeWindowTitle = result.activeWindowTitle,
                            processId = result.processId,
                        )
                    }

                    is SwitchConversationResult.Error -> {
                        applyActiveWindowTitleUpdate(
                            conversationId = conversationId,
                            activeWindowTitle = result.activeWindowTitle,
                            processId = result.processId,
                        )
                    }

                    SwitchConversationResult.EndpointUnavailable,
                    SwitchConversationResult.Unauthorized -> {
                        // Silently ignore on older bridge servers or unauthorized states
                    }
                }
            } finally {
                _uiState.update { state ->
                    if (state.selectedConversationId == conversationId) {
                        state.copy(isSwitchingConversation = false)
                    } else {
                        state
                    }
                }
            }
        }
    }

    private fun applyActiveWindowTitleUpdate(
        conversationId: String,
        activeWindowTitle: String?,
        processId: Int?,
    ) {
        val cleanTitle = activeWindowTitle
            ?.trim()
            ?.takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
            ?: return
        _uiState.update { state ->
            if (state.selectedConversationId != conversationId) {
                return@update state
            }

            val existingIdx = when {
                processId != null -> state.windows.indexOfFirst { it.pid == processId }
                state.selectedWindowId != null -> state.windows.indexOfFirst { it.id == state.selectedWindowId }
                else -> -1
            }

            if (existingIdx >= 0) {
                val updated = state.windows.toMutableList()
                val existing = updated[existingIdx]
                val existingTitle = existing.title.trim()
                val keepSpecificTitle = cleanTitle.equals("Antigravity", ignoreCase = true) &&
                    existingTitle.isNotEmpty() &&
                    !existingTitle.equals("Antigravity", ignoreCase = true) &&
                    !existingTitle.equals("null", ignoreCase = true)
                val finalTitle = if (keepSpecificTitle) existingTitle else cleanTitle
                updated[existingIdx] = existing.copy(title = finalTitle, isActive = true)
                state.copy(
                    windows = updated,
                    selectedWindowId = existing.id,
                )
            } else if (processId != null && processId > 0) {
                val created = AntigravityWindow(
                    id = processId.toString(),
                    title = cleanTitle,
                    pid = processId,
                    processName = "Antigravity",
                    isActive = true,
                )
                state.copy(
                    windows = listOf(created) + state.windows,
                    selectedWindowId = created.id,
                )
            } else {
                state
            }
        }
    }

    private fun prefetchTopConversationsInBackground(
        baseUrl: String,
        token: String,
        conversations: List<ConversationSummary>,
        excludeId: String?,
    ) {
        val candidates = conversations
            .asSequence()
            .filter { it.id != excludeId && !conversationCache.containsKey(it.id) }
            .take(PREFETCH_CONVERSATION_COUNT)
            .toList()
        if (candidates.isEmpty()) return

        prefetchJob?.cancel()
        prefetchJob = viewModelScope.launch {
            for (conv in candidates) {
                if (_isChatScrolling.value) {
                    _isChatScrolling.first { !it }
                }
                if (conversationCache.containsKey(conv.id)) {
                    continue
                }
                val result = api.fetchConversationMessages(
                    baseUrl = baseUrl,
                    token = token,
                    conversationId = conv.id,
                    limit = PAGE_SIZE,
                    offset = 0,
                    useEtag = false,
                )
                if (result is ConversationMessagesResult.Success) {
                    val rendered = renderMessagesOffMain(result.messages, emptyMap())
                    if (!conversationCache.containsKey(conv.id)) {
                        conversationCache[conv.id] = CachedConversation(
                            messages = rendered,
                            total = result.total,
                            hasMore = result.hasMore,
                        )
                    }
                }
                delay(120L)
            }
        }
    }

    fun setBiometricEnabled(enabled: Boolean) {
        storage.biometricEnabled = enabled
        _biometricEnabled.value = enabled
    }

    fun showSecurityBlockedFeedback(title: String, message: String) {
        _uiState.update {
            it.copy(
                feedback = DispatchFeedback(
                    isSuccess = false,
                    title = title,
                    message = message,
                ),
            )
        }
    }

    fun stopGeneration() {
        val state = _uiState.value
        if (state.connectionStatus.kind != ConnectionStateKind.CONNECTED) return
        viewModelScope.launch {
            _isStoppingGeneration.value = true
            when (
                val result = api.stopGeneration(
                    baseUrl = state.baseUrl,
                    token = state.bridgeToken,
                    processId = state.selectedWindow?.pid,
                )
            ) {
                is StopGenerationResult.Success -> {
                    _uiState.update {
                        it.copy(
                            isPollingReplies = false,
                            pollingSecondsRemaining = 0,
                            feedback = DispatchFeedback(
                                isSuccess = result.ok,
                                title = if (result.ok) "Üretim Durduruldu" else "Durdurulamadı",
                                message = result.error ?: "Aktif yanıt durdurma komutu gönderildi.",
                            ),
                        )
                    }
                    refreshAgentStatusInternal(state.baseUrl, state.bridgeToken, state.selectedWindow?.pid)
                }

                StopGenerationResult.Unauthorized -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Yetkisiz İstek (401)",
                                message = "Üretimi durdurmak için tokeni doğrulayın.",
                            ),
                        )
                    }
                }

                is StopGenerationResult.Error -> {
                    _uiState.update {
                        it.copy(
                            feedback = DispatchFeedback(
                                isSuccess = false,
                                title = "Durdurma Hatası",
                                message = result.message,
                            ),
                        )
                    }
                }
            }
            _isStoppingGeneration.value = false
        }
    }

    fun refreshAgentStatus() {
        val state = _uiState.value
        viewModelScope.launch {
            refreshAgentStatusInternal(state.baseUrl, state.bridgeToken, state.selectedWindow?.pid)
        }
    }

    private suspend fun refreshAgentStatusInternal(
        baseUrl: String,
        token: String,
        processId: Int? = _uiState.value.selectedWindow?.pid,
    ) {
        val result = api.fetchAgentStatus(baseUrl, token, processId)
        if (result is AgentStatusResult.Success) {
            val next = result.status
            if ((lastKnownAgentState == "working" || lastKnownAgentState == "waiting_approval") &&
                next.state == "completed"
            ) {
                notifications.notifyTaskCompleted(
                    next.latestTaskTitle ?: next.activeConversationTitle ?: "Ajan görevi tamamlandı",
                )
            }
            lastKnownAgentState = next.state
            _agentStatus.value = next
        }
    }

    fun refreshGitStatus() {
        val state = _uiState.value
        viewModelScope.launch {
            refreshGitStatusInternal(state.baseUrl, state.bridgeToken)
        }
    }

    private suspend fun refreshGitStatusInternal(baseUrl: String, token: String) {
        _isLoadingGit.value = true
        val result = api.fetchGitStatus(baseUrl, token)
        if (result is GitStatusResult.Success) {
            _gitStatus.value = result.info
        }
        _isLoadingGit.value = false
    }

    fun loadGitDiff(filePath: String? = null) {
        val state = _uiState.value
        viewModelScope.launch {
            _isLoadingGit.value = true
            when (val result = api.fetchGitDiff(state.baseUrl, state.bridgeToken, filePath)) {
                is GitDiffResult.Success -> _gitDiff.value = result.info
                GitDiffResult.Unauthorized -> _gitDiff.value = GitDiffInfo(diff = "Yetkilendirme hatası (401).")
                is GitDiffResult.Error -> _gitDiff.value = GitDiffInfo(diff = result.message)
            }
            _isLoadingGit.value = false
        }
    }

    fun clearGitDiff() {
        _gitDiff.value = null
    }

    fun refreshTaskHistory() {
        val state = _uiState.value
        viewModelScope.launch {
            refreshTaskHistoryInternal(state.baseUrl, state.bridgeToken)
        }
    }

    private suspend fun refreshTaskHistoryInternal(baseUrl: String, token: String) {
        val result = api.fetchTaskHistory(baseUrl, token)
        if (result is TaskHistoryResult.Success) {
            _taskHistory.value = result.tasks
        }
    }

    fun refreshSessions() {
        val state = _uiState.value
        viewModelScope.launch {
            when (val result = api.fetchSessions(state.baseUrl, state.bridgeToken)) {
                is SessionsResult.Success -> {
                    _sessions.value = result.sessions
                    _currentSessionId.value = result.currentSessionId
                }

                else -> Unit
            }
        }
    }

    fun revokeSession(sessionId: String) {
        val state = _uiState.value
        viewModelScope.launch {
            when (val result = api.revokeSession(state.baseUrl, state.bridgeToken, sessionId)) {
                is SessionsResult.Success -> {
                    _sessions.value = result.sessions
                    if (sessionId == _currentSessionId.value) {
                        testConnectionAndRefresh()
                    }
                }

                SessionsResult.Unauthorized -> {
                    showSecurityBlockedFeedback("Yetkisiz İstek (401)", "Oturum iptal edilemedi.")
                }

                is SessionsResult.Error -> {
                    showSecurityBlockedFeedback("Oturum İptal Hatası", result.message)
                }
            }
        }
    }

    fun refreshBridgeLogs() {
        val state = _uiState.value
        viewModelScope.launch {
            val result = api.fetchBridgeLogs(state.baseUrl, state.bridgeToken)
            if (result is BridgeLogsResult.Success) {
                _bridgeLogs.value = result.entries
            }
        }
    }

    private fun isRealAntigravityWindow(window: AntigravityWindow): Boolean {
        val rawProcess = window.processName?.trim()?.lowercase()?.removeSuffix(".exe").orEmpty()
        if (rawProcess.isNotEmpty()) {
            if (rawProcess in EXCLUDED_PROCESS_NAMES) {
                return false
            }
            return rawProcess == "antigravity"
        }
        return true
    }

    companion object {
        private const val PAGE_SIZE = 25
        private const val MAX_CACHED_CONVERSATIONS = 8
        private const val PREFETCH_CONVERSATION_COUNT = 3
        private val EXCLUDED_PROCESS_NAMES = setOf(
            "studio64",
            "idea64",
            "code",
            "chrome",
            "msedge",
            "msedgewebview2",
            "firefox",
            "brave",
            "opera",
            "devenv",
            "rider64",
            "webstorm64",
            "pycharm64",
        )
    }
}
