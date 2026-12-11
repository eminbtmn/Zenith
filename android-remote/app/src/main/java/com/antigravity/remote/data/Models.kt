package com.antigravity.remote.data

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.ImageBitmap

enum class ConnectionStateKind {
    CHECKING,
    CONNECTED,
    TOKEN_REQUIRED,
    ERROR,
}

@Immutable
data class ConnectionStatus(
    val kind: ConnectionStateKind,
    val label: String,
    val detail: String? = null,
    val workspacePath: String? = null,
    val healthProjects: List<String> = emptyList(),
)

@Immutable
data class AntigravityWindow(
    val id: String,
    val title: String,
    val pid: Int? = null,
    val processName: String? = null,
    val isActive: Boolean = false,
)

@Immutable
data class BridgeProject(
    val name: String,
    val path: String? = null,
    val source: String? = null,
)

sealed interface WindowsResult {
    data class Success(val windows: List<AntigravityWindow>) : WindowsResult
    data object EndpointUnavailable : WindowsResult
    data object Unauthorized : WindowsResult
    data class Error(val message: String) : WindowsResult
}

sealed interface ProjectsResult {
    data class Success(val projects: List<BridgeProject>) : ProjectsResult
    data object Unauthorized : ProjectsResult
    data class Error(val message: String) : ProjectsResult
}

sealed interface DispatchResult {
    data class Success(
        val taskId: String,
        val targetWindowTitle: String?,
        val workspacePath: String?,
        val usedFallback: Boolean,
        val detailMessage: String? = null,
    ) : DispatchResult

    data object Unauthorized : DispatchResult
    data class ConversationMismatch(
        val message: String,
        val activeWindowTitle: String? = null,
    ) : DispatchResult

    data class Error(val message: String) : DispatchResult
}

@Immutable
data class ConversationSummary(
    val id: String,
    val title: String,
    val updatedAt: String,
    val messageCount: Int,
)

@Immutable
data class ChatMessage(
    val id: String,
    val role: String,
    val text: String,
    val timestamp: String? = null,
)

sealed interface ConversationsResult {
    data class Success(val conversations: List<ConversationSummary>) : ConversationsResult
    data object NotModified : ConversationsResult
    data object Unauthorized : ConversationsResult
    data class Error(val message: String) : ConversationsResult
}

sealed interface ConversationMessagesResult {
    data class Success(
        val id: String,
        val messages: List<ChatMessage>,
        val total: Int,
        val hasMore: Boolean,
        val pendingApproval: PendingApproval? = null,
    ) : ConversationMessagesResult

    data object NotModified : ConversationMessagesResult
    data object Unauthorized : ConversationMessagesResult
    data object NotFound : ConversationMessagesResult
    data class Error(val message: String) : ConversationMessagesResult
}

@Immutable
data class ApprovalAction(
    val id: String,
    val label: String,
    val style: String,
)

@Immutable
data class PendingApproval(
    val hasPending: Boolean = false,
    val title: String? = null,
    val commandPreview: String? = null,
    val actions: List<ApprovalAction> = emptyList(),
)

@Immutable
data class ComposerState(
    val currentModel: String = "Gemini 4 Neon High",
    val availableModels: List<String> = DEFAULT_MODELS,
    val permissionMode: String = "Default",
    val availableModes: List<String> = DEFAULT_PERMISSION_MODES,
    val detectedFromWindow: Boolean = false,
) {
    companion object {
        val DEFAULT_MODELS = listOf(
            "Gemini 4 Neon High",
            "Gemini 4 Neon Flash",
            "Gemini 3.1 Pro",
            "Claude Sonnet 4.5",
            "GPT-5",
        )
        val DEFAULT_PERMISSION_MODES = listOf(
            "Request Review",
            "Default",
            "Auto",
            "Turbo",
        )
    }
}

@Immutable
data class WorkspaceTreeItem(
    val path: String,
    val name: String,
    val type: String,
)

sealed interface PendingApprovalResult {
    data class Success(val pending: PendingApproval) : PendingApprovalResult
    data object Unauthorized : PendingApprovalResult
    data class Error(val message: String) : PendingApprovalResult
}

sealed interface ApprovalActionResult {
    data class Success(
        val ok: Boolean,
        val clickedLabel: String?,
        val pendingApproval: PendingApproval,
        val error: String? = null,
    ) : ApprovalActionResult

    data object Unauthorized : ApprovalActionResult
    data class Error(val message: String) : ApprovalActionResult
}

sealed interface ComposerStateResult {
    data class Success(val state: ComposerState) : ComposerStateResult
    data object Unauthorized : ComposerStateResult
    data class Error(val message: String) : ComposerStateResult
}

sealed interface ComposerUpdateResult {
    data class Success(
        val ok: Boolean,
        val state: ComposerState,
        val error: String? = null,
    ) : ComposerUpdateResult

    data class Forbidden(val message: String) : ComposerUpdateResult
    data object Unauthorized : ComposerUpdateResult
    data class Error(val message: String) : ComposerUpdateResult
}

sealed interface PairExchangeResult {
    data class Success(
        val token: String,
        val expiresAt: String? = null,
    ) : PairExchangeResult

    data class RateLimited(
        val retryAfterSeconds: Int,
        val message: String,
    ) : PairExchangeResult

    data class Error(val message: String) : PairExchangeResult
}

sealed interface WorkspaceTreeResult {
    data class Success(
        val items: List<WorkspaceTreeItem>,
        val truncated: Boolean,
    ) : WorkspaceTreeResult

    data object Unauthorized : WorkspaceTreeResult
    data class Error(val message: String) : WorkspaceTreeResult
}

sealed interface SwitchConversationResult {
    data class Success(
        val activeWindowTitle: String?,
        val processId: Int? = null,
        val switched: Boolean = true,
    ) : SwitchConversationResult

    data object EndpointUnavailable : SwitchConversationResult
    data object Unauthorized : SwitchConversationResult
    data class Error(
        val message: String,
        val activeWindowTitle: String? = null,
        val processId: Int? = null,
    ) : SwitchConversationResult
}

@Immutable
data class UploadedAttachment(
    val id: String,
    val path: String,
    val relativePath: String,
    val filename: String,
    val mimeType: String,
)

@Immutable
data class PendingAttachmentChip(
    val localId: String,
    val displayName: String,
    val mimeType: String,
    val isImage: Boolean,
    val thumbnail: ImageBitmap? = null,
    val isUploading: Boolean = true,
    val uploaded: UploadedAttachment? = null,
    val error: String? = null,
)

sealed interface UploadResult {
    data class Success(val attachment: UploadedAttachment) : UploadResult
    data object Unauthorized : UploadResult
    data class Error(val message: String) : UploadResult
}
