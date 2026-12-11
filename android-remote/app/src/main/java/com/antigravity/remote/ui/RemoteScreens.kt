package com.antigravity.remote.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListPrefetchStrategy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.DesktopWindows
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Forum
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.LightMode
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.antigravity.remote.R
import com.antigravity.remote.data.AntigravityWindow
import com.antigravity.remote.data.ApprovalAction
import com.antigravity.remote.data.ComposerState
import com.antigravity.remote.data.ConnectionStateKind
import com.antigravity.remote.data.ConnectionStatus
import com.antigravity.remote.data.ConversationSummary
import com.antigravity.remote.data.PendingApproval
import com.antigravity.remote.data.PendingAttachmentChip
import com.antigravity.remote.data.SettingsStorage
import com.antigravity.remote.data.WorkspaceTreeItem
import com.antigravity.remote.ui.theme.AppThemeMode
import com.antigravity.remote.ui.theme.CleanLightPalette
import com.antigravity.remote.ui.theme.ObsidianDarkPalette
import com.antigravity.remote.ui.theme.ZenithTheme
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val QUICK_ACTIONS = listOf(
    "Devam et",
    "Onayla",
    "Durdur",
    "Son durumu özetle",
)

private val UserCardShape = RoundedCornerShape(14.dp)
private val UserHeaderShape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp)
private val UserFooterShape = RoundedCornerShape(bottomStart = 14.dp, bottomEnd = 14.dp)
private val ComposerShape = RoundedCornerShape(16.dp)
private val DrawerPillShape = RoundedCornerShape(8.dp)
private val ExpandToggleShape = RoundedCornerShape(8.dp)
private val CopyButtonShape = RoundedCornerShape(6.dp)
private val CardShape10 = RoundedCornerShape(10.dp)
private val CardShape12 = RoundedCornerShape(12.dp)
private val CardShape14 = RoundedCornerShape(14.dp)

private val DarkHairlineBorder = BorderStroke(1.dp, ObsidianDarkPalette.border)
private val LightHairlineBorder = BorderStroke(1.dp, CleanLightPalette.border)
private val DarkActiveBorder = BorderStroke(1.dp, ObsidianDarkPalette.borderActive)
private val LightActiveBorder = BorderStroke(1.dp, CleanLightPalette.borderActive)

private val FillMaxWidthModifier = Modifier.fillMaxWidth()
private val ChatContentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp)
private val MessageOuterVerticalPadding = Modifier
    .fillMaxWidth()
    .padding(vertical = 8.dp)
private val ExpandedUserHeaderOuterModifier = Modifier
    .fillMaxWidth()
    .padding(top = 8.dp)
private val ExpandedUserFooterOuterModifier = Modifier
    .fillMaxWidth()
    .padding(bottom = 8.dp)
private val ExpandedAssistantHeaderSpacer = Modifier
    .fillMaxWidth()
    .height(8.dp)
private val ExpandedAssistantFooterOuterModifier = Modifier
    .fillMaxWidth()
    .padding(top = 4.dp, bottom = 10.dp)
private val ExpandedAssistantSliceModifier = Modifier
    .fillMaxWidth()
    .padding(vertical = 4.dp)
private val UserCardMaxWidthModifier = Modifier.widthIn(max = 316.dp)
private val UserCardInnerModifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp)
private val ExpandedUserInnerHeaderModifier = Modifier
    .fillMaxWidth()
    .padding(start = 14.dp, end = 14.dp, top = 11.dp, bottom = 4.dp)
private val ExpandedUserInnerSliceModifier = Modifier
    .fillMaxWidth()
    .padding(horizontal = 14.dp, vertical = 4.dp)
private val ExpandedUserInnerFooterModifier = Modifier
    .fillMaxWidth()
    .padding(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 11.dp)
private val BlockSpacing = Arrangement.spacedBy(8.dp)
private val MetaActionSpacing = Arrangement.spacedBy(10.dp)
private val CopyRowModifier = Modifier
    .clip(CopyButtonShape)
    .padding(horizontal = 4.dp, vertical = 3.dp)
private val CopyRowArrangement = Arrangement.spacedBy(4.dp)
private val CopyIconModifier = Modifier.size(13.dp)
private val ExpandTogglePaddingModifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)

private val QuickActionChipRowPadding = Modifier
    .fillMaxWidth()
    .padding(horizontal = 12.dp, vertical = 6.dp)
private val QuickActionChipSpacing = Arrangement.spacedBy(8.dp)
private val QuickActionTextModifier = Modifier.padding(horizontal = 11.dp, vertical = 5.dp)
private val ComposerContainerPadding = Modifier
    .fillMaxWidth()
    .padding(start = 12.dp, end = 12.dp, bottom = 10.dp, top = 2.dp)
private val ComposerInnerPadding = Modifier
    .fillMaxWidth()
    .padding(start = 14.dp, end = 8.dp, top = 10.dp, bottom = 8.dp)
private val SendCircleModifier = Modifier.size(36.dp)
private val ScrollToBottomButtonPadding = Modifier
    .padding(end = 16.dp, bottom = 14.dp)
    .size(38.dp)

private val DarkUserHeaderBoxModifier = UserCardMaxWidthModifier
    .clip(UserHeaderShape)
    .background(ObsidianDarkPalette.surfaceElevated)
    .expandedSliceBorder(
        borderColor = ObsidianDarkPalette.border,
        cornerDp = 14.dp,
        isHeader = true,
    )
private val LightUserHeaderBoxModifier = UserCardMaxWidthModifier
    .clip(UserHeaderShape)
    .background(CleanLightPalette.surfaceElevated)
    .expandedSliceBorder(
        borderColor = CleanLightPalette.border,
        cornerDp = 14.dp,
        isHeader = true,
    )
private val DarkUserSliceBoxModifier = UserCardMaxWidthModifier
    .background(ObsidianDarkPalette.surfaceElevated)
    .expandedSliceBorder(borderColor = ObsidianDarkPalette.border)
private val LightUserSliceBoxModifier = UserCardMaxWidthModifier
    .background(CleanLightPalette.surfaceElevated)
    .expandedSliceBorder(borderColor = CleanLightPalette.border)
private val DarkUserFooterBoxModifier = UserCardMaxWidthModifier
    .clip(UserFooterShape)
    .background(ObsidianDarkPalette.surfaceElevated)
    .expandedSliceBorder(
        borderColor = ObsidianDarkPalette.border,
        cornerDp = 14.dp,
        isFooter = true,
    )
private val LightUserFooterBoxModifier = UserCardMaxWidthModifier
    .clip(UserFooterShape)
    .background(CleanLightPalette.surfaceElevated)
    .expandedSliceBorder(
        borderColor = CleanLightPalette.border,
        cornerDp = 14.dp,
        isFooter = true,
    )

private val CONVERSATION_SHORT_DATE_FORMATTER: DateTimeFormatter =
    DateTimeFormatter.ofPattern("dd.MM", Locale.getDefault())

private fun Modifier.expandedSliceBorder(
    borderColor: Color,
    cornerDp: Dp = 0.dp,
    isHeader: Boolean = false,
    isFooter: Boolean = false,
): Modifier = this.drawWithCache {
    val strokePx = 1.dp.toPx()
    val halfStroke = strokePx / 2f
    val stroke = Stroke(width = strokePx)

    if (!isHeader && !isFooter) {
        onDrawBehind {
            drawLine(
                color = borderColor,
                start = Offset(halfStroke, 0f),
                end = Offset(halfStroke, size.height),
                strokeWidth = strokePx,
            )
            drawLine(
                color = borderColor,
                start = Offset(size.width - halfStroke, 0f),
                end = Offset(size.width - halfStroke, size.height),
                strokeWidth = strokePx,
            )
        }
    } else {
        val padPx = 24.dp.toPx()
        val radius = CornerRadius(cornerDp.toPx())
        val topLeft = if (isHeader) radius else CornerRadius.Zero
        val topRight = if (isHeader) radius else CornerRadius.Zero
        val bottomLeft = if (isFooter) radius else CornerRadius.Zero
        val bottomRight = if (isFooter) radius else CornerRadius.Zero
        val path = Path().apply {
            addRoundRect(
                RoundRect(
                    left = halfStroke,
                    top = if (isHeader) halfStroke else -padPx,
                    right = size.width - halfStroke,
                    bottom = if (isFooter) size.height - halfStroke else size.height + padPx,
                    topLeftCornerRadius = topLeft,
                    topRightCornerRadius = topRight,
                    bottomRightCornerRadius = bottomRight,
                    bottomLeftCornerRadius = bottomLeft,
                ),
            )
        }
        onDrawBehind {
            drawPath(
                path = path,
                color = borderColor,
                style = stroke,
            )
        }
    }
}

private fun chatMessageContentType(message: RenderedChatMessage): Any = when {
    message.isUser -> "user"
    message.hasCodeBlock -> "code"
    else -> "assistant"
}

private fun expandedBlockContentType(isUser: Boolean, block: RenderedBlock): String {
    val rolePrefix = if (isUser) "user" else "assistant"
    val blockKind = when (block) {
        is RenderedBlock.CodeBlock -> "code"
        is RenderedBlock.Heading -> "heading"
        is RenderedBlock.BulletItem -> "bullet"
        is RenderedBlock.QuoteBlock -> "quote"
        RenderedBlock.Divider -> "divider"
        is RenderedBlock.Paragraph -> "paragraph"
    }
    return "${rolePrefix}_slice_$blockKind"
}

