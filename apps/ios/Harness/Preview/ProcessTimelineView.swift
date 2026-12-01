import SwiftUI

/// 时间线 disclosure：无背景，仅 label 透明度变化。
private struct ProcessTimelineTextButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.72 : 1)
    }
}

struct AssistantProcessTimelineView: View {
    let blocks: [ProcessBlock]
    var running: Bool = false
    var finalOutputVisible: Bool = false
    var onOpenWorkbench: ((String) -> Void)? = nil
    var previewReduceMotion: Bool = false

    @Environment(\.accessibilityReduceMotion) private var accessibilityReduceMotion
    @State private var open: Bool
    @State private var userExpanded = false

    private var prefersReducedMotion: Bool { previewReduceMotion || accessibilityReduceMotion }

    init(
        blocks: [ProcessBlock],
        running: Bool = false,
        finalOutputVisible: Bool = false,
        onOpenWorkbench: ((String) -> Void)? = nil,
        previewReduceMotion: Bool = false
    ) {
        self.blocks = blocks
        self.running = running
        self.finalOutputVisible = finalOutputVisible
        self.onOpenWorkbench = onOpenWorkbench
        self.previewReduceMotion = previewReduceMotion
        _open = State(initialValue: !(finalOutputVisible && !running))
    }

    private var renderable: [TimelineDisplayBlock] {
        blocks.enumerated().compactMap { index, block in
            switch block {
            case .reasoning, .toolActivity:
                return TimelineDisplayBlock(index: index, block: block)
            case .text(_, let content):
                return content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    ? nil
                    : TimelineDisplayBlock(index: index, block: block)
            }
        }
    }

    var body: some View {
        if renderable.isEmpty {
            EmptyView()
        } else {
            VStack(alignment: .leading, spacing: 0) {
                Button {
                    userExpanded = true
                    let nextOpen = !open
                    withAnimation(disclosureAnimation(opening: nextOpen)) {
                        open = nextOpen
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text(headerLabel).font(.subheadline).foregroundStyle(HarnessColors.muted)
                        HarnessSymbol.image("chevron.down", size: 14)
                            .rotationEffect(.degrees(open ? 180 : 0))
                            .foregroundStyle(HarnessColors.muted)
                    }
                }
                .buttonStyle(ProcessTimelineTextButtonStyle())
                .padding(.vertical, 4)
                if open {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(renderable) { entry in
                            ProcessTimelineRow(
                                block: entry.block,
                                isLast: entry.index == renderable.last?.index,
                                reduceMotion: prefersReducedMotion,
                                onOpenWorkbench: onOpenWorkbench
                            )
                        }
                    }
                    .padding(.leading, 4)
                    .transition(.opacity)
                }
            }
            .padding(.vertical, 4)
            .onAppear {
                if running, !open {
                    open = true
                }
                if !userExpanded, finalOutputVisible, !running, open {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                        guard !userExpanded, finalOutputVisible, !running else { return }
                        withAnimation(disclosureAnimation(opening: false)) {
                            open = false
                        }
                    }
                }
            }
        }
    }

    private func disclosureAnimation(opening: Bool) -> Animation {
        if prefersReducedMotion {
            return .easeOut(duration: 0.12)
        }
        return .easeOut(duration: opening ? 0.16 : 0.12)
    }

    private var headerLabel: String {
        ProcessTimelineLabels.headerLabel(blocks: blocks, running: running)
    }
}

private struct TimelineDisplayBlock: Identifiable {
    let index: Int
    let block: ProcessBlock

    var id: String { block.explicitId ?? "process:\(index)" }
}

private struct ProcessTimelineRow: View {
    let block: ProcessBlock
    let isLast: Bool
    var reduceMotion: Bool = false
    var onOpenWorkbench: ((String) -> Void)? = nil
    @Environment(\.accessibilityReduceMotion) private var accessibilityReduceMotion
    @State private var reasoningOpen = false
    @State private var reasoningAutoCloseTask: Task<Void, Never>?

    private var prefersReducedMotion: Bool { reduceMotion || accessibilityReduceMotion }

