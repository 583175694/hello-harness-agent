import SwiftUI

// Gate A: 来源在 activity 内 relatedSources / WorkbenchSourceCard；文件经 deliverableFiles + previewMarkdown。

struct WorkbenchSheetView: View {
    var previewReduceMotion: Bool = false
    @Environment(\.accessibilityReduceMotion) private var accessibilityReduceMotion
    let visible: Bool
    let state: WorkbenchState

    private var reduceMotion: Bool { previewReduceMotion || accessibilityReduceMotion }
    let onDismiss: () -> Void
    @State private var presentProgress: CGFloat = 0
    var onOpenReportReader: (() -> Void)? = nil
    var onOpenArtifactReader: ((WorkbenchDeliverableFile) -> Void)? = nil
    var onOpenFilePreview: ((String, String) -> Void)? = nil
    var onRestoreArtifactVersion: ((String, String) -> Void)? = nil
    var onBeginArtifactRevision: ((String) -> Void)? = nil
    var onDownloadDeliverable: ((WorkbenchDeliverableFile) -> Void)? = nil
    var initialFocusedToolId: String? = nil
    var sessionKey: String = ""
    var externalFollowMode: String? = nil
    @State private var detentIndex: Int
    @State private var activeTab: String
    @State private var passageCard: WorkbenchSourceCard?
    @State private var restoreConfirm: AppConfirmRequest?

    init(
        previewReduceMotion: Bool = false,
        visible: Bool = true,
        state: WorkbenchState,
        onDismiss: @escaping () -> Void,
        onOpenReportReader: (() -> Void)? = nil,
        onOpenArtifactReader: ((WorkbenchDeliverableFile) -> Void)? = nil,
        onOpenFilePreview: ((String, String) -> Void)? = nil,
        onRestoreArtifactVersion: ((String, String) -> Void)? = nil,
        onBeginArtifactRevision: ((String) -> Void)? = nil,
        onDownloadDeliverable: ((WorkbenchDeliverableFile) -> Void)? = nil,
        initialFocusedToolId: String? = nil,
        sessionKey: String = "",
        externalFollowMode: String? = nil
    ) {
        self.previewReduceMotion = previewReduceMotion
        self.visible = visible
        self.state = state
        self.initialFocusedToolId = initialFocusedToolId
        self.sessionKey = sessionKey
        self.externalFollowMode = externalFollowMode
        self.onDismiss = onDismiss
        self.onOpenReportReader = onOpenReportReader
        self.onOpenArtifactReader = onOpenArtifactReader
        self.onOpenFilePreview = onOpenFilePreview
        self.onRestoreArtifactVersion = onRestoreArtifactVersion
        self.onBeginArtifactRevision = onBeginArtifactRevision
        self.onDownloadDeliverable = onDownloadDeliverable
        _detentIndex = State(initialValue: state.resolvedInitialDetent)
        _activeTab = State(initialValue: WorkbenchTabResolver.coerceActiveTab(state: state, requested: state.initialView))
        _presentProgress = State(initialValue: visible ? 1 : 0)
    }

    private let detents: [CGFloat] = [0.44, 0.72, 0.90]

