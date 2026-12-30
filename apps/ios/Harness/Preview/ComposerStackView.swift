import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private enum PendingAttachmentPicker {
    case photos
    case files
}

struct ComposerStackView: View {
    let state: ComposerState
    var workbenchOpen: Bool = false
    var composerBlock: PreviewComposerBlockKind = .none
    var onLoginClick: () -> Void = {}
    var onPreviewAction: (PreviewUiAction) -> Void = { _ in }
    var useCoreAttachments: Bool = false
    var onUploadAttachmentData: ((String, Data, String) -> Void)? = nil
    var modelCatalog: [ComposerModelOption] = ComposerCatalogDefaults.previewModels
    var skillPickerNames: [String] = ComposerCatalogDefaults.previewSkills
    var onSkillSheetOpen: () -> Void = {}
    var onClearComposerRevisionSeed: () -> Void = {}
    var sessionKey: String = ""
    var onSendComposerText: ((String, String?, String?, [String], @escaping (Bool) -> Void) -> Void)? = nil
    @State private var draft: String = ""
    @State private var activeDraftKey = ""
    @State private var draftsBySession: [String: String] = [:]
    @State private var pendingLandingMaterialization = false
    @State private var measuredLineCount = 1
    @State private var expandedEditorOpen = false
    @State private var fileImporterOpen = false
    @State private var photoPickerOpen = false
    @State private var selectedPhotoItems: [PhotosPickerItem] = []
    @State private var pendingPicker: PendingAttachmentPicker?
    @State private var clarificationAnswer: String = ""
    @State private var modelOpen = false
    @State private var attachOpen = false
    @State private var skillOpen = false
    @State private var selectedModelId: String
    @State private var reasoningEffort: String
    @State private var pickingImagesOnly = false
    @Environment(\.appToast) private var appToast

    private static let maxImageAttachments = 9
    private static let maxFileAttachments = 4
    private static let maxComposerSkills = 6
    private static let maxAttachmentBytes = 20 * 1024 * 1024

    private var modelChipLabel: String {
        guard let label = modelCatalog.first(where: { $0.id == selectedModelId })?.label else {
            return "默认模型"
        }
        return "\(label) · \(ComposerModelMenuLabels.reasoningShortLabel(reasoningEffort))"
    }

    /// 服务端目录到达后把本地初始（或旧 fixture）模型对齐到可用项，避免提交 `CONFLICT`。
    private func reconcileModelSelection(_ catalog: [ComposerModelOption]) {
        guard let first = catalog.first else {
            modelOpen = false
            selectedModelId = ""
            return
        }
        if catalog.contains(where: { $0.id == selectedModelId }) {
            let allowed = catalog.first(where: { $0.id == selectedModelId })?.reasoningOptions ?? []
            if !allowed.contains(reasoningEffort), let last = allowed.last {
                reasoningEffort = last
            }
            return
        }
        selectedModelId = first.id
        let allowed = first.reasoningOptions
        if !allowed.contains(reasoningEffort) {
            reasoningEffort = allowed.last ?? "high"
        }
    }

    private var overlayOpen: Bool {
        attachOpen || modelOpen || skillOpen
    }

