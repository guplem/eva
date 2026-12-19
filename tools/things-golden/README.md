# Golden cases of the Things engine

Eva's Things engine (`src/core/things/engine/`) is a copy of `things_core`, the engine of the Things app (`guplem/Things`, `packages/things_core/`). This program proves the copy. It runs the Dart original on several thousand inputs from a fixed seed, and writes each input with its answer to `test/fixtures/things-golden/`. The tests in `test/unit/core/things/engine/golden-*.test.ts` give the same inputs to the copy and expect the same answers.

CI never runs Dart. The case files are committed.

## Build the cases again

Do this after a change to the generator, or to move to a newer commit of the original.

1. Install the Dart SDK, version 3.10 or newer, from `https://dart.dev/get-dart`.
2. To copy a newer original, change `ref` in `pubspec.yaml` to its commit.
3. Run these commands from this folder:

   ```sh
   dart pub get
   dart run bin/generate.dart ../../test/fixtures/things-golden
   ```

4. Run `bun test test/unit/core/things/engine/` from the root of the repository.

The seed is fixed, so the same generator and the same original always write the same files.

## Limits of the cases

- Every date is a `TZDateTime` of the Dart package `timezone`, as the `things` CLI passes them. Eva always works in the person's zone, so the copy has no "plain local date" path.
- The zone data of the Dart package has no clock changes after 2037. Bun's data has them. So the cases stay before 2037, and `zones.json` checks that both data sets agree on every clock change from 2023 to 2028.
- A new Need or a new weekly window gets a random id. The cases name such a Need by its name.
