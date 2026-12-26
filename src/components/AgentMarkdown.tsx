import { Fragment, createContext, memo, useContext, useMemo, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useT } from '../i18n'
import { useTabs } from '../store/tabs'
import { resolveAgentCodeFileLink, resolveAgentFileLink, resolveIndexedBareFile, type AgentFileLink } from '../lib/agentLinks'
import { useFileIndex } from '../store/fileIndex'
import { openAgentPath, openLinkInBrowser } from '../lib/actions'
import { CopyButton } from './CopyButton'

const plugins = [remarkGfm]
const AgentRootContext = createContext('')
const InsideLinkContext = createContext(false)
const INLINE_CODE_CLASS = 'rounded-inline bg-agent-block px-1 py-[1px] font-mono text-[0.92em]'

async function resolveBareFile(root: string, rel: string): Promise<string> {
  if (rel.includes('/')) return rel
  const index = useFileIndex.getState()
  await index.ensure(root)
  return resolveIndexedBareFile(index.byRoot[root]?.files ?? [], rel) ?? rel
}

async function openAgentFileLink(root: string, file: AgentFileLink) {
  // A bare filename may live in a subdirectory: prefer the root match, else the unique indexed match.
  const rel = await resolveBareFile(root, file.rel)
  if (await openAgentPath(root, rel) !== 'file') return
  const tabs = useTabs.getState()
  if (file.line) void tabs.openAt(root, rel, file.line, file.col ?? 1)
  else void tabs.openFile(root, rel)
}

function inlineCodeText(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  if (Array.isArray(children) && children.every(child => typeof child === 'string' || typeof child === 'number')) {
    return children.join('')
  }
  return ''
}

/** Inline code that names a contained file becomes a link; other code stays copyable text. */
function AgentInlineCode({ children }: { children?: ReactNode }) {
  const root = useContext(AgentRootContext)
  const insideLink = useContext(InsideLinkContext)
  const text = inlineCodeText(children)
  const file = !insideLink && text ? resolveAgentCodeFileLink(root, text) : null
  if (!file || !text) return <code className={`${INLINE_CODE_CLASS} text-fg/90`}>{children}</code>
  return (
    <a
      href={text}
      title={file.line ? `${file.rel}:${file.line}` : file.rel}
      draggable={false}
      className="cursor-pointer rounded-inline focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2"
      onClick={event => {
        event.preventDefault()
        void openAgentFileLink(root, file)
      }}
      onAuxClick={event => event.preventDefault()}
      onContextMenu={event => event.preventDefault()}
    >
      <code className={`${INLINE_CODE_CLASS} text-blue-500 underline decoration-1 underline-offset-2 hover:text-blue-400`}>{children}</code>
    </a>
  )
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const t = useT()
  return (
    <div className="group/code overflow-hidden rounded-[var(--r-popup)] border border-line-soft bg-agent-field">
      <div className="flex h-7 items-center justify-between gap-2 border-b border-line-soft px-2.5">
        <span className="truncate font-mono text-2xs text-muted">{lang || t('agent.code')}</span>
        <CopyButton
          text={code}
          label={t('agent.code')}
          tip={t('agent.copy')}
          className="gap-1 text-2xs transition-colors duration-fast hover:text-fg"
        />
      </div>
      <pre className="max-h-[420px] overflow-auto px-3 py-2 font-mono text-xs leading-relaxed text-fg/90">
        <code>{code}</code>
      </pre>
    </div>
  )
}

