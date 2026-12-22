# Projects

- Before Eva's own git runs in a clone, call `guardRepository`, and pass its `GuardedEnvironment`. A chat can write the git files of its clone, and Eva's git runs outside the sandbox with the GitHub token (#1131).
- A choice of a clone waits for git. Run each choice in `ClonePool.oneCloneChoiceAtATime`. Create the chat there too, or reserve the clone in `CloneUse`. Otherwise two chats get the same working tree (lesson 49).
