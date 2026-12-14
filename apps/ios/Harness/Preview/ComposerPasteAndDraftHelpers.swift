import Foundation

enum ComposerDraftSessionTransition {
    static let landingSessionKey = "core-landing"

    struct Result: Equatable {
        let draft: String
        let draftsBySession: [String: String]
        let consumedMaterialization: Bool
    }

    /// 区分「新对话物化（core-landing -> 新建空会话）」与「主动切换会话」，避免上传首张图片/附件时清空已输入草稿。
    static func resolve(
        oldKey: String,
        newKey: String,
        currentDraft: String,
        draftsBySession: [String: String],
        pendingLandingMaterialization: Bool
    ) -> Result {
        var updatedDrafts = draftsBySession
        if oldKey == landingSessionKey && newKey != landingSessionKey && pendingLandingMaterialization {
            updatedDrafts.removeValue(forKey: landingSessionKey)
            return Result(
                draft: currentDraft,
                draftsBySession: updatedDrafts,
                consumedMaterialization: true
            )
        }
        if !oldKey.isEmpty {
            if currentDraft.isEmpty {
                updatedDrafts.removeValue(forKey: oldKey)
            } else {
                updatedDrafts[oldKey] = currentDraft
            }
        }
        let nextDraft = updatedDrafts[newKey] ?? ""
        return Result(
            draft: nextDraft,
            draftsBySession: updatedDrafts,
            consumedMaterialization: false
        )
    }
}

enum ComposerPasteHelper {
    /// 与 Web 端 `AGENT_UI_BEHAVIOR.longPasteThresholdCodePoints` 保持一致。
    static let longPasteThresholdCodePoints = 4_000

    static func exceedsLongPasteThreshold(_ text: String) -> Bool {
        text.unicodeScalars.count > longPasteThresholdCodePoints
    }

    static func nextPastedTextFileName(existingNames: [String]) -> String {
        let used = Set(existingNames)
        if !used.contains("pasted-text.txt") {
            return "pasted-text.txt"
        }
        var index = 2
        while true {
            let candidate = "pasted-text-\(index).txt"
            if !used.contains(candidate) {
                return candidate
            }
            index += 1
        }
    }
}
