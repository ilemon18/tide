import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
} from 'react'
import ReactMarkdown, { type Components, type ExtraProps, type Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema, type Options as Schema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'

export type MarkdownImageLoader = (src: string) => Promise<string | null>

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
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    setUrl(null)
    setFailed(false)
    void loadImage(src ?? '').then((next) => {
      if (alive) setUrl(next)
    })
    return () => {
      alive = false
    }
  }, [loadImage, src])

  if (!url || failed) {
    const fallback = alt || src || ''
    return (
      <span className="markdown-image-fallback" role="img" aria-label={alt || undefined}>
        {fallback}
      </span>
    )
  }

  return (
    <img
      {...props}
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
export function MarkdownRenderer({ source, loadImage }: Props) {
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
}
