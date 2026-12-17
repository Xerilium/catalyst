/**
 * @req FR:devops-build/build.local-install.unattended
 */

import * as fs from 'fs';
import * as path from 'path';

const source = fs.readFileSync(path.resolve(__dirname, '../../scripts/build.ts'), 'utf8');
const initCall = source.slice(source.indexOf('Running catalyst init'), source.indexOf('Self-hosting AI plugin'));

describe('build runs catalyst init unattended', () => {
  it('answers every init prompt with a parameter', () => {
    expect(initCall).toContain('launchers/catalyst.js init');
    expect(initCall).toContain('--platform');
    expect(initCall).toContain('--workflows none');
  });

  it('closes stdin so a missed prompt fails instead of hanging', () => {
    expect(initCall).toMatch(/stdio:\s*\['ignore'/);
    expect(initCall).not.toContain("stdio: 'inherit'");
  });

  it('declares an init parameter for each prompt in the init command', () => {
    const init = fs.readFileSync(path.resolve(__dirname, '../../src/resources/cli-commands/init.yaml'), 'utf8');
    for (const name of ['platform', 'setup', 'workflows']) {
      expect(init).toContain(`- string: ${name}`);
    }
  });
});
