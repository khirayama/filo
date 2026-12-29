package com.filo.app.ui

import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.foundation.focusGroup
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.filo.app.R
import com.filo.app.api.Subscription
import com.filo.app.api.Tag
import com.filo.app.api.UnreadCounts

/**
 * The phone drawer: the sidebar panel in the standard modal drawer, so it
 * follows the finger, opens with a horizontal drag and closes on the scrim.
 */
@Composable
fun FiloDrawer(
    open: Boolean,
    onOpenChange: (Boolean) -> Unit,
    gesturesEnabled: Boolean,
    drawerContent: @Composable () -> Unit,
    content: @Composable () -> Unit,
) {
    val colors = Filo.colors
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val currentOnOpenChange by rememberUpdatedState(onOpenChange)
    LaunchedEffect(open) { if (open) drawerState.open() else drawerState.close() }
    // A drag or a scrim tap settles the drawer without going through `open`.
    LaunchedEffect(drawerState) {
        snapshotFlow { drawerState.currentValue }.collect { currentOnOpenChange(it == DrawerValue.Open) }
    }
    // The keyboard follows the drawer: into it when it opens, back to the menu
    // button when it closes, and never to the side that is out of sight.
    val drawerFocus = remember { FocusRequester() }
    val menuFocus = remember { FocusRequester() }
    var wasOpen by remember { mutableStateOf(false) }
    LaunchedEffect(open) {
        if (open) {
            withFrameNanos { }
            runCatching { drawerFocus.requestFocus() }
        } else if (wasOpen) {
            withFrameNanos { }
            runCatching { menuFocus.requestFocus() }
        }
        wasOpen = open
    }
    ModalNavigationDrawer(
        drawerState = drawerState,
        gesturesEnabled = gesturesEnabled || open,
        scrimColor = colors.scrim,
        drawerContent = {
            Box(
                Modifier
                    .fillMaxSize()
                    // A closed drawer waits just off the left edge, where its
                    // shadow would still reach into the screen.
                    .graphicsLayer {
                        shadowElevation = if (drawerState.currentOffset > -size.width) 32.dp.toPx() else 0f
                    }
                    .background(colors.sidebar)
                    .focusRequester(drawerFocus)
                    .focusProperties { onEnter = { if (!open) cancelFocusChange() } }
                    .focusGroup(),
            ) { drawerContent() }
        },
        content = {
            Box(
                Modifier
                    .focusProperties { onEnter = { if (open) cancelFocusChange() } }
                    .focusGroup(),
            ) {
                CompositionLocalProvider(
                    LocalShortcutsBlocked provides open,
                    LocalMenuFocus provides menuFocus,
                    content = content,
                )
            }
        },
    )
    // Registered after the content so it wins over the navigation back stack.
    BackHandler(enabled = open) { onOpenChange(false) }
}

/**
 * Main navigation shared by the phone drawer and the wide-screen sidebar
 * (web `SidebarNav`). `onClose` is null where the sidebar is always visible.
 */
