# File icon sources

| Set | Package / upstream | Version | License |
|---|---|---|---|
| material | `material-icon-theme` · https://github.com/material-extensions/vscode-material-icon-theme | 5.40.0 | MIT |
| vscode | `@iconify-json/vscode-icons` · https://github.com/vscode-icons/vscode-icons | 1.2.105 | MIT |
| catppuccin | `@iconify-json/catppuccin` · https://github.com/catppuccin/vscode-icons | 1.2.17 | MIT |
| devicon | `@iconify-json/devicon` · https://github.com/devicons/devicon | 1.2.89 | MIT |
| fluent | `@fluentui/svg-icons` · https://github.com/microsoft/fluentui-system-icons | 1.1.347 | MIT |

The generator reads these packages at build time and emits only the icons in `mappings.mjs` into
`src/assets/fileIcons.generated.ts` and per-theme modules in `src/assets/fileIcons/`. License texts ship from `public/licenses/`.

Catppuccin uses the package's 16px outline shapes with a fixed Latte color remap so generic folders and text
remain readable on Tide's light default theme. Devicon has no file/folder fallbacks; its neutral categories reuse
the hand-drawn minimal glyphs with fixed colors.

Classic and Pastel use original Tide SVGs with shared category marks in `scripts/build-file-icons.mjs`.