    var body: some View {
        Group {
        if presentProgress <= 0.01 && !visible {
            Color.clear
        } else {
        GeometryReader { geo in
            let bottomInset = geo.safeAreaInsets.bottom
            let totalHeightFromSafeTop = geo.size.height + bottomInset
            let maxSheetHeight = max(totalHeightFromSafeTop - 12, 0)
            let sheetHeight = min(totalHeightFromSafeTop * detents[detentIndex], maxSheetHeight)
            ZStack(alignment: .bottom) {
                Color.black
                    .opacity((reduceMotion ? 0.5 : 0.35) * Double(presentProgress))
                    .ignoresSafeArea()
                    .onTapGesture(perform: onDismiss)
                VStack(spacing: 0) {
                    VStack(spacing: 0) {
                        Capsule()
                            .fill(HarnessColors.border)
                            .frame(width: 36, height: 4)
                            .padding(.top, 8)
                            .onTapGesture { detentIndex = (detentIndex + 1) % detents.count }
                        HStack {
                            Text("工作台")
                                .font(.headline)
                                .foregroundStyle(HarnessColors.primary)
                            Spacer()
                            Button("关闭", action: onDismiss)
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(HarnessColors.secondary)
                                .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                    }
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 20)
                            .onEnded { value in
                                let dy = value.translation.height
                                if dy < -48 {
                                    detentIndex = min(detentIndex + 1, detents.count - 1)
                                } else if dy > 140 || (detentIndex == 0 && dy > 48) {
                                    onDismiss()
                                } else if dy > 48 {
                                    detentIndex = max(detentIndex - 1, 0)
                                }
                            }
                    )
                    tabBar
                    tabBody(bottomInset: bottomInset)
                        .frame(maxHeight: .infinity)
                }
                .frame(height: max(sheetHeight, 0))
                .frame(maxWidth: .infinity)
                .background(HarnessColors.surface)
                .clipShape(
                    UnevenRoundedRectangle(
                        topLeadingRadius: 20,
                        bottomLeadingRadius: 0,
                        bottomTrailingRadius: 0,
                        topTrailingRadius: 20,
                        style: .continuous
                    )
                )
                .offset(y: (1 - presentProgress) * sheetHeight)
                .opacity(Double(presentProgress))
            }
            .ignoresSafeArea(edges: .bottom)
        }
        }
    }
        .onAppear {
            animatePresent(to: visible)
        }
        .onChange(of: visible) { _, open in
            animatePresent(to: open)
        }
        .onChange(of: initialFocusedToolId) { _, newId in
            if newId != nil { activeTab = "activity" }
        }
        .onChange(of: state.initialView) { _, view in
            activeTab = WorkbenchTabResolver.coerceActiveTab(state: state, requested: view.isEmpty ? "activity" : view)
        }
        .sheet(item: $passageCard) { card in
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        if let heading = card.passageHeading {
                            Text(heading).font(.caption).foregroundStyle(HarnessColors.muted)
                        }
                        Text(card.passageBody ?? "").font(.body)
                    }
                    .padding()
                }
                .navigationTitle(card.title)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("关闭") { passageCard = nil }
                    }
                }
            }
            .presentationDetents([.medium])
        }
        .appConfirmDialog($restoreConfirm)
    }

    private func animatePresent(to open: Bool) {
        let duration = reduceMotion ? 0.0 : 0.28
        if reduceMotion {
            presentProgress = open ? 1 : 0
            return
        }
        withAnimation(.easeOut(duration: duration)) {
            presentProgress = open ? 1 : 0
        }
    }

    private var tabBar: some View {
        let tabs = WorkbenchTabResolver.visibleTabs(state: state)
        return HarnessSlidingSegmentedControl(
            options: tabs,
            selection: $activeTab,
            label: WorkbenchTabResolver.tabLabel
        )
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }

    private func resolvedDeliverableFiles() -> [WorkbenchDeliverableFile] {
        if !state.deliverableFiles.isEmpty { return state.deliverableFiles }
        return state.artifactVersions.map { ver in
            WorkbenchDeliverableFile(
                id: ver.id,
                fileName: ver.label,
                subtitle: ver.selected ? "当前版本" : "",
                artifactId: ver.id,
                versionNumber: ver.versionNumber,
                isCurrent: ver.selected
            )
        }
    }

    @ViewBuilder
    private func tabBody(bottomInset: CGFloat) -> some View {
        if activeTab == "artifact" {
            let files = resolvedDeliverableFiles()
            if files.isEmpty {
                WorkbenchTabEmptyStateView(
                    title: "暂无文件",
                    message: "运行完成后，报告与导出文件会显示在这里。"
                )
            } else {
                ScrollView {
                    WorkbenchFilesView(
                        files: files,
                        onDownload: onDownloadDeliverable,
                        onPreview: { file in
                            if !file.artifactId.isEmpty || !file.fileId.isEmpty {
                                onOpenArtifactReader?(file)
                            } else if let md = file.previewMarkdown, !md.isEmpty {
                                onOpenFilePreview?(file.fileName, md)
                            }
                        }
                    )
                    .padding(.top, 8)
                    .padding(.bottom, max(bottomInset, 16))
                }
            }
        } else {
            WorkbenchActivityFollowView(
                state: state,
                initialStepId: initialFocusedToolId,
                bottomSafeArea: bottomInset,
                sessionKey: sessionKey,
                externalFollowMode: externalFollowMode
            )
        }
    }
}

