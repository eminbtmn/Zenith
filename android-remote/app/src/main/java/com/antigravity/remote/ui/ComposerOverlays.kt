package com.antigravity.remote.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AlternateEmail
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.Bolt
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.antigravity.remote.data.ApprovalAction
import com.antigravity.remote.data.ComposerState
import com.antigravity.remote.data.PendingApproval
import com.antigravity.remote.data.WorkspaceTreeItem
import com.antigravity.remote.ui.theme.ZenithTheme
import kotlinx.coroutines.flow.StateFlow

@Immutable
private data class PermissionModeSpec(
    val id: String,
    val title: String,
    val description: String,
)

private val PERMISSION_MODE_SPECS = listOf(
    PermissionModeSpec(
        id = "Request Review",
        title = "Request Review",
        description = "Her komut onay gerektirir",
    ),
    PermissionModeSpec(
        id = "Default",
        title = "Default",
        description = "Hassas işlemlerden önce sor",
    ),
    PermissionModeSpec(
        id = "Auto",
        title = "Auto",
        description = "Komutların çalışıp çalışmayacağına otomatik karar ver",
    ),
    PermissionModeSpec(
        id = "Turbo",
        title = "Turbo",
        description = "Tüm komutları kısıtlamasız çalıştır",
    ),
)

@Immutable
private data class SlashActionSpec(
    val command: String,
    val description: String,
)

private val SLASH_ACTIONS = listOf(
    SlashActionSpec("/plan", "Adım adım uygulama planı oluştur"),
    SlashActionSpec("/compact", "Sohbet bağlamını sıkıştır ve özetle"),
    SlashActionSpec("/goal", "Uzun soluklu görevi tam bitene kadar sürdür"),
    SlashActionSpec("/grill-me", "Tasarım kararlarını netleştirmek için soru sor"),
    SlashActionSpec("/boost", "Derin analiz ve kapsamlı doğrulama uygula"),
    SlashActionSpec("/learn", "Kurulum veya davranışı kalıcı hale getir"),
    SlashActionSpec("/schedule", "Zamanlanmış görev veya hatırlatıcı kur"),
)

private val SheetRowShape = RoundedCornerShape(10.dp)
private val ApprovalCardShape = RoundedCornerShape(14.dp)
private val PreviewBoxShape = RoundedCornerShape(8.dp)
private val ActionButtonShape = RoundedCornerShape(9.dp)

