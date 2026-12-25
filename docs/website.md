# Tide product website

The independent website lives in `site/`. It uses the repository's Vite/TypeScript toolchain without
importing the editor, native bridge, app settings, or agent runtime. Its cache and build output are
separate from the desktop app. The page covers actual product features, light/dark screenshots,
platform downloads, published release notes, and FAQ in English and Simplified Chinese.

```sh
pnpm site:dev        # http://127.0.0.1:1433
pnpm site:build      # site-dist/
pnpm site:preview
```

`site/site.config.json` owns the public repository, optional website URL, screenshot catalog, port,
and budgets. The generated public directory contains only reviewed site assets and published history
derived from `changes/releases.json`; it is not committed. A real public HTTPS URL enables
robots/sitemap generation. Leave `url` empty until the domain is known.

## Downloads and release notes

Each visit reads `/api/github-release` once. The Vercel Function fetches Tide's published
`latest.json` from GitHub's public release-asset URL, with an eight-second deadline and 512-KiB
limit, and a 60-second CDN cache. It accepts no caller-provided destination and uses no token.
Disconnecting cancels the request. Static hosts can fall back to GitHub's release API. Failures keep
the GitHub Releases links and local published history usable; the user can retry. No release polling
runs.

Only verified HTTPS asset URLs for the configured repository become direct download links. Installer
types are macOS universal DMG and Windows x64 EXE. No Linux or mobile installer is claimed. Platform
detection only seeds the primary selector: unsupported systems start with a disabled primary button,
but manual macOS/Windows selection and both platform download cards remain available on every
device.

The site displays only the latest release. The newest archived entry provides a fallback.
English summaries use actual commit subjects;
Chinese uses the recorded notes. Notes use an escaped Markdown subset and cannot activate external
HTML or images. Versions, installer URLs, dates, sizes, and checksums are never invented.

## Vercel

1. Import `ilemon18/tide` through Vercel's Git integration.
2. Keep **Root Directory** at the repository root, **Framework Preset** as **Other**, **Production
   Branch** as **main**, and **Node.js** at **22.x**.
3. `vercel.json` defines `pnpm install --frozen-lockfile`, `pnpm site:build`, and output
   `site-dist`.
4. Add the public domain and DNS in Vercel, then set `site/site.config.json.url` to its HTTPS origin
   with a trailing slash. No environment variable or API token is required.

Only main is enabled for Git deployments. A website deploy builds no desktop package and creates no
app release/tag. Do not select `site/` as the Vercel Root Directory: the site preparation step reads
public release history and the product icon from the repository root. Vercel supplies the
`/api/github-release` Function; an ordinary static host uses the browser fallback.

## Screenshot production

The six captures show three real Tide scenarios in light and dark appearance: editor/agent/terminal,
Git graph/source control, and Home/favorites. They were captured from a freshly built isolated
`Tide Dev` with a dedicated temporary profile. Demo repositories, identities, files, and the sample
agent transcript are fictional. No production settings, workspace, account, credentials, or private
filesystem paths are included. The agent transcript is explicitly demonstration data, not a claimed
live execution.

Original PNG captures and temporary profiles stay outside the repository. Only resized WebP captures
belong in `site/public/screenshots/`. README uses the same workspace light/dark pair, so assets are
not duplicated. The total screenshot budget is 1 MiB and gzip JS/CSS budget is 48 KiB. Images load
lazily except the first capture; the screenshot viewer mounts only its current image and releases it
on close. The two rows slowly scroll in opposite directions through CSS at the configured `screenshotSpeed`
(default 24 pixels/second). Hover, keyboard focus, an open viewer, hidden pages and offscreen rows pause
the animation. Reduced-motion preferences use static native scrolling. Clones reuse the same image
URLs, stay out of keyboard navigation, and grow only enough to cover the viewport. Observers and listeners
are disposed before each re-render and on pagehide; no continuous JavaScript frame loop runs.

The header links to GitHub and reads its public star count once per visit, with the same bounded request
and deadline as release data. Failure displays an unknown count rather than a fabricated zero. There is
no polling or authentication.

The isolated capture app is closed after production. Local production data is never copied into the
demo.

## Checks

`pnpm site:typecheck`, `pnpm site:test`, and `pnpm site:build` cover types, installer URL
validation, untrusted notes, mobile detection/manual choices, and asset budgets. Browser review
covers responsive layout, theme/language changes, image enlargement, and keyboard dismissal.