// MARK: - Activity follow（步骤条 + 工具详情，对齐 Android / Web）

struct WorkbenchActivityFollowView: View {
    let state: WorkbenchState
    var initialStepId: String? = nil
    var bottomSafeArea: CGFloat = 0
    var sessionKey: String = ""
    var externalFollowMode: String? = nil
    @State private var stepIndex: Int = 0
    @State private var followMode: String = "auto"

    var body: some View {
        let executions = state.toolExecutions
        if executions.isEmpty {
            WorkbenchTabEmptyStateView(
                title: "暂无过程记录",
                message: "助手的检索、读取与命令执行会显示在这里。"
            )
        } else {
            let idx = min(max(stepIndex, 0), executions.count - 1)
            let tool = executions[idx]
            let sources = relatedSources(for: tool)
            let isRunning = executions.contains { $0.status == "running" }
            let behindLatest = idx < executions.count - 1
            let showResumeAutoFollow = followMode == "pinned" && (behindLatest || isRunning)
            VStack(spacing: 0) {
                ZStack(alignment: .bottom) {
                    ScrollView {
                        ToolExecutionDetailView(tool: tool, sources: sources)
                            .padding(16)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    if showResumeAutoFollow {
                        Button {
                            followMode = "auto"
                            stepIndex = max(executions.count - 1, 0)
                        } label: {
                            Text("回到最新")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(HarnessColors.primary)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 6)
                                .background(HarnessColors.surface)
                                .clipShape(Capsule())
                                .overlay(Capsule().stroke(HarnessColors.composerBorder, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .padding(.bottom, 10)
                    }
                }
                Divider().overlay(HarnessColors.composerBorder)
                WorkbenchStepFooterView(
                    stepIndex: idx,
                    stepCount: executions.count,
                    bottomSafeArea: bottomSafeArea,
                    onStepIndexChange: { nextIdx in
                        stepIndex = nextIdx
                        followMode = "pinned"
                    }
                )
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .onAppear {
                followMode = externalFollowMode ?? "auto"
                stepIndex = resolvedStepIndex(in: executions)
            }
            .onChange(of: sessionKey) { _, _ in
                followMode = externalFollowMode ?? "auto"
                stepIndex = resolvedStepIndex(in: executions)
            }
            .onChange(of: externalFollowMode) { _, mode in
                if let mode, !mode.isEmpty {
                    followMode = mode
                }
            }
            .onChange(of: initialStepId) { _, newId in
                if newId != nil {
                    followMode = "pinned"
                }
                stepIndex = resolvedStepIndex(in: executions)
            }
            .onChange(of: executions.count) { _, newCount in
                if followMode == "auto", newCount > 0 {
                    stepIndex = newCount - 1
                }
            }
        }
    }

    private func resolvedStepIndex(in executions: [WorkbenchToolExecution]) -> Int {
        if let initialStepId, let found = executions.firstIndex(where: { $0.id == initialStepId }) {
            return found
        }
        if let running = executions.lastIndex(where: { $0.status == "running" }) {
            return running
        }
        return max(executions.count - 1, 0)
    }

    private func relatedSources(for tool: WorkbenchToolExecution) -> [WorkbenchSourceCard] {
        if !tool.linkedSourceIndexes.isEmpty {
            return tool.linkedSourceIndexes.compactMap { state.sources[safe: $0] }
        }
        if tool.toolName == "web_search" || tool.toolName == "web_fetch" {
            return state.sources
        }
        return []
    }
}

private struct ToolExecutionDetailView: View {
    let tool: WorkbenchToolExecution
    let sources: [WorkbenchSourceCard]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(tool.title.isEmpty ? tool.toolName : tool.title).font(.headline)
                Spacer()
                if let elapsed = tool.elapsed {
                    Text(elapsed).font(.caption).foregroundStyle(HarnessColors.muted)
                }
            }
            Text(tool.toolName)
                .font(.caption)
                .foregroundStyle(HarnessColors.muted)
            let trimmedTitle = tool.title.trimmingCharacters(in: .whitespacesAndNewlines)
            let trimmedInput = tool.inputSummary.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedInput.isEmpty && trimmedInput != trimmedTitle {
                Text("输入")
                    .font(.caption2)
                    .foregroundStyle(HarnessColors.muted)
                    .padding(.top, 4)
                Text(tool.inputSummary)
                    .font(.body)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(HarnessColors.subtle)
                    .clipShape(RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous))
            }
            let trimmedBash = tool.bashOutput?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let bodyText: String = {
                if !trimmedBash.isEmpty { return trimmedBash }
                if let out = tool.outputSummary, !out.isEmpty { return out }
                if let d = tool.detail, !d.isEmpty { return d }
                return "执行中，结果尚未生成"
            }()
            if tool.toolName == "bash" || tool.bashOutput != nil {
                Text(bodyText)
                    .font(.caption.monospaced())
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(HarnessColors.subtle)
                    .clipShape(RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous))
                    .padding(.top, 4)
            } else {
                Text("结果")
                    .font(.caption2)
                    .foregroundStyle(HarnessColors.muted)
                    .padding(.top, 4)
                Text(bodyText)
                    .font(.body)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(HarnessColors.subtle)
                    .clipShape(RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous))
            }
            if !sources.isEmpty {
                Text("关联来源").font(.caption2).foregroundStyle(HarnessColors.muted)
                ForEach(sources) { card in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(card.title).font(.subheadline.weight(.medium))
                        Text(card.url).font(.caption).foregroundStyle(HarnessColors.link)
                        if !card.snippet.isEmpty {
                            Text(card.snippet).font(.caption).foregroundStyle(HarnessColors.muted)
                        }
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .overlay(
                        RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous)
                            .stroke(HarnessColors.composerBorder, lineWidth: 1)
                    )
                }
            }
        }
    }
}