    init(
        state: ComposerState,
        workbenchOpen: Bool = false,
        composerBlock: PreviewComposerBlockKind = .none,
        onLoginClick: @escaping () -> Void = {},
        onPreviewAction: @escaping (PreviewUiAction) -> Void = { _ in },
        useCoreAttachments: Bool = false,
        onUploadAttachmentData: ((String, Data, String) -> Void)? = nil,
        modelCatalog: [ComposerModelOption] = ComposerCatalogDefaults.previewModels,
        skillPickerNames: [String] = ComposerCatalogDefaults.previewSkills,
        onSkillSheetOpen: @escaping () -> Void = {},
        onClearComposerRevisionSeed: @escaping () -> Void = {},
        sessionKey: String = "",
        onSendComposerText: ((String, String?, String?, [String], @escaping (Bool) -> Void) -> Void)? = nil
    ) {
        self.state = state
        self.workbenchOpen = workbenchOpen
        self.composerBlock = composerBlock
        self.onLoginClick = onLoginClick
        self.onPreviewAction = onPreviewAction
        self.useCoreAttachments = useCoreAttachments
        self.onUploadAttachmentData = onUploadAttachmentData
        self.modelCatalog = modelCatalog
        self.skillPickerNames = skillPickerNames
        self.onSkillSheetOpen = onSkillSheetOpen
        self.onClearComposerRevisionSeed = onClearComposerRevisionSeed
        self.sessionKey = sessionKey
        self.onSendComposerText = onSendComposerText
        _selectedModelId = State(initialValue: ComposerModelMenuLabels.resolveModelId(from: state.selectedModelLabel))
        _reasoningEffort = State(initialValue: ComposerModelMenuLabels.resolveReasoning(from: state.selectedModelLabel))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ComposerBlockBannerView(kind: composerBlock, onLoginClick: onLoginClick)
            composerBubbleShell
        }
        .padding(.horizontal, 12)
        .sheet(isPresented: $attachOpen, onDismiss: {
            guard let next = pendingPicker else { return }
            pendingPicker = nil
            switch next {
            case .photos:
                photoPickerOpen = true
            case .files:
                fileImporterOpen = true
            }
        }) {
            attachmentSheet
        }
        .sheet(isPresented: $modelOpen) {
            modelSheet
        }
        .sheet(isPresented: $skillOpen) {
            skillSheet
        }
        .photosPicker(
            isPresented: $photoPickerOpen,
            selection: $selectedPhotoItems,
            maxSelectionCount: max(Self.maxImageAttachments - state.attachmentItems.filter { $0.mediaType.hasPrefix("image/") }.count, 1),
            matching: .images
        )
        .onChange(of: selectedPhotoItems) { _, items in
            guard !items.isEmpty else { return }
            let snapshot = items
            selectedPhotoItems = []
            Task {
                await handlePickedPhotos(snapshot)
            }
        }
        .onChange(of: sessionKey) { oldKey, newKey in
            activeDraftKey = newKey
            clarificationAnswer = ""
            let transition = ComposerDraftSessionTransition.resolve(
                oldKey: oldKey,
                newKey: newKey,
                currentDraft: draft,
                draftsBySession: draftsBySession,
                pendingLandingMaterialization: pendingLandingMaterialization
            )
            draftsBySession = transition.draftsBySession
            draft = transition.draft
            if transition.consumedMaterialization {
                pendingLandingMaterialization = false
            }
        }
        .onChange(of: state.revisionDraftSeed) { _, seed in
            guard let seed, !seed.isEmpty else { return }
            draft = seed
            onClearComposerRevisionSeed()
        }
        .onChange(of: state.clarification) { _, _ in
            clarificationAnswer = ""
        }
        .onChange(of: modelCatalog) { _, catalog in
            reconcileModelSelection(catalog)
        }
        .onAppear {
            activeDraftKey = sessionKey
            reconcileModelSelection(modelCatalog)
        }
        .onChange(of: overlayOpen) { _, open in
            if open { PreviewKeyboardDismiss.run() }
        }
        .onChange(of: skillOpen) { _, open in
            if open { onSkillSheetOpen() }
        }
        .fullScreenCover(isPresented: $expandedEditorOpen) {
            expandedComposerOverlay
        }
        .fileImporter(
            isPresented: $fileImporterOpen,
            allowedContentTypes: pickingImagesOnly ? [.image] : [.item],
            allowsMultipleSelection: true
        ) { result in
            switch result {
            case .success(let urls):
                guard !urls.isEmpty else { return }
                Task {
                    await handlePickedFiles(urls)
                }
            case .failure:
                break
            }
        }
    }

    private func handlePickedPhotos(_ items: [PhotosPickerItem]) async {
        let currentImages = state.attachmentItems.filter { $0.mediaType.hasPrefix("image/") }.count
        var remainingImages = max(Self.maxImageAttachments - currentImages, 0)
        var skippedForLimit = 0
        var oversizedCount = 0

        for (index, item) in items.enumerated() {
            if remainingImages <= 0 {
                skippedForLimit += 1
                continue
            }
            guard let data = try? await item.loadTransferable(type: Data.self), !data.isEmpty else {
                continue
            }
            if data.count > Self.maxAttachmentBytes {
                oversizedCount += 1
                continue
            }
            remainingImages -= 1
            let contentType = item.supportedContentTypes.first
            let ext = contentType?.preferredFilenameExtension ?? "jpg"
            let mime = contentType?.preferredMIMEType ?? "image/jpeg"
            let name = "photo-\(Int(Date().timeIntervalSince1970) % 100_000)-\(index + 1).\(ext)"
            if useCoreAttachments, let onUploadAttachmentData {
                if sessionKey == ComposerDraftSessionTransition.landingSessionKey {
                    pendingLandingMaterialization = true
                }
                onUploadAttachmentData(name, data, mime)
            } else {
                onPreviewAction(.addAttachment(name))
            }
        }
        if oversizedCount > 0 {
            appToast.show("部分图片超过 20MB 限制，已跳过")
        }
        if skippedForLimit > 0 {
            appToast.show("最多上传 \(Self.maxImageAttachments) 张图片")
        }
    }

    private func handlePickedFiles(_ urls: [URL]) async {
        let currentImages = state.attachmentItems.filter { $0.mediaType.hasPrefix("image/") }.count
        let currentFiles = state.attachmentItems.count - currentImages
        var remainingImages = max(Self.maxImageAttachments - currentImages, 0)
        var remainingFiles = max(Self.maxFileAttachments - currentFiles, 0)
        var skippedForLimit = 0
        var oversizedCount = 0

        for url in urls {
            let ext = url.pathExtension
            let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
            let isImage = mime.hasPrefix("image/")
            if isImage {
                if remainingImages <= 0 {
                    skippedForLimit += 1
                    continue
                }
                remainingImages -= 1
            } else {
                if remainingFiles <= 0 {
                    skippedForLimit += 1
                    continue
                }
                remainingFiles -= 1
            }
            let name = url.lastPathComponent
            let data: Data? = await Task.detached(priority: .userInitiated) {
                guard url.startAccessingSecurityScopedResource() else { return nil }
                defer { url.stopAccessingSecurityScopedResource() }
                return try? Data(contentsOf: url)
            }.value
            guard let data, !data.isEmpty else { continue }
            if data.count > Self.maxAttachmentBytes {
                oversizedCount += 1
                continue
            }
            if useCoreAttachments, let onUploadAttachmentData {
                if sessionKey == ComposerDraftSessionTransition.landingSessionKey {
                    pendingLandingMaterialization = true
                }
                onUploadAttachmentData(name, data, mime)
            } else {
                onPreviewAction(.addAttachment(name))
            }
        }
        if oversizedCount > 0 {
            appToast.show("部分文件超过 20MB 限制，已跳过")
        }
        if skippedForLimit > 0 {
            appToast.show("超出数量限制，部分附件未添加（图片最多 9 张，文件最多 4 个）")
        }
    }

    private var attachmentSheet: some View {
        VStack(spacing: 0) {
            composerSheetAction("照片与图片") {
                let currentImages = state.attachmentItems.filter { $0.mediaType.hasPrefix("image/") }.count
                if currentImages >= Self.maxImageAttachments {
                    appToast.show("最多上传 \(Self.maxImageAttachments) 张图片")
                } else {
                    pendingPicker = .photos
                }
                attachOpen = false
            }
            composerSheetAction("文件") {
                let currentFiles = state.attachmentItems.filter { !$0.mediaType.hasPrefix("image/") }.count
                if currentFiles >= Self.maxFileAttachments {
                    appToast.show("最多上传 \(Self.maxFileAttachments) 个文件")
                } else {
                    pickingImagesOnly = false
                    pendingPicker = .files
                }
                attachOpen = false
            }
            composerSheetAction("Skill") {
                attachOpen = false
                skillOpen = true
            }
        }
        .padding(.top, 16)
        .padding(.bottom, 12)
        .presentationDetents([.height(192)])
        .presentationDragIndicator(.visible)
    }

    private var modelSheet: some View {
        let count = max(modelCatalog.count, 1)
        let sheetHeight = min(max(CGFloat(count) * 48 + 124, 220), 420)
        return ComposerModelMenuSheetView(
            selectedModelId: $selectedModelId,
            reasoningEffort: $reasoningEffort,
            catalog: modelCatalog,
            onDismiss: { modelOpen = false }
        )
        .presentationDetents([.height(sheetHeight)])
        .presentationDragIndicator(.visible)
    }

    private var skillSheet: some View {
        let skills = skillPickerNames
        let atCapacity = state.selectedSkills.count >= Self.maxComposerSkills
        let sheetHeight = min(max(CGFloat(skills.count) * 66 + 76, 220), 420)
        return VStack(spacing: 12) {
            HStack {
                Text("选择 Skill")
                    .font(.headline)
                    .foregroundStyle(HarnessColors.primary)
                Spacer()
                Text("已选 \(state.selectedSkills.count)/\(Self.maxComposerSkills)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(HarnessColors.muted)
            }
            .padding(.horizontal, 20)
            ScrollView {
                VStack(spacing: 8) {
                    if skills.isEmpty {
                        Text("暂无可用 Skill").foregroundStyle(HarnessColors.muted)
                    }
                    ForEach(skills, id: \.self) { raw in
                        let name = raw.hasPrefix("/") ? String(raw.dropFirst()) : raw
                        let desc = useCoreAttachments ? "" : ComposerCatalogDefaults.skillDescription(for: name)
                        let selected = state.selectedSkills.contains(name)
                        let enabled = selected || !atCapacity
                        Button {
                            if selected {
                                onPreviewAction(.removeSkill(name))
                            } else if !atCapacity {
                                onPreviewAction(.addSkill(name))
                            }
                        } label: {
                            HStack(spacing: 12) {
                                Text("#")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(selected ? HarnessColors.primary : HarnessColors.secondary)
                                    .frame(width: 30, height: 30)
                                    .background(selected ? HarnessColors.surface : HarnessColors.subtle)
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(name)
                                        .font(.subheadline.weight(.medium))
                                        .foregroundStyle(HarnessColors.primary)
                                    if !desc.isEmpty {
                                        Text(desc)
                                            .font(.caption)
                                            .foregroundStyle(HarnessColors.muted)
                                            .lineLimit(1)
                                    }
                                }
                                Spacer()
                                if selected {
                                    Image(systemName: "checkmark")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(HarnessColors.primary)
                                }
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(selected ? HarnessColors.subtle : HarnessColors.surface)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(selected ? HarnessColors.primary.opacity(0.45) : HarnessColors.composerBorder, lineWidth: 1)
                            )
                            .opacity(enabled ? 1.0 : 0.48)
                        }
                        .buttonStyle(.plain)
                        .disabled(!enabled)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 12)
            }
        }
        .padding(.top, 24)
        .presentationDetents([.height(sheetHeight)])
        .presentationDragIndicator(.visible)
    }

    private func composerSheetAction(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title)
                    .font(.body)
                    .foregroundStyle(HarnessColors.primary)
                Spacer()
            }
            .frame(minHeight: 50, alignment: .leading)
            .padding(.horizontal, 16)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func clarificationPanel(_ clar: ClarificationFixture) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 8) {
                Text(clar.question)
                    .font(.system(size: 15))
                    .foregroundStyle(HarnessColors.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("取消") { onPreviewAction(.cancelRun) }
                    .font(.system(size: 13))
                    .foregroundStyle(HarnessColors.muted)
            }
            if !clar.options.isEmpty {
                HStack(spacing: 8) {
                    ForEach(clar.options, id: \.self) { opt in
                        Button(opt) { onPreviewAction(.submitClarification(opt)) }
                            .font(.system(size: 13))
                            .buttonStyle(.bordered)
                            .disabled(state.submitting)
                    }
                }
            }
            if clar.allowFreeText {
                HStack(spacing: 8) {
                    TextField("其他…", text: $clarificationAnswer)
                        .font(.system(size: 14))
                        .textFieldStyle(.roundedBorder)
                    Button("提交") { onPreviewAction(.submitClarification(clarificationAnswer)) }
                        .font(.system(size: 14))
                        .foregroundStyle(HarnessColors.link)
                        .disabled(clarificationAnswer.trimmingCharacters(in: .whitespaces).isEmpty || state.submitting)
                }
            }
        }
    }

    @ViewBuilder
    private func toolApprovalPanel(_ fixture: ToolApprovalFixture) -> some View {
        ToolApprovalPanelContent(fixture: fixture, submitting: state.submitting, onPreviewAction: onPreviewAction)
    }

    private var composerBubbleShell: some View {
        VStack(alignment: .leading, spacing: 8) {
            if state.mode == "clarification", let clar = state.clarification {
                clarificationPanel(clar)
            } else if state.mode == "hitl", let approval = state.toolApproval {
                toolApprovalPanel(approval)
            } else {
                if !state.followUps.isEmpty {
                    FollowUpQueuePanelView(items: state.followUps,
                        onSend: { onPreviewAction(.sendFollowUp(id: $0)) },
                        onDismiss: { onPreviewAction(.dismissFollowUp(id: $0)) })
                }
                ForEach(state.attachmentItems.filter { $0.status == "failed" }) { item in
                    Button("重试上传 · " + item.fileName) { onPreviewAction(.retryAttachment(item.id)) }
                        .lineLimit(1)
                }
                ComposerSkillChipsView(
                    skills: state.selectedSkills,
                    onRemove: { skill in onPreviewAction(.removeSkill(skill)) }
                )
                ComposerAttachmentStripView(
                    items: state.attachmentItems,
                    onRemove: { fileId in onPreviewAction(.removeAttachment(fileId)) }
                )
                composerInputRow
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(HarnessColors.surface)
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(HarnessColors.composerBorder, lineWidth: 1)
        )
    }

    private func handleLongPastedText(_ text: String) {
        let currentImages = state.attachmentItems.filter { $0.mediaType.hasPrefix("image/") }.count
        let currentFiles = state.attachmentItems.count - currentImages
        if currentFiles >= Self.maxFileAttachments {
            appToast.show("超出数量限制，文件最多 \(Self.maxFileAttachments) 个")
            return
        }
        guard let data = text.data(using: .utf8), !data.isEmpty else { return }
        if data.count > Self.maxAttachmentBytes {
            appToast.show("粘贴文本超过 20MB 限制，无法转为文件")
            return
        }
        let fileName = ComposerPasteHelper.nextPastedTextFileName(
            existingNames: state.attachmentItems.map(\.fileName)
        )
        if useCoreAttachments, let onUploadAttachmentData {
            if sessionKey == ComposerDraftSessionTransition.landingSessionKey {
                pendingLandingMaterialization = true
            }
            onUploadAttachmentData(fileName, data, "text/plain")
        } else {
            onPreviewAction(.addAttachment(fileName))
        }
        appToast.show("已将超长文本转为 \(fileName)")
    }

    @State private var sending = false

    private func submitCurrentDraft(closeExpanded: Bool = false) {
        if state.attachmentItems.contains(where: { $0.status == "uploading" }) {
            appToast.show("附件上传中，请稍候再发送")
            return
        }
        if let onSendComposerText {
            let model = modelCatalog.first { $0.id == selectedModelId }
            let effort = model?.reasoningOptions.contains(reasoningEffort) == true ? reasoningEffort : nil
            let sentText = draft
            let sentKey = sessionKey
            sending = true
            onSendComposerText(sentText, model?.id, effort, state.selectedSkills) { accepted in
                sending = false
                guard accepted else { return }
                if draftsBySession[sentKey] == sentText {
                    draftsBySession.removeValue(forKey: sentKey)
                }
                guard activeDraftKey == sentKey, draft == sentText else { return }
                draft = ""
                if closeExpanded { expandedEditorOpen = false }
            }
        } else {
            onPreviewAction(
                .sendComposerText(
                    text: draft,
                    modelId: selectedModelId,
                    reasoningEffort: reasoningEffort,
                    skillNames: state.selectedSkills
                )
            )
            draft = ""
            if !sessionKey.isEmpty { draftsBySession.removeValue(forKey: sessionKey) }
            if closeExpanded { expandedEditorOpen = false }
        }
    }

    private var composerPlaceholder: String {
        let running = state.submitting || state.composerTextMode == "steer"
        if running { return "输入后续消息…" }
        switch state.composerTextMode {
        case "clarification": return "回答确认问题以继续……"
        case "disabled": return "正在取消当前任务……"
        default: return "描述你想完成的任务……"
        }
    }

    private var stopWhileTyping: some View {
        Button { onPreviewAction(.stopRun) } label: {
            RoundedRectangle(cornerRadius: 3).frame(width: 12, height: 12)
                .frame(width: HarnessLayout.composerSendSize, height: HarnessLayout.composerSendSize)
        }.accessibilityLabel("停止当前任务")
    }

    private var expandedComposerOverlay: some View {
        let running = state.submitting || state.composerTextMode == "steer"
        let enabled = state.composerTextMode != "disabled" && state.mode != "hitl" && composerBlock == .none
        let stopOnly = running && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let canSend = enabled && !sending && state.canSubmitText(draft)
        return NavigationStack {
            VStack(spacing: 0) {
                HStack {
                    Text("编辑内容")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(HarnessColors.primary)
                    Spacer()
                    Button {
                        expandedEditorOpen = false
                    } label: {
                        HarnessSymbol.image("arrow.down.right.and.arrow.up.left", size: 15)
                            .foregroundStyle(HarnessColors.secondary)
                            .frame(width: 34, height: 34)
                            .background(HarnessColors.subtle)
                            .clipShape(Circle())
                    }
                    .accessibilityLabel("收起输入框")
                    .buttonStyle(HarnessPressScaleButtonStyle())
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                Divider().overlay(HarnessColors.border)

                ComposerTextEditorView(
                    text: $draft,
                    placeholder: composerPlaceholder,
                    isEnabled: enabled,
                    maxHeight: nil,
                    placeholderColor: UIColor(HarnessColors.muted),
                    textColor: UIColor(HarnessColors.primary),
                    tintColor: UIColor(HarnessColors.primary),
                    onLineCountChange: { _ in },
                    onLongPasteText: { pasted in
                        handleLongPastedText(pasted)
                    }
                )
                .padding(.horizontal, 12)
                .padding(.top, 8)
                .frame(maxWidth: .infinity, maxHeight: .infinity)

                ComposerAttachmentStripView(
                    items: state.attachmentItems,
                    onRemove: { fileId in onPreviewAction(.removeAttachment(fileId)) }
                )
                .padding(.horizontal, 12)

                Divider().overlay(HarnessColors.border)
                HStack(spacing: 12) {
                    if state.composerTextMode != "clarification" {
                        Button {
                            modelOpen = !modelCatalog.isEmpty
                        } label: {
                            HStack(spacing: 3) {
                                Text(modelChipLabel)
                                    .font(.system(size: 13))
                                    .foregroundStyle(HarnessColors.secondary)
                                    .lineLimit(1)
                                HarnessSymbol.image("chevron.down", size: 11)
                                    .foregroundStyle(HarnessColors.muted)
                            }
                            .frame(minHeight: 34)
                        }
                        .buttonStyle(HarnessPressScaleButtonStyle())
                        .disabled(!enabled)
                    }
                    Spacer()
                    if running && !stopOnly { stopWhileTyping }
                    Button {
                        if stopOnly {
                            onPreviewAction(.stopRun)
                        } else if canSend {
                            submitCurrentDraft(closeExpanded: true)
                        }
                    } label: {
                        let canPress = enabled && (stopOnly || canSend)
                        let iconColor = canPress ? HarnessColors.primaryForeground : HarnessColors.muted
                        Group {
                            if stopOnly {
                                RoundedRectangle(cornerRadius: 3)
                                    .fill(iconColor)
                                    .frame(width: 12, height: 12)
                            } else {
                                HarnessSymbol.image("arrow.up", size: 16)
                                    .foregroundStyle(iconColor)
                            }
                        }
                        .frame(width: HarnessLayout.composerSendSize, height: HarnessLayout.composerSendSize)
                        .background(canPress ? HarnessColors.primary : HarnessColors.subtle)
                        .clipShape(Circle())
                    }
                    .buttonStyle(HarnessPressScaleButtonStyle())
                    .disabled(!(enabled && (stopOnly || canSend)))
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
            }
            .background(HarnessColors.surface.ignoresSafeArea())
        }
    }

    private var composerInputRow: some View {
        let running = state.submitting || state.composerTextMode == "steer"
        let enabled = state.composerTextMode != "disabled" && state.mode != "hitl" && composerBlock == .none
        let showModel = state.composerTextMode != "clarification"
        let stopOnly = running && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let canSend = enabled && !sending && state.canSubmitText(draft)
        let canPressSend = enabled && (stopOnly || canSend)
        let placeholder: String = {
            if running { return "输入后续消息…" }
            switch state.composerTextMode {
            case "clarification": return "回答确认问题以继续……"
            case "disabled": return "正在取消当前任务……"
            default: return "描述你想完成的任务……"
            }
        }()
        return VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .topTrailing) {
                ComposerTextEditorView(
                    text: $draft,
                    placeholder: placeholder,
                    isEnabled: enabled,
                    maxHeight: HarnessLayout.composerMaxInputHeight,
                    placeholderColor: UIColor(HarnessColors.muted),
                    textColor: UIColor(HarnessColors.primary),
                    tintColor: UIColor(HarnessColors.primary),
                    onLineCountChange: { lines in
                        measuredLineCount = lines
                    },
                    onLongPasteText: { pasted in
                        handleLongPastedText(pasted)
                    }
                )
                .padding(.trailing, measuredLineCount >= 3 && enabled ? 32 : 0)

                if measuredLineCount >= 3 && enabled {
                    Button {
                        expandedEditorOpen = true
                    } label: {
                        HarnessSymbol.image("arrow.up.left.and.arrow.down.right", size: 13)
                            .foregroundStyle(HarnessColors.secondary)
                            .frame(width: 28, height: 28)
                            .background(HarnessColors.subtle.opacity(0.9))
                            .clipShape(Circle())
                    }
                    .accessibilityLabel("展开输入框")
                    .buttonStyle(HarnessPressScaleButtonStyle())
                    .padding(.top, 2)
                }
            }
            HStack(alignment: .center, spacing: 8) {
                Button {
                    attachOpen = true
                } label: {
                    HarnessSymbol.image("plus", size: 18)
                        .foregroundStyle(HarnessColors.primary)
                        .frame(width: 34, height: 34)
                        .contentShape(Rectangle())
                }
                .buttonStyle(HarnessPressScaleButtonStyle())
                .disabled(!enabled)

                Spacer(minLength: 0)

                if showModel {
                    Button {
                        modelOpen = !modelCatalog.isEmpty
                    } label: {
                        HStack(spacing: 3) {
                            Text(modelChipLabel)
                                .font(.system(size: 13))
                                .foregroundStyle(HarnessColors.secondary)
                                .lineLimit(1)
                            HarnessSymbol.image("chevron.down", size: 11)
                                .foregroundStyle(HarnessColors.muted)
                        }
                        .frame(minHeight: 34)
                        .padding(.horizontal, 4)
                    }
                    .buttonStyle(HarnessPressScaleButtonStyle())
                    .disabled(!enabled)
                }

                if running && !stopOnly { stopWhileTyping }
                Button {
                    if stopOnly {
                        onPreviewAction(.stopRun)
                    } else if canSend {
                        submitCurrentDraft()
                    }
                } label: {
                    Group {
                        let iconColor = canPressSend ? HarnessColors.primaryForeground : HarnessColors.muted
                        if stopOnly {
                            RoundedRectangle(cornerRadius: 3)
                                .fill(iconColor)
                                .frame(width: 12, height: 12)
                        } else {
                            HarnessSymbol.image("arrow.up", size: 16)
                                .foregroundStyle(iconColor)
                        }
                    }
                    .frame(width: HarnessLayout.composerSendSize, height: HarnessLayout.composerSendSize)
                    .background(canPressSend ? HarnessColors.primary : HarnessColors.subtle)
                    .clipShape(Circle())
                }
                .accessibilityLabel(running ? (stopOnly ? "停止当前任务" : "追加消息") : "发送任务")
                .buttonStyle(HarnessPressScaleButtonStyle())
                .disabled(!canPressSend)
            }
        }
    }
}

