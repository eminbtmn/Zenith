package com.antigravity.remote.data

import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToLong

object ConnectionReliability {

    private const val INITIAL_BACKOFF_MS = 1_500L
    private const val MAX_BACKOFF_MS = 30_000L

    /**
     * Checks whether cleartext HTTP is acceptable for an explicit local development host.
     * Public domains must use HTTPS.
     */
    fun isLocalHost(host: String): Boolean {
        val clean = host.trim().lowercase().removePrefix("[").removeSuffix("]")
        if (clean == "localhost" || clean == "127.0.0.1" || clean == "10.0.2.2" || clean == "::1") {
            return true
        }
        if (clean.startsWith("192.168.") || clean.startsWith("10.")) {
            return true
        }
        val parts = clean.split(".")
        if (parts.size == 4 && parts[0] == "172") {
            val second = parts[1].toIntOrNull()
            if (second != null && second in 16..31) {
                return true
            }
        }
        return false
    }

    /**
     * Normalizes a server URL while enforcing HTTPS for non-local hosts.
     */
    fun normalizeAndValidateUrl(raw: String): String? {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) return null

        val hasExplicitHttp = trimmed.startsWith("http://", ignoreCase = true)
        val hasExplicitHttps = trimmed.startsWith("https://", ignoreCase = true)
        if (trimmed.contains("://") && !hasExplicitHttp && !hasExplicitHttps) {
            return null
        }
        val hostPart = trimmed
            .removePrefix("http://")
            .removePrefix("https://")
            .substringBefore('/')
            .substringBefore(':')

        val candidate = when {
            hasExplicitHttp || hasExplicitHttps -> trimmed
            isLocalHost(hostPart) -> "http://$trimmed"
            else -> "https://$trimmed"
        }

        val parsed = try {
            java.net.URI(candidate)
        } catch (_: Exception) {
            return null
        }

        val scheme = parsed.scheme?.lowercase() ?: return null
        val host = parsed.host?.trim() ?: return null
        if (host.isEmpty()) return null

        if (scheme == "http" && !isLocalHost(host)) {
            return null
        }
        if (scheme != "http" && scheme != "https") {
            return null
        }

        return parsed.toString().trimEnd('/')
    }

    fun computeBackoffWithJitterMs(
        attempt: Int,
        randomUnit: Double = Math.random(),
    ): Long {
        val safeAttempt = attempt.coerceAtLeast(1).coerceAtMost(10)
        val exponential = (INITIAL_BACKOFF_MS * 2.0.pow(safeAttempt - 1)).roundToLong()
        val capped = min(MAX_BACKOFF_MS, exponential)
        val clampedRand = randomUnit.coerceIn(0.0, 1.0)
        val jitterFactor = 0.75 + (clampedRand * 0.5)
        return (capped * jitterFactor).roundToLong().coerceAtLeast(500L)
    }
}
