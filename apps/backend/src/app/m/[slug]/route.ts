import { NextRequest } from 'next/server';
import { renderMenuHtml } from '@packages/domain-catalog';
import {
  buildMenuDocument,
  findMenuCompanyBySlug,
  isPublicMenuLive,
  menuHtmlResponse,
  menuNotFoundResponse,
  publicMenuLink,
} from '../../../lib/menu';

/**
 * The public menu: the address printed on an online card, opened by anyone.
 *
 * It exists only when two separate things are true, and they are separate on
 * purpose. The platform grants the feature to this client, and the owner switches
 * it on. Either one missing and the address answers "not found", the same answer a
 * shop that does not exist gets, so the address cannot be used to find out what
 * the platform has sold to whom.
 *
 * No login, no session, no cookie: a customer scanning a card on a table has none
 * of those, and asking for one is how a menu stops being a menu.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  const company = await findMenuCompanyBySlug(slug);
  if (!company) return menuNotFoundResponse();
  if (!(await isPublicMenuLive(company.companyId))) return menuNotFoundResponse();

  let link;
  try {
    link = publicMenuLink(company);
  } catch {
    // The platform has not configured the address it serves menus from. That is a
    // deployment fault, not a customer's problem, and it is not a 404.
    return new Response('The public menu address is not configured.\n', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  return menuHtmlResponse(renderMenuHtml(await buildMenuDocument(company, link)));
}