@Composable
fun AntigravityRemoteApp(viewModel: RemoteViewModel) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val themeMode by viewModel.themeMode.collectAsStateWithLifecycle()
    val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val colors = ZenithTheme.colors

    val isRefreshing = when (state.selectedTab) {
        RemoteTab.CHAT -> state.isLoadingMessages || state.isLoadingConversations || state.isSwitchingConversation
        RemoteTab.DISPATCH -> state.isLoadingWindows
        RemoteTab.CONNECTION -> state.isTestingConnection
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ConversationDrawerSheet(
                conversations = state.conversations,
                selectedConversationId = state.selectedConversationId,
                isNewChatDraft = state.isNewChatDraft,
                isLoading = state.isLoadingConversations,
                error = state.conversationsError,
                onStartNewChat = {
                    viewModel.startNewChatDraft()
                    scope.launch { drawerState.close() }
                },
                onRefresh = viewModel::refreshConversations,
                onSelectConversation = { id ->
                    viewModel.selectConversation(id)
                    scope.launch { drawerState.close() }
                },
                onToggleTheme = { viewModel.toggleLightDark(colors.isDark) },
                onClose = { scope.launch { drawerState.close() } },
            )
        },
    ) {
        Scaffold(
            containerColor = colors.background,
            topBar = {
                ZenithTopBar(
                    conversationTitle = when {
                        state.isNewChatDraft -> "Yeni Sohbet"
                        else -> state.selectedConversation?.title ?: "Sohbet seçin"
                    },
                    targetWindowTitle = state.selectedWindow?.title,
                    connectionKind = state.connectionStatus.kind,
                    isRefreshing = isRefreshing,
                    onOpenDrawer = { scope.launch { drawerState.open() } },
                    onOpenWindows = { viewModel.selectTab(RemoteTab.DISPATCH) },
                    onOpenConnection = { viewModel.selectTab(RemoteTab.CONNECTION) },
                    onRefresh = {
                        when (state.selectedTab) {
                            RemoteTab.CHAT -> {
                                if (state.selectedConversationId != null) {
                                    viewModel.refreshSelectedConversationMessages(silent = false)
                                } else {
                                    viewModel.refreshConversations()
                                }
                            }
                            RemoteTab.DISPATCH -> viewModel.refreshWindows()
                            RemoteTab.CONNECTION -> viewModel.testConnectionAndRefresh()
                        }
                    },
                )
            },
            bottomBar = {
                ZenithBottomBar(
                    selectedTab = state.selectedTab,
                    onSelectTab = viewModel::selectTab,
                )
            },
        ) { innerPadding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
            ) {
                when (state.selectedTab) {
                    RemoteTab.CHAT -> ChatScreen(
                        state = state,
                        chatInputFlow = viewModel.chatInput,
                        contextItemsFlow = viewModel.contextItems,
                        attachmentsFlow = viewModel.attachments,
                        composerStateFlow = viewModel.composerState,
                        isUpdatingComposerFlow = viewModel.isUpdatingComposer,
                        workspaceTreeItemsFlow = viewModel.workspaceTreeItems,
                        isLoadingWorkspaceTreeFlow = viewModel.isLoadingWorkspaceTree,
                        pendingApprovalFlow = viewModel.pendingApproval,
                        isExecutingApprovalFlow = viewModel.isExecutingApproval,
                        onOpenConnection = { viewModel.selectTab(RemoteTab.CONNECTION) },
                        onSelectConversation = viewModel::selectConversation,
                        onLoadOlderMessages = viewModel::loadOlderMessages,
                        onScrollStateChanged = viewModel::onChatScrollStateChanged,
                        onChatInputChange = viewModel::onChatInputChange,
                        onSendChatMessage = viewModel::sendChatMessage,
                        onQuickAction = viewModel::sendQuickAction,
                        onDismissFeedback = viewModel::clearFeedback,
                        onApprovalAction = viewModel::triggerApprovalAction,
                        onRemoveContextItem = viewModel::removeContextItem,
                        onAddContextItem = viewModel::addContextItem,
                        onInsertSlashCommand = viewModel::insertSlashCommand,
                        onSearchWorkspaceTree = viewModel::searchWorkspaceTree,
                        onSelectModel = viewModel::selectModel,
                        onSelectPermissionMode = viewModel::selectPermissionMode,
                        onRefreshComposerState = viewModel::refreshComposerState,
                        onVoiceResult = viewModel::appendVoiceText,
                        onAttachLocalUri = viewModel::attachLocalUri,
                        onRemoveAttachment = viewModel::removeAttachment,
                    )

                    RemoteTab.DISPATCH -> DispatchScreen(
                        state = state,
                        onOpenConnection = { viewModel.selectTab(RemoteTab.CONNECTION) },
                        onRefreshWindows = viewModel::refreshWindows,
                        onSelectWindow = viewModel::selectWindow,
                        onSelectProjectChip = viewModel::selectProjectChip,
                        onProjectNameChange = viewModel::onProjectNameChange,
                        onInstructionChange = viewModel::onInstructionChange,
                        onSend = viewModel::sendInstruction,
                        onDismissFeedback = viewModel::clearFeedback,
                    )

                    RemoteTab.CONNECTION -> ConnectionScreen(
                        state = state,
                        themeMode = themeMode,
                        onSelectThemeMode = viewModel::setThemeMode,
                        onBaseUrlChange = viewModel::onBaseUrlChange,
                        onResetDefaultUrl = viewModel::resetDefaultBaseUrl,
                        onBridgeTokenChange = viewModel::onBridgeTokenChange,
                        onToggleTokenVisibility = viewModel::toggleTokenVisibility,
                        onTestConnection = viewModel::testConnectionAndRefresh,
                        onQrScanned = viewModel::handleQrScanPayload,
                        onQrScanError = viewModel::onQrScanError,
                        onDismissQrError = viewModel::clearQrScanError,
                    )
                }
            }
        }
    }
}

@Composable
private fun ZenithLogoImage(
    modifier: Modifier,
) {
    val colors = ZenithTheme.colors
    Image(
        painter = painterResource(id = R.drawable.zenith_logo),
        contentDescription = "Zenith",
        colorFilter = if (!colors.isDark) ColorFilter.tint(colors.textPrimary) else null,
        modifier = modifier,
    )
}

@Composable
private fun ZenithTopBar(
    conversationTitle: String,
    targetWindowTitle: String?,
    connectionKind: ConnectionStateKind,
    isRefreshing: Boolean,
    onOpenDrawer: () -> Unit,
    onOpenWindows: () -> Unit,
    onOpenConnection: () -> Unit,
    onRefresh: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val dotColor = when (connectionKind) {
        ConnectionStateKind.CONNECTED -> colors.statusConnected
        ConnectionStateKind.TOKEN_REQUIRED -> colors.statusWarning
        ConnectionStateKind.ERROR -> colors.statusError
        ConnectionStateKind.CHECKING -> colors.textMuted
    }

    Surface(
        color = colors.background,
        modifier = FillMaxWidthModifier,
    ) {
        Column(modifier = Modifier.statusBarsPadding()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                IconButton(
                    onClick = onOpenDrawer,
                    modifier = Modifier.size(38.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Menu,
                        contentDescription = "Sohbet Geçmişi",
                        tint = colors.textPrimary,
                        modifier = Modifier.size(20.dp),
                    )
                }

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(1.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        ZenithLogoImage(modifier = Modifier.size(18.dp))
                        Text(
                            text = "Zenith",
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 15.sp,
                            color = colors.textPrimary,
                            maxLines = 1,
                        )
                    }
                    Text(
                        text = conversationTitle,
                        fontSize = 11.sp,
                        lineHeight = 13.sp,
                        color = colors.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = FillMaxWidthModifier
                            .clip(RoundedCornerShape(4.dp))
                            .clickable(onClick = onOpenDrawer),
                    )
                    Text(
                        text = targetWindowTitle ?: "Hedef pencere seç",
                        fontSize = 11.sp,
                        lineHeight = 13.sp,
                        color = if (targetWindowTitle != null) colors.textMuted else colors.statusWarning,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = FillMaxWidthModifier
                            .clip(RoundedCornerShape(4.dp))
                            .clickable(onClick = onOpenWindows),
                    )
                }

                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .clickable(onClick = onOpenConnection),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(dotColor),
                    )
                }

                IconButton(
                    onClick = onRefresh,
                    enabled = !isRefreshing,
                    modifier = Modifier.size(36.dp),
                ) {
                    if (isRefreshing) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(15.dp),
                            strokeWidth = 2.dp,
                            color = colors.textMuted,
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = "Yenile",
                            tint = colors.textMuted,
                            modifier = Modifier.size(19.dp),
                        )
                    }
                }
            }

            HorizontalDivider(color = colors.border, thickness = 1.dp)
        }
    }
}

