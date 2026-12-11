package com.antigravity.remote.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.antigravity.remote.data.ChatMessage
import com.antigravity.remote.ui.theme.CleanLightPalette
import com.antigravity.remote.ui.theme.ObsidianDarkPalette
import com.antigravity.remote.ui.theme.ZenithTheme
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@Immutable
sealed interface RenderedBlock {
    @Immutable
    data class CodeBlock(val language: String, val code: String) : RenderedBlock

    @Immutable
    data class Heading(val level: Int, val styled: AnnotatedString) : RenderedBlock

    @Immutable
    data class BulletItem(
        val indentLevel: Int,
        val bullet: String,
        val styled: AnnotatedString,
    ) : RenderedBlock

    @Immutable
    data class QuoteBlock(val styled: AnnotatedString) : RenderedBlock

    @Immutable
    data object Divider : RenderedBlock

    @Immutable
    data class Paragraph(val styled: AnnotatedString) : RenderedBlock
}

@Immutable
data class RenderedChatMessage(
    val id: String,
    val role: String,
    val isUser: Boolean,
    val rawText: String,
    val formattedTime: String,
    val blocks: List<RenderedBlock>,
    val previewBlocks: List<RenderedBlock>,
    val isCollapsible: Boolean,
    val estimatedLineCount: Int,
    val hasCodeBlock: Boolean,
    val isDarkTheme: Boolean = true,
)

private const val COLLAPSE_CHAR_THRESHOLD = 1_200
private const val COLLAPSE_LINE_THRESHOLD = 25
private const val PREVIEW_MAX_LINES = 16
private const val PREVIEW_MAX_CHARS = 900
private const val PARAGRAPH_CHUNK_MAX_LINES = 10
private const val PARAGRAPH_CHUNK_MAX_CHARS = 600

private val CHAT_TIME_FORMATTER: DateTimeFormatter =
    DateTimeFormatter.ofPattern("dd.MM HH:mm", Locale.getDefault())

fun formatChatTimestamp(rawIso: String?): String {
    if (rawIso.isNullOrBlank()) return ""
    return try {
        val instant = Instant.parse(rawIso.trim())
        CHAT_TIME_FORMATTER.withZone(ZoneId.systemDefault()).format(instant)
    } catch (_: Exception) {
        ""
    }
}

fun buildRenderedChatMessage(
    message: ChatMessage,
    isDark: Boolean = true,
): RenderedChatMessage {
    val isUser = message.role == "user"
    val parsedBlocks = parseMarkdownBlocks(message.text)
    var hasCode = false
    var totalLines = 0
    val renderedBlocks = ArrayList<RenderedBlock>(parsedBlocks.size)
    for (block in parsedBlocks) {
        val rendered = when (block) {
            is MarkdownBlock.CodeBlock -> {
                hasCode = true
                RenderedBlock.CodeBlock(language = block.language, code = block.code)
            }

            is MarkdownBlock.Heading -> RenderedBlock.Heading(
                level = block.level,
                styled = parseInlineMarkdown(block.text, isDark),
            )

            is MarkdownBlock.BulletItem -> RenderedBlock.BulletItem(
                indentLevel = block.indentLevel,
                bullet = block.bullet,
                styled = parseInlineMarkdown(block.text, isDark),
            )

            is MarkdownBlock.QuoteBlock -> RenderedBlock.QuoteBlock(
                styled = parseInlineMarkdown(block.text, isDark),
            )

            MarkdownBlock.Divider -> RenderedBlock.Divider

            is MarkdownBlock.Paragraph -> RenderedBlock.Paragraph(
                styled = parseInlineMarkdown(block.text, isDark),
            )
        }
        renderedBlocks.add(rendered)
        totalLines += estimateBlockLines(rendered)
    }

    val isCollapsible = message.text.length > COLLAPSE_CHAR_THRESHOLD ||
        totalLines > COLLAPSE_LINE_THRESHOLD
    val previewBlocks = if (isCollapsible) {
        buildPreviewBlocks(renderedBlocks)
    } else {
        renderedBlocks
    }

    return RenderedChatMessage(
        id = message.id,
        role = message.role,
        isUser = isUser,
        rawText = message.text,
        formattedTime = formatChatTimestamp(message.timestamp),
        blocks = renderedBlocks,
        previewBlocks = previewBlocks,
        isCollapsible = isCollapsible,
        estimatedLineCount = totalLines,
        hasCodeBlock = hasCode,
        isDarkTheme = isDark,
    )
}

