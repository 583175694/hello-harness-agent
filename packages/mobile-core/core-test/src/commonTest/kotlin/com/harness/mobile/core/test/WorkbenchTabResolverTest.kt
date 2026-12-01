package com.harness.mobile.core.test

import com.harness.mobile.core.api.ArtifactRef
import com.harness.mobile.core.api.MobileWorkbenchSnapshot
import com.harness.mobile.core.api.WorkbenchTabResolver
import kotlin.test.Test
import kotlin.test.assertEquals

class WorkbenchTabResolverTest {
    @Test
    fun activityOnlyWhenEmpty() {
        val snap = MobileWorkbenchSnapshot()
        assertEquals(listOf("activity"), WorkbenchTabResolver.visibleTabs(snap))
    }

    @Test
    fun onlyActivityAndArtifactTabsVisible() {
        val snap =
            MobileWorkbenchSnapshot(
                sources = listOf(com.harness.mobile.core.api.MobileWorkbenchSource("t", "https://x", "s")),
                reportMarkdown = "# Report",
                deliverableFiles =
                    listOf(
                        ArtifactRef(
                            artifactId = "a",
                            fileId = "f",
                            fileName = "x.md",
                        ),
                    ),
            )
        assertEquals(listOf("activity", "artifact"), WorkbenchTabResolver.visibleTabs(snap))
    }

    @Test
    fun coerceFallsBackToActivityWhenInvalidOrRemoved() {
        val snap =
            MobileWorkbenchSnapshot(
                sources = listOf(com.harness.mobile.core.api.MobileWorkbenchSource("t", "https://x", "s")),
                initialView = "sources",
            )
        assertEquals("activity", WorkbenchTabResolver.coerceActiveTab(snap, "context"))
        assertEquals("activity", WorkbenchTabResolver.coerceActiveTab(snap, "report"))
        assertEquals("activity", WorkbenchTabResolver.coerceActiveTab(snap, "sources"))
    }
}
