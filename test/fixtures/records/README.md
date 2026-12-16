# Record fixtures

Shared PGN, 5DPGN, and FEN fixtures belong in this directory when more than one
workspace package may need them. Keep the files as source-format test data and
put package-specific expectations in the package that owns the behavior.

Tests should resolve fixtures relative to their source file instead of relying
on the process working directory. For example:

```ts
const fixtureUrl = new URL('../../../test/fixtures/records/example.5dpgn', import.meta.url)
```

Fixtures used by only one package may remain next to that package's tests.

`many-timelines-escape.5dpgn` reproduces a reported checkmate-search freeze.
Despite the pressure after White's final action, Black is not checkmated:
`(2T7)f8(2T6)g8` is a legal complete action that moves the present backwards.
Tests should validate the escape rather than assume this position is mate.

`kairos-timeline-hints.5dpgn` is a reported game with optional timeline creation
hints, both positive and negative, and a two-move White turn at move 19.

`london.5dpgn` is a recovery export from an online London study, preserved as
reported. It mixes display and internal negative timeline indices: the mainline
uses `(-2T11)` for the first Black-created timeline (`-1L`). Tests cover importing
the old recovery file, replaying its mainline, and round-tripping the full tree
through the normal exporter without losing its nested branches or comments.

`engine-multi-board.5dpgn` requires White to move on both `0L` and `+2L`.
The intervening timelines start on Black's turn with no White-to-move history,
so a single king jump cannot advance both mandatory boards. Engine match tests
use it to exercise ordered multi-move playback and cancellation before submit.

`analysis-branch.5dpgn` is a short standard opening with five committed positions
(including the initial position). Batch analysis tests use it to verify range
selection, serial search, cache reuse and curve-to-cursor navigation without
changing the original record.
