# Unreleased

- Fix real-time Git status/graph synchronization (relative watcher filtering, submodule/worktree tracking, persistent polling, race guards, diffEpoch updates), prevent macOS WKWebView terminal dropped keystrokes and focus loss, fix editor rename/replace/split-pane/search bugs, and polish shell, menu, dialog, and status-bar interactions.

- Show public GitHub stars in the website header and scroll light/dark demo rows in opposite directions, pausing hidden or inactive animation work.

- Add the independent Tide product website with real light/dark demo screenshots, feature introductions, published release notes, mobile-safe platform selection, and Vercel deployment configuration; refresh both READMEs.

- Complete Git UI regression coverage and prevent late checkout refreshes from clearing a newer Git operation's busy state.

- Keep Git panels, branches and the graph in sync after terminal/agent changes, recover open files on focus, and protect dirty buffers from being overwritten by external edits.
- Simplify stash preview actions, refresh the status-bar branch after checkout and support squashing selected commits into the first selected commit.
- Isolate development and debug app identity and data from installed Tide.
- Add a GitGT full-client link to Git Graph More and an About tab in Git settings.
- Restore the status-bar Pull action and route macOS Finder “Open with Tide” file URLs through the queued file-open flow.
- Consolidate project skills around canonical `.ai/skills` procedures, enforce thin agent wrappers, clarify verify/release boundaries, and add a skills index.
- Retry update failures from a fresh release check so a newer package is downloaded instead of the previously failed one.
- Add a General setting to hide the favorite-files status-bar entry; the command, list and Welcome section remain available.
- Move the `settings.json` display from About into the configuration import/export card.
- Show the Source Control commit identity as user icon plus name beside the remote eye, without the email.
- Centre Quick Open file selections in Explorer with the same reveal behaviour as double-clicking a file tab.
