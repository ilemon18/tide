import { useSettings } from '../store/settings'
import { openLinkInBrowser } from '../lib/actions'
import { useEffect, useRef, useState } from 'react'
import { Checkbox } from '../components/Checkbox'
import { Button } from '../components/Button'
import { Input, Textarea } from '../components/Fields'
import { useT } from '../i18n'
import { api, errorText } from '../lib/ipc'
import { projectScripts } from '../lib/terminalTools'
import { launch } from './process'
import { environment, filtered, parseResults, runners, type Profile, type Runner, type Result } from './runners'

const empty: Profile = { name: '', command: '', cwd: '', env: '' }
type Run = {
  command: string
  output: string
  status: 'running' | 'passed' | 'failed' | 'stopped'
  results: Result[]
  runner?: Runner
}
export function useRuns(root: string, enabled: boolean) {
  const [runs, setRuns] = useState<Record<string, Run>>({})
  const jobs = useRef(new Map<string, ReturnType<typeof launch>>())
  useEffect(() => {
    if (!enabled) setRuns({})
    return () => {
      for (const job of jobs.current.values()) job.stop()
      jobs.current.clear()
    }
  }, [enabled, root])
  function stop(id: string) {
    jobs.current.get(id)?.stop()
    jobs.current.delete(id)
    setRuns((old) => ({ ...old, [id]: { ...old[id], status: 'stopped' } }))
  }
  function start(id: string, profile: Profile, runner?: Runner) {
    const { command, cwd } = profile
    const env = environment(profile.env)
    if (!enabled || !command.trim() || !env || jobs.current.has(id)) return
    let output = ''
    const update = (status: Run['status']) => {
      const run = {
        command,
        output,
        status,
        runner,
        results: runner && status !== 'running' ? parseResults(runner, output) : [],
      }
      setRuns((old) => {
        const entries = Object.entries(old).filter(([key]) => key !== id)
        if (entries.length >= 10) {
          const index = entries.findIndex(([, r]) => r.status !== 'running')
          if (index >= 0) entries.splice(index, 1)
        }
        return { ...Object.fromEntries(entries), [id]: run }
      })
    }
    update('running')
    const job = launch(
      root,
      { command, cwd, env },
      (chunk) => {
        output = (output + chunk).slice(runner ? -2000000 : -64000)
        update('running')
      },
      (code, error) => {
        jobs.current.delete(id)
        if (error) output += errorText(error)
        update(code === 0 ? 'passed' : 'failed')
      },
    )
    jobs.current.set(id, job)
  }
  return { runs, start, stop }
}