@Composable
fun PendingApprovalBanner(
    pendingApprovalFlow: StateFlow<PendingApproval>,
    isExecutingFlow: StateFlow<Boolean>,
    onActionClick: (ApprovalAction) -> Unit,
) {
    val pending by pendingApprovalFlow.collectAsStateWithLifecycle()
    val isExecuting by isExecutingFlow.collectAsStateWithLifecycle()
    if (!pending.hasPending || pending.actions.isEmpty()) return

    val colors = ZenithTheme.colors
    val haptic = LocalHapticFeedback.current
    var lastAlertSignature by remember { mutableStateOf<String?>(null) }

    val signature = "${pending.title.orEmpty()}|${pending.commandPreview.orEmpty()}"
    LaunchedEffect(signature) {
        if (lastAlertSignature != signature) {
            lastAlertSignature = signature
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp),
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = ApprovalCardShape,
            color = colors.surfaceElevated,
            border = BorderStroke(1.dp, colors.warningBorder),
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(colors.statusWarning),
                    )
                    Text(
                        text = pending.title ?: "Onay Bekleyen İşlem",
                        color = colors.textPrimary,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (isExecuting) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                            color = colors.textMuted,
                        )
                    }
                }

                pending.commandPreview?.let { preview ->
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = PreviewBoxShape,
                        color = colors.surface,
                        border = BorderStroke(1.dp, colors.border),
                    ) {
                        Text(
                            text = preview,
                            color = colors.codeText,
                            fontSize = 11.5.sp,
                            fontFamily = FontFamily.Monospace,
                            lineHeight = 16.sp,
                            maxLines = 4,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                        )
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    pending.actions.take(3).forEach { action ->
                        val isDanger = action.style == "danger"
                        val isPrimary = action.style == "primary"
                        Button(
                            onClick = {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                onActionClick(action)
                            },
                            enabled = !isExecuting,
                            shape = ActionButtonShape,
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                            border = when {
                                isPrimary -> null
                                isDanger -> BorderStroke(1.dp, colors.errorBorder)
                                else -> BorderStroke(1.dp, colors.border)
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = when {
                                    isPrimary -> colors.accent
                                    isDanger -> colors.errorBg
                                    else -> colors.surface
                                },
                                contentColor = when {
                                    isPrimary -> colors.onAccent
                                    isDanger -> colors.errorText
                                    else -> colors.textPrimary
                                },
                            ),
                            modifier = Modifier.weight(1f),
                        ) {
                            Text(
                                text = action.label,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddContextBottomSheet(
    onDismiss: () -> Unit,
    onPickPhoneImage: () -> Unit,
    onPickPhoneFile: () -> Unit,
    onPickFiles: () -> Unit,
    onPickFolder: () -> Unit,
    onPickMentions: () -> Unit,
    onPickActions: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.surface,
        contentColor = colors.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "Bağlam Ekle",
                color = colors.textPrimary,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(bottom = 4.dp),
            )
            ContextMenuOptionRow(
                icon = Icons.Rounded.Image,
                title = "Telefondan Görsel",
                subtitle = "Galeriden ekran görüntüsü veya fotoğraf ekle",
                onClick = onPickPhoneImage,
            )
            ContextMenuOptionRow(
                icon = Icons.Rounded.AttachFile,
                title = "Telefondan Dosya",
                subtitle = "Cihazdan belge veya dosya ekle",
                onClick = onPickPhoneFile,
            )
            HorizontalDivider(
                color = colors.border,
                modifier = Modifier.padding(vertical = 2.dp),
            )
            ContextMenuOptionRow(
                icon = Icons.Rounded.Description,
                title = "Dosyalar",
                subtitle = "Çalışma alanından dosya ekle",
                onClick = onPickFiles,
            )
            ContextMenuOptionRow(
                icon = Icons.Rounded.Folder,
                title = "Klasör",
                subtitle = "Çalışma alanından klasör ekle",
                onClick = onPickFolder,
            )
            ContextMenuOptionRow(
                icon = Icons.Rounded.AlternateEmail,
                title = "@ Bahset (@ Mentions)",
                subtitle = "Dosya veya klasör referansı ekle",
                onClick = onPickMentions,
            )
            ContextMenuOptionRow(
                icon = Icons.Rounded.Terminal,
                title = "Eylemler",
                subtitle = "Slash komutu ekle (/plan, /compact, /goal...)",
                onClick = onPickActions,
            )
            Spacer(modifier = Modifier.height(10.dp))
        }
    }
}

@Composable
private fun ContextMenuOptionRow(
    icon: ImageVector,
    title: String,
    subtitle: String,
    onClick: () -> Unit,
) {
    val colors = ZenithTheme.colors
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clip(SheetRowShape)
            .clickable(onClick = onClick),
        shape = SheetRowShape,
        color = colors.surfaceElevated,
        border = BorderStroke(1.dp, colors.border),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = colors.textPrimary,
                modifier = Modifier.size(20.dp),
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    color = colors.textPrimary,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                )
                Text(
                    text = subtitle,
                    color = colors.textMuted,
                    fontSize = 12.sp,
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceTreePickerSheet(
    title: String,
    typeFilter: String,
    itemsFlow: StateFlow<List<WorkspaceTreeItem>>,
    isLoadingFlow: StateFlow<Boolean>,
    onSearch: (query: String, type: String) -> Unit,
    onSelectItem: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val items by itemsFlow.collectAsStateWithLifecycle()
    val isLoading by isLoadingFlow.collectAsStateWithLifecycle()
    var query by remember { mutableStateOf("") }

    LaunchedEffect(typeFilter) {
        onSearch(query, typeFilter)
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.surface,
        contentColor = colors.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = title,
                color = colors.textPrimary,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
            )

            OutlinedTextField(
                value = query,
                onValueChange = { next ->
                    query = next
                    onSearch(next, typeFilter)
                },
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Dosya veya klasör ara...") },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Rounded.Search,
                        contentDescription = null,
                        tint = colors.textMuted,
                        modifier = Modifier.size(18.dp),
                    )
                },
                singleLine = true,
                shape = SheetRowShape,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = colors.textPrimary,
                    unfocusedTextColor = colors.textPrimary,
                    focusedContainerColor = colors.surfaceElevated,
                    unfocusedContainerColor = colors.surfaceElevated,
                    focusedBorderColor = colors.borderActive,
                    unfocusedBorderColor = colors.border,
                    focusedPlaceholderColor = colors.textMuted,
                    unfocusedPlaceholderColor = colors.textMuted,
                    cursorColor = colors.textPrimary,
                ),
            )

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 180.dp, max = 360.dp),
            ) {
                when {
                    isLoading && items.isEmpty() -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(180.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(22.dp),
                                strokeWidth = 2.dp,
                                color = colors.textMuted,
                            )
                        }
                    }

                    items.isEmpty() -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(160.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "Eşleşen dosya veya klasör bulunamadı.",
                                color = colors.textMuted,
                                fontSize = 13.sp,
                            )
                        }
                    }

                    else -> {
                        LazyColumn(
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            items(items, key = { it.path }) { entry ->
                                val isFolder = entry.type == "folder"
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(SheetRowShape)
                                        .background(colors.surfaceElevated)
                                        .clickable {
                                            onSelectItem(entry.path)
                                            onDismiss()
                                        }
                                        .padding(horizontal = 12.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(
                                        imageVector = if (isFolder) Icons.Rounded.Folder else Icons.Rounded.Description,
                                        contentDescription = null,
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(18.dp),
                                    )
                                    Text(
                                        text = "@${entry.path}",
                                        color = colors.textPrimary,
                                        fontSize = 13.sp,
                                        fontFamily = FontFamily.Monospace,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SlashActionsSheet(
    onSelectCommand: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.surface,
        contentColor = colors.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "Eylemler",
                color = colors.textPrimary,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(bottom = 4.dp),
            )
            SLASH_ACTIONS.forEach { spec ->
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(SheetRowShape)
                        .clickable {
                            onSelectCommand(spec.command)
                            onDismiss()
                        },
                    shape = SheetRowShape,
                    color = colors.surfaceElevated,
                    border = BorderStroke(1.dp, colors.border),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Bolt,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(17.dp),
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = spec.command,
                                color = colors.textPrimary,
                                fontSize = 13.5.sp,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Text(
                                text = spec.description,
                                color = colors.textMuted,
                                fontSize = 12.sp,
                            )
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelSelectorBottomSheet(
    composerState: ComposerState,
    onSelectModel: (String) -> Unit,
    onRefresh: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.surface,
        contentColor = colors.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Model Seç",
                    color = colors.textPrimary,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                IconButton(
                    onClick = onRefresh,
                    modifier = Modifier.size(32.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "Yenile",
                        tint = colors.textMuted,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }

            composerState.availableModels.forEach { model ->
                val selected = model.equals(composerState.currentModel, ignoreCase = true)
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(SheetRowShape)
                        .clickable {
                            onSelectModel(model)
                            onDismiss()
                        },
                    shape = SheetRowShape,
                    color = if (selected) colors.accentSoft else colors.surfaceElevated,
                    border = BorderStroke(1.dp, if (selected) colors.borderActive else colors.border),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = model,
                            color = colors.textPrimary,
                            fontSize = 14.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            modifier = Modifier.weight(1f),
                        )
                        if (selected) {
                            Icon(
                                imageVector = Icons.Rounded.Check,
                                contentDescription = "Seçili",
                                tint = colors.textPrimary,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PermissionModeBottomSheet(
    currentMode: String,
    onSelectMode: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.surface,
        contentColor = colors.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "Yerel İzin Modu",
                color = colors.textPrimary,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(bottom = 2.dp),
            )
            HorizontalDivider(color = colors.border, thickness = 1.dp)
            Spacer(modifier = Modifier.height(2.dp))

            PERMISSION_MODE_SPECS.forEach { spec ->
                val selected = spec.id.equals(currentMode, ignoreCase = true)
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(SheetRowShape)
                        .clickable {
                            onSelectMode(spec.id)
                            onDismiss()
                        },
                    shape = SheetRowShape,
                    color = if (selected) colors.accentSoft else colors.surfaceElevated,
                    border = BorderStroke(1.dp, if (selected) colors.borderActive else colors.border),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 11.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Shield,
                            contentDescription = null,
                            tint = if (selected) colors.textPrimary else colors.textMuted,
                            modifier = Modifier.size(18.dp),
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = spec.title,
                                color = colors.textPrimary,
                                fontSize = 14.sp,
                                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            )
                            Text(
                                text = spec.description,
                                color = colors.textMuted,
                                fontSize = 12.sp,
                            )
                        }
                        if (selected) {
                            Icon(
                                imageVector = Icons.Rounded.Check,
                                contentDescription = "Seçili",
                                tint = colors.textPrimary,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
        }
    }
}
