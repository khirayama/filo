package com.filo.app

import com.filo.app.ui.toShortcutKey
import com.filo.app.ui.filoButton
import com.filo.app.ui.appShortcut
import com.filo.app.ui.ShortcutPreference
import com.filo.app.ui.ShortcutHelpDialog
import com.filo.app.ui.ShortcutHandler
import com.filo.app.ui.ShortcutDispatcher
import com.filo.app.ui.LocalFieldLabel
import com.filo.app.ui.AppShortcut
import com.filo.app.ui.AppDestination
import com.filo.app.ui.AnnouncerRegion
import com.filo.app.ui.AnnounceEffect
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.Role
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import android.view.KeyEvent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.filo.app.ui.ButtonKind
import com.filo.app.ui.Filo
import com.filo.app.ui.FiloBrand
import com.filo.app.ui.FiloButton
import com.filo.app.ui.FiloDrawer
import com.filo.app.ui.FiloSpinnerMark
import com.filo.app.ui.FiloTextField
import com.filo.app.ui.FiloTheme
import com.filo.app.ui.SidebarNav
import com.filo.app.ui.tr
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    // URLs shared one after another wait their turn instead of replacing the
    // one on screen; adding or cancelling moves on to the next (iOS `SharedURLInbox`).
    private val sharedUrls = mutableStateListOf<String>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        receiveSharedUrl(intent)
        LanguagePreference.load(this)
        ThemePreference.load(this)
        ShortcutPreference.load(this)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        setContent {
            FiloTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = Filo.colors.bg,
                ) {
                    AnnouncerRegion()
                    AuthRoot(
                        sharedUrl = sharedUrls.firstOrNull(),
                        onSharedUrlConsumed = { if (sharedUrls.isNotEmpty()) sharedUrls.removeAt(0) },
                    )
                }
            }
        }
    }

    // Keys that no focused control used (`ShortcutDispatcher`).
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean =
        ShortcutDispatcher.dispatch(event.toShortcutKey()) || super.onKeyDown(keyCode, event)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        receiveSharedUrl(intent)
    }

    private fun receiveSharedUrl(intent: Intent?) {
        val url = extractSharedUrl(intent) ?: return
        if (url !in sharedUrls) sharedUrls.add(url)
        // Consume the launch intent so a recreated Activity does not queue the
        // same share again.
        intent?.removeExtra(Intent.EXTRA_TEXT)
        if (intent?.action != Intent.ACTION_SEND) intent?.data = null
    }

    private fun extractSharedUrl(intent: Intent?): String? {
        val candidate = when (intent?.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            else -> intent?.dataString
        }?.trim() ?: return null
        return Regex("https?://\\S+", RegexOption.IGNORE_CASE).find(candidate)?.value?.trimEnd('.', ',', ')', ']', '"')
    }
}

@Composable
private fun AuthRoot(
    sharedUrl: String? = null,
    onSharedUrlConsumed: () -> Unit = {},
    mainViewModel: MainViewModel = viewModel(),
) {
    val uiState by mainViewModel.uiState.collectAsState()

    if (uiState.isSignedIn) {
        RssNavigation(
            onSignOut = mainViewModel::signOut,
            onAccountDeleted = mainViewModel::accountDeleted,
            sharedUrl = sharedUrl,
            onSharedUrlConsumed = onSharedUrlConsumed,
        )
        return
    }

    AuthScreen(
        uiState = uiState,
        onEmailChanged = mainViewModel::setEmail,
        onPasswordChanged = mainViewModel::setPassword,
        onModeChanged = mainViewModel::setMode,
        onSignIn = mainViewModel::signIn,
        onSignUp = mainViewModel::signUp,
        onSendResetCode = mainViewModel::sendResetCode,
        onBackToSignIn = mainViewModel::backToSignIn,
    )
}

// settings.theme を描画へ反映する。サーバー設定が届く前のフラッシュを防ぐため、
// 最後に適用した値を SharedPreferences に保持する (web の lib/theme.ts と同じ方針)
object ThemePreference {
    var value by mutableStateOf("system")
        private set

    fun load(context: Context) {
        value = prefs(context).getString("theme", "system") ?: "system"
    }

    fun set(context: Context, theme: String) {
        value = theme
        prefs(context).edit().putString("theme", theme).apply()
    }

    private fun prefs(context: Context) =
        context.getSharedPreferences("filo_theme", Context.MODE_PRIVATE)
}

