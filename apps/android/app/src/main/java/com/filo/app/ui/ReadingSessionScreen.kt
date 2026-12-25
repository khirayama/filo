package com.filo.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.ConnectivityManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.filo.app.TtsMediaService
import com.filo.app.api.ApiClient
import com.filo.app.api.ArticleListFilters
import com.filo.app.api.ReadingSessionArticle
import com.filo.app.api.ReadingSessionItem
import com.filo.app.openExternalUrl
import com.filo.app.isAllowedWebNavigation
import com.filo.app.safeHttpUrl
import com.google.android.gms.tasks.Task
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.TranslatorOptions
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONObject
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// What "read aloud" captures from the page: the page (displayed text, then
// Readability, then the server's extraction) or the current selection.
enum class CaptureKind { Page, Selection }

data class ReadingCaptureRequest(
    val id: Long,
    val kind: CaptureKind,
)

private data class ReadingTranslationResult(
    val text: String,
    val language: String?,
    val untranslated: Boolean = false,
    // Untranslated because the model would have to be downloaded over a metered network.
    val metered: Boolean = false,
)

class ReadingPlayerController(
    private val context: Context,
    private val scope: CoroutineScope,
) {
    var items by mutableStateOf<List<ReadingSessionItem>>(emptyList())
        private set
    var readingListItems by mutableStateOf<List<ReadingSessionItem>>(emptyList())
        private set
    var index by mutableStateOf(-1)
        private set
    var isLoading by mutableStateOf(false)
        private set
    var isReadingListLoading by mutableStateOf(false)
        private set
    var isPlaying by mutableStateOf(false)
        private set
    var isPreparing by mutableStateOf(false)
        private set
    var captureRequest by mutableStateOf<ReadingCaptureRequest?>(null)
        private set
    var isPageLoaded by mutableStateOf(false)
        private set
    var hasSelection by mutableStateOf(false)
    var errorMessage by mutableStateOf<AppText?>(null)
        private set
    var noticeMessage by mutableStateOf<AppText?>(null)
        private set
    var browserPageId by mutableStateOf(0)
        private set
    var isAddingToReadingList by mutableStateOf(false)
        private set
    var removedReadingListArticleIds by mutableStateOf<Set<Int>>(emptySet())
        private set
    var removingReadingListArticleIds by mutableStateOf<Set<Int>>(emptySet())
        private set
    var rate by mutableStateOf(prefs().getFloat("rate", 1f))
        private set
    var targetLanguage by mutableStateOf(prefs().getString("language", "ja") ?: "ja")
        private set
    var voiceName by mutableStateOf(prefs().getString("voice", null))
        private set
    var voices by mutableStateOf<List<String>>(emptyList())
        private set

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    // The utterance being spoken, so a late onDone of a stopped one is ignored.
    private var currentUtteranceId: String? = null

    // Speech holds audio focus only while it plays: another app's audio (or a
    // call) pauses it, and unplugged headphones pause it like a media player.
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private val speechAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT ||
            change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK
        ) {
            scope.launch { if (isPlaying) pause() }
        }
    }
    private val focusRequest: AudioFocusRequest? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(speechAttributes)
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener(focusListener)
            .build()
    } else {
        null
    }
    private var holdsAudio = false
    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(receiverContext: Context, intent: Intent) {
            if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) scope.launch { if (isPlaying) pause() }
        }
    }
    private var chunks = emptyList<String>()
    private var chunkIndex = 0
    private var speechLanguage: String? = null
    private var playbackKind = CaptureKind.Page
    private var autoplayWhenReady = false
    private var startSession = 0
    private var settingsLoad: Job? = null
    private var nextCaptureId = 0L
    private var playbackGeneration = 0
    private var playbackArticleId: Int? = null
    private var playbackArticleTitle: String? = null
    private val page = ReadingPageTracker()
    private var pageTitle: String? = null
    val currentPageUrl: String? get() = page.url
    val currentPageArticleId: Int? get() = page.articleId

    val currentItem: ReadingSessionItem?
        get() = items.getOrNull(index)
    val isTemporary: Boolean get() = currentItem?.articleId == 0
    val currentPlaybackTitle: String? get() = playbackArticleTitle
    val visibleReadingListItems: List<ReadingSessionItem>
        get() = readingListItems.filterNot { removedReadingListArticleIds.contains(it.articleId) }

    init {
        tts = TextToSpeech(context) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            refreshVoices()
        }.also { engine ->
            engine.setAudioAttributes(speechAttributes)
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) = Unit
                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    scope.launch {
                        if (utteranceId != currentUtteranceId) return@launch
                        isPlaying = false
                        releaseAudio()
                        notifyMedia()
                    }
                }
                override fun onDone(utteranceId: String?) {
                    scope.launch { if (utteranceId == currentUtteranceId) finishChunk() }
                }
            })
        }
        TtsMediaService.onPlayPause = { if (isPlaying) pause() else play() }
        TtsMediaService.onDismiss = {
            mediaNotificationShown = false
            pause()
        }
    }

    // The page never waits for the API: a known URL opens at once, and a list
    // session opens as soon as its first unread article is known. Later pages
    // only extend the list.
    suspend fun start(
        autoplay: Boolean,
        temporaryUrl: String? = null,
        article: ReadingSessionArticle? = null,
    ) {
        val session = ++startSession
        pause()
        dismissMedia()
        errorMessage = null
        autoplayWhenReady = autoplay
        removedReadingListArticleIds = emptySet()
        readingListItems = emptyList()
        isReadingListLoading = true
        settingsLoad = scope.launch {
            runCatching { ApiClient.getSettings() }.getOrNull()?.let {
                if (session == startSession) applyLanguage(it.language)
            }
        }
        val safeTemporaryUrl = safeHttpUrl(temporaryUrl)
        val directItem = when {
            article != null -> ReadingSessionItem(
                articleId = article.id,
                sortOrder = 0,
                article = article,
            )
            safeTemporaryUrl != null -> ReadingSessionItem(
                articleId = 0,
                sortOrder = 0,
                article = ReadingSessionArticle(
                    id = 0,
                    title = safeTemporaryUrl,
                    sourceLanguage = null,
                    canonicalUrl = safeTemporaryUrl,
                    feedTitle = AppStrings.get("共有ページ"),
                ),
            )
            else -> null
        }
        var opened = directItem != null
        if (directItem != null) {
            items = listOf(directItem)
            index = 0
            resetPage()
        } else {
            items = emptyList()
            index = -1
            isLoading = true
        }
        runCatching {
            loadReadingList(session) { pageItems ->
                readingListItems = readingListItems.plusNew(pageItems)
                if (directItem == null) items = items.plusNew(pageItems)
                if (!opened) {
                    index = items.indexOfFirst { !it.isRead }
                    if (index >= 0) {
                        opened = true
                        resetPage()
                        isLoading = false
                    }
                }
                matchPageToReadingList()
            }
        }.onFailure {
            if (!opened && session == startSession) errorMessage = AppText("リーディングリストを開始できませんでした。")
        }
        if (session != startSession) return
        if (!opened && errorMessage == null) errorMessage = AppText("未読の記事がありません。")
        isLoading = false
        isReadingListLoading = false
    }

    // Links the shown page to its reading-list article. The list can arrive
    // after the page has loaded.
    private fun matchPageToReadingList() {
        val url = page.url ?: return
        if (page.articleId != null) return
        val match = readingListItems.firstOrNull { sameArticleUrl(it.article.canonicalUrl, url) } ?: return
        page.saved(url, page.version, match.articleId)
        if (playbackKind == CaptureKind.Page && (isPlaying || isPreparing)) playbackArticleId = match.articleId
    }

    fun pageLoading() {
        if (isPageLoaded) pause()
        isPageLoaded = false
        hasSelection = false
        page.loading()
    }

    fun pageLoaded(url: String?, title: String?) {
        page.loaded(url, currentItem?.articleId)
        pageTitle = title
        matchPageToReadingList()
        isPageLoaded = true
        if (autoplayWhenReady) {
            autoplayWhenReady = false
            play()
        }
    }

    fun pageLocationChanged(url: String, title: String) {
        val previous = page.url ?: return
        if (previous.substringBefore('#') != url.substringBefore('#')) pageLoading()
        pageLoaded(url, title)
    }

    fun play() = requestCapture(CaptureKind.Page)

    fun playSelection() {
        if (hasSelection) requestCapture(CaptureKind.Selection)
    }

    private fun requestCapture(kind: CaptureKind) {
        if (currentItem == null) return
        pause()
        playbackKind = kind
        errorMessage = null
        isPreparing = true
        captureRequest = ReadingCaptureRequest(++nextCaptureId, kind)
    }

    // The page's answer to a capture request. An empty page capture falls back
    // to the server's extraction for reading-list articles.
    fun receiveCapture(request: ReadingCaptureRequest, text: String?, language: String?) {
        if (captureRequest?.id != request.id) return
        captureRequest = null
        val generation = playbackGeneration
        if (!text.isNullOrBlank()) {
            speak(text, language, request.kind)
            return
        }
        val articleId = currentPageArticleId
        if (request.kind == CaptureKind.Selection || articleId == null) {
            isPreparing = false
            errorMessage = AppText(if (request.kind == CaptureKind.Selection) "読み上げる文章がありません。" else "本文を抽出できませんでした。")
            return
        }
        scope.launch {
            val content = fetchServerText(articleId)
            if (generation != playbackGeneration) return@launch
            if (content == null) {
                isPreparing = false
                errorMessage = AppText("本文を抽出できませんでした。")
            } else {
                speak(content.first, content.second, CaptureKind.Page)
            }
        }
    }

    private suspend fun fetchServerText(articleId: Int): Pair<String, String?>? {
        runCatching { ApiClient.requestArticleContent(articleId) }
        repeat(12) {
            val content = runCatching { ApiClient.getArticleContent(articleId) }.getOrNull()
            if (content?.status == "ready" && content.text != null) return content.text to content.sourceLanguage
            if (content?.status == "error") return null
            kotlinx.coroutines.delay(500)
        }
        return null
    }

    // Finishing the page of a reading-list article marks it read; a selection
    // or a shared page does not.
    private fun speak(text: String, language: String?, kind: CaptureKind) {
        val source = clean(text)
        playbackArticleId = currentPageArticleId.takeIf { kind == CaptureKind.Page }
        playbackArticleTitle = pageTitle ?: currentItem?.article?.title
        playbackKind = kind
        val generation = playbackGeneration
        scope.launch {
            // The reading language comes from the settings that start() loads beside the page.
            settingsLoad?.join()
            if (generation != playbackGeneration) return@launch
            val identifier = LanguageIdentification.getClient()
            val detected = try {
                identifier.identifyLanguage(source.take(3000)).awaitReading().takeUnless { it == "und" }
            } catch (_: Exception) {
                null
            } finally {
                identifier.close()
            }
            if (generation != playbackGeneration) return@launch
            val declared = if (currentPageArticleId == currentItem?.articleId) currentItem?.article?.sourceLanguage else null
            val translated = translateBestEffort(source, detected ?: language ?: declared)
            if (generation != playbackGeneration) return@launch
            chunks = split(translated.text)
            speechLanguage = translated.language
            noticeMessage = when {
                translated.metered -> AppText("モバイル回線では翻訳モデルをダウンロードしないため、原文で読み上げています。")
                translated.untranslated -> AppText("翻訳を利用できないため原文で読み上げています。")
                else -> null
            }
            chunkIndex = 0
            isPreparing = false
            if (chunks.isEmpty()) {
                errorMessage = AppText("本文を抽出できませんでした。")
                return@launch
            }
            if (!ttsReady) {
                errorMessage = AppText("音声の準備ができていません。もう一度お試しください。")
                return@launch
            }
            if (!acquireAudio()) {
                errorMessage = AppText("他の音声が使われているため、読み上げを開始できませんでした。")
                return@launch
            }
            isPlaying = true
            speakChunk()
        }
    }

    fun pause() {
        playbackGeneration += 1
        autoplayWhenReady = false
        captureRequest = null
        isPreparing = false
        noticeMessage = null
        currentUtteranceId = null
        tts?.stop()
        isPlaying = false
        releaseAudio()
        notifyMedia()
    }

    private fun acquireAudio(): Boolean {
        if (holdsAudio) return true
        val granted = if (focusRequest != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioManager.requestAudioFocus(focusRequest)
        } else {
            @Suppress("DEPRECATION")
            audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        } == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (!granted) return false
        holdsAudio = true
        ContextCompat.registerReceiver(
            context,
            noisyReceiver,
            IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        return true
    }

    private fun releaseAudio() {
        if (!holdsAudio) return
        holdsAudio = false
        runCatching { context.unregisterReceiver(noisyReceiver) }
        if (focusRequest != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioManager.abandonAudioFocusRequest(focusRequest)
        } else {
            @Suppress("DEPRECATION")
            audioManager.abandonAudioFocus(focusListener)
        }
    }

    fun select(articleId: Int) {
        val nextIndex = items.indexOfFirst { it.articleId == articleId }
        if (nextIndex >= 0) {
            if (nextIndex == index && page.isSessionPage) return
            markArticleRead(currentPageArticleId)
            pause()
            dismissMedia()
            index = nextIndex
            resetPage()
            return
        }
        val listIndex = readingListItems.indexOfFirst { it.articleId == articleId }
        if (listIndex < 0) return
        markArticleRead(currentPageArticleId)
        pause()
        dismissMedia()
        items = readingListItems
        index = listIndex
        resetPage()
    }

    fun selectNext() {
        items.getOrNull(index + 1)?.let { select(it.articleId) }
    }

    fun selectPrevious() {
        if (index > 0) items.getOrNull(index - 1)?.let { select(it.articleId) }
    }

    fun updateRate(value: Float) {
        rate = value.coerceIn(0.75f, 3f)
        prefs().edit().putFloat("rate", rate).apply()
        restartIfPlaying()
    }

    fun setLanguage(value: String) {
        applyLanguage(value)
        restartIfPlaying()
    }

    private fun applyLanguage(value: String) {
        if (targetLanguage != value) {
            voiceName = null
            prefs().edit().remove("voice").apply()
        }
        targetLanguage = value
        prefs().edit().putString("language", value).apply()
        refreshVoices()
    }

    // A settings change while speaking restarts with the new settings.
    private fun restartIfPlaying() {
        if (isPlaying || isPreparing) requestCapture(playbackKind)
    }

    fun setVoice(value: String?) {
        voiceName = value
        prefs().edit().putString("voice", value).apply()
        restartIfPlaying()
    }

    fun addCurrentPageToReadingList() {
        if (isAddingToReadingList) return
        val item = currentItem ?: return
        val url = page.url ?: return
        val pageId = browserPageId
        val version = page.version
        val sessionPage = page.isSessionPage
        val title = if (sessionPage && item.articleId > 0) item.article.title else pageTitle
        isAddingToReadingList = true
        scope.launch {
            runCatching { ApiClient.importArticle(url, title) }
                .onSuccess { saved ->
                    val existing = (items + readingListItems).firstOrNull { it.articleId == saved.articleId }
                    val savedItem = item.copy(
                        articleId = saved.articleId,
                        article = (existing?.article ?: if (sessionPage) item.article else ReadingSessionArticle(0, url, null, url, AppStrings.get("共有ページ")))
                            .copy(id = saved.articleId, title = saved.title, canonicalUrl = saved.url),
                        isRead = existing?.isRead ?: (sessionPage && item.isRead),
                    )
                    removedReadingListArticleIds -= saved.articleId
                    readingListItems = if (readingListItems.any { it.articleId == saved.articleId }) {
                        readingListItems.map { if (it.articleId == saved.articleId) savedItem else it }
                    } else readingListItems + savedItem
                    // Saving updates metadata without replacing the browser or the session snapshot.
                    if (browserPageId == pageId && page.saved(url, version, saved.articleId)) {
                        if (sessionPage && currentItem?.articleId == item.articleId) {
                            items = items.mapIndexed { itemIndex, entry -> if (itemIndex == index) savedItem else entry }
                        }
                        if (playbackKind == CaptureKind.Page && (isPlaying || isPreparing)) {
                            playbackArticleId = saved.articleId
                            playbackArticleTitle = saved.title
                        }
                    }
                }
                .onFailure { errorMessage = AppText("リーディングリストに追加できませんでした。") }
            isAddingToReadingList = false
        }
    }

    fun removeFromReadingList(articleId: Int) {
        if (articleId <= 0 || removingReadingListArticleIds.contains(articleId)) return
        removingReadingListArticleIds += articleId
        scope.launch {
            runCatching { ApiClient.setReadingListMembership(articleId, false) }
                .onSuccess { removedReadingListArticleIds += articleId }
                .onFailure { errorMessage = AppText("リーディングリストから削除できませんでした。") }
            removingReadingListArticleIds -= articleId
        }
    }

    private suspend fun loadReadingList(session: Int, onPage: (List<ReadingSessionItem>) -> Unit) {
        var count = 0
        var cursor: String? = null
        do {
            val page = ApiClient.listArticles(ArticleListFilters(readingList = true), cursor, 100)
            if (session != startSession) return
            val first = count
            count += page.articles.size
            onPage(
                page.articles.mapIndexed { offset, article ->
                    ReadingSessionItem(
                        articleId = article.id,
                        sortOrder = first + offset,
                        article = ReadingSessionArticle(
                            id = article.id,
                            title = article.title,
                            sourceLanguage = article.sourceLanguage,
                            canonicalUrl = article.canonicalUrl,
                            feedTitle = article.feedTitle,
                        ),
                        isRead = article.userState.isRead,
                    )
                },
            )
            cursor = page.nextCursor
        } while (cursor != null)
    }

    private fun List<ReadingSessionItem>.plusNew(other: List<ReadingSessionItem>): List<ReadingSessionItem> {
        val known = mapTo(mutableSetOf()) { it.articleId }
        return this + other.filter { it.articleId !in known }
    }

    fun shutdown() {
        pause()
        releaseAudio()
        tts?.shutdown()
        tts = null
        TtsMediaService.onPlayPause = null
        TtsMediaService.onDismiss = null
        dismissMedia()
    }

    private fun resetPage() {
        browserPageId += 1
        page.reset()
        pageTitle = null
        isPageLoaded = false
        hasSelection = false
        chunks = emptyList()
        chunkIndex = 0
        notifyMedia()
    }

    private fun speakChunk() {
        if (!ttsReady || chunkIndex !in chunks.indices) {
            isPlaying = false
            return
        }
        val locale = Locale.forLanguageTag(speechLanguage ?: targetLanguage)
        tts?.language = locale
        tts?.setSpeechRate(rate)
        voiceName?.let { selected ->
            tts?.voices?.firstOrNull { it.name == selected && it.locale.language == locale.language }?.let { tts?.voice = it }
        }
        val utteranceId = "filo-$playbackGeneration-$chunkIndex"
        currentUtteranceId = utteranceId
        tts?.speak(chunks[chunkIndex], TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        notifyMedia()
    }

    private suspend fun finishChunk() {
        if (!isPlaying) return
        chunkIndex += 1
        if (chunkIndex < chunks.size) {
            speakChunk()
            return
        }
        isPlaying = false
        currentUtteranceId = null
        releaseAudio()
        dismissMedia()
        markArticleRead(playbackArticleId)
    }

    private fun markArticleRead(articleId: Int?) {
        if (articleId == null || articleId <= 0) return
        val knownRead = (items + readingListItems)
            .firstOrNull { it.articleId == articleId }
            ?.isRead == true
        if (knownRead) return
        items = items.map { if (it.articleId == articleId) it.copy(isRead = true) else it }
        readingListItems = readingListItems.map { if (it.articleId == articleId) it.copy(isRead = true) else it }
        scope.launch { runCatching { ApiClient.setArticleRead(articleId, true) } }
    }

    private suspend fun translateBestEffort(text: String, sourceLanguage: String?): ReadingTranslationResult {
        val source = sourceLanguage?.substringBefore('-') ?: return ReadingTranslationResult(text, sourceLanguage)
        val target = targetLanguage.substringBefore('-')
        if (source == target) return ReadingTranslationResult(text, sourceLanguage)
        val sourceCode = TranslateLanguage.fromLanguageTag(source) ?: return ReadingTranslationResult(text, sourceLanguage, true)
        val targetCode = TranslateLanguage.fromLanguageTag(target) ?: return ReadingTranslationResult(text, sourceLanguage, true)
        val translator = Translation.getClient(
            TranslatorOptions.Builder().setSourceLanguage(sourceCode).setTargetLanguage(targetCode).build(),
        )
        return try {
            // A model download (tens of MB) never starts on a metered network;
            // the original is read instead, as when translation is unavailable.
            if (isNetworkMetered() && !areModelsDownloaded(sourceCode, targetCode)) {
                return ReadingTranslationResult(text, sourceLanguage, true, metered = true)
            }
            translator.downloadModelIfNeeded(DownloadConditions.Builder().build()).awaitReading()
            val output = mutableListOf<String>()
            for (chunk in split(text)) output += translator.translate(chunk).awaitReading()
            val translated = output.joinToString("\n\n")
            if (translated.isBlank()) ReadingTranslationResult(text, sourceLanguage, true)
            else ReadingTranslationResult(translated, target)
        } catch (_: Exception) {
            ReadingTranslationResult(text, sourceLanguage, true)
        } finally {
            translator.close()
        }
    }

    private fun isNetworkMetered(): Boolean =
        context.getSystemService(ConnectivityManager::class.java)?.isActiveNetworkMetered ?: true

    private suspend fun areModelsDownloaded(vararg languages: String): Boolean {
        val manager = RemoteModelManager.getInstance()
        return languages.all { language ->
            runCatching {
                manager.isModelDownloaded(TranslateRemoteModel.Builder(language).build()).awaitReading()
            }.getOrDefault(false)
        }
    }

    private fun refreshVoices() {
        voices = tts?.voices.orEmpty()
            .filter { it.locale.language == targetLanguage.substringBefore('-') }
            .map { it.name }
            .sorted()
    }

    // Like a music player, the media notification appears when playback
    // starts, stays while it is paused, and goes away when the reading ends
    // or moves to another page. Opening the screen alone shows nothing.
    private var mediaNotificationShown = false

    private fun dismissMedia() {
        if (!mediaNotificationShown) return
        mediaNotificationShown = false
        context.stopService(Intent(context, TtsMediaService::class.java))
    }

    fun notifyMedia() {
        if (!isPlaying && !mediaNotificationShown) return
        val item = currentItem ?: return
        val alreadyShown = mediaNotificationShown
        mediaNotificationShown = true
        val intent = Intent(context, TtsMediaService::class.java).apply {
            action = TtsMediaService.ACTION_UPDATE
            putExtra("title", playbackArticleTitle ?: item.article.title)
            putExtra("playState", if (isPlaying) "playing" else "paused")
            putExtra("chunk", chunkIndex)
            putExtra("total", chunks.size)
        }
        // Playback starts from the screen, so the first post may start a
        // foreground service. Later posts (a chunk finishing while the app is in
        // the background) only update the running one, which a background app
        // may still do; a refused update must never crash playback.
        runCatching {
            if (alreadyShown || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) context.startService(intent)
            else ContextCompat.startForegroundService(context, intent)
        }
    }

    private fun clean(text: String): String = text
        .replace(Regex("https?://\\S+"), "")
        .replace(Regex("\\s+"), " ")
        .trim()

    private fun split(text: String, limit: Int = 3000): List<String> {
        if (text.length <= limit) return listOf(text)
        val result = mutableListOf<String>()
        var rest = text
        while (rest.length > limit) {
            val slice = rest.take(limit)
            val split = maxOf(slice.lastIndexOf('。'), slice.lastIndexOf('.'), slice.lastIndexOf(' '))
                .takeIf { it > limit * 0.4 } ?: limit
            result += rest.take(split + if (split < limit) 1 else 0).trim()
            rest = rest.drop(split + if (split < limit) 1 else 0).trim()
        }
        if (rest.isNotEmpty()) result += rest
        return result
    }

    private fun prefs() = context.getSharedPreferences("filo_reading", Context.MODE_PRIVATE)
}

private suspend fun <T> Task<T>.awaitReading(): T = suspendCancellableCoroutine { continuation ->
    addOnSuccessListener { continuation.resume(it) }
    addOnFailureListener { continuation.resumeWithException(it) }
}

// The WebView's page history, for the header and the system back gesture.
private class ReadingPageHistory {
    var canGoBack by mutableStateOf(false)
    var goBack: () -> Unit = {}
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReadingSessionScreen(
    player: ReadingPlayerController,
    autoplay: Boolean,
    onBack: () -> Unit,
    temporaryUrl: String? = null,
    directArticle: ReadingSessionArticle? = null,
) {
    var showReadingList by remember { mutableStateOf(false) }
    var showReadingSettings by remember { mutableStateOf(false) }
    var showShortcutHelp by remember { mutableStateOf(false) }
    var pageEditing by remember(player.browserPageId) { mutableStateOf(false) }
    val history = remember(player.browserPageId) { ReadingPageHistory() }
    val context = LocalContext.current
    val busy = player.isPlaying || player.isPreparing
    LaunchedEffect(autoplay, temporaryUrl, directArticle) { player.start(autoplay, temporaryUrl, directArticle) }
    // Android 13+ needs permission for the media notification. Ask once the
    // reading that it controls has started, then post what was held back.
    var askedForNotifications by rememberSaveable { mutableStateOf(false) }
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) player.notifyMedia()
    }
    LaunchedEffect(player.isPlaying) {
        if (!player.isPlaying || askedForNotifications || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return@LaunchedEffect
        askedForNotifications = true
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    // Back walks the page history first; the first page closes the screen.
    BackHandler(enabled = history.canGoBack) { history.goBack() }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .onKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
            if (pageEditing) return@onKeyEvent false
            val hasModifier = event.isCtrlPressed || event.isAltPressed || event.isMetaPressed
            if (event.isShiftPressed && event.key == Key.Slash && !hasModifier) {
                showShortcutHelp = true
                true
            } else if (hasModifier) {
                false
            } else if (
                event.nativeKeyEvent.repeatCount > 0
                && event.key != Key.J
                && event.key != Key.K
            ) {
                false
            } else {
                when {
                    event.key == Key.Spacebar -> {
                        if (busy) player.pause() else player.play()
                        true
                    }
                    event.key == Key.J -> {
                        player.selectNext()
                        true
                    }
                    event.key == Key.K -> {
                        player.selectPrevious()
                        true
                    }
                    event.key == Key.S -> {
                        player.addCurrentPageToReadingList()
                        true
                    }
                    event.key == Key.V -> {
                        openExternalUrl(context, player.currentPageUrl)
                        true
                    }
                    event.key == Key.Escape -> {
                        onBack()
                        true
                    }
                    else -> false
                }
            }
        },
    ) {
        FiloHeader(
            title = player.currentItem?.article?.title ?: tr("リーディングリスト"),
            lead = HeaderLead.Back,
            onLead = { if (history.canGoBack) history.goBack() else onBack() },
            onClose = onBack.takeIf { history.canGoBack },
        ) {
            FiloIconButton(
                if (busy) FiloIconName.Pause else FiloIconName.Play,
                tr(if (busy) "読み上げを停止" else "このページを読み上げ"),
                { if (busy) player.pause() else player.play() },
                tint = Filo.colors.accent,
                filled = busy,
                enabled = player.currentItem != null,
            )
        }
        val currentItem = player.currentItem
        val currentUrl = safeHttpUrl(currentItem?.article?.canonicalUrl)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                player.isLoading -> FiloSpinner(modifier = Modifier.align(Alignment.Center))
                currentItem != null && currentUrl != null -> ReadingWebView(
                    url = currentUrl,
                    pageId = player.browserPageId,
                    history = history,
                    captureRequest = player.captureRequest,
                    pageLoaded = player.isPageLoaded,
                    onPageLoading = player::pageLoading,
                    onPageLoaded = player::pageLoaded,
                    onPageLocationChanged = player::pageLocationChanged,
                    onCaptured = player::receiveCapture,
                    onSelectionChanged = { player.hasSelection = it },
                    onEditingChanged = { pageEditing = it },
                    modifier = Modifier.fillMaxSize(),
                )
                else -> FiloEmptyState(
                    tr(player.errorMessage ?: AppText("未読の記事がありません。")),
                    FiloIconName.Playlist,
                    modifier = Modifier.align(Alignment.Center),
                )
            }
        }
        if (currentItem != null) {
            player.errorMessage?.let { message ->
                Text(
                    tr(message),
                    fontSize = 13.sp,
                    color = Filo.colors.danger,
                    modifier = Modifier.fillMaxWidth().background(Filo.colors.bg).padding(horizontal = Filo.Gutter, vertical = 8.dp),
                )
            }
            if (busy) player.noticeMessage?.let { message ->
                Text(
                    tr(message),
                    fontSize = 13.sp,
                    color = Filo.colors.muted,
                    modifier = Modifier.fillMaxWidth().background(Filo.colors.bg).padding(horizontal = Filo.Gutter, vertical = 8.dp),
                )
            }
        }
        ReadingToolbar(
            player = player,
            onShowReadingList = { showReadingList = true },
            onShowSettings = { showReadingSettings = true },
        )
    }
    if (showReadingList) {
        FiloSheet(onDismiss = { showReadingList = false }) {
            ReadingListSheet(
                player = player,
                onSelect = { articleId ->
                    player.select(articleId)
                    showReadingList = false
                },
            )
        }
    }
    if (showShortcutHelp) {
        ShortcutHelpDialog(
            listOf(
                tr("J / ↓  次の記事").replace(" / ↓", ""),
                tr("K / ↑  前の記事").replace(" / ↑", ""),
                tr("Space  読み上げ開始／停止"),
                tr("S  リーディングリストに追加"),
                tr("V  元記事を開く"),
                tr("Esc  戻る"),
            ),
        ) { showShortcutHelp = false }
    }
    if (showReadingSettings) {
        FiloSheet(onDismiss = { showReadingSettings = false }) {
            ReadingSettingsSheet(player)
        }
    }
}

