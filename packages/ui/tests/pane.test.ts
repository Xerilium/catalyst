import { describe, expect, it } from 'vitest';
import { addressParts, chipOf, crumbOf, prTitleOf, defaultPaneWidth, paneCovered, paneKey, paneLayout, prKeyOf, stepWidth, toolbarState } from '../src/pane';

describe('pane rules', () => {
  /**
   * @req FR:reactor/app/pane.layer
   * @req FR:reactor/app/pane.layer.flyout
   */
  it('hides the pane for a modal layer, and for a flyout only while the two overlap', () => {
    const pane = { x: 720, y: 40, width: 700, height: 600 };
    const fly = (x: number) => ({ modal: false, box: { x, y: 400, width: 340, height: 300 } });
    expect(paneCovered(pane, [])).toBe(false);
    expect(paneCovered(pane, [fly(60)])).toBe(false);
    expect(paneCovered(pane, [fly(380)])).toBe(false);
    expect(paneCovered(pane, [fly(381)])).toBe(true);
    expect(paneCovered(pane, [{ modal: false, box: { x: 800, y: 0, width: 0, height: 0 } }])).toBe(false);
    expect(paneCovered(pane, [{ modal: true, box: { x: 0, y: 0, width: 10, height: 10 } }])).toBe(true);
    expect(paneCovered(null, [fly(800)])).toBe(false);
  });
  // @req FR:reactor/app/pane.layout.default
  it('opens at 48% of the window, between 480 and 760px', () => {
    expect(defaultPaneWidth(1440)).toBe(691);
    expect(defaultPaneWidth(1100)).toBe(528);
    expect(defaultPaneWidth(2000)).toBe(760);
    expect(defaultPaneWidth(900)).toBe(480);
  });
  // @req FR:reactor/app/pane.layout.min
  // @req FR:reactor/app/pane.layout.min.pane
  it('keeps the board at 640px and the pane at 420px', () => {
    expect(paneLayout(1440, 900)).toEqual({ mode: 'split', width: 800 });
    expect(paneLayout(1440, 100)).toEqual({ mode: 'split', width: 420 });
    expect(paneLayout(1100, 700)).toEqual({ mode: 'split', width: 460 });
    expect(paneLayout(1440).width).toBe(691);
  });
  // @req FR:reactor/app/pane.layout.overlay
  it('shows the pane over the board below 1100px', () => {
    expect(paneLayout(1099, 600)).toEqual({ mode: 'overlay', width: 934 });
    expect(paneLayout(500, 600)).toEqual({ mode: 'overlay', width: 425 });
  });
  // @req FR:reactor/app/pane.layout.divider
  it('moves the divider by arrow keys, Shift, Home, and End', () => {
    expect(stepWidth(1440, 700, 'ArrowLeft', false)).toBe(716);
    expect(stepWidth(1440, 700, 'ArrowRight', false)).toBe(684);
    expect(stepWidth(1440, 700, 'ArrowLeft', true)).toBe(764);
    expect(stepWidth(1440, 700, 'Home', false)).toBe(420);
    expect(stepWidth(1440, 700, 'End', false)).toBe(800);
    expect(stepWidth(1440, 420, 'ArrowRight', true)).toBe(420);
    expect(stepWidth(1440, 700, 'a', false)).toBeNull();
  });
  // @req FR:reactor/app/pane.toolbar.address
  it('splits the address into host and muted path', () => {
    expect(addressParts('https://github.com/acme/app/pull/918?x=1')).toEqual({ host: 'github.com', path: '/acme/app/pull/918?x=1' });
    expect(addressParts('')).toEqual({ host: '', path: '' });
    expect(addressParts('not a url')).toEqual({ host: '', path: 'not a url' });
  });
  // @req FR:reactor/app/pane.toolbar.chip
  // @req FR:reactor/app/pane.active
  it('names the PR an address shows', () => {
    expect(chipOf('https://github.com/acme/app/pull/918/files')).toBe('app #918');
    expect(chipOf('https://github.com/acme/app/issues/3')).toBeNull();
    expect(prKeyOf('https://github.com/acme/app/pull/918#x')).toBe('acme/app#918');
    expect(prKeyOf('https://github.com/acme')).toBeNull();
    expect(prKeyOf('')).toBeNull();
  });
  // @req FR:reactor/app/pane.toolbar.chip
  // @req FR:reactor/app/pane.toolbar.chip.other
  it('reads the breadcrumb of an address: a PR with its page title, or the host', () => {
    expect(crumbOf('https://github.com/acme/app/pull/918/files', 'Fix the thing by octocat · Pull Request #918 · acme/app'))
      .toEqual({ kind: 'pr', owner: 'acme', repo: 'app', number: 918, title: 'Fix the thing' });
    expect(crumbOf('https://github.com/acme/app/pull/918', '')).toEqual({ kind: 'pr', owner: 'acme', repo: 'app', number: 918, title: '' });
    expect(crumbOf('https://github.com/login', 'Sign in')).toEqual({ kind: 'page', host: 'github.com' });
    expect(crumbOf('', '')).toBeNull();
    expect(prTitleOf('Add x · Pull Request #5 · a/b')).toBe('Add x');
    expect(prTitleOf('Sign in')).toBe('');
  });
  // @req FR:reactor/app/pane.toolbar.history
  // @req FR:reactor/app/pane.toolbar.loading
  it('disables Back and Forward without history and swaps Reload for Stop while loading', () => {
    const s = { url: 'u', title: '', loading: false, canBack: false, canForward: true };
    expect(toolbarState(s)).toEqual({ backDisabled: true, forwardDisabled: false, reload: 'reload', bar: false });
    expect(toolbarState({ ...s, loading: true })).toEqual({ backDisabled: true, forwardDisabled: false, reload: 'stop', bar: true });
  });
  // @req FR:reactor/app/pane.keys
  it('maps the pane keys', () => {
    const k = (key: string, o: object = {}) => paneKey({ key, meta: false, ctrl: false, shift: false, ...o });
    expect(k('\\', { meta: true })).toBe('toggle');
    expect(k('\\', { ctrl: true })).toBe('toggle');
    expect(k('[', { meta: true })).toBe('back');
    expect(k(']', { meta: true })).toBe('forward');
    expect(k('F6')).toBe('cycle');
    expect(k('F6', { shift: true })).toBe('cycle');
    expect(k('Escape')).toBe('escape');
    expect(k('[')).toBeNull();
    expect(k('a', { meta: true })).toBeNull();
  });
});
