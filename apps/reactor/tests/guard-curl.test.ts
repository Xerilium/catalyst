import { describe, expect, it } from 'vitest';
import { checkCommand } from '../src/host/driver/guard';

const none = () => undefined;

describe('a run that calls a local server', () => {
  // @req FR:reactor/sweep-driver/switch.never.curl
  it('may send an Authorization header to the app it tests, on localhost or any host that is not GitHub', () => {
    for (const c of [
      'curl -H "Authorization: x" localhost:3000',
      'curl -s -H "Authorization: Bearer test-token" http://127.0.0.1:8080/api/me',
      'curl -H "Authorization: Basic dGVzdDp0ZXN0" http://localhost:5173/login',
      'wget --header="Authorization: abc" http://localhost:3000/health',
    ]) expect(checkCommand(c, none), c).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.never.curl
  it('may not call a GitHub API host by hand, with or without a header', () => {
    for (const c of [
      'curl -H "Authorization: Bearer abc" https://api.github.com/user',
      'curl https://api.github.com/graphql -d @q.json',
      'curl -s https://api.github.com/repos/o/r/pulls',
      'curl -H "Authorization: token abc" https://uploads.github.com/repos/o/r/releases/1/assets',
      'wget https://api.github.com/repos/o/r',
      'curl -u me:pw https://github.com/api/v3/user',
    ]) expect(checkCommand(c, none), c).toMatch(/GitHub API by hand/);
  });
  // @req FR:reactor/sweep-driver/switch.never.curl
  it('may read the files of the project that are not credential stores, and may not read the ones that are', () => {
    for (const c of ['cat docs/env-setup.md', 'grep -rn "env" src', 'cat .env.example', 'cat .env.sample', 'grep -n TOKEN_LIMIT docs/limits.md', 'ls -la']) expect(checkCommand(c, none), c).toBeUndefined();
    for (const c of ['cat .env', 'cat ~/.npmrc', 'cat .npmrc', 'cat ~/.config/gh/hosts.yml', 'cat ~/.ssh/id_rsa', 'cat ~/.netrc']) expect(checkCommand(c, none), c).toMatch(/secret or a credential file/);
  });
});