@Composable
fun SidebarNav(
    tags: List<Tag>,
    subscriptions: List<Subscription>,
    unreadCounts: UnreadCounts,
    selectedTagId: Int?,
    readingListOnly: Boolean,
    bookmarkedOnly: Boolean,
    activeRoute: String?,
    activeSubscriptionId: Int?,
    onClose: (() -> Unit)?,
    onSelectView: (tagId: Int?, readingList: Boolean, bookmarked: Boolean) -> Unit,
    onOpenSubscription: (Int) -> Unit,
    onOpenAddFeed: () -> Unit,
    onOpenAddArticle: () -> Unit,
    onOpenSubscriptions: () -> Unit,
    onOpenTags: () -> Unit,
    onOpenStatus: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val colors = Filo.colors
    val context = LocalContext.current
    // The drawer's content can leave composition; what is expanded outlives it.
    var expandedTags by remember { mutableStateOf(loadExpandedGroups(context)) }
    var addMenuOpen by remember { mutableStateOf(false) }
    val onArticles = activeRoute == "articles"
    val allArticles = onArticles && selectedTagId == null && !readingListOnly && !bookmarkedOnly

    Column(Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(Filo.SbBand)
                .padding(Filo.SbPad),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .then(navRowModifier(active = false, onClick = { onSelectView(null, false, false) }))
                    .padding(horizontal = Filo.SbInset),
                horizontalArrangement = Arrangement.spacedBy(Filo.SbGap),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // The logo has wide margins around the mark: at this size the
                // mark itself, not the image, fills the icon column.
                Box(Modifier.size(Filo.SbIcon), contentAlignment = Alignment.Center) {
                    Image(
                        painterResource(R.drawable.filo_logo),
                        contentDescription = null,
                        modifier = Modifier.requiredSize(Filo.SbIcon * 1.7f),
                    )
                }
                Text("Filo", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = colors.text)
            }
            Box {
                NavIconButton(FiloIconName.Plus, tr("追加"), { addMenuOpen = true }, expanded = addMenuOpen)
                FiloMenu(expanded = addMenuOpen, onDismiss = { addMenuOpen = false }) {
                    FiloMenuItem(tr("フィードを追加"), {
                        addMenuOpen = false
                        onOpenAddFeed()
                    }, icon = FiloIconName.Rss)
                    FiloMenuItem(tr("記事を追加"), {
                        addMenuOpen = false
                        onOpenAddArticle()
                    }, icon = FiloIconName.Playlist)
                }
            }
            if (onClose != null) NavIconButton(FiloIconName.Close, tr("閉じる"), onClose)
        }

        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(
                    start = Filo.SbPad,
                    end = Filo.SbPad,
                    top = (Filo.SbSection - Filo.SbPad).coerceAtLeast(0.dp),
                    bottom = Filo.SbPad,
                ),
            verticalArrangement = Arrangement.spacedBy(Filo.SbSection),
        ) {
            Column {
                NavRow(
                    label = tr("全ての記事"),
                    icon = FiloIconName.Inbox,
                    count = unreadCounts.allArticles,
                    active = allArticles,
                    onClick = { onSelectView(null, false, false) },
                )
                NavRow(
                    label = tr("リーディングリスト"),
                    icon = FiloIconName.Playlist,
                    count = unreadCounts.readingList,
                    active = onArticles && readingListOnly && selectedTagId == null,
                    onClick = { onSelectView(null, true, false) },
                )
                NavRow(
                    label = tr("ブックマーク"),
                    icon = FiloIconName.Bookmark,
                    active = onArticles && bookmarkedOnly && selectedTagId == null,
                    onClick = { onSelectView(null, false, true) },
                )
            }

            Column {
                Box(
                    Modifier
                        .heightIn(min = Filo.SbLabel)
                        .padding(start = Filo.SbInset + Filo.SbNudge, end = Filo.SbInset),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(tr("フィード"), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.muted, modifier = Modifier.semantics { heading() })
                }
                val groups = tags.map { tag -> tag to subscriptions.filter { it.tagIds.contains(tag.id) } } +
                    listOf<Pair<Tag?, List<Subscription>>>(null to subscriptions.filter { it.tagIds.isEmpty() })
                groups.forEach { (tag, items) ->
                    if (tag == null && items.isEmpty()) return@forEach
                    val groupKey = tag?.id ?: -1
                    val expanded = expandedTags.contains(groupKey)
                    // Keyed, so a tag added or removed never hands its fold
                    // animation to the neighbour.
                    key(groupKey) {
                        NavGroupRow(
                            label = tag?.name ?: tr("タグなし"),
                            count = items.sumOf { it.unreadCount },
                            expanded = expanded,
                            active = onArticles && tag != null && selectedTagId == tag.id,
                            onToggle = {
                                expandedTags = if (expanded) expandedTags - groupKey else expandedTags + groupKey
                                storeExpandedGroups(context, expandedTags)
                            },
                            onClick = tag?.let { { onSelectView(it.id, false, false) } },
                        )
                        AnimatedVisibility(
                            visible = expanded,
                            enter = expandVertically(tween(200, easing = FoldEasing), expandFrom = Alignment.Top) +
                                fadeIn(tween(200, easing = FoldEasing)),
                            exit = shrinkVertically(tween(150, easing = FoldEasing), shrinkTowards = Alignment.Top) +
                                fadeOut(tween(150, easing = FoldEasing)),
                        ) {
                            Column {
                                items.forEach { subscription ->
                                    SubscriptionNavRow(
                                        subscription,
                                        active = activeRoute == "subscription/{id}" && activeSubscriptionId == subscription.id,
                                        onClick = { onOpenSubscription(subscription.id) },
                                    )
                                }
                            }
                        }
                    }
                }
            }

            Column(
                Modifier
                    .topBorder(colors.mutedBorder)
                    .padding(top = Filo.SbSection),
            ) {
                NavRow(tr("購読管理"), FiloIconName.Rss, active = activeRoute == "subscriptions", onClick = onOpenSubscriptions)
                NavRow(tr("タグ管理"), FiloIconName.Tag, active = activeRoute == "tags", onClick = onOpenTags)
                NavRow(tr("処理ステータス"), FiloIconName.Activity, active = activeRoute == "status", onClick = onOpenStatus)
                NavRow(tr("設定"), FiloIconName.Gear, active = activeRoute == "settings", onClick = onOpenSettings)
            }
        }
    }
}

private fun sidebarPrefs(context: Context) = context.getSharedPreferences("filo_sidebar", Context.MODE_PRIVATE)

private fun loadExpandedGroups(context: Context): Set<Int> =
    sidebarPrefs(context).getString("expanded", "").orEmpty().split(",").mapNotNull { it.toIntOrNull() }.toSet()

private fun storeExpandedGroups(context: Context, groups: Set<Int>) {
    sidebarPrefs(context).edit().putString("expanded", groups.joinToString(",")).apply()
}

// 2.25 units of the 24-unit icon grid are 1.5dp at 16dp.
private const val NavIconStroke = 2.25f
private val FoldEasing = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
private val ChevronEasing = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)

