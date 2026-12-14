// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { GitAvatar, githubAvatarUrl, gravatarAvatarUrl } from './GitAvatar'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('maps GitHub noreply ids to the GitHub avatar', () => {
  expect(githubAvatarUrl('123+octocat@users.noreply.github.com')).toBe(
    'https://avatars.githubusercontent.com/u/123?v=4&s=96',
  )
})

it('leaves legacy noreply addresses without an id to Gravatar', () => {
  expect(githubAvatarUrl('octocat@users.noreply.github.com')).toBeNull()
  expect(githubAvatarUrl('a@users.noreply.github.com')).toBeNull()
})

it('uses the Gravatar identicon default', () => {
  expect(gravatarAvatarUrl('abc')).toBe(
    'https://www.gravatar.com/avatar/abc?s=96&d=identicon',
  )
})

it('falls back to the initial when hashing is unavailable', () => {
  const { container } = render(
    <GitAvatar email="author@example.com" name="Author" size={24} shape="circle" />,
  )
  const box = container.firstElementChild as HTMLElement
  expect(box.textContent).toContain('A')
  expect(box.querySelector('img')).toBeNull()
  expect(box.className).toContain('rounded-full')
  expect(box.className).toContain('text-2xs')
  expect(box.style.width).toBe('24px')
  expect(box.style.height).toBe('24px')
})

it('renders the Gravatar image once the email is hashed', async () => {
  vi.stubGlobal('crypto', {
    subtle: { digest: () => Promise.resolve(new Uint8Array(32).buffer) },
  })
  const { container } = render(<GitAvatar email="author@example.com" name="Author" />)
  await waitFor(() => expect(container.querySelector('img')).not.toBeNull())
  expect(container.querySelector('img')?.getAttribute('src')).toBe(
    `https://www.gravatar.com/avatar/${'00'.repeat(32)}?s=96&d=identicon`,
  )
  expect((container.firstElementChild as HTMLElement).className).toContain('rounded')
  expect((container.firstElementChild as HTMLElement).className).not.toContain('rounded-full')
})

it('renders the GitHub image without hashing', () => {
  const digest = vi.fn()
  vi.stubGlobal('crypto', { subtle: { digest } })
  const { container } = render(
    <GitAvatar email="123+octocat@users.noreply.github.com" name="Octocat" />,
  )
  expect(container.querySelector('img')?.getAttribute('src')).toBe(
    'https://avatars.githubusercontent.com/u/123?v=4&s=96',
  )
  expect(digest).not.toHaveBeenCalled()
})

it('drops the image and shows the initial when loading fails', async () => {
  vi.stubGlobal('crypto', {
    subtle: { digest: () => Promise.resolve(new Uint8Array(32).buffer) },
  })
  const { container } = render(<GitAvatar email="author@example.com" name="Author" />)
  await waitFor(() => expect(container.querySelector('img')).not.toBeNull())
  fireEvent.error(container.querySelector('img') as HTMLImageElement)
  expect(container.querySelector('img')).toBeNull()
  expect(container.firstElementChild?.textContent).toContain('A')
})
