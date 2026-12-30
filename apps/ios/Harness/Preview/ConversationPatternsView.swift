import SwiftUI
import UIKit

func isPersistedReply(_ id: String) -> Bool {
    !id.isEmpty && !id.hasPrefix("live:") && !id.hasPrefix("create-failure:")
}

func canRegenerateReply(_ id: String, latest: String?, submitting: Bool) -> Bool {
    !submitting && id == latest && isPersistedReply(id)
}

struct ConversationTurnRowView: View {
    let item: ConversationItem
    var richParts: [ReplyPart] = []
    var canRegenerate = false
    var onReply: ((String) -> Void)?
    var waitingForUser = false
    var previewReduceMotion: Bool = false
    var onOpenWorkbenchStep: ((String) -> Void)? = nil
    var onOpenArtifact: ((ArtifactItem) -> Void)? = nil
    var onOpenUserAttachment: ((UserAttachmentItem) -> Void)? = nil

    var body: some View {
        switch item {
        case .user(_, let content, let attachments):
            UserMessageBubbleView(
                text: content,
                attachments: attachments,
                onOpenAttachment: onOpenUserAttachment
            )
        case .assistant(_, let status, let pending, let pendingText, let finalText, let summary, _, let markdown, let process, let artifacts):
            AssistantMessageBubbleView(
                status: status,
                pending: pending,
                pendingText: pendingText,
                finalText: finalText,
                summary: summary,
                markdownContent: markdown,
                process: process,
                artifacts: artifacts,
                richParts: richParts,
                canRegenerate: canRegenerate,
                onReply: onReply,
                waitingForUser: waitingForUser,
                previewReduceMotion: previewReduceMotion,
                onOpenWorkbenchStep: onOpenWorkbenchStep,
                onOpenArtifact: onOpenArtifact
            )
        }
    }
}

struct UserMessageBubbleView: View {
    let text: String
    var attachments: [UserAttachmentItem] = []
    var onOpenAttachment: ((UserAttachmentItem) -> Void)? = nil
    @Environment(\.previewContentFontSize) private var contentFontSize
    @Environment(\.appToast) private var appToast

    private var hasText: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        HStack(spacing: 0) {
            Spacer(minLength: 48)
            VStack(alignment: .trailing, spacing: 8) {
                if !attachments.isEmpty {
                    UserAttachmentStackView(
                        attachments: attachments,
                        onOpenAttachment: onOpenAttachment
                    )
                }
                if hasText {
                    ChatMarkdownView(markdown: text, compact: true)
                        .padding(.horizontal, HarnessLayout.chatBubblePaddingHorizontal)
                        .padding(.vertical, HarnessLayout.chatBubblePaddingVertical)
                        .background(HarnessColors.userBubble)
                        .clipShape(RoundedRectangle(cornerRadius: HarnessLayout.bubbleRadius, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: HarnessLayout.bubbleRadius, style: .continuous)
                                .stroke(HarnessColors.composerBorder, lineWidth: 0.5)
                        )
                }
            }
        }
        .padding(.vertical, HarnessLayout.chatTurnVerticalPadding)
    }
}

private struct UserAttachmentStackView: View {
    let attachments: [UserAttachmentItem]
    var onOpenAttachment: ((UserAttachmentItem) -> Void)? = nil

    private func isImageAttachment(_ attachment: UserAttachmentItem) -> Bool {
        let lower = attachment.fileName.lowercased()
        let hasImageExt = lower.hasSuffix(".png") || lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") ||
            lower.hasSuffix(".webp") || lower.hasSuffix(".gif") || lower.hasSuffix(".heic")
        return hasImageExt && PreviewImageURL.resolve(attachment.previewUrl) != nil
    }

    private var images: [UserAttachmentItem] {
        attachments.filter { isImageAttachment($0) }
    }

