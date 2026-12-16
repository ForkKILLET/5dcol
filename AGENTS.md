# AGENTS.md

## Project Overview

- The project is an online version of the game "5D Chess With Multiverse Time Travel".
- The project is a monorepo managed with pnpm workspaces.
- The project consists of 4 main packages:
  - `core`: core 5D Chess game logic and 5DPGN utilities.
  - `shared`: shared protocol types and zod schemas.
  - `frontend`: Vue web application for the game UI.
  - `backend`: Fastify backend for online rooms, matches, and studies.
- The package toolchain is Vite-based.

## Project Workflow

- Codex manages both frontend and backend dev servers; do not assume the user has started them.
- Check ports 5160 (frontend) and 5161 (backend), reuse existing project dev servers, and start missing ones when needed. Do not run builds.
- For efficiency, only run checks for larger changes or before committing, and limit them to the necessary packages.
- Prefer targeted type checks when verification is needed:
  - `pnpm -F @5dcol/core check`
  - `pnpm -F @5dcol/shared check`
  - `pnpm -F @5dcol/frontend check`
  - `pnpm -F @5dcol/backend check`
- After each completed task, commit its changes without asking first. Keep unrelated worktree changes out of the commit. Push only when requested.
- Follow the existing commit message style, such as `feat(frontend): ...` and `fix(core, frontend): ...`.
- When changing backend behavior, APIs, deployment/runtime behavior, or anything that affects the published backend Docker image, update `packages/backend/package.json` according to semver so `/health` reports a meaningful server version.
- Documents under `work/` are planning notes, should be written in Chinese, and normally should not be committed.
