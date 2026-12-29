package com.filo.app.ui

import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import android.view.HapticFeedbackConstants
import androidx.compose.animation.animateColorAsState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.filo.app.LanguagePreference
import com.filo.app.api.ArticleListItem
import com.filo.app.api.ErrorMessages
import com.filo.app.api.Subscription
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Feed health as a quiet inline status; renders nothing for healthy feeds.
@Composable
fun SubscriptionHealth(subscription: Subscription) {
    when {
        subscription.initialFetchStatus == "failed" ->
            FiloStatusText(ErrorMessages.initialFetchMessage(subscription.initialFetchErrorCode), BadgeTone.Danger)
        subscription.initialFetchStatus == "fetching" -> FiloStatusText(tr("記事取得中"))
        subscription.feedHealthStatus == "paused" -> FiloStatusText(tr("更新停止中"), BadgeTone.Danger)
        subscription.feedHealthStatus == "stale" -> FiloStatusText(tr("しばらく更新なし"), BadgeTone.Warn)
    }
}

@Composable
fun ArticleRow(
    article: ArticleListItem,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    selected: Boolean = false,
    // Off inside a single subscription, where every row has the same feed.
    showFeed: Boolean = true,
    onOpenFeed: (() -> Unit)? = null,
    onLongPress: (() -> Unit)? = null,
    onToggleRead: (() -> Unit)? = null,
    onToggleReadingList: (() -> Unit)? = null,
    onToggleBookmark: (() -> Unit)? = null,
    translations: TitleTranslationStore? = null,
) {
    val colors = Filo.colors
    var showOriginal by remember { mutableStateOf(false) }
    // 翻訳は端末内で走るので、届いた分から順に差し替わる。行のトグルで原文に戻せる。
    val translatedTitle = translations?.titleFor(article.id)
    val isTranslated = translatedTitle != null
    val displayTitle = if (showOriginal) article.title else translatedTitle ?: article.title
    val isDesktop = LocalFiloIsDesktop.current
    val hoverInteractionSource = remember { MutableInteractionSource() }
    val isHovered by hoverInteractionSource.collectIsHoveredAsState()
    val isRead = article.userState.isRead
    val active = selected || (isDesktop && isHovered)
    val titleColor by animateColorAsState(if (isRead) colors.muted else colors.text, label = "title")

    // A row action answers with a light tick.
    val view = LocalView.current
    fun withTick(action: (() -> Unit)?): (() -> Unit)? = action?.let {
        {
            view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            it()
        }
    }
    val toggleRead = withTick(onToggleRead)
    val toggleReadingList = withTick(onToggleReadingList)
    val toggleBookmark = withTick(onToggleBookmark)

    // The weight, color and marks say this to the eye. The row offers its
    // actions to TalkBack itself, wherever their buttons are shown.
    val stateText = listOfNotNull(
        tr(if (isRead) "既読" else "未読"),
        tr("リーディングリスト").takeIf { article.userState.inReadingList },
        tr("ブックマーク").takeIf { article.userState.isBookmarked },
    ).joinToString(", ")
    val rowActions = listOfNotNull(
        toggleRead?.let { action -> CustomAccessibilityAction(readLabel(article)) { action(); true } },
        toggleReadingList?.let { action -> CustomAccessibilityAction(readingListLabel(article)) { action(); true } },
        toggleBookmark?.let { action -> CustomAccessibilityAction(bookmarkLabel(article)) { action(); true } },
    )

    // The whole row opens the article and shows the press; the feed label,
    // translation toggle and actions inside it keep their own taps.
    val rowModifier = Modifier
        .fillMaxWidth()
        .then(if (isDesktop) Modifier.hoverable(hoverInteractionSource) else Modifier)
        .background(if (active) colors.rowHover else colors.bg)
        .combinedClickable(
            onClickLabel = tr("記事を開く"),
            onLongClickLabel = tr("ブラウザで開く"),
            onLongClick = onLongPress,
            onClick = onOpen,
        )
        .semantics {
            stateDescription = stateText
            customActions = rowActions
        }
        .drawBehind {
            if (selected) drawRect(colors.accent, size = size.copy(width = 3.dp.toPx()))
        }
        .bottomBorder(colors.mutedBorder)

    val title: @Composable (Modifier, Boolean) -> Unit = { titleModifier, singleLine ->
        Text(
            textInLanguage(displayTitle, article.sourceLanguage.takeIf { showOriginal || !isTranslated }),
            fontSize = if (singleLine) 14.sp else 15.sp,
            lineHeight = if (singleLine) 20.sp else 22.sp,
            fontWeight = if (isRead) FontWeight.Normal else FontWeight.SemiBold,
            color = titleColor,
            maxLines = if (singleLine) 1 else 2,
            overflow = TextOverflow.Ellipsis,
            modifier = titleModifier,
        )
    }
    val feed: @Composable (Modifier) -> Unit = { feedModifier ->
        Text(
            article.feedTitle,
            fontSize = 12.sp,
            color = colors.muted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = feedModifier.then(if (onOpenFeed != null) Modifier.clickable(role = Role.Button, onClick = onOpenFeed) else Modifier),
        )
    }
    val date: @Composable () -> Unit = {
        Text(compactRelativeTime(article.publishedAt ?: article.fetchedAt), fontSize = 12.sp, color = colors.muted, maxLines = 1)
    }
    val toggle: @Composable () -> Unit = {
        if (isTranslated) TranslationToggle(showOriginal) { showOriginal = !showOriginal }
    }

    if (isDesktop) {
        // One dense line per article; the toggles replace the date on hover.
        Row(
            modifier = modifier.then(rowModifier).heightIn(min = 40.dp).padding(horizontal = 24.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (showFeed) feed(Modifier.width(160.dp))
            Row(
                modifier = Modifier.weight(1f),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // Keep a fixed-width slot before every title while translation is on,
                // so titles start at the same x whether or not the row has a toggle.
                if (isTranslated) {
                    toggle()
                } else if (translations?.isEnabled == true) {
                    TranslationToggle(showOriginal = false, modifier = Modifier.alpha(0f).clearAndSetSemantics {}, onClick = null)
                }
                title(Modifier.weight(1f, fill = false), true)
                article.previewText?.takeIf { it.isNotBlank() }?.let {
                    Text(
                        it,
                        fontSize = 13.sp,
                        color = colors.muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
            if (active) {
                ArticleActions(article, toggleRead, toggleReadingList, toggleBookmark)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (article.userState.inReadingList) FiloIcon(FiloIconName.Playlist, size = 14.dp, tint = colors.accent)
                    if (article.userState.isBookmarked) FiloIcon(FiloIconName.Bookmark, size = 14.dp, tint = colors.star, filled = true)
                    date()
                }
            }
        }
    } else {
        // Feed/date line, then a two-line title.
        Column(modifier = modifier.then(rowModifier).padding(horizontal = Filo.Gutter, vertical = 12.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (showFeed) feed(Modifier.weight(1f, fill = false))
                    toggle()
                }
                date()
                // The 40dp touch targets overhang the 24dp line and the gutter,
                // like the web's negative margins, so the icons end on the edge.
                ArticleActions(
                    article,
                    toggleRead,
                    toggleReadingList,
                    toggleBookmark,
                    modifier = Modifier
                        .height(24.dp)
                        .wrapContentHeight(unbounded = true)
                        .offset(x = 10.dp),
                )
            }
            title(Modifier.fillMaxWidth().padding(top = 4.dp), false)
        }
    }
}

@Composable
private fun TranslationToggle(showOriginal: Boolean, modifier: Modifier = Modifier, onClick: (() -> Unit)?) {
    val shape = RoundedCornerShape(4.dp)
    val label = if (showOriginal) "${tr("原文")}: ${tr("翻訳を表示")}" else "${tr("翻訳")}: ${tr("原文を表示")}"
    // The label names what the title currently shows. Both labels are stacked
    // so the toggle width never changes.
    Box(
        modifier = modifier
            .heightIn(min = 18.dp)
            .clip(shape)
            .border(1.dp, Filo.colors.control, shape)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .semantics { contentDescription = label }
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(tr("翻訳"), fontSize = 10.sp, lineHeight = 16.sp, color = Filo.colors.muted, modifier = Modifier.alpha(if (showOriginal) 0f else 1f).clearAndSetSemantics {})
        Text(tr("原文"), fontSize = 10.sp, lineHeight = 16.sp, color = Filo.colors.muted, modifier = Modifier.alpha(if (showOriginal) 1f else 0f).clearAndSetSemantics {})
    }
}

@Composable
private fun readLabel(article: ArticleListItem) = tr(if (article.userState.isRead) "未読にする" else "既読にする")

@Composable
private fun readingListLabel(article: ArticleListItem) =
    tr(if (article.userState.inReadingList) "リーディングリストから削除" else "リーディングリストに追加")

@Composable
private fun bookmarkLabel(article: ArticleListItem) = tr(if (article.userState.isBookmarked) "ブックマークを解除" else "ブックマーク")

@Composable
private fun ArticleActions(
    article: ArticleListItem,
    onToggleRead: (() -> Unit)?,
    onToggleReadingList: (() -> Unit)?,
    onToggleBookmark: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val colors = Filo.colors
    val state = article.userState
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onToggleRead != null) {
            FiloIconButton(
                FiloIconName.CheckCircle,
                readLabel(article),
                onToggleRead,
                tint = if (state.isRead) colors.accent else null,
                filled = false,
            )
        }
        if (onToggleReadingList != null) {
            FiloIconButton(
                FiloIconName.QueueAdd,
                readingListLabel(article),
                onToggleReadingList,
                active = state.inReadingList,
                tint = if (state.inReadingList) colors.accent else null,
            )
        }
        if (onToggleBookmark != null) {
            FiloIconButton(
                FiloIconName.Bookmark,
                bookmarkLabel(article),
                onToggleBookmark,
                active = state.isBookmarked,
                tint = if (state.isBookmarked) colors.star else null,
            )
        }
    }
}

