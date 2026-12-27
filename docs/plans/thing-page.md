# Plan: three modes for a Thing in Files (#1570)

## Work

1. `thing-words.ts`: the words of each field, with unit tests.
2. `ThingFacts.tsx`: the page to read. `ThingView` gets a `mode` and shares its state, its actions and its reads with both modes. The page of Eva's work keeps the form.
3. `thing-mode.ts`: the mode in which the next Thing opens, for a new Thing and after a rename.
4. `FilePreview` and `FileText`: a mode in place of `raw`. The bar gets the room of three modes.
5. The guide, the design guide, the scenes of the captures and the browser tests.

## Gaps

- **How a mode survives a new address.** Decided: a small module names the path and its mode, and the next preview of that path takes it once. Files does the same with `editOnOpen` for a new file.
- **Where Complete, Reject, Delete and Restore go.** Decided: under the title, in the same place as in Form, so they do not jump between modes.
- **What a field with no value shows.** Decided by the issue: nothing, but "When" says "At any time" and "How often" says "Once".
- **The days left of a done Thing.** Decided: they do not show, because nothing is late any more.

No gap needs the owner.