private fun estimateTextLines(text: String, charsPerLine: Int): Int {
    if (text.isEmpty()) return 1
    var total = 0
    var lineStart = 0
    val n = text.length
    while (lineStart <= n) {
        val nl = text.indexOf('\n', lineStart)
        val lineEnd = if (nl == -1) n else nl
        val len = lineEnd - lineStart
        total += maxOf(1, (len + charsPerLine - 1) / charsPerLine)
        if (nl == -1) break
        lineStart = nl + 1
    }
    return total
}

private fun estimateBlockLines(block: RenderedBlock): Int = when (block) {
    is RenderedBlock.CodeBlock -> block.code.count { it == '\n' } + 3
    is RenderedBlock.Heading -> estimateTextLines(block.styled.text, 32)
    is RenderedBlock.BulletItem -> estimateTextLines(block.styled.text, 44)
    is RenderedBlock.QuoteBlock -> estimateTextLines(block.styled.text, 42)
    RenderedBlock.Divider -> 1
    is RenderedBlock.Paragraph -> estimateTextLines(block.styled.text, 46)
}

private fun blockTextLength(block: RenderedBlock): Int = when (block) {
    is RenderedBlock.CodeBlock -> block.code.length
    is RenderedBlock.Heading -> block.styled.length
    is RenderedBlock.BulletItem -> block.styled.length
    is RenderedBlock.QuoteBlock -> block.styled.length
    RenderedBlock.Divider -> 1
    is RenderedBlock.Paragraph -> block.styled.length
}

private fun truncateAnnotatedString(styled: AnnotatedString, maxChars: Int): AnnotatedString {
    if (styled.length <= maxChars) return styled
    var cut = maxChars.coerceIn(1, styled.length)
    val minBreak = (cut - 60).coerceAtLeast(1)
    var candidate = cut
    while (candidate > minBreak) {
        if (styled[candidate].isWhitespace()) {
            cut = candidate
            break
        }
        candidate--
    }
    while (cut > 0 && styled[cut - 1].isWhitespace()) {
        cut--
    }
    if (cut > 0 && Character.isHighSurrogate(styled[cut - 1])) {
        cut--
    }
    if (cut <= 0) {
        cut = maxChars.coerceIn(1, styled.length)
        if (cut > 1 && Character.isHighSurrogate(styled[cut - 1])) {
            cut--
        }
    }
    return buildAnnotatedString {
        append(styled.subSequence(0, cut))
        append("…")
    }
}

private fun truncateCodeString(code: String, maxLines: Int, maxChars: Int): String {
    if (code.length <= maxChars && code.count { it == '\n' } + 1 <= maxLines) {
        return code
    }
    var end = code.length.coerceAtMost(maxChars)
    var lineCount = 1
    for (idx in 0 until end) {
        if (code[idx] == '\n') {
            if (lineCount >= maxLines) {
                end = idx
                break
            }
            lineCount++
        }
    }
    if (end > 0 && Character.isHighSurrogate(code[end - 1])) {
        end--
    }
    val prefix = code.substring(0, end).trimEnd('\n')
    return if (prefix.length < code.length) "$prefix\n…" else prefix
}