// Relative times match apps/web/src/components/ui.tsx: minutes, hours and days
// for the last week, then a locale date.
private data class RelativeLabels(val now: String, val minutes: String, val hours: String, val days: String)

private fun relativeTime(iso: String?, labels: RelativeLabels, datePattern: (String) -> String): String {
    if (iso.isNullOrBlank()) return ""
    return try {
        val instant = Instant.from(DateTimeFormatter.ISO_DATE_TIME.parse(iso))
        val minutes = (System.currentTimeMillis() - instant.toEpochMilli()) / 60_000
        when {
            minutes < 1 -> labels.now
            minutes < 60 -> "$minutes${labels.minutes}"
            minutes < 60 * 24 -> "${minutes / 60}${labels.hours}"
            minutes < 60 * 24 * 7 -> "${minutes / (60 * 24)}${labels.days}"
            else -> {
                val language = LanguagePreference.value
                DateTimeFormatter.ofPattern(datePattern(language), Locale.forLanguageTag(language))
                    .format(instant.atZone(ZoneId.systemDefault()))
            }
        }
    } catch (e: Exception) {
        ""
    }
}

fun relativeTime(iso: String?): String {
    val labels = when (LanguagePreference.value) {
        "en" -> RelativeLabels("just now", " min ago", " hr ago", " days ago")
        "zh" -> RelativeLabels("刚刚", "分钟前", "小时前", "天前")
        "ko" -> RelativeLabels("방금", "분 전", "시간 전", "일 전")
        "es" -> RelativeLabels("ahora", " min", " h", " días")
        else -> RelativeLabels("たった今", "分前", "時間前", "日前")
    }
    return relativeTime(iso, labels) { language ->
        when (language) {
            "en" -> "MMM d, yyyy"
            "es" -> "d MMM yyyy"
            "ko" -> "yyyy년 M월 d일"
            else -> "yyyy年M月d日"
        }
    }
}

fun compactRelativeTime(iso: String?): String {
    val labels = when (LanguagePreference.value) {
        "ja" -> RelativeLabels("今", "分", "時間", "日")
        "zh" -> RelativeLabels("刚刚", "分", "时", "天")
        "ko" -> RelativeLabels("방금", "분", "시간", "일")
        "es" -> RelativeLabels("ahora", "m", "h", "d")
        else -> RelativeLabels("now", "m", "h", "d")
    }
    return relativeTime(iso, labels) { language ->
        when (language) {
            "es" -> "d/M"
            "ko" -> "M. d."
            else -> "M/d"
        }
    }
}
