package com.filo.app.ui

import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.filo.app.api.ApiClient
import com.filo.app.api.DeletionAccepted
import com.filo.app.api.ErrorMessages
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private const val MinPasswordLength = 8

@Composable
fun EmailChangeDialog(onDismiss: () -> Unit) {
    var newEmail by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    AccountDialog(
        title = tr("メールアドレスを変更"),
        message = tr("新しいアドレスに確認メールを送信します。リンクを開くまでメールアドレスは変わりません。"),
        submitLabel = tr("確認メールを送信"),
        busyLabel = tr("送信中…"),
        doneMessage = tr("確認メールを送信しました。メール内のリンクを開くと変更が完了します。"),
        canSubmit = newEmail.isNotBlank() && password.isNotEmpty(),
        onSubmit = { ApiClient.changeEmail(newEmail.trim(), password) },
        onDismiss = onDismiss,
    ) { enabled, submit ->
        AccountField(tr("新しいメールアドレス"), newEmail, { newEmail = it }, enabled, isPassword = false, initialFocus = true)
        AccountField(tr("現在のパスワード"), password, { password = it }, enabled, onDone = submit)
    }
}

@Composable
fun PasswordChangeDialog(onDismiss: () -> Unit) {
    var current by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmation by remember { mutableStateOf("") }
    AccountDialog(
        title = tr("パスワードを変更"),
        message = tr("変更すると、この端末以外からはサインアウトされます。"),
        submitLabel = tr("変更する"),
        busyLabel = tr("変更中…"),
        doneMessage = tr("パスワードを変更しました。"),
        canSubmit = current.isNotEmpty() && password.isNotEmpty() && confirmation.isNotEmpty(),
        validate = {
            when {
                password.length < MinPasswordLength -> AppText("パスワードは8文字以上で入力してください。")
                password != confirmation -> AppText("パスワードが一致しません。")
                else -> null
            }
        },
        onSubmit = { ApiClient.changePassword(current, password) },
        onDismiss = onDismiss,
    ) { enabled, submit ->
        AccountField(tr("現在のパスワード"), current, { current = it }, enabled, initialFocus = true)
        AccountField(tr("新しいパスワード"), password, { password = it }, enabled, hint = tr("8文字以上のパスワード"))
        AccountField(tr("新しいパスワード（確認）"), confirmation, { confirmation = it }, enabled, onDone = submit)
    }
}

@Composable
fun AccountDeletionDialog(onAccepted: (DeletionAccepted) -> Unit, onDismiss: () -> Unit) {
    var password by remember { mutableStateOf("") }
    AccountDialog(
        title = tr("アカウントを削除しますか？"),
        message = tr("この操作は取り消せません。確認のため、現在のパスワードを入力してください。"),
        submitLabel = tr("削除する"),
        busyLabel = tr("削除中…"),
        danger = true,
        canSubmit = password.isNotEmpty(),
        onSubmit = { onAccepted(ApiClient.deleteAccount(password)) },
        onDismiss = onDismiss,
    ) { enabled, submit ->
        AccountField(tr("現在のパスワード"), password, { password = it }, enabled, onDone = submit, initialFocus = true)
    }
}

// A form that stays open until the server has answered. It shows `doneMessage`
// in place of the form, or leaves closing to `onSubmit`.
@Composable
private fun AccountDialog(
    title: String,
    message: String,
    submitLabel: String,
    busyLabel: String,
    canSubmit: Boolean,
    onSubmit: suspend () -> Unit,
    onDismiss: () -> Unit,
    doneMessage: String? = null,
    danger: Boolean = false,
    validate: () -> AppText? = { null },
    fields: @Composable (enabled: Boolean, submit: () -> Unit) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<AppText?>(null) }

    fun submit() {
        if (!canSubmit) return
        error = validate()
        if (busy || error != null) return
        busy = true
        scope.launch {
            try {
                onSubmit()
                done = doneMessage != null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = ErrorMessages.forErrorText(e)
            } finally {
                busy = false
            }
        }
    }

    FiloDialog(
        title = title,
        onDismiss = { if (!busy) onDismiss() },
        buttons = {
            FiloButton(tr(if (done) "閉じる" else "キャンセル"), onDismiss, enabled = !busy)
            if (!done) {
                FiloButton(
                    if (busy) busyLabel else submitLabel,
                    ::submit,
                    kind = if (danger) ButtonKind.Danger else ButtonKind.Primary,
                    enabled = canSubmit && !busy,
                )
            }
        },
    ) {
        Column(
            Modifier.heightIn(max = 400.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                if (done) doneMessage.orEmpty() else message,
                fontSize = 14.sp,
                lineHeight = 22.sp,
                color = Filo.colors.muted,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
            if (!done) fields(!busy, ::submit)
            error?.let { FiloErrorBox(tr(it)) }
        }
    }
}

@Composable
private fun AccountField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    enabled: Boolean,
    isPassword: Boolean = true,
    hint: String? = null,
    // The last field of the form sends it.
    onDone: (() -> Unit)? = null,
    initialFocus: Boolean = false,
) {
    val focus = rememberInitialFocus(initialFocus)
    FiloField(label, hint = hint) {
        FiloTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier.fillMaxWidth().focusRequester(focus),
            enabled = enabled,
            keyboardOptions = KeyboardOptions(
                autoCorrectEnabled = false,
                keyboardType = if (isPassword) KeyboardType.Password else KeyboardType.Email,
                imeAction = if (onDone != null) ImeAction.Done else ImeAction.Next,
            ),
            keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
            visualTransformation = if (isPassword) PasswordVisualTransformation() else VisualTransformation.None,
        )
    }
}