@Composable
private fun ReadingToolbar(
    player: ReadingPlayerController,
    onShowReadingList: () -> Unit,
    onShowSettings: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Filo.colors.bg)
            .topBorder(Filo.colors.mutedBorder)
            .padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FiloButton(
            tr("リスト"),
            onShowReadingList,
            kind = ButtonKind.Ghost,
            icon = FiloIconName.Playlist,
        )
        FiloButton(
            tr("追加"),
            player::addCurrentPageToReadingList,
            kind = ButtonKind.Ghost,
            icon = FiloIconName.QueueAdd,
            enabled = !player.isAddingToReadingList && player.currentItem != null,
        )
        FiloButton(
            tr("選択範囲を読み上げ"),
            player::playSelection,
            kind = ButtonKind.Ghost,
            icon = FiloIconName.Play,
            enabled = player.hasSelection,
        )
        Spacer(Modifier.weight(1f))
        FiloIconButton(FiloIconName.Sliders, tr("読み上げ設定"), onShowSettings)
    }
}

@Composable
private fun ReadingSettingsSheet(player: ReadingPlayerController) {
    var voiceOpen by remember { mutableStateOf(false) }
    var languageOpen by remember { mutableStateOf(false) }
    var rateOpen by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) {
        SheetTitle(tr("読み上げ設定"))
        Box(Modifier.fillMaxWidth()) {
            ReadingSettingRow(tr("声"), player.voiceName ?: tr("自動"), onClick = { voiceOpen = true })
            FiloMenu(expanded = voiceOpen, onDismiss = { voiceOpen = false }) {
                FiloMenuItem(tr("自動"), { player.setVoice(null); voiceOpen = false }, selected = player.voiceName == null)
                player.voices.forEach { voice ->
                    FiloMenuItem(voice, { player.setVoice(voice); voiceOpen = false }, selected = player.voiceName == voice)
                }
            }
        }
        FiloDivider()
        Box(Modifier.fillMaxWidth()) {
            ReadingSettingRow(tr("言語"), AppStrings.languageName(player.targetLanguage), onClick = { languageOpen = true })
            FiloMenu(expanded = languageOpen, onDismiss = { languageOpen = false }) {
                listOf("ja", "en", "zh", "ko", "es").forEach { language ->
                    FiloMenuItem(
                        AppStrings.languageName(language),
                        { player.setLanguage(language); languageOpen = false },
                        selected = player.targetLanguage == language,
                    )
                }
            }
        }
        FiloDivider()
        Box(Modifier.fillMaxWidth()) {
            ReadingSettingRow(tr("速度"), "${player.rate}x", onClick = { rateOpen = true })
            FiloMenu(expanded = rateOpen, onDismiss = { rateOpen = false }) {
                listOf(0.75f, 1f, 1.25f, 1.5f, 2f, 3f).forEach { rate ->
                    FiloMenuItem("${rate}x", { player.updateRate(rate); rateOpen = false }, selected = player.rate == rate)
                }
            }
        }
    }
}

