import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { Icon } from './Icon'
import { useUpdate } from '../store/update'
import { useT } from '../i18n'
import { compareAppVersions, formatVersion } from '../lib/version'
import { updateApi } from '../lib/update'
import { useUi } from '../store/ui'
import { errorText } from '../lib/ipc'

declare const __TIDE_RELEASE_NOTES__: string

function NotesBody({ notes }: { notes?: string }) {
  const t = useT()
  return (
    <div className="release-notes select-text px-5 py-4 text-xs leading-relaxed text-fg/85">
      <ReactMarkdown
        skipHtml
        components={{
          a: ({ href, children }) => (
            <button
              type="button"
              className="text-accent hover:underline"
              onClick={() => {
                if (href)
                  void updateApi
                    .openPage(href)
                    .catch((error) => useUi.getState().toast(errorText(error), 'error'))
              }}
            >
              {children}
            </button>
          ),
          img: () => null,
        }}
      >
        {notes || t('settings.about.noNotes')}
      </ReactMarkdown>
    </div>
  )
}

export function ReleaseNotes({ installedVersion }: { installedVersion: string | null }) {
  const t = useT()
  const info = useUpdate((s) => s.info)
  const [expanded, setExpanded] = useState(false)
  const incoming =
    info && (info.available || (info.hasRelease && compareAppVersions(info.latest, info.current) > 0))
  const currentNotes =
    info?.hasRelease && formatVersion(info.latest) === formatVersion(info.current)
      ? info.notes?.trim()
      : undefined

  return (
    <section className="mb-5">
      {incoming && (
        <>
          <h3 className="mb-1.5 px-1 text-xs font-medium text-fg/80">
            {t('settings.about.changelog')}
          </h3>
          <div className="mb-3 overflow-hidden rounded-popup border border-line-soft bg-panel">
            <div className="border-b border-line/60 px-4 py-3 text-sm text-fg">
              <span className="font-mono">{formatVersion(info.latest)}</span>
              <span className="ml-3 text-xs text-muted">{info.publishedAt.slice(0, 10)}</span>
            </div>
            <NotesBody notes={info.notes} />
          </div>
        </>
      )}
      <div className="overflow-hidden rounded-popup border border-line-soft bg-panel">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-sm text-fg hover:bg-hover"
        >
          {t('settings.about.changelog')}
          <span className="ml-auto font-mono text-xs text-muted">
            {formatVersion(info?.current || installedVersion)}
          </span>
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={13} className="text-muted" />
        </button>
        {expanded && <NotesBody notes={currentNotes || __TIDE_RELEASE_NOTES__} />}
      </div>
    </section>
  )
}
