import MarkdownUI
import SwiftUI
import UIKit

extension Theme {
    /// 对话 Markdown 主题：对齐 Android Markwon + `HarnessColors` / 用户字号。
    static func harnessChat(
        colorScheme: ColorScheme,
        contentFontSize: CGFloat,
        mutedText: Bool = false
    ) -> Theme {
        let body = mutedText
            ? max(13, min(15, contentFontSize - 1))
            : max(13, min(20, contentFontSize))
        let primary = mutedText ? HarnessColors.muted(colorScheme) : HarnessColors.primary(colorScheme)
        let secondary = HarnessColors.secondary(colorScheme)
        let link = HarnessColors.link(colorScheme)
        let subtle = HarnessColors.subtle(colorScheme)
        let surface = HarnessColors.surface(colorScheme)
        let border = HarnessColors.border(colorScheme)
        let bodyLineSpacing: RelativeSize = mutedText ? .em(0.55) : .em(0.42)

        return Theme()
            .text {
                ForegroundColor(primary)
                FontSize(body)
            }
            .strong {
                FontWeight(.semibold)
            }
            .emphasis {
                FontStyle(.italic)
            }
            .strikethrough {
                StrikethroughStyle(.single)
            }
            .link {
                ForegroundColor(link)
            }
            .code {
                FontFamilyVariant(.monospaced)
                FontSize(.em(0.88))
                ForegroundColor(primary)
                BackgroundColor(subtle)
            }
            .codeBlock { configuration in
                HarnessCodeBlockView(
                    configuration: configuration,
                    primary: primary,
                    secondary: secondary,
                    subtle: subtle,
                    border: border
                )
                .markdownMargin(top: .em(0.6), bottom: .em(0.85))
            }
            .heading1 { configuration in
                configuration.label
                    .relativeLineSpacing(.em(0.2))
                    .markdownMargin(top: .em(1.05), bottom: .em(0.5))
                    .markdownTextStyle {
                        FontWeight(.semibold)
                        FontSize(.em(1.38))
                        ForegroundColor(primary)
                    }
            }
            .heading2 { configuration in
                configuration.label
                    .relativeLineSpacing(.em(0.2))
                    .markdownMargin(top: .em(0.95), bottom: .em(0.45))
                    .markdownTextStyle {
                        FontWeight(.semibold)
                        FontSize(.em(1.22))
                        ForegroundColor(primary)
                    }
            }
            .heading3 { configuration in
                configuration.label
                    .relativeLineSpacing(.em(0.2))
                    .markdownMargin(top: .em(0.85), bottom: .em(0.38))
                    .markdownTextStyle {
                        FontWeight(.semibold)
                        FontSize(.em(1.12))
                        ForegroundColor(primary)
                    }
            }
            .heading4 { configuration in
                configuration.label
                    .relativeLineSpacing(.em(0.2))
                    .markdownMargin(top: .em(0.75), bottom: .em(0.3))
                    .markdownTextStyle {
                        FontWeight(.semibold)
                        FontSize(.em(1.04))
                        ForegroundColor(primary)
                    }
            }
            .heading5 { configuration in
                configuration.label
                    .relativeLineSpacing(.em(0.2))
                    .markdownMargin(top: .em(0.65), bottom: .em(0.25))
                    .markdownTextStyle {
                        FontWeight(.medium)
                        FontSize(.em(1))
                        ForegroundColor(primary)
                    }
            }
            .heading6 { configuration in
                configuration.label
                    .relativeLineSpacing(.em(0.2))
                    .markdownMargin(top: .em(0.55), bottom: .em(0.2))
                    .markdownTextStyle {
                        FontWeight(.medium)
                        FontSize(.em(0.92))
                        ForegroundColor(secondary)
                    }
            }
            .paragraph { configuration in
                configuration.label
                    .relativeLineSpacing(bodyLineSpacing)
                    .markdownMargin(top: .zero, bottom: mutedText ? .em(0.65) : .em(0.85))
            }
            .listItem { configuration in
                configuration.label
                    .relativeLineSpacing(mutedText ? .em(0.52) : .em(0.38))
                    .markdownMargin(top: .em(0.3))
            }
            .blockquote { configuration in
                configuration.label
                    .relativeLineSpacing(.em(0.35))
                    .padding(.leading, 12)
                    .markdownTextStyle {
                        ForegroundColor(secondary)
                    }
                    .overlay(alignment: .leading) {
                        Capsule()
                            .fill(border)
                            .frame(width: 3)
                    }
                    .markdownMargin(top: .em(0.5), bottom: .em(0.5))
            }
            .thematicBreak {
                Divider()
                    .overlay(border)
                    .markdownMargin(top: .em(0.85), bottom: .em(0.85))
            }
            .bulletedListMarker { configuration in
                HarnessChatListBullet(
                    level: configuration.listLevel,
                    color: primary,
                    contentFontSize: body,
                )
            }
            .table { configuration in
                let styledTable = configuration.label
                    .fixedSize(horizontal: false, vertical: true)
                    .markdownTableBorderStyle(
                        TableBorderStyle(
                            .insideBorders,
                            color: border,
                            width: 0.75
                        )
                    )
                    .markdownTableBackgroundStyle(
                        .alternatingRows(
                            surface,
                            subtle.opacity(0.35),
                            header: subtle
                        )
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .stroke(border, lineWidth: 1)
                    )
                    .padding(0.5)

                ViewThatFits(in: .horizontal) {
                    styledTable
                    ScrollView(.horizontal, showsIndicators: false) {
                        styledTable
                    }
                }
                .markdownMargin(top: .em(0.65), bottom: .em(0.95))
            }
            .tableCell { configuration in
                MaxWidthCellLayout(maxWidth: 220) {
                    configuration.label
                        .markdownTextStyle {
                            FontSize(max(12.5, body - 1))
                            if configuration.row == 0 {
                                FontWeight(.semibold)
                            }
                        }
                        .relativeLineSpacing(.em(0.28))
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                }
            }
    }
}

