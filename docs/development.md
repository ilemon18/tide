# Development

Desktop development requires Node.js 22.12+, pnpm 10, a stable Rust toolchain, and Tauri's native
prerequisites for the target operating system.

```sh
pnpm install
pnpm tauri dev
```

Development and debug bundles use `Tide Dev` and `com.aitify.tide.dev`, with separate app storage
from the installed production app. `pnpm app:build` builds a debug macOS app; `pnpm app:build:win`
builds a debug Windows installer. Published release builds use the production identifier.

The product website is a separate Vite entry point:

```sh
pnpm site:dev
pnpm site:build
pnpm site:preview
```

See [website development and Vercel deployment](website.md) for source boundaries, published
metadata, screenshots, and deployment settings. The website build does not require Rust or desktop
compilation.

Follow [AGENTS.md](../AGENTS.md) for routed documentation, changes, and verification rules. Keep
feature history linear: fetch upstream and use pull/rebase rather than merge commits. Human-readable
release notes belong in [changes/unreleased.md](../changes/unreleased.md); released history is
generated.
