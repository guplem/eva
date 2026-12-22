# Core

## Services

- `eva.ts` makes the services, joins them, and orders their start, tick and stop. Put all other work in a service, in the folder of its module.
- Give a service all that it needs through its options, so a test builds it with no `Eva`. The options hold values, shared parts such as `LiveSettings`, and callbacks to other services.
- Put a constant that two services need, such as a problem key, in a small file of its own.
- The order in the constructor of `Eva` matters, and so does the order of the event listeners. Read the comments there before you move a line.
- `config` and `secrets` in the options of `Eva` are the values of the start. `LiveSettings` holds the values of now.
- Read a live value at each call, not once in a constructor. Use a start value only for a setting that waits for a restart.

## Files and git

- Resolve a path that comes from a model, a page or a link first. Then check that it is inside its folder (lesson 72).
- Follow no symbolic link in a walk through the vault: a link can point out of it. See `src/core/files/vault-files.ts`.
- Use `--no-optional-locks` for a `git status` or a `git diff` that can run while a commit runs. Otherwise it takes `index.lock`, and the commit fails.
- A git that a hard stop ends can leave `index.lock` behind (lesson 81).