// Only split after a blank line in simple prose or a finished table. Once a
// list, fence, HTML block or reference can cross the boundary, keep the rest intact.
export function streamingBlocks(text: string): string[] {
  const blocks: string[] = []
  let start = 0
  for (;;) {
    const at = text.indexOf('\n\n', start + 4096)
    if (at < 0) break
    const block = text.slice(start, at + 2)
    if (/[<\[\r]|^(?:[ \t>`~+*-]|\d+[.)])/m.test(block)) break
    blocks.push(block)
    start = at + 2
  }
  blocks.push(text.slice(start))
  return blocks
}

const MarkdownBlock = memo(function MarkdownBlock({ text, components, root }: {
  text: string; components: Components; root: string
}) {
  return <ReactMarkdown remarkPlugins={plugins} skipHtml components={components}
    urlTransform={url => resolveAgentFileLink(root, url) ? url : defaultUrlTransform(url)}>
    {text}
  </ReactMarkdown>
})

export const AgentMarkdown = memo(function AgentMarkdown({ text, root = '', live }: {
  text: string; root?: string; live?: boolean
}) {
  const components = useMemo<Components>(() => ({
    a: ({ href, children, title }) => {
      const file = resolveAgentFileLink(root, href ?? '')
      // A reply often names the page the agent could not read. Clicking it must open the agent
      // browser (where the user's session lives), never navigate Tide's own webview.
      const web = !file && /^https?:\/\//i.test(href ?? '') ? (href as string) : null
      return <a
        href={href}
        title={title ?? (file ? file.rel : web ? web : undefined)}
        draggable={false}
        className="cursor-pointer text-blue-500 underline decoration-1 underline-offset-2 hover:text-blue-400 focus-visible:outline focus-visible:outline-1"
        onClick={event => {
          event.preventDefault()
          if (web) {
            void openLinkInBrowser(web)
            return
          }
          if (file) void openAgentFileLink(root, file)
        }}
        onAuxClick={event => event.preventDefault()}
        onContextMenu={event => event.preventDefault()}
      ><InsideLinkContext.Provider value={true}>{children}</InsideLinkContext.Provider></a>
    },
    // Never fetch model-supplied remote images. Preserve their readable alt text.
    img: ({ alt }) => <span>{alt}</span>,
    pre: ({ node, children }) => {
      const code = node?.children.find(child => child.type === 'element' && child.tagName === 'code')
      if (!code || code.type !== 'element') return <pre>{children}</pre>
      const classes = code.properties.className
      const language = Array.isArray(classes) ? classes.find(value => String(value).startsWith('language-')) : undefined
      const value = code.children.map(child => child.type === 'text' ? child.value : '').join('')
      return <CodeBlock lang={String(language ?? '').replace(/^language-/, '')} code={value.replace(/\n$/, '')} />
    },
    code: AgentInlineCode,
    table: ({ children }) => <div className="max-w-full overflow-x-auto rounded-[var(--r-row)] border border-line-soft"><table className="w-full border-collapse text-left text-xs">{children}</table></div>,
    th: ({ children, style }) => <th style={style} className="border-b border-line bg-agent-block px-3 py-2 font-semibold text-fg">{children}</th>,
    td: ({ children, style }) => <td style={style} className="border-b border-line-soft px-3 py-2 align-top">{children}</td>,
    tr: ({ children }) => <tr className="even:bg-agent-field/50 last:[&>td]:border-b-0">{children}</tr>,
  }), [root])
  return (
    <AgentRootContext.Provider value={root}>
      <div className="min-w-0 space-y-2 whitespace-normal break-words text-sm leading-[22px] text-fg/90 [&>:first-child]:mt-0 [&>:last-child]:mb-0 [&_li>p]:my-1 [&_p]:my-2 [&_h1:not(:first-child)]:mt-4 [&_h2:not(:first-child)]:mt-4 [&_h3:not(:first-child)]:mt-3 [&_p]:whitespace-pre-wrap [&_h1]:text-lg [&_h2]:text-base [&_h3]:text-[15px] [&_h4]:text-sm [&_h5]:text-sm [&_h6]:text-xs [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li]:my-1 [&_blockquote]:border-l-2 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_hr]:border-line-soft [&_input]:mr-1.5">
        {(live ? streamingBlocks(text) : [text]).map((block, index) =>
          <Fragment key={index}>
            {index > 0 && block.trim() ? '\n' : null}
            <MarkdownBlock text={block} components={components} root={root} />
          </Fragment>)}
      </div>
    </AgentRootContext.Provider>
  )
})