/// 比 MarkdownUI 默认 `circle.fill`（字号约 ÷3）更细的对话区无序列表圆点。
private struct HarnessChatListBullet: View {
    let level: Int
    let color: Color
    let contentFontSize: CGFloat

    var body: some View {
        let dot = max(3.5, contentFontSize * 0.19)
        Group {
            switch min(level, 3) {
            case 1:
                Circle()
                    .fill(color)
                    .frame(width: dot, height: dot)
            case 2:
                Circle()
                    .stroke(color, lineWidth: 0.75)
                    .frame(width: dot, height: dot)
            default:
                RoundedRectangle(cornerRadius: 0.75)
                    .fill(color)
                    .frame(width: dot, height: dot)
            }
        }
        .frame(width: contentFontSize * 1.35, alignment: .trailing)
    }
}

/// 限制单元格在横轴上的最大提议宽度，确保在 `ScrollView(.horizontal)` 提议 `nil` 时
/// 文本按 `maxWidth` 正确折行并上报包含上下内边距的真实行高，同时在窄表场景下支持列宽弹性撑满。
private struct MaxWidthCellLayout: Layout {
    let maxWidth: CGFloat

    func sizeThatFits(
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) -> CGSize {
        guard let subview = subviews.first else { return .zero }
        guard let proposedWidth = proposal.width else {
            let measured = subview.sizeThatFits(
                ProposedViewSize(width: maxWidth, height: proposal.height)
            )
            return CGSize(width: min(measured.width, maxWidth), height: measured.height)
        }
        if proposedWidth.isInfinite {
            let measured = subview.sizeThatFits(
                ProposedViewSize(width: maxWidth, height: proposal.height)
            )
            return CGSize(width: maxWidth, height: measured.height)
        }
        let cappedWidth = min(proposedWidth, maxWidth)
        let measured = subview.sizeThatFits(
            ProposedViewSize(width: cappedWidth, height: proposal.height)
        )
        return CGSize(width: max(measured.width, cappedWidth), height: measured.height)
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) {
        guard let subview = subviews.first else { return }
        subview.place(
            at: CGPoint(x: bounds.minX, y: bounds.midY),
            anchor: .leading,
            proposal: ProposedViewSize(width: bounds.width, height: bounds.height)
        )
    }
}

private struct HarnessCodeBlockView: View {
    let configuration: CodeBlockConfiguration
    let primary: Color
    let secondary: Color
    let subtle: Color
    let border: Color
    @State private var copied = false
    @Environment(\.appToast) private var appToast

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                if let lang = configuration.language?.trimmingCharacters(in: .whitespacesAndNewlines),
                   !lang.isEmpty {
                    Text(lang)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                Button {
                    UIPasteboard.general.string = configuration.content
                    copied = true
                    appToast.show("已复制代码")
                    Task { @MainActor in
                        try? await Task.sleep(nanoseconds: 1_400_000_000)
                        copied = false
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: copied ? "checkmark" : "square.on.square")
                            .font(.system(size: 11, weight: .medium))
                        Text(copied ? "已复制" : "复制")
                            .font(.system(size: 11))
                    }
                    .foregroundStyle(copied ? primary : secondary)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("复制代码块")
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)

            Divider()
                .overlay(border.opacity(0.6))

            ScrollView(.horizontal, showsIndicators: false) {
                configuration.label
                    .markdownTextStyle {
                        FontFamilyVariant(.monospaced)
                        FontSize(.em(0.88))
                        ForegroundColor(primary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(10)
        }
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(subtle))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .stroke(border, lineWidth: 1)
        )
    }
}
