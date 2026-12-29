package com.filo.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

enum class LicenseKind { OpenSource, BundledAssets }

/** The licenses of what the app ships. */
@Composable
fun LicensesDialog(kind: LicenseKind, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val licenses by produceState<List<License>?>(null, kind) {
        value = withContext(Dispatchers.IO) {
            when (kind) {
                LicenseKind.OpenSource -> Licenses.openSource(context)
                LicenseKind.BundledAssets -> Licenses.bundledAssets(context)
            }
        }
    }
    FiloDialog(title = tr(if (kind == LicenseKind.OpenSource) "オープンソースライセンス" else "同梱アセット"), onDismiss = onDismiss) {
        LazyColumn(Modifier.heightIn(max = 480.dp)) {
            if (licenses == null) item { FiloSpinner() }
            items(licenses.orEmpty()) { license ->
                FiloDivider()
                LicenseRow(license)
            }
        }
    }
}

@Composable
private fun LicenseRow(license: License) {
    var expanded by rememberSaveable(license.name) { mutableStateOf(false) }
    val uriHandler = LocalUriHandler.current
    Column(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button) { expanded = !expanded }
            .disclosure(expanded) { expanded = !expanded }
            .heightIn(min = 48.dp)
            .padding(vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
    ) {
        Text(license.name, fontSize = 14.sp, color = Filo.colors.text)
        license.license?.let { Text(it, fontSize = 12.sp, color = Filo.colors.muted) }
        if (expanded) {
            license.source?.let { source ->
                Text(
                    source,
                    fontSize = 12.sp,
                    color = Filo.colors.muted,
                    textDecoration = TextDecoration.Underline,
                    modifier = Modifier.clickable(role = Role.Button) { uriHandler.openUri(source) }.padding(vertical = 4.dp),
                )
            }
            Text(license.text, fontSize = 12.sp, lineHeight = 18.sp, color = Filo.colors.muted)
        }
    }
}
