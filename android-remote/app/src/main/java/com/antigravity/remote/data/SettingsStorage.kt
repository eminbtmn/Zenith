package com.antigravity.remote.data

import android.content.Context
import com.antigravity.remote.ui.theme.AppThemeMode
import org.json.JSONArray
import java.util.UUID

/**
 * Persists connection settings securely; session tokens are stored using Android Keystore encryption.
 */
class SettingsStorage(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(
        PREFS_NAME,
        Context.MODE_PRIVATE,
    )
    private val secureTokenStore = SecureTokenStore(context)

    var baseUrl: String
        get() = prefs.getString(KEY_BASE_URL, DEFAULT_BASE_URL) ?: DEFAULT_BASE_URL
        set(value) {
            prefs.edit().putString(KEY_BASE_URL, value.trim()).apply()
        }

    var bridgeToken: String
        get() = secureTokenStore.readToken(prefs, KEY_LEGACY_BRIDGE_TOKEN)
        set(value) {
            secureTokenStore.writeToken(value)
        }

    var sessionExpiresAt: String
        get() = prefs.getString(KEY_SESSION_EXPIRES_AT, "") ?: ""
        set(value) {
            prefs.edit().putString(KEY_SESSION_EXPIRES_AT, value.trim()).apply()
        }

    var biometricEnabled: Boolean
        get() = prefs.getBoolean(KEY_BIOMETRIC_ENABLED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_BIOMETRIC_ENABLED, value).apply()
        }

    val deviceId: String
        get() {
            val existing = prefs.getString(KEY_DEVICE_ID, null)?.trim()
            if (!existing.isNullOrEmpty()) return existing
            val created = "android_${UUID.randomUUID().toString().replace("-", "").take(12)}"
            prefs.edit().putString(KEY_DEVICE_ID, created).apply()
            return created
        }

    var lastProjectName: String
        get() = prefs.getString(KEY_LAST_PROJECT, "") ?: ""
        set(value) {
            prefs.edit().putString(KEY_LAST_PROJECT, value.trim()).apply()
        }

    var themeMode: AppThemeMode
        get() = AppThemeMode.fromStorage(prefs.getString(KEY_THEME_MODE, null))
        set(value) {
            prefs.edit().putString(KEY_THEME_MODE, value.storageValue).apply()
        }

    fun getRecentProjects(): List<String> {
        val raw = prefs.getString(KEY_RECENT_PROJECTS, null) ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            buildList {
                for (i in 0 until array.length()) {
                    val item = array.optString(i, "").trim()
                    if (item.isNotEmpty() && !contains(item)) {
                        add(item)
                    }
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun recordRecentProject(projectName: String): List<String> {
        val clean = projectName.trim()
        if (clean.isEmpty()) return getRecentProjects()

        lastProjectName = clean
        val updated = buildList {
            add(clean)
            for (existing in getRecentProjects()) {
                if (!existing.equals(clean, ignoreCase = true) && size < MAX_RECENT_PROJECTS) {
                    add(existing)
                }
            }
        }

        val jsonArray = JSONArray()
        updated.forEach { jsonArray.put(it) }
        prefs.edit().putString(KEY_RECENT_PROJECTS, jsonArray.toString()).apply()
        return updated
    }

    companion object {
        const val DEFAULT_BASE_URL = ""
        const val PLACEHOLDER_BASE_URL = "https://<tunnel>.trycloudflare.com"
        private const val PREFS_NAME = "antigravity_remote_prefs"
        private const val KEY_BASE_URL = "base_url"
        private const val KEY_LEGACY_BRIDGE_TOKEN = "bridge_token"
        private const val KEY_SESSION_EXPIRES_AT = "session_expires_at"
        private const val KEY_BIOMETRIC_ENABLED = "biometric_enabled"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_LAST_PROJECT = "last_project"
        private const val KEY_THEME_MODE = "theme_mode"
        private const val KEY_RECENT_PROJECTS = "recent_projects"
        private const val MAX_RECENT_PROJECTS = 8
    }
}
