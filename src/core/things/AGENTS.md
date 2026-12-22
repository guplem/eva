# Things

- `engine/` is a copy of the engine of the Things app, which is written in Dart. Do not correct or tidy it: the golden tests compare it with the original. Put a behavior that only Eva has outside `engine/`.
- To copy a newer original, follow `tools/things-golden/README.md`. CI never runs that Dart program.
- Run each write in `exclusive`, the queue of the vault sync. Run a pass that waits for Google outside it, and queue only its writes.
