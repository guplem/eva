# Projects

- Before Eva's own git runs in a clone, call `guardRepository`, and pass its `GuardedEnvironment`. A chat can write the git files of its clone, and Eva's git runs outside the sandbox with the GitHub token (#1131).
- A choice of a clone waits for git. Run each choice in the queue of its project, and mark the clone as taken there. Otherwise two chats get the same working tree (lesson 49).
