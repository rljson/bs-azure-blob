<!--
@license
Copyright (c) rljson

Use of this source code is governed by terms that can be
found in the LICENSE file in the root of this package.
-->

# Import the version file with its extension

## Motivation

- The build of `main` failed after the release of 0.1.0: `tsc` refused
  the test of the version file
- `main` shall build and pass its tests again

## Strategy

- Change the one import that `tsc` names; nothing else

## Implementation

- `test/bs_azure_blob_version.spec.ts` imports
  `../src/bs_azure_blob_version.ts` instead of
  `../src/bs_azure_blob_version`
- With `moduleResolution` `nodenext`, `tsc` requires the extension of a
  relative import (TS2835); the other imports of the repo have it
- `tsc --noEmit` failed before the change and passes after it

## Open Points

- None; the published code of 0.1.0 is the same, only a test changed
