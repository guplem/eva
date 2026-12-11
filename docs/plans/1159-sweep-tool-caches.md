# Remove the package caches of chats that no longer exist (#1159)

## Why

Since #1149, each chat folder has its own package caches in `<instance>/state/tool-caches/<key>/`. Nothing removes them, so they grow with each clone. A cache of npm or pip can hold hundreds of megabytes.

## Plan

1. Add `src/core/tool-caches.ts`:
   - `removeToolCache(cacheRoot, area)` deletes the folder and the script of one area.
   - `sweepToolCaches(cacheRoot, now, inUse)` deletes each folder and script with no use for 30 days.
2. Run the sweep in `cleanUpIfDue` in `src/core/eva.ts`. Skip the areas of the active chats.
3. In `ProjectWork.deleteClone`, delete the cache of the clone after the clone folder.
4. Update `docs/guide/reference.md` (shell wall caches) and `docs/guide/how-eva-works.md` if it names housekeeping.

## Gaps and decisions

- **When does the sweep run?** In the daily housekeeping, `cleanUpIfDue`. Its first run is the first background tick, one minute after the start. It already removes old logs and scratch files. So no new start step.
- **What is "use"?** `prepareToolCaches` writes `<key>.sh` again at the start of each turn. The script's change time is the last use. A folder with no script uses its own change time.
- **How does a running chat keep its cache?** Its script is new, because the turn wrote it at its start. Also, the sweep skips the area of each active chat. The sweep is synchronous, so no turn starts between the check and the delete.
- **Delete clone and a running chat.** `deleteClone` already refuses while a chat of the clone is active.
- **A failed delete,** such as a file that Windows holds. Eva logs nothing and tries again the next day. A partial cache is safe: each tool checks the files it reads.