private fun buildPreviewBlocks(renderedBlocks: List<RenderedBlock>): List<RenderedBlock> {
    if (renderedBlocks.isEmpty()) return emptyList()
    val preview = ArrayList<RenderedBlock>(renderedBlocks.size.coerceAtMost(8))
    var linesUsed = 0
    var charsUsed = 0

    for (block in renderedBlocks) {
        val estLines = estimateBlockLines(block)
        val estChars = blockTextLength(block)

        if (preview.isNotEmpty() &&
            (linesUsed + estLines > PREVIEW_MAX_LINES || charsUsed + estChars > PREVIEW_MAX_CHARS)
        ) {
            val remainingLines = (PREVIEW_MAX_LINES - linesUsed).coerceAtLeast(0)
            val remainingChars = (PREVIEW_MAX_CHARS - charsUsed).coerceAtLeast(0)
            if (remainingLines >= 2 && remainingChars >= 80) {
                val truncated = truncateBlockForBudget(block, remainingLines, remainingChars)
                if (truncated != null) {
                    preview.add(truncated)
                }
            }
            break
        }

        if (preview.isEmpty() &&
            (estLines > PREVIEW_MAX_LINES || estChars > PREVIEW_MAX_CHARS)
        ) {
            val truncated = truncateBlockForBudget(block, PREVIEW_MAX_LINES, PREVIEW_MAX_CHARS)
            preview.add(truncated ?: block)
            break
        }

        preview.add(block)
        linesUsed += estLines
        charsUsed += estChars
        if (linesUsed >= PREVIEW_MAX_LINES || charsUsed >= PREVIEW_MAX_CHARS) {
            break
        }
    }

    return if (preview.isNotEmpty()) preview else renderedBlocks.take(1)
}

private fun truncateBlockForBudget(
    block: RenderedBlock,
    maxLines: Int,
    maxChars: Int,
): RenderedBlock? {
    val lineCharCap = (maxLines * 46).coerceAtLeast(60)
    val budget = minOf(maxChars, lineCharCap)
    return when (block) {
        is RenderedBlock.CodeBlock -> RenderedBlock.CodeBlock(
            language = block.language,
            code = truncateCodeString(block.code, maxLines = (maxLines - 2).coerceAtLeast(4), maxChars = budget),
        )

        is RenderedBlock.Heading -> RenderedBlock.Heading(
            level = block.level,
            styled = truncateAnnotatedString(block.styled, budget),
        )

        is RenderedBlock.BulletItem -> RenderedBlock.BulletItem(
            indentLevel = block.indentLevel,
            bullet = block.bullet,
            styled = truncateAnnotatedString(block.styled, budget),
        )

        is RenderedBlock.QuoteBlock -> RenderedBlock.QuoteBlock(
            styled = truncateAnnotatedString(block.styled, budget),
        )

        RenderedBlock.Divider -> null

        is RenderedBlock.Paragraph -> RenderedBlock.Paragraph(
            styled = truncateAnnotatedString(block.styled, budget),
        )
    }
}

private val CodeCardShape = RoundedCornerShape(10.dp)
private val DarkCardBorder = BorderStroke(1.dp, ObsidianDarkPalette.border)
private val LightCardBorder = BorderStroke(1.dp, CleanLightPalette.border)
private val CopyPillShape = RoundedCornerShape(6.dp)
private val QuoteCardShape = RoundedCornerShape(8.dp)
private val QuoteAccentShape = RoundedCornerShape(2.dp)
private val DarkInlineCodeSpanStyle = SpanStyle(
    fontFamily = FontFamily.Monospace,
    fontSize = 13.5.sp,
    fontWeight = FontWeight.Medium,
    color = ObsidianDarkPalette.inlineCodeText,
)
private val LightInlineCodeSpanStyle = SpanStyle(
    fontFamily = FontFamily.Monospace,
    fontSize = 13.5.sp,
    fontWeight = FontWeight.Medium,
    color = CleanLightPalette.inlineCodeText,
)
private val BoldSpanStyle = SpanStyle(fontWeight = FontWeight.Bold)
private val ItalicSpanStyle = SpanStyle(fontStyle = FontStyle.Italic)
private val BoldItalicSpanStyle = SpanStyle(
    fontWeight = FontWeight.Bold,
    fontStyle = FontStyle.Italic,
)
private val DarkLinkSpanStyle = SpanStyle(
    color = ObsidianDarkPalette.textPrimary,
    textDecoration = TextDecoration.Underline,
)
private val LightLinkSpanStyle = SpanStyle(
    color = CleanLightPalette.textPrimary,
    textDecoration = TextDecoration.Underline,
)
private val DarkCodeBlockTextStyle = TextStyle(
    color = ObsidianDarkPalette.codeText,
    fontFamily = FontFamily.Monospace,
    fontSize = 12.5.sp,
    lineHeight = 18.5.sp,
)
private val LightCodeBlockTextStyle = TextStyle(
    color = CleanLightPalette.codeText,
    fontFamily = FontFamily.Monospace,
    fontSize = 12.5.sp,
    lineHeight = 18.5.sp,
)
private val FillMaxWidthModifier = Modifier.fillMaxWidth()
private val BulletIndentModifiers = arrayOf(
    Modifier.fillMaxWidth(),
    Modifier.fillMaxWidth().padding(start = 12.dp),
    Modifier.fillMaxWidth().padding(start = 24.dp),
)
private val BulletSpacerModifier = Modifier.width(8.dp)
private val QuoteRowPaddingModifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)
private val CopyButtonModifier = Modifier
    .clip(CopyPillShape)
    .padding(horizontal = 6.dp, vertical = 3.dp)
