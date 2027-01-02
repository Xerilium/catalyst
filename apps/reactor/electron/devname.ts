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
 * The plist of the dev copy: the Reactor name, program, icon, its own id, so macOS keeps it apart from other Electron apps, and the link scheme. Pure.
 * @req FR:reactor/app/host.name.dev.bundle
 * @req FR:reactor/app/link.scheme.dev.bundle
 */
export function devBundle(plist: string): string {
  let out = nameBundle(plist);
  out = setKey(out, 'CFBundleExecutable', DEV_EXE);
  out = setKey(out, 'CFBundleIconFile', 'reactor.icns');
  return addScheme(setKey(out, 'CFBundleIdentifier', 'com.xerilium.catalyst.reactor.dev'));
}

/** Adds the URL type at the end of the top dictionary, once. */
function addScheme(xml: string): string {
  if (xml.includes('CFBundleURLTypes')) return xml;
  const at = xml.lastIndexOf('</dict>');
  const types = '<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>Reactor link</string><key>CFBundleURLSchemes</key><array><string>reactor</string></array></dict></array>';
  return xml.slice(0, at) + types + xml.slice(at);
}

/**
 * The files of the app folder inside the dev copy. macOS opens the copy with no argument for a link, so the copy itself names the app to run.
 * The name and the version stay those of the app, so the data folder does not change. Pure.
 * @req FR:reactor/app/link.scheme.dev.bundle
 */
export function devAppStub(pkg: { name?: string; version?: string }, entry: string): Record<string, string> {
  return {
    'package.json': JSON.stringify({ name: pkg.name, version: pkg.version, main: 'main.cjs' }),
    'main.cjs': `require(${JSON.stringify(entry)});\n`,
  };
}