    private var files: [UserAttachmentItem] {
        attachments.filter { !isImageAttachment($0) }
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            if !images.isEmpty {
                if images.count == 1, let single = images.first {
                    imageCard(single)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(images, id: \.fileId) { attachment in
                                imageCard(attachment)
                            }
                        }
                    }
                }
            }
            ForEach(files, id: \.fileId) { attachment in
                UserAttachmentFileChipView(
                    fileName: attachment.fileName,
                    onTap: onOpenAttachment != nil && !attachment.fileId.isEmpty
                        ? { onOpenAttachment?(attachment) }
                        : nil
                )
            }
        }
    }

    @ViewBuilder
    private func imageCard(_ attachment: UserAttachmentItem) -> some View {
        let cardShape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        if let url = PreviewImageURL.resolve(attachment.previewUrl) {
            ComposerAuthedImage(url: url)
                .frame(width: 112, height: 112)
                .clipShape(cardShape)
                .background(cardShape.fill(HarnessColors.subtle))
                .overlay(cardShape.stroke(HarnessColors.composerBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .onTapGesture {
                    guard !attachment.fileId.isEmpty else { return }
                    onOpenAttachment?(attachment)
                }
        }
    }
}

private struct UserAttachmentFileChipView: View {
    let fileName: String
    var onTap: (() -> Void)? = nil

    var body: some View {
        let chipShape = RoundedRectangle(cornerRadius: HarnessLayout.controlRadius, style: .continuous)
        Text(fileName)
            .font(.system(size: 13))
            .foregroundStyle(HarnessColors.primary)
            .lineLimit(1)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(chipShape.fill(HarnessColors.subtle))
            .overlay(chipShape.stroke(HarnessColors.composerBorder, lineWidth: 1))
            .contentShape(Rectangle())
            .onTapGesture {
                onTap?()
            }
    }
}

struct AssistantMessageBubbleView: View {
    let status: String
    let pending: Bool
    let pendingText: String?
    let finalText: String?
    let summary: String?
    let markdownContent: String?
    let process: [ProcessBlock]
    var artifacts: [ArtifactItem] = []
    var richParts: [ReplyPart] = []
    var canRegenerate = false
    var onReply: ((String) -> Void)?
    var waitingForUser = false
    var previewReduceMotion: Bool = false
    var onOpenWorkbenchStep: ((String) -> Void)? = nil
    var onOpenArtifact: ((ArtifactItem) -> Void)? = nil
    @Environment(\.previewContentFontSize) private var contentFontSize
    @Environment(\.appToast) private var appToast

    private var assistantBodyMarkdown: String {
        if !richParts.isEmpty { return richParts.copyText }
        if let markdownContent, !markdownContent.isEmpty { return markdownContent }
        return summary ?? ""
    }

    private var runInProgress: Bool {
        pending || status == "streaming"
    }

    private var hasProcess: Bool {
        !process.isEmpty
    }

    private var hasVisibleProcess: Bool {
        process.contains { block in
            switch block {
            case .reasoning(_, let content, _, _): return !content.isEmpty
            case .toolActivity: return true
            case .text(_, let content): return !content.isEmpty
            }
        }
    }

    private var trimmedPending: String? {
        guard let pendingText else { return nil }
        let t = pendingText.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    private var trimmedFinal: String? {
        guard let finalText else { return nil }
        let t = finalText.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    private var hasVisibleOutput: Bool {
        trimmedPending != nil || trimmedFinal != nil
    }

    private var assistantFinalOutputVisible: Bool {
        hasVisibleOutput || !assistantBodyMarkdown.isEmpty
    }

    private var deliveryExtraTop: CGFloat {
        hasProcess ? HarnessLayout.chatAssistantDeliveryExtraTop : 0
    }

    var body: some View {
        VStack(alignment: .leading, spacing: HarnessLayout.chatAssistantSectionGap) {
            if hasProcess || runInProgress {
                AssistantProcessTimelineView(
                    blocks: process,
                    running: runInProgress && !waitingForUser,
                    finalOutputVisible: assistantFinalOutputVisible,
                    onOpenWorkbench: onOpenWorkbenchStep,
                    previewReduceMotion: previewReduceMotion
                )
            }
            if !richParts.isEmpty {
                ForEach(richParts.indices, id: \.self) { index in
                    let part = richParts[index]
                    if !part.title.isEmpty {
                        ReplyResultCard(part: part, onTool: onOpenWorkbenchStep)
                    } else if !part.text.isEmpty {
                        if runInProgress {
                            StreamingChatMarkdownView(markdown: part.text, followsProcessTimeline: hasProcess)
                        } else {
                            ChatMarkdownView(markdown: part.text, followsProcessTimeline: hasProcess)
                        }
                    }
                }
            } else if runInProgress {
                if hasVisibleOutput {
                    AssistantDeliveryStack(extraTop: deliveryExtraTop) {
                        if let pending = trimmedPending {
                            StreamingChatMarkdownView(
                                markdown: pending,
                                followsProcessTimeline: hasProcess && trimmedFinal == nil
                            )
                        }
                        if let final = trimmedFinal {
                            StreamingChatMarkdownView(
                                markdown: final,
                                followsProcessTimeline: hasProcess && trimmedPending == nil
                            )
                        }
                    }
                }
                if !hasVisibleProcess && !hasVisibleOutput {
                    Text(waitingForUser ? "等待你的回复" : "正在思考")
                        .font(.system(size: contentFontSize))
                }
            } else {
                AssistantDeliveryStack(extraTop: deliveryExtraTop) {
                    ChatMarkdownView(
                        markdown: assistantBodyMarkdown,
                        followsProcessTimeline: hasProcess
                    )
                }
            }
            if !artifacts.isEmpty {
                VStack(spacing: 8) {
                    ForEach(artifacts) { artifact in
                        Button { onOpenArtifact?(artifact) } label: {
                            HStack(spacing: 10) {
                                Text(artifact.fileKind.uppercased().prefix(4))
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(HarnessColors.link)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(artifact.fileName)
                                        .font(.subheadline.weight(.medium))
                                        .foregroundStyle(HarnessColors.primary)
                                        .lineLimit(1)
                                    Text(
                                        [
                                            artifact.fileKind,
                                            artifact.versionNumber.map { "v\($0)" },
                                            artifact.status,
                                            artifact.isCurrent == true ? "当前版本" : nil
                                        ].compactMap { $0 }.joined(separator: " · ")
                                    )
                                    .font(.caption)
                                    .foregroundStyle(HarnessColors.muted)
                                    .lineLimit(1)
                                }
                                Spacer(minLength: 4)
                                Text("打开")
                                    .font(.caption)
                                    .foregroundStyle(HarnessColors.link)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(HarnessColors.surface)
                            .clipShape(RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: HarnessLayout.panelRadius, style: .continuous)
                                    .stroke(HarnessColors.composerBorder)
                            )
                        }
                        .buttonStyle(HarnessPressScaleButtonStyle())
                        .disabled(onOpenArtifact == nil)
                    }
                }
            }
            if !runInProgress && (!assistantBodyMarkdown.isEmpty || canRegenerate) {
                HStack(spacing: 14) {
                    if !assistantBodyMarkdown.isEmpty {
                        Button {
                            UIPasteboard.general.string = assistantBodyMarkdown
                            appToast.show("已复制到剪贴板")
                        } label: {
                            Image(systemName: "square.on.square")
                                .font(.system(size: 15, weight: .regular))
                                .foregroundStyle(HarnessColors.muted)
                                .frame(width: 28, height: 28, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("复制回复")
                    }

                    if let onReply {
                        Button { onReply("up") } label: { Image(systemName: "hand.thumbsup") }
                            .accessibilityLabel("点赞")
                        Button { onReply("down") } label: { Image(systemName: "hand.thumbsdown") }
                            .accessibilityLabel("点踩")
                        Menu {
                            Button("撤销反馈") { onReply("clear") }
                        } label: { Image(systemName: "ellipsis") }
                        if canRegenerate {
                            Button(status == "failed" ? "重试" : "重新生成") { onReply("regenerate") }
                        }
                    }
                }
            }
        }
        .padding(.vertical, HarnessLayout.chatTurnVerticalPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct AssistantDeliveryStack<Content: View>: View {
    let extraTop: CGFloat
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: HarnessLayout.chatAssistantSectionGap) {
            content
        }
        .padding(.top, extraTop)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ReplyPoint: Equatable {
    let label: String
    let value, open, high, low: Double
    let detail: String
}

struct ReplyPart: Equatable {
    let text, title, detail, toolID: String
    let bars: Bool
    let points: [ReplyPoint]
}

extension Array where Element == ReplyPart {
    var copyText: String {
        map { $0.text.isEmpty ? $0.title : $0.text }.filter { !$0.isEmpty }.joined(separator: "\n")
    }
}

func replyFraction(_ value: Double, low: Double, high: Double) -> CGFloat {
    guard high > low, (high - low).isFinite else { return 0.5 }
    return CGFloat(min(1, max(0, (value - low) / (high - low))))
}

private struct ReplyResultCard: View {
    let part: ReplyPart
    let onTool: ((String) -> Void)?
    @State private var selection: Double?
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(part.title).font(.subheadline.weight(.semibold))
            if !part.text.isEmpty { Text(part.text).foregroundStyle(.secondary) }
            if !part.points.isEmpty { chart }
            HStack(spacing: 20) {
                if !part.points.isEmpty || !part.detail.isEmpty {
                    Button(expanded ? "收起明细" : "查看明细") { expanded.toggle() }
                }
                if !part.toolID.isEmpty, let onTool {
                    Button("查看来源") { onTool(part.toolID) }
                }
            }.font(.subheadline).buttonStyle(.borderless)
            if expanded {
                Text(verbatim: part.points.isEmpty ? part.detail : part.points.map {
                    "\($0.label)   \($0.value.formatted())   \($0.detail)"
                }.joined(separator: "\n")).font(.caption.monospacedDigit()).textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(.secondary.opacity(0.25)))
        .onChange(of: part) { _, _ in selection = nil; expanded = false }
    }

    private var chart: some View {
        let points = part.points
        let last = points.count - 1
        let selected = min(last, max(0, Int(selection ?? Double(last))))
        let row = points[selected]
        let candle = points.contains { $0.low != $0.high }
        return VStack(alignment: .leading, spacing: 6) {
            Text("\(row.label)   \(row.value.formatted())").monospacedDigit().foregroundStyle(.blue)
            Canvas { context, size in
                draw(&context, size, selected: selected, candle: candle)
            }.frame(height: 130)
            if candle {
                Text("开 \(row.open.formatted())   高 \(row.high.formatted())   低 \(row.low.formatted())   收 \(row.value.formatted())")
                    .font(.caption.monospacedDigit())
            }
            if last > 0 {
                Slider(value: Binding(get: { Double(selected) }, set: { selection = $0 }), in: 0...Double(last), step: 1)
                    .accessibilityLabel(part.title)
                HStack { Text(points[0].label); Spacer(); Text(points[last].label) }
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func draw(_ context: inout GraphicsContext, _ size: CGSize, selected: Int, candle: Bool) {
        let points = part.points
        let step = size.width / CGFloat(points.count)
        let bottom = points.map(\.low).min() ?? 0
        let top = points.map(\.high).max() ?? 0
        let low = part.bars ? min(0, bottom) : bottom
        let high = part.bars ? max(0, top) : top
        func x(_ i: Int) -> CGFloat { (CGFloat(i) + 0.5) * step }
        func y(_ v: Double) -> CGFloat { size.height * (1 - replyFraction(v, low: low, high: high)) }
        func line(_ a: CGFloat, _ b: CGFloat, _ c: CGFloat, _ d: CGFloat, _ color: Color, _ width: CGFloat) {
            var path = Path()
            path.move(to: CGPoint(x: a, y: b))
            path.addLine(to: CGPoint(x: c, y: d))
            context.stroke(path, with: .color(color), lineWidth: width)
        }
        let base = part.bars ? y(0) : size.height
        line(0, base, size.width, base, .secondary.opacity(0.3), 1)
        for (i, point) in points.enumerated() {
            if part.bars || candle {
                let color: Color = point.value >= (part.bars ? 0 : point.open) ? .red : .green
                if candle { line(x(i), y(point.low), x(i), y(point.high), color, 1) }
                let from = part.bars ? base : y(point.open)
                let to = y(point.value)
                line(x(i), from, x(i), from == to ? to + 1 : to, color, min(22, max(1, step * 0.66)))
            } else if i > 0 {
                line(x(i - 1), y(points[i - 1].value), x(i), y(point.value), .blue, 2)
            }
        }
        line(x(selected), 0, x(selected), size.height, .secondary.opacity(0.4), 1)
        let marker = CGRect(x: x(selected) - 4, y: y(points[selected].value) - 4, width: 8, height: 8)
        context.fill(Path(ellipseIn: marker), with: .color(.blue))
    }
}
