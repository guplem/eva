# Plan for #1590: a mark for a Thing in the file lists

1. Core: `src/core/things/thing-states.ts` gives the state of each Thing file of both owners, with no description. `Things.fileStates()` redacts it. `GET /api/things/states` answers it.
2. Client: `client/things/thing-marks.ts` turns a state into a word, a sign and a tone, and keeps one shared read of the states. `ThingMark.tsx` draws the checkbox.
3. `FileIcon` takes the vault path, and shows `ThingMark` for a `.thing.md` file.
4. A smart name drops the whole `.thing.md` end.
5. The marks read again after `things_changed`, on the minute tick of a session, and when the Files page gets a new answer. So a raw save, a rename and a delete show too.
6. Docs: `reference.md`, `how-eva-works.md` and the EVE guide.

## Gaps

None is open. The issue lists each assumption. `stateOf` settles the words and the tones. `ThingRow` settles that Off comes before the state.
