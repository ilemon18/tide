# Unreleased

- Fix false graph lanes at located/paged boundaries with bounded lane seeds and compact overflow lane state; discard orphaned seed lanes at the complete oldest-first boundary. Keep the disconnected working-tree marker visible before commits in oldest-first mode and connect it only on the newest-first first page when HEAD is loaded.
