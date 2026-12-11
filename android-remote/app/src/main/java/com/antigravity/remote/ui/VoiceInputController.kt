package com.antigravity.remote.ui

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat

@Stable
class VoiceInputController(
    val isListening: Boolean,
    val partialText: String,
    val errorMessage: String?,
    val toggleListening: () -> Unit,
    val clearError: () -> Unit,
)

@Composable
fun rememberVoiceInputController(
    onFinalResult: (String) -> Unit,
): VoiceInputController {
    val context = LocalContext.current
    val currentOnFinalResult by rememberUpdatedState(onFinalResult)

    var isListening by remember { mutableStateOf(false) }
    var partialText by remember { mutableStateOf("") }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var activeRecognizer by remember { mutableStateOf<SpeechRecognizer?>(null) }
    var startAfterPermission by remember { mutableStateOf(false) }

    fun buildSpeechIntent(): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "tr-TR")
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "tr-TR")
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        putExtra(RecognizerIntent.EXTRA_PROMPT, "Zenith ile konuşun (TR / EN)...")
    }

    val fallbackLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        isListening = false
        partialText = ""
        if (result.resultCode == Activity.RESULT_OK) {
            val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            val recognized = matches?.firstOrNull()?.trim().orEmpty()
            if (recognized.isNotEmpty()) {
                currentOnFinalResult(recognized)
            }
        }
    }

    fun startRecognitionNow() {
        errorMessage = null
        partialText = ""

        if (SpeechRecognizer.isRecognitionAvailable(context)) {
            try {
                activeRecognizer?.destroy()
                val recognizer = SpeechRecognizer.createSpeechRecognizer(context)
                recognizer.setRecognitionListener(
                    object : RecognitionListener {
                        override fun onReadyForSpeech(params: Bundle?) {
                            isListening = true
                        }

                        override fun onBeginningOfSpeech() {}
                        override fun onRmsChanged(rmsdB: Float) {}
                        override fun onBufferReceived(buffer: ByteArray?) {}

                        override fun onEndOfSpeech() {
                            isListening = false
                        }

                        override fun onError(error: Int) {
                            isListening = false
                            partialText = ""
                            errorMessage = when (error) {
                                SpeechRecognizer.ERROR_AUDIO -> "Ses kaydı başlatılamadı."
                                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Mikrofon izni gerekli."
                                SpeechRecognizer.ERROR_NETWORK,
                                SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Ses tanıma ağına ulaşılamadı."
                                SpeechRecognizer.ERROR_NO_MATCH,
                                SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
                                SpeechRecognizer.ERROR_CLIENT -> null
                                else -> "Ses tanıma hatası ($error)."
                            }
                        }

                        override fun onResults(results: Bundle?) {
                            isListening = false
                            partialText = ""
                            val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            val recognized = matches?.firstOrNull()?.trim().orEmpty()
                            if (recognized.isNotEmpty()) {
                                currentOnFinalResult(recognized)
                            }
                        }

                        override fun onPartialResults(partialResults: Bundle?) {
                            val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            val partial = matches?.firstOrNull()?.trim().orEmpty()
                            if (partial.isNotEmpty()) {
                                partialText = partial
                            }
                        }

                        override fun onEvent(eventType: Int, params: Bundle?) {}
                    },
                )
                activeRecognizer = recognizer
                isListening = true
                recognizer.startListening(buildSpeechIntent())
                return
            } catch (_: Exception) {
                isListening = false
            }
        }

        try {
            fallbackLauncher.launch(buildSpeechIntent())
        } catch (_: Exception) {
            isListening = false
            errorMessage = "Bu cihazda sesle yazma servisi bulunamadı."
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val shouldStart = startAfterPermission
        startAfterPermission = false
        if (granted) {
            if (shouldStart) {
                startRecognitionNow()
            }
        } else {
            errorMessage = "Sesli giriş için mikrofon (RECORD_AUDIO) izni gerekiyor."
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            try {
                activeRecognizer?.destroy()
            } catch (_: Exception) {
            }
            activeRecognizer = null
        }
    }

    val toggle: () -> Unit = {
        if (isListening) {
            isListening = false
            partialText = ""
            try {
                activeRecognizer?.stopListening()
            } catch (_: Exception) {
            }
        } else {
            val hasPermission = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO,
            ) == PackageManager.PERMISSION_GRANTED
            if (hasPermission) {
                startRecognitionNow()
            } else {
                startAfterPermission = true
                permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            }
        }
    }

    return VoiceInputController(
        isListening = isListening,
        partialText = partialText,
        errorMessage = errorMessage,
        toggleListening = toggle,
        clearError = { errorMessage = null },
    )
}
