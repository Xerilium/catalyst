/** The name of a control by the common rules: aria-label, aria-labelledby, content, title, alt, placeholder, a label. */
export const nameOf = (el: HTMLElement): string => {
  const by = el.getAttribute('aria-labelledby')?.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
  const label = el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : el.closest('label')?.textContent;
  return el.getAttribute('aria-label') || by || el.textContent?.trim() || label || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('placeholder') || (el.querySelector('svg[aria-label], img[alt]')?.getAttribute('aria-label') ?? '') || '';
};
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** The controls under `root` that have no name, or whose aria-label leaves out their visible text. */
export const a11yFaults = (root: ParentNode = document.body): string[] => {
  const bad: string[] = [];
  const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=menuitem], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=img]';
  for (const el of root.querySelectorAll<HTMLElement>(sel)) {
    if (el.closest('[aria-hidden=true], [hidden]') || el.hasAttribute('data-tabster-dummy')) continue;
    const name = nameOf(el).trim();
    const tag = `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 30)}`;
    if (!name) { bad.push(`no name: ${tag}`); continue; }
    // The visible text must sit in the name, so a voice command that says the label reaches the control.
    const aria = el.getAttribute('aria-label');
    if (aria && el.tagName === 'BUTTON') {
      const visible = norm([...el.childNodes].map((n) => (n.nodeType === 3 ? n.textContent ?? '' : (n as HTMLElement).matches?.('[aria-hidden=true], svg') ? '' : (n as HTMLElement).textContent ?? '')).join(' '));
      if (visible && /[a-z0-9]/.test(visible) && !norm(aria).includes(visible)) bad.push(`label not in name: ${tag} "${visible}" vs "${aria}"`);
    }
  }
  return bad;
};

/** The name of the model pill of a chat: its fixed words, then the model it shows. */
export const MODEL_PILL = { name: /^Model and effort(: .+)?$/ };

/** The left rail Chat tile. Its name starts with the visible label, then the unread count. */
export const railChat = (): HTMLElement => document.querySelector('[data-chat-toggle]') as HTMLElement;