@Preview(showBackground = true)
@Composable
private fun AuthScreenPreview() {
    FiloTheme {
        AuthScreen(
            uiState = AuthUiState(),
            onEmailChanged = {},
            onPasswordChanged = {},
            onModeChanged = {},
            onSignIn = {},
            onSignUp = {},
            onSendResetCode = {},
            onBackToSignIn = {},
        )
    }
}

// Mirrors the web's narrow auth layout (global.css `.auth-*`, ≤760px): brand
// at the top, then a vertically centred form with labels above the fields.
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AuthScreen(
    uiState: AuthUiState,
    onEmailChanged: (String) -> Unit,
    onPasswordChanged: (String) -> Unit,
    onModeChanged: (AuthMode) -> Unit,
    onSignIn: () -> Unit,
    onSignUp: () -> Unit,
    onSendResetCode: () -> Unit,
    onBackToSignIn: () -> Unit,
) {
    val colors = Filo.colors
    val submit = when (uiState.mode) {
        AuthMode.SignIn -> onSignIn
        AuthMode.SignUp -> onSignUp
        AuthMode.ResetPasswordRequest -> onSendResetCode
    }
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .drawBehind {
                drawRect(
                    Brush.radialGradient(
                        listOf(colors.accent.copy(alpha = 0.18f), Color.Transparent),
                        center = Offset(size.width * 0.1f, size.height * 0.12f),
                        radius = size.maxDimension * 0.4f,
                    ),
                )
                drawRect(
                    Brush.radialGradient(
                        listOf(Color(0xFFFF4DB8).copy(alpha = 0.14f), Color.Transparent),
                        center = Offset(size.width * 0.9f, size.height * 0.88f),
                        radius = size.maxDimension * 0.38f,
                    ),
                )
            }
            .safeDrawingPadding()
            .imePadding(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight)
                .padding(horizontal = 22.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            FiloBrand(size = 40.dp, nameStyle = TextStyle(fontSize = 16.sp))
            Column(
                modifier = Modifier
                    .padding(vertical = 42.dp)
                    .widthIn(max = 420.dp)
                    .fillMaxWidth()
                    .align(Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(24.dp),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        when (uiState.mode) {
                            AuthMode.SignIn -> tr("サインイン")
                            AuthMode.SignUp -> tr("アカウント作成")
                            AuthMode.ResetPasswordRequest -> tr("パスワードをリセット")
                        },
                        fontSize = 36.sp,
                        lineHeight = 38.sp,
                        letterSpacing = (-0.045).em,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                        modifier = Modifier.semantics { heading() },
                    )
                    Text(
                        when (uiState.mode) {
                            AuthMode.SignIn, AuthMode.SignUp -> tr("RSSで集めた記事を、翻訳して読み、聴く。")
                            AuthMode.ResetPasswordRequest -> tr("登録済みのメールアドレスにリセット用のリンクを送信します。")
                        },
                        fontSize = 16.sp,
                        lineHeight = 26.sp,
                        color = colors.muted,
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    when (uiState.mode) {
                        AuthMode.SignIn, AuthMode.SignUp -> {
                            EmailField(uiState.email, onEmailChanged)
                            PasswordField(
                                label = tr("パスワード"),
                                value = uiState.password,
                                onValueChange = onPasswordChanged,
                                hint = tr("8文字以上のパスワード"),
                                isNew = uiState.mode == AuthMode.SignUp,
                                onDone = submit,
                            )
                        }
                        AuthMode.ResetPasswordRequest -> EmailField(uiState.email, onEmailChanged, onDone = submit)
                    }
                }

                uiState.errorMessage?.let { AuthNotice(tr(it), error = true) }
                uiState.statusMessage?.let { AuthNotice(tr(it), error = false) }

                AuthPrimaryButton(
                    text = when (uiState.mode) {
                        AuthMode.SignIn -> tr("サインイン")
                        AuthMode.SignUp -> tr("アカウント作成")
                        AuthMode.ResetPasswordRequest -> tr("リセットメールを送信")
                    },
                    isLoading = uiState.isSubmitting,
                    onClick = submit,
                )

                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    when (uiState.mode) {
                        AuthMode.SignIn -> {
                            AuthLink(tr("パスワードをお忘れですか？")) { onModeChanged(AuthMode.ResetPasswordRequest) }
                            AuthLink(tr("アカウントを作成")) { onModeChanged(AuthMode.SignUp) }
                        }
                        AuthMode.SignUp -> AuthLink(tr("サインインへ戻る")) { onModeChanged(AuthMode.SignIn) }
                        AuthMode.ResetPasswordRequest -> AuthLink(tr("サインインへ戻る"), onBackToSignIn)
                    }
                }
            }
            Spacer(Modifier)
        }
    }
}