type Props = {
  selection?: { runner: Runner; command: string }
  root: string
  testing: boolean
  model: ReturnType<typeof useRuns>
  draft: (text: string) => void
  jump: (file: string, line: number, col: number) => void
}
export function RunPanel({ selection, root, testing, model: { runs, start, stop }, draft, jump }: Props) {
  const t = useT()
  const agent = useSettings((s) => s.agentEnabled)
  const storage = 'tide:profiles:v1:' + root
  const [profiles, setProfiles] = useState<Profile[]>(() => {
    if (testing) return []
    try {
      const rows: Profile[] = JSON.parse(localStorage.getItem(storage) ?? '[]')
      return rows.filter((p: Profile) =>
        Object.keys(empty).every((k) => typeof p?.[k as keyof Profile] === 'string'),
      )
    } catch {
      return []
    }
  })
  const [batch, setBatch] = useState<string[]>([])
  const [scripts, setScripts] = useState<string[]>([])
  const [inspected, setInspected] = useState('')
  const [runner, setRunner] = useState<Runner>(selection?.runner ?? runs.tests?.runner ?? 'Vitest')
  const [profile, setProfile] = useState<Profile>(() => profiles.find((p) => Object.hasOwn(runs, p.name)) ?? empty)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [failed, setFailed] = useState(false)
  const [subset, setSubset] = useState(selection?.command ?? '')
  useEffect(() => {
    let live = true
    if (!testing)
      void projectScripts(root, api)
        .then((result) => {
          if (live) setScripts(result?.scripts.map((s) => s.command) ?? [])
        })
        .catch((e) => setError(errorText(e)))
    return () => {
      live = false
    }
  }, [root, testing])
  function save(next: Profile[]) {
    try {
      localStorage.setItem(storage, JSON.stringify(next))
      setProfiles(next)
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }
  const command = testing ? subset || runners[runner] : profile.command
  const id = testing ? 'tests' : profile.name || command
  const inspectedId = inspected || id
  const run = Object.hasOwn(runs, inspectedId) ? runs[inspectedId] : undefined
  const bundle = profiles.filter((p) => batch.includes(p.name))
  const activeRun = Object.hasOwn(runs, id) && runs[id].status === 'running'
  const failures = run?.results.filter((r) => r.status === 'failed') ?? []
  const retry = run?.runner && filtered(run.runner, failures)
  const groups = new Map<string, Result[]>()
  for (const row of run?.results ?? []) {
    if (
      (failed && row.status !== 'failed') ||
      !(row.file + ' ' + row.name).toLowerCase().includes(filter.toLowerCase())
    )
      continue
    if (!groups.has(row.file)) groups.set(row.file, [])
    groups.get(row.file)?.push(row)
  }
  return (
    <>
      {testing ? (
        <>
          <div className="flex flex-wrap gap-1">
            {(Object.keys(runners) as Runner[]).map((name) => (
              <Button
                key={name}
                size="sm"
                variant={name === runner ? 'primary' : 'quiet'}
                onClick={() => {
                  setRunner(name)
                  setSubset(
                    selection?.runner === 'Vitest' && name === 'Jest'
                      ? selection.command.replace(runners.Vitest, runners.Jest)
                      : '',
                  )
                }}
              >
                {name}
              </Button>
            ))}
          </div>
          <code className="block break-all">{command}</code>
          {subset && (
            <Button size="sm" onClick={() => setSubset('')}>
              {t('dev.all')}
            </Button>
          )}
        </>
      ) : (
        <>
          <div className="flex max-h-28 flex-wrap gap-1 overflow-auto">
            {profiles.map((p) => (
              <span key={p.name} className="flex items-center gap-1">
                <Checkbox
                  checked={batch.includes(p.name)}
                  label={p.name}
                  onChange={(on) => setBatch((old) => (on ? [...old, p.name] : old.filter((n) => n !== p.name)))}
                />
                <Button
                  size="sm"
                  onClick={() => {
                    setProfile(p)
                    setInspected('')
                  }}
                >
                  ★ {p.name}
                </Button>
              </span>
            ))}
            {scripts.map((c) => (
              <Button
                key={c}
                size="sm"
                variant="quiet"
                onClick={() => {
                  setProfile({ ...empty, command: c })
                  setInspected('')
                }}
              >
                {c}
              </Button>
            ))}
          </div>
          {(['name', 'command', 'cwd', 'env'] as const).map((k) => {
            const Field = k === 'env' ? Textarea : Input
            return (
              <label key={k} className="grid gap-1">
                {t(`dev.${k}`)}
                <Field
                  value={profile[k]}
                  onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                    setProfile({ ...profile, [k]: e.target.value })
                  }
                />
              </label>
            )
          })}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!profile.name.trim() || !command.trim() || !environment(profile.env)}
              onClick={() => save([...profiles.filter((p) => p.name !== profile.name), profile])}
            >
              {t('common.save')}
            </Button>
            <Button
              size="sm"
              disabled={!profiles.some((p) => p.name === profile.name)}
              onClick={() => save(profiles.filter((p) => p.name !== profile.name))}
            >
              {t('common.delete')}
            </Button>
            <Button size="sm" onClick={() => setProfile(empty)}>
              {t('common.create')}
            </Button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <p className="text-muted">{t('dev.executeHint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {bundle.length > 0 && (
          <div className="w-full space-y-1">
            {bundle.map((p) => (
              <pre key={p.name} className="whitespace-pre-wrap break-all">
                {p.name} · {p.cwd || '.'} · {p.command}
              </pre>
            ))}
            <Button
              disabled={
                bundle.length > 6 || bundle.some((p) => runs[p.name]?.status === 'running' || !environment(p.env))
              }
              onClick={() => {
                setInspected(bundle[0].name)
                for (const p of bundle) start(p.name, p)
              }}
            >
              {t('dev.batch')} ({bundle.length}/6)
            </Button>
          </div>
        )}
        <Button
          disabled={!command.trim() || activeRun || !environment(profile.env)}
          onClick={() => {
            setInspected('')
            start(id, { ...profile, command }, testing ? runner : undefined)
          }}
        >
          {Object.hasOwn(runs, id) && runs[id].command === command ? t('terminal.restart') : t('dev.execute')}
        </Button>
        {retry && (
          <Button
            onClick={() => {
              setRunner(run!.runner!)
              setSubset(retry)
            }}
          >
            {t('dev.failed')}
          </Button>
        )}
      </div>
      {Object.entries(runs).map(([key, item]) => (
        <div key={key} className="flex items-center gap-2">
          <button
            onClick={() => setInspected(key)}
            className="min-w-0 flex-1 truncate text-left hover:text-accent"
            title={item.command}
          >
            {testing ? item.command : key + ' · ' + item.command}
          </button>
          {item.status === 'running' ? (
            <Button size="sm" onClick={() => stop(key)}>
              {t('agent.stop')}
            </Button>
          ) : (
            <span>{t(`agent.verify.${item.status}`)}</span>
          )}
        </div>
      ))}
      {run && (
        <>
          {!testing &&
            [...new Set(run.output.match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}\b/g))]
              .slice(0, 5)
              .map((url) => (
                <Button size="sm" key={url} onClick={() => void openLinkInBrowser(url)}>
                  {url}
                </Button>
              ))}

          {run.results.length > 0 && (
            <>
              <div className="flex items-center gap-2">
                <Input placeholder={t('dev.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
                <Button size="sm" onClick={() => setFailed(!failed)}>
                  {failed ? t('dev.all') : '× ' + failures.length + ' / ' + run.results.length}
                </Button>
              </div>
              {[...groups].map(([file, rows]) => (
                <details key={file} open={rows.some((r) => r.status === 'failed')}>
                  <summary className="cursor-pointer break-all">
                    {file || runner} ({rows.length})
                  </summary>
                  {rows.map((row, index) => {
                    const single = filtered(run.runner!, [row])
                    const path = file.replaceAll('\\', '/').replace(root.replaceAll('\\', '/') + '/', '')
                    return (
                      <div key={index} className="my-1 flex items-center gap-2">
                        <span className="flex-1 break-all">
                          {row.status === 'passed' ? '✓' : row.status === 'failed' ? '×' : '–'} {row.name}
                        </span>
                        {/\.(py|[cm]?[jt]sx?|rs|go)$/.test(path) && (
                          <Button size="xs" onClick={() => jump(path, 1, 1)}>
                            {t('commands.editor.definition')}
                          </Button>
                        )}
                        {single && (
                          <Button
                            size="xs"
                            onClick={() => {
                              setRunner(run.runner!)
                              setSubset(single)
                            }}
                          >
                            {t('agent.verify.rerun')}
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </details>
              ))}
            </>
          )}
          <details open={run.status === 'failed'}>
            <summary className="cursor-pointer">{t('agent.verify.output')}</summary>
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all">{run.output.slice(-64000)}</pre>
          </details>
          {agent && run.status === 'failed' && (
            <Button
              onClick={() =>
                draft(
                  run.command +
                    '\n' +
                    (
                      failures.map((r) => r.file + ' ' + r.name + '\n' + r.detail).join('\n') +
                      '\n' +
                      run.output.slice(-5000)
                    ).slice(0, 12000),
                )
              }
            >
              {t('agent.verify.fix')}
            </Button>
          )}
        </>
      )}
    </>
  )
}
