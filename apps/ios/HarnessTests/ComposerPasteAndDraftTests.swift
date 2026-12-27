import XCTest
@testable import Harness

final class ComposerPasteAndDraftTests: XCTestCase {
    func testOnlyVisibleReadyAttachmentsCanBeSent() {
        var items = [ComposerAttachmentItem(id: "pending", fileName: "a", status: "uploading")]
        XCTAssertNil(items.readyAttachmentIds)
        XCTAssertEqual(items.pendingUploadIndex("pending"), 0)
        items.removeAll()
        XCTAssertNil(items.pendingUploadIndex("pending"))
        XCTAssertEqual(items.readyAttachmentIds, [])
        items.append(ComposerAttachmentItem(id: "new", fileName: "b"))
        XCTAssertNil(items.pendingUploadIndex("pending"))
        XCTAssertEqual(items.readyAttachmentIds, ["new"])
    }

    func testLandingMaterializationPreservesDraftAndClearsLandingSlot() {
        let initialDrafts: [String: String] = ["existing-session": "old draft"]
        let result = ComposerDraftSessionTransition.resolve(
            oldKey: ComposerDraftSessionTransition.landingSessionKey,
            newKey: "session-123",
            currentDraft: "hello before image",
            draftsBySession: initialDrafts,
            pendingLandingMaterialization: true
        )

        XCTAssertEqual(result.draft, "hello before image")
        XCTAssertTrue(result.consumedMaterialization)
        XCTAssertNil(result.draftsBySession[ComposerDraftSessionTransition.landingSessionKey])
        XCTAssertEqual(result.draftsBySession["existing-session"], "old draft")
    }

    func testExplicitSessionSwitchSavesAndRestoresDrafts() {
        let step1 = ComposerDraftSessionTransition.resolve(
            oldKey: "session-a",
            newKey: "session-b",
            currentDraft: "draft a",
            draftsBySession: ["session-b": "draft b"],
            pendingLandingMaterialization: false
        )
        XCTAssertEqual(step1.draft, "draft b")
        XCTAssertEqual(step1.draftsBySession["session-a"], "draft a")
        XCTAssertFalse(step1.consumedMaterialization)

        let step2 = ComposerDraftSessionTransition.resolve(
            oldKey: "session-b",
            newKey: ComposerDraftSessionTransition.landingSessionKey,
            currentDraft: step1.draft,
            draftsBySession: step1.draftsBySession,
            pendingLandingMaterialization: false
        )
        XCTAssertEqual(step2.draft, "")
    }

    func testExceedsLongPasteThresholdUsesUnicodeScalars() {
        let atThreshold = String(repeating: "你", count: ComposerPasteHelper.longPasteThresholdCodePoints)
        XCTAssertFalse(ComposerPasteHelper.exceedsLongPasteThreshold(atThreshold))

        let overThreshold = atThreshold + "!"
        XCTAssertTrue(ComposerPasteHelper.exceedsLongPasteThreshold(overThreshold))
    }

    func testNextPastedTextFileNameDeduplicatesSequentially() {
        XCTAssertEqual(ComposerPasteHelper.nextPastedTextFileName(existingNames: []), "pasted-text.txt")
        XCTAssertEqual(
            ComposerPasteHelper.nextPastedTextFileName(existingNames: ["pasted-text.txt"]),
            "pasted-text-2.txt"
        )
        XCTAssertEqual(
            ComposerPasteHelper.nextPastedTextFileName(existingNames: ["pasted-text.txt", "pasted-text-2.txt"]),
            "pasted-text-3.txt"
        )
    }
}
