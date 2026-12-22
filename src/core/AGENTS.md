# Core

## Services

- `eva.ts` makes the services, joins them, and orders their start, tick and stop. Put all other work in a service, in the folder of its module.
- Give a service all that it needs through its options, so a test builds it with no `Eva`. The options hold values, shared parts such as `LiveSettings`, and callbacks to other services.
- Put a constant that two services need, such as a problem key, in a small file of its own.
- The order in the constructor of `Eva` matters, and so does the order of the event listeners. Read the comments there before you move a line.
- `config` and `secrets` in the options of `Eva` are the values of the start. `LiveSettings` holds the values of now.
- Read a live value at each call, not once in a constructor. Use a start value only for a setting that waits for a restart.

## Use cases

- A use case is one operation that a person, an agent or a timer starts. It uses two or more folders of `src/core/`, and the order of its steps matters. Example: `GiveWorkToProject`. A turn of a chat is not one: use cases send turns.
- Write a use case only for such an operation. Keep each other operation as a method of its class.
- Put it in `src/core/<module>/use-cases/<verb>-<object>.ts`. Give it one public method, `run`, that reads as the list of its steps.
- Keep no state between two runs. Shared state, such as the reserved clones, stays in a part that the use case gets.
- Never call a use case from a use case, also not through a callback or a service. Return what the second one needs, and let the caller run it.
- Move a step that two use cases need to a part of the module.
- The check sees only imports. Look for the other calls in the review.
- Convert an old operation only when you change it for another reason.

## Files and git

- Resolve a path that comes from a model, a page or a link first. Then check that it is inside its folder (lesson 72).
- Follow no symbolic link in a walk through the vault: a link can point out of it. See `src/core/files/vault-files.ts`.
- Use `--no-optional-locks` for a `git status` or a `git diff` that can run while a commit runs. Otherwise it takes `index.lock`, and the commit fails.
- A git that a hard stop ends can leave `index.lock` behind (lesson 81).
