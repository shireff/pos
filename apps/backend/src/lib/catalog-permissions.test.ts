import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { assertCatalogPermission } from './catalog-permissions';
import { authHeaders, tenantToken } from '../test-support/auth-token';

function requestWith(headers: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost/api/v1/products', { headers });
}

describe('assertCatalogPermission', () => {
  it('allows a permission carried by the signed tenant token', async () => {
    const request = requestWith(authHeaders(['catalog.view', 'catalog.create']));

    await expect(assertCatalogPermission(request, 'catalog.create')).resolves.toBeUndefined();
  });

  it('rejects missing permissions with a permission code', async () => {
    const request = requestWith(authHeaders(['catalog.view']));

    await expect(assertCatalogPermission(request, 'catalog.edit')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      permissionCode: 'catalog.edit',
    });
  });

  it('rejects a self-declared x-user-permissions header', async () => {
    const request = requestWith({ 'x-user-permissions': 'catalog.edit' });

    await expect(assertCatalogPermission(request, 'catalog.edit')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects a token whose signature does not verify', async () => {
    const [header, , signature] = tenantToken(['catalog.edit']).split('.');
    const forged = `${header}.${Buffer.from(
      JSON.stringify({ userId: 'attacker', companyId: 'company-1', branchRoles: ['catalog.edit'] }),
    ).toString('base64url')}.${signature}`;

    await expect(
      assertCatalogPermission(requestWith({ authorization: `Bearer ${forged}` }), 'catalog.edit'),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a request with no credentials at all', async () => {
    await expect(assertCatalogPermission(requestWith({}), 'catalog.view')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});