private struct ToolApprovalPanelContent: View {
    let fixture: ToolApprovalFixture
    let submitting: Bool
    let onPreviewAction: (PreviewUiAction) -> Void
    @State private var expandedItemId: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(fixture.title).font(.headline)
                Spacer()
                Button("取消运行") { onPreviewAction(.cancelRun) }
                    .font(.caption)
            }
            ForEach(fixture.items) { item in
                let expanded = expandedItemId == item.itemId
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(item.toolName).font(.caption).foregroundStyle(HarnessColors.muted)
                        Spacer()
                        Button(expanded ? "收起" : "展开") { expandedItemId = expanded ? nil : item.itemId }
                            .font(.caption)
                    }
                    if expanded {
                        Text(item.command).font(.body.monospaced())
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
                .background(HarnessColors.subtle)
                .clipShape(RoundedRectangle(cornerRadius: HarnessLayout.panelRadius))
            }
            if let note = fixture.sandboxNote {
                Text(note).font(.caption2).foregroundStyle(HarnessColors.muted)
            }
            HStack {
                Button("拒绝") { onPreviewAction(.rejectTools) }
                    .frame(maxWidth: .infinity)
                    .disabled(submitting)
                Button("批准执行") { onPreviewAction(.approveTools) }
                    .frame(maxWidth: .infinity)
                    .buttonStyle(.borderedProminent)
                    .disabled(submitting)
            }
        }
        .padding(12)
        .overlay(RoundedRectangle(cornerRadius: HarnessLayout.bubbleRadius).stroke(HarnessColors.composerBorder))
    }
}

struct ComposerBlockBannerView: View {
    let kind: PreviewComposerBlockKind
    var onLoginClick: () -> Void = {}

    var body: some View {
        if kind == .none { EmptyView() }
        else {
            HStack(alignment: .top, spacing: 8) {
                if kind != .loginRequired {
                    Image(systemName: "info.circle")
                        .foregroundStyle(HarnessColors.secondary)
                }
                Text(message)
                    .font(.caption)
                    .foregroundStyle(HarnessColors.primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if kind == .loginRequired {
                    Button("去登录", action: onLoginClick)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(HarnessColors.link)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(HarnessColors.subtle)
            .clipShape(RoundedRectangle(cornerRadius: HarnessLayout.controlRadius, style: .continuous))
        }
    }

    private var message: String {
        switch kind {
        case .none: return ""
        case .loginRequired: return "登录后即可开始对话"
        case .transcriptIncompatible: return "当前会话与所选模型不兼容，请新建会话或更换模型。"
        }
    }
}
