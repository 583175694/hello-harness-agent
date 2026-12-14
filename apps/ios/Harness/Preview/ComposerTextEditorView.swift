import SwiftUI
import UIKit

final class PasteInterceptingTextView: UITextView {
    var onLongPasteText: ((String) -> Void)?

    override func paste(_ sender: Any?) {
        if isEditable,
           let pasted = UIPasteboard.general.string,
           ComposerPasteHelper.exceedsLongPasteThreshold(pasted) {
            onLongPasteText?(pasted)
            return
        }
        super.paste(sender)
    }
}

struct ComposerTextEditorView: UIViewRepresentable {
    @Binding var text: String
    let placeholder: String
    let isEnabled: Bool
    let maxHeight: CGFloat?
    var placeholderColor: UIColor = UIColor.secondaryLabel
    var textColor: UIColor = UIColor.label
    var tintColor: UIColor = UIColor.label
    let onLineCountChange: (Int) -> Void
    let onLongPasteText: (String) -> Void

    private static let minHeight: CGFloat = 34
    private static let font = UIFont.systemFont(ofSize: 14)

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> PasteInterceptingTextView {
        let textView = PasteInterceptingTextView()
        textView.delegate = context.coordinator
        textView.backgroundColor = .clear
        textView.font = Self.font
        textView.textColor = textColor
        textView.tintColor = tintColor
        textView.textContainerInset = UIEdgeInsets(top: 6, left: 0, bottom: 6, right: 0)
        textView.textContainer.lineFragmentPadding = 4
        textView.isScrollEnabled = maxHeight == nil
        textView.showsVerticalScrollIndicator = maxHeight == nil
        textView.keyboardDismissMode = .interactive
        textView.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let placeholderLabel = UILabel()
        placeholderLabel.font = Self.font
        placeholderLabel.textColor = placeholderColor
        placeholderLabel.numberOfLines = 1
        placeholderLabel.translatesAutoresizingMaskIntoConstraints = false
        textView.addSubview(placeholderLabel)
        NSLayoutConstraint.activate([
            placeholderLabel.leadingAnchor.constraint(equalTo: textView.leadingAnchor, constant: 4),
            placeholderLabel.trailingAnchor.constraint(lessThanOrEqualTo: textView.trailingAnchor, constant: -4),
            placeholderLabel.topAnchor.constraint(equalTo: textView.topAnchor, constant: 6),
        ])
        context.coordinator.placeholderLabel = placeholderLabel
        return textView
    }

    func updateUIView(_ uiView: PasteInterceptingTextView, context: Context) {
        context.coordinator.parent = self
        uiView.onLongPasteText = { pasted in
            onLongPasteText(pasted)
        }
        if uiView.text != text {
            uiView.text = text
        }
        uiView.isEditable = isEnabled
        uiView.isSelectable = true
        uiView.textColor = textColor
        uiView.tintColor = tintColor
        context.coordinator.placeholderLabel?.text = placeholder
        context.coordinator.placeholderLabel?.textColor = placeholderColor
        context.coordinator.placeholderLabel?.isHidden = !text.isEmpty

        if maxHeight == nil {
            if !uiView.isScrollEnabled {
                uiView.isScrollEnabled = true
                uiView.showsVerticalScrollIndicator = true
            }
        }
        context.coordinator.reportLineCount(for: uiView)
    }

    func sizeThatFits(
        _ proposal: ProposedViewSize,
        uiView: PasteInterceptingTextView,
        context: Context
    ) -> CGSize? {
        let width = proposal.width ?? uiView.bounds.width
        guard width > 0 else { return nil }
        if let maxHeight {
            let fitting = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            let clamped = min(max(fitting.height, Self.minHeight), maxHeight)
            let shouldScroll = fitting.height > maxHeight
            if uiView.isScrollEnabled != shouldScroll {
                uiView.isScrollEnabled = shouldScroll
                uiView.showsVerticalScrollIndicator = shouldScroll
            }
            context.coordinator.reportLineCount(for: uiView, availableWidth: width)
            return CGSize(width: width, height: clamped)
        } else {
            let height = proposal.height ?? max(Self.minHeight, uiView.contentSize.height)
            return CGSize(width: width, height: max(Self.minHeight, height))
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: ComposerTextEditorView
        weak var placeholderLabel: UILabel?
        private var lastReportedLineCount = 1

        init(parent: ComposerTextEditorView) {
            self.parent = parent
        }

        func textViewDidChange(_ textView: UITextView) {
            let updated = textView.text ?? ""
            placeholderLabel?.isHidden = !updated.isEmpty
            if parent.text != updated {
                parent.text = updated
            }
            reportLineCount(for: textView)
        }

        func reportLineCount(for textView: UITextView, availableWidth: CGFloat? = nil) {
            let width = availableWidth ?? textView.bounds.width
            guard width > 0 else { return }
            let fitting = textView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            let insets = textView.textContainerInset.top + textView.textContainerInset.bottom
            let lineHeight = (textView.font ?? ComposerTextEditorView.font).lineHeight
            guard lineHeight > 0 else { return }
            let lines = max(1, Int(round((fitting.height - insets) / lineHeight)))
            if lines != lastReportedLineCount {
                lastReportedLineCount = lines
                DispatchQueue.main.async { [weak self] in
                    self?.parent.onLineCountChange(lines)
                }
            }
        }
    }
}
