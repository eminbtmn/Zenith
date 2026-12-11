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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Fingerprint
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.antigravity.remote.data.ConnectionStateKind
import com.antigravity.remote.data.DeviceSessionInfo
import com.antigravity.remote.data.SettingsStorage
import com.antigravity.remote.ui.theme.AppThemeMode
import com.antigravity.remote.ui.theme.ZenithTheme
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

@Composable
internal fun ConnectionScreen(
    state: RemoteUiState,
    themeMode: AppThemeMode,
    isOnline: Boolean,
    biometricEnabled: Boolean,
    sessionExpiresAt: String,
    sessions: List<DeviceSessionInfo>,
    currentSessionId: String?,
    onSelectThemeMode: (AppThemeMode) -> Unit,
    onBaseUrlChange: (String) -> Unit,
    onResetDefaultUrl: () -> Unit,
    onBridgeTokenChange: (String) -> Unit,
    onToggleTokenVisibility: () -> Unit,
    onTestConnection: () -> Unit,
    onQrScanned: (String?) -> Unit,
    onQrScanError: (String) -> Unit,
    onDismissQrError: () -> Unit,
    onSetBiometricEnabled: (Boolean) -> Unit,
    onRefreshSessions: () -> Unit,
    onRevokeSession: (String) -> Unit,
    onSecurityBlocked: (String, String) -> Unit,
    onOpenLogs: () -> Unit,
) {
    val context = LocalContext.current
    val colors = ZenithTheme.colors
    val border = if (colors.isDark) DarkHairlineBorder else LightHairlineBorder

    LaunchedEffect(state.connectionStatus.kind) {
        if (state.connectionStatus.kind == ConnectionStateKind.CONNECTED) {
            onRefreshSessions()
        }
    }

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
                modifier = ScreenFillMaxWidthModifier.height(48.dp),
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
                    modifier = ScreenFillMaxWidthModifier,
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
                modifier = ScreenFillMaxWidthModifier,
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
                modifier = ScreenFillMaxWidthModifier,
                label = { Text("Köprü Tokeni") },
                placeholder = { Text("Otomatik QR oturum anahtarı") },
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
                text = "Token Android Keystore donanım anahtarı ile şifrelenerek saklanır.",
                fontSize = 12.sp,
                color = colors.textMuted,
            )

            Spacer(modifier = Modifier.height(16.dp))

            Button(
                onClick = onTestConnection,
                enabled = !state.isTestingConnection,
                modifier = ScreenFillMaxWidthModifier.height(48.dp),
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
                modifier = ScreenFillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Bağlantı Tanılama",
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

            Spacer(modifier = Modifier.height(8.dp))
            val latencyText = state.connectionStatus.latencyMs?.let { "$it ms" } ?: "-"
            val networkText = if (isOnline) "Çevrimiçi" else "Çevrimdışı"
            Text(
                text = "Ağ: $networkText • Gecikme: $latencyText",
                fontSize = 12.sp,
                fontFamily = FontFamily.Monospace,
                color = colors.textMuted,
            )

            if (sessionExpiresAt.isNotBlank()) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Oturum Bitişi: $sessionExpiresAt",
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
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
                Spacer(modifier = Modifier.height(10.dp))
                OutlinedButton(
                    onClick = onOpenLogs,
                    shape = CardShape10,
                    border = border,
                    modifier = ScreenFillMaxWidthModifier,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.History,
                        contentDescription = null,
                        tint = colors.textPrimary,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = "Güvenlik Denetim Günlüklerini Gör",
                        color = colors.textPrimary,
                        fontSize = 13.sp,
                    )
                }
            }
        }

        NeutralCard {
            Row(
                modifier = ScreenFillMaxWidthModifier,
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Fingerprint,
                        contentDescription = null,
                        tint = colors.textPrimary,
                        modifier = Modifier.size(22.dp),
                    )
                    Column {
                        Text(
                            text = "Biyometrik Onay Kilidi",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textPrimary,
                        )
                        Text(
                            text = "Onay, izin modu ve oturum iptali için parmak izi/PIN iste",
                            fontSize = 12.sp,
                            color = colors.textMuted,
                        )
                    }
                }
                Switch(
                    checked = biometricEnabled,
                    onCheckedChange = { enabled ->
                        if (enabled) {
                            BiometricGuard.authenticateIfEnabled(
                                context = context,
                                enabled = true,
                                title = "Zenith Biyometrik Kilit",
                                subtitle = "Hassas işlemler için cihaz doğrulamasını aç",
                                onAuthorized = { onSetBiometricEnabled(true) },
                                onDenied = { reason ->
                                    onSecurityBlocked("Biyometrik Doğrulama", reason)
                                },
                            )
                        } else {
                            onSetBiometricEnabled(false)
                        }
                    },
                )
            }
        }

        if (state.connectionStatus.kind == ConnectionStateKind.CONNECTED) {
            NeutralCard {
                Row(
                    modifier = ScreenFillMaxWidthModifier,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Aktif Cihaz Oturumları",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                    )
                    IconButton(onClick = onRefreshSessions, modifier = Modifier.size(32.dp)) {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = "Yenile",
                            tint = colors.textPrimary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                Spacer(modifier = Modifier.height(8.dp))
                if (sessions.isEmpty()) {
                    Text(
                        text = "Kayıtlı aktif oturum bilgisi alınamadı.",
                        color = colors.textMuted,
                        fontSize = 13.sp,
                    )
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        sessions.forEach { session ->
                            val isCurrent = currentSessionId != null && session.id == currentSessionId
                            Surface(
                                shape = CardShape10,
                                color = colors.surfaceElevated,
                                border = border,
                                modifier = ScreenFillMaxWidthModifier,
                            ) {
                                Row(
                                    modifier = Modifier.padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = if (isCurrent) {
                                                "${session.deviceName} (Bu Cihaz)"
                                            } else {
                                                session.deviceName
                                            },
                                            color = colors.textPrimary,
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.Medium,
                                        )
                                        Text(
                                            text = "${session.deviceId} • ${session.status}",
                                            color = colors.textMuted,
                                            fontSize = 11.sp,
                                            fontFamily = FontFamily.Monospace,
                                        )
                                    }
                                    if (session.status == "active") {
                                        TextButton(
                                            onClick = {
                                                BiometricGuard.authenticateIfEnabled(
                                                    context = context,
                                                    enabled = biometricEnabled,
                                                    title = "Oturumu İptal Et",
                                                    subtitle = "${session.deviceName} oturumu kapatılsın mı?",
                                                    onAuthorized = { onRevokeSession(session.id) },
                                                    onDenied = { reason ->
                                                        onSecurityBlocked("Doğrulama Gerekli", reason)
                                                    },
                                                )
                                            },
                                        ) {
                                            Text(
                                                text = "İptal Et",
                                                color = colors.errorText,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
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
        modifier = ScreenFillMaxWidthModifier,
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
