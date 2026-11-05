# @5dcol/core

Core game logic for 5dcol, an open-source web implementation of 5D Chess.

This package contains the rules, game-state model, move generation, checkmate
detection, and 5dpgn/FEN import/export utilities used by the frontend and
backend.

## Engine Interoperability

`@5dcol/core/fiveDUCI` provides pure protocol helpers, without bundling or
running an engine:

- `formatPosition(state)` sends an explicit 5DFEN root and the full action
  history. It preserves Turn Zero, board size, unmoved flags, action order and
  odd/even timeline layout. Pending moves are deliberately unsupported.
- `parseAction(text, state)` validates a complete LAN action against core rules.
- `parseBestmove(text, state)` accepts a `bestmove ...` response or returns
  `null` for `nobestmove`. A missing result is not proof of checkmate.
- `parsePrincipalVariation(text, state)` replays whole actions separated by
  `submit`. Invalid moves or unsupported underpromotions throw without mutating
  the input state; the current core supports automatic queen promotion only.

LAN line indices are dense integers, not the display labels in FEN. For
example, black's zero line is `-0` in even-layout FEN and `-1` in LAN. Helpers
perform this conversion and use the actual board height for ranks.

`GameState.applyLegalAction(state, action)` applies a complete action without
replaying earlier history. It checks frontier sources, move legality, submission
of the present and king safety, and returns a new state. Unlike permissive
historical record recovery, it is intended for new actions from an engine or
other untrusted producer.

Providers must separately declare and enforce their supported board sizes,
pieces, coordinate limits, search budgets and cancellation behavior. Protocol
support does not imply that every engine supports every core position.
