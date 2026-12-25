import { expect, it } from 'vitest';
import { DragArgsSchema } from '../../protocol/schemas';
import { dragPath } from '../tools/drag';

it('requires two elements and rejects coordinate and selector endpoints', () => {
  const target = { ref: 'e1' };
  const to = { role: 'draggable', name: 'Three' };
  expect(DragArgsSchema.parse({ target, to })).toEqual({ target, to });
  expect(DragArgsSchema.safeParse({ target }).success).toBe(false);
  expect(DragArgsSchema.safeParse({ target, to: { x: 12, y: 32 } }).success).toBe(false);
  expect(DragArgsSchema.safeParse({ target: { selector: '#item' }, to }).success).toBe(false);
});

it('moves in bounded steps up and across the page and ends at the drop point', () => {
  const to = { x: 120.5, y: 12 };
  const path = dragPath({ x: 0.5, y: 132 }, to);
  expect(path).toHaveLength(12);
  expect(path[0]).toEqual({ x: 10.5, y: 122 });
  expect(path.at(-1)).toEqual(to);
});
