# Sessions

- Put no `await` between the check that a chat is free and the mark that it is busy. Otherwise a second turn can start (lesson 49).
- A turn uses the record of its chat as it was at the start: a change of the model counts for the next turn (lesson 48). Read the record again before you save it at the end, because it can change during the turn (#1312).
- Redact an event before you keep it, not only before you send it. The history shows it again later (lesson 95).
- Before you delete or close a chat, check `isActive`, not `isBusy`. Only `isActive` also counts a message that waits for its turn.
