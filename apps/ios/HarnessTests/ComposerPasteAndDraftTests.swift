import XCTest
@testable import Harness

final class ComposerPasteAndDraftTests: XCTestCase {
    func testPreviewUsesAuthenticatedEndpointForRelativeResources() {
        let slides = ReaderTarget(artifactId: "a", fileId: "f", fileName: "slides.HTML")
        XCTAssertTrue(slides.isHTML)
        XCTAssertEqual(slides.readerURL?.path, "/api/agent/artifacts/a/preview")
        XCTAssertEqual(ReaderTarget(fileId: "f").readerURL?.path, "/api/agent/files/f/preview")
        XCTAssertNil(ReaderTarget(fileId: "../other").readerURL)
    }

    func testRichReplyCopyKeepsCardOrderAndHidesRawPayload() {
        let text = ReplyPart(text: "说明", title: "", detail: "", toolID: "", bars: false, points: [])
        let chart = ReplyPart(text: "", title: "指数走势", detail: "", toolID: "tool", bars: false, points: [])
        let fallback = ReplyPart(text: "未知结果", title: "卡片", detail: "raw", toolID: "", bars: false, points: [])
        XCTAssertEqual([text, chart, fallback].copyText, "说明\n指数走势\n未知结果")
    }

    func testChartCoordinatesAreStableForNegativeAndFlatValues() {
        XCTAssertEqual(replyFraction(2, low: 2, high: 2), 0.5)
        XCTAssertEqual(replyFraction(-2, low: -4, high: 4), 0.25)
    }

    func testRegenerateOnlyLatestPersistedIdleReply() {
        XCTAssertTrue(canRegenerateReply("a", latest: "a", submitting: false))
        XCTAssertFalse(canRegenerateReply("b", latest: "a", submitting: false))
        XCTAssertFalse(canRegenerateReply("a", latest: "a", submitting: true))
        XCTAssertFalse(canRegenerateReply("live:r", latest: "live:r", submitting: false))
    }

    func testOnlyConfirmedExpiryCanClearCurrentCredential() {
        XCTAssertFalse(SessionCredential.shouldExpire(status: 503, currentCookie: "a", requestCookie: "a"))
        XCTAssertFalse(SessionCredential.shouldExpire(status: 401, currentCookie: "b", requestCookie: "a"))
        XCTAssertTrue(SessionCredential.shouldExpire(status: 401, currentCookie: "a", requestCookie: "a"))
        XCTAssertFalse(isPersistedReply("create-failure:s:assistant"))
    }

    func testCredentialMigrationRequiresSuccessfulKeychainWrite() {
        var removed = false
        XCTAssertNil(SessionCredential.valid(""))
        XCTAssertNil(SessionCredential.valid("a; b"))
        XCTAssertNil(SessionCredential.migrated("old", store: { _ in false }, remove: { removed = true }))
        XCTAssertFalse(removed)
        XCTAssertEqual(SessionCredential.migrated("old", store: { $0 == "old" }, remove: { removed = true }), "old")
        XCTAssertTrue(removed)
    }

    func testBackgroundInvalidatesQueuedNetworkCallbacks() {
        var lifecycle = RecoveryLifecycle()
        let old = lifecycle.activeEpoch
        XCTAssertNotNil(old)
        lifecycle.background()
        XCTAssertNil(lifecycle.activeEpoch)
        lifecycle.foreground()
        XCTAssertNotNil(lifecycle.activeEpoch)
        XCTAssertNotEqual(old, lifecycle.activeEpoch)
    }

    func testSteerAndRetry() {
        var state = ComposerState(composerTextMode: "steer", submitting: true)
        XCTAssertTrue(state.canSubmitText("追加"))
        XCTAssertFalse(state.canSubmitText(" "))
        state.attachmentItems = [ComposerAttachmentItem(id: "f", fileName: "a", status: "failed")]
        XCTAssertFalse(state.canSubmitText("追加"))
        state.composerTextMode = "new-run"
        state.submitting = false
        XCTAssertFalse(state.canSubmitText("发送"))
        state.attachmentItems[0].status = "ready"
        XCTAssertTrue(state.canSubmitText("发送"))
    }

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