@Composable
private fun ZenithBottomBar(
    selectedTab: RemoteTab,
    onSelectTab: (RemoteTab) -> Unit,
) {
    val colors = ZenithTheme.colors
    Surface(
        color = colors.background,
        modifier = FillMaxWidthModifier,
    ) {
        Column(modifier = Modifier.navigationBarsPadding()) {
            HorizontalDivider(color = colors.border, thickness = 1.dp)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp)
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ZenithBottomTabItem(
                    label = "Sohbet",
                    icon = Icons.Rounded.Forum,
                    selected = selectedTab == RemoteTab.CHAT,
                    onClick = { onSelectTab(RemoteTab.CHAT) },
                    modifier = Modifier.weight(1f),
                )
                ZenithBottomTabItem(
                    label = "Pencereler",
                    icon = Icons.Rounded.DesktopWindows,
                    selected = selectedTab == RemoteTab.DISPATCH,
                    onClick = { onSelectTab(RemoteTab.DISPATCH) },
                    modifier = Modifier.weight(1f),
                )
                ZenithBottomTabItem(
                    label = "Ayarlar",
                    icon = Icons.Rounded.Settings,
                    selected = selectedTab == RemoteTab.CONNECTION,
                    onClick = { onSelectTab(RemoteTab.CONNECTION) },
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun ZenithBottomTabItem(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ZenithTheme.colors
    val tint = if (selected) colors.textPrimary else colors.textMuted
    Column(
        modifier = modifier
            .clip(DrawerPillShape)
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = tint,
            modifier = Modifier.size(19.dp),
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = label,
            color = tint,
            fontSize = 11.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            maxLines = 1,
        )
    }
}

@Composable
private fun ConversationDrawerSheet(
    conversations: List<ConversationSummary>,
    selectedConversationId: String?,
    isNewChatDraft: Boolean,
    isLoading: Boolean,
    error: String?,
    onStartNewChat: () -> Unit,
    onRefresh: () -> Unit,
    onSelectConversation: (String) -> Unit,
    onToggleTheme: () -> Unit,
    onClose: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    ModalDrawerSheet(
        drawerContainerColor = colors.surface,
        drawerContentColor = colors.textPrimary,
        modifier = Modifier.widthIn(max = 310.dp),
    ) {
        Column(
            modifier = Modifier
                .fillMaxHeight()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 12.dp, vertical = 12.dp),
        ) {
            Row(
                modifier = FillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    ZenithLogoImage(modifier = Modifier.size(22.dp))
                    Text(
                        text = "Zenith",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                    )
                }
                IconButton(
                    onClick = onRefresh,
                    enabled = !isLoading,
                    modifier = Modifier.size(34.dp),
                ) {
                    if (isLoading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(15.dp),
                            strokeWidth = 2.dp,
                            color = colors.textMuted,
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = "Yenile",
                            tint = colors.textMuted,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                IconButton(
                    onClick = onClose,
                    modifier = Modifier.size(34.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Kapat",
                        tint = colors.textMuted,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            Surface(
                modifier = FillMaxWidthModifier
                    .clip(CardShape10)
                    .clickable(onClick = onStartNewChat),
                shape = CardShape10,
                color = if (isNewChatDraft) colors.accentSoft else colors.surfaceElevated,
                border = border,
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = null,
                        tint = colors.textPrimary,
                        modifier = Modifier.size(17.dp),
                    )
                    Text(
                        text = "Yeni Sohbet",
                        color = colors.textPrimary,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            Text(
                text = "Sohbetler",
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                color = colors.textMuted,
                modifier = Modifier.padding(horizontal = 6.dp),
            )

            Spacer(modifier = Modifier.height(6.dp))

            if (error != null) {
                Surface(
                    color = colors.errorBg,
                    shape = CardShape10,
                    border = BorderStroke(1.dp, colors.errorBorder),
                    modifier = FillMaxWidthModifier,
                ) {
                    Text(
                        text = error,
                        color = colors.errorText,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(10.dp),
                    )
                }
                Spacer(modifier = Modifier.height(8.dp))
            }

            Box(modifier = Modifier.weight(1f)) {
                if (conversations.isEmpty() && !isLoading) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 24.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "Henüz sohbet kaydı bulunamadı.",
                            color = colors.textMuted,
                            fontSize = 13.sp,
                        )
                    }
                } else {
                    LazyColumn(
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        items(conversations, key = { it.id }) { conv ->
                            ConversationListItem(
                                conversation = conv,
                                selected = conv.id == selectedConversationId,
                                onClick = { onSelectConversation(conv.id) },
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))
            HorizontalDivider(color = colors.border, thickness = 1.dp)
            Spacer(modifier = Modifier.height(6.dp))

            Surface(
                modifier = FillMaxWidthModifier
                    .clip(DrawerPillShape)
                    .clickable(onClick = onToggleTheme),
                shape = DrawerPillShape,
                color = colors.surface,
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            imageVector = if (colors.isDark) Icons.Rounded.LightMode else Icons.Rounded.DarkMode,
                            contentDescription = "Tema değiştir",
                            tint = colors.textMuted,
                            modifier = Modifier.size(17.dp),
                        )
                        Text(
                            text = if (colors.isDark) "Açık Tema" else "Koyu Tema",
                            color = colors.textPrimary,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                    Text(
                        text = if (colors.isDark) "Koyu" else "Açık",
                        color = colors.textMuted,
                        fontSize = 11.sp,
                    )
                }
            }
        }
    }
}

@Composable
private fun ConversationListItem(
    conversation: ConversationSummary,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val relativeTime = remember(conversation.updatedAt) {
        formatRelativeTimestamp(conversation.updatedAt)
    }

    Row(
        modifier = FillMaxWidthModifier
            .clip(DrawerPillShape)
            .background(if (selected) colors.accentSoft else ColorTransparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = conversation.title,
            color = if (selected) colors.textPrimary else colors.textPrimary.copy(alpha = 0.88f),
            fontSize = 13.5.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (relativeTime.isNotEmpty()) {
            Text(
                text = relativeTime,
                color = colors.textMuted,
                fontSize = 11.sp,
                maxLines = 1,
            )
        }
    }
}

private val ColorTransparent = Color.Transparent

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChatScreen(
    state: RemoteUiState,
    chatInputFlow: StateFlow<String>,
    contextItemsFlow: StateFlow<List<String>>,
    attachmentsFlow: StateFlow<List<PendingAttachmentChip>>,
    composerStateFlow: StateFlow<ComposerState>,
    isUpdatingComposerFlow: StateFlow<Boolean>,
    workspaceTreeItemsFlow: StateFlow<List<WorkspaceTreeItem>>,
    isLoadingWorkspaceTreeFlow: StateFlow<Boolean>,
    pendingApprovalFlow: StateFlow<PendingApproval>,
    isExecutingApprovalFlow: StateFlow<Boolean>,
    onOpenConnection: () -> Unit,
    onSelectConversation: (String) -> Unit,
    onLoadOlderMessages: () -> Unit,
    onScrollStateChanged: (Boolean) -> Unit,
    onChatInputChange: (String) -> Unit,
    onSendChatMessage: () -> Unit,
    onQuickAction: (String) -> Unit,
    onDismissFeedback: () -> Unit,
    onApprovalAction: (ApprovalAction) -> Unit,
    onRemoveContextItem: (String) -> Unit,
    onAddContextItem: (String) -> Unit,
    onInsertSlashCommand: (String) -> Unit,
    onSearchWorkspaceTree: (query: String, type: String) -> Unit,
    onSelectModel: (String) -> Unit,
    onSelectPermissionMode: (String) -> Unit,
    onRefreshComposerState: () -> Unit,
    onVoiceResult: (String) -> Unit,
    onAttachLocalUri: (Uri, Boolean) -> Unit,
    onRemoveAttachment: (String) -> Unit,
) {
    val colors = ZenithTheme.colors
    val prefetchStrategy = remember { LazyListPrefetchStrategy(nestedPrefetchItemCount = 3) }
    val listState = rememberLazyListState(prefetchStrategy = prefetchStrategy)
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val clipboardManager = LocalClipboardManager.current
    val onCopyText: (String) -> Unit = remember(clipboardManager) {
        { text -> clipboardManager.setText(AnnotatedString(text)) }
    }
    val expandedMessageIds = remember(state.selectedConversationId) {
        mutableStateMapOf<String, Boolean>()
    }
    val onToggleExpand: (String) -> Unit = remember(expandedMessageIds) {
        { messageId ->
            expandedMessageIds[messageId] = !(expandedMessageIds[messageId] ?: false)
        }
    }
    val showWaiting = state.isSending || state.isPollingReplies

    var lastSeenConversationId by remember { mutableStateOf<String?>(null) }
    var lastSeenAssistantKey by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(state.selectedConversationId, state.chatMessages) {
        val latestAssistant = state.chatMessages.firstOrNull { !it.isUser }
        val latestAssistantKey = latestAssistant?.let { "${it.id}:${it.rawText.hashCode()}" }

        if (lastSeenConversationId != state.selectedConversationId) {
            lastSeenConversationId = state.selectedConversationId
            lastSeenAssistantKey = latestAssistantKey
        } else if (latestAssistantKey != null && latestAssistantKey != lastSeenAssistantKey) {
            lastSeenAssistantKey = latestAssistantKey
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }
    }

    LaunchedEffect(state.selectedConversationId) {
        listState.scrollToItem(0)
    }

    LaunchedEffect(state.scrollToBottomTrigger) {
        if (state.scrollToBottomTrigger > 0) {
            listState.animateScrollToItem(0)
        }
    }

    ChatScrollObserver(
        listState = listState,
        onScrollStateChanged = onScrollStateChanged,
    )

    AutoLoadOlderMessagesEffect(
        listState = listState,
        hasMore = state.hasMoreMessages,
        isLoading = state.isLoadingOlderMessages || state.isLoadingMessages,
        onLoadOlder = onLoadOlderMessages,
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
            .imePadding(),
    ) {
        if (state.connectionStatus.kind == ConnectionStateKind.TOKEN_REQUIRED ||
            state.connectionStatus.kind == ConnectionStateKind.ERROR
        ) {
            Box(modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
                ConnectionWarningBanner(
                    status = state.connectionStatus,
                    onOpenConnection = onOpenConnection,
                )
            }
        }

        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
        ) {
            when {
                state.selectedConversationId == null && state.isNewChatDraft -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(24.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            ZenithLogoImage(modifier = Modifier.size(38.dp))
                            Text(
                                text = "Nasıl yardımcı olabilirim?",
                                fontSize = 19.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                            )
                            Text(
                                text = "Aşağıdan talimat gönderin veya yan menüden bir sohbet seçin.",
                                fontSize = 13.sp,
                                color = colors.textMuted,
                            )
                        }
                    }
                }

                state.selectedConversationId == null -> {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            text = "Son Sohbetler",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textPrimary,
                        )
                        if (state.conversations.isEmpty()) {
                            Text(
                                text = state.conversationsError
                                    ?: "Açık sohbet bulunamadı. Sol üst menüden veya yenile butonundan kontrol edin.",
                                color = colors.textMuted,
                                fontSize = 13.sp,
                            )
                        } else {
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                items(state.conversations, key = { it.id }) { conv ->
                                    Surface(
                                        shape = CardShape10,
                                        color = colors.surface,
                                        border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder,
                                        modifier = FillMaxWidthModifier,
                                    ) {
                                        ConversationListItem(
                                            conversation = conv,
                                            selected = false,
                                            onClick = { onSelectConversation(conv.id) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                state.isLoadingMessages && state.chatMessages.isEmpty() -> {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(
                            color = colors.textMuted,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(26.dp),
                        )
                    }
                }

                state.messagesError != null && state.chatMessages.isEmpty() -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(20.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = state.messagesError,
                            color = colors.errorText,
                            fontSize = 13.sp,
                        )
                    }
                }

                state.chatMessages.isEmpty() && !showWaiting -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(20.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "Bu sohbette görüntülenecek mesaj yok.",
                            color = colors.textMuted,
                            fontSize = 13.sp,
                        )
                    }
                }

                else -> {
                    ChatMessagesList(
                        listState = listState,
                        messages = state.chatMessages,
                        expandedMessageIds = expandedMessageIds,
                        showWaiting = showWaiting,
                        isSending = state.isSending,
                        pollingSecondsRemaining = state.pollingSecondsRemaining,
                        hasMoreMessages = state.hasMoreMessages,
                        isLoadingOlderMessages = state.isLoadingOlderMessages,
                        onCopyText = onCopyText,
                        onToggleExpand = onToggleExpand,
                        onLoadOlderMessages = onLoadOlderMessages,
                    )

                    ScrollToBottomButton(
                        listState = listState,
                        onClick = remember(scope, listState) {
                            {
                                scope.launch {
                                    listState.animateScrollToItem(0)
                                }
                            }
                        },
                        modifier = Modifier.align(Alignment.BottomEnd),
                    )
                }
            }
        }

        state.feedback?.let { feedback ->
            Box(modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
                FeedbackBanner(
                    feedback = feedback,
                    onDismiss = onDismissFeedback,
                )
            }
        }

        PendingApprovalBanner(
            pendingApprovalFlow = pendingApprovalFlow,
            isExecutingFlow = isExecutingApprovalFlow,
            onActionClick = onApprovalAction,
        )

        ChatInputBar(
            chatInputFlow = chatInputFlow,
            contextItemsFlow = contextItemsFlow,
            attachmentsFlow = attachmentsFlow,
            composerStateFlow = composerStateFlow,
            isUpdatingComposerFlow = isUpdatingComposerFlow,
            workspaceTreeItemsFlow = workspaceTreeItemsFlow,
            isLoadingWorkspaceTreeFlow = isLoadingWorkspaceTreeFlow,
            isSending = state.isSending,
            onChatInputChange = onChatInputChange,
            onSendChatMessage = onSendChatMessage,
            onQuickAction = onQuickAction,
            onRemoveContextItem = onRemoveContextItem,
            onAddContextItem = onAddContextItem,
            onInsertSlashCommand = onInsertSlashCommand,
            onSearchWorkspaceTree = onSearchWorkspaceTree,
            onSelectModel = onSelectModel,
            onSelectPermissionMode = onSelectPermissionMode,
            onRefreshComposerState = onRefreshComposerState,
            onVoiceResult = onVoiceResult,
            onAttachLocalUri = onAttachLocalUri,
            onRemoveAttachment = onRemoveAttachment,
        )
    }
}

@Composable
private fun ChatScrollObserver(
    listState: LazyListState,
    onScrollStateChanged: (Boolean) -> Unit,
) {
    val isScrolling by remember(listState) {
        derivedStateOf { listState.isScrollInProgress }
    }

    LaunchedEffect(isScrolling) {
        onScrollStateChanged(isScrolling)
    }

    DisposableEffect(Unit) {
        onDispose {
            onScrollStateChanged(false)
        }
    }
}

@Composable
private fun AutoLoadOlderMessagesEffect(
    listState: LazyListState,
    hasMore: Boolean,
    isLoading: Boolean,
    onLoadOlder: () -> Unit,
) {
    val nearOlderBoundary by remember(listState) {
        derivedStateOf {
            val layoutInfo = listState.layoutInfo
            val total = layoutInfo.totalItemsCount
            val lastVisible = layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total > 0 && lastVisible >= total - 3
        }
    }

    LaunchedEffect(nearOlderBoundary, hasMore, isLoading) {
        if (nearOlderBoundary && hasMore && !isLoading) {
            onLoadOlder()
        }
    }
}

@Composable
private fun ScrollToBottomButton(
    listState: LazyListState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkActiveBorder else LightActiveBorder
    val visible by remember(listState) {
        derivedStateOf { listState.firstVisibleItemIndex > 1 }
    }

    if (visible) {
        Surface(
            modifier = modifier
                .then(ScrollToBottomButtonPadding)
                .clip(CircleShape)
                .clickable(onClick = onClick),
            shape = CircleShape,
            color = colors.surfaceElevated,
            border = border,
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = Icons.Rounded.KeyboardArrowDown,
                    contentDescription = "En alta git",
                    tint = colors.textPrimary,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
    }
}

@Composable
private fun ChatMessagesList(
    listState: LazyListState,
    messages: List<RenderedChatMessage>,
    expandedMessageIds: Map<String, Boolean>,
    showWaiting: Boolean,
    isSending: Boolean,
    pollingSecondsRemaining: Int,
    hasMoreMessages: Boolean,
    isLoadingOlderMessages: Boolean,
    onCopyText: (String) -> Unit,
    onToggleExpand: (String) -> Unit,
    onLoadOlderMessages: () -> Unit,
) {
    LazyColumn(
        state = listState,
        reverseLayout = true,
        modifier = Modifier.fillMaxSize(),
        contentPadding = ChatContentPadding,
        verticalArrangement = Arrangement.Top,
    ) {
        if (showWaiting) {
            item(
                key = "waiting-indicator",
                contentType = "waiting",
            ) {
                WaitingReplyIndicator(
                    isSending = isSending,
                    secondsRemaining = pollingSecondsRemaining,
                )
            }
        }
        messages.forEach { msg ->
            val isExpanded = msg.isCollapsible && expandedMessageIds[msg.id] == true
            if (isExpanded) {
                if (msg.isUser) {
                    item(
                        key = "${msg.id}_footer",
                        contentType = "user_footer",
                    ) {
                        ExpandedUserFooter(
                            message = msg,
                            onCopyText = onCopyText,
                            onCollapse = onToggleExpand,
                        )
                    }
                    for (blockIndex in msg.blocks.lastIndex downTo 0) {
                        val block = msg.blocks[blockIndex]
                        item(
                            key = "${msg.id}_$blockIndex",
                            contentType = expandedBlockContentType(true, block),
                        ) {
                            ExpandedUserBlockSlice(
                                block = block,
                                onCopyCode = onCopyText,
                            )
                        }
                    }
                    item(
                        key = "${msg.id}_header",
                        contentType = "user_header",
                    ) {
                        ExpandedUserHeader()
                    }
                } else {
                    item(
                        key = "${msg.id}_footer",
                        contentType = "assistant_footer",
                    ) {
                        ExpandedAssistantFooter(
                            message = msg,
                            onCopyText = onCopyText,
                            onCollapse = onToggleExpand,
                        )
                    }
                    for (blockIndex in msg.blocks.lastIndex downTo 0) {
                        val block = msg.blocks[blockIndex]
                        item(
                            key = "${msg.id}_$blockIndex",
                            contentType = expandedBlockContentType(false, block),
                        ) {
                            ExpandedAssistantBlockSlice(
                                block = block,
                                onCopyCode = onCopyText,
                            )
                        }
                    }
                    item(
                        key = "${msg.id}_header",
                        contentType = "assistant_header",
                    ) {
                        Box(modifier = ExpandedAssistantHeaderSpacer)
                    }
                }
            } else {
                item(
                    key = msg.id,
                    contentType = chatMessageContentType(msg),
                ) {
                    if (msg.isUser) {
                        UserMessageCard(
                            message = msg,
                            onCopyText = onCopyText,
                            onExpand = onToggleExpand,
                        )
                    } else {
                        AssistantMessageItem(
                            message = msg,
                            onCopyText = onCopyText,
                            onExpand = onToggleExpand,
                        )
                    }
                }
            }
        }
        if (hasMoreMessages) {
            item(
                key = "load-older-messages",
                contentType = "load_more",
            ) {
                LoadOlderMessagesRow(
                    isLoading = isLoadingOlderMessages,
                    onClick = onLoadOlderMessages,
                )
            }
        }
    }
}

private enum class ActiveComposerSheet {
    NONE,
    ADD_CONTEXT,
    PICK_FILES,
    PICK_FOLDER,
    PICK_MENTIONS,
    PICK_ACTIONS,
    MODEL,
    PERMISSION,
}

private fun shortenModelDisplayName(fullName: String): String {
    val clean = fullName.trim()
    return when {
        clean.startsWith("Orchestrator ", ignoreCase = true) ->
            clean.removePrefix("Orchestrator ").removePrefix("orchestrator ").trim()
        else -> clean
    }
}

@Composable
private fun ChatInputBar(
    chatInputFlow: StateFlow<String>,
    contextItemsFlow: StateFlow<List<String>>,
    attachmentsFlow: StateFlow<List<PendingAttachmentChip>>,
    composerStateFlow: StateFlow<ComposerState>,
    isUpdatingComposerFlow: StateFlow<Boolean>,
    workspaceTreeItemsFlow: StateFlow<List<WorkspaceTreeItem>>,
    isLoadingWorkspaceTreeFlow: StateFlow<Boolean>,
    isSending: Boolean,
    onChatInputChange: (String) -> Unit,
    onSendChatMessage: () -> Unit,
    onQuickAction: (String) -> Unit,
    onRemoveContextItem: (String) -> Unit,
    onAddContextItem: (String) -> Unit,
    onInsertSlashCommand: (String) -> Unit,
    onSearchWorkspaceTree: (query: String, type: String) -> Unit,
    onSelectModel: (String) -> Unit,
    onSelectPermissionMode: (String) -> Unit,
    onRefreshComposerState: () -> Unit,
    onVoiceResult: (String) -> Unit,
    onAttachLocalUri: (Uri, Boolean) -> Unit,
    onRemoveAttachment: (String) -> Unit,
) {
    val chatInput by chatInputFlow.collectAsStateWithLifecycle()
    val contextItems by contextItemsFlow.collectAsStateWithLifecycle()
    val attachments by attachmentsFlow.collectAsStateWithLifecycle()
    val composerState by composerStateFlow.collectAsStateWithLifecycle()
    val isUpdatingComposer by isUpdatingComposerFlow.collectAsStateWithLifecycle()
    var activeSheet by remember { mutableStateOf(ActiveComposerSheet.NONE) }
    val voiceController = rememberVoiceInputController(onFinalResult = onVoiceResult)
    val pickImageLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia(),
    ) { uri ->
        if (uri != null) {
            onAttachLocalUri(uri, true)
        }
    }
    val pickFileLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            onAttachLocalUri(uri, false)
        }
    }

    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder
    val haptic = LocalHapticFeedback.current
    val horizontalScrollState = rememberScrollState()
    val contextScrollState = rememberScrollState()
    val attachmentsScrollState = rememberScrollState()
    val hasUploadingAttachment = attachments.any { it.isUploading }
    val hasReadyAttachment = attachments.any { it.uploaded != null }
    val canSend = !isSending && !hasUploadingAttachment && (chatInput.isNotBlank() || hasReadyAttachment)
    val inputTextStyle = remember(colors.textPrimary) {
        TextStyle(
            color = colors.textPrimary,
            fontSize = 15.sp,
            lineHeight = 21.sp,
        )
    }

    Column(
        modifier = FillMaxWidthModifier.background(colors.background),
    ) {
        Row(
            modifier = QuickActionChipRowPadding.horizontalScroll(horizontalScrollState),
            horizontalArrangement = QuickActionChipSpacing,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            QUICK_ACTIONS.forEach { actionLabel ->
                Surface(
                    modifier = Modifier
                        .clip(CircleShape)
                        .clickable(enabled = !isSending) {
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onQuickAction(actionLabel)
                        },
                    shape = CircleShape,
                    color = colors.surface,
                    border = border,
                ) {
                    Text(
                        text = actionLabel,
                        color = if (isSending) colors.textMuted else colors.textPrimary.copy(alpha = 0.85f),
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = QuickActionTextModifier,
                    )
                }
            }
        }

        if (voiceController.isListening) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(colors.statusError),
                )
                Text(
                    text = if (voiceController.partialText.isNotEmpty()) {
                        "Dinleniyor: ${voiceController.partialText}"
                    } else {
                        "Dinleniyor... (Türkçe / English)"
                    },
                    color = colors.textMuted,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        } else {
            voiceController.errorMessage?.let { voiceErr ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { voiceController.clearError() }
                        .padding(horizontal = 16.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = voiceErr,
                        color = colors.errorText,
                        fontSize = 11.5.sp,
                        modifier = Modifier.weight(1f),
                    )
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Kapat",
                        tint = colors.errorText,
                        modifier = Modifier.size(13.dp),
                    )
                }
            }
        }

        Box(modifier = ComposerContainerPadding) {
            Surface(
                modifier = FillMaxWidthModifier,
                shape = ComposerShape,
                color = colors.surfaceElevated,
                border = border,
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 12.dp, end = 10.dp, top = 10.dp, bottom = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (attachments.isNotEmpty()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(attachmentsScrollState),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            attachments.forEach { chip ->
                                Surface(
                                    shape = CopyButtonShape,
                                    color = if (chip.error != null) colors.errorBg else colors.surface,
                                    border = BorderStroke(
                                        1.dp,
                                        if (chip.error != null) colors.errorBorder else colors.border,
                                    ),
                                ) {
                                    Row(
                                        modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 5.dp, bottom = 5.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        if (chip.thumbnail != null) {
                                            Image(
                                                bitmap = chip.thumbnail,
                                                contentDescription = chip.displayName,
                                                contentScale = ContentScale.Crop,
                                                modifier = Modifier
                                                    .size(34.dp)
                                                    .clip(RoundedCornerShape(6.dp)),
                                            )
                                        } else {
                                            Icon(
                                                imageVector = Icons.Rounded.AttachFile,
                                                contentDescription = null,
                                                tint = if (chip.error != null) colors.errorText else colors.textMuted,
                                                modifier = Modifier.size(18.dp),
                                            )
                                        }
                                        Column(
                                            modifier = Modifier.widthIn(max = 140.dp),
                                        ) {
                                            Text(
                                                text = chip.displayName,
                                                color = if (chip.error != null) colors.errorText else colors.textPrimary,
                                                fontSize = 11.5.sp,
                                                fontWeight = FontWeight.Medium,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            val subtitle = when {
                                                chip.isUploading -> "Yükleniyor..."
                                                chip.error != null -> chip.error
                                                else -> "Hazır"
                                            }
                                            Text(
                                                text = subtitle,
                                                color = if (chip.error != null) colors.errorText else colors.textMuted,
                                                fontSize = 10.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                        if (chip.isUploading) {
                                            CircularProgressIndicator(
                                                modifier = Modifier.size(13.dp),
                                                strokeWidth = 1.8.dp,
                                                color = colors.textMuted,
                                            )
                                        }
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = "Kaldır",
                                            tint = if (chip.error != null) colors.errorText else colors.textMuted,
                                            modifier = Modifier
                                                .size(15.dp)
                                                .clip(CircleShape)
                                                .clickable { onRemoveAttachment(chip.localId) },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (contextItems.isNotEmpty()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(contextScrollState),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            contextItems.forEach { item ->
                                Surface(
                                    shape = CopyButtonShape,
                                    color = colors.surface,
                                    border = border,
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .clickable { onRemoveContextItem(item) }
                                            .padding(horizontal = 8.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        Text(
                                            text = item,
                                            color = colors.textPrimary,
                                            fontSize = 11.5.sp,
                                            fontFamily = FontFamily.Monospace,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = "Kaldır",
                                            tint = colors.textMuted,
                                            modifier = Modifier.size(12.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }

                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 2.dp, vertical = 2.dp),
                    ) {
                        if (chatInput.isEmpty()) {
                            Text(
                                text = "Bir şey sor...",
                                color = colors.textMuted,
                                fontSize = 15.sp,
                                lineHeight = 21.sp,
                            )
                        }
                        BasicTextField(
                            value = chatInput,
                            onValueChange = onChatInputChange,
                            modifier = FillMaxWidthModifier,
                            textStyle = inputTextStyle,
                            cursorBrush = SolidColor(colors.textPrimary),
                            maxLines = 5,
                        )
                    }

                    Row(
                        modifier = FillMaxWidthModifier,
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        // Left: (+) Add Context & Model Selector
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Surface(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .clickable { activeSheet = ActiveComposerSheet.ADD_CONTEXT },
                                shape = CircleShape,
                                color = colors.surface,
                                border = border,
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = Icons.Rounded.Add,
                                        contentDescription = "Bağlam Ekle",
                                        tint = colors.textPrimary,
                                        modifier = Modifier.size(17.dp),
                                    )
                                }
                            }

                            Surface(
                                modifier = Modifier
                                    .clip(DrawerPillShape)
                                    .clickable(enabled = !isUpdatingComposer) {
                                        activeSheet = ActiveComposerSheet.MODEL
                                    },
                                shape = DrawerPillShape,
                                color = colors.surface,
                                border = border,
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                                ) {
                                    Text(
                                        text = shortenModelDisplayName(composerState.currentModel),
                                        color = colors.textPrimary,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.widthIn(max = 128.dp),
                                    )
                                    Icon(
                                        imageVector = Icons.Rounded.KeyboardArrowDown,
                                        contentDescription = "Model seç",
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(14.dp),
                                    )
                                }
                            }
                        }

                        // Right: Permission Mode, Mic, Send
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Surface(
                                modifier = Modifier
                                    .clip(DrawerPillShape)
                                    .clickable(enabled = !isUpdatingComposer) {
                                        activeSheet = ActiveComposerSheet.PERMISSION
                                    },
                                shape = DrawerPillShape,
                                color = colors.surface,
                                border = border,
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Shield,
                                        contentDescription = null,
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(13.dp),
                                    )
                                    Text(
                                        text = composerState.permissionMode,
                                        color = colors.textPrimary,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                    )
                                    Icon(
                                        imageVector = Icons.Rounded.KeyboardArrowDown,
                                        contentDescription = "İzin modu seç",
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(14.dp),
                                    )
                                }
                            }

                            Surface(
                                modifier = Modifier
                                    .size(32.dp)
                                    .clip(CircleShape)
                                    .clickable {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        voiceController.toggleListening()
                                    },
                                shape = CircleShape,
                                color = if (voiceController.isListening) colors.errorBg else colors.surface,
                                border = if (voiceController.isListening) {
                                    BorderStroke(1.dp, colors.errorBorder)
                                } else {
                                    border
                                },
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = if (voiceController.isListening) {
                                            Icons.Rounded.Stop
                                        } else {
                                            Icons.Rounded.Mic
                                        },
                                        contentDescription = if (voiceController.isListening) {
                                            "Dinlemeyi durdur"
                                        } else {
                                            "Sesle yaz"
                                        },
                                        tint = if (voiceController.isListening) {
                                            colors.errorText
                                        } else {
                                            colors.textPrimary
                                        },
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }

                            Box(
                                modifier = SendCircleModifier
                                    .clip(CircleShape)
                                    .background(if (canSend) colors.accent else colors.border)
                                    .clickable(enabled = canSend) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        onSendChatMessage()
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (isSending) {
                                    CircularProgressIndicator(
                                        modifier = Modifier.size(16.dp),
                                        strokeWidth = 2.dp,
                                        color = colors.textPrimary,
                                    )
                                } else {
                                    Icon(
                                        imageVector = Icons.Rounded.ArrowUpward,
                                        contentDescription = "Gönder",
                                        tint = if (canSend) colors.onAccent else colors.textMuted,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    when (activeSheet) {
        ActiveComposerSheet.NONE -> Unit

        ActiveComposerSheet.ADD_CONTEXT -> AddContextBottomSheet(
            onDismiss = { activeSheet = ActiveComposerSheet.NONE },
            onPickPhoneImage = {
                activeSheet = ActiveComposerSheet.NONE
                pickImageLauncher.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                )
            },
            onPickPhoneFile = {
                activeSheet = ActiveComposerSheet.NONE
                pickFileLauncher.launch(arrayOf("*/*"))
            },
            onPickFiles = { activeSheet = ActiveComposerSheet.PICK_FILES },
            onPickFolder = { activeSheet = ActiveComposerSheet.PICK_FOLDER },
            onPickMentions = { activeSheet = ActiveComposerSheet.PICK_MENTIONS },
            onPickActions = { activeSheet = ActiveComposerSheet.PICK_ACTIONS },
        )

        ActiveComposerSheet.PICK_FILES -> WorkspaceTreePickerSheet(
            title = "Dosya Seç",
            typeFilter = "files",
            itemsFlow = workspaceTreeItemsFlow,
            isLoadingFlow = isLoadingWorkspaceTreeFlow,
            onSearch = onSearchWorkspaceTree,
            onSelectItem = onAddContextItem,
            onDismiss = { activeSheet = ActiveComposerSheet.NONE },
        )

        ActiveComposerSheet.PICK_FOLDER -> WorkspaceTreePickerSheet(
            title = "Klasör Seç",
            typeFilter = "folders",
            itemsFlow = workspaceTreeItemsFlow,
            isLoadingFlow = isLoadingWorkspaceTreeFlow,
            onSearch = onSearchWorkspaceTree,
            onSelectItem = onAddContextItem,
            onDismiss = { activeSheet = ActiveComposerSheet.NONE },
        )

        ActiveComposerSheet.PICK_MENTIONS -> WorkspaceTreePickerSheet(
            title = "@ Bahset",
            typeFilter = "all",
            itemsFlow = workspaceTreeItemsFlow,
            isLoadingFlow = isLoadingWorkspaceTreeFlow,
            onSearch = onSearchWorkspaceTree,
            onSelectItem = onAddContextItem,
            onDismiss = { activeSheet = ActiveComposerSheet.NONE },
        )

        ActiveComposerSheet.PICK_ACTIONS -> SlashActionsSheet(
            onSelectCommand = onInsertSlashCommand,
            onDismiss = { activeSheet = ActiveComposerSheet.NONE },
        )

        ActiveComposerSheet.MODEL -> ModelSelectorBottomSheet(
            composerState = composerState,
            onSelectModel = onSelectModel,
            onRefresh = onRefreshComposerState,
            onDismiss = { activeSheet = ActiveComposerSheet.NONE },
        )

        ActiveComposerSheet.PERMISSION -> PermissionModeBottomSheet(
            currentMode = composerState.permissionMode,
            onSelectMode = onSelectPermissionMode,
            onDismiss = { activeSheet = ActiveComposerSheet.NONE },
        )
    }
}

@Composable
private fun LoadOlderMessagesRow(
    isLoading: Boolean,
    onClick: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier
                .clip(CircleShape)
                .clickable(enabled = !isLoading, onClick = onClick),
            shape = CircleShape,
            color = colors.surface,
            border = border,
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (isLoading) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(13.dp),
                        strokeWidth = 2.dp,
                        color = colors.textMuted,
                    )
                    Text(
                        text = "Yükleniyor...",
                        color = colors.textMuted,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                    )
                } else {
                    Text(
                        text = "Eski mesajları yükle",
                        color = colors.textPrimary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }
        }
    }
}

@Composable
private fun WaitingReplyIndicator(
    isSending: Boolean,
    secondsRemaining: Int,
) {
    val colors = ZenithTheme.colors
    val transition = rememberInfiniteTransition(label = "waitingDots")
    val dot1 by transition.animateFloat(
        initialValue = 0.25f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 550),
            repeatMode = RepeatMode.Reverse,
            initialStartOffset = StartOffset(0),
        ),
        label = "dot1",
    )
    val dot2 by transition.animateFloat(
        initialValue = 0.25f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 550),
            repeatMode = RepeatMode.Reverse,
            initialStartOffset = StartOffset(180),
        ),
        label = "dot2",
    )
    val dot3 by transition.animateFloat(
        initialValue = 0.25f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 550),
            repeatMode = RepeatMode.Reverse,
            initialStartOffset = StartOffset(360),
        ),
        label = "dot3",
    )

    val statusText = when {
        isSending -> "İletiliyor..."
        secondsRemaining > 0 -> "Yanıt bekleniyor (${secondsRemaining}s)"
        else -> "Yanıt bekleniyor..."
    }

    Row(
        modifier = MessageOuterVerticalPadding,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            listOf(dot1, dot2, dot3).forEach { alphaValue ->
                Box(
                    modifier = Modifier
                        .size(5.dp)
                        .alpha(alphaValue)
                        .clip(CircleShape)
                        .background(colors.textMuted),
                )
            }
        }
        Text(
            text = statusText,
            color = colors.textMuted,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
        )
    }
}

