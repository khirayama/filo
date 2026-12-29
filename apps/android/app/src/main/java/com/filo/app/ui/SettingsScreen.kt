package com.filo.app.ui

import androidx.compose.ui.semantics.Role
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.filo.app.LanguagePreference
import com.filo.app.ThemePreference
import com.filo.app.api.ApiClient
import com.filo.app.api.ApiException
import com.filo.app.api.CreatedApiToken
import com.filo.app.api.ErrorMessages
import com.filo.app.api.OpmlImportJob
import com.filo.app.api.UserSettings
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val SupportedLanguages = listOf("ja", "en", "zh", "ko", "es")

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SettingsScreen(
    translations: TitleTranslationStore,
    onOpenMenu: (() -> Unit)?,
    onSignOut: () -> Unit,
    onDeletionAccepted: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    var settings by remember { mutableStateOf<UserSettings?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var errorMessage by remember { mutableStateOf<AppText?>(null) }
    var importJob by remember { mutableStateOf<OpmlImportJob?>(null) }
    var createdToken by remember { mutableStateOf<CreatedApiToken?>(null) }
    var accountEmail by remember { mutableStateOf("") }
    var accountDialog by remember { mutableStateOf<AccountDialogKind?>(null) }
    var licenses by remember { mutableStateOf<LicenseKind?>(null) }
    var showShortcuts by remember { mutableStateOf(false) }
    var exportedBytes by remember { mutableStateOf<ByteArray?>(null) }

    suspend fun reload() {
        isLoading = true
        errorMessage = null
        try {
            val loadedSettings = ApiClient.getSettings()
            // Apply the server language before publishing the screen state so
            // the first rendered settings frame cannot mix languages.
            ThemePreference.set(context, loadedSettings.theme)
            LanguagePreference.set(context, loadedSettings.language)
            translations.configure(loadedSettings.language, loadedSettings.readableLanguages)
            settings = loadedSettings
        } catch (e: Exception) {
            errorMessage = ErrorMessages.forErrorText(e)
        }
        isLoading = false
    }

    LaunchedEffect(Unit) { reload() }
    // Only shown, so a failure leaves the row empty instead of the screen.
    LaunchedEffect(Unit) { runCatching { ApiClient.getAccountEmail() }.onSuccess { accountEmail = it } }

    fun update(
        theme: String? = null,
        language: String? = null,
        readableLanguages: List<String>? = null,
        articleSortOrder: String? = null,
        openInBrowserByDefault: Boolean? = null,
        markReadOnOpen: Boolean? = null,
    ) {
        scope.launch {
            val previous = settings
            // Only the fields this call sent, so that a change still in flight keeps its value.
            fun mergeSent(source: UserSettings): UserSettings {
                val current = settings ?: return source
                return current.copy(
                    theme = if (theme != null) source.theme else current.theme,
                    language = if (language != null) source.language else current.language,
                    readableLanguages = if (readableLanguages != null) source.readableLanguages else current.readableLanguages,
                    articleSortOrder = if (articleSortOrder != null) source.articleSortOrder else current.articleSortOrder,
                    openInBrowserByDefault = if (openInBrowserByDefault != null) source.openInBrowserByDefault else current.openInBrowserByDefault,
                    markReadOnOpen = if (markReadOnOpen != null) source.markReadOnOpen else current.markReadOnOpen,
                )
            }
            if (language != null) LanguagePreference.set(context, language)
            if (theme != null) ThemePreference.set(context, theme)
            settings = previous?.copy(
                theme = theme ?: previous.theme,
                language = language ?: previous.language,
                readableLanguages = readableLanguages ?: previous.readableLanguages,
                articleSortOrder = articleSortOrder ?: previous.articleSortOrder,
                openInBrowserByDefault = openInBrowserByDefault ?: previous.openInBrowserByDefault,
                markReadOnOpen = markReadOnOpen ?: previous.markReadOnOpen,
            )
            try {
                val updatedSettings = ApiClient.updateSettings(
                    theme, language, readableLanguages, articleSortOrder, openInBrowserByDefault, markReadOnOpen,
                )
                listOf(
                    "theme" to theme,
                    "language" to language,
                    "readable_languages" to readableLanguages?.size,
                    "article_sort_order" to articleSortOrder,
                    "open_in_browser_by_default" to openInBrowserByDefault,
                    "mark_read_on_open" to markReadOnOpen,
                ).filter { it.second != null }.forEach { (setting, value) ->
                    com.filo.app.Analytics.track("settings_change", mapOf("setting" to setting, "value" to value.toString()))
                }
                val merged = mergeSent(updatedSettings)
                ThemePreference.set(context, merged.theme)
                LanguagePreference.set(context, merged.language)
                translations.configure(merged.language, merged.readableLanguages)
                settings = merged
            } catch (e: Exception) {
                previous?.let(::mergeSent)?.let { restored ->
                    ThemePreference.set(context, restored.theme)
                    LanguagePreference.set(context, restored.language)
                    settings = restored
                }
                errorMessage = ErrorMessages.forErrorText(e)
            }
        }
    }

    AnnounceEffect(
        importJob?.let { job ->
            when (job.status) {
                "pending", "running" -> tr("インポート処理中…")
                "completed" -> "${tr("インポート完了")} ${trf("追加 %d / スキップ %d / 失敗 %d", job.created ?: 0, job.skipped ?: 0, job.failed ?: 0)}"
                else -> tr("インポート失敗")
            }
        },
    )

    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            try {
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("could not read file")
                var job = ApiClient.importOpml(bytes, "import.opml")
                com.filo.app.Analytics.track("import_opml", mapOf("file_type" to "opml"))
                importJob = job
                while (job.status == "pending" || job.status == "running") {
                    delay(3000)
                    // The import goes on server-side; a dropped connection only skips one check.
                    job = try {
                        ApiClient.getOpmlImport(job.jobId)
                    } catch (e: ApiException) {
                        if (e.code == "network_error") job else throw e
                    }
                    importJob = job
                }
            } catch (e: Exception) {
                errorMessage = ErrorMessages.forErrorText(e)
            }
        }
    }

    val exportLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("text/x-opml"),
    ) { uri ->
        val bytes = exportedBytes
        if (uri == null || bytes == null) return@rememberLauncherForActivityResult
        scope.launch {
            errorMessage = null
            try {
                val output = context.contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("could not write file")
                output.use { it.write(bytes) }
            } catch (e: Exception) {
                errorMessage = ErrorMessages.forErrorText(e)
            } finally {
                exportedBytes = null
            }
        }
    }


    Column(Modifier.fillMaxSize()) {
        FiloHeader(
            title = tr("設定"),
            lead = if (onOpenMenu != null) HeaderLead.Menu else HeaderLead.None,
            onLead = { onOpenMenu?.invoke() },
        )
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(PagePadding),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            errorMessage?.let { FiloErrorBox(tr(it)) { scope.launch { reload() } } }
            val current = settings
            if (isLoading || current == null) {
                FiloSpinner()
                return@Column
            }
            SettingSection(tr("アカウント")) {
                SettingRow(tr("メールアドレス")) {
                    Text(accountEmail, fontSize = 14.sp, color = Filo.colors.muted)
                }
                SettingDivider()
                SettingBlock {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        FiloButton(tr("メールアドレスを変更"), { accountDialog = AccountDialogKind.Email })
                        FiloButton(tr("パスワードを変更"), { accountDialog = AccountDialogKind.Password })
                    }
                }
            }

            SettingSection(tr("表示")) {
                SettingRow(tr("テーマ")) {
                    FiloSelect(
                        options = listOf("system" to tr("システムに合わせる"), "light" to tr("ライト"), "dark" to tr("ダーク")),
                        selected = current.theme,
                        onSelect = { update(theme = it) },
                        label = tr("テーマ"),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                SettingDivider()
                SettingRow(tr("言語"), hint = tr("一覧の翻訳トグルは、タイトルをこの言語へ翻訳します。")) {
                    FiloSelect(
                        options = SupportedLanguages.map { it to AppStrings.languageName(it) },
                        selected = current.language,
                        onSelect = { update(language = it) },
                        label = tr("言語"),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                SettingDivider()
                SettingRow(tr("記事の並び順")) {
                    FiloSelect(
                        options = listOf("published_at_desc" to tr("公開日時が新しい順"), "fetched_at_desc" to tr("取得日時が新しい順")),
                        selected = current.articleSortOrder,
                        onSelect = { update(articleSortOrder = it) },
                        label = tr("記事の並び順"),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                SettingDivider()
                SettingRow(tr("開いた記事を既読にする"), inline = true) {
                    FiloSwitch(
                        current.markReadOnOpen,
                        { update(markReadOnOpen = it) },
                        tr("開いた記事を既読にする"),
                    )
                }
                SettingDivider()
                SettingRow(tr("リンクを常にブラウザで開く"), inline = true) {
                    FiloSwitch(
                        current.openInBrowserByDefault,
                        { update(openInBrowserByDefault = it) },
                        tr("リンクを常にブラウザで開く"),
                    )
                }
                SettingDivider()
                SettingRow(
                    tr("キーボードショートカット"),
                    hint = tr("文字キーや数字キーだけで操作します。この端末だけの設定です。"),
                    inline = true,
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        FiloButton(tr("一覧を表示"), { showShortcuts = true }, small = true)
                        FiloSwitch(ShortcutPreference.enabled, { ShortcutPreference.set(context, it) }, tr("キーボードショートカット"))
                    }
                }
            }

            SettingSection(tr("翻訳")) {
                if (translations.isSupported) {
                    SettingRow(tr("翻訳の準備"), inline = true) {
                        FiloButton(tr("言語を確認"), { translations.isShowingSetup = true }, small = true)
                    }
                    SettingDivider()
                }
                SettingRow(tr("原文のまま読む言語"), stacked = true) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        SupportedLanguages.forEach { code ->
                            val checked = current.readableLanguages.contains(code)
                            FiloChip(AppStrings.languageName(code), checked, {
                                update(readableLanguages = if (checked) current.readableLanguages - code else current.readableLanguages + code)
                            }, role = Role.Checkbox)
                        }
                    }
                }
            }

            SettingSection("OPML") {
                SettingBlock {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val importing = importJob?.status == "pending" || importJob?.status == "running"
                        FiloButton(tr("インポート"), { importLauncher.launch("*/*") }, enabled = !importing)
                        FiloButton(tr("エクスポート"), {
                            scope.launch {
                                try {
                                    exportedBytes = ApiClient.exportOpml()
                                    com.filo.app.Analytics.track("export_opml")
                                    exportLauncher.launch("filo-subscriptions.opml")
                                } catch (e: Exception) {
                                    errorMessage = ErrorMessages.forErrorText(e)
                                }
                            }
                        })
                    }
                }
                importJob?.let { job ->
                    SettingDivider()
                    SettingBlock {
                        when (job.status) {
                            "pending", "running" -> FiloBadge(tr("インポート処理中…"))
                            "completed" -> {
                                FiloBadge(tr("インポート完了"), BadgeTone.Ok)
                                Text(
                                    trf("追加 %d / スキップ %d / 失敗 %d", job.created ?: 0, job.skipped ?: 0, job.failed ?: 0),
                                    fontSize = 13.sp,
                                    color = Filo.colors.muted,
                                )
                                job.failures.take(5).forEach { failure ->
                                    Text("・${failure.feedUrl}", fontSize = 12.sp, color = Filo.colors.muted, maxLines = 1)
                                }
                            }
                            else -> FiloBadge(tr("インポート失敗"), BadgeTone.Danger)
                        }
                    }
                }
            }

            SettingSection(tr("APIトークン")) {
                ApiTokens(createdToken, { createdToken = it })
            }

            SettingSection(tr("法的情報")) {
                SettingBlock {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        FiloButton(tr("オープンソースライセンス"), { licenses = LicenseKind.OpenSource })
                        FiloButton(tr("同梱アセット"), { licenses = LicenseKind.BundledAssets })
                    }
                }
            }

            SettingSection(tr("アカウント操作")) {
                SettingBlock { FiloButton(tr("サインアウト"), onSignOut) }
                SettingDivider()
                val warning: @Composable (Modifier) -> Unit = { textModifier ->
                    Text(
                        tr("アカウントを削除すると購読・タグ・記事の状態がすべて削除され、再ログインしても復元されません。"),
                        fontSize = 13.sp,
                        lineHeight = 21.sp,
                        color = Filo.colors.muted,
                        modifier = textModifier,
                    )
                }
                if (LocalFiloIsDesktop.current) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 56.dp)
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        warning(Modifier.weight(1f))
                        FiloButton(tr("アカウント削除"), { accountDialog = AccountDialogKind.Delete }, kind = ButtonKind.Danger)
                    }
                } else {
                    SettingBlock {
                        warning(Modifier)
                        FiloButton(
                            tr("アカウント削除"),
                            { accountDialog = AccountDialogKind.Delete },
                            kind = ButtonKind.Danger,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        }
    }

    if (showShortcuts) ShortcutHelpDialog(onDismiss = { showShortcuts = false })
    licenses?.let { kind -> LicensesDialog(kind) { licenses = null } }
    val dismissDialog = { accountDialog = null }
    when (accountDialog) {
        AccountDialogKind.Email -> EmailChangeDialog(dismissDialog)
        AccountDialogKind.Password -> PasswordChangeDialog(dismissDialog)
        AccountDialogKind.Delete -> AccountDeletionDialog({
            accountDialog = null
            onDeletionAccepted(it.deletionToken)
        }, dismissDialog)
        null -> Unit
    }
}