private struct WorkbenchStepFooterView: View {
    let stepIndex: Int
    let stepCount: Int
    var bottomSafeArea: CGFloat = 0
    let onStepIndexChange: (Int) -> Void

    var body: some View {
        let maxIndex = max(stepCount - 1, 0)
        VStack(alignment: .leading, spacing: 6) {
            Text("步骤 \(stepIndex + 1) / \(stepCount)")
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(HarnessColors.muted)
            HStack(spacing: HarnessLayout.workbenchStepFooterContentGap) {
                WorkbenchStepNavButton(
                    systemName: "chevron.left",
                    accessibilityLabel: "上一步",
                    enabled: stepIndex > 0,
                    action: { onStepIndexChange(max(stepIndex - 1, 0)) }
                )
                WorkbenchStepSlider(
                    stepIndex: stepIndex,
                    stepCount: stepCount,
                    onStepIndexChange: onStepIndexChange
                )
                .accessibilityLabel("步骤 \(stepIndex + 1)，共 \(stepCount)")
                WorkbenchStepNavButton(
                    systemName: "chevron.right",
                    accessibilityLabel: "下一步",
                    enabled: stepIndex < maxIndex,
                    action: { onStepIndexChange(min(stepIndex + 1, maxIndex)) }
                )
            }
        }
        .padding(.top, 10)
        .padding(.horizontal, HarnessLayout.workbenchStepFooterHorizontalPadding)
        .padding(.bottom, max(bottomSafeArea, HarnessLayout.workbenchStepFooterBottomPadding))
        .background(HarnessColors.surface)
    }
}

/// 对齐 Web `.ui-slider`：细轨道 + 描边圆拇指，无系统刻度/竖线。
private struct WorkbenchStepSlider: View {
    let stepIndex: Int
    let stepCount: Int
    let onStepIndexChange: (Int) -> Void

    private let trackHeight: CGFloat = 4
    private let thumbSize: CGFloat = 14
    private let thumbBorder: CGFloat = 1.5

