import SwiftUI
import UIKit

struct ConversationTurnRowView: View {
    let item: ConversationItem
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
    var waitingForUser = false
    var previewReduceMotion: Bool = false
    var onOpenWorkbenchStep: ((String) -> Void)? = nil
    var onOpenArtifact: ((ArtifactItem) -> Void)? = nil
    @Environment(\.previewContentFontSize) private var contentFontSize
    @Environment(\.appToast) private var appToast

    private var assistantBodyMarkdown: String {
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
            if runInProgress {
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
            if !runInProgress, !assistantBodyMarkdown.isEmpty {
                HStack(spacing: 14) {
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

                    Button {
                    } label: {
                        Image(systemName: "hand.thumbsup")
                            .font(.system(size: 15, weight: .regular))
                            .foregroundStyle(HarnessColors.muted)
                            .frame(width: 28, height: 28, alignment: .center)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("点赞")

                    Button {
                    } label: {
                        Image(systemName: "hand.thumbsdown")
                            .font(.system(size: 15, weight: .regular))
                            .foregroundStyle(HarnessColors.muted)
                            .frame(width: 28, height: 28, alignment: .center)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("点踩")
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
