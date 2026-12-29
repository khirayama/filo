package com.filo.app.ui

import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.staticCompositionLocalOf
import android.content.Context
import android.view.KeyEvent
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.filo.app.api.ArticleListItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// The hardware keyboard (SPEC/SHORTCUTS.md), as apps/web/src/lib/articleShortcuts.ts.

/** A key press reduced to what the shortcuts look at. `char` is what the key types, so it follows the layout. */
data class ShortcutKey(
    val code: Int,
    val char: Char,
    val shift: Boolean = false,
    val modified: Boolean = false,
    val repeated: Boolean = false,
)

fun KeyEvent.toShortcutKey() = ShortcutKey(
    code = keyCode,
    char = unicodeChar.toChar(),
    shift = isShiftPressed,
    modified = isCtrlPressed || isAltPressed || isMetaPressed,
    repeated = repeatCount > 0,
)

enum class ArticleShortcut { Next, Previous, Open, External, Read, ReadingList, Bookmark, Refresh, MarkAll }

fun articleShortcut(key: ShortcutKey): ArticleShortcut? {
    if (key.modified) return null
    val char = key.char.lowercaseChar()
    if (key.shift) return if (char == 'a' && !key.repeated) ArticleShortcut.MarkAll else null
    if (char == 'j' || key.code == KeyEvent.KEYCODE_DPAD_DOWN) return ArticleShortcut.Next
    if (char == 'k' || key.code == KeyEvent.KEYCODE_DPAD_UP) return ArticleShortcut.Previous
    if (key.repeated) return null
    if (key.code == KeyEvent.KEYCODE_ENTER || key.code == KeyEvent.KEYCODE_NUMPAD_ENTER) return ArticleShortcut.Open
    return when (char) {
        'o' -> ArticleShortcut.Open
        'v' -> ArticleShortcut.External
        'm' -> ArticleShortcut.Read
        's' -> ArticleShortcut.ReadingList
        'b' -> ArticleShortcut.Bookmark
        'r' -> ArticleShortcut.Refresh
        else -> null
    }
}

enum class ReadingShortcut { PlayPause, Next, Previous, ReadingList, External, Close, Help }

fun readingShortcut(key: ShortcutKey): ReadingShortcut? {
    if (key.modified) return null
    if (key.char == '?') return ReadingShortcut.Help.takeIf { !key.repeated }
    if (key.shift) return null
    val char = key.char.lowercaseChar()
    if (char == 'j') return ReadingShortcut.Next
    if (char == 'k') return ReadingShortcut.Previous
    if (key.repeated) return null
    if (key.code == KeyEvent.KEYCODE_ESCAPE) return ReadingShortcut.Close
    return when (char) {
        ' ' -> ReadingShortcut.PlayPause
        's' -> ReadingShortcut.ReadingList
        'v' -> ReadingShortcut.External
        else -> null
    }
}

/** The digits follow the order of the sidebar. */
enum class AppDestination(val label: String) {
    AllArticles("全ての記事"),
    ReadingList("リーディングリスト"),
    Bookmarks("ブックマーク"),
    Subscriptions("購読管理"),
    Tags("タグ管理"),
    Status("処理ステータス"),
    Settings("設定"),
}

sealed interface AppShortcut {
    data class Navigate(val destination: AppDestination) : AppShortcut
    data object Help : AppShortcut
    data object Back : AppShortcut
}

/** The keys that work on every signed-in screen. */
fun appShortcut(key: ShortcutKey): AppShortcut? {
    if (key.modified || key.repeated) return null
    if (key.code == KeyEvent.KEYCODE_ESCAPE) return AppShortcut.Back
    if (key.char == '?') return AppShortcut.Help
    if (key.shift) return null
    return AppDestination.entries.getOrNull(key.char - '1')?.let(AppShortcut::Navigate)
}

/**
 * Speech input and tremor can press single keys by accident, so they can be
 * switched off on this device (WCAG 2.1.4). Escape is not one of them.
 */
object ShortcutPreference {
    var enabled by mutableStateOf(true)
        private set

    fun load(context: Context) {
        enabled = prefs(context).getBoolean("enabled", true)
    }

    fun set(context: Context, enabled: Boolean) {
        this.enabled = enabled
        prefs(context).edit().putBoolean("enabled", enabled).apply()
    }

    private fun prefs(context: Context) = context.getSharedPreferences("filo_shortcuts", Context.MODE_PRIVATE)
}

/**
 * Keys that nothing on screen used, handed over by the activity. They arrive
 * wherever the focus is, also when nothing holds it. Dialogs and menus are
 * windows of their own, so their keys never come here.
 */
object ShortcutDispatcher {
    private val handlers = mutableListOf<(ShortcutKey) -> Boolean>()

    fun add(handler: (ShortcutKey) -> Boolean) { handlers.add(handler) }

    fun remove(handler: (ShortcutKey) -> Boolean) { handlers.remove(handler) }

    // The screen on top was added last.
    fun dispatch(key: ShortcutKey): Boolean = handlers.toList().asReversed().any { it(key) }
}

/** True under an open drawer: the screen behind it takes no keys. */
val LocalShortcutsBlocked = staticCompositionLocalOf { false }

@Composable
fun ShortcutHandler(onKey: (ShortcutKey) -> Boolean) {
    val blocked = LocalShortcutsBlocked.current
    val current by rememberUpdatedState<(ShortcutKey) -> Boolean> { key -> !blocked && onKey(key) }
    DisposableEffect(Unit) {
        val handler: (ShortcutKey) -> Boolean = { current(it) }
        ShortcutDispatcher.add(handler)
        onDispose { ShortcutDispatcher.remove(handler) }
    }
}