@Composable
private fun MessageMetadataActionsRow(
    messageId: String,
    formattedTime: String,
    rawText: String,
    onCopyText: (String) -> Unit,
    alignEnd: Boolean = false,
) {
    val colors = ZenithTheme.colors
    var copied by remember(messageId) { mutableStateOf(false) }
    val onCopyClick = remember(messageId, onCopyText) {
        {
            onCopyText(rawText)
            copied = true
        }
    }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1500L)
            copied = false
        }
    }

    Row(
        modifier = FillMaxWidthModifier,
        horizontalArrangement = if (alignEnd) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier = CopyRowModifier.clickable(onClick = onCopyClick),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = CopyRowArrangement,
        ) {
            Icon(
                imageVector = if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy,
                contentDescription = "Kopyala",
                tint = if (copied) colors.statusConnected else colors.textMuted,
                modifier = CopyIconModifier,
            )
            Text(
                text = if (copied) "Kopyalandı" else "Kopyala",
                color = if (copied) colors.statusConnected else colors.textMuted,
                fontSize = 11.sp,
            )
        }
        if (formattedTime.isNotEmpty()) {
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = formattedTime,
                color = colors.textMuted,
                fontSize = 11.sp,
            )
        }
    }
}

@Composable
private fun ExpandCollapseButton(
    label: String,
    onClick: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    Surface(
        modifier = FillMaxWidthModifier
            .clip(ExpandToggleShape)
            .clickable(onClick = onClick),
        shape = ExpandToggleShape,
        color = colors.surface,
        border = border,
    ) {
        Box(
            modifier = ExpandTogglePaddingModifier,
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = label,
                color = colors.textMuted,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}

@Composable
private fun AssistantMessageItem(
    message: RenderedChatMessage,
    onCopyText: (String) -> Unit,
    onExpand: (String) -> Unit,
) {
    val onExpandClick = remember(message.id, onExpand) {
        { onExpand(message.id) }
    }

    Column(
        modifier = MessageOuterVerticalPadding,
        verticalArrangement = BlockSpacing,
    ) {
        RenderMarkdownBlocks(
            blocks = message.previewBlocks,
            isUser = false,
            onCopyCode = onCopyText,
        )
        if (message.isCollapsible) {
            ExpandCollapseButton(
                label = "Devamını göster",
                onClick = onExpandClick,
            )
        }
        MessageMetadataActionsRow(
            messageId = message.id,
            formattedTime = message.formattedTime,
            rawText = message.rawText,
            onCopyText = onCopyText,
            alignEnd = false,
        )
    }
}

@Composable
private fun ExpandedAssistantBlockSlice(
    block: RenderedBlock,
    onCopyCode: (String) -> Unit,
) {
    Box(modifier = ExpandedAssistantSliceModifier) {
        RenderSingleMarkdownBlock(
            block = block,
            isUser = false,
            onCopyCode = onCopyCode,
        )
    }
}

@Composable
private fun ExpandedAssistantFooter(
    message: RenderedChatMessage,
    onCopyText: (String) -> Unit,
    onCollapse: (String) -> Unit,
) {
    val onCollapseClick = remember(message.id, onCollapse) {
        { onCollapse(message.id) }
    }

    Column(
        modifier = ExpandedAssistantFooterOuterModifier,
        verticalArrangement = BlockSpacing,
    ) {
        ExpandCollapseButton(
            label = "Daha az göster",
            onClick = onCollapseClick,
        )
        MessageMetadataActionsRow(
            messageId = message.id,
            formattedTime = message.formattedTime,
            rawText = message.rawText,
            onCopyText = onCopyText,
            alignEnd = false,
        )
    }
}

@Composable
private fun UserMessageCard(
    message: RenderedChatMessage,
    onCopyText: (String) -> Unit,
    onExpand: (String) -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder
    val onExpandClick = remember(message.id, onExpand) {
        { onExpand(message.id) }
    }

    Row(
        modifier = MessageOuterVerticalPadding,
        horizontalArrangement = Arrangement.End,
    ) {
        Surface(
            shape = UserCardShape,
            color = colors.surfaceElevated,
            border = border,
            modifier = UserCardMaxWidthModifier,
        ) {
            Column(
                modifier = UserCardInnerModifier,
                verticalArrangement = BlockSpacing,
            ) {
                RenderMarkdownBlocks(
                    blocks = message.previewBlocks,
                    isUser = true,
                    onCopyCode = onCopyText,
                )
                if (message.isCollapsible) {
                    ExpandCollapseButton(
                        label = "Devamını göster",
                        onClick = onExpandClick,
                    )
                }
                MessageMetadataActionsRow(
                    messageId = message.id,
                    formattedTime = message.formattedTime,
                    rawText = message.rawText,
                    onCopyText = onCopyText,
                    alignEnd = true,
                )
            }
        }
    }
}

@Composable
private fun ExpandedUserHeader() {
    val isDark = ZenithTheme.colors.isDark
    Row(
        modifier = ExpandedUserHeaderOuterModifier,
        horizontalArrangement = Arrangement.End,
    ) {
        Box(
            modifier = if (isDark) DarkUserHeaderBoxModifier else LightUserHeaderBoxModifier,
        ) {
            Box(modifier = ExpandedUserInnerHeaderModifier)
        }
    }
}

@Composable
private fun ExpandedUserBlockSlice(
    block: RenderedBlock,
    onCopyCode: (String) -> Unit,
) {
    val isDark = ZenithTheme.colors.isDark
    Row(
        modifier = FillMaxWidthModifier,
        horizontalArrangement = Arrangement.End,
    ) {
        Box(
            modifier = if (isDark) DarkUserSliceBoxModifier else LightUserSliceBoxModifier,
        ) {
            Box(modifier = ExpandedUserInnerSliceModifier) {
                RenderSingleMarkdownBlock(
                    block = block,
                    isUser = true,
                    onCopyCode = onCopyCode,
                )
            }
        }
    }
}

@Composable
private fun ExpandedUserFooter(
    message: RenderedChatMessage,
    onCopyText: (String) -> Unit,
    onCollapse: (String) -> Unit,
) {
    val isDark = ZenithTheme.colors.isDark
    val onCollapseClick = remember(message.id, onCollapse) {
        { onCollapse(message.id) }
    }

    Row(
        modifier = ExpandedUserFooterOuterModifier,
        horizontalArrangement = Arrangement.End,
    ) {
        Box(
            modifier = if (isDark) DarkUserFooterBoxModifier else LightUserFooterBoxModifier,
        ) {
            Column(
                modifier = ExpandedUserInnerFooterModifier,
                verticalArrangement = MetaActionSpacing,
            ) {
                ExpandCollapseButton(
                    label = "Daha az göster",
                    onClick = onCollapseClick,
                )
                MessageMetadataActionsRow(
                    messageId = message.id,
                    formattedTime = message.formattedTime,
                    rawText = message.rawText,
                    onCopyText = onCopyText,
                    alignEnd = true,
                )
            }
        }
    }
}

private fun formatRelativeTimestamp(rawIso: String): String {
    if (rawIso.isBlank()) return ""
    return try {
        val instant = Instant.parse(rawIso.trim())
        val seconds = Duration.between(instant, Instant.now()).seconds.coerceAtLeast(0L)
        when {
            seconds < 60 -> "şimdi"
            seconds < 3600 -> "${seconds / 60}d"
            seconds < 86_400 -> "${seconds / 3600}s"
            seconds < 7 * 86_400L -> "${seconds / 86_400}g"
            else -> CONVERSATION_SHORT_DATE_FORMATTER.withZone(ZoneId.systemDefault()).format(instant)
        }
    } catch (_: Exception) {
        ""
    }
}

@Composable
private fun ConnectionStatusPill(
    status: ConnectionStatus,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ZenithTheme.colors
    val (bg, border, text) = when (status.kind) {
        ConnectionStateKind.CONNECTED -> Triple(
            colors.successBg,
            colors.successBorder,
            colors.successText,
        )
        ConnectionStateKind.TOKEN_REQUIRED -> Triple(
            colors.warningBg,
            colors.warningBorder,
            colors.warningText,
        )
        ConnectionStateKind.ERROR -> Triple(
            colors.errorBg,
            colors.errorBorder,
            colors.errorText,
        )
        ConnectionStateKind.CHECKING -> Triple(
            colors.surfaceElevated,
            colors.border,
            colors.textMuted,
        )
    }

    Surface(
        modifier = modifier
            .clip(CircleShape)
            .clickable(onClick = onClick),
        shape = CircleShape,
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(text),
            )
            Text(
                text = status.label,
                color = text,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DispatchScreen(
    state: RemoteUiState,
    onOpenConnection: () -> Unit,
    onRefreshWindows: () -> Unit,
    onSelectWindow: (String) -> Unit,
    onSelectProjectChip: (String) -> Unit,
    onProjectNameChange: (String) -> Unit,
    onInstructionChange: (String) -> Unit,
    onSend: () -> Unit,
    onDismissFeedback: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
            .verticalScroll(rememberScrollState())
            .imePadding()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (state.connectionStatus.kind == ConnectionStateKind.TOKEN_REQUIRED ||
            state.connectionStatus.kind == ConnectionStateKind.ERROR
        ) {
            ConnectionWarningBanner(
                status = state.connectionStatus,
                onOpenConnection = onOpenConnection,
            )
        }

        // Card 1: Open Windows
        NeutralCard {
            Row(
                modifier = FillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Açık Pencereler",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                    )
                    Text(
                        text = if (state.windows.isNotEmpty()) {
                            "${state.windows.size} pencere bulundu"
                        } else {
                            "Hedef Antigravity penceresi"
                        },
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }

                OutlinedButton(
                    onClick = onRefreshWindows,
                    enabled = !state.isLoadingWindows,
                    border = border,
                    shape = CardShape10,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    if (state.isLoadingWindows) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(15.dp),
                            strokeWidth = 2.dp,
                            color = colors.textMuted,
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                            tint = colors.textPrimary,
                        )
                    }
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = "Yenile",
                        fontSize = 13.sp,
                        color = colors.textPrimary,
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            if (state.windows.isEmpty()) {
                Surface(
                    color = colors.surfaceElevated,
                    shape = CardShape10,
                    border = border,
                    modifier = FillMaxWidthModifier,
                ) {
                    Text(
                        text = state.windowsNotice ?: "Açık Antigravity penceresi bulunamadı.",
                        color = colors.textMuted,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(12.dp),
                    )
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    state.windows.forEach { window ->
                        WindowItemCard(
                            window = window,
                            selected = window.id == state.selectedWindowId,
                            onClick = { onSelectWindow(window.id) },
                        )
                    }
                }
            }
        }

        // Card 2: Project & Instruction Dispatch
        NeutralCard {
            Text(
                text = "Talimat Gönder",
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.textPrimary,
            )

            Spacer(modifier = Modifier.height(12.dp))

            if (state.quickProjectNames.isNotEmpty()) {
                Text(
                    text = "Projeler",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = colors.textMuted,
                )
                Spacer(modifier = Modifier.height(6.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    state.quickProjectNames.forEach { name ->
                        val isSelected = state.projectName.trim().equals(name, ignoreCase = true)
                        FilterChip(
                            selected = isSelected,
                            onClick = { onSelectProjectChip(name) },
                            label = {
                                Text(
                                    text = name,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                containerColor = colors.surfaceElevated,
                                labelColor = colors.textPrimary,
                                selectedContainerColor = colors.accent,
                                selectedLabelColor = colors.onAccent,
                            ),
                            border = FilterChipDefaults.filterChipBorder(
                                enabled = true,
                                selected = isSelected,
                                borderColor = colors.border,
                                selectedBorderColor = colors.accent,
                            ),
                        )
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
            }

            OutlinedTextField(
                value = state.projectName,
                onValueChange = onProjectNameChange,
                modifier = FillMaxWidthModifier,
                label = { Text("Proje Adı (İsteğe Bağlı)") },
                placeholder = { Text("örn. gemini-antigravity-mcp") },
                singleLine = true,
                colors = neutralTextFieldColors(),
                shape = CardShape10,
            )

            Spacer(modifier = Modifier.height(12.dp))

            OutlinedTextField(
                value = state.instruction,
                onValueChange = onInstructionChange,
                modifier = FillMaxWidthModifier,
                label = { Text("Talimat") },
                placeholder = { Text("Kısa talimat yazın veya Gemini promptu yapıştırın...") },
                minLines = 4,
                maxLines = 8,
                colors = neutralTextFieldColors(),
                shape = CardShape10,
            )

            Spacer(modifier = Modifier.height(14.dp))

            Button(
                onClick = onSend,
                enabled = !state.isSending && state.instruction.isNotBlank(),
                modifier = FillMaxWidthModifier.height(48.dp),
                shape = CardShape10,
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.accent,
                    contentColor = colors.onAccent,
                    disabledContainerColor = colors.surfaceElevated,
                    disabledContentColor = colors.textMuted,
                ),
            ) {
                if (state.isSending) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = colors.onAccent,
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Gönderiliyor...", fontWeight = FontWeight.SemiBold)
                } else {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.Send,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Pencereye Gönder", fontWeight = FontWeight.SemiBold)
                }
            }
        }

        state.feedback?.let { feedback ->
            FeedbackBanner(
                feedback = feedback,
                onDismiss = onDismissFeedback,
            )
        }
    }
}

@Composable
private fun WindowItemCard(
    window: AntigravityWindow,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val colors = ZenithTheme.colors
    Surface(
        modifier = FillMaxWidthModifier
            .clip(CardShape10)
            .clickable(onClick = onClick),
        shape = CardShape10,
        color = if (selected) colors.accentSoft else colors.surfaceElevated,
        border = BorderStroke(
            width = 1.dp,
            color = if (selected) colors.borderActive else colors.border,
        ),
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = Icons.Rounded.DesktopWindows,
                contentDescription = null,
                tint = if (selected) colors.textPrimary else colors.textMuted,
                modifier = Modifier.size(19.dp),
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = window.title,
                    color = colors.textPrimary,
                    fontSize = 14.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                val metaParts = buildList {
                    window.pid?.let { add("PID: $it") }
                    window.processName?.let { add(it) }
                    if (window.isActive) add("Etkin")
                }
                if (metaParts.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = metaParts.joinToString(" • "),
                        color = colors.textMuted,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                    )
                }
            }
            if (selected) {
                Icon(
                    imageVector = Icons.Rounded.CheckCircle,
                    contentDescription = "Seçili",
                    tint = colors.textPrimary,
                    modifier = Modifier.size(19.dp),
                )
            }
        }
    }
}

@Composable
private fun ConnectionWarningBanner(
    status: ConnectionStatus,
    onOpenConnection: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val isToken = status.kind == ConnectionStateKind.TOKEN_REQUIRED
    val bg = if (isToken) colors.warningBg else colors.errorBg
    val border = if (isToken) colors.warningBorder else colors.errorBorder
    val textColor = if (isToken) colors.warningText else colors.errorText

    Surface(
        modifier = FillMaxWidthModifier
            .clip(CardShape12)
            .clickable(onClick = onOpenConnection),
        shape = CardShape12,
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = if (isToken) Icons.Rounded.WarningAmber else Icons.Rounded.ErrorOutline,
                contentDescription = null,
                tint = textColor,
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = status.label,
                    color = textColor,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                )
                status.detail?.let {
                    Text(
                        text = it,
                        color = textColor.copy(alpha = 0.9f),
                        fontSize = 12.sp,
                    )
                }
            }
            Text(
                text = "Ayarlar →",
                color = textColor,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

@Composable
private fun FeedbackBanner(
    feedback: DispatchFeedback,
    onDismiss: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val clipboardManager = LocalClipboardManager.current
    val bg = if (feedback.isSuccess) colors.successBg else colors.errorBg
    val border = if (feedback.isSuccess) colors.successBorder else colors.errorBorder
    val textColor = if (feedback.isSuccess) colors.successText else colors.errorText

    Surface(
        modifier = FillMaxWidthModifier,
        shape = CardShape12,
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Row(
                modifier = FillMaxWidthModifier,
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(
                        imageVector = if (feedback.isSuccess) Icons.Rounded.CheckCircle else Icons.Rounded.ErrorOutline,
                        contentDescription = null,
                        tint = textColor,
                        modifier = Modifier.size(18.dp),
                    )
                    Text(
                        text = feedback.title,
                        color = textColor,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp,
                    )
                }
                IconButton(
                    onClick = onDismiss,
                    modifier = Modifier.size(28.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Kapat",
                        tint = textColor,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }

            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = feedback.message,
                color = textColor,
                fontSize = 13.sp,
            )

            feedback.targetWindowTitle?.let { target ->
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Hedef: $target",
                    color = textColor,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                )
            }

            feedback.taskId?.let { id ->
                Spacer(modifier = Modifier.height(4.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = "Görev ID: $id",
                        color = textColor,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(
                        onClick = { clipboardManager.setText(AnnotatedString(id)) },
                        modifier = Modifier.size(28.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ContentCopy,
                            contentDescription = "Görev ID kopyala",
                            tint = textColor,
                            modifier = Modifier.size(15.dp),
                        )
                    }
                }
            }

            feedback.workspacePath?.let { path ->
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Dizin: $path",
                    color = textColor.copy(alpha = 0.85f),
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                )
            }
        }
    }
}

@Composable
private fun ConnectionScreen(
    state: RemoteUiState,
    themeMode: AppThemeMode,
    onSelectThemeMode: (AppThemeMode) -> Unit,
    onBaseUrlChange: (String) -> Unit,
    onResetDefaultUrl: () -> Unit,
    onBridgeTokenChange: (String) -> Unit,
    onToggleTokenVisibility: () -> Unit,
    onTestConnection: () -> Unit,
    onQrScanned: (String?) -> Unit,
    onQrScanError: (String) -> Unit,
    onDismissQrError: () -> Unit,
) {
    val context = LocalContext.current
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
            .verticalScroll(rememberScrollState())
            .imePadding()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        NeutralCard {
            Text(
                text = "Görünüm",
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.textPrimary,
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Arayüz temasını seçin.",
                fontSize = 13.sp,
                color = colors.textMuted,
            )
            Spacer(modifier = Modifier.height(12.dp))
            ThemeModeSegmentedRow(
                selectedMode = themeMode,
                onSelectMode = onSelectThemeMode,
            )
        }

        NeutralCard {
            Text(
                text = "Sunucu ve Token Ayarları",
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.textPrimary,
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "PC'de \"npm run remote\" çalıştırıp QR kod ile veya manuel adresle bağlanın.",
                fontSize = 13.sp,
                color = colors.textMuted,
            )

            Spacer(modifier = Modifier.height(14.dp))

            OutlinedButton(
                onClick = {
                    onDismissQrError()
                    val options = GmsBarcodeScannerOptions.Builder()
                        .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                        .enableAutoZoom()
                        .build()
                    GmsBarcodeScanning.getClient(context, options)
                        .startScan()
                        .addOnSuccessListener { barcode ->
                            onQrScanned(barcode.rawValue)
                        }
                        .addOnFailureListener { err ->
                            onQrScanError(
                                err.localizedMessage
                                    ?: "QR tarayıcı başlatılamadı.",
                            )
                        }
                },
                modifier = FillMaxWidthModifier.height(48.dp),
                shape = CardShape10,
                border = border,
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = colors.surfaceElevated,
                    contentColor = colors.textPrimary,
                ),
            ) {
                Icon(
                    imageVector = Icons.Rounded.QrCodeScanner,
                    contentDescription = null,
                    modifier = Modifier.size(19.dp),
                    tint = colors.textPrimary,
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = "QR ile Bağlan",
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                    color = colors.textPrimary,
                )
            }

            state.qrScanError?.let { qrErr ->
                Spacer(modifier = Modifier.height(10.dp))
                Surface(
                    modifier = FillMaxWidthModifier,
                    shape = CardShape10,
                    color = colors.errorBg,
                    border = BorderStroke(1.dp, colors.errorBorder),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ErrorOutline,
                            contentDescription = null,
                            tint = colors.errorText,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = qrErr,
                            color = colors.errorText,
                            fontSize = 12.sp,
                            modifier = Modifier.weight(1f),
                        )
                        IconButton(
                            onClick = onDismissQrError,
                            modifier = Modifier.size(24.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Close,
                                contentDescription = "Kapat",
                                tint = colors.errorText,
                                modifier = Modifier.size(15.dp),
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            OutlinedTextField(
                value = state.baseUrl,
                onValueChange = onBaseUrlChange,
                modifier = FillMaxWidthModifier,
                label = { Text("Sunucu Adresi (URL)") },
                placeholder = { Text(SettingsStorage.PLACEHOLDER_BASE_URL) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                colors = neutralTextFieldColors(),
                shape = CardShape10,
            )

            if (state.baseUrl.isNotBlank()) {
                TextButton(
                    onClick = onResetDefaultUrl,
                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp),
                ) {
                    Text(
                        text = "Adresi temizle",
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            OutlinedTextField(
                value = state.bridgeToken,
                onValueChange = onBridgeTokenChange,
                modifier = FillMaxWidthModifier,
                label = { Text("Köprü Tokeni") },
                placeholder = { Text("BRIDGE_AUTH_TOKEN değeri") },
                singleLine = true,
                visualTransformation = if (state.showToken) {
                    VisualTransformation.None
                } else {
                    PasswordVisualTransformation()
                },
                trailingIcon = {
                    IconButton(onClick = onToggleTokenVisibility) {
                        Icon(
                            imageVector = if (state.showToken) {
                                Icons.Rounded.VisibilityOff
                            } else {
                                Icons.Rounded.Visibility
                            },
                            contentDescription = if (state.showToken) "Gizle" else "Göster",
                            tint = colors.textMuted,
                        )
                    }
                },
                colors = neutralTextFieldColors(),
                shape = CardShape10,
            )

            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "Cihazda yerel olarak saklanır; x-bridge-token ve Bearer başlığı ile gönderilir.",
                fontSize = 12.sp,
                color = colors.textMuted,
            )

            Spacer(modifier = Modifier.height(16.dp))

            Button(
                onClick = onTestConnection,
                enabled = !state.isTestingConnection,
                modifier = FillMaxWidthModifier.height(48.dp),
                shape = CardShape10,
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.accent,
                    contentColor = colors.onAccent,
                ),
            ) {
                if (state.isTestingConnection) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = colors.onAccent,
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Test Ediliyor...", fontWeight = FontWeight.SemiBold)
                } else {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Bağlantıyı Test Et", fontWeight = FontWeight.SemiBold)
                }
            }
        }

        NeutralCard {
            Row(
                modifier = FillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Bağlantı Durumu",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                )
                ConnectionStatusPill(
                    status = state.connectionStatus,
                    onClick = onTestConnection,
                )
            }

            Spacer(modifier = Modifier.height(10.dp))

            state.connectionStatus.detail?.let { detail ->
                Text(
                    text = detail,
                    fontSize = 13.sp,
                    color = colors.textMuted,
                )
            }

            state.connectionStatus.workspacePath?.let { path ->
                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = "Çalışma Dizini",
                    fontSize = 12.sp,
                    color = colors.textMuted,
                )
                Text(
                    text = path,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    color = colors.textPrimary,
                )
            }

            if (state.connectionStatus.kind == ConnectionStateKind.CONNECTED) {
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = "Bulunan Proje Sayısı: ${state.quickProjectNames.size}",
                    fontSize = 12.sp,
                    color = colors.textMuted,
                )
            }
        }
    }
}