    var body: some View {
        let maxIndex = max(stepCount - 1, 0)
        let fraction = maxIndex > 0 ? CGFloat(stepIndex) / CGFloat(maxIndex) : 0
        GeometryReader { geo in
            let width = geo.size.width
            let thumbRadius = thumbSize / 2
            let trackWidth = max(width - thumbSize, 0)
            let thumbX = thumbRadius + trackWidth * fraction
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(HarnessColors.composerBorder)
                    .frame(height: trackHeight)
                    .padding(.horizontal, thumbRadius)
                Capsule()
                    .fill(HarnessColors.primary)
                    .frame(width: max(thumbX - thumbRadius, 0), height: trackHeight)
                    .padding(.leading, thumbRadius)
                Circle()
                    .fill(HarnessColors.surface)
                    .overlay(
                        Circle().stroke(HarnessColors.primary, lineWidth: thumbBorder)
                    )
                    .frame(width: thumbSize, height: thumbSize)
                    .position(x: thumbX, y: geo.size.height / 2)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        let inner = max(width - thumbSize, 1)
                        let f = min(max((value.location.x - thumbRadius) / inner, 0), 1)
                        let next = Int((f * CGFloat(maxIndex)).rounded())
                        onStepIndexChange(min(max(next, 0), maxIndex))
                    }
            )
        }
        .frame(height: 22)
    }
}

private struct WorkbenchStepNavButton: View {
    let systemName: String
    let accessibilityLabel: String
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 18, weight: .semibold))
                .frame(width: HarnessLayout.iconToolbarSize, height: HarnessLayout.iconToolbarSize)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.38)
        .accessibilityLabel(accessibilityLabel)
    }
}

struct WorkbenchSourcesListView: View {
    let state: WorkbenchState
    let onOpenPassage: (WorkbenchSourceCard) -> Void

    var body: some View {
        if state.sources.isEmpty {
            WorkbenchTabEmptyStateView(
                title: state.sourcesRetrievalOnly ? "检索进行中" : "暂无来源",
                message: state.sourcesRetrievalOnly
                    ? "网页检索完成后，引用来源会显示在这里。"
                    : "助手引用的网页与段落会汇总在此。"
            )
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text("共 \(state.sources.count) 个来源")
                        .font(.caption)
                        .foregroundStyle(HarnessColors.muted)
                    ForEach(state.sources) { card in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(card.title).font(.subheadline.weight(.medium))
                            Text(card.url).font(.caption).foregroundStyle(HarnessColors.link)
                            if !card.snippet.isEmpty {
                                Text(card.snippet).font(.caption).foregroundStyle(HarnessColors.muted)
                            }
                            if let body = card.passageBody, !body.isEmpty {
                                Button("查看引用段落") { onOpenPassage(card) }
                                    .font(.caption)
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .overlay(
                            RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous)
                                .stroke(HarnessColors.composerBorder, lineWidth: 1)
                        )
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
        }
    }
}

struct WorkbenchReportTabView: View {
    let state: WorkbenchState
    let onOpenFullScreen: () -> Void

    var body: some View {
        let md = state.reportMarkdown?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if md.isEmpty {
            WorkbenchTabEmptyStateView(title: "暂无报告", message: "Run 生成报告后会显示在这里。")
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("报告预览").font(.caption).foregroundStyle(HarnessColors.muted)
                    ChatMarkdownView(markdown: md, compact: true)
                    Button("全屏阅读", action: onOpenFullScreen)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
        }
    }
}

struct WorkbenchFilesView: View {
    let files: [WorkbenchDeliverableFile]
    var onDownload: ((WorkbenchDeliverableFile) -> Void)? = nil
    let onPreview: (WorkbenchDeliverableFile) -> Void

    var body: some View {
        if files.isEmpty {
            WorkbenchTabEmptyStateView(
                title: "暂无文件",
                message: "运行完成后，报告与导出文件会显示在这里。"
            )
        } else {
        VStack(spacing: 10) {
            ForEach(files) { file in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(file.fileName).font(.body)
                        if !file.subtitle.isEmpty {
                            Text(file.subtitle).font(.caption).foregroundStyle(HarnessColors.muted)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture { onPreview(file) }
                    if let onDownload {
                        Button("下载") { onDownload(file) }
                            .font(.caption.weight(.medium))
                            .foregroundStyle(HarnessColors.secondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(HarnessColors.subtle)
                            .clipShape(Capsule())
                            .buttonStyle(.plain)
                    }
                    Button {
                        onPreview(file)
                    } label: {
                        Image(systemName: "eye")
                            .font(.subheadline)
                            .foregroundStyle(HarnessColors.primary)
                            .frame(width: 30, height: 30)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("预览 \(file.fileName)")
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .overlay(
                    RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous)
                        .stroke(HarnessColors.composerBorder, lineWidth: 1)
                )
            }
        }
        .padding(.horizontal, 16)
        }
    }
}

struct WorkbenchTabEmptyStateView: View {
    let title: String
    let message: String

    var body: some View {
        VStack(spacing: 8) {
            Text(title).font(.body.weight(.medium))
            Text(message)
                .font(.caption)
                .foregroundStyle(HarnessColors.muted)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.horizontal, 16)
        .padding(.vertical, 48)
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}

/// Gate A Snapshot：Sources Passage 半屏（UI 回归 #14）。
struct WorkbenchPassageSheetSnapshotView: View {
    let card: WorkbenchSourceCard

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if let heading = card.passageHeading {
                        Text(heading).font(.caption).foregroundStyle(HarnessColors.muted)
                    }
                    Text(card.passageBody ?? "").font(.body)
                }
                .padding()
            }
            .navigationTitle(card.title)
        }
    }
}

