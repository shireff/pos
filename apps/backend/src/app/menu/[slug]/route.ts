import { NextRequest } from 'next/server';
import { renderMenuHtml } from '@packages/domain-catalog';
import { buildMenuDocument, findMenuCompanyBySlug, localMenuLink, menuHtmlResponse, menuNotFoundResponse } from '../../../lib/menu';

/**
 * The menu on the shop's own network, at the address the table cards print.
 *
 * Not gated, on purpose: a shop that has bought nothing still has a menu, and this
 * is the address that keeps working when the internet does not. The shop enters
 * the address of its own machine once in settings; nothing here guesses it.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  const company = await findMenuCompanyBySlug(slug);
  if (!company) return menuNotFoundResponse();

  const link = await localMenuLink(company);
  if (!link) {
    return new Response(
      'The shop address for this menu is not set. Set it in settings, for example 192.168.1.20:3001.\n',
      { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } },
    );
  }

  return menuHtmlResponse(renderMenuHtml(await buildMenuDocument(company, link)));
}