@Composable
private fun ThemeModeSegmentedRow(
    selectedMode: AppThemeMode,
    onSelectMode: (AppThemeMode) -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    Surface(
        modifier = FillMaxWidthModifier,
        shape = CardShape10,
        color = colors.surfaceElevated,
        border = border,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            ThemeOptionChip(
                label = "Koyu",
                selected = selectedMode == AppThemeMode.DARK,
                onClick = { onSelectMode(AppThemeMode.DARK) },
                modifier = Modifier.weight(1f),
            )
            ThemeOptionChip(
                label = "Açık",
                selected = selectedMode == AppThemeMode.LIGHT,
                onClick = { onSelectMode(AppThemeMode.LIGHT) },
                modifier = Modifier.weight(1f),
            )
            ThemeOptionChip(
                label = "Sistem",
                selected = selectedMode == AppThemeMode.SYSTEM,
                onClick = { onSelectMode(AppThemeMode.SYSTEM) },
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun ThemeOptionChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = ZenithTheme.colors
    Surface(
        modifier = modifier
            .clip(DrawerPillShape)
            .clickable(onClick = onClick),
        shape = DrawerPillShape,
        color = if (selected) colors.accent else ColorTransparent,
    ) {
        Box(
            modifier = Modifier.padding(vertical = 8.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = label,
                color = if (selected) colors.onAccent else colors.textMuted,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            )
        }
    }
}

@Composable
private fun NeutralCard(content: @Composable () -> Unit) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder
    Surface(
        modifier = FillMaxWidthModifier,
        shape = CardShape14,
        color = colors.surface,
        border = border,
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            content()
        }
    }
}

@Composable
private fun neutralTextFieldColors() = with(ZenithTheme.colors) {
    OutlinedTextFieldDefaults.colors(
        focusedTextColor = textPrimary,
        unfocusedTextColor = textPrimary,
        focusedContainerColor = surfaceElevated,
        unfocusedContainerColor = surfaceElevated,
        focusedBorderColor = borderActive,
        unfocusedBorderColor = border,
        focusedLabelColor = textPrimary,
        unfocusedLabelColor = textMuted,
        focusedPlaceholderColor = textMuted,
        unfocusedPlaceholderColor = textMuted,
        cursorColor = textPrimary,
    )
}