/**
 * The row the keyboard is on. It holds the focus too, so TalkBack follows
 * J / K and Tab goes on to the row's own controls.
 */
@Stable
class ArticleSelection(
    private val listState: LazyListState,
    private val scope: CoroutineScope,
    selected: MutableState<Int?>,
) {
    var selectedId by selected
        private set
    val listFocus = FocusRequester()
    private val rowFocus = mutableMapOf<Int, FocusRequester>()
    private var ids = emptyList<Int>()
    private var hadFocus = false

    fun clear() {
        selectedId = null
        hadFocus = false
    }

    fun rowModifier(id: Int): Modifier = Modifier
        .focusRequester(rowFocus.getOrPut(id) { FocusRequester() })
        .onFocusChanged {
            if (it.hasFocus) {
                selectedId = id
                hadFocus = true
            }
        }

    /** The row that left the list hands over to the one that took its place. */
    fun update(articles: List<ArticleListItem>) {
        val previous = ids
        ids = articles.map { it.id }
        rowFocus.keys.retainAll(ids.toSet())
        val selected = selectedId ?: return
        if (selected in ids) return
        val index = previous.indexOf(selected).coerceAtLeast(0)
        val refocus = hadFocus
        clear()
        if (ids.isEmpty()) {
            if (refocus) runCatching { listFocus.requestFocus() }
        } else {
            val next = ids[index.coerceAtMost(ids.lastIndex)]
            selectedId = next
            if (refocus) scope.launch { focus(next) }
        }
    }

    /** Moves from the selected row, or to the first one on screen when that is out of sight. */
    fun move(delta: Int) {
        if (ids.isEmpty()) return
        val visible = listState.layoutInfo.visibleItemsInfo.map { it.key }.toSet()
        val current = selectedId?.takeIf { it in visible }?.let(ids::indexOf)
        val index = if (current == null) ids.indexOfFirst { it in visible }.coerceAtLeast(0) else (current + delta).coerceIn(ids.indices)
        select(index)
    }

    fun selectedOrFirst(articles: List<ArticleListItem>): ArticleListItem? {
        val index = articles.indexOfFirst { it.id == selectedId }.coerceAtLeast(0)
        return articles.getOrNull(index)?.also { select(index) }
    }

    private fun select(index: Int) {
        val id = ids.getOrNull(index) ?: return
        selectedId = id
        scope.launch {
            // Rows are keyed by id; whatever stands before them shifts the index.
            val row = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key in ids }
            val leading = row?.let { it.index - ids.indexOf(it.key) } ?: 0
            listState.animateScrollToItem((index + leading - SELECTION_BUFFER).coerceAtLeast(0))
            focus(id)
        }
    }

    /** Coming back from an article, the keyboard goes on from its row. */
    suspend fun takeFocus() {
        val id = selectedId
        if (id != null && id in ids) focus(id) else runCatching { listFocus.requestFocus() }
    }

    private suspend fun focus(id: Int) {
        // Waits for the list to lay out what changed.
        withFrameNanos { }
        rowFocus[id]?.let { runCatching { it.requestFocus() } }
    }

    private companion object {
        const val SELECTION_BUFFER = 3
    }
}

@Composable
fun rememberArticleSelection(listState: LazyListState, articles: List<ArticleListItem>): ArticleSelection {
    val scope = rememberCoroutineScope()
    // Outlives the screen while an article is open above it.
    val selected = rememberSaveable { mutableStateOf<Int?>(null) }
    val selection = remember(listState) { ArticleSelection(listState, scope, selected) }
    LaunchedEffect(articles) { selection.update(articles) }
    return selection
}

private val ARTICLE_LINES = listOf(
    "J / ↓  次の記事",
    "K / ↑  前の記事",
    "Enter / O  記事を開く",
    "V  元記事を開く",
    "M  既読／未読",
    "S  リーディングリスト",
    "B  ブックマーク",
    "R  更新",
    "Shift+A  すべて既読",
)

private val READING_LINES = listOf(
    "Space  読み上げ開始／停止",
    "J  次の記事",
    "K  前の記事",
    "S  リーディングリスト",
    "V  元記事を開く",
)

private val COMMON_LINES = listOf("Esc  閉じる／戻る", "?  この一覧")

@Composable
fun ShortcutHelpDialog(onDismiss: () -> Unit, reading: Boolean = false) {
    // A catalog line is "keys", two spaces, then what they do.
    val line: @Composable (String) -> Pair<String, String> = { source ->
        tr(source).let { it.substringBefore("  ") to it.substringAfter("  ") }
    }
    FiloDialog(title = tr("キーボードショートカット"), onDismiss = onDismiss) {
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (reading) {
                (READING_LINES + COMMON_LINES).forEach { ShortcutLine(line(it)) }
            } else {
                ShortcutGroup(tr("記事一覧"))
                ARTICLE_LINES.forEach { ShortcutLine(line(it)) }
                ShortcutGroup(tr("すべての画面"), Modifier.padding(top = 12.dp))
                AppDestination.entries.forEach { ShortcutLine("${it.ordinal + 1}" to tr(it.label)) }
                COMMON_LINES.forEach { ShortcutLine(line(it)) }
            }
        }
    }
}

@Composable
private fun ShortcutGroup(title: String, modifier: Modifier = Modifier) {
    Text(
        title,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        color = Filo.colors.muted,
        modifier = modifier.semantics { heading() },
    )
}

@Composable
private fun ShortcutLine(line: Pair<String, String>) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 28.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(line.first, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Filo.colors.text, modifier = Modifier.width(116.dp))
        Text(line.second, fontSize = 14.sp, lineHeight = 20.sp, color = Filo.colors.text, modifier = Modifier.weight(1f))
    }
}
