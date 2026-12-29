import type { MessageKey } from '../i18n'

export type ShortcutScope = 'app' | 'editor' | 'tree' | 'terminal' | 'context'
export type CommandDefinition = {
  id: string
  titleKey: MessageKey
  groupKey: MessageKey
  scope: ShortcutScope
  defaults: readonly string[]
  macDefaults?: readonly string[]
}

export type ShortcutPreset = 'vscode' | 'idea'

// Only replace commands with a counterpart or a conflicting Tide binding.
const IDEA: Record<string, { defaults: string[]; macDefaults?: string[] }> = {
  'view.commands': { defaults: ['Mod+Shift+a'] },
  'agent.ask': { defaults: ['Mod+Shift+p'] },
  'view.quickOpen': { defaults: ['Mod+Shift+n'], macDefaults: ['Mod+Shift+o'] },
  'app.newWindow': { defaults: ['Mod+Alt+n'], macDefaults: ['Mod+Shift+n'] },
  'view.projects': { defaults: ['Mod+Shift+o'], macDefaults: ['Mod+Alt+p'] },
  'view.gotoLine': { defaults: ['Mod+g'], macDefaults: ['Mod+l'] },
  'view.goToSymbol': { defaults: ['Mod+f12'] },
  'view.explorer': { defaults: ['Alt+1'], macDefaults: ['Mod+1'] },
  'view.structure': { defaults: ['Alt+7'], macDefaults: ['Mod+7'] },
  'view.git': { defaults: ['Alt+9'], macDefaults: ['Mod+9'] },
  'view.panel': { defaults: ['Alt+f12'] },
  'view.sidebar': { defaults: ['Mod+Shift+b'] },
  'view.back': { defaults: ['Mod+Alt+arrowleft'], macDefaults: ['Mod+['] },
  'view.forward': { defaults: ['Mod+Alt+arrowright'], macDefaults: ['Mod+]'] },
  'tab.next': { defaults: ['Alt+arrowright'], macDefaults: ['Mod+Shift+]'] },
  'tab.prev': { defaults: ['Alt+arrowleft'], macDefaults: ['Mod+Shift+['] },
  'tab.closeCurrent': { defaults: ['Mod+f4'], macDefaults: ['Mod+w'] },
  'editor.definition': { defaults: ['Mod+b'] },
  'editor.findReferences': { defaults: ['Alt+f7'] },
  'editor.format': { defaults: ['Mod+Alt+l'] },
  'tree.rename': { defaults: ['Shift+f6'] },
  'prefs.open': { defaults: ['Mod+Alt+s'], macDefaults: ['Mod+,'] },
}

export function defaultBindings(command: CommandDefinition, mac: boolean, preset: ShortcutPreset = 'vscode'): readonly string[] {
  const idea = preset === 'idea' && IDEA[command.id]
  if (idea) return mac && idea.macDefaults ? idea.macDefaults : idea.defaults
  return mac && command.macDefaults ? command.macDefaults : command.defaults
}

