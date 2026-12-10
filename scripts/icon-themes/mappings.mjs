// Shared coverage contract for every bundled file-icon set.
//
// The whitelists below are the file names / extensions / folders Tide promises to classify. Each
// theme provides a category fallback plus optional per-extension overrides, so a new language cannot
// silently lose its icon in one set while another set still has it.

export const EXT_WHITELIST = [
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs',
  'json', 'jsonc', 'json5', 'jsonl',
  'html', 'htm', 'xhtml', 'vue', 'svelte', 'astro', 'pug', 'ejs', 'hbs', 'twig', 'liquid', 'erb', 'haml', 'slim',
  'css', 'scss', 'sass', 'less', 'styl',
  'md', 'markdown', 'mdx', 'rst', 'txt', 'log', 'csv', 'tsv', 'pdf',
  'rs', 'go', 'py', 'pyi', 'rb', 'php', 'java', 'kt', 'kts', 'scala', 'swift', 'm', 'mm',
  'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'cs', 'fs', 'fsx',
  'lua', 'pl', 'r', 'jl', 'dart', 'ex', 'exs', 'erl', 'hrl', 'clj', 'cljs', 'hs', 'ml', 'nim', 'zig', 'v', 'sol',
  'sql', 'graphql', 'gql', 'proto', 'prisma',
  'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties',
  'xml', 'plist', 'diff', 'patch', 'asm', 's', 'wasm', 'wat',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd',
  'dockerfile', 'makefile', 'cmake', 'gradle', 'lock', 'ipynb', 'tex', 'bib',
  'tf', 'tfvars', 'hcl', 'nix',
  'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'avif', 'tiff',
  'mp4', 'mov', 'webm', 'mkv', 'avi', 'mp3', 'wav', 'flac', 'aac', 'm4a',
  'zip', 'tar', 'gz', 'rar', '7z', 'dmg', 'exe', 'app', 'apk', 'ipa',
  'xls', 'xlsx', 'doc', 'docx', 'ppt', 'pptx',
]

export const NAME_WHITELIST = [
  'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb',
  'tsconfig.json', 'jsconfig.json', 'vite.config.ts', 'vite.config.js',
  'tailwind.config.js', 'tailwind.config.ts', 'postcss.config.js',
  '.gitignore', '.gitattributes', '.gitmodules', '.gitkeep',
  '.editorconfig', '.eslintrc', '.eslintrc.json', '.eslintrc.js', '.prettierrc', '.prettierrc.json',
  '.npmrc', '.nvmrc', '.env', '.env.local', '.env.example', '.dockerignore',
  'dockerfile', 'docker-compose.yml', 'docker-compose.yaml', 'makefile', 'cmakelists.txt',
  'cargo.toml', 'cargo.lock', 'go.mod', 'go.sum', 'requirements.txt', 'pyproject.toml',
  'pipfile', 'gemfile', 'gemfile.lock', 'pom.xml', 'build.gradle', 'settings.gradle',
  'license', 'license.md', 'readme.md', 'readme', 'changelog.md', 'contributing.md',
  'rust-toolchain', 'rust-toolchain.toml', '.babelrc', '.browserslistrc', 'jest.config.js',
  'vitest.config.ts', 'playwright.config.ts', 'webpack.config.js', 'rollup.config.js',
  // Modern tooling configs Cursor's Material theme marks specially
  '.umirc.ts', 'agents.md', '.cursorrules', 'next.config.js', 'next.config.mjs', 'next.config.ts',
  'nuxt.config.ts', 'svelte.config.js', 'astro.config.mjs', 'drizzle.config.ts', 'wrangler.toml',
  'vite.config.mts', 'uno.config.ts', 'biome.json', 'biome.jsonc', 'deno.json', 'deno.lock',
  'eslint.config.js', 'eslint.config.mjs', 'tailwind.config.mjs', 'vitest.config.mts',
  'tsconfig.build.json', 'metro.config.js', 'capacitor.config.ts', 'tauri.conf.json',
  'compose.yml', 'compose.yaml', '.env.development', '.env.production', '.env.test',
  'vercel.json', 'netlify.toml', 'firebase.json', 'pnpm-workspace.yaml',
  'nx.json', 'turbo.json', 'justfile', 'angular.json', '.eslintrc.cjs',
  '.eslintrc.yaml', '.eslintrc.yml', 'stylelint.config.js', '.stylelintrc.json',
  'commitlint.config.js', 'renovate.json', 'dependabot.yml', 'cypress.config.ts',
  'jest.config.ts', 'karma.conf.js', 'gulpfile.js', 'code_of_conduct.md', 'security.md',
  'contributing',
]

