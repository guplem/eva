# Core

## Services

- `eva.ts` makes the services, joins them, and orders their start, tick and stop. Put all other work in a service, in the folder of its module.
- Give a service all that it needs through its options: values, shared parts such as `LiveSettings`, and one callback for each call to another service. A test then builds it with no `Eva`.
- Add each new service to `services` in `.dependency-cruiser.cjs`. The check keeps only the listed services apart.
- Put a constant that two services need, such as a problem key, in a small file of its own.
- The order in the constructor of `Eva` matters, and so does the order of the event listeners. Read the comments there before you move a line.
- `config` and `secrets` in the options of `Eva` are the values of the start. `LiveSettings` holds the values of now. Read a live value at each call, not once in a constructor. Use a start value only for a setting that waits for a restart.

## Files and git

- Resolve a path that comes from a model, a page or a link before you check that it is inside its folder. A walk through the vault follows no symbolic link: a link can point out of the vault (lesson 72).
- Give each `git status`, and each diff of the working files, `--no-optional-locks`. Otherwise it can take `index.lock`: a commit at the same time fails, and a timeout leaves the lock behind (lesson 81).