@Composable
private fun AuthField(label: String, hint: String? = null, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Filo.colors.text)
        CompositionLocalProvider(LocalFieldLabel provides label, content = content)
        if (hint != null) Text(hint, fontSize = 12.sp, color = Filo.colors.muted)
    }
}

@Composable
private fun AuthInput(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    password: Boolean = false,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
    val colors = Filo.colors
    FiloTextField(
        value = value,
        onValueChange = onValueChange,
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        height = 52.dp,
        shape = RoundedCornerShape(14.dp),
        background = colors.bg.copy(alpha = 0.72f).compositeOver(colors.surface),
        textSize = 16,
        modifier = modifier.fillMaxWidth(),
    )
}

@Composable
private fun EmailField(
    value: String,
    onValueChange: (String) -> Unit,
    onDone: (() -> Unit)? = null,
) {
    AuthField(tr("メールアドレス")) {
        AuthInput(
            value = value,
            onValueChange = onValueChange,
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false,
                keyboardType = KeyboardType.Email,
                imeAction = if (onDone != null) ImeAction.Done else ImeAction.Next,
            ),
            keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
            modifier = Modifier.semantics { contentType = ContentType.EmailAddress },
        )
    }
}

@Composable
private fun PasswordField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    hint: String? = null,
    isNew: Boolean = false,
    onDone: (() -> Unit)? = null,
) {
    AuthField(label, hint) {
        AuthInput(
            value = value,
            onValueChange = onValueChange,
            password = true,
            keyboardOptions = KeyboardOptions(
                autoCorrectEnabled = false,
                keyboardType = KeyboardType.Password,
                imeAction = if (onDone != null) ImeAction.Done else ImeAction.Next,
            ),
            keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
            modifier = Modifier.semantics {
                contentType = if (isNew) ContentType.NewPassword else ContentType.Password
            },
        )
    }
}

@Composable
private fun AuthNotice(message: String, error: Boolean) {
    val colors = Filo.colors
    AnnounceEffect(message)
    Text(
        message,
        fontSize = 13.sp,
        lineHeight = 20.sp,
        color = if (error) colors.danger else colors.ok,
        modifier = Modifier
            .fillMaxWidth()
            .background(if (error) colors.dangerBg else colors.okBg, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
    )
}

@Composable
private fun AuthPrimaryButton(text: String, isLoading: Boolean, onClick: () -> Unit) {
    val colors = Filo.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .shadow(12.dp, shape, ambientColor = colors.accent, spotColor = colors.accent)
            .clip(shape)
            .background(Brush.linearGradient(listOf(colors.primary, Color(0xFF7658E8))))
            .filoButton(enabled = !isLoading, onClick = onClick)
            .padding(start = 19.dp, end = 17.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(if (isLoading) tr("処理中…") else text, color = colors.onPrimary, fontSize = 16.sp, fontWeight = FontWeight.ExtraBold)
        if (isLoading) FiloSpinnerMark() else Text("↗", color = colors.onPrimary, fontSize = 16.sp, fontWeight = FontWeight.ExtraBold, modifier = Modifier.clearAndSetSemantics {})
    }
}

@Composable
private fun AuthLink(label: String, onClick: () -> Unit) {
    Text(
        label,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        color = Filo.colors.accent,
        modifier = Modifier
            .clip(RoundedCornerShape(Filo.RadiusSm))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 6.dp),
    )
}

