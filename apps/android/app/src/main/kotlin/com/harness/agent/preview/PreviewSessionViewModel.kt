package com.harness.agent.preview

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.harness.agent.model.ActiveSessionState
import com.harness.agent.model.ComposerModelOption
import com.harness.agent.model.ComposerSkillOption
import com.harness.agent.model.PREVIEW_COMPOSER_MODELS
import com.harness.agent.model.PREVIEW_COMPOSER_SKILLS
import com.harness.agent.model.SessionDrawerItem
import com.harness.agent.model.ReaderTarget
import com.harness.agent.model.ArtifactDownloadPayload
import com.harness.agent.model.ArtifactPreviewPayload
import com.harness.agent.port.ComposerCatalogPort
import java.util.UUID
import com.harness.agent.port.AgentSessionPort
import com.harness.agent.port.PreviewFixtureDescriptor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import com.harness.agent.port.ApiErrorToastSource
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class PreviewSessionViewModel(
    private val port: AgentSessionPort,
) : ViewModel() {
    internal val sessionPort: AgentSessionPort
        get() = port
    private var bootstrapped = false
    private val previewPort: PreviewAgentSessionPort?
        get() = port as? PreviewAgentSessionPort
    private val isCorePort: Boolean
        get() = previewPort == null

    val coreEngineActive: Boolean
        get() = isCorePort

    private val catalogPort: ComposerCatalogPort?
        get() = port as? ComposerCatalogPort

    private val previewModelCatalog = MutableStateFlow(PREVIEW_COMPOSER_MODELS)
    private val previewSkillNames = MutableStateFlow<List<String>>(emptyList())
    private val previewSkillItems = MutableStateFlow(PREVIEW_COMPOSER_SKILLS)

    val composerModelCatalog: StateFlow<List<ComposerModelOption>> =
        catalogPort?.composerModelOptions ?: previewModelCatalog.asStateFlow()

    val skillPickerNames: StateFlow<List<String>> =
        catalogPort?.skillPickerNames ?: previewSkillNames.asStateFlow()

    val skillPickerItems: StateFlow<List<ComposerSkillOption>> =
        catalogPort?.skillPickerItems ?: previewSkillItems.asStateFlow()

    val sessionState: StateFlow<ActiveSessionState> = port.sessionState

    val apiErrorToasts: Flow<String> =
        (port as? ApiErrorToastSource)?.apiErrorToasts ?: emptyFlow()

    val fixtures: List<PreviewFixtureDescriptor> = port.listPreviewFixtures()

    private val _drawerOpen = MutableStateFlow(false)
    val drawerOpen: StateFlow<Boolean> = _drawerOpen.asStateFlow()

    private val _drawerSessions = MutableStateFlow<List<SessionDrawerItem>>(emptyList())
    val drawerSessions: StateFlow<List<SessionDrawerItem>> = _drawerSessions.asStateFlow()

    private val _drawerRefreshing = MutableStateFlow(false)
    val drawerRefreshing: StateFlow<Boolean> = _drawerRefreshing.asStateFlow()

    private val _selectedSessionId = MutableStateFlow<String?>(null)
    val selectedSessionId: StateFlow<String?> = _selectedSessionId.asStateFlow()

    private val _sessionMenuTarget = MutableStateFlow<SessionDrawerItem?>(null)
    val sessionMenuTarget: StateFlow<SessionDrawerItem?> = _sessionMenuTarget.asStateFlow()

    fun selectFixture(fileName: String) {
        viewModelScope.launch {
            port.loadPreviewFixture(fileName)
            syncDrawerFromPort()
            val state = port.sessionState.value
            _drawerOpen.value = state.uiHints.initialDrawerOpen
        }
    }

    fun setDrawerOpen(open: Boolean) {
        _drawerOpen.value = open
    }

    fun refreshDrawerSessions() {
        viewModelScope.launch {
            _drawerRefreshing.value = true
            if (isCorePort) {
                port.refreshSessionList()
            } else {
                delay(600)
                syncDrawerFromPort()
            }
            _drawerRefreshing.value = false
        }
    }

    private var uploadGeneration = 0L

    fun selectSession(id: String) {
        uploadGeneration++
        viewModelScope.launch {
            if (isCorePort) {
                port.selectSession(id)
            } else {
                _selectedSessionId.value = id
                _drawerSessions.update { list ->
                    list.map { item -> item.copy(active = item.id == id) }
                }
            }
            _drawerOpen.value = false
        }
    }

    fun isInDraftMode(): Boolean =
        if (isCorePort) {
            port.sessionState.value.sessionDrawer.sessions.none { it.active } &&
                port.sessionState.value.conversation.isEmpty()
        } else {
            _selectedSessionId.value?.startsWith("draft-") == true
        }

    fun startNewConversation(draftTitle: String): Boolean {
        if (isInDraftMode()) {
            _drawerOpen.value = false
            return false
        }
        if (isCorePort) {
            viewModelScope.launch {
                uploadGeneration++
                port.beginNewConversation()
            }
            _drawerOpen.value = false
            return true
        }
        val item =
            SessionDrawerItem(
                id = "draft-${UUID.randomUUID()}",
                title = draftTitle,
                time = "刚刚",
                active = true,
            )
        _drawerSessions.update { list ->
            val inactive = list.map { it.copy(active = false) }
            val (pinned, recent) = inactive.partition { it.pinned }
            pinned + item + recent
        }
        _selectedSessionId.value = item.id
        _drawerOpen.value = false
        return true
    }

    fun openSessionMenu(item: SessionDrawerItem) {
        _sessionMenuTarget.value = item
    }

    fun dismissSessionMenu() {
        _sessionMenuTarget.value = null
    }

    fun renameSession(id: String, title: String) {
        viewModelScope.launch {
            if (isCorePort) {
                port.renameSession(id, title)
            } else {
                _drawerSessions.update { list -> list.map { if (it.id == id) it.copy(title = title) else it } }
            }
            dismissSessionMenu()
        }
    }

    fun togglePinSession(id: String) {
        viewModelScope.launch {
            if (isCorePort) {
                port.togglePinSession(id)
            } else {
                _drawerSessions.update { list ->
                    list.map { if (it.id == id) it.copy(pinned = !it.pinned) else it }
                }
            }
            dismissSessionMenu()
        }
    }

    fun deleteSession(id: String) {
        viewModelScope.launch {
            if (isCorePort) {
                if (sessionState.value.scenarioId == id) uploadGeneration++
                port.deleteSession(id)
            } else {
                _drawerSessions.update { list -> list.filterNot { it.id == id } }
            }
            dismissSessionMenu()
        }
    }

    fun onComposerSkillSheetOpen() {
        if (!isCorePort) return
        viewModelScope.launch { catalogPort?.refreshSkillPicker() }
    }

    fun uploadComposerAttachment(
        contentResolver: ContentResolver,
        uri: Uri,
    ) {
        uploadComposerAttachments(contentResolver, listOf(uri))
    }

    fun uploadComposerAttachments(
        contentResolver: ContentResolver,
        uris: List<Uri>,
        onError: (String) -> Unit = {},
    ) {
        if (!isCorePort || uris.isEmpty()) return
        val generation = uploadGeneration
        viewModelScope.launch {
            for (uri in uris) {
                if (generation != uploadGeneration) break
                uploadSafely(onError) {
                    val payload = withContext(Dispatchers.IO) { readAttachmentUri(contentResolver, uri) }
                    if (generation != uploadGeneration) return@uploadSafely
                    when {
                        payload == null || (!payload.tooLarge && payload.bytes.isEmpty()) ->
                            onError("无法读取附件或文件为空")
                        payload.tooLarge -> onError("文件「${payload.name}」超过 20MB 限制，已跳过")
                        else -> port.uploadComposerAttachment(payload.name, payload.bytes, payload.mime, uri.toString())
                    }
                }
            }
        }
    }

    fun uploadPastedTextAttachment(
        fileName: String,
        text: String,
        onError: (String) -> Unit = {},
    ) {
        if (!isCorePort || text.isEmpty()) return
        val bytes = text.toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_ATTACHMENT_BYTES) {
            onError("粘贴文本超过 20MB 限制，无法转为文件")
            return
        }
        viewModelScope.launch {
            uploadSafely(onError) { port.uploadComposerAttachment(fileName, bytes, "text/plain", null) }
        }
    }

    private data class ReadAttachmentResult(
        val name: String,
        val mime: String,
        val bytes: ByteArray,
        val tooLarge: Boolean = false,
    )

    private fun readAttachmentUri(
        contentResolver: ContentResolver,
        uri: Uri,
    ): ReadAttachmentResult? {
        val mime = contentResolver.getType(uri) ?: "application/octet-stream"
        var name = uri.lastPathSegment ?: "upload.bin"
        var declaredSize = -1L
        contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIndex >= 0) {
                    name = cursor.getString(nameIndex) ?: name
                }
                val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                    declaredSize = cursor.getLong(sizeIndex)
                }
            }
        }
        if (declaredSize > MAX_ATTACHMENT_BYTES) {
            return ReadAttachmentResult(name = name, mime = mime, bytes = ByteArray(0), tooLarge = true)
        }
        val stream = contentResolver.openInputStream(uri) ?: return null
        val bytes = stream.use { it.readAttachmentBytes(MAX_ATTACHMENT_BYTES.toInt()) }
            ?: return ReadAttachmentResult(name = name, mime = mime, bytes = ByteArray(0), tooLarge = true)
        return ReadAttachmentResult(name = name, mime = mime, bytes = bytes)
    }

    private companion object {
        const val MAX_ATTACHMENT_BYTES = 20L * 1024L * 1024L
    }

    fun replyAction(id: String, action: String) {
        viewModelScope.launch { port.replyAction(id, action) }
    }

    fun applyPreviewAction(action: PreviewUiAction) {
        when {
            isCorePort && action is PreviewUiAction.AddSkill ->
                port.addComposerSkill(action.skill)
            isCorePort && action is PreviewUiAction.RemoveSkill ->
                port.removeComposerSkill(action.skill)
            isCorePort && action is PreviewUiAction.SendComposerText ->
                viewModelScope.launch {
                    val ok =
                        port.submitComposerText(
                            action.text,
                            action.modelId,
                            action.reasoningEffort,
                            action.skillNames,
                        )
                    action.onResult?.invoke(ok)
                }
            isCorePort && action is PreviewUiAction.SubmitClarification ->
                viewModelScope.launch {
                    port.respondClarification(action.answer)
                }
            isCorePort && action is PreviewUiAction.ApproveTools ->
                viewModelScope.launch {
                    port.approveToolCalls()
                }
            isCorePort && action is PreviewUiAction.RejectTools ->
                viewModelScope.launch {
                    port.rejectToolCalls()
                }
            isCorePort && (action is PreviewUiAction.StopRun || action is PreviewUiAction.CancelRun) ->
                viewModelScope.launch {
                    port.cancelActiveRun()
                }
            isCorePort && action is PreviewUiAction.SendFollowUp ->
                viewModelScope.launch {
                    port.sendPendingInput(action.id)
                }
            isCorePort && action is PreviewUiAction.DismissFollowUp ->
                viewModelScope.launch {
                    port.cancelPendingInput(action.id)
                }
            isCorePort && action is PreviewUiAction.RetryAttachment ->
                viewModelScope.launch { port.retryComposerAttachment(action.id) }
            isCorePort && action is PreviewUiAction.RemoveAttachment ->
                port.removeComposerAttachment(action.fileId)
            else -> {
                previewPort?.applyPreviewAction(action)
                if (action is PreviewUiAction.SendComposerText) {
                    action.onResult?.invoke(action.text.isNotBlank())
                }
            }
        }
    }

    private var apiUrlRefreshJob: Job? = null

    fun resetForAuthChange() {
        if (previewPort != null) return
        uploadGeneration++
        viewModelScope.launch { port.resetForAuthChange() }
    }

    fun bootstrapCoreConnection() {
        if (previewPort != null) return
        viewModelScope.launch {
            port.refreshReadiness()
            port.refreshPublicConfig()
        }
    }

    fun refreshWorkbench() {
        if (previewPort != null) return
        viewModelScope.launch {
            port.refreshWorkbench()
        }
    }

    fun openWorkbenchPanel() {
        if (previewPort != null) return
        viewModelScope.launch {
            port.openWorkbenchPanel()
        }
    }

    fun focusWorkbenchToolCall(
        runId: String,
        toolCallId: String,
    ) {
        if (previewPort != null) return
        viewModelScope.launch {
            port.focusWorkbenchToolCall(runId, toolCallId)
        }
    }

    fun syncWorkbenchOpenFromUi(open: Boolean) {
        if (previewPort != null) return
        port.setWorkbenchOpen(open)
    }

    fun setWorkbenchFollowMode(mode: String) {
        if (!isCorePort) return
        port.setWorkbenchFollowMode(mode)
    }

    fun clearWorkbenchFocusHint() {
        if (previewPort != null) return
        port.clearWorkbenchFocusHint()
    }

    fun loadOlderMessages() {
        if (previewPort != null) return
        val sessionId =
            port.sessionState.value.scenarioId.takeIf { it.isNotBlank() && it != "core-landing" }
                ?: return
        viewModelScope.launch {
            port.loadOlderMessages(sessionId)
        }
    }

    fun loadOlderSessionSummaries() {
        if (previewPort != null) return
        viewModelScope.launch {
            port.loadOlderSessionSummaries()
        }
    }

    suspend fun previewArtifactTarget(target: ReaderTarget): Result<ArtifactPreviewPayload> =
        when {
            !target.artifactId.isNullOrBlank() -> port.previewArtifact(target.artifactId!!)
            !target.fileId.isNullOrBlank() -> port.previewFile(target.fileId!!)
            else -> Result.failure(IllegalArgumentException("缺少 artifactId / fileId"))
        }

    suspend fun downloadArtifactTarget(target: ReaderTarget): Result<ArtifactDownloadPayload> =
        when {
            !target.artifactId.isNullOrBlank() -> port.downloadArtifact(target.artifactId!!)
            !target.fileId.isNullOrBlank() -> port.downloadFile(target.fileId!!)
            else -> Result.failure(IllegalArgumentException("缺少 artifactId / fileId"))
        }

    fun scheduleCoreConnectionRefresh() {
        if (previewPort != null) return
        apiUrlRefreshJob?.cancel()
        apiUrlRefreshJob =
            viewModelScope.launch {
                delay(500)
                bootstrapCoreConnection()
            }
    }

    private val recovery = RecoveryLifecycle()

    fun onAppBackground() {
        recovery.background()
        if (previewPort == null) port.onAppBackground()
    }

    fun onAppForeground() {
        recovery.foreground()
        resumeSession(refreshReadiness = false)
    }

    fun onNetworkRestored() = resumeSession(refreshReadiness = true)

    private fun resumeSession(refreshReadiness: Boolean) {
        if (previewPort != null) return
        val epoch = recovery.activeEpoch ?: return
        viewModelScope.launch {
            if (epoch != recovery.activeEpoch) return@launch
            port.onAppForeground()
            if (refreshReadiness && epoch == recovery.activeEpoch) port.refreshReadiness()
        }
    }

    fun restoreArtifactVersion(
        artifactId: String,
        expectedCurrentArtifactId: String,
    ) {
        if (previewPort != null) return
        viewModelScope.launch {
            port.restoreArtifactVersion(artifactId, expectedCurrentArtifactId)
        }
    }

    fun beginArtifactRevision(artifactId: String) {
        if (previewPort != null) return
        port.beginArtifactRevision(artifactId)
    }

    fun clearComposerRevisionSeed() {
        if (previewPort != null) return
        port.clearComposerRevisionSeed()
    }

    private fun syncDrawerFromPort() {
        val drawer = port.sessionState.value.sessionDrawer.sessions
        _drawerSessions.value = drawer
        _selectedSessionId.value = drawer.firstOrNull { it.active }?.id
    }

    fun bootstrapIfNeeded(
        usePreviewPort: Boolean,
        initialFixture: String,
    ) {
        if (bootstrapped) return
        bootstrapped = true
        if (usePreviewPort) {
            selectFixture(initialFixture)
        } else {
            bootstrapCoreConnection()
        }
    }

    override fun onCleared() {
        port.close()
        super.onCleared()
    }

    init {
        if (previewPort != null) {
            val default = fixtures.firstOrNull()?.fileName ?: "empty-landing.json"
            selectFixture(default)
        } else {
            viewModelScope.launch {
                port.sessionState.collect {
                    syncDrawerFromPort()
                }
            }
        }
    }
}

// Reject network callbacks queued before an intervening background transition.
internal class RecoveryLifecycle {
    private var epoch = 0L
    var activeEpoch: Long? = epoch
        private set

    fun background() { activeEpoch = null }
    fun foreground() { activeEpoch = ++epoch }
}