private val CodeHeaderPaddingModifier = Modifier
    .fillMaxWidth()
    .padding(horizontal = 10.dp, vertical = 6.dp)
private val CodeCopyIconModifier = Modifier.size(13.dp)
private val CodeCopyArrangement = Arrangement.spacedBy(4.dp)
private val CodeBodyPaddingModifier = Modifier.fillMaxWidth()
private val BlockVerticalSpacing = Arrangement.spacedBy(8.dp)
private val QuoteAccentModifier = Modifier
    .width(3.dp)
    .height(18.dp)
    .clip(QuoteAccentShape)

private sealed interface MarkdownBlock {
    data class CodeBlock(val language: String, val code: String) : MarkdownBlock
    data class Heading(val level: Int, val text: String) : MarkdownBlock
    data class BulletItem(
        val indentLevel: Int,
        val bullet: String,
        val text: String,
    ) : MarkdownBlock

    data class QuoteBlock(val text: String) : MarkdownBlock
    data object Divider : MarkdownBlock
    data class Paragraph(val text: String) : MarkdownBlock
}

private val FENCE_OPEN_REGEX = Regex("""^\s*(`{3,})\s*(\S*)\s*$""")
private val HEADING_REGEX = Regex("""^\s*(#{1,6})\s+(.+?)\s*#*\s*$""")
private val DIVIDER_REGEX = Regex("""^\s*([-*_])(?:\s*\1){2,}\s*$""")
private val UNORDERED_BULLET_REGEX = Regex("""^(\s*)[-*•]\s+(.*)$""")
private val ORDERED_BULLET_REGEX = Regex("""^(\s*)(\d+\.)\s+(.*)$""")
private val QUOTE_REGEX = Regex("""^\s*>\s?(.*)$""")

