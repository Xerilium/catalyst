/** The dev copy of the Electron bundle, relative to the app folder. The installed Electron stays as it is. */
export const DEV_APP = 'node_modules/.cache/reactor-dev/Reactor.app';
/** The program of the dev copy, so `ps` and Activity Monitor read Reactor. */
export const DEV_EXE = 'Reactor';

/** Sets one plist string key, or adds it when it is not there. */
function setKey(xml: string, key: string, value: string): string {
  const re = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
  return re.test(xml) ? xml.replace(re, `$1${value}$2`) : xml.replace('</dict>', `<key>${key}</key><string>${value}</string></dict>`);
}

/**
 * Names the macOS bundle of an unpackaged Electron run `Reactor`. The menu title reads the bundle, not `app.setName`. Pure.
 * @req FR:reactor/app/host.name.dev
 */
export function nameBundle(plist: string): string {
  return setKey(setKey(plist, 'CFBundleName', 'Reactor'), 'CFBundleDisplayName', 'Reactor');
}

/**
 * The plist of the dev copy: the Reactor name, program, icon, and its own id, so macOS keeps it apart from other Electron apps. Pure.
 * @req FR:reactor/app/host.name.dev.bundle
 */
export function devBundle(plist: string): string {
  let out = nameBundle(plist);
  out = setKey(out, 'CFBundleExecutable', DEV_EXE);
  out = setKey(out, 'CFBundleIconFile', 'reactor.icns');
  return setKey(out, 'CFBundleIdentifier', 'com.xerilium.catalyst.reactor.dev');
}
