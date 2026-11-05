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
