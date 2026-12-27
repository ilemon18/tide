import { Fragment, createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useT } from '../i18n'
import { useTabs } from '../store/tabs'
import { agentAudioType, resolveAgentCodeFileLink, resolveAgentFileLink, resolveIndexedBareFile, type AgentFileLink } from '../lib/agentLinks'
import { useFileIndex } from '../store/fileIndex'
import { openAgentPath, openLinkInBrowser } from '../lib/actions'
import { api, errorText } from '../lib/ipc'
import { Icon } from './Icon'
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

// Keep one preview per window, including across split chats. Rendering a reply never reads audio.
let closeAudio: (() => void) | undefined

function AudioLink({ root, rel, mime, children }: {
  root: string; rel: string; mime: string; children: ReactNode
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const player = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    if (!open) return
    const audio = player.current!
    const close = () => setOpen(false)
    closeAudio?.()
    closeAudio = close
    let url: string | undefined
    let disposed = false
    const load = async () => {
      const path = await resolveBareFile(root, rel)
      if (disposed) return
      if (await openAgentPath(root, path) !== 'file') {
        if (!disposed) close()
        return
      }
      if (disposed) return
      const bytes = await api.readAudio(root, path)
      if (disposed) return
      const buffer = bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes as unknown as number[])
      url = URL.createObjectURL(new Blob([buffer], { type: mime }))
      audio.src = url
      setLoading(false)
      // WebKit may require another gesture after async IPC. Keep native controls available.
      void audio.play().catch(() => {})
    }
    void load().catch(reason => {
      if (!disposed) setError(errorText(reason))
    })
    return () => {
      disposed = true
      if (closeAudio === close) closeAudio = undefined
      audio.pause()
      audio.removeAttribute('src')
      if (url) URL.revokeObjectURL(url)
    }
  }, [open, root, rel, mime])

  if (!open) return (
    <button type="button" title={rel} className="inline-flex max-w-full items-center gap-1 align-middle text-accent hover:underline"
      onClick={() => { setError(''); setLoading(true); setOpen(true) }}>
      <Icon name="play" size={13} className="shrink-0" />
      <span className="min-w-0 truncate">{children}</span>
    </button>
  )
  return (
    <span className="inline-flex w-full max-w-sm flex-col gap-1 rounded-[var(--r-row)] bg-agent-block px-2 py-1 align-middle">
      <span className="flex items-center gap-2 text-xs text-muted">
        <span className="min-w-0 flex-1 truncate" title={rel}>{rel}</span>
        <button type="button" className="toolbar-icon" aria-label={t('common.close')} onClick={() => setOpen(false)}>
          <Icon name="close" size={13} />
        </button>
      </span>
      {error ? <span role="alert" className="text-xs text-danger">{error}</span>
        : loading && <span role="status" className="text-xs text-muted">{t('common.loading')}</span>}
      <audio ref={player} controls hidden={loading || !!error} aria-label={rel} className="h-9 w-full"
        onError={() => setError(t('error.fs.audioUnsupported'))} />
    </span>
  )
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
  const mime = agentAudioType(file.rel)
  if (mime) return <AudioLink key={root + ':' + file.rel} root={root} rel={file.rel} mime={mime}>{text}</AudioLink>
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
export function streamingBlocks(text: string, completed: readonly string[] = []): string[] {
  const blocks: string[] = []
  let start = 0
  // Streams can replace an earlier answer. Only reuse exact, independently parsed prefixes.
  for (const block of completed) {
    if (!text.startsWith(block, start)) break
    blocks.push(block)
    start += block.length
  }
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
  const split = useMemo(() => {
    if (!live) return null
    let completed: string[] = []
    return (value: string) => {
      const blocks = streamingBlocks(value, completed)
      completed = blocks.slice(0, -1)
      return blocks
    }
  }, [live])
  const blocks = useMemo(() => split ? split(text) : [text], [split, text])
  const components = useMemo<Components>(() => ({
    a: ({ href, children, title }) => {
      const file = resolveAgentFileLink(root, href ?? '')
      const mime = file && agentAudioType(file.rel)
      if (file && mime) return (
        <AudioLink key={root + ':' + file.rel} root={root} rel={file.rel} mime={mime}>
          <InsideLinkContext.Provider value={true}>{children}</InsideLinkContext.Provider>
        </AudioLink>
      )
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
      <div className="min-w-0 space-y-2 whitespace-normal break-words text-sm leading-[22px] text-fg/90 [&>:first-child]:mt-0 [&>:last-child]:mb-0 [&_li>p]:my-1 [&_p]:my-2 [&_h1:not(:first-child)]:mt-4 [&_h2:not(:first-child)]:mt-4 [&_h3:not(:first-child)]:mt-3 [&_p]:whitespace-pre-wrap [&_h1]:text-lg [&_h2]:text-base [&_h3]:text-[15px] [&_h4]:text-sm [&_h5]:text-sm [&_h6]:text-xs [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li]:my-1 [&_blockquote]:rounded-[var(--r-row)] [&_blockquote]:bg-agent-block [&_blockquote]:px-3 [&_blockquote]:py-px [&_blockquote]:text-muted [&_hr]:border-line-soft [&_input]:mr-1.5">
        {blocks.map((block, index) =>
          <Fragment key={index}>
            {index > 0 && block.trim() ? '\n' : null}
            <MarkdownBlock text={block} components={components} root={root} />
          </Fragment>)}
      </div>
    </AgentRootContext.Provider>
  )
})
