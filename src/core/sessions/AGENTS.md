# Sessions

- Put no `await` between the check that a chat is free and the mark that it is busy. Otherwise a second turn can start (lesson 49).
- A turn reads the record of its chat at its start (lesson 48). Read the record again before you save it at the end: a rename or the delete of a branch can change it meanwhile (#1288, #1312).
- Redact an event before you keep it, not only before you send it. The history shows it again later (lesson 95).
- Before you delete or close a chat, check `isActive`, not `isBusy`. Only `isActive` also counts a message that waits for its turn.