private fun parseMarkdownBlocks(raw: String): List<MarkdownBlock> {
    val lines = raw.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    val blocks = mutableListOf<MarkdownBlock>()
    val paragraphLines = mutableListOf<String>()

    fun flushParagraph() {
        if (paragraphLines.isNotEmpty()) {
            val joined = paragraphLines.joinToString("\n")
            if (paragraphLines.size <= PARAGRAPH_CHUNK_MAX_LINES && joined.length <= PARAGRAPH_CHUNK_MAX_CHARS) {
                blocks.add(MarkdownBlock.Paragraph(joined))
            } else {
                chunkLongParagraph(joined).forEach { chunk ->
                    blocks.add(MarkdownBlock.Paragraph(chunk))
                }
            }
            paragraphLines.clear()
        }
    }

    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val trimmed = line.trim()

        // 1. Fenced code block (```lang ... ```)
        val fenceMatch = FENCE_OPEN_REGEX.matchEntire(line)
        if (fenceMatch != null) {
            flushParagraph()
            val fenceTicks = fenceMatch.groupValues[1]
            val language = fenceMatch.groupValues[2].trim()
            val codeLines = mutableListOf<String>()
            i++
            while (i < lines.size) {
                val candidate = lines[i].trim()
                if (candidate.startsWith(fenceTicks) && candidate.all { it == '`' }) {
                    i++
                    break
                }
                codeLines.add(lines[i])
                i++
            }
            blocks.add(
                MarkdownBlock.CodeBlock(
                    language = language,
                    code = codeLines.joinToString("\n").trimEnd('\n'),
                ),
            )
            continue
        }

        // 2. Blank line closes active paragraph
        if (trimmed.isEmpty()) {
            flushParagraph()
            i++
            continue
        }

        // 3. Horizontal rule
        if (DIVIDER_REGEX.matches(line)) {
            flushParagraph()
            blocks.add(MarkdownBlock.Divider)
            i++
            continue
        }

        // 4. Headings (#, ##, ###)
        val headingMatch = HEADING_REGEX.matchEntire(line)
        if (headingMatch != null) {
            flushParagraph()
            blocks.add(
                MarkdownBlock.Heading(
                    level = headingMatch.groupValues[1].length,
                    text = headingMatch.groupValues[2].trim(),
                ),
            )
            i++
            continue
        }

        // 5. Blockquote (> ...)
        val quoteMatch = QUOTE_REGEX.matchEntire(line)
        if (quoteMatch != null) {
            flushParagraph()
            val quoteLines = mutableListOf<String>()
            while (i < lines.size) {
                val qm = QUOTE_REGEX.matchEntire(lines[i]) ?: break
                quoteLines.add(qm.groupValues[1].trim())
                i++
            }
            blocks.add(MarkdownBlock.QuoteBlock(quoteLines.joinToString("\n")))
            continue
        }

        // 6. Unordered bullet list (- / * / •)
        val unorderedMatch = UNORDERED_BULLET_REGEX.matchEntire(line)
        if (unorderedMatch != null) {
            flushParagraph()
            val spaces = unorderedMatch.groupValues[1].replace("\t", "  ").length
            blocks.add(
                MarkdownBlock.BulletItem(
                    indentLevel = (spaces / 2).coerceAtMost(2),
                    bullet = "•",
                    text = unorderedMatch.groupValues[2].trim(),
                ),
            )
            i++
            continue
        }

        // 7. Ordered list (1. )
        val orderedMatch = ORDERED_BULLET_REGEX.matchEntire(line)
        if (orderedMatch != null) {
            flushParagraph()
            val spaces = orderedMatch.groupValues[1].replace("\t", "  ").length
            blocks.add(
                MarkdownBlock.BulletItem(
                    indentLevel = (spaces / 2).coerceAtMost(2),
                    bullet = orderedMatch.groupValues[2],
                    text = orderedMatch.groupValues[3].trim(),
                ),
            )
            i++
            continue
        }

        // 8. Plain paragraph line
        paragraphLines.add(line)
        i++
    }

    flushParagraph()
    return blocks
}

private fun chunkLongParagraph(text: String): List<String> {
    if (text.length <= PARAGRAPH_CHUNK_MAX_CHARS && text.count { it == '\n' } < PARAGRAPH_CHUNK_MAX_LINES) {
        return listOf(text)
    }
    val chunks = mutableListOf<String>()
    val lines = text.split("\n")
    val current = StringBuilder()
    var currentLines = 0

    fun flushChunk() {
        val built = current.toString().trimEnd()
        if (built.isNotEmpty()) {
            chunks.add(built)
        }
        current.setLength(0)
        currentLines = 0
    }

    for (line in lines) {
        if (line.length > PARAGRAPH_CHUNK_MAX_CHARS) {
            flushChunk()
            var start = 0
            while (start < line.length) {
                var end = (start + PARAGRAPH_CHUNK_MAX_CHARS).coerceAtMost(line.length)
                if (end < line.length) {
                    val spaceIdx = line.lastIndexOf(' ', end)
                    if (spaceIdx > start + 120) {
                        end = spaceIdx
                    }
                }
                val slice = line.substring(start, end).trim()
                if (slice.isNotEmpty()) {
                    chunks.add(slice)
                }
                start = end
                while (start < line.length && line[start] == ' ') {
                    start++
                }
            }
            continue
        }

        val addedLen = if (current.isEmpty()) line.length else line.length + 1
        if (current.isNotEmpty() &&
            (currentLines >= PARAGRAPH_CHUNK_MAX_LINES || current.length + addedLen > PARAGRAPH_CHUNK_MAX_CHARS)
        ) {
            flushChunk()
        }
        if (current.isNotEmpty()) {
            current.append('\n')
        }
        current.append(line)
        currentLines++
    }
    flushChunk()
    return if (chunks.isNotEmpty()) chunks else listOf(text)
}