export const FOLDER_WHITELIST = [
  'src', 'dist', 'build', 'out', 'node_modules', 'test', 'tests', 'spec', 'docs', 'doc',
  'config', '.github', '.vscode', 'assets', 'images', 'img', 'public', 'static',
  'components', 'lib', 'api', 'server', 'client', 'app', 'pages', 'hooks', 'utils', 'store',
  'styles', 'css', 'js', 'ts', 'views', 'models', 'controllers', 'routes', 'migrations',
  'scripts', 'bin', 'temp', 'coverage', 'logs', 'package', 'android', 'ios', 'linux',
  'windows', 'macos', 'docker', 'kubernetes', 'terraform', 'git', 'database', 'types', 'icons',
  // Wider workspace coverage (matches what Cursor's Material theme colors in real projects)
  'apps', 'packages', 'plugins', 'modules', 'libs', 'util', 'tools', 'tooling', 'dev', 'vendor',
  'target', 'examples', 'example', 'demo', 'playground', 'tasks', 'stories', 'storybook',
  'web', 'blog', 'content', 'data', 'db', 'sql', 'resources',
  'themes', 'containers', 'layouts', 'router', 'stores', 'context', 'contexts', 'providers',
  'ui', 'widgets', 'typings', 'interfaces', 'schemas', 'validators', 'resolvers',
  'events', 'auth', 'cache', 'ci', 'debug', 'graphql', 'mail', 'mobile', 'queue', 'report',
  'rules', 'security', 'serverless', 'templates', 'testing', 'tokens', 'video', 'voice',
  'shared', 'common', 'core', 'features', 'commands', 'infra', 'infrastructure',
  'locales', 'i18n', 'translations', 'lang', 'middleware', 'composables', 'directives',
  'constants', 'helpers', 'mocks', 'fixtures', 'e2e', 'integration', 'benchmark', 'benchmarks',
  'services',
  // AI tooling dot-directories (Cursor colors these specially)
  '.agents', '.claude', '.codegraph', '.codex', '.cursor', '.git',
]

export const EXT_CATEGORY = {
  ts: 'code', tsx: 'code', mts: 'code', cts: 'code', js: 'code', jsx: 'code', mjs: 'code', cjs: 'code',
  vue: 'code', svelte: 'code', astro: 'code',
  json: 'data', jsonc: 'data', json5: 'data', jsonl: 'data',
  html: 'html', htm: 'html', xhtml: 'html', pug: 'html', ejs: 'html', hbs: 'html',
  twig: 'html', liquid: 'html', erb: 'html', haml: 'html', slim: 'html',
  css: 'style', scss: 'style', sass: 'style', less: 'style', styl: 'style',
  md: 'markdown', markdown: 'markdown', mdx: 'markdown', rst: 'markdown',
  txt: 'text', log: 'text',
  csv: 'table', tsv: 'table',
  pdf: 'pdf',
  rs: 'code', go: 'code', py: 'code', pyi: 'code', rb: 'code', php: 'code', java: 'code',
  kt: 'code', kts: 'code', scala: 'code', swift: 'code', m: 'code', mm: 'code',
  c: 'code', h: 'code', cc: 'code', cpp: 'code', cxx: 'code', hpp: 'code', hh: 'code', hxx: 'code',
  cs: 'code', fs: 'code', fsx: 'code',
  lua: 'code', pl: 'code', r: 'code', jl: 'code', dart: 'code', ex: 'code', exs: 'code',
  erl: 'code', hrl: 'code', clj: 'code', cljs: 'code', hs: 'code', ml: 'code', nim: 'code',
  zig: 'code', v: 'code', sol: 'code',
  sql: 'data', graphql: 'data', gql: 'data', proto: 'data', prisma: 'data',
  yml: 'config', yaml: 'config', toml: 'config', ini: 'config', cfg: 'config', conf: 'config',
  env: 'config', properties: 'config',
  xml: 'config', plist: 'config',
  diff: 'diff', patch: 'diff',
  asm: 'code', s: 'code', wasm: 'binary', wat: 'binary',
  sh: 'terminal', bash: 'terminal', zsh: 'terminal', fish: 'terminal',
  ps1: 'terminal', bat: 'terminal', cmd: 'terminal',
  dockerfile: 'build', makefile: 'build', cmake: 'build', gradle: 'build',
  lock: 'lock', ipynb: 'notebook', tex: 'text', bib: 'text',
  tf: 'config', tfvars: 'config', hcl: 'config', nix: 'config',
  svg: 'image', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image',
  ico: 'image', bmp: 'image', avif: 'image', tiff: 'image',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video', avi: 'video',
  mp3: 'audio', wav: 'audio', flac: 'audio', aac: 'audio', m4a: 'audio',
  zip: 'archive', tar: 'archive', gz: 'archive', rar: 'archive', '7z': 'archive',
  dmg: 'archive', exe: 'archive', app: 'archive', apk: 'archive', ipa: 'archive',
  xls: 'table', xlsx: 'table',
  doc: 'text', docx: 'text', ppt: 'text', pptx: 'text',
}

