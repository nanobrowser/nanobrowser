import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  checkPlaybook,
  closeDb,
  deletePlaybook,
  getPlaybook,
  listPlaybooks,
  markPlaybookRun,
  savePlaybook,
  slugName,
} from '../index';
import type { Playbook } from '../index';

afterEach(async () => {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
});

const full: Playbook = {
  name: 'expense-report',
  description: 'File an expense report from the receipts I attach.',
  text: 'Open Expenses, create a report, attach the receipts and submit.',
  startUrl: 'https://www.concursolutions.com/',
  mode: 'ask',
};

describe('playbook checks', () => {
  it('needs a valid unused name, text, and a web start URL', () => {
    expect(checkPlaybook(full)).toBeNull();
    expect(checkPlaybook({ ...full, name: 'Expense Report' })).toBe('playbook.error.name');
    expect(checkPlaybook({ ...full, name: 'compact' })).toBe('playbook.error.taken');
    expect(checkPlaybook(full, [{ name: 'expense-report' }])).toBe('playbook.error.taken');
    expect(checkPlaybook({ ...full, text: '  ' })).toBe('playbook.error.text');
    expect(checkPlaybook({ ...full, startUrl: 'file:///etc/passwd' })).toBe('playbook.error.url');
  });

  it('makes a launcher-safe name', () => {
    expect(slugName('Expense Report!')).toBe('expense-report');
    expect(slugName('compact')).toBe('compact-playbook');
    expect(slugName('   ')).toBe('playbook');
  });
});

describe('the playbook store', () => {
  it('saves, refines, counts runs and deletes', async () => {
    const saved = await savePlaybook({ ...full, sourceConversationId: 'c1' });
    expect(saved).toMatchObject({ ...full, version: 1, runCount: 0, sourceConversationIds: ['c1'] });
    await markPlaybookRun(saved.id);
    const refined = await savePlaybook({
      id: saved.id,
      ...full,
      description: 'Refined',
      sourceConversationId: 'c2',
    });
    expect(refined).toMatchObject({
      description: 'Refined',
      version: 2,
      runCount: 1,
      sourceConversationIds: ['c1', 'c2'],
    });
    expect((await getPlaybook(saved.id))?.description).toBe('Refined');
    await savePlaybook({ ...full, name: 'second', text: 'Second.' });
    expect((await listPlaybooks()).map(p => p.name)).toEqual(['expense-report', 'second']);
    await deletePlaybook(saved.id);
    expect((await listPlaybooks()).map(p => p.name)).toEqual(['second']);
  });
});