@Composable
private fun ReadingSettingRow(label: String, value: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(onClick = onClick),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, fontSize = 14.sp, color = Filo.colors.text, modifier = Modifier.weight(1f))
        Text(value, fontSize = 14.sp, color = Filo.colors.muted, maxLines = 1)
        FiloIcon(FiloIconName.ChevronDown, size = 16.dp)
    }
}

@Composable
fun ReadingMiniPlayer(player: ReadingPlayerController) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(Filo.colors.bg)
            .topBorder(Filo.colors.mutedBorder)
            .padding(start = Filo.Gutter, end = 8.dp, top = 6.dp, bottom = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FiloIcon(FiloIconName.Play, size = 14.dp, tint = Filo.colors.accent, filled = true)
        Text(
            text = player.currentPlaybackTitle ?: player.currentItem?.article?.title ?: tr("読み上げ中"),
            fontSize = 14.sp,
            color = Filo.colors.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        FiloButton(tr("停止"), player::pause, small = true, icon = FiloIconName.Pause)
    }
}

@Composable
private fun ReadingListSheet(
    player: ReadingPlayerController,
    onSelect: (Int) -> Unit,
) {
    val colors = Filo.colors
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, bottom = 24.dp)) {
        SheetTitle(tr("リーディングリスト"))
        if (player.visibleReadingListItems.isEmpty()) {
            if (player.isReadingListLoading) {
                FiloSpinner()
            } else {
                FiloEmptyState(tr("リーディングリストに記事がありません。"), FiloIconName.Playlist)
            }
        } else {
            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .fillMaxHeight(0.75f),
            ) {
                items(
                    items = player.visibleReadingListItems,
                    key = { it.articleId },
                ) { item ->
                    val current = item.articleId == player.currentPageArticleId
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .bottomBorder(colors.mutedBorder),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(
                            Modifier
                                .weight(1f)
                                .heightIn(min = 48.dp)
                                .clickable(enabled = safeHttpUrl(item.article.canonicalUrl) != null) { onSelect(item.articleId) }
                                .padding(vertical = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            FiloIcon(
                                if (current) FiloIconName.Play else FiloIconName.CheckCircle,
                                size = 14.dp,
                                tint = if (current || item.isRead) colors.accent else colors.muted,
                                filled = current,
                            )
                            Text(
                                text = item.article.title,
                                fontSize = 14.sp,
                                lineHeight = 20.sp,
                                fontWeight = if (current) FontWeight.SemiBold else FontWeight.Normal,
                                color = if (item.isRead && !current) colors.muted else colors.text,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        FiloIconButton(
                            FiloIconName.Trash,
                            tr("リーディングリストから削除"),
                            { player.removeFromReadingList(item.articleId) },
                            size = 16.dp,
                            enabled = item.articleId !in player.removingReadingListArticleIds,
                        )
                    }
                }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun ReadingWebView(
    url: String,
    pageId: Int,
    history: ReadingPageHistory,
    captureRequest: ReadingCaptureRequest?,
    pageLoaded: Boolean,
    onPageLoading: () -> Unit,
    onPageLoaded: (String?, String?) -> Unit,
    onPageLocationChanged: (String, String) -> Unit,
    onCaptured: (ReadingCaptureRequest, String?, String?) -> Unit,
    onSelectionChanged: (Boolean) -> Unit,
    onEditingChanged: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    key(pageId) {
        val webView = remember {
            val scripts = listOf("Readability.js", "FiloCapture.js").joinToString(";\n") { name ->
                context.assets.open(name).bufferedReader().use { it.readText() }
            }
            WebView(context).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                // Article pages never need the app's files or content providers.
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                isVerticalScrollBarEnabled = true
                overScrollMode = WebView.OVER_SCROLL_IF_CONTENT_SCROLLS
                history.goBack = ::goBack
                // Selection and focus state only. The page can call this bridge,
                // so it carries nothing the app acts on beyond enabling buttons.
                addJavascriptInterface(SelectionBridge(onSelectionChanged, onEditingChanged), "FiloReader")
                webViewClient = object : WebViewClient() {
                    private var navigationVersion = 0
                    private var loading = false
                    override fun shouldOverrideUrlLoading(view: WebView, request: android.webkit.WebResourceRequest): Boolean {
                        return !isAllowedWebNavigation(request.url?.toString())
                    }
                    // Same-document navigations (pushState, hash changes) only
                    // update the history. Reading the URL from the WebView,
                    // rather than from a hook in the page, keeps the page from
                    // reporting a location of its choosing.
                    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                        history.canGoBack = view.canGoBack()
                        val current = view.url
                        if (!loading && current != null) onPageLocationChanged(current, view.title.orEmpty())
                    }
                    override fun onPageStarted(view: WebView, startedUrl: String?, favicon: android.graphics.Bitmap?) {
                        navigationVersion += 1
                        loading = true
                        onPageLoading()
                    }
                    override fun onPageFinished(view: WebView, loadedUrl: String) {
                        if (view.url != loadedUrl) return
                        loading = false
                        val version = navigationVersion
                        view.evaluateJavascript(
                            "$scripts;(() => { const report = () => FiloReader.selectionChanged(window.__filoHasSelection());" +
                                "const editing = () => { const e = document.activeElement; FiloReader.editingChanged(!!e && (e.matches('input, textarea, select') || e.isContentEditable)); };" +
                                "document.addEventListener('selectionchange', report); document.addEventListener('focusin', editing);" +
                                "document.addEventListener('focusout', () => setTimeout(editing, 0)); report(); editing(); })();",
                        ) { if (version == navigationVersion) onPageLoaded(loadedUrl, view.title) }
                    }
                }
                safeHttpUrl(url)?.let(::loadUrl)
            }
        }
        // Capture when asked, once the page has loaded. A page that renders
        // after load gets one more try before the controller falls back.
        LaunchedEffect(webView, captureRequest?.id, pageLoaded) {
            val request = captureRequest ?: return@LaunchedEffect
            if (!pageLoaded) return@LaunchedEffect
            val kind = if (request.kind == CaptureKind.Selection) "selection" else "page"
            var captured = webView.capture(kind)
            if (captured == null && request.kind == CaptureKind.Page) {
                kotlinx.coroutines.delay(800)
                captured = webView.capture(kind)
            }
            onCaptured(request, captured?.first, captured?.second)
        }
        DisposableEffect(webView) { onDispose { webView.destroy() } }
        AndroidView(
            factory = { webView },
            update = { view -> view.isVerticalScrollBarEnabled = true },
            modifier = modifier,
        )
    }
}

private suspend fun WebView.capture(kind: String): Pair<String, String?>? = suspendCancellableCoroutine { continuation ->
    evaluateJavascript("window.__filoCapture ? window.__filoCapture(${JSONObject.quote(kind)}) : null") { json ->
        val result = runCatching {
            val value = JSONObject(json)
            val text = value.optString("text", "")
            if (text.isBlank()) null else text to value.optString("lang").takeIf { it.isNotBlank() && it != "null" }
        }.getOrNull()
        if (continuation.isActive) continuation.resume(result)
    }
}

private class SelectionBridge(private val onSelectionChanged: (Boolean) -> Unit, private val onEditingChanged: (Boolean) -> Unit) {
    @JavascriptInterface
    fun selectionChanged(value: Boolean) {
        Handler(Looper.getMainLooper()).post { onSelectionChanged(value) }
    }

    @JavascriptInterface
    fun editingChanged(value: Boolean) {
        Handler(Looper.getMainLooper()).post { onEditingChanged(value) }
    }
}
