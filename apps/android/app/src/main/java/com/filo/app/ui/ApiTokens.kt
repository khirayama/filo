package com.filo.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.os.PersistableBundle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.filo.app.Analytics
import com.filo.app.LanguagePreference
import com.filo.app.api.ApiClient
import com.filo.app.api.ApiToken
import com.filo.app.api.CreatedApiToken
import com.filo.app.api.ErrorMessages
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val MAX_NAME_LENGTH = 50

/**
 * The rows of the API token card in the settings: issue a token, copy it while
 * it is shown, and delete the ones no longer used. The screen holds the created
 * token so that reloading the settings does not lose it.
 */
@Composable
fun ApiTokens(created: CreatedApiToken?, onCreatedChange: (CreatedApiToken?) -> Unit) {
    val scope = rememberCoroutineScope()
    var tokens by remember { mutableStateOf<List<ApiToken>?>(null) }
    var name by remember { mutableStateOf("") }
    var creating by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<AppText?>(null) }
    var deleting by remember { mutableStateOf<ApiToken?>(null) }

    suspend fun load() {
        errorMessage = null
        try {
            tokens = ApiClient.listApiTokens()
        } catch (e: Exception) {
            errorMessage = ErrorMessages.forErrorText(e)
        }
    }

    LaunchedEffect(Unit) { load() }

    SettingBlock {
        Text(
            tr("AIツールなどの外部プログラムから、MCPで購読・記事・リーディングリストを読み書きするためのトークンです。"),
            fontSize = 12.sp,
            lineHeight = 18.sp,
            color = Filo.colors.muted,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            FiloTextField(
                value = name,
                onValueChange = { name = it.take(MAX_NAME_LENGTH) },
                modifier = Modifier.weight(1f),
                placeholder = tr("例: Claude Code"),
                label = tr("トークンの名前"),
            )
            FiloButton(tr(if (creating) "発行中…" else "トークンを発行"), {
                creating = true
                errorMessage = null
                scope.launch {
                    try {
                        val token = ApiClient.createApiToken(name.trim())
                        Analytics.track("create_api_token")
                        onCreatedChange(token)
                        tokens = listOf(token.info) + tokens.orEmpty()
                        name = ""
                    } catch (e: Exception) {
                        errorMessage = ErrorMessages.forErrorText(e)
                    } finally {
                        creating = false
                    }
                }
            }, enabled = !creating)
        }
    }
    if (created != null) {
        SettingDivider()
        key(created.info.id) { CreatedToken(created) }
    }
    errorMessage?.let {
        SettingDivider()
        SettingBlock { FiloErrorBox(tr(it)) { scope.launch { load() } } }
    }
    val current = tokens
    when {
        current == null -> if (errorMessage == null) FiloSpinner()
        current.isEmpty() -> {
            SettingDivider()
            SettingBlock { Text(tr("発行済みのトークンはありません。"), fontSize = 12.sp, color = Filo.colors.muted) }
        }
        else -> current.forEach { token ->
            SettingDivider()
            SettingBlock {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(token.name.ifEmpty { tr("名前なし") }, fontSize = 14.sp, color = Filo.colors.text)
                        Text(trf("%sに発行", formatDate(token.createdAt)), fontSize = 12.sp, color = Filo.colors.muted)
                    }
                    FiloButton(tr("削除"), { deleting = token }, small = true, label = "${tr("削除")}: ${token.name.ifEmpty { tr("名前なし") }}")
                }
            }
        }
    }

    deleting?.let { token ->
        FiloConfirmDialog(
            title = tr("トークンを削除しますか？"),
            message = trf("「%s」を使っている連携は使えなくなります。", token.name.ifEmpty { tr("名前なし") }),
            confirmLabel = tr("削除する"),
            danger = true,
            onConfirm = {
                deleting = null
                errorMessage = null
                scope.launch {
                    try {
                        ApiClient.deleteApiToken(token.id)
                        Analytics.track("delete_api_token")
                        tokens = tokens?.filter { it.id != token.id }
                        if (created?.info?.id == token.id) onCreatedChange(null)
                    } catch (e: Exception) {
                        errorMessage = ErrorMessages.forErrorText(e)
                    }
                }
            },
            onDismiss = { deleting = null },
        )
    }
}

@Composable
private fun CreatedToken(created: CreatedApiToken) {
    AnnounceEffect(tr("このトークンは今だけ表示されます。コピーして安全な場所に保管してください。"))
    var example by remember { mutableStateOf(created.setupExamples.firstOrNull()) }
    SettingBlock {
        Text(
            tr("このトークンは今だけ表示されます。コピーして安全な場所に保管してください。"),
            fontSize = 13.sp,
            lineHeight = 21.sp,
            color = Filo.colors.text,
        )
        CopyableText(tr("トークン"), created.token)
        CopyableText(tr("MCPエンドポイント"), created.endpoint)
        example?.let { selected ->
            FiloField(tr("AIツールの設定例")) {
                FiloSelect(
                    options = created.setupExamples.map { it to it.name },
                    selected = selected,
                    onSelect = { example = it },
                    label = tr("AIツールの設定例"),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            key(selected.name) { CopyableText(selected.location ?: tr("ターミナルで実行"), selected.snippet) }
        }
    }
}

@Composable
private fun CopyableText(label: String, value: String) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    AnnounceEffect(if (copied) tr("コピーしました") else null)
    if (copied) {
        LaunchedEffect(Unit) {
            delay(2000)
            copied = false
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                label,
                modifier = Modifier.weight(1f),
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = Filo.colors.text,
            )
            FiloButton(tr(if (copied) "コピーしました" else "コピー"), {
                val clip = ClipData.newPlainText(label, value).apply {
                    // ClipDescription.EXTRA_IS_SENSITIVE (API 33): keeps the token out of the clipboard preview.
                    description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
                }
                context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
                copied = true
            }, small = true, label = "${tr(if (copied) "コピーしました" else "コピー")}: $label")
        }
        SelectionContainer {
            Text(
                value,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Filo.colors.hover, RoundedCornerShape(Filo.Radius))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                fontSize = 12.sp,
                lineHeight = 19.sp,
                fontFamily = FontFamily.Monospace,
                color = Filo.colors.text,
            )
        }
    }
}

private fun formatDate(iso: String): String = runCatching {
    DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)
        .withLocale(Locale.forLanguageTag(LanguagePreference.value))
        .format(Instant.parse(iso).atZone(ZoneId.systemDefault()))
}.getOrDefault("")
