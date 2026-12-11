package com.antigravity.remote.data

import android.content.ContentResolver
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

data class PreparedAttachmentPayload(
    val filename: String,
    val mimeType: String,
    val dataBase64: String,
    val isImage: Boolean,
    val thumbnail: ImageBitmap?,
)

object AttachmentMediaHelper {

    private const val TAG = "AttachmentMediaHelper"
    private const val MAX_IMAGE_DIMENSION = 1920
    private const val JPEG_QUALITY = 85
    private const val THUMBNAIL_SIZE = 96
    private const val MAX_FILE_BYTES = 18 * 1024 * 1024

    suspend fun prepareFromUri(
        context: Context,
        uri: Uri,
        forceImage: Boolean,
    ): PreparedAttachmentPayload = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val rawMime = resolver.getType(uri)?.trim().orEmpty()
        val displayName = resolveDisplayName(context, uri, forceImage)
        val isImage = forceImage || rawMime.startsWith("image/", ignoreCase = true)

        if (isImage) {
            prepareImagePayload(resolver, uri, displayName, rawMime)
        } else {
            prepareBinaryPayload(resolver, uri, displayName, rawMime)
        }
    }

    private fun resolveDisplayName(context: Context, uri: Uri, forceImage: Boolean): String {
        val cursor = try {
            context.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME),
                null,
                null,
                null,
            )
        } catch (_: Throwable) {
            null
        }
        cursor?.use {
            if (it.moveToFirst()) {
                val idx = it.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) {
                    val value = it.getString(idx)?.trim()
                    if (!value.isNullOrEmpty()) return value
                }
            }
        }
        val segment = uri.lastPathSegment?.substringAfterLast('/')?.trim()
        if (!segment.isNullOrEmpty()) return segment
        return if (forceImage) "image_${System.currentTimeMillis()}.jpg" else "file_${System.currentTimeMillis()}"
    }

    private fun prepareImagePayload(
        resolver: ContentResolver,
        uri: Uri,
        displayName: String,
        rawMime: String,
    ): PreparedAttachmentPayload {
        return try {
            val bitmap = decodeScaledBitmap(resolver, uri)
            val thumbBitmap = createSquareThumbnail(bitmap)
            val thumbImageBitmap = thumbBitmap.asImageBitmap()

            val usePng = rawMime.equals("image/png", ignoreCase = true) && bitmap.hasAlpha()
            val format = if (usePng) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
            val outMime = if (usePng) "image/png" else "image/jpeg"
            val outFilename = normalizeImageExtension(displayName, usePng)

            val bytes = ByteArrayOutputStream().use { out ->
                bitmap.compress(format, JPEG_QUALITY, out)
                out.toByteArray()
            }
            if (!bitmap.isRecycled) bitmap.recycle()

            if (bytes.isEmpty()) {
                throw IllegalStateException("Sıkıştırılmış görsel boş.")
            }
            if (bytes.size > MAX_FILE_BYTES) {
                throw IllegalArgumentException("Görsel boyutu çok büyük (maksimum 18 MB).")
            }

            PreparedAttachmentPayload(
                filename = outFilename,
                mimeType = outMime,
                dataBase64 = Base64.encodeToString(bytes, Base64.NO_WRAP),
                isImage = true,
                thumbnail = thumbImageBitmap,
            )
        } catch (decodeErr: Throwable) {
            Log.w(TAG, "Image bitmap decode failed for $uri, falling back to raw bytes", decodeErr)
            try {
                prepareBinaryPayload(
                    resolver = resolver,
                    uri = uri,
                    displayName = displayName,
                    rawMime = rawMime.ifBlank { "image/jpeg" },
                ).copy(
                    isImage = true,
                    thumbnail = null,
                )
            } catch (rawErr: Throwable) {
                Log.e(TAG, "Raw image fallback also failed for $uri", rawErr)
                val reason = rawErr.message?.takeIf { it.isNotBlank() }
                    ?: decodeErr.message?.takeIf { it.isNotBlank() }
                    ?: rawErr::class.java.simpleName
                throw IllegalStateException("Görsel okunamadı: $reason", rawErr)
            }
        }
    }

    private fun decodeScaledBitmap(resolver: ContentResolver, uri: Uri): Bitmap {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                val source = ImageDecoder.createSource(resolver, uri)
                return ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                    val srcW = info.size.width
                    val srcH = info.size.height
                    val maxSide = max(srcW, srcH)
                    if (maxSide > MAX_IMAGE_DIMENSION && srcW > 0 && srcH > 0) {
                        val scale = MAX_IMAGE_DIMENSION.toFloat() / maxSide.toFloat()
                        val targetW = max(1, (srcW * scale).roundToInt())
                        val targetH = max(1, (srcH * scale).roundToInt())
                        decoder.setTargetSize(targetW, targetH)
                    }
                }
            } catch (e: Throwable) {
                Log.w(TAG, "ImageDecoder failed, falling back to BitmapFactory for $uri", e)
            }
        }
        return decodeWithBitmapFactory(resolver, uri)
    }

    private fun decodeWithBitmapFactory(resolver: ContentResolver, uri: Uri): Bitmap {
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        val boundsStream = resolver.openInputStream(uri)
            ?: throw IllegalStateException("Görsel akışı açılamadı (bounds).")
        boundsStream.use { input ->
            BitmapFactory.decodeStream(input, null, boundsOpts)
        }

        val srcWidth = boundsOpts.outWidth
        val srcHeight = boundsOpts.outHeight
        if (srcWidth <= 0 || srcHeight <= 0) {
            throw IllegalStateException("Geçersiz görsel formatı (${srcWidth}x${srcHeight}).")
        }

        var sampleSize = 1
        while ((srcWidth / sampleSize) > MAX_IMAGE_DIMENSION * 2 ||
            (srcHeight / sampleSize) > MAX_IMAGE_DIMENSION * 2
        ) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = sampleSize
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decodeStream = resolver.openInputStream(uri)
            ?: throw IllegalStateException("Görsel akışı açılamadı (decode).")
        val decoded = decodeStream.use { input ->
            BitmapFactory.decodeStream(input, null, decodeOpts)
        } ?: throw IllegalStateException("BitmapFactory görseli çözümleyemedi.")

        val maxSide = max(decoded.width, decoded.height)
        if (maxSide <= MAX_IMAGE_DIMENSION) {
            return decoded
        }

        return try {
            val scale = MAX_IMAGE_DIMENSION.toFloat() / maxSide.toFloat()
            val targetW = max(1, (decoded.width * scale).roundToInt())
            val targetH = max(1, (decoded.height * scale).roundToInt())
            Bitmap.createScaledBitmap(decoded, targetW, targetH, true).also {
                if (it !== decoded && !decoded.isRecycled) {
                    decoded.recycle()
                }
            }
        } catch (t: Throwable) {
            if (!decoded.isRecycled) decoded.recycle()
            throw t
        }
    }

    private fun createSquareThumbnail(source: Bitmap): Bitmap {
        val side = min(source.width, source.height).coerceAtLeast(1)
        val x = max(0, (source.width - side) / 2)
        val y = max(0, (source.height - side) / 2)
        val cropped = Bitmap.createBitmap(source, x, y, side, side)
        val scaled = Bitmap.createScaledBitmap(cropped, THUMBNAIL_SIZE, THUMBNAIL_SIZE, true)
        if (scaled !== cropped && !cropped.isRecycled) {
            cropped.recycle()
        }
        return scaled
    }

    private fun normalizeImageExtension(filename: String, isPng: Boolean): String {
        val targetExt = if (isPng) ".png" else ".jpg"
        val dotIndex = filename.lastIndexOf('.')
        val stem = if (dotIndex > 0) filename.substring(0, dotIndex) else filename
        return "$stem$targetExt"
    }

    private fun prepareBinaryPayload(
        resolver: ContentResolver,
        uri: Uri,
        displayName: String,
        rawMime: String,
    ): PreparedAttachmentPayload {
        val stream = resolver.openInputStream(uri)
            ?: throw IllegalStateException("Dosya akışı açılamadı.")
        val bytes = stream.use { input ->
            val buffer = ByteArray(16 * 1024)
            val out = ByteArrayOutputStream()
            var total = 0
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                total += read
                if (total > MAX_FILE_BYTES) {
                    throw IllegalArgumentException("Dosya boyutu 18 MB sınırını aşıyor.")
                }
                out.write(buffer, 0, read)
            }
            out.toByteArray()
        }

        if (bytes.isEmpty()) {
            throw IllegalStateException("Seçilen dosya boş.")
        }

        val resolvedMime = rawMime.ifBlank { "application/octet-stream" }
        return PreparedAttachmentPayload(
            filename = displayName,
            mimeType = resolvedMime,
            dataBase64 = Base64.encodeToString(bytes, Base64.NO_WRAP),
            isImage = false,
            thumbnail = null,
        )
    }
}