private fun parseInlineMarkdown(text: String, isDark: Boolean): AnnotatedString {
    return buildAnnotatedString {
        appendInlineMarkdown(text, isDark)
    }
}

private fun AnnotatedString.Builder.appendInlineMarkdown(text: String, isDark: Boolean) {
    val inlineCodeStyle = if (isDark) DarkInlineCodeSpanStyle else LightInlineCodeSpanStyle
    val linkStyle = if (isDark) DarkLinkSpanStyle else LightLinkSpanStyle

    var i = 0
    val n = text.length
    while (i < n) {
        val ch = text[i]

        // 1. Escaped Markdown characters: \*, \_, \`, \\, \[, \], \#, \$
        if (ch == '\\' && i + 1 < n) {
            val next = text[i + 1]
            if (isEscapableMarkdownChar(next)) {
                append(next)
                i += 2
                continue
            }
        }

        // 2. Inline code `...` (lightweight monospace + tint without heavy background boxes)
        if (ch == '`') {
            val end = text.indexOf('`', startIndex = i + 1)
            if (end > i + 1) {
                val codeContent = text.substring(i + 1, end)
                withStyle(inlineCodeStyle) {
                    append(codeContent)
                }
                i = end + 1
                continue
            }
        }

        // 3. Markdown link [label](url)
        if (ch == '[') {
            val closeBracket = findClosingBracket(text, i + 1)
            if (closeBracket != -1 && closeBracket + 1 < n && text[closeBracket + 1] == '(') {
                val closeParen = findClosingParen(text, closeBracket + 2)
                if (closeParen != -1) {
                    val label = text.substring(i + 1, closeBracket)
                    withStyle(linkStyle) {
                        appendInlineMarkdown(label, isDark)
                    }
                    i = closeParen + 1
                    continue
                }
            }
        }

        // 4. Bold + Italic ***...***
        if (text.startsWith("***", i)) {
            val end = findClosingDelimiter(text, "***", i + 3)
            if (end > i + 3) {
                withStyle(BoldItalicSpanStyle) {
                    appendInlineMarkdown(text.substring(i + 3, end), isDark)
                }
                i = end + 3
                continue
            }
        }

        // 5. Bold **...**
        if (text.startsWith("**", i)) {
            val end = findClosingDelimiter(text, "**", i + 2)
            if (end > i + 2) {
                withStyle(BoldSpanStyle) {
                    appendInlineMarkdown(text.substring(i + 2, end), isDark)
                }
                i = end + 2
                continue
            }
        }

        // 6. Italic *...*
        if (ch == '*' && i + 1 < n && !text[i + 1].isWhitespace()) {
            val end = findClosingSingleAsterisk(text, i + 1)
            if (end > i + 1) {
                withStyle(ItalicSpanStyle) {
                    appendInlineMarkdown(text.substring(i + 1, end), isDark)
                }
                i = end + 1
                continue
            }
        }

        // 7. Italic _..._ (only on word boundaries so snake_case_ids remain literal)
        if (ch == '_' && i + 1 < n && !text[i + 1].isWhitespace() && isLeftBoundary(text, i)) {
            val end = findClosingUnderscore(text, i + 1)
            if (end > i + 1) {
                withStyle(ItalicSpanStyle) {
                    appendInlineMarkdown(text.substring(i + 1, end), isDark)
                }
                i = end + 1
                continue
            }
        }

        append(ch)
        i++
    }
}

private fun isEscapableMarkdownChar(ch: Char): Boolean = when (ch) {
    '\\', '*', '_', '`', '[', ']', '#', '$', '~', '>', '-' -> true
    else -> false
}

private fun isLeftBoundary(text: String, index: Int): Boolean {
    if (index == 0) return true
    val prev = text[index - 1]
    return !prev.isLetterOrDigit()
}

private fun isRightBoundary(text: String, index: Int): Boolean {
    if (index + 1 >= text.length) return true
    val next = text[index + 1]
    return !next.isLetterOrDigit()
}

