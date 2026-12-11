package com.antigravity.remote.ui

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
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
import com.antigravity.remote.data.AgentActivityStatus
import com.antigravity.remote.data.AuditLogEntry
import com.antigravity.remote.data.GitDiffInfo
import com.antigravity.remote.data.GitStatusInfo
import com.antigravity.remote.ui.theme.ZenithTheme

@Composable
internal fun AgentControlBar(
    agentStatus: AgentActivityStatus,
    gitStatus: GitStatusInfo,
    isStopping: Boolean,
    isPollingReplies: Boolean,
    onStopGeneration: () -> Unit,
    onOpenGitDiff: () -> Unit,
    onOpenLogs: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    val stateColor = when (agentStatus.state) {
        "working" -> colors.statusConnected
        "waiting_approval" -> colors.statusWarning
        "error" -> colors.statusError
        "completed" -> colors.statusConnected
        else -> colors.textMuted
    }
    val canStop = (agentStatus.state == "working" || isPollingReplies) && !isStopping
    val changedCount = maxOf(gitStatus.changedFiles.size, agentStatus.changedFileCount)

    Surface(
        color = colors.surface,
        modifier = ScreenFillMaxWidthModifier,
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(stateColor),
                    )
                    Text(
                        text = agentStatus.stateLabel.ifBlank { "Hazır" },
                        color = colors.textPrimary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val branch = gitStatus.branch ?: agentStatus.branch
                    if (!branch.isNullOrBlank()) {
                        Text(
                            text = "• $branch",
                            color = colors.textMuted,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }

                Surface(
                    shape = CardShape10,
                    color = colors.surfaceElevated,
                    border = border,
                    modifier = Modifier
                        .clip(CardShape10)
                        .clickable(onClick = onOpenGitDiff),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Code,
                            contentDescription = "Git Diff",
                            tint = colors.textMuted,
                            modifier = Modifier.size(13.dp),
                        )
                        Text(
                            text = if (changedCount > 0) "Git ($changedCount)" else "Git",
                            color = colors.textPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }

                Surface(
                    shape = CardShape10,
                    color = colors.surfaceElevated,
                    border = border,
                    modifier = Modifier
                        .clip(CardShape10)
                        .clickable(onClick = onOpenLogs),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.History,
                            contentDescription = "Günlükler",
                            tint = colors.textMuted,
                            modifier = Modifier.size(13.dp),
                        )
                        Text(
                            text = "Log",
                            color = colors.textPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }

                if (canStop || isStopping) {
                    Surface(
                        shape = CardShape10,
                        color = colors.errorBg,
                        border = BorderStroke(1.dp, colors.errorBorder),
                        modifier = Modifier
                            .clip(CardShape10)
                            .clickable(enabled = !isStopping, onClick = onStopGeneration),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            if (isStopping) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(11.dp),
                                    strokeWidth = 1.5.dp,
                                    color = colors.errorText,
                                )
                            } else {
                                Icon(
                                    imageVector = Icons.Rounded.Stop,
                                    contentDescription = "Durdur",
                                    tint = colors.errorText,
                                    modifier = Modifier.size(13.dp),
                                )
                            }
                            Text(
                                text = "Durdur",
                                color = colors.errorText,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
            HorizontalDivider(thickness = 1.dp, color = colors.border)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun GitDiffBottomSheet(
    gitStatus: GitStatusInfo,
    gitDiff: GitDiffInfo?,
    isLoading: Boolean,
    onRefresh: () -> Unit,
    onSelectFileDiff: (String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        contentColor = colors.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = ScreenFillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Çalışma Alanı Git Durumu",
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                    )
                    val branchText = gitStatus.branch ?: "Git deposu"
                    Text(
                        text = "$branchText • ${gitStatus.stagedCount} staged • ${gitStatus.unstagedCount} unstaged • ${gitStatus.untrackedCount} yeni",
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }
                IconButton(onClick = onRefresh) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "Yenile",
                        tint = colors.textPrimary,
                    )
                }
                IconButton(onClick = onDismiss) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Kapat",
                        tint = colors.textMuted,
                    )
                }
            }

            if (gitStatus.changedFiles.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    FilterChip(
                        selected = gitDiff?.filePath == null,
                        onClick = { onSelectFileDiff(null) },
                        label = { Text("Tümü (${gitStatus.changedFiles.size})", fontSize = 12.sp) },
                        colors = FilterChipDefaults.filterChipColors(
                            containerColor = colors.surfaceElevated,
                            labelColor = colors.textPrimary,
                            selectedContainerColor = colors.accent,
                            selectedLabelColor = colors.onAccent,
                        ),
                    )
                    gitStatus.changedFiles.take(16).forEach { file ->
                        val selected = gitDiff?.filePath == file.path
                        FilterChip(
                            selected = selected,
                            onClick = { onSelectFileDiff(file.path) },
                            label = {
                                Text(
                                    text = "${file.status} ${file.path.substringAfterLast('/')}",
                                    fontSize = 11.sp,
                                    fontFamily = FontFamily.Monospace,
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
                        )
                    }
                }
            }

            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 180.dp, max = 380.dp),
                shape = CardShape12,
                color = colors.codeBodyBg,
                border = border,
            ) {
                if (isLoading) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(180.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(22.dp),
                            strokeWidth = 2.dp,
                            color = colors.textPrimary,
                        )
                    }
                } else {
                    val diffContent = gitDiff?.diff?.takeIf { it.isNotBlank() }
                        ?: if (!gitStatus.isGitRepo) {
                            "Bu çalışma alanı bir Git deposu değil."
                        } else {
                            "Çalışma alanında bekleyen değişiklik bulunamadı."
                        }
                    val vScroll = rememberScrollState()
                    val hScroll = rememberScrollState()
                    Column(
                        modifier = Modifier
                            .padding(12.dp)
                            .verticalScroll(vScroll)
                            .horizontalScroll(hScroll),
                    ) {
                        diffContent.lines().forEach { line ->
                            val lineColor = when {
                                line.startsWith("+") && !line.startsWith("+++") -> colors.statusConnected
                                line.startsWith("-") && !line.startsWith("---") -> colors.statusError
                                line.startsWith("@@") -> colors.textPrimary
                                else -> colors.codeText
                            }
                            Text(
                                text = line,
                                color = lineColor,
                                fontSize = 11.sp,
                                lineHeight = 16.sp,
                                fontFamily = FontFamily.Monospace,
                            )
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(14.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BridgeLogsBottomSheet(
    logs: List<AuditLogEntry>,
    onRefresh: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        contentColor = colors.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = ScreenFillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text(
                        text = "Köprü Denetim Günlüğü",
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                    )
                    Text(
                        text = "Hassas token ve prompt içerikleri gizlenmiştir",
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }
                Row {
                    IconButton(onClick = onRefresh) {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = "Yenile",
                            tint = colors.textPrimary,
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "Kapat",
                            tint = colors.textMuted,
                        )
                    }
                }
            }

            if (logs.isEmpty()) {
                Surface(
                    shape = CardShape10,
                    color = colors.surfaceElevated,
                    border = border,
                    modifier = ScreenFillMaxWidthModifier,
                ) {
                    Text(
                        text = "Henüz kaydedilmiş köprü olayı yok.",
                        color = colors.textMuted,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(14.dp),
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 380.dp),
                    contentPadding = PaddingValues(bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(logs, key = { it.id }) { entry ->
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
                                        text = entry.event,
                                        color = colors.textPrimary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        fontFamily = FontFamily.Monospace,
                                    )
                                    Text(
                                        text = entry.status?.let { "HTTP $it" } ?: entry.ip,
                                        color = colors.textMuted,
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace,
                                    )
                                }
                                if (!entry.method.isNullOrBlank() || !entry.path.isNullOrBlank()) {
                                    Text(
                                        text = "${entry.method.orEmpty()} ${entry.path.orEmpty()}".trim(),
                                        color = colors.textMuted,
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace,
                                    )
                                }
                                if (!entry.detail.isNullOrBlank()) {
                                    Text(
                                        text = entry.detail,
                                        color = colors.textMuted,
                                        fontSize = 11.sp,
                                    )
                                }
                            }
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
        }
    }
}
