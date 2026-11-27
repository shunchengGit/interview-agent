# Interview Agent

Desktop assistant for live interviews: transcribes both sides of the call, answers the
interviewer's questions automatically, and answers from a screenshot on request.
Accounts are issued by an administrator; usage is billed per interview minute.

## Layout

| Path | What | Status |
|---|---|---|
| `apps/desktop` | Electron client (TypeScript, React) | Imported from Meetingly, not yet adapted |
| `services/relay` | Model gateway: holds provider keys, streams answers | Imported from Meetingly, not yet adapted |
| `services/api` | Accounts, login, balance, per-minute billing (MySQL) | Core done, see `docs/api.md` |
| `apps/admin` | Admin console: issue accounts, top up balances | To be written |
| `prototype` | Clickable HTML prototype of the client | Reference for the UI |
| `docs/upstream` | Meetingly's original README and images | Reference only |

See `UPSTREAM.md` for where the imported code came from and what must change before release.

## Develop

```bash
cd apps/desktop
npm install
npm run fetch:asr   # speech engine for this platform (not committed)
npm run dev
```

```bash
cd services/relay
npm ci
npm test
```

Open `prototype/index.html` in a browser for the UI prototype (test account `demo` / `123456`).

## Rules

- `main` is protected. Work on a branch and open a pull request; CI must pass.
- No secrets in the repository. Provider keys and database passwords are server-side environment variables only.
- Large binaries are not committed: the transcription engine is fetched at build time, speech models download at runtime.

## License

Apache-2.0. Derived from Meetingly; see `NOTICE`.
