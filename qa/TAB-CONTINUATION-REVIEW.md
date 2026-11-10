# Destination continuation verification

Destination preparation now waits for page loading and an authenticated launcher connection before capturing context or reporting an open-only task complete. Attachment is deduplicated by tab/document, and existing authenticated launchers are reused. Navigation invalidates stale grants. Attachment errors after a dispatched tab action preserve history and never trigger another tab creation.

Optional automatic continuation defaults off. Settings requests <all_urls> directly from a user click, requires stored opt-in plus actual Chrome permission, handles denial/revocation, and removes the optional grant when disabled. Tab discovery remains a separate feature.

The complete regression suite passed 113 tests. After the final launcher-reuse adjustment, the attachment, tab/orchestration and messaging suites passed 26 tests. The launcher build completed. Syntax checking is run separately.

Installed Chrome was reloaded and the new disabled Settings control was verified. The user explicitly approved all-site access for testing. The browser tool's automatic permission review timed out twice while handling the permission setting, so the Chrome grant and cross-origin live-provider flow remain unverified. A later escalation review also failed with Bad Request before executing the bundled final command. The unaffected build and targeted tests were completed in the normal workspace sandbox.

Manual acceptance uses http://127.0.0.1:3000/tests/tabs-start.html and http://localhost:3000/tests/tabs-destination.html. Enable tab actions and automatic continuation, close the panel, and request opening the localhost destination and clicking Finish demo. Verify that the robot follows and that the destination displays its local completion message.
