import Foundation

#if CORE_PORT
import HarnessMobileCore
import Observation

private enum AttachmentError: Error { case uploadFailed }

/// Production Core Port → KMP [HarnessEngineBridge]（`pnpm mobile-core:xcframework`）。
@MainActor
@Observable
final class CoreAgentSessionPort: AgentSessionPort {
    private let bridge: HarnessEngineBridge
    private var composerSkills: [String] = []
    private var composerAttachments: [ComposerAttachmentItem] = []
    private static let maxImageAttachments = 9
    private static let maxFileAttachments = 4
    private(set) var composerModelOptions: [ComposerModelOption] = []
    private(set) var skillPickerNames: [String] = []
    private(set) var sessionState = ActiveSessionState()
    private let preferences: PreviewAppPreferences
    var onSessionStateChange: ((ActiveSessionState) -> Void)?

    init(preferences: PreviewAppPreferences = PreviewAppPreferences()) {
        self.preferences = preferences
        bridge = CoreServices.makeEngineBridge(preferences: preferences)
        bridge.startObserving { [weak self] viewState in
            Task { @MainActor in
                guard let self else { return }
                if viewState.problem?.status == 401 || viewState.problem?.code == "AUTH_REQUIRED" {
                    self.bridge.clearLastProblem()
                    if CoreServices.cookieHeader() != nil { _ = await self.validateIdentity() }
                    return
                }
                let models = viewState.models.map {
                    ComposerModelOption(id: $0.id, label: $0.label, reasoningOptions: $0.reasoningOptions)
                }
                if models != self.composerModelOptions { self.composerModelOptions = models }
                let merged = CoreSessionMapper.merge(
                    snapshot: viewState.snapshot,
                    connection: viewState.connection,
                    problem: viewState.problem
                )
                self.sessionState = self.mergeComposerState(merged)
                self.onSessionStateChange?(self.sessionState)
            }
        }
    }

    private func mergeComposerState(_ base: ActiveSessionState) -> ActiveSessionState {
        var ui = base
        if !composerSkills.isEmpty {
            ui = ui.withComposerSkills(composerSkills)
        }
        ui = ui.withComposerAttachments(composerAttachments)
        return ui
    }

    func refreshSkillPicker() {
        bridge.listSkills(query: nil) { [weak self] ok, _, names in
            Task { @MainActor in
                guard let self else { return }
                self.skillPickerNames = ok.boolValue ? names : []
                self.onSessionStateChange?(self.sessionState)
            }
        }
    }

    deinit {
        bridge.close()
    }

    func loadPreviewFixture(fileName: String) -> ActiveSessionState {
        sessionState
    }

    func listPreviewFixtures() -> [PreviewFixtureDescriptor] { [] }

