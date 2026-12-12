import {
  PlatformAdminAction,
  PlatformAdminActionRecorder,
  type PlatformAdminActionRepository,
} from '@packages/domain-platform-admin';
import { MongoPlatformAdminActionRepository } from '@packages/infrastructure-mongodb/repositories/audit-append-only.repository';

/**
 * The single writer for the cross-tenant Platform Admin audit trail.
 *
 * Every admin command goes through PlatformAdminActionRecorder, which builds an
 * immutable PlatformAdminAction with the acting admin, the target company, the
 * mandatory reason and a before/after snapshot; this module is what turns that
 * record into a row. The repository is append-only, so nothing that reaches it
 * can rewrite or delete a past action (Security.md §11.4).
 */
const repository = new MongoPlatformAdminActionRepository();

/**
 * The append-only repository, as the domain port expects it. This is what the
 * admin commands write through: they hand over a fully built
 * PlatformAdminAction (actor, target, reason, before/after), so it must be
 * stored as-is rather than rebuilt from props.
 */
export const platformAdminActionRepository: PlatformAdminActionRepository = {
  record: async (action: PlatformAdminAction) => repository.append(action),
  findByCompany: async (companyId: string) =>
    (await repository.findByCompany(companyId)) as unknown as PlatformAdminAction[],
  findByAdmin: async (adminId: string) =>
    (await repository.findByAdmin(adminId)) as unknown as PlatformAdminAction[],
};

/**
 * For callers that hold loose props rather than a built action. Commands that
 * already produced a PlatformAdminAction must use the repository above, or the
 * before/after snapshots would be dropped.
 */
export const platformAdminActionRecorder = new PlatformAdminActionRecorder(
  platformAdminActionRepository,
);
