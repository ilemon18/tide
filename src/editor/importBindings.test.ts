import { javascript } from '@codemirror/lang-javascript'
import { java } from '@codemirror/lang-java'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { expect, it } from 'vitest'
import { importScan, type ImportBindingLang } from './importBindings'

function scan(source: string, lang: ImportBindingLang, extension: Extension) {
  const state = EditorState.create({ doc: source, extensions: [extension] })
  const tree = ensureSyntaxTree(state, state.doc.length, 1000)
  if (!tree) throw new Error('syntax tree did not finish parsing')
  const result = importScan(tree, state.doc, lang)
  return {
    statements: result.statements,
    names: result.bindings.map((binding) => [binding.name, state.doc.sliceString(binding.from, binding.to)] as const),
  }
}

const tsx = javascript({ typescript: true, jsx: true })

it('extracts JS/TS default, named, alias and namespace bindings', () => {
  const { names } = scan(
    "import Default, { plain, type Kind, original as local } from './mod'\nimport * as api from './api'",
    'js',
    tsx,
  )
  expect(names).toEqual([
    ['Default', 'Default'],
    ['plain', 'plain'],
    ['Kind', 'Kind'],
    ['local', 'local'],
    ['api', 'api'],
  ])
})

it('keeps the parseImports fallback for default plus namespace imports', () => {
  const { names } = scan("import Foo, * as NS from './x'", 'js', tsx)
  expect(names).toEqual([
    ['Foo', 'Foo'],
    ['NS', 'NS'],
  ])
})

it('ignores import-shaped text in templates and side-effect imports', () => {
  const source = [
    "import './styles.css'",
    'const sample = `',
    "import { Fake } from './fake'",
    '`',
    "import { Real } from './real'",
  ].join('\n')
  const { names } = scan(source, 'js', tsx)
  expect(names).toEqual([['Real', 'Real']])
})

it('extracts Python module roots, aliases and parenthesized from-imports', () => {
  const source = [
    'import os.path',
    'import numpy as np, pandas',
    'from collections import OrderedDict, defaultdict as dd',
    'from pkg.sub import (',
    '    Alpha,  # first',
    '    Beta as B,',
    ')',
    'from x import *',
    'def load():',
    '    import json',
  ].join('\n')
  const { names } = scan(source, 'python', python())
  expect(names).toEqual([
    ['os', 'os'],
    ['np', 'np'],
    ['pandas', 'pandas'],
    ['OrderedDict', 'OrderedDict'],
    ['dd', 'dd'],
    ['Alpha', 'Alpha'],
    ['B', 'B'],
    ['json', 'json'],
  ])
})

it('extracts Rust aliases, nested groups and self bindings', () => {
  const source = [
    'use std::collections::HashMap;',
    'use std::io::{self, Read, Write as W};',
    'use crate::foo::bar::{Baz, qux as q};',
    'use foo::*;',
    'pub use crate::api::Client;',
    'fn main() {}',
  ].join('\n')
  const { names } = scan(source, 'rust', rust())
  expect(names).toEqual([
    ['HashMap', 'HashMap'],
    ['io', 'self'],
    ['Read', 'Read'],
    ['W', 'W'],
    ['Baz', 'Baz'],
    ['q', 'q'],
  ])
})

it('extracts Java class names and static members, skipping wildcards', () => {
  const source = [
    'import java.util.List;',
    'import java.util.*;',
    'import static java.util.Collections.emptyList;',
    'import static java.util.Collections.*;',
    'class A {}',
  ].join('\n')
  const { names } = scan(source, 'java', java())
  expect(names).toEqual([
    ['List', 'List'],
    ['emptyList', 'emptyList'],
  ])
})
