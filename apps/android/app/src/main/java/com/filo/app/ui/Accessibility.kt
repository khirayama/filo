package com.filo.app.ui

import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.foundation.clickable
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DelegatingNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.intl.LocaleList
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The press ripple, plus a ring while the keyboard focus is on the control (the
 * web's `:focus-visible`). The accent line has a line in the background color
 * inside it, so it also shows on an accent-colored button.
 */
data class FiloIndication(
    val ring: Color,
    val inner: Color,
    val radius: Dp = Filo.RadiusSm,
    val ripple: Boolean = true,
) : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode =
        FiloIndicationNode(interactionSource, this)
}

private class FiloIndicationNode(source: InteractionSource, style: FiloIndication) : DelegatingNode() {
    init {
        if (style.ripple) delegate(ripple().create(source))
        delegate(FocusRingNode(source, style))
    }
}

private class FocusRingNode(private val source: InteractionSource, private val style: FiloIndication) : Modifier.Node(), DrawModifierNode {
    private var focused = false

    override fun onAttach() {
        coroutineScope.launch {
            source.interactions.collect { interaction ->
                val next = when (interaction) {
                    is FocusInteraction.Focus -> true
                    is FocusInteraction.Unfocus -> false
                    else -> focused
                }
                if (next != focused) {
                    focused = next
                    invalidateDraw()
                }
            }
        }
    }

    override fun ContentDrawScope.draw() {
        drawContent()
        if (!focused) return
        fun ring(color: Color, inset: Float, width: Float) {
            val edge = inset + width / 2
            drawRoundRect(
                color,
                topLeft = Offset(edge, edge),
                size = Size(size.width - edge * 2, size.height - edge * 2),
                cornerRadius = CornerRadius((style.radius.toPx() - edge).coerceAtLeast(0f)),
                style = Stroke(width),
            )
        }
        ring(style.ring, 0f, 2.dp.toPx())
        ring(style.inner, 2.dp.toPx(), 1.dp.toPx())
    }
}

/**
 * A button that keeps the focus while it is disabled, so one that waits for its
 * own action (or has just moved a row to the end) does not drop the keyboard
 * back to the top of the screen. The press does nothing.
 */
@Composable
fun Modifier.filoButton(enabled: Boolean = true, onClickLabel: String? = null, onClick: () -> Unit): Modifier {
    val indication = LocalIndication.current
    return clickable(
        interactionSource = null,
        indication = if (enabled || indication !is FiloIndication) indication else indication.copy(ripple = false),
        onClickLabel = onClickLabel,
        role = Role.Button,
        onClick = { if (enabled) onClick() },
    ).semantics { if (!enabled) disabled() }
}

/** Says whether a disclosure is open, and lets TalkBack open and close it. */
fun Modifier.disclosure(expanded: Boolean, onToggle: () -> Unit): Modifier = semantics {
    if (expanded) collapse { onToggle(); true } else expand { onToggle(); true }
}

/**
 * Finds the control that takes over when the focused one goes away with its
 * row. Buttons take no focus while the screen is used by touch, so this only
 * acts for a keyboard.
 */
class FocusKeeper {
    private val requesters = mutableMapOf<Any, FocusRequester>()

    fun modifier(key: Any): Modifier = Modifier.focusRequester(requesters.getOrPut(key) { FocusRequester() })

    suspend fun restore(key: Any) {
        // One frame to compose the row, one to lay it out.
        repeat(2) { withFrameNanos { } }
        requesters[key]?.let { runCatching { it.requestFocus() } }
    }
}

/** Where typing starts when a form opens. */
@Composable
fun rememberInitialFocus(enabled: Boolean = true): FocusRequester {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        if (!enabled) return@LaunchedEffect
        withFrameNanos { }
        runCatching { focus.requestFocus() }
    }
    return focus
}

/** The header button that opens the drawer, which gives it the focus back. */
val LocalMenuFocus = staticCompositionLocalOf { FocusRequester() }

/** The label of the field around a control (`FiloField`), which has no text of its own to say what it is. */
val LocalFieldLabel = staticCompositionLocalOf<String?> { null }

/** Speaks a result that TalkBack would not notice by itself. */
object Announcer {
    var message by mutableStateOf("")
        internal set

    fun announce(text: String) { message = text }
}

/** Lives at the app root: TalkBack only follows a live region that was there before its text. */
@Composable
fun AnnouncerRegion() {
    val message = Announcer.message
    LaunchedEffect(message) {
        if (message.isEmpty()) return@LaunchedEffect
        // Cleared, so the same text is spoken when it comes again.
        delay(2000)
        Announcer.message = ""
    }
    Box(
        Modifier.size(1.dp).semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = message
        },
    )
}

@Composable
fun AnnounceEffect(message: String?) {
    LaunchedEffect(message) { if (message != null) Announcer.announce(message) }
}

/** Text in the article's own language, so TalkBack reads it with the right voice. */
fun textInLanguage(text: String, language: String?): AnnotatedString =
    if (language.isNullOrBlank()) AnnotatedString(text) else AnnotatedString(text, SpanStyle(localeList = LocaleList(language)))

/** The outcome of a row action; the row itself may be gone from the list by then. */
fun announceArticleState(isRead: Boolean?, inReadingList: Boolean?, isBookmarked: Boolean?) {
    val notice = when {
        isRead != null -> if (isRead) "既読にしました。" else "未読にしました。"
        inReadingList != null -> if (inReadingList) "リーディングリストに追加しました。" else "リーディングリストから削除しました。"
        else -> if (isBookmarked == true) "ブックマークしました。" else "ブックマークを解除しました。"
    }
    Announcer.announce(AppStrings.get(notice))
}

fun announceMove(name: String, position: Int, total: Int) {
    Announcer.announce(AppStrings.format("%1\$sを%3\$d件中%2\$d番目に移動しました。", name, position, total))
}
