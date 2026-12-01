import SwiftUI
import UIKit

enum HarnessColors {
    private static func dynamic(light: UIColor, dark: UIColor) -> Color {
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }

    static let canvas = dynamic(
        light: UIColor(red: 0.97, green: 0.97, blue: 0.96, alpha: 1),
        dark: UIColor(red: 0.06, green: 0.06, blue: 0.06, alpha: 1)
    )
    static let drawer = dynamic(
        light: UIColor(red: 0.98, green: 0.98, blue: 0.98, alpha: 1),
        dark: UIColor(red: 0.08, green: 0.08, blue: 0.08, alpha: 1)
    )
    static let surface = dynamic(
        light: UIColor.white,
        dark: UIColor(red: 0.11, green: 0.11, blue: 0.11, alpha: 1)
    )
    static let primary = dynamic(
        light: UIColor(red: 0.09, green: 0.09, blue: 0.09, alpha: 1),
        dark: UIColor(red: 0.90, green: 0.90, blue: 0.89, alpha: 1)
    )
    static let secondary = dynamic(
        light: UIColor(red: 0.33, green: 0.33, blue: 0.32, alpha: 1),
        dark: UIColor(red: 0.73, green: 0.73, blue: 0.71, alpha: 1)
    )
    static let muted = dynamic(
        light: UIColor(red: 0.54, green: 0.54, blue: 0.53, alpha: 1),
        dark: UIColor(red: 0.55, green: 0.55, blue: 0.53, alpha: 1)
    )
    static let link = dynamic(
        light: UIColor(red: 0.25, green: 0.37, blue: 0.47, alpha: 1),
        dark: UIColor(red: 0.56, green: 0.71, blue: 0.81, alpha: 1)
    )
    static let border = dynamic(
        light: UIColor(red: 0.87, green: 0.87, blue: 0.86, alpha: 1),
        dark: UIColor(red: 0.22, green: 0.22, blue: 0.22, alpha: 1)
    )
    static let danger = dynamic(
        light: UIColor(red: 0.60, green: 0.29, blue: 0.25, alpha: 1),
        dark: UIColor(red: 0.85, green: 0.46, blue: 0.42, alpha: 1)
    )
    static let subtle = dynamic(
        light: UIColor(red: 0.95, green: 0.95, blue: 0.94, alpha: 1),
        dark: UIColor(red: 0.16, green: 0.16, blue: 0.16, alpha: 1)
    )
    static let userBubble = dynamic(
        light: UIColor(red: 0.93, green: 0.95, blue: 0.99, alpha: 1),
        dark: UIColor(red: 0.16, green: 0.19, blue: 0.25, alpha: 1)
    )
    static let userBubbleBorder = dynamic(
        light: UIColor(red: 0.86, green: 0.90, blue: 0.97, alpha: 1),
        dark: UIColor(red: 0.24, green: 0.29, blue: 0.38, alpha: 1)
    )
    static let composerBorder = dynamic(
        light: UIColor(red: 0.93, green: 0.93, blue: 0.92, alpha: 1),
        dark: UIColor(red: 0.22, green: 0.22, blue: 0.22, alpha: 1)
    )
    static let primaryForeground = dynamic(
        light: UIColor.white,
        dark: UIColor(red: 0.07, green: 0.07, blue: 0.07, alpha: 1)
    )
    static let composerPlaceholder = dynamic(
        light: UIColor(red: 0.63, green: 0.63, blue: 0.61, alpha: 1),
        dark: UIColor(red: 0.48, green: 0.48, blue: 0.46, alpha: 1)
    )

    static let canvasDark = Color(red: 0.06, green: 0.06, blue: 0.06)
    static let surfaceDark = Color(red: 0.11, green: 0.11, blue: 0.11)
    static let subtleDark = Color(red: 0.16, green: 0.16, blue: 0.16)
    static let primaryDark = Color(red: 0.90, green: 0.90, blue: 0.89)
    static let primaryForegroundDark = Color(red: 0.07, green: 0.07, blue: 0.07)
    static let secondaryDark = Color(red: 0.73, green: 0.73, blue: 0.71)
    static let mutedDark = Color(red: 0.55, green: 0.55, blue: 0.53)
    static let linkDark = Color(red: 0.56, green: 0.71, blue: 0.81)
    static let composerBorderDark = Color(red: 0.22, green: 0.22, blue: 0.22)
    static let settingsDividerDark = Color(red: 0.16, green: 0.16, blue: 0.16)