export const NAME_CATEGORY = {
  'package.json': 'package',
  'package-lock.json': 'lock',
  'pnpm-lock.yaml': 'lock',
  'yarn.lock': 'lock',
  'bun.lockb': 'lock',
  'tsconfig.json': 'config',
  'jsconfig.json': 'config',
  'vite.config.ts': 'config',
  'vite.config.js': 'config',
  'tailwind.config.js': 'config',
  'tailwind.config.ts': 'config',
  'postcss.config.js': 'config',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  '.gitkeep': 'git',
  '.editorconfig': 'config',
  '.eslintrc': 'config',
  '.eslintrc.json': 'config',
  '.eslintrc.js': 'config',
  '.prettierrc': 'config',
  '.prettierrc.json': 'config',
  '.npmrc': 'config',
  '.nvmrc': 'config',
  '.env': 'config',
  '.env.local': 'config',
  '.env.example': 'config',
  '.dockerignore': 'config',
  'dockerfile': 'build',
  'docker-compose.yml': 'build',
  'docker-compose.yaml': 'build',
  'makefile': 'build',
  'cmakelists.txt': 'build',
  'cargo.toml': 'config',
  'cargo.lock': 'lock',
  'go.mod': 'config',
  'go.sum': 'lock',
  'requirements.txt': 'config',
  'pyproject.toml': 'config',
  'pipfile': 'config',
  'gemfile': 'config',
  'gemfile.lock': 'lock',
  'pom.xml': 'config',
  'build.gradle': 'build',
  'settings.gradle': 'build',
  'license': 'text',
  'license.md': 'text',
  'readme.md': 'markdown',
  'readme': 'markdown',
  'changelog.md': 'markdown',
  'contributing.md': 'markdown',
  'rust-toolchain': 'config',
  'rust-toolchain.toml': 'config',
  '.babelrc': 'config',
  '.browserslistrc': 'config',
  'jest.config.js': 'config',
  'vitest.config.ts': 'config',
  'playwright.config.ts': 'config',
  'webpack.config.js': 'config',
  'rollup.config.js': 'config',
  // Modern tooling configs (same buckets the original entries use)
  '.umirc.ts': 'config', 'agents.md': 'markdown', '.cursorrules': 'config',
  'next.config.js': 'build', 'next.config.mjs': 'build', 'next.config.ts': 'build',
  'nuxt.config.ts': 'build', 'svelte.config.js': 'build', 'astro.config.mjs': 'build',
  'drizzle.config.ts': 'config', 'wrangler.toml': 'config', 'vite.config.mts': 'config',
  'uno.config.ts': 'config', 'biome.json': 'config', 'biome.jsonc': 'config',
  'deno.json': 'config', 'deno.lock': 'lock', 'eslint.config.js': 'config',
  'eslint.config.mjs': 'config', 'tailwind.config.mjs': 'config', 'vitest.config.mts': 'config',
  'tsconfig.build.json': 'config', 'metro.config.js': 'build', 'capacitor.config.ts': 'config',
  'tauri.conf.json': 'config', 'compose.yml': 'build', 'compose.yaml': 'build',
  '.env.development': 'config', '.env.production': 'config', '.env.test': 'config',
  'vercel.json': 'config', 'netlify.toml': 'config', 'firebase.json': 'config',
  'pnpm-workspace.yaml': 'config', 'nx.json': 'config',
  'turbo.json': 'config', 'justfile': 'build', 'angular.json': 'config',
  '.eslintrc.cjs': 'config', '.eslintrc.yaml': 'config', '.eslintrc.yml': 'config',
  'stylelint.config.js': 'config', '.stylelintrc.json': 'config', 'commitlint.config.js': 'config',
  'renovate.json': 'config', 'dependabot.yml': 'config', 'cypress.config.ts': 'config',
  'jest.config.ts': 'config', 'karma.conf.js': 'config', 'gulpfile.js': 'build',
  'code_of_conduct.md': 'markdown', 'security.md': 'markdown', 'contributing': 'markdown',
}