private enum class AccountDialogKind { Email, Password, Delete }

@Composable
private fun SettingSection(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column {
        FiloSectionTitle(title)
        FiloCard(content = content)
    }
}

@Composable
internal fun SettingDivider() = FiloDivider()

// `inline` keeps the control beside the label (switches, small buttons). Other
// rows stack the control under the label on phones and sit beside it on
// desktop widths (iOS `FiloCardRow(stacked: !isDesktop)`); `stacked` rows
// (chips) always stack.
@Composable
private fun SettingRow(
    label: String,
    hint: String? = null,
    inline: Boolean = false,
    stacked: Boolean = false,
    control: @Composable () -> Unit,
) {
    val besideLabel = inline || (!stacked && LocalFiloIsDesktop.current)
    val text: @Composable () -> Unit = {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, fontSize = 14.sp, color = Filo.colors.text)
            if (hint != null) Text(hint, fontSize = 12.sp, lineHeight = 18.sp, color = Filo.colors.muted)
        }
    }
    if (besideLabel) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .padding(start = 16.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) { text() }
            if (inline) {
                control()
            } else {
                // A select beside its label keeps the web's 200px minimum.
                Box(Modifier.widthIn(min = 200.dp).width(IntrinsicSize.Max)) { control() }
            }
        }
    } else {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            text()
            control()
        }
    }
}

