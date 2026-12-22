import { describe, expect, test } from 'bun:test';
import type { Tool } from '@modelcontextprotocol/server';
import { restrictTable, type ToolTable } from './relay.ts';

const route = (server: string) =>
  ({ server: { name: server }, tool: 'x' }) as never;

const tool = (name: string) => ({ name }) as Tool;

const table: ToolTable = {
  issues: [],
  tools: ['a_one', 'a_two', 'b_one', 'b_two'].map(tool),
  routes: new Map([
    ['a_one', route('a')],
    ['a_two', route('a')],
    ['b_one', route('b')],
    ['b_two', route('b')],
  ]),
};

const names = (restricted: ToolTable) => [...restricted.routes.keys()];
const both = new Set(['a', 'b']);

const exposure = (
  servers: ReadonlySet<string>,
  hidden: ReadonlySet<string> = new Set(),
  selected: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
) => ({ servers, hidden, selected });

describe('restrictTable', () => {
  test('keeps the tools of the given servers, less the hidden ones', () => {
    expect(names(restrictTable(table, exposure(new Set(['a']))))).toEqual([
      'a_one',
      'a_two',
    ]);
    expect(
      names(restrictTable(table, exposure(both, new Set(['b_one'])))),
    ).toEqual(['a_one', 'a_two', 'b_two']);
  });

  test('a server in Selection exposes only the names it keeps, the others are untouched', () => {
    const restricted = restrictTable(
      table,
      exposure(both, new Set(), new Map([['a', new Set(['a_two'])]])),
    );
    expect(names(restricted)).toEqual(['a_two', 'b_one', 'b_two']);
    expect(restricted.tools.map(({ name }) => name)).toEqual([
      'a_two',
      'b_one',
      'b_two',
    ]);
  });

  test('a tool the server adds later is left out of a Selection', () => {
    const grown: ToolTable = {
      ...table,
      routes: new Map([...table.routes, ['a_three', route('a')]]),
      tools: [...table.tools, tool('a_three')],
    };
    const selected = new Map([['a', new Set(['a_one'])]]);
    expect(
      names(restrictTable(grown, exposure(both, new Set(), selected))),
    ).toEqual(['a_one', 'b_one', 'b_two']);
  });

  test('an empty Selection exposes nothing of the server', () => {
    const restricted = restrictTable(
      table,
      exposure(both, new Set(), new Map([['a', new Set<string>()]])),
    );
    expect(names(restricted)).toEqual(['b_one', 'b_two']);
  });

  test('a Selection on a server the view does not hold changes nothing', () => {
    const restricted = restrictTable(
      table,
      exposure(new Set(['b']), new Set(), new Map([['a', new Set(['a_one'])]])),
    );
    expect(names(restricted)).toEqual(['b_one', 'b_two']);
  });

  test('a Selection wins over the mask: a hidden name it keeps stays exposed', () => {
    const restricted = restrictTable(
      table,
      exposure(
        both,
        new Set(['a_one', 'b_one']),
        new Map([['a', new Set(['a_one'])]]),
      ),
    );
    expect(names(restricted)).toEqual(['a_one', 'b_two']);
  });
});
