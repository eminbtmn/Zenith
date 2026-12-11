# Add project specific ProGuard rules here.
# Keep data models / networking classes if minification is enabled later.
-keep class com.antigravity.remote.data.** { *; }
-keep class com.antigravity.remote.ui.RenderedBlock** { *; }
-keep class com.antigravity.remote.ui.RenderedChatMessage { *; }

# OkHttp / Okio
-dontwarn okhttp3.**
-dontwarn okio.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# Google Play Services / ML Kit Barcode Code Scanner
-keep class com.google.mlkit.** { *; }
-dontwarn com.google.mlkit.**