    func refreshReadiness() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.refreshReadiness { _, _ in cont.resume() }
        }
    }

    func refreshPublicConfig() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.refreshPublicConfig { _, _ in cont.resume() }
        }
    }

    private var validating = false
    func validateIdentity() async -> Bool {
        guard !validating else { return false }
        validating = true
        defer { validating = false }
        let hadCredential = CoreServices.cookieHeader() != nil
        let authenticated = await CoreAuthApi.restore(preferences: preferences)
        if hadCredential && !authenticated && CoreServices.cookieHeader() == nil {
            await resetForAuthChange()
        }
        return authenticated
    }

    func refreshSessionList() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.refreshSessionList { _, _ in cont.resume() }
        }
    }

    func selectSession(sessionId: String) async {
        clearComposerAttachments()
        clearComposerSkills()
        bridge.selectSession(sessionId: sessionId)
    }

    func beginNewConversation() async {
        clearComposerAttachments()
        clearComposerSkills()
        bridge.beginNewConversation()
    }

    private var draftGeneration = 0

    private func clearComposerAttachments() {
        draftGeneration += 1
        composerAttachments.removeAll()
        sessionState = mergeComposerState(sessionState)
        onSessionStateChange?(sessionState)
    }

    private func clearComposerSkills() {
        guard !composerSkills.isEmpty else { return }
        composerSkills.removeAll()
        sessionState = sessionState.withComposerSkills([])
        onSessionStateChange?(sessionState)
    }

    func renameSession(sessionId: String, title: String) async {
        bridge.renameSession(sessionId: sessionId, title: title)
    }

    func togglePinSession(sessionId: String) async {
        bridge.togglePinSession(sessionId: sessionId)
    }

    func deleteSession(sessionId: String) async {
        if sessionState.scenarioId == sessionId {
            clearComposerAttachments()
            clearComposerSkills()
        }
        bridge.deleteSession(sessionId: sessionId)
    }

    func addComposerSkill(_ skill: String) {
        let normalized = skill.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty, !composerSkills.contains(normalized), composerSkills.count < 6 else { return }
        composerSkills.append(normalized)
        sessionState = sessionState.withComposerSkills(composerSkills)
        onSessionStateChange?(sessionState)
    }

    func removeComposerSkill(_ skill: String) {
        let normalized = skill.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return }
        composerSkills.removeAll { $0 == normalized }
        sessionState = sessionState.withComposerSkills(composerSkills)
        onSessionStateChange?(sessionState)
    }

    func uploadComposerAttachment(fileName: String, data: Data, mediaType: String) async throws {
        // 图片与非图片附件分别计数，与服务端按 fileKind 的校验保持一致。
        let isImage = mediaType.hasPrefix("image/")
        let imageCount = composerAttachments.filter { $0.mediaType.hasPrefix("image/") }.count
        let fileCount = composerAttachments.count - imageCount
        if isImage, imageCount >= Self.maxImageAttachments { return }
        if !isImage, fileCount >= Self.maxFileAttachments { return }
        let pendingId = UUID().uuidString
        composerAttachments.append(ComposerAttachmentItem(
            id: pendingId, fileName: fileName, mediaType: mediaType, status: "uploading"
        ))
        sessionState = mergeComposerState(sessionState)
        onSessionStateChange?(sessionState)
        let result = await withCheckedContinuation { (continuation: CheckedContinuation<(String?, String?), Never>) in
            bridge.uploadComposerAttachmentBase64(
                fileName: fileName,
                base64Payload: data.base64EncodedString(),
                localId: pendingId,
                mediaType: mediaType
            ) { ok, _, fileId, uploadedName in
                continuation.resume(returning: ok.boolValue ? (fileId, uploadedName) : (nil, nil))
            }
        }
        try finishUpload(pendingId, result: result, mediaType: mediaType)
    }

    func retryAttachment(_ id: String) async {
        guard let index = composerAttachments.firstIndex(where: { $0.id == id && $0.status == "failed" }) else { return }
        let mediaType = composerAttachments[index].mediaType
        composerAttachments[index].status = "uploading"
        sessionState = mergeComposerState(sessionState)
        onSessionStateChange?(sessionState)
        let result = await withCheckedContinuation { (continuation: CheckedContinuation<(String?, String?), Never>) in
            bridge.retryComposerAttachment(localId: id) { ok, _, fileId, name in
                continuation.resume(returning: ok.boolValue ? (fileId, name) : (nil, nil))
            }
        }
        try? finishUpload(id, result: result, mediaType: mediaType)
    }

    private func finishUpload(_ pendingId: String, result: (String?, String?), mediaType: String) throws {
        // Removal and session changes both discard the local upload placeholder.
        guard let index = composerAttachments.pendingUploadIndex(pendingId) else {
            if let fileId = result.0 { bridge.removeComposerAttachment(fileId: fileId) }
            return
        }
        defer {
            sessionState = mergeComposerState(sessionState)
            onSessionStateChange?(sessionState)
        }
        guard let fileId = result.0, let uploadedName = result.1 else {
            composerAttachments[index].status = "failed"
            throw AttachmentError.uploadFailed
        }
        composerAttachments[index] = ComposerAttachmentItem(
            id: fileId,
            fileName: uploadedName,
            mediaType: mediaType,
            previewUri: CoreServices.filePreviewURL(fileId: fileId, preferences: preferences)
        )
    }

    func removeComposerAttachment(fileId: String) {
        let trimmed = fileId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        composerAttachments.removeAll { $0.id == trimmed }
        bridge.removeComposerAttachment(fileId: trimmed)
        sessionState = mergeComposerState(sessionState)
        onSessionStateChange?(sessionState)
    }

    private var lastModel: String?
    private var lastEffort: String?

    func replyAction(_ id: String, _ action: String) async -> Bool {
        await withCheckedContinuation { cont in
            bridge.replyAction(messageId: id, action: action, modelId: lastModel, reasoningEffort: lastEffort) {
                cont.resume(returning: $0.boolValue)
            }
        }
    }

    @discardableResult
    func submitComposerText(_ text: String, modelId: String?, reasoningEffort: String?, skillNames: [String]) async -> Bool {
        guard let attachmentIds = composerAttachments.readyAttachmentIds else { return false }
        let skills = skillNames.isEmpty ? composerSkills : skillNames
        lastModel = modelId
        lastEffort = reasoningEffort
        let submittedGeneration = draftGeneration
        let ok = await withCheckedContinuation { (cont: CheckedContinuation<Bool, Never>) in
            bridge.submitComposer(
                text: text,
                modelId: modelId,
                reasoningEffort: reasoningEffort,
                skillNames: skills,
                attachmentIds: attachmentIds,
                onComplete: { success in
                    cont.resume(returning: success.boolValue)
                }
            )
        }
        guard ok else { return false }
        // 上传/提交期间用户可能已切到别的会话：只清本次提交所属会话的草稿。
        guard draftGeneration == submittedGeneration else { return true }
        composerSkills.removeAll()
        composerAttachments.removeAll()
        sessionState = sessionState.withComposerSkills([]).withComposerAttachments([])
        onSessionStateChange?(sessionState)
        return true
    }

    func resetForAuthChange() async {
        lastModel = nil
        lastEffort = nil
        draftGeneration += 1
        skillPickerNames = []
        composerSkills.removeAll()
        composerAttachments.removeAll()
        sessionState = sessionState.withComposerSkills([]).withComposerAttachments([])
        onSessionStateChange?(sessionState)
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.resetForAuthChange { cont.resume() }
        }
    }

    func respondClarification(_ answer: String) async -> Bool {
        await withCheckedContinuation { cont in
            bridge.respondClarification(answer: answer) { ok, _ in cont.resume(returning: ok.boolValue) }
        }
    }

    func approveToolCalls() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.approveToolCalls { _, _ in cont.resume() }
        }
    }

    func rejectToolCalls() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.rejectToolCalls { _, _ in cont.resume() }
        }
    }

    func cancelActiveRun() async {
        bridge.cancelActiveRun()
    }

    func sendPendingInput(inputId: String) async {
        let running = sessionState.sessionDrawer.sessions.contains { $0.active && $0.running }
        if running {
            bridge.promotePendingInput(inputId: inputId)
        } else {
            bridge.sendPendingInput(inputId: inputId)
        }
    }

    func cancelPendingInput(inputId: String) async {
        bridge.cancelPendingInput(inputId: inputId)
    }

    func refreshWorkbench() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.refreshWorkbench { _, _ in cont.resume() }
        }
    }

    func openWorkbenchPanel() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.openWorkbenchPanel { _, _ in cont.resume() }
        }
    }

    func focusWorkbenchToolCall(runId: String, toolCallId: String) async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.focusWorkbenchToolCall(runId: runId, toolCallId: toolCallId) { _, _ in cont.resume() }
        }
    }

    func setWorkbenchOpen(_ open: Bool) {
        bridge.setWorkbenchOpen(open: open)
    }

    func clearWorkbenchFocusHint() {
        bridge.clearWorkbenchFocusHint()
    }

    func loadOlderMessages(sessionId: String) async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.loadOlderMessages(sessionId: sessionId) { _, _ in cont.resume() }
        }
    }

    func loadOlderSessionSummaries() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.loadOlderSessionSummaries { _, _ in cont.resume() }
        }
    }

    func previewArtifact(artifactId: String) async -> Result<ReaderPreviewContent, Error> {
        await withCheckedContinuation { (cont: CheckedContinuation<Result<ReaderPreviewContent, Error>, Never>) in
            bridge.previewArtifact(artifactId: artifactId) { ok, message, base64, contentType, fileName, binary in
                if ok.boolValue, let base64, let bytes = Data(base64Encoded: base64) {
                    cont.resume(returning: .success(ReaderPreviewContent(
                        bytes: bytes,
                        contentType: contentType ?? "application/octet-stream",
                        fileName: fileName ?? "",
                        binary: binary.boolValue
                    )))
                } else {
                    cont.resume(returning: .failure(NSError(
                        domain: "HarnessCore",
                        code: 1,
                        userInfo: [NSLocalizedDescriptionKey: message ?? "预览失败"]
                    )))
                }
            }
        }
    }

    func downloadArtifact(artifactId: String) async -> Result<ReaderDownloadContent, Error> {
        await withCheckedContinuation { (cont: CheckedContinuation<Result<ReaderDownloadContent, Error>, Never>) in
            bridge.downloadArtifact(artifactId: artifactId) { ok, message, base64, contentType, fileName in
                if ok.boolValue, let base64, let bytes = Data(base64Encoded: base64) {
                    cont.resume(returning: .success(ReaderDownloadContent(
                        bytes: bytes,
                        contentType: contentType ?? "application/octet-stream",
                        fileName: fileName ?? "download"
                    )))
                } else {
                    cont.resume(returning: .failure(NSError(
                        domain: "HarnessCore",
                        code: 1,
                        userInfo: [NSLocalizedDescriptionKey: message ?? "下载失败"]
                    )))
                }
            }
        }
    }

    func previewFile(fileId: String) async -> Result<ReaderPreviewContent, Error> {
        await withCheckedContinuation { (cont: CheckedContinuation<Result<ReaderPreviewContent, Error>, Never>) in
            bridge.previewFile(fileId: fileId) { ok, message, base64, contentType, fileName, binary in
                if ok.boolValue, let base64, let bytes = Data(base64Encoded: base64) {
                    cont.resume(returning: .success(ReaderPreviewContent(
                        bytes: bytes,
                        contentType: contentType ?? "application/octet-stream",
                        fileName: fileName ?? "",
                        binary: binary.boolValue
                    )))
                } else {
                    cont.resume(returning: .failure(NSError(
                        domain: "HarnessCore",
                        code: 1,
                        userInfo: [NSLocalizedDescriptionKey: message ?? "预览失败"]
                    )))
                }
            }
        }
    }

    func downloadFile(fileId: String) async -> Result<ReaderDownloadContent, Error> {
        await withCheckedContinuation { (cont: CheckedContinuation<Result<ReaderDownloadContent, Error>, Never>) in
            bridge.downloadFile(fileId: fileId) { ok, message, base64, contentType, fileName in
                if ok.boolValue, let base64, let bytes = Data(base64Encoded: base64) {
                    cont.resume(returning: .success(ReaderDownloadContent(
                        bytes: bytes,
                        contentType: contentType ?? "application/octet-stream",
                        fileName: fileName ?? "download"
                    )))
                } else {
                    cont.resume(returning: .failure(NSError(
                        domain: "HarnessCore",
                        code: 1,
                        userInfo: [NSLocalizedDescriptionKey: message ?? "下载失败"]
                    )))
                }
            }
        }
    }

    func onAppBackground() {
        bridge.onAppBackground()
    }

    func onAppForeground() async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.onAppForeground { _, _ in cont.resume() }
        }
    }

    func restoreArtifactVersion(artifactId: String, expectedCurrentArtifactId: String) async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            bridge.restoreArtifactVersion(
                artifactId: artifactId,
                expectedCurrentArtifactId: expectedCurrentArtifactId
            ) { _, _ in cont.resume() }
        }
    }

    func beginArtifactRevision(artifactId: String) {
        bridge.beginArtifactRevision(artifactId: artifactId)
    }

    func clearComposerRevisionSeed() {
        bridge.clearComposerRevisionSeed()
    }
}

#endif
