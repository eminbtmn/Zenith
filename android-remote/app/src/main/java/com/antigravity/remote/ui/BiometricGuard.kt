package com.antigravity.remote.ui

import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal

/**
 * Optional platform biometric / device-credential prompt for sensitive remote actions.
 */
object BiometricGuard {

    @Suppress("DEPRECATION")
    fun authenticateIfEnabled(
        context: Context,
        enabled: Boolean,
        title: String,
        subtitle: String,
        onAuthorized: () -> Unit,
        onDenied: (String) -> Unit,
    ) {
        if (!enabled) {
            onAuthorized()
            return
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            onAuthorized()
            return
        }

        try {
            val builder = BiometricPrompt.Builder(context)
                .setTitle(title)
                .setSubtitle(subtitle)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG or
                        BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL,
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setDeviceCredentialAllowed(true)
            } else {
                builder.setNegativeButton("İptal", context.mainExecutor) { _, _ ->
                    onDenied("Biyometrik doğrulama iptal edildi.")
                }
            }

            val prompt = builder.build()
            val cancellationSignal = CancellationSignal()
            prompt.authenticate(
                cancellationSignal,
                context.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) {
                        onAuthorized()
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                        val msg = errString?.toString()?.takeIf { it.isNotBlank() }
                            ?: "Doğrulama tamamlanamadı."
                        onDenied(msg)
                    }

                    override fun onAuthenticationFailed() {
                        // System prompt keeps listening until success or cancel/error
                    }
                },
            )
        } catch (t: Throwable) {
            onDenied(t.message ?: "Biyometrik doğrulama başlatılamadı.")
        }
    }
}
