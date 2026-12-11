package com.antigravity.remote.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.DesktopWindows
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.antigravity.remote.data.AntigravityWindow
import com.antigravity.remote.data.ConnectionStateKind
import com.antigravity.remote.data.TaskHistoryItem
import com.antigravity.remote.ui.theme.ZenithTheme

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DispatchScreen(
    state: RemoteUiState,
    taskHistory: List<TaskHistoryItem>,
    onOpenConnection: () -> Unit,
    onRefreshWindows: () -> Unit,
    onRefreshTaskHistory: () -> Unit,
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
        if (state.connectionStatus.kind != ConnectionStateKind.CONNECTED &&
            state.connectionStatus.kind != ConnectionStateKind.CHECKING
        ) {
            ConnectionWarningBanner(
                status = state.connectionStatus,
                onOpenConnection = onOpenConnection,
            )
        }

        // Card 1: Open Windows
        NeutralCard {
            Row(
                modifier = ScreenFillMaxWidthModifier,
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
                    modifier = ScreenFillMaxWidthModifier,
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
                modifier = ScreenFillMaxWidthModifier,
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
                modifier = ScreenFillMaxWidthModifier,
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
                modifier = ScreenFillMaxWidthModifier.height(48.dp),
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

        // Card 3: Task History
        NeutralCard {
            Row(
                modifier = ScreenFillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Son Görev Geçmişi",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                )
                IconButton(onClick = onRefreshTaskHistory, modifier = Modifier.size(32.dp)) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "Yenile",
                        tint = colors.textPrimary,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
            Spacer(modifier = Modifier.height(8.dp))
            if (taskHistory.isEmpty()) {
                Text(
                    text = "Henüz kaydedilmiş görev geçmişi yok.",
                    color = colors.textMuted,
                    fontSize = 13.sp,
                )
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    taskHistory.take(15).forEach { task ->
                        Surface(
                            shape = CardShape10,
                            color = colors.surfaceElevated,
                            border = border,
                            modifier = ScreenFillMaxWidthModifier,
                        ) {
                            Column(
                                modifier = Modifier.padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(3.dp),
                            ) {
                                Row(
                                    modifier = ScreenFillMaxWidthModifier,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        text = task.projectName.ifBlank { "Genel" },
                                        color = colors.textPrimary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                    Text(
                                        text = task.status,
                                        color = if (task.status == "completed") {
                                            colors.statusConnected
                                        } else {
                                            colors.textMuted
                                        },
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace,
                                    )
                                }
                                Text(
                                    text = task.title,
                                    color = colors.textMuted,
                                    fontSize = 12.sp,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }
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
        modifier = ScreenFillMaxWidthModifier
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