    private static let reasoningAutoCloseNanos: UInt64 = 1_000_000_000

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(spacing: 0) {
                railIcon
                    .frame(height: 20)
                if !isLast {
                    Rectangle()
                        .fill(HarnessColors.border)
                        .frame(width: 1)
                        .frame(maxHeight: .infinity)
                        .padding(.top, 2)
                }
            }
            .frame(width: 22)
            VStack(alignment: .leading, spacing: 0) {
                switch block {
                case .toolActivity(let id, let name, let summary, let status, _):
                    Group {
                        ToolActivityInlineLabelView(toolName: name, title: name, summary: summary)
                            .frame(height: 20, alignment: .leading)
                    }
                    .contentShape(Rectangle())
                    .onTapGesture {
                        guard let onOpenWorkbench, !id.isEmpty else { return }
                        onOpenWorkbench(id)
                    }
                case .reasoning(_, let content, let durationMs, let streaming):
                    VStack(alignment: .leading, spacing: 0) {
                        Button {
                            toggleReasoningOpen()
                        } label: {
                            HStack(spacing: 6) {
                                Text(ProcessTimelineLabels.reasoningTriggerLabel(streaming: streaming, durationMs: durationMs))
                                    .font(.subheadline)
                                    .foregroundStyle(HarnessColors.muted)
                                    .lineLimit(1)
                                HarnessSymbol.image("chevron.down", size: 14)
                                    .foregroundStyle(HarnessColors.muted)
                                    .rotationEffect(.degrees(reasoningOpen ? 180 : 0))
                                    .accessibilityHidden(true)
                            }
                            .frame(height: 20, alignment: .leading)
                        }
                        .buttonStyle(ProcessTimelineTextButtonStyle())
                        if reasoningOpen {
                            ProcessTimelineReasoningScrollBody(
                                content: content,
                                streaming: streaming,
                                reduceMotion: prefersReducedMotion
                            )
                            .transition(.opacity)
                        }
                    }
                    .onAppear {
                        if streaming {
                            reasoningOpen = true
                        }
                    }
                    .onChange(of: streaming) { wasStreaming, isStreaming in
                        reasoningAutoCloseTask?.cancel()
                        reasoningAutoCloseTask = nil
                        if isStreaming {
                            withAnimation(reasoningAnimation(opening: true)) {
                                reasoningOpen = true
                            }
                        } else if wasStreaming {
                            reasoningAutoCloseTask = Task {
                                try? await Task.sleep(nanoseconds: Self.reasoningAutoCloseNanos)
                                guard !Task.isCancelled else { return }
                                await MainActor.run {
                                    withAnimation(reasoningAnimation(opening: false)) {
                                        reasoningOpen = false
                                    }
                                }
                            }
                        }
                    }
                    .onDisappear {
                        reasoningAutoCloseTask?.cancel()
                        reasoningAutoCloseTask = nil
                    }
                case .text(_, let content):
                    Text(content)
                        .font(.subheadline)
                        .foregroundStyle(HarnessColors.secondary)
                        .lineSpacing(4)
                        .padding(.vertical, 4)
                }
            }
        }
        .frame(minHeight: 42, alignment: .top)
        .padding(.top, 4)
        .padding(.bottom, 8)
    }

    private func toggleReasoningOpen() {
        let nextOpen = !reasoningOpen
        withAnimation(reasoningAnimation(opening: nextOpen)) {
            reasoningOpen = nextOpen
        }
    }

    private func reasoningAnimation(opening: Bool) -> Animation {
        if prefersReducedMotion {
            return .easeOut(duration: 0.12)
        }
        return .easeOut(duration: opening ? 0.16 : 0.12)
    }

    @ViewBuilder
    private var railIcon: some View {
        switch block {
        case .toolActivity(_, let name, _, let status, _):
            HarnessSymbol.image(ProcessTimelineLabels.toolRailSymbolName(toolName: name), size: 15)
                .foregroundStyle(status == "failed" ? HarnessColors.danger : (status == "running" ? HarnessColors.link : HarnessColors.muted))
        case .reasoning, .text:
            ProcessTimelineNodeDot()
        }
    }
}

private struct ProcessTimelineNodeDot: View {
    var body: some View {
        Circle().fill(HarnessColors.border).frame(width: 6, height: 6)
    }
}

/// 对齐 Web `.ai-reasoning__content`：限高、内部滚动。
private struct ProcessTimelineReasoningScrollBody: View {
    let content: String
    let streaming: Bool
    var reduceMotion: Bool = false

    private let maxHeight: CGFloat = 240

    @State private var userPinnedAway = false
    @State private var lastContentOffset: CGFloat = 0

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                Group {
                    if streaming {
                        Text(content)
                            .font(.subheadline)
                            .foregroundStyle(HarnessColors.muted)
                            .lineSpacing(7)
                    } else {
                        ChatMarkdownView(
                            markdown: content,
                            compact: true,
                            timelineReasoningStyle: true
                        )
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .id("reasoningScrollEnd")
            }
            .frame(maxHeight: maxHeight)
            .padding(.top, 8)
            .padding(.horizontal, 12)
            .padding(.bottom, 10)
            .scrollIndicators(.hidden)
            .background {
                ScrollAnchorBridge { offset in
                    if streaming, offset < lastContentOffset - 6 {
                        userPinnedAway = true
                    }
                    if offset > lastContentOffset + 12 {
                        userPinnedAway = false
                    }
                    lastContentOffset = offset
                }
            }
            .onChange(of: content) { _, _ in
                guard streaming, !userPinnedAway else { return }
                if reduceMotion {
                    proxy.scrollTo("reasoningScrollEnd", anchor: .bottom)
                } else {
                    withAnimation(.easeOut(duration: 0.15)) {
                        proxy.scrollTo("reasoningScrollEnd", anchor: .bottom)
                    }
                }
            }
        }
    }
}

struct ToolActivityInlineLabelView: View {
    let toolName: String
    let title: String
    let summary: String

    private var inlineSummary: String? {
        ProcessTimelineLabels.toolActivityInlineSummary(toolName: toolName, title: title, summary: summary)
    }

    var body: some View {
        if let inlineSummary {
            HStack(spacing: 0) {
                Text(title)
                    .font(.subheadline)
                    .foregroundStyle(HarnessColors.muted)
                    .lineLimit(1)
                    .layoutPriority(1)
                Text("|")
                    .font(.subheadline)
                    .foregroundStyle(HarnessColors.muted.opacity(0.45))
                    .padding(.horizontal, 6)
                Text(inlineSummary)
                    .font(.subheadline)
                    .foregroundStyle(HarnessColors.muted)
                    .lineLimit(1)
                    .layoutPriority(-1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Text(ProcessTimelineLabels.toolActivityPrimaryLine(toolName: toolName, title: title, summary: summary))
                .font(.subheadline)
                .foregroundStyle(HarnessColors.muted)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
