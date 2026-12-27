import {
  createContext,
  memo,
  useContext,
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
} from 'react'
import ReactMarkdown, { type Components, type ExtraProps, type Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema, type Options as Schema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'

export type MarkdownImageLoader = (src: string, signal: AbortSignal, refresh: () => void) => Promise<string | null>

type Props = {
  source: string
  loadImage: MarkdownImageLoader
}

const noImage: MarkdownImageLoader = async () => null
const ImageLoaderContext = createContext<MarkdownImageLoader>(noImage)

/** Links keep their Markdown styling, but must never replace the editor WebView with a remote page. */
function MarkdownLink({
  href,
  children,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<'a'> & ExtraProps) {
  return (
    <a
      {...props}
      href={href}
      draggable={false}
      onClick={(event) => event.preventDefault()}
      onAuxClick={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
    </a>
  )
}

/** Relative workspace raster images are read through api.readImage; everything else falls back to alt text. */
function MarkdownImage({
  src,
  alt,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<'img'> & ExtraProps) {
  const loadImage = useContext(ImageLoaderContext)
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [revision, setRevision] = useState(0)
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!node || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && node instanceof HTMLImageElement && node.complete && node.naturalWidth) {
        const { width, height } = entry.boundingClientRect
        if (width && height) setSize({ width, height })
      }
      setNear(entry.isIntersecting)
    }, { rootMargin: '480px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])

  useEffect(() => {
    setUrl(null)
    setFailed(false)
    if (!near) return
    const request = new AbortController()
    void loadImage(src ?? '', request.signal, () => setRevision(value => value + 1)).then(next => {
      if (!request.signal.aborted) setUrl(next)
    })
    return () => request.abort()
  }, [loadImage, src, near, revision])

  if (!near && size) {
    return <span ref={setNode} className="markdown-image" style={size} role="img" aria-label={alt || undefined} />
  }
  if (!url || failed) {
    const fallback = alt || src || ''
    return (
      <span ref={setNode} className="markdown-image-fallback" role="img" aria-label={alt || undefined}>
        {fallback}
      </span>
    )
  }

  return (
    <img
      {...props}
      ref={setNode}
      src={url}
      alt={alt ?? ''}
      className="markdown-image"
      onError={() => setFailed(true)}
    />
  )
}

const components: Components = {
  a: MarkdownLink,
  img: MarkdownImage,
}

const plugins = [remarkGfm]

// A <source srcset> could load images without going through MarkdownImage.
const previewSchema: Schema = {
  ...defaultSchema,
  tagNames: defaultSchema.tagNames?.filter((tag) => tag !== 'source' && tag !== 'picture'),
  strip: ['script', 'style', 'iframe'],
  attributes: {
    ...defaultSchema.attributes,
    '*': ['align', 'title', 'colSpan', 'rowSpan', 'start', 'checked', 'open', 'dir', 'id'],
    img: ['src', 'alt', 'width', 'height'],
    a: ['href', 'ariaLabel', 'ariaDescribedBy', 'dataFootnoteBackref', 'dataFootnoteRef'],
  },
}
const htmlPlugins: Options['rehypePlugins'] = [rehypeRaw, [rehypeSanitize, previewSchema]]

/** Statically imports the Markdown renderer and GFM plugin; MarkdownPreview loads this module on first use. */
export const MarkdownRenderer = memo(function MarkdownRenderer({ source, loadImage }: Props) {
  return (
    <ImageLoaderContext.Provider value={loadImage}>
      <ReactMarkdown
        remarkPlugins={plugins}
        rehypePlugins={source.includes('<') ? htmlPlugins : undefined}
        components={components}
      >
        {source}
      </ReactMarkdown>
    </ImageLoaderContext.Provider>
  )
})