/** Stable metadata remains available when an action is hidden or unavailable. */
export const COMMANDS: readonly CommandDefinition[] = [
  {id: 'folder.open', groupKey: 'commands.group.file', titleKey: 'commands.folder.open', scope: 'app', defaults: ['Mod+o']},
  {id: 'file.open', groupKey: 'commands.group.file', titleKey: 'commands.file.open', scope: 'app', defaults: []},
  {id: 'app.newWindow', groupKey: 'commands.group.file', titleKey: 'commands.app.newWindow', scope: 'app', defaults: ['Mod+Shift+n']},
  {id: 'folder.close', groupKey: 'commands.group.file', titleKey: 'commands.folder.close', scope: 'app', defaults: ['Mod+Shift+q']},
  {id: 'file.new', groupKey: 'commands.group.file', titleKey: 'commands.file.new', scope: 'app', defaults: ['Mod+n']},
  {id: 'file.newOnDisk', groupKey: 'commands.group.file', titleKey: 'commands.file.newOnDisk', scope: 'app', defaults: []},
  {id: 'folder.new', groupKey: 'commands.group.file', titleKey: 'commands.folder.new', scope: 'app', defaults: []},
  {id: 'file.save', groupKey: 'commands.group.file', titleKey: 'commands.file.save', scope: 'app', defaults: ['Mod+s']},
  {id: 'file.saveAll', groupKey: 'commands.group.file', titleKey: 'commands.file.saveAll', scope: 'app', defaults: ['Mod+Shift+s']},
  {id: 'editor.definition', groupKey: 'commands.group.view', titleKey: 'commands.editor.definition', scope: 'editor', defaults: ['f12']},
  {id: 'editor.findReferences', groupKey: 'commands.group.view', titleKey: 'commands.editor.findReferences', scope: 'editor', defaults: ['Shift+f12']},
  {id: 'editor.format', groupKey: 'commands.group.file', titleKey: 'commands.editor.format', scope: 'editor', defaults: ['Shift+Alt+f']},
  {id: 'tab.close', groupKey: 'commands.group.file', titleKey: 'commands.tab.close', scope: 'app', defaults: ['Mod+Shift+w']},
  {id: 'tab.next', groupKey: 'commands.group.file', titleKey: 'commands.tab.next', scope: 'app', defaults: ['Mod+Shift+]']},
  {id: 'tab.prev', groupKey: 'commands.group.file', titleKey: 'commands.tab.prev', scope: 'app', defaults: ['Mod+Shift+[']},
  {id: 'tab.welcome', groupKey: 'commands.group.file', titleKey: 'commands.tab.welcome', scope: 'app', defaults: []},
  {id: 'agent.ask', groupKey: 'commands.group.agent', titleKey: 'commands.agent.ask', scope: 'app', defaults: ['Mod+Shift+a']},
  {id: 'agent.tasks', groupKey: 'commands.group.agent', titleKey: 'commands.agent.tasks', scope: 'app', defaults: ['Mod+Shift+j']},
  {id: 'agent.nextTask', groupKey: 'commands.group.agent', titleKey: 'commands.agent.nextTask', scope: 'app', defaults: ['Mod+Shift+.']},
  {id: 'view.timeline', groupKey: 'commands.group.view', titleKey: 'flow.history', scope: 'app', defaults: []},
  {id: 'terminal.services', groupKey: 'commands.group.terminal', titleKey: 'flow.services', scope: 'app', defaults: []},
  {id: 'agent.variants', groupKey: 'commands.group.agent', titleKey: 'flow.variants', scope: 'app', defaults: []},
  {id: 'browser.inspect', groupKey: 'commands.group.agent', titleKey: 'flow.inspect', scope: 'app', defaults: []},
  {id: 'browser.open', groupKey: 'commands.group.agent', titleKey: 'commands.browser.open', scope: 'app', defaults: []},
  {id: 'tab.closeOthers', groupKey: 'commands.group.tabs', titleKey: 'commands.tab.closeOthers', scope: 'app', defaults: []},
  {id: 'tab.closeLeft', groupKey: 'commands.group.tabs', titleKey: 'commands.tab.closeLeft', scope: 'app', defaults: []},
  {id: 'tab.closeRight', groupKey: 'commands.group.tabs', titleKey: 'commands.tab.closeRight', scope: 'app', defaults: []},
  {id: 'tab.closeAll', groupKey: 'commands.group.tabs', titleKey: 'commands.tab.closeAll', scope: 'app', defaults: []},
  {id: 'tab.reopenClosed', groupKey: 'commands.group.tabs', titleKey: 'commands.tab.reopenClosed', scope: 'app', defaults: ['Mod+Shift+t']},
  {id: 'view.gotoLine', groupKey: 'commands.group.view', titleKey: 'commands.view.gotoLine', scope: 'app', defaults: []},
  {id: 'tab.closeUnmodified', groupKey: 'commands.group.tabs', titleKey: 'commands.tab.closeUnmodified', scope: 'app', defaults: []},
  {id: 'tab.pin', groupKey: 'commands.group.tabs', titleKey: 'commands.tab.pin', scope: 'app', defaults: []},
  {id: 'view.splitRight', groupKey: 'commands.group.tabs', titleKey: 'commands.view.splitRight', scope: 'app', defaults: ['Mod+\\']},
  {id: 'view.splitDown', groupKey: 'commands.group.tabs', titleKey: 'commands.view.splitDown', scope: 'app', defaults: ['Mod+Shift+\\']},
  {id: 'view.splitRightMove', groupKey: 'commands.group.tabs', titleKey: 'commands.view.splitRightMove', scope: 'app', defaults: []},
  {id: 'view.splitDownMove', groupKey: 'commands.group.tabs', titleKey: 'commands.view.splitDownMove', scope: 'app', defaults: []},
  {id: 'view.unsplit', groupKey: 'commands.group.tabs', titleKey: 'commands.view.unsplit', scope: 'app', defaults: []},
  {id: 'view.fold', groupKey: 'commands.group.view', titleKey: 'commands.view.fold', scope: 'editor', defaults: ['Mod+Alt+[', 'Ctrl+Alt+[']},
  {id: 'view.unfold', groupKey: 'commands.group.view', titleKey: 'commands.view.unfold', scope: 'editor', defaults: ['Mod+Alt+]', 'Ctrl+Alt+]']},
  {id: 'view.foldAll', groupKey: 'commands.group.view', titleKey: 'commands.view.foldAll', scope: 'editor', defaults: ['Mod+Alt+Shift+[', 'Ctrl+Alt+Shift+[']},
  {id: 'view.unfoldAll', groupKey: 'commands.group.view', titleKey: 'commands.view.unfoldAll', scope: 'editor', defaults: ['Mod+Alt+Shift+]', 'Ctrl+Alt+Shift+]']},
  {id: 'view.wordWrap', groupKey: 'commands.group.view', titleKey: 'commands.view.wordWrap', scope: 'editor', defaults: ['Alt+z']},
  {id: 'view.explorer', groupKey: 'commands.group.view', titleKey: 'commands.view.explorer', scope: 'app', defaults: ['Mod+Shift+e']},
  {id: 'view.search', groupKey: 'commands.group.view', titleKey: 'commands.view.search', scope: 'app', defaults: ['Mod+Shift+f']},
  {id: 'view.git', groupKey: 'commands.group.view', titleKey: 'commands.view.git', scope: 'app', defaults: ['Mod+Shift+g']},
  {id: 'view.structure', groupKey: 'commands.group.view', titleKey: 'commands.view.structure', scope: 'app', defaults: ['Mod+u']},
  {id: 'view.goToSymbol', groupKey: 'commands.group.view', titleKey: 'commands.view.goToSymbol', scope: 'app', defaults: []},
  {id: 'view.maxPane', groupKey: 'commands.group.view', titleKey: 'layout.maxPane', scope: 'app', defaults: []},
  {id: 'view.notifications', groupKey: 'commands.group.view', titleKey: 'notifications.title', scope: 'app', defaults: []},
  {id: 'view.sidebar', groupKey: 'commands.group.view', titleKey: 'commands.view.sidebar', scope: 'app', defaults: ['Mod+b']},
  {id: 'view.back', groupKey: 'commands.group.view', titleKey: 'commands.view.back', scope: 'app', defaults: ['Alt+arrowleft'], macDefaults: ['Ctrl+-']},
  {id: 'view.forward', groupKey: 'commands.group.view', titleKey: 'commands.view.forward', scope: 'app', defaults: ['Alt+arrowright'], macDefaults: ['Ctrl+Shift+-']},
  {id: 'view.panel', groupKey: 'commands.group.view', titleKey: 'commands.view.panel', scope: 'app', defaults: ['Mod+j']},
  {id: 'view.projects', groupKey: 'commands.group.view', titleKey: 'commands.view.projects', scope: 'app', defaults: ['Mod+Shift+o']},
  {id: 'view.favoriteFiles', groupKey: 'commands.group.view', titleKey: 'commands.view.favoriteFiles', scope: 'app', defaults: ['Mod+e']},
  {id: 'terminal.new', groupKey: 'commands.group.terminal', titleKey: 'commands.terminal.new', scope: 'app', defaults: []},
  {id: 'search.clear', groupKey: 'commands.group.search', titleKey: 'commands.search.clear', scope: 'app', defaults: []},
  {id: 'theme.cycle', groupKey: 'commands.group.appearance', titleKey: 'commands.theme.cycle', scope: 'app', defaults: ['Mod+Shift+k']},
  {id: 'appearance.toggle', groupKey: 'commands.group.appearance', titleKey: 'commands.appearance.toggle', scope: 'app', defaults: ['Mod+Shift+l']},
  {id: 'appearance.menu', groupKey: 'commands.group.appearance', titleKey: 'commands.appearance.menu', scope: 'app', defaults: []},
  {id: 'theme.eyecare', groupKey: 'commands.group.appearance', titleKey: 'commands.theme.eyecare', scope: 'app', defaults: []},
  {id: 'theme.dracula', groupKey: 'commands.group.appearance', titleKey: 'commands.theme.dracula', scope: 'app', defaults: []},
  {id: 'theme.dracula-soft', groupKey: 'commands.group.appearance', titleKey: 'commands.theme.dracula-soft', scope: 'app', defaults: []},
  {id: 'blame.toggle', groupKey: 'commands.group.appearance', titleKey: 'commands.blame.toggle', scope: 'app', defaults: []},
  {id: 'prefs.open', groupKey: 'commands.group.appearance', titleKey: 'commands.prefs.open', scope: 'app', defaults: ['Mod+,']},
  {id: 'tree.collapse', groupKey: 'commands.group.project', titleKey: 'commands.tree.collapse', scope: 'app', defaults: []},
  {id: 'tree.refresh', groupKey: 'commands.group.project', titleKey: 'commands.tree.refresh', scope: 'app', defaults: []},
  {id: 'workspace.remove', groupKey: 'commands.group.project', titleKey: 'commands.workspace.remove', scope: 'app', defaults: []},
  {id: 'git.refresh', groupKey: 'commands.group.git', titleKey: 'commands.git.refresh', scope: 'app', defaults: []},
  {id: 'git.pull', groupKey: 'commands.group.git', titleKey: 'commands.git.pull', scope: 'app', defaults: []},
  {id: 'git.push', groupKey: 'commands.group.git', titleKey: 'commands.git.push', scope: 'app', defaults: []},
  {id: 'view.everywhere', groupKey: 'commands.group.view', titleKey: 'everywhere.title', scope: 'app', defaults: []},
  {id: 'view.quickOpen', groupKey: 'commands.group.view', titleKey: 'shortcuts.action.view.quickOpen', scope: 'app', defaults: ['Mod+p', 'Ctrl+g', 'Mod+g']},
  {id:'mcp.start', groupKey:'settings.section.mcp.label', titleKey:'mcp.start',scope:'app',defaults:[]},
  {id:'mcp.stop', groupKey:'settings.section.mcp.label', titleKey:'mcp.stop',scope:'app',defaults:[]},
  {id:'mcp.copy', groupKey:'settings.section.mcp.label', titleKey:'mcp.copy',scope:'app',defaults:[]},
  {id:'mcp.clients', groupKey:'settings.section.mcp.label', titleKey:'mcp.clients',scope:'app',defaults:[]},
  {id:'mcp.review', groupKey:'settings.section.mcp.label', titleKey:'mcp.review',scope:'app',defaults:[]},
  {id:'mcp.reset', groupKey:'settings.section.mcp.label', titleKey:'mcp.reset',scope:'app',defaults:[]},
  {id: 'view.commands', groupKey: 'commands.group.view', titleKey: 'shortcuts.action.view.commands', scope: 'app', defaults: ['Mod+Shift+p']},
  {id: 'editor.find', groupKey: 'commands.group.view', titleKey: 'shortcuts.action.editor.find', scope: 'editor', defaults: ['Mod+f']},
  {id: 'tab.closeCurrent', groupKey: 'commands.group.tabs', titleKey: 'shortcuts.action.tab.closeCurrent', scope: 'app', defaults: ['Mod+w']},
  {id: 'tab.newCurrent', groupKey: 'commands.group.tabs', titleKey: 'shortcuts.action.tab.newCurrent', scope: 'app', defaults: ['Mod+t']},
  {id: 'app.cycleWindow', groupKey: 'commands.group.view', titleKey: 'shortcuts.action.app.cycleWindow', scope: 'app', defaults: ['Mod+`']},
  {id: 'editor.zoomIn', groupKey: 'commands.group.appearance', titleKey: 'shortcuts.action.editor.zoomIn', scope: 'editor', defaults: ['Mod+=', 'Mod+Shift+=']},
  {id: 'editor.zoomOut', groupKey: 'commands.group.appearance', titleKey: 'shortcuts.action.editor.zoomOut', scope: 'editor', defaults: ['Mod+-']},
  {id: 'tree.open', groupKey: 'commands.group.project', titleKey: 'shortcuts.action.tree.open', scope: 'tree', defaults: ['Mod+enter']},
  {id: 'tree.rename', groupKey: 'commands.group.project', titleKey: 'shortcuts.action.tree.rename', scope: 'tree', defaults: ['Mod+r', 'f2']},
  {id: 'tree.delete', groupKey: 'commands.group.project', titleKey: 'shortcuts.action.tree.delete', scope: 'tree', defaults: ['Mod+delete']},
  {id: 'terminal.clear', groupKey: 'commands.group.terminal', titleKey: 'shortcuts.action.terminal.clear', scope: 'terminal', defaults: ['Mod+k']},
  {id: 'panel.show', groupKey: 'commands.group.view', titleKey: 'shortcuts.action.panel.show', scope: 'app', defaults: []},
  {id: 'agent.voice', groupKey: 'commands.group.view', titleKey: 'voice.title', scope: 'context', defaults: ['Mod+Shift+m']},
  {id: 'context.openOrLatest', groupKey: 'commands.group.view', titleKey: 'shortcuts.action.context.openOrLatest', scope: 'context', defaults: ['Mod+arrowdown']},
  {id: 'agent.context.add', groupKey: 'commands.group.agent', titleKey: 'agent.context.add', scope: 'context', defaults: []},
  {id: 'agent.context.explain', groupKey: 'commands.group.agent', titleKey: 'agent.context.explain', scope: 'context', defaults: []},
  {id: 'agent.context.refactor', groupKey: 'commands.group.agent', titleKey: 'agent.context.refactor', scope: 'context', defaults: []},
  {id: 'agent.context.terminal', groupKey: 'commands.group.agent', titleKey: 'agent.context.terminal', scope: 'context', defaults: []},
]

export const commandDefinition = (id: string) => COMMANDS.find(command => command.id === id)