@Composable
private fun RssNavigation(
    onSignOut: () -> Unit,
    onAccountDeleted: () -> Unit,
    sharedUrl: String? = null,
    onSharedUrlConsumed: () -> Unit = {},
) {
    val navController = rememberNavController()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val titleTranslations = remember { com.filo.app.ui.TitleTranslationStore(context, scope) }
    val readingPlayer = remember { com.filo.app.ui.ReadingPlayerController(context.applicationContext, scope) }
    val articlesModel: com.filo.app.ui.ArticlesViewModel = viewModel()
    val currentBackStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = currentBackStackEntry?.destination?.route
    val isReadingBrowser = currentRoute?.startsWith("reading") == true
    var drawerOpen by remember { mutableStateOf(false) }
    var showShortcutHelp by remember { mutableStateOf(false) }
    val backDispatcher = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher

    fun navigateSingleTop(route: String) {
        navController.navigate(route) {
            launchSingleTop = true
        }
    }

    // Sidebar destinations are siblings of the articles view: they replace
    // whatever is stacked above it instead of piling up (iOS `navigate`).
    fun navigateFromSidebar(route: String) {
        navController.navigate(route) {
            popUpTo("articles")
            launchSingleTop = true
        }
    }

    fun selectView(tagId: Int?, readingList: Boolean, bookmarked: Boolean) {
        articlesModel.selectedTagId = tagId
        articlesModel.readingListOnly = readingList
        articlesModel.bookmarkedOnly = bookmarked
        navController.popBackStack("articles", false)
    }

    ShortcutHandler { key ->
        val shortcut = appShortcut(key)
        when {
            shortcut == null || currentRoute?.startsWith("accountDeletion") == true -> false
            shortcut == AppShortcut.Back -> {
                // Escape goes back but, unlike the system back, never leaves the app.
                val canGoBack = drawerOpen || currentRoute != "articles"
                if (canGoBack) backDispatcher?.onBackPressed()
                canGoBack
            }
            !ShortcutPreference.enabled || drawerOpen -> false
            shortcut is AppShortcut.Navigate -> {
                when (shortcut.destination) {
                    AppDestination.AllArticles -> selectView(null, readingList = false, bookmarked = false)
                    AppDestination.ReadingList -> selectView(null, readingList = true, bookmarked = false)
                    AppDestination.Bookmarks -> selectView(null, readingList = false, bookmarked = true)
                    AppDestination.Subscriptions -> navigateFromSidebar("subscriptions")
                    AppDestination.Tags -> navigateFromSidebar("tags")
                    AppDestination.Status -> navigateFromSidebar("status")
                    AppDestination.Settings -> navigateFromSidebar("settings")
                }
                true
            }
            else -> {
                showShortcutHelp = true
                true
            }
        }
    }
    if (showShortcutHelp) ShortcutHelpDialog(onDismiss = { showShortcutHelp = false })

    LaunchedEffect(currentBackStackEntry?.destination?.route) {
        currentBackStackEntry?.destination?.route?.let { route ->
            Analytics.screen(route.substringBefore('/').substringBefore('?'))
            // The article screen loads this as part of its initial request. On
            // return from another screen, pick up what it changed, but do not
            // race that first load with a duplicate request.
            if (route == "articles" && articlesModel.articles.isNotEmpty()) articlesModel.refreshAppData()
        }
    }

    DisposableEffect(Unit) {
        onDispose { readingPlayer.shutdown() }
    }

    if (titleTranslations.isShowingSetup) {
        com.filo.app.ui.TitleTranslationSetupSheet(titleTranslations) {
            titleTranslations.isShowingSetup = false
        }
    }

    LaunchedEffect(sharedUrl) {
        if (sharedUrl != null) navigateSingleTop("addArticle")
    }

    Column(
        Modifier
            .fillMaxSize()
            .safeDrawingPadding(),
    ) {
        BoxWithConstraints(modifier = Modifier.weight(1f)) {
            val isDesktop = maxWidth >= 1024.dp
            // Top-level screens open the drawer from their header on phones;
            // on wide screens the sidebar is always visible.
            val openMenu: (() -> Unit)? = if (isDesktop) null else ({ drawerOpen = true })
            val sidebar: @Composable (onClose: (() -> Unit)?) -> Unit = { onClose ->
                fun go(action: () -> Unit) {
                    drawerOpen = false
                    action()
                }
                SidebarNav(
                    tags = articlesModel.tags,
                    subscriptions = articlesModel.subscriptions,
                    unreadCounts = articlesModel.unreadCounts,
                    selectedTagId = articlesModel.selectedTagId,
                    readingListOnly = articlesModel.readingListOnly,
                    bookmarkedOnly = articlesModel.bookmarkedOnly,
                    activeRoute = currentRoute,
                    activeSubscriptionId = currentBackStackEntry?.arguments?.getString("id")?.toIntOrNull(),
                    onClose = onClose,
                    onSelectView = { tagId, readingList, bookmarked ->
                        go { selectView(tagId, readingList, bookmarked) }
                    },
                    onOpenSubscription = { go { navigateFromSidebar("subscription/$it") } },
                    onOpenAddFeed = { go { navigateSingleTop("addFeed") } },
                    onOpenAddArticle = { go { navigateSingleTop("addArticle") } },
                    onOpenSubscriptions = { go { navigateFromSidebar("subscriptions") } },
                    onOpenTags = { go { navigateFromSidebar("tags") } },
                    onOpenStatus = { go { navigateFromSidebar("status") } },
                    onOpenSettings = { go { navigateFromSidebar("settings") } },
                )
            }
            val navContent: @Composable () -> Unit = {
                NavHost(
                    navController = navController,
                    startDestination = "articles",
                    modifier = Modifier.fillMaxSize(),
                    enterTransition = { slideInHorizontally(tween(280)) { it } },
                    exitTransition = { slideOutHorizontally(tween(280)) { -it / 3 } },
                    popEnterTransition = { slideInHorizontally(tween(280)) { -it / 3 } },
                    popExitTransition = { slideOutHorizontally(tween(280)) { it } },
                ) {
                    screen("articles") { entry ->
                        val selectedTagId by entry.savedStateHandle
                            .getStateFlow<Int?>("selectedTagId", null)
                            .collectAsState()
                        val initialReadingList by entry.savedStateHandle
                            .getStateFlow("readingList", false)
                            .collectAsState()
                        com.filo.app.ui.ArticlesScreen(
                            translations = titleTranslations,
                            model = articlesModel,
                            onOpenMenu = openMenu,
                            initialSelectedTagId = selectedTagId,
                            onInitialSelectedTagConsumed = {
                                entry.savedStateHandle.remove<Int>("selectedTagId")
                            },
                            initialReadingList = initialReadingList,
                            onInitialReadingListConsumed = {
                                entry.savedStateHandle.remove<Boolean>("readingList")
                            },
                            onOpenSubscription = { navigateSingleTop("subscription/$it") },
                            onOpenAddFeed = { navigateSingleTop("addFeed") },
                            onStartReading = { autoplay -> navigateSingleTop("reading/$autoplay") },
                            onOpenArticle = { article ->
                                Analytics.track("select_item", mapOf("article_id" to article.id))
                                safeHttpUrl(article.canonicalUrl)?.let { url ->
                                    navController.navigate(
                                        "reading-article/${article.id}?url=${Uri.encode(url)}" +
                                            "&title=${Uri.encode(article.title)}" +
                                            "&language=${Uri.encode(article.sourceLanguage ?: "")}",
                                    ) { launchSingleTop = true }
                                }
                            },
                        )
                    }
                    screen("reading/{autoplay}") { entry ->
                        com.filo.app.ui.ReadingSessionScreen(
                            player = readingPlayer,
                            autoplay = entry.arguments?.getString("autoplay").toBoolean(),
                            onBack = { navController.navigateUp() },
                        )
                    }
                    screen(
                        "reading-page?url={url}",
                        arguments = listOf(navArgument("url") { type = NavType.StringType }),
                    ) { entry ->
                        com.filo.app.ui.ReadingSessionScreen(
                            player = readingPlayer,
                            autoplay = false,
                            temporaryUrl = entry.arguments?.getString("url"),
                            onBack = { navController.navigateUp() },
                        )
                    }
                    screen(
                        "reading-article/{articleId}?url={url}&title={title}&language={language}",
                        arguments = listOf(
                            navArgument("articleId") { type = NavType.IntType },
                            navArgument("url") { type = NavType.StringType },
                            navArgument("title") { type = NavType.StringType },
                            navArgument("language") { type = NavType.StringType },
                        ),
                    ) { entry ->
                        val article = com.filo.app.api.ReadingSessionArticle(
                            id = entry.arguments?.getInt("articleId") ?: 0,
                            title = entry.arguments?.getString("title").orEmpty(),
                            sourceLanguage = entry.arguments?.getString("language")?.takeIf { it.isNotBlank() },
                            canonicalUrl = entry.arguments?.getString("url"),
                            feedTitle = com.filo.app.ui.AppStrings.get("記事"),
                        )
                        com.filo.app.ui.ReadingSessionScreen(
                            player = readingPlayer,
                            autoplay = false,
                            directArticle = article,
                            onBack = { navController.navigateUp() },
                        )
                    }
                    screen("subscriptions") {
                        com.filo.app.ui.SubscriptionsScreen(
                            onOpenMenu = openMenu,
                            onOpenSubscription = { navigateSingleTop("subscription/$it") },
                            onOpenAddFeed = { navigateSingleTop("addFeed") },
                            onOpenTags = { navigateSingleTop("tags") },
                            onSelectTag = { tagId ->
                                navController.getBackStackEntry("articles")
                                    .savedStateHandle["selectedTagId"] = tagId
                                navController.popBackStack("articles", false)
                            },
                        )
                    }
                    screen("addFeed") {
                        com.filo.app.ui.AddFeedScreen(
                            onBack = { navController.navigateUp() },
                            onOpenSubscription = { navigateFromSidebar("subscription/$it") },
                            onCreated = { articlesModel.reload() },
                        )
                    }
                    screen("addArticle") {
                        com.filo.app.ui.AddArticleScreen(
                            initialUrl = sharedUrl.orEmpty(),
                            onBack = {
                                onSharedUrlConsumed()
                                navController.navigateUp()
                            },
                            onSaved = {
                                onSharedUrlConsumed()
                                scope.launch { articlesModel.reload() }
                                navController.getBackStackEntry("articles")
                                    .savedStateHandle["readingList"] = true
                                navController.popBackStack("articles", false)
                            },
                        )
                    }
                    screen("tags") { com.filo.app.ui.TagsScreen(onOpenMenu = openMenu) }
                    screen("status") {
                        com.filo.app.ui.StatusScreen(
                            onOpenMenu = openMenu,
                            onOpenSubscription = { navigateSingleTop("subscription/$it") },
                        )
                    }
                    screen("settings") {
                        com.filo.app.ui.SettingsScreen(
                            translations = titleTranslations,
                            onOpenMenu = openMenu,
                            onSignOut = onSignOut,
                            onDeletionAccepted = { token ->
                                navigateSingleTop("accountDeletion?token=${Uri.encode(token)}")
                            },
                        )
                    }
                    screen("subscription/{id}") { entry ->
                        val id = entry.arguments?.getString("id")?.toIntOrNull() ?: return@screen
                        com.filo.app.ui.SubscriptionDetailScreen(
                            translations = titleTranslations,
                            subscriptionId = id,
                            onBack = { navController.navigateUp() },
                            onSelectTag = { tagId ->
                                navController.getBackStackEntry("articles")
                                    .savedStateHandle["selectedTagId"] = tagId
                                navController.popBackStack("articles", false)
                            },
                            onOpenArticle = { article ->
                                safeHttpUrl(article.canonicalUrl)?.let { url ->
                                    navController.navigate(
                                        "reading-article/${article.id}?url=${Uri.encode(url)}" +
                                            "&title=${Uri.encode(article.title)}" +
                                            "&language=${Uri.encode(article.sourceLanguage ?: "")}",
                                    ) { launchSingleTop = true }
                                }
                            },
                        )
                    }
                    screen("accountDeletion?token={token}") { entry ->
                        com.filo.app.ui.AccountDeletionScreen(
                            deletionToken = entry.arguments?.getString("token"),
                            onSignOut = onAccountDeleted,
                            onBackToSettings = { navController.navigateUp() },
                        )
                    }
                }
            }
            CompositionLocalProvider(com.filo.app.ui.LocalFiloIsDesktop provides isDesktop) {
                if (isDesktop) {
                    val sidebarBorder = Filo.colors.mutedBorder
                    Row(Modifier.fillMaxSize()) {
                        Box(
                            Modifier
                                .width(Filo.SidebarWidth)
                                .fillMaxSize()
                                .background(Filo.colors.sidebar)
                                .drawBehind {
                                    drawRect(
                                        sidebarBorder,
                                        topLeft = Offset(size.width - 1.dp.toPx(), 0f),
                                        size = size.copy(width = 1.dp.toPx()),
                                    )
                                },
                        ) { sidebar(null) }
                        Box(Modifier.weight(1f)) { navContent() }
                    }
                } else {
                    FiloDrawer(
                        open = drawerOpen && !isReadingBrowser,
                        onOpenChange = { drawerOpen = it },
                        // Only the screens that show the menu button open by drag.
                        gesturesEnabled = currentRoute in setOf("articles", "subscriptions", "tags", "status", "settings"),
                        drawerContent = { sidebar { drawerOpen = false } },
                        content = navContent,
                    )
                }
            }
        }
        if (readingPlayer.isPlaying && !isReadingBrowser) {
            com.filo.app.ui.ReadingMiniPlayer(readingPlayer)
        }
    }
}

// Every destination paints the page background, so the slide transition never
// shows the outgoing screen through the incoming one (iOS `FiloPage` does the same).
private fun NavGraphBuilder.screen(
    route: String,
    arguments: List<NamedNavArgument> = emptyList(),
    content: @Composable (NavBackStackEntry) -> Unit,
) = composable(route, arguments) { entry ->
    Box(Modifier.fillMaxSize().background(Filo.colors.bg)) { content(entry) }
}