private fun findClosingDelimiter(text: String, delimiter: String, startIndex: Int): Int {
    var i = startIndex
    while (i <= text.length - delimiter.length) {
        if (text[i] == '\\' && i + 1 < text.length) {
            i += 2
            continue
        }
        if (text[i] == '`') {
            val codeEnd = text.indexOf('`', i + 1)
            if (codeEnd != -1) {
                i = codeEnd + 1
                continue
            }
        }
        if (text.startsWith(delimiter, i) && i > startIndex && !text[i - 1].isWhitespace()) {
            return i
        }
        i++
    }
    return -1
}

private fun findClosingSingleAsterisk(text: String, startIndex: Int): Int {
    var i = startIndex
    while (i < text.length) {
        if (text[i] == '\\' && i + 1 < text.length) {
            i += 2
            continue
        }
        if (text[i] == '`') {
            val codeEnd = text.indexOf('`', i + 1)
            if (codeEnd != -1) {
                i = codeEnd + 1
                continue
            }
        }
        if (text[i] == '*') {
            if (i + 1 < text.length && text[i + 1] == '*') {
                val boldEnd = findClosingDelimiter(text, "**", i + 2)
                if (boldEnd != -1) {
                    i = boldEnd + 2
                    continue
                }
            }
            if (i > startIndex && !text[i - 1].isWhitespace()) {
                return i
            }
        }
        i++
    }
    return -1
}

private fun findClosingUnderscore(text: String, startIndex: Int): Int {
    var i = startIndex
    while (i < text.length) {
        if (text[i] == '\\' && i + 1 < text.length) {
            i += 2
            continue
        }
        if (text[i] == '`') {
            val codeEnd = text.indexOf('`', i + 1)
            if (codeEnd != -1) {
                i = codeEnd + 1
                continue
            }
        }
        if (text[i] == '_' && i > startIndex && !text[i - 1].isWhitespace() && isRightBoundary(text, i)) {
            return i
        }
        i++
    }
    return -1
}

private fun findClosingBracket(text: String, startIndex: Int): Int {
    var i = startIndex
    while (i < text.length) {
        if (text[i] == '\\' && i + 1 < text.length) {
            i += 2
            continue
        }
        if (text[i] == ']') {
            return i
        }
        if (text[i] == '\n') {
            return -1
        }
        i++
    }
    return -1
}

private fun findClosingParen(text: String, startIndex: Int): Int {
    var depth = 1
    var i = startIndex
    while (i < text.length) {
        val ch = text[i]
        if (ch == '\\' && i + 1 < text.length) {
            i += 2
            continue
        }
        if (ch == '(') depth++
        if (ch == ')') {
            depth--
            if (depth == 0) return i
        }
        if (ch == '\n') return -1
        i++
    }
    return -1
}

@Composable
fun ColumnScope.RenderMarkdownBlocks(
    blocks: List<RenderedBlock>,
    isUser: Boolean = false,
    onCopyCode: (String) -> Unit,
) {
    blocks.forEach { block ->
        RenderSingleMarkdownBlock(
            block = block,
            isUser = isUser,
            onCopyCode = onCopyCode,
        )
    }
}