    static func canvas(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? canvasDark : Color(red: 0.97, green: 0.97, blue: 0.96)
    }
    static func surface(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? surfaceDark : Color.white
    }
    static func subtle(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? subtleDark : Color(red: 0.95, green: 0.95, blue: 0.94)
    }
    static func primary(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? primaryDark : Color(red: 0.09, green: 0.09, blue: 0.09)
    }
    static func primaryForeground(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? primaryForegroundDark : Color.white
    }
    static func secondary(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? secondaryDark : Color(red: 0.33, green: 0.33, blue: 0.32)
    }
    static func muted(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? mutedDark : Color(red: 0.54, green: 0.54, blue: 0.53)
    }
    static func link(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? linkDark : Color(red: 0.25, green: 0.37, blue: 0.47)
    }
    static func border(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? composerBorderDark : Color(red: 0.87, green: 0.87, blue: 0.86)
    }
    static func composerBorder(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? composerBorderDark : Color(red: 0.93, green: 0.93, blue: 0.92)
    }
    static func composerPlaceholder(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0.48, green: 0.48, blue: 0.46) : Color(red: 0.63, green: 0.63, blue: 0.61)
    }
    static func settingsDivider(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? settingsDividerDark : Color(red: 0.93, green: 0.93, blue: 0.91)
    }
}

enum HarnessCopy {
    static let newSessionWelcome = "欢迎回来，想从哪里开始？"
    static let alreadyInNewSession = "已在新对话中"
}

enum GateAPreviewFixtures {
    static let landing = "empty-landing.json"
    static let demoShowcase = "rich-session-showcase.json"
    /// Dev Menu 置顶演示 fixture（越靠前越靠上）
    static let demoFixtureOrder = [
        "chat-markdown-gallery.json",
        "rich-session-showcase.json",
        "stock-market-review.json",
    ]

    static func demoFixtureSortRank(_ fileName: String) -> Int {
        demoFixtureOrder.firstIndex(of: fileName) ?? Int.max
    }
}

/// 对齐 design-tokens / Web `tailwind.config.js` + Android `HarnessLayout`.
enum HarnessLayout {
    static let controlRadius: CGFloat = 8
    static let panelRadius: CGFloat = 12
    static let bubbleRadius: CGFloat = 22
    static let chatTurnVerticalPadding: CGFloat = 8
    /// 对齐 Web `.user-message-content` max-width（约 82% 屏宽）。
    static var userBubbleMaxWidth: CGFloat { UIScreen.main.bounds.width * 0.82 }
    /// 对齐 Web `--markdown-flow-space`（11px）。
    static let chatMarkdownBlockGap: CGFloat = 11
    /// 对齐 Web `.markdown-content li + li`（4px）。
    static let chatMarkdownListItemGap: CGFloat = 4

    static func chatMarkdownLineSpacing(for contentFontSize: CGFloat, compact: Bool) -> CGFloat {
        let leadingAt14: CGFloat = compact ? 22 : 24
        let leading = contentFontSize * leadingAt14 / 14
        return max(0, leading - contentFontSize)
    }
    static let chatBubblePaddingHorizontal: CGFloat = 16
    static let chatBubblePaddingVertical: CGFloat = 12
    static let chatListTurnSpacing: CGFloat = 10
    /// 对齐 Web `.assistant-blocks` 子块间距。
    static let chatAssistantSectionGap: CGFloat = 10
    static let chatAssistantBodyPadding: CGFloat = 14
    static let chatAssistantDeliveryExtraTop: CGFloat = max(0, chatAssistantBodyPadding - chatAssistantSectionGap)
    static let settingsCardRadius: CGFloat = 16
    static let settingsGroupGap: CGFloat = 20
    static let composerAttachmentStripHeight: CGFloat = 52
    /// 输入区与安全区底之间的额外间距（`safeAreaInset` 之上）。
    static let composerChromeBottomExtra: CGFloat = 10
    static let composerPlusSize: CGFloat = 44
    static let composerSendSize: CGFloat = 32
    static let composerMinInputHeight: CGFloat = 44
    /// 约 5 行 × 22pt 行高，对齐 Android Composer / design-tokens。
    static let composerMaxInputHeight: CGFloat = 120
    static let composerInputMaxLines = 5
    static let iconToolbarSize: CGFloat = 40
    /// 对齐 Web `calc(100vw - 24px)` 与 Android `planOverlayHorizontalInset`。
    static let planOverlayHorizontalInset: CGFloat = 12
    /// 对齐 Web `.workbench-tool-slider`：12 / 16 / 14，行内 gap 8。
    static let workbenchStepFooterTopPadding: CGFloat = 12
    static let workbenchStepFooterHorizontalPadding: CGFloat = 16
    static let workbenchStepFooterBottomPadding: CGFloat = 14
    static let workbenchStepFooterContentGap: CGFloat = 8
    static let workbenchStepFooterMinSafeInset: CGFloat = 34
}

struct AppScaffold<Content: View>: View {
    let title: String
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            AppTopBar(title: title)
            VStack(alignment: .leading, spacing: 8) {
                content()
            }
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(HarnessColors.canvas)
        }
    }
}

struct AppTopBar: View {
    let title: String

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title)
                    .font(.headline)
                Spacer()
            }
            .frame(height: 48)
            .padding(.horizontal, 8)
            .background(HarnessColors.surface)
            Divider()
        }
    }
}

struct HarnessBadge: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.caption)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(HarnessColors.subtle)
            .clipShape(Capsule())
    }
}

struct AppButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(title, action: action)
            .buttonStyle(.borderedProminent)
            .tint(HarnessColors.primary)
    }
}

struct AppDivider: View {
    var body: some View {
        Divider().overlay(HarnessColors.border)
    }
}
