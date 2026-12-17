/**
 * Unit tests for RequirementId parsing.
 */

import {
  parseRequirementId,
  parseShortFormId,
  parseQualifiedId,
  buildQualifiedId,
  isValidRequirementId,
  describeShortIdParseFailure,
} from '@traceability/parsers/id-parser.js';

/**
 * @req FR:req-traceability/id.format
 * @req FR:req-traceability/id.format.short
 * @req FR:req-traceability/id.format.full
 */
describe('RequirementId Parser', () => {
  // @req FR:req-traceability/id.format.short
  describe('parseShortFormId', () => {
    it('should parse valid short-form FR ID', () => {
      const result = parseShortFormId('FR:auth.session');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('FR');
      expect(result!.path).toBe('auth.session');
      expect(result!.scope).toBe('');
      expect(result!.short).toBe('FR:auth.session');
    });

    it('should parse valid short-form NFR ID', () => {
      const result = parseShortFormId('NFR:perf.scan-time');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('NFR');
      expect(result!.path).toBe('perf.scan-time');
    });

    it('should parse valid short-form REQ ID', () => {
      const result = parseShortFormId('REQ:general.setup');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('REQ');
      expect(result!.path).toBe('general.setup');
    });

    it('should parse single segment path', () => {
      const result = parseShortFormId('FR:auth');
      expect(result).not.toBeNull();
      expect(result!.path).toBe('auth');
    });

    it('should parse path with numeric segments', () => {
      const result = parseShortFormId('FR:v2.api.endpoint');
      expect(result).not.toBeNull();
      expect(result!.path).toBe('v2.api.endpoint');
    });

    it('should parse paths of any depth (no depth limit)', () => {
      // @req FR:req-traceability/id.format
      for (const path of ['a.b.c.d.e', 'a.b.c.d.e.f', 'a.b.c.d.e.f.g.h.i.j']) {
        const result = parseShortFormId(`FR:${path}`);
        expect(result).not.toBeNull();
        expect(result!.path).toBe(path);
      }
    });

    it('should parse deep qualified IDs and explain only structural failures', () => {
      // @req FR:req-traceability/id.format.full
      const result = parseQualifiedId('FR:feat/a.b.c.d.e.f.g');
      expect(result).not.toBeNull();
      expect(result!.path).toBe('a.b.c.d.e.f.g');
      expect(describeShortIdParseFailure('FR', 'a.b.c.d.e.f.g')).not.toMatch(/depth/);
    });

    it('should reject missing type prefix', () => {
      const result = parseShortFormId('auth.session');
      expect(result).toBeNull();
    });

    it('should reject invalid type prefix', () => {
      const result = parseShortFormId('INVALID:auth.session');
      expect(result).toBeNull();
    });

    it('should reject invalid characters in path', () => {
      const result = parseShortFormId('FR:auth/session');
      expect(result).toBeNull();
    });

    it('should reject empty path', () => {
      const result = parseShortFormId('FR:');
      expect(result).toBeNull();
    });

    it('should reject path starting with dot', () => {
      const result = parseShortFormId('FR:.auth');
      expect(result).toBeNull();
    });

    it('should reject path ending with dot', () => {
      const result = parseShortFormId('FR:auth.');
      expect(result).toBeNull();
    });

    it('should reject consecutive dots', () => {
      const result = parseShortFormId('FR:auth..session');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.entity
    it('should parse short-form entity ID with $ prefix', () => {
      const result = parseShortFormId('FR:$order-details');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('FR');
      expect(result!.path).toBe('$order-details');
      expect(result!.scope).toBe('');
      expect(result!.short).toBe('FR:$order-details');
    });

    // @req FR:req-traceability/id.format.entity
    it('should reject $ embedded mid-path', () => {
      const result = parseShortFormId('FR:foo$bar');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.entity
    it('should reject $ followed by non-alphanumeric', () => {
      const result = parseShortFormId('FR:$.bad');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.entity
    it('should reject double $ prefix', () => {
      const result = parseShortFormId('FR:$$double');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.interface
    it('should parse short-form interface ID with @ prefix at top level', () => {
      const result = parseShortFormId('FR:@cli');
      expect(result).not.toBeNull();
      expect(result!.path).toBe('@cli');
      expect(result!.short).toBe('FR:@cli');
    });

    // @req FR:req-traceability/id.format.interface
    it('should parse short-form interface ID with @ prefix on nested leaf', () => {
      const result = parseShortFormId('FR:design-decisions.@markdown');
      expect(result).not.toBeNull();
      expect(result!.path).toBe('design-decisions.@markdown');
      expect(result!.short).toBe('FR:design-decisions.@markdown');
    });

    // @req FR:req-traceability/id.format.interface
    it('should parse interface ID at multi-level nested position', () => {
      const result = parseShortFormId('FR:scenarios.structure.@interfaces');
      expect(result).not.toBeNull();
      expect(result!.path).toBe('scenarios.structure.@interfaces');
    });

    // @req FR:req-traceability/id.format.interface
    it('should reject @ embedded mid-token', () => {
      const result = parseShortFormId('FR:foo@bar');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.interface
    it('should reject @ followed by non-alphanumeric', () => {
      const result = parseShortFormId('FR:@.bad');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.interface
    it('should reject double @ prefix', () => {
      const result = parseShortFormId('FR:@@double');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.interface
    it('should reject combined $ and @ sigils', () => {
      const result = parseShortFormId('FR:$@mixed');
      expect(result).toBeNull();
    });
  });

  // @req FR:req-traceability/id.format.full
  describe('parseQualifiedId', () => {
    it('should parse valid qualified FR ID', () => {
      const result = parseQualifiedId('FR:auth/session.expiry');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('FR');
      expect(result!.scope).toBe('auth');
      expect(result!.path).toBe('session.expiry');
      expect(result!.qualified).toBe('FR:auth/session.expiry');
      expect(result!.short).toBe('FR:session.expiry');
    });

    it('should parse qualified ID with hyphenated scope', () => {
      const result = parseQualifiedId('FR:my-feature/path.to.req');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('my-feature');
      expect(result!.path).toBe('path.to.req');
    });

    it('should parse qualified NFR ID', () => {
      const result = parseQualifiedId('NFR:performance/memory.usage');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('NFR');
      expect(result!.scope).toBe('performance');
    });

    it('should parse qualified REQ ID', () => {
      const result = parseQualifiedId('REQ:general/setup.config');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('REQ');
    });

    it('should reject qualified ID without slash', () => {
      const result = parseQualifiedId('FR:auth.session');
      expect(result).toBeNull();
    });

    it('should reject invalid scope characters', () => {
      const result = parseQualifiedId('FR:auth_scope/session');
      expect(result).toBeNull();
    });

    it('should reject empty scope', () => {
      const result = parseQualifiedId('FR:/session.expiry');
      expect(result).toBeNull();
    });

    it('should reject empty path after scope', () => {
      const result = parseQualifiedId('FR:auth/');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.entity
    it('should parse qualified entity ID with $ prefix on path', () => {
      const result = parseQualifiedId('FR:payments/$payment-method');
      expect(result).not.toBeNull();
      expect(result!.type).toBe('FR');
      expect(result!.scope).toBe('payments');
      expect(result!.path).toBe('$payment-method');
      expect(result!.qualified).toBe('FR:payments/$payment-method');
      expect(result!.short).toBe('FR:$payment-method');
    });

    // @req FR:req-traceability/id.format.entity
    it('should reject $ embedded mid-path in qualified ID', () => {
      const result = parseQualifiedId('FR:feature/foo$bar');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format.interface
    it('should parse qualified interface ID with @ prefix at top level', () => {
      const result = parseQualifiedId('FR:feature-context/@cli');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('feature-context');
      expect(result!.path).toBe('@cli');
      expect(result!.qualified).toBe('FR:feature-context/@cli');
      expect(result!.short).toBe('FR:@cli');
    });

    // @req FR:req-traceability/id.format.interface
    it('should parse qualified interface ID with @ prefix on nested leaf', () => {
      const result = parseQualifiedId('FR:feature-context/index.@cli');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('feature-context');
      expect(result!.path).toBe('index.@cli');
      expect(result!.qualified).toBe('FR:feature-context/index.@cli');
    });

    // @req FR:req-traceability/id.format.interface
    it('should reject @ embedded mid-token in qualified ID', () => {
      const result = parseQualifiedId('FR:feature/foo@bar');
      expect(result).toBeNull();
    });

    // @req FR:req-traceability/id.format
    // @req FR:feature-context/spec.@file.nesting
    it('should parse nested scope with slash (split at last slash)', () => {
      const result = parseQualifiedId('FR:portal/shell/sessions.expiry');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('portal/shell');
      expect(result!.path).toBe('sessions.expiry');
      expect(result!.qualified).toBe('FR:portal/shell/sessions.expiry');
      expect(result!.short).toBe('FR:sessions.expiry');
    });

    // @req FR:feature-context/spec.@file.nesting
    it('should parse deeply nested scope', () => {
      const result = parseQualifiedId('FR:a/b/c/d/path.to.req');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('a/b/c/d');
      expect(result!.path).toBe('path.to.req');
    });

    // @req FR:feature-context/spec.@file.nesting
    it('should parse nested scope with entity sigil on path', () => {
      const result = parseQualifiedId('FR:portal/shell/$session');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('portal/shell');
      expect(result!.path).toBe('$session');
    });

    // @req FR:feature-context/spec.@file.nesting
    it('should parse nested scope with interface sigil on path', () => {
      const result = parseQualifiedId('FR:portal/shell/@cli');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('portal/shell');
      expect(result!.path).toBe('@cli');
    });

    // @req FR:feature-context/spec.@file.nesting
    it('should reject nested scope with empty segment (trailing slash before path)', () => {
      const result = parseQualifiedId('FR:portal//session.expiry');
      expect(result).toBeNull();
    });

    // @req FR:feature-context/spec.@file.nesting
    it('should reject nested scope with invalid segment characters', () => {
      const result = parseQualifiedId('FR:portal/SHELL/session.expiry');
      expect(result).toBeNull();
    });
  });

  // @req FR:req-traceability/id.format
  describe('parseRequirementId', () => {
    it('should auto-detect and parse short-form ID', () => {
      const result = parseRequirementId('FR:auth.session');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('');
    });

    it('should auto-detect and parse qualified ID', () => {
      const result = parseRequirementId('FR:auth/session.expiry');
      expect(result).not.toBeNull();
      expect(result!.scope).toBe('auth');
    });

    it('should return null for invalid ID', () => {
      const result = parseRequirementId('invalid');
      expect(result).toBeNull();
    });
  });

  describe('buildQualifiedId', () => {
    it('should build qualified ID from short-form and scope', () => {
      const shortForm = parseShortFormId('FR:session.expiry')!;
      const qualified = buildQualifiedId(shortForm, 'auth');
      expect(qualified.qualified).toBe('FR:auth/session.expiry');
      expect(qualified.scope).toBe('auth');
      expect(qualified.short).toBe('FR:session.expiry');
    });

    it('should preserve existing scope if already set', () => {
      const existing = parseQualifiedId('FR:existing/path.to.req')!;
      const qualified = buildQualifiedId(existing, 'new-scope');
      expect(qualified.scope).toBe('existing');
      expect(qualified.qualified).toBe('FR:existing/path.to.req');
    });
  });

  describe('isValidRequirementId', () => {
    it('should return true for valid short-form ID', () => {
      expect(isValidRequirementId('FR:auth.session')).toBe(true);
    });

    it('should return true for valid qualified ID', () => {
      expect(isValidRequirementId('FR:auth/session.expiry')).toBe(true);
    });

    it('should return false for invalid ID', () => {
      expect(isValidRequirementId('invalid')).toBe(false);
      expect(isValidRequirementId('')).toBe(false);
      expect(isValidRequirementId('FR:')).toBe(false);
    });
  });
});