export const FOLDER_CATEGORY = {
  src: 'src', dist: 'dist', build: 'build', out: 'dist',
  node_modules: 'node_modules',
  test: 'test', tests: 'test', spec: 'test',
  docs: 'docs', doc: 'docs',
  config: 'config',
  '.github': 'github', '.vscode': 'vscode',
  assets: 'assets', images: 'assets', img: 'assets', icons: 'assets',
  public: 'public', static: 'public',
  components: 'components',
  lib: 'lib', api: 'api', server: 'server', client: 'client', app: 'app',
  pages: 'pages', hooks: 'hooks', utils: 'utils', store: 'store',
  styles: 'styles', css: 'styles', js: 'src', ts: 'src',
  views: 'views', models: 'models', controllers: 'controllers', routes: 'routes',
  migrations: 'database',
  scripts: 'scripts', bin: 'scripts',
  temp: 'temp', coverage: 'coverage', logs: 'logs',
  package: 'package',
  android: 'android', ios: 'ios', linux: 'linux', windows: 'windows', macos: 'macos',
  docker: 'docker', kubernetes: 'kubernetes', terraform: 'terraform',
  git: 'git', database: 'database', types: 'types',
  // Wider workspace coverage: every entry maps onto a bucket the fallback themes already draw
  apps: 'app', packages: 'package', plugins: 'package', modules: 'src', libs: 'lib',
  util: 'utils', tools: 'scripts', tooling: 'scripts', dev: 'scripts', vendor: 'lib',
  target: 'dist', examples: 'docs', example: 'docs', demo: 'docs', playground: 'docs',
  tasks: 'scripts', stories: 'docs', storybook: 'docs', web: 'app', blog: 'docs',
  content: 'docs', data: 'database', db: 'database',
  sql: 'database', resources: 'assets', themes: 'styles',
  containers: 'components', layouts: 'components', router: 'routes', stores: 'store',
  context: 'store', contexts: 'store', providers: 'components', ui: 'components',
  widgets: 'components', typings: 'types', interfaces: 'types',
  schemas: 'types', validators: 'types', resolvers: 'api', events: 'api',
  auth: 'config', cache: 'temp', ci: 'config', debug: 'config',
  graphql: 'api', mail: 'app', mobile: 'app',
  queue: 'server', report: 'docs', rules: 'config', security: 'config',
  serverless: 'server', templates: 'assets', testing: 'test', tokens: 'styles',
  video: 'assets', voice: 'assets', shared: 'utils', common: 'utils', core: 'lib',
  features: 'views', commands: 'scripts', infra: 'config',
  infrastructure: 'config', locales: 'config', i18n: 'config', translations: 'config',
  lang: 'config', middleware: 'server', composables: 'hooks', directives: 'components',
  constants: 'config', helpers: 'utils', mocks: 'test', fixtures: 'test', e2e: 'test',
  integration: 'test', benchmark: 'test', benchmarks: 'test', services: 'api',
  '.agents': 'config', '.claude': 'config', '.codegraph': 'config', '.codex': 'config',
  '.cursor': 'config', '.git': 'git',
}

/**
 * Turn one theme's category fallbacks + per-entry overrides into the maps stored in the sprite.
 * Missing entries fall through to the theme's default icon, which the builder validates.
 */
export function resolveMaps(theme) {
  const ext = {}
  for (const name of EXT_WHITELIST) {
    ext[name] =
      theme.ext?.[name] ??
      theme.categoryExt?.[EXT_CATEGORY[name]] ??
      theme.defaultFile
  }

  const names = {}
  for (const name of NAME_WHITELIST) {
    names[name] =
      theme.names?.[name] ??
      theme.categoryNames?.[NAME_CATEGORY[name]] ??
      theme.defaultFile
  }

  const folder = {}
  const folderOpen = {}
  for (const name of FOLDER_WHITELIST) {
    const category = FOLDER_CATEGORY[name]
    folder[name] =
      theme.folder?.[name] ??
      theme.categoryFolder?.[category] ??
      theme.defaultFolder
    folderOpen[name] =
      theme.folderOpen?.[name] ??
      theme.categoryFolderOpen?.[category] ??
      theme.defaultFolderOpen
  }

  return { ext, names, folder, folderOpen }
}