/// Gate A Snapshot：Artifact 恢复确认（S-WB-ART 静态确认）。
private struct WorkbenchArtifactVersionsSection: View {
    let state: WorkbenchState
    let onRequestRestore: (String, String) -> Void
    let onBeginRevision: (String) -> Void

    var body: some View {
        let current = state.artifactVersions.first(where: { $0.selected }) ?? state.artifactVersions.first
        VStack(alignment: .leading, spacing: 10) {
            ForEach(state.artifactVersions) { version in
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(version.label)
                            .font(.subheadline.weight(version.selected ? .semibold : .medium))
                            .foregroundStyle(HarnessColors.primary)
                        if version.selected {
                            Text("当前版本")
                                .font(.caption)
                                .foregroundStyle(HarnessColors.muted)
                        }
                    }
                    Spacer()
                    HStack(spacing: 8) {
                        Button("修改") {
                            onBeginRevision(version.id)
                        }
                        .font(.caption.weight(.medium))
                        .foregroundStyle(HarnessColors.secondary)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(HarnessColors.subtle)
                        .clipShape(Capsule())
                        .buttonStyle(.plain)
                        if !version.selected, let current {
                            Button("恢复") {
                                onRequestRestore(version.id, current.id)
                            }
                            .font(.caption.weight(.medium))
                            .foregroundStyle(HarnessColors.primary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(HarnessColors.subtle)
                            .clipShape(Capsule())
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(HarnessColors.surface)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(HarnessColors.composerBorder, lineWidth: 1)
                )
            }
        }
        .padding(.horizontal, 16)
    }
}

struct WorkbenchRestoreConfirmSnapshotView: View {
    let message: String

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("恢复版本").font(.headline)
            Text(message).font(.body)
            HStack {
                Spacer()
                Button("取消") {}
                Button("确认恢复", role: .destructive) {}
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(HarnessColors.surface)
    }
}

/// 对齐 design-tokens / Web `SlidingSegmentTrack` / Android `HarnessSegmentedControl`（240ms ease-out 滑动高亮）。
struct HarnessSlidingSegmentedControl<Option: Hashable>: View {
    let options: [Option]
    @Binding var selection: Option
    let label: (Option) -> String
    var previewReduceMotion: Bool = false

    @Environment(\.accessibilityReduceMotion) private var accessibilityReduceMotion

    private var reduceMotion: Bool { previewReduceMotion || accessibilityReduceMotion }

    var body: some View {
        GeometryReader { proxy in
            let count = max(options.count, 1)
            let segmentWidth = proxy.size.width / CGFloat(count)
            let index = CGFloat(options.firstIndex(of: selection) ?? 0)

            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(HarnessColors.primary)
                    .frame(width: segmentWidth, height: proxy.size.height)
                    .offset(x: segmentWidth * index)
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: selection)

                HStack(spacing: 0) {
                    ForEach(options, id: \.self) { option in
                        let selected = option == selection
                        Button {
                            selection = option
                        } label: {
                            Text(label(option))
                                .font(.caption.weight(selected ? .semibold : .regular))
                                .foregroundStyle(selected ? HarnessColors.primaryForeground : HarnessColors.secondary)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .frame(width: segmentWidth)
                    }
                }
            }
        }
        .frame(height: 34)
        .padding(4)
        .background(HarnessColors.subtle)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}