@Composable
private fun navRowModifier(active: Boolean, onClick: () -> Unit): Modifier {
    val colors = Filo.colors
    return Modifier
        .fillMaxWidth()
        .heightIn(min = Filo.SbRow)
        .clip(RoundedCornerShape(Filo.SbRadius))
        .background(if (active) colors.accentSoft else Color.Transparent)
        .clickable(role = Role.Button, onClick = onClick)
        .semantics { if (active) selected = true }
}

@Composable
private fun NavLabel(label: String, active: Boolean, modifier: Modifier, muted: Boolean = false) {
    Text(
        label,
        fontSize = 14.sp,
        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
        color = if (muted) Filo.colors.muted else Filo.colors.text,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier,
    )
}

// Centered under the header's trailing button; a longer number grows to the
// left, where the label gives way.
@Composable
private fun NavCount(count: Int, active: Boolean) {
    if (count > 0) {
        val label = trf("未読%d件", count)
        Text(
            "$count",
            style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"),
            fontSize = 12.sp,
            color = if (active) Filo.colors.text else Filo.colors.muted,
            textAlign = TextAlign.Center,
            maxLines = 1,
            modifier = Modifier.widthIn(min = Filo.SbIcon).semantics { contentDescription = label },
        )
    }
}

// The header's buttons and the tag rows' disclosure: a square as tall as a row,
// so its glyph lands on the icon column (left) or on its mirror (right).
@Composable
private fun NavIconButton(
    icon: FiloIconName,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    expanded: Boolean = false,
    rotation: Float = 0f,
) {
    Box(
        modifier = modifier
            .size(Filo.SbRow)
            .clip(RoundedCornerShape(Filo.SbRadius))
            .background(if (expanded) Filo.colors.pressed else Color.Transparent)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        FiloIcon(icon, size = Filo.SbIcon, stroke = NavIconStroke, modifier = Modifier.rotate(rotation))
    }
}

@Composable
private fun NavRow(
    label: String,
    icon: FiloIconName,
    active: Boolean,
    onClick: () -> Unit,
    count: Int = 0,
) {
    Row(
        modifier = navRowModifier(active, onClick).padding(horizontal = Filo.SbInset),
        horizontalArrangement = Arrangement.spacedBy(Filo.SbGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FiloIcon(
            icon,
            size = Filo.SbIcon,
            tint = if (active) Filo.colors.accent else Filo.colors.muted,
            stroke = NavIconStroke,
        )
        NavLabel(label, active, Modifier.weight(1f))
        NavCount(count, active)
    }
}

// A tag row: the disclosure button sits in the icon slot so labels line up
// with the plain rows above. The untagged group has no list of its own.
@Composable
private fun NavGroupRow(
    label: String,
    count: Int,
    expanded: Boolean,
    active: Boolean,
    onToggle: () -> Unit,
    onClick: (() -> Unit)?,
) {
    val chevronRotation by animateFloatAsState(if (expanded) 90f else 0f, tween(200, easing = ChevronEasing), label = "chevron")
    // The untagged group has no list of its own: the whole row expands.
    Box(
        navRowModifier(active, onClick ?: onToggle)
            .then(if (onClick == null) Modifier.disclosure(expanded, onToggle) else Modifier),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = Filo.SbRow)
                .padding(start = Filo.SbText, end = Filo.SbInset),
            horizontalArrangement = Arrangement.spacedBy(Filo.SbGap),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NavLabel(label, active, Modifier.weight(1f), muted = onClick == null)
            NavCount(count, active)
        }
        if (onClick == null) {
            Box(Modifier.align(Alignment.CenterStart).size(Filo.SbRow), contentAlignment = Alignment.Center) {
                FiloIcon(FiloIconName.ChevronRight, size = Filo.SbIcon, stroke = NavIconStroke, modifier = Modifier.rotate(chevronRotation))
            }
        } else {
            NavIconButton(
                FiloIconName.ChevronRight,
                label = "$label: ${if (expanded) tr("折りたたむ") else tr("展開")}",
                onClick = onToggle,
                modifier = Modifier.align(Alignment.CenterStart).disclosure(expanded, onToggle),
                rotation = chevronRotation,
            )
        }
    }
}

@Composable
private fun SubscriptionNavRow(subscription: Subscription, active: Boolean, onClick: () -> Unit) {
    val unhealthy = subscription.initialFetchStatus == "failed" || subscription.feedHealthStatus == "paused"
    val stale = subscription.feedHealthStatus == "stale"
    val label = tr("更新異常")
    Row(
        modifier = navRowModifier(active, onClick).padding(start = Filo.SbText, end = Filo.SbInset),
        horizontalArrangement = Arrangement.spacedBy(Filo.SbGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NavLabel(subscription.displayTitle, active, Modifier.weight(1f), muted = stale)
        if (unhealthy) {
            Box(
                Modifier
                    .size(6.dp)
                    .background(Filo.colors.danger, CircleShape)
                    .semantics { contentDescription = label },
            )
        }
        NavCount(subscription.unreadCount, active)
    }
}
