import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { renderMd } from '../src/render';
import { ctx, pr } from './helpers';


describe('renderMd', () => {
  /**
   * @req FR:reactor/queue/list.md
   * @req FR:reactor/queue/list.md.table
   * @req FR:reactor/queue/list.md.footer.stalled
   * @req FR:reactor/queue/list.md.footer.hidden
   */
  it('prints one table with linked PRs, then the footer', () => {
    const p = pr({ title: 'Add the very long feature title here' });
    const md = renderMd(buildQueue([p], ctx()));
    expect(md).toContain('| # | PR | Do | Why | Min |');
    expect(md).toContain(`| 1 | [${p.number}](${p.url}) Add the very long feature… | Enable Autopilot | Agent review clean. No open threads. | 1 |`);
    expect(md).not.toContain('Pending live review');
  });
  it('says nothing waits on you, then counts stalled and hidden', () => {
    const d = () => pr({ author: 'dev', draft: true });
    const l = { ...buildQueue([d(), d()], ctx({ policy: { showOthers: false } })), stalled: 1 };
    const md = renderMd(l);
    expect(md).toContain('Nothing waits on you.');
    expect(md).toContain('1 PR stalled with no agent.');
    expect(md).toContain('2 PRs not shown.');
  });
  // @req FR:reactor/queue/list.md.footer.unread
  it('counts the PRs that could not be read apart from the hidden ones', () => {
    const md = renderMd(buildQueue([pr({ author: 'dev', unread: true, headOid: '' }), pr({ author: 'dev', unread: true, headOid: '' })], ctx({ policy: { showOthers: false } })));
    expect(md).toContain('2 PRs not shown.');
    expect(md).toContain('2 PRs could not be read.');
    expect(renderMd(buildQueue([pr({ author: 'dev', draft: true })], ctx({ policy: { showOthers: false } })))).not.toContain('could not be read');
  });
  it('lists a live validation PR as a row, not a footer line', () => {
    const p = pr({ body: '## Live validation\n- [ ] Open it' });
    expect(renderMd(buildQueue([p], ctx()))).toContain(`[${p.number}](${p.url})`);
  });
  it('is the same text on every call', () => {
    const l = buildQueue([pr()], ctx());
    expect(renderMd(l)).toBe(renderMd(l));
  });
});
