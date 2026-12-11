package com.antigravity.remote.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

enum class AppThemeMode(val storageValue: String) {
    DARK("dark"),
    LIGHT("light"),
    SYSTEM("system");

    companion object {
        fun fromStorage(raw: String?): AppThemeMode = when (raw?.trim()?.lowercase()) {
            "light" -> LIGHT
            "system" -> SYSTEM
            else -> DARK
        }
    }
}

@Immutable
data class ZenithPalette(
    val isDark: Boolean,
    val background: Color,
    val surface: Color,
    val surfaceElevated: Color,
    val border: Color,
    val borderActive: Color,
    val textPrimary: Color,
    val textMuted: Color,
    val accent: Color,
    val onAccent: Color,
    val accentSoft: Color,
    val accentText: Color,
    val codeHeaderBg: Color,
    val codeBodyBg: Color,
    val codeText: Color,
    val inlineCodeText: Color,
    val quoteBg: Color,
    val statusConnected: Color,
    val statusWarning: Color,
    val statusError: Color,
    val successBg: Color,
    val successBorder: Color,
    val successText: Color,
    val warningBg: Color,
    val warningBorder: Color,
    val warningText: Color,
    val errorBg: Color,
    val errorBorder: Color,
    val errorText: Color,
)

val ObsidianDarkPalette = ZenithPalette(
    isDark = true,
    background = Color(0xFF0E0F12),
    surface = Color(0xFF141519),
    surfaceElevated = Color(0xFF1A1C21),
    border = Color(0xFF262830),
    borderActive = Color(0xFF3E4250),
    textPrimary = Color(0xFFECEEF2),
    textMuted = Color(0xFF8A8F9B),
    accent = Color(0xFFF3F4F6),
    onAccent = Color(0xFF0E0F12),
    accentSoft = Color(0xFF22242C),
    accentText = Color(0xFFECEEF2),
    codeHeaderBg = Color(0xFF181A20),
    codeBodyBg = Color(0xFF141519),
    codeText = Color(0xFFE2E5EC),
    inlineCodeText = Color(0xFFCBD5E1),
    quoteBg = Color(0xFF141519),
    statusConnected = Color(0xFF34D399),
    statusWarning = Color(0xFFFBBF24),
    statusError = Color(0xFFF87171),
    successBg = Color(0xFF0F241C),
    successBorder = Color(0xFF1E4736),
    successText = Color(0xFF34D399),
    warningBg = Color(0xFF261E0F),
    warningBorder = Color(0xFF4D3B1A),
    warningText = Color(0xFFFBBF24),
    errorBg = Color(0xFF281316),
    errorBorder = Color(0xFF522328),
    errorText = Color(0xFFF87171),
)

val CleanLightPalette = ZenithPalette(
    isDark = false,
    background = Color(0xFFFFFFFF),
    surface = Color(0xFFF7F8FA),
    surfaceElevated = Color(0xFFF1F3F6),
    border = Color(0xFFE4E6EC),
    borderActive = Color(0xFFC5C9D4),
    textPrimary = Color(0xFF111318),
    textMuted = Color(0xFF646A78),
    accent = Color(0xFF14161B),
    onAccent = Color(0xFFFFFFFF),
    accentSoft = Color(0xFFEBEEF3),
    accentText = Color(0xFF111318),
    codeHeaderBg = Color(0xFFEEEFF3),
    codeBodyBg = Color(0xFFF6F7F9),
    codeText = Color(0xFF1E222B),
    inlineCodeText = Color(0xFF334155),
    quoteBg = Color(0xFFF7F8FA),
    statusConnected = Color(0xFF10B981),
    statusWarning = Color(0xFFD97706),
    statusError = Color(0xFFDC2626),
    successBg = Color(0xFFECFDF5),
    successBorder = Color(0xFFA7F3D0),
    successText = Color(0xFF047857),
    warningBg = Color(0xFFFFFBEB),
    warningBorder = Color(0xFFFDE68A),
    warningText = Color(0xFFB45309),
    errorBg = Color(0xFFFEF2F2),
    errorBorder = Color(0xFFFECACA),
    errorText = Color(0xFFB91C1C),
)

val LocalZenithPalette = staticCompositionLocalOf { ObsidianDarkPalette }

object ZenithTheme {
    val colors: ZenithPalette
        @Composable
        @ReadOnlyComposable
        get() = LocalZenithPalette.current
}

private val ObsidianDarkColorScheme = darkColorScheme(
    primary = ObsidianDarkPalette.accent,
    onPrimary = ObsidianDarkPalette.onAccent,
    primaryContainer = ObsidianDarkPalette.accentSoft,
    onPrimaryContainer = ObsidianDarkPalette.accentText,
    secondary = ObsidianDarkPalette.accentText,
    onSecondary = ObsidianDarkPalette.background,
    background = ObsidianDarkPalette.background,
    onBackground = ObsidianDarkPalette.textPrimary,
    surface = ObsidianDarkPalette.surface,
    onSurface = ObsidianDarkPalette.textPrimary,
    surfaceVariant = ObsidianDarkPalette.surfaceElevated,
    onSurfaceVariant = ObsidianDarkPalette.textMuted,
    outline = ObsidianDarkPalette.border,
    error = ObsidianDarkPalette.errorText,
    onError = ObsidianDarkPalette.errorBg,
)

private val CleanLightColorScheme = lightColorScheme(
    primary = CleanLightPalette.accent,
    onPrimary = CleanLightPalette.onAccent,
    primaryContainer = CleanLightPalette.accentSoft,
    onPrimaryContainer = CleanLightPalette.accentText,
    secondary = CleanLightPalette.accentText,
    onSecondary = CleanLightPalette.background,
    background = CleanLightPalette.background,
    onBackground = CleanLightPalette.textPrimary,
    surface = CleanLightPalette.surface,
    onSurface = CleanLightPalette.textPrimary,
    surfaceVariant = CleanLightPalette.surfaceElevated,
    onSurfaceVariant = CleanLightPalette.textMuted,
    outline = CleanLightPalette.border,
    error = CleanLightPalette.errorText,
    onError = CleanLightPalette.errorBg,
)

@Composable
fun AntigravityTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit,
) {
    val palette = if (darkTheme) ObsidianDarkPalette else CleanLightPalette
    val colorScheme = if (darkTheme) ObsidianDarkColorScheme else CleanLightColorScheme
    CompositionLocalProvider(LocalZenithPalette provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            content = content,
        )
    }
}