@Composable
internal fun SettingBlock(content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
        content = content,
    )
}

@Composable
fun AccountDeletionScreen(
    deletionToken: String?,
    onSignOut: () -> Unit,
    onBackToSettings: () -> Unit = {},
) {
    var status by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        while (true) {
            val result = runCatching { ApiClient.deletionStatus(deletionToken) }.getOrNull()
            if (result != null) {
                status = result.status
                if (result.status == "completed") {
                    // Better Auth deletion done: force local sign-out
                    onSignOut()
                    break
                }
                if (result.status == "none") break
            }
            delay(4000)
        }
    }

    Column(Modifier.fillMaxSize()) {
        FiloHeader(tr("アカウント削除"))
        Column(
            modifier = Modifier.fillMaxSize().padding(PagePadding),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val body: @Composable (String) -> Unit = { Text(it, fontSize = 14.sp, lineHeight = 22.sp, color = Filo.colors.text) }
            val note: @Composable (String) -> Unit = { Text(it, fontSize = 13.sp, lineHeight = 21.sp, color = Filo.colors.muted) }
            when (status) {
                null -> FiloSpinner(tr("状態を確認しています…"))
                "completed" -> {
                    FiloBadge(tr("削除完了"), BadgeTone.Ok)
                    body(tr("アカウントの削除が完了しました。ご利用ありがとうございました。"))
                    note(tr("再ログインしてもデータは復元されません。"))
                }
                "failed" -> {
                    FiloBadge(tr("削除処理に失敗しました"), BadgeTone.Danger)
                    body(tr("削除処理は自動的に再試行されます。時間をおいてもこの状態が続く場合はお問い合わせください。"))
                }
                "none" -> {
                    body(tr("進行中の削除処理はありません。"))
                    FiloButton(tr("設定へ戻る"), onBackToSettings)
                }
                else -> {
                    FiloSpinner(tr("削除処理中…"))
                    note(tr("この画面を閉じても削除処理は継続されます。再ログインでデータが復活することはありません。"))
                }
            }
        }
    }
}
