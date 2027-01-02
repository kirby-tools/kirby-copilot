# Kirby Copilot

Commercial Kirby CMS plugin for AI-assisted content generation in the Kirby Panel.

Use the terms from `GLOSSARY.md`. Decisions are in `docs/adr/`.

## Commands

```bash
composer test
composer csfix         # lives in tools/phpcs/vendor/bin/, not vendor/bin/
pnpm run test --run
pnpm run test:types
pnpm run test:proxy-matrix  # after a change to the proxy; needs Docker
pnpm run lint
pnpm run build         # only the release commits index.js and index.css
pnpm run build:assets  # only the release commits assets/
```

## Conventions

- `__PLAYGROUND__` is a build-time constant defined in `kirbyup.config.js`.
- `src/panel/site.ts` feeds kirby.tools' Panel mocks.
- A change to what the Panel or PHP sends a provider, or reads back, gets a live run through a throwaway script in `tests/tmp/`, with the keys in `.env`: mocked tests miss what a provider rejects.
- Generation favors quality over speed; only inline suggestions are tuned for speed.
- A generation run that fails only on a lite model, such as Gemini Flash-Lite, gets no change in the code.
- An agent tool, result field, or description clause covers only what the agent can't derive or try itself: data it can't see, a guarantee only the server gives, a bug it would run into.
