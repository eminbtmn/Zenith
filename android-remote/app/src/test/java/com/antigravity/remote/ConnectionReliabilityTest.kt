package com.antigravity.remote

import com.antigravity.remote.data.ConnectionReliability
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionReliabilityTest {

    @Test
    fun `isLocalHost recognizes loopback and RFC1918 local addresses only`() {
        assertTrue(ConnectionReliability.isLocalHost("127.0.0.1"))
        assertTrue(ConnectionReliability.isLocalHost("localhost"))
        assertTrue(ConnectionReliability.isLocalHost("10.0.2.2"))
        assertTrue(ConnectionReliability.isLocalHost("192.168.1.50"))
        assertTrue(ConnectionReliability.isLocalHost("172.16.0.1"))
        assertTrue(ConnectionReliability.isLocalHost("172.31.255.2"))

        assertFalse(ConnectionReliability.isLocalHost("example.com"))
        assertFalse(ConnectionReliability.isLocalHost("demo.trycloudflare.com"))
        assertFalse(ConnectionReliability.isLocalHost("172.32.0.1"))
        assertFalse(ConnectionReliability.isLocalHost("8.8.8.8"))
    }

    @Test
    fun `normalizeAndValidateUrl rejects cleartext http for non-local hosts and enforces https`() {
        assertNull(ConnectionReliability.normalizeAndValidateUrl(""))
        assertNull(ConnectionReliability.normalizeAndValidateUrl("http://demo.trycloudflare.com"))
        assertNull(ConnectionReliability.normalizeAndValidateUrl("http://203.0.113.10:3847"))
        assertNull(ConnectionReliability.normalizeAndValidateUrl("ftp://demo.trycloudflare.com"))

        assertEquals(
            "https://demo.trycloudflare.com",
            ConnectionReliability.normalizeAndValidateUrl("https://demo.trycloudflare.com/"),
        )
        assertEquals(
            "https://demo.trycloudflare.com",
            ConnectionReliability.normalizeAndValidateUrl("demo.trycloudflare.com"),
        )
        assertEquals(
            "http://192.168.1.42:3847",
            ConnectionReliability.normalizeAndValidateUrl("192.168.1.42:3847"),
        )
        assertEquals(
            "http://127.0.0.1:3847",
            ConnectionReliability.normalizeAndValidateUrl("http://127.0.0.1:3847/"),
        )
    }

    @Test
    fun `computeBackoffWithJitterMs grows exponentially with bounded cap and jitter`() {
        val first = ConnectionReliability.computeBackoffWithJitterMs(attempt = 1, randomUnit = 0.0)
        val firstMax = ConnectionReliability.computeBackoffWithJitterMs(attempt = 1, randomUnit = 1.0)
        assertTrue(first in 1_125L..1_875L)
        assertTrue(firstMax >= first)

        val capped = ConnectionReliability.computeBackoffWithJitterMs(attempt = 10, randomUnit = 0.5)
        assertNotNull(capped)
        assertEquals(30_000L, capped)
    }
}
