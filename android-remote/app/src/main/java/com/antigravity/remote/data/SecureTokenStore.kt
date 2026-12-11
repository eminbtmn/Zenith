package com.antigravity.remote.data

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Encrypts and decrypts the bridge session token using a hardware/Keystore-backed AES-GCM-256 key.
 */
class SecureTokenStore(context: Context) {

    private val encryptedPrefs: SharedPreferences = context.applicationContext.getSharedPreferences(
        SECURE_PREFS_NAME,
        Context.MODE_PRIVATE,
    )

    fun readToken(legacyPrefs: SharedPreferences, legacyKey: String): String {
        val stored = encryptedPrefs.getString(KEY_ENC_TOKEN, null)
        if (!stored.isNullOrBlank()) {
            decrypt(stored)?.let { decrypted ->
                if (legacyPrefs.contains(legacyKey)) {
                    legacyPrefs.edit().remove(legacyKey).apply()
                }
                return decrypted
            }
        }

        // One-time migration from legacy plaintext SharedPreferences -> Keystore encrypted store.
        val legacyPlaintext = legacyPrefs.getString(legacyKey, null)?.trim().orEmpty()
        if (legacyPlaintext.isNotEmpty()) {
            writeToken(legacyPlaintext)
            legacyPrefs.edit().remove(legacyKey).apply()
            return legacyPlaintext
        }
        return ""
    }

    fun writeToken(token: String) {
        val clean = token.trim()
        if (clean.isEmpty()) {
            encryptedPrefs.edit().remove(KEY_ENC_TOKEN).apply()
            return
        }
        val payload = encrypt(clean)
        if (payload != null) {
            encryptedPrefs.edit().putString(KEY_ENC_TOKEN, payload).apply()
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            ANDROID_KEYSTORE,
        )
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private fun encrypt(plaintext: String): String? = try {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
        val ivB64 = Base64.encodeToString(iv, Base64.NO_WRAP)
        val dataB64 = Base64.encodeToString(encrypted, Base64.NO_WRAP)
        "$ivB64:$dataB64"
    } catch (_: Exception) {
        null
    }

    private fun decrypt(encoded: String): String? {
        return try {
            val parts = encoded.split(":", limit = 2)
            if (parts.size != 2) return null
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            val spec = GCMParameterSpec(GCM_TAG_BITS, iv)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), spec)
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "zenith_bridge_token_key"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_TAG_BITS = 128
        private const val SECURE_PREFS_NAME = "zenith_secure_prefs"
        private const val KEY_ENC_TOKEN = "enc_bridge_token"
    }
}
