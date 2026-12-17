/**
 * Names the macOS bundle of an unpackaged Electron run `Reactor`. The menu title reads the bundle, not `app.setName`. Pure.
 * @req FR:reactor/app/host.name.dev
 */
export function nameBundle(plist: string): string {
  const set = (xml: string, key: string) => {
    const re = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
    return re.test(xml) ? xml.replace(re, '$1Reactor$2') : xml.replace('</dict>', `<key>${key}</key><string>Reactor</string></dict>`);
  };
  return set(set(plist, 'CFBundleName'), 'CFBundleDisplayName');
}