@Composable
fun RenderSingleMarkdownBlock(
    block: RenderedBlock,
    isUser: Boolean = false,
    onCopyCode: (String) -> Unit,
) {
    val colors = ZenithTheme.colors
    val primaryColor = colors.textPrimary
    val bodyFontSize = if (isUser) 14.5.sp else 15.sp
    val bodyLineHeight = if (isUser) 21.sp else 22.sp
    val cardBorder = if (colors.isDark) DarkCardBorder else LightCardBorder

    when (block) {
        is RenderedBlock.CodeBlock -> {
            CodeBlockCard(
                language = block.language,
                code = block.code,
                onCopyCode = onCopyCode,
            )
        }

        is RenderedBlock.Heading -> {
            val fontSize = when {
                block.level <= 1 -> 18.sp
                block.level == 2 -> 16.sp
                else -> 15.sp
            }
            Text(
                text = block.styled,
                color = primaryColor,
                fontSize = fontSize,
                fontWeight = FontWeight.SemiBold,
                lineHeight = 24.sp,
            )
        }

        is RenderedBlock.BulletItem -> {
            Row(
                modifier = BulletIndentModifiers[block.indentLevel.coerceIn(0, 2)],
                verticalAlignment = Alignment.Top,
            ) {
                Text(
                    text = block.bullet,
                    color = colors.textMuted,
                    fontSize = bodyFontSize,
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = bodyLineHeight,
                )
                Spacer(modifier = BulletSpacerModifier)
                Text(
                    text = block.styled,
                    color = primaryColor,
                    fontSize = bodyFontSize,
                    lineHeight = bodyLineHeight,
                    modifier = Modifier.weight(1f),
                )
            }
        }

        is RenderedBlock.QuoteBlock -> {
            Surface(
                color = colors.quoteBg,
                shape = QuoteCardShape,
                border = cardBorder,
                modifier = FillMaxWidthModifier,
            ) {
                Row(modifier = QuoteRowPaddingModifier) {
                    Box(
                        modifier = QuoteAccentModifier.background(colors.borderActive),
                    )
                    Spacer(modifier = BulletSpacerModifier)
                    Text(
                        text = block.styled,
                        color = colors.textMuted,
                        fontSize = 13.5.sp,
                        lineHeight = 20.sp,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }

        RenderedBlock.Divider -> {
            HorizontalDivider(
                color = colors.border,
                thickness = 1.dp,
            )
        }

        is RenderedBlock.Paragraph -> {
            Text(
                text = block.styled,
                color = primaryColor,
                fontSize = bodyFontSize,
                lineHeight = bodyLineHeight,
            )
        }
    }
}

@Composable
fun RenderedMarkdownMessage(
    blocks: List<RenderedBlock>,
    isUser: Boolean = false,
    onCopyCode: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier,
        verticalArrangement = BlockVerticalSpacing,
    ) {
        RenderMarkdownBlocks(
            blocks = blocks,
            isUser = isUser,
            onCopyCode = onCopyCode,
        )
    }
}

@Composable
fun MarkdownMessage(
    text: String,
    isUser: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val clipboardManager = LocalClipboardManager.current
    val isDark = ZenithTheme.colors.isDark
    val rendered = remember(text, isUser, isDark) {
        buildRenderedChatMessage(
            ChatMessage(
                id = "inline",
                role = if (isUser) "user" else "assistant",
                text = text,
                timestamp = null,
            ),
            isDark = isDark,
        )
    }
    RenderedMarkdownMessage(
        blocks = rendered.blocks,
        isUser = isUser,
        onCopyCode = { code -> clipboardManager.setText(AnnotatedString(code)) },
        modifier = modifier,
    )
}

@Composable
private fun CodeBlockCard(
    language: String,
    code: String,
    onCopyCode: (String) -> Unit,
) {
    val colors = ZenithTheme.colors
    val cardBorder = if (colors.isDark) DarkCardBorder else LightCardBorder
    val codeTextStyle = if (colors.isDark) DarkCodeBlockTextStyle else LightCodeBlockTextStyle
    var copied by remember(code) { mutableStateOf(false) }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1500L)
            copied = false
        }
    }

    val onCopyClick = remember(code, onCopyCode) {
        {
            onCopyCode(code)
            copied = true
        }
    }

    Surface(
        modifier = FillMaxWidthModifier,
        shape = CodeCardShape,
        color = colors.codeBodyBg,
        border = cardBorder,
    ) {
        Column {
            Row(
                modifier = CodeHeaderPaddingModifier.background(colors.codeHeaderBg),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (language.isNotBlank()) language.lowercase() else "kod",
                    color = colors.textMuted,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Medium,
                )

                Row(
                    modifier = CopyButtonModifier.clickable(onClick = onCopyClick),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = CodeCopyArrangement,
                ) {
                    Icon(
                        imageVector = if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy,
                        contentDescription = "Kodu kopyala",
                        tint = if (copied) colors.statusConnected else colors.textMuted,
                        modifier = CodeCopyIconModifier,
                    )
                    Text(
                        text = if (copied) "Kopyalandı" else "Kopyala",
                        color = if (copied) colors.statusConnected else colors.textMuted,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }

            HorizontalDivider(color = colors.border, thickness = 1.dp)

            Text(
                text = code,
                style = codeTextStyle,
                softWrap = false,
                modifier = CodeBodyPaddingModifier
                    .horizontalScroll(rememberScrollState())
                    .padding(12.dp),
            )
        }
    }
}
