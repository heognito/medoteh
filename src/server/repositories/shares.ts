import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { ShareItem, SHARE_LEVELS } from "../../domain/sharing.ts";
import type { Executor } from "../db/client.ts";
import {
  conditions,
  institutions,
  shareGrants,
  shareMailStops,
  shareNames,
  sharePermissions,
  shareTargets,
  users,
} from "../db/schema.ts";

/** 共有の範囲にする、記録、病気・症状、医療機関の ID。 */
export interface ShareTargets {
  readonly prescriptionIds: number[];
  readonly conditionIds: number[];
  readonly institutionIds: number[];
}

/** 項目ごとの権限。許可していない項目は含まれない。 */
export type SharePermissions = Readonly<Partial<Record<ShareItem, (typeof SHARE_LEVELS)[number]>>>;

/** 共有 1 件と、その範囲と権限。 */
export type Grant = typeof shareGrants.$inferSelect & {
  readonly targets: ShareTargets;
  readonly permissions: SharePermissions;
  readonly ownerLoginName: string;
  readonly ownerTimeZone: string;
};

/** 受けた人が薬の知らせを ON にしている共有と、続けてよいかを決めるのに使う持ち主の列。 */
export type MailingGrant = typeof shareGrants.$inferSelect &
  Pick<Grant, "ownerLoginName" | "ownerTimeZone"> & {
    /** 持ち主のアカウントが使えるか。 */
    readonly ownerUsable: boolean;
  };

/** 共有の行のうち、後から変えられる列。 */
export type GrantValues = Pick<
  typeof shareGrants.$inferInsert,
  "whole" | "fromDay" | "toDay" | "expiresOn" | "deletable" | "mail"
>;

const present = <Value>(value: Value | null): value is Value => value !== null;

/** 共有の行に、範囲と権限を足す。共有の数だけ問い合わせないよう、まとめて読む。 */
function attachDetails<Row extends typeof shareGrants.$inferSelect>(db: Executor, rows: readonly Row[]) {
  const ids = rows.map(({ id }) => id);
  const targets = Map.groupBy(
    db.select().from(shareTargets).where(inArray(shareTargets.shareId, ids)).orderBy(asc(shareTargets.id)).all(),
    ({ shareId }) => shareId,
  );
  const permissions = Map.groupBy(
    db.select().from(sharePermissions).where(inArray(sharePermissions.shareId, ids)).all(),
    ({ shareId }) => shareId,
  );
  return rows.map((row) => {
    const own = targets.get(row.id) ?? [];
    return {
      ...row,
      targets: {
        prescriptionIds: own.map(({ prescriptionId }) => prescriptionId).filter(present),
        conditionIds: own.map(({ conditionId }) => conditionId).filter(present),
        institutionIds: own.map(({ institutionId }) => institutionId).filter(present),
      },
      permissions: Object.fromEntries(
        (permissions.get(row.id) ?? []).map(({ item, level }) => [item, level]),
      ) as SharePermissions,
    };
  });
}

/**
 * 受け取った共有を、作った順に返す。停止中か、削除したアカウントからのものは含めない。
 * 期限は調べない。呼び出し側は `services/access.ts` を通す。
 */
export function listReceivedGrants(db: Executor, viewerId: number): Grant[] {
  const rows = db
    .select({ grant: shareGrants, ownerLoginName: users.loginName, ownerTimeZone: users.timeZone })
    .from(shareGrants)
    .innerJoin(users, eq(users.id, shareGrants.ownerId))
    .where(and(eq(shareGrants.viewerId, viewerId), isNull(users.disabledAt), isNull(users.deletedAt)))
    .orderBy(asc(shareGrants.id))
    .all();
  return attachDetails(
    db,
    rows.map(({ grant, ...owner }) => ({ ...grant, ...owner })),
  );
}

/** 受けた人が薬の知らせを ON にしている共有を、期限の切れたものや、持ち主が使えないものも含めて返す。 */
export function listMailingGrants(db: Executor): MailingGrant[] {
  return db
    .select({ grant: shareGrants, owner: users })
    .from(shareGrants)
    .innerJoin(users, eq(users.id, shareGrants.ownerId))
    .where(isNotNull(shareGrants.mailedSince))
    .orderBy(asc(shareGrants.id))
    .all()
    .map(({ grant, owner }) => ({
      ...grant,
      ownerLoginName: owner.loginName,
      ownerTimeZone: owner.timeZone,
      ownerUsable: owner.disabledAt === null && owner.deletedAt === null,
    }));
}

/** 受けた人が薬の知らせを ON にした時点を変える。`null` なら OFF にする。 */
export function setMailedSince(db: Executor, id: number, mailedSince: Date | null): void {
  db.update(shareGrants).set({ mailedSince }).where(eq(shareGrants.id, id)).run();
}

/** 自分が作った共有を、相手のログイン名と一緒に、作った順に返す。 */
export function listOwnGrants(db: Executor, ownerId: number) {
  const rows = db
    .select({ grant: shareGrants, viewerLoginName: users.loginName })
    .from(shareGrants)
    .innerJoin(users, eq(users.id, shareGrants.viewerId))
    .where(eq(shareGrants.ownerId, ownerId))
    .orderBy(asc(shareGrants.id))
    .all();
  return attachDetails(
    db,
    rows.map(({ grant, viewerLoginName }) => ({ ...grant, viewerLoginName })),
  );
}

/** 共有の範囲と権限を、指定したものだけにする。 */
export function replaceDetails(
  db: Executor,
  shareId: number,
  { prescriptionIds, conditionIds, institutionIds }: ShareTargets,
  permissions: SharePermissions,
): void {
  db.delete(shareTargets).where(eq(shareTargets.shareId, shareId)).run();
  db.delete(sharePermissions).where(eq(sharePermissions.shareId, shareId)).run();
  const targets = [
    ...prescriptionIds.map((prescriptionId) => ({ shareId, prescriptionId })),
    ...conditionIds.map((conditionId) => ({ shareId, conditionId })),
    ...institutionIds.map((institutionId) => ({ shareId, institutionId })),
  ];
  for (const target of targets) db.insert(shareTargets).values(target).run();
  for (const [item, level] of Object.entries(permissions)) {
    db.insert(sharePermissions)
      .values({ shareId, item: item as ShareItem, level })
      .run();
  }
}

/** 共有を足し、ID を返す。 */
export function insertGrant(db: Executor, values: typeof shareGrants.$inferInsert): number {
  return db.insert(shareGrants).values(values).returning({ id: shareGrants.id }).get().id;
}

/**
 * 自分が作った共有の、範囲と期限を変える。
 * @returns 変えたか。ほかの人の共有なら、変えずに `false` を返す
 */
export function updateGrant(db: Executor, ownerId: number, id: number, values: GrantValues): boolean {
  const own = and(eq(shareGrants.id, id), eq(shareGrants.ownerId, ownerId));
  return db.update(shareGrants).set(values).where(own).run().changes > 0;
}

/**
 * 自分が作った共有を消す。
 * @returns 消した共有の相手。ほかの人の共有なら、消さずに `undefined` を返す
 */
export function deleteGrant(db: Executor, ownerId: number, id: number): number | undefined {
  const own = and(eq(shareGrants.id, id), eq(shareGrants.ownerId, ownerId));
  return db.delete(shareGrants).where(own).returning({ viewerId: shareGrants.viewerId }).get()?.viewerId;
}

/** ある人から受け取った共有を、すべて消す。 */
export function deleteReceivedGrants(db: Executor, viewerId: number, ownerId: number): void {
  db.delete(shareGrants)
    .where(and(eq(shareGrants.viewerId, viewerId), eq(shareGrants.ownerId, ownerId)))
    .run();
}

/** 期限の切れたものも含めて、ある人からの共有が残っているか。 */
export function hasGrantBetween(db: Executor, viewerId: number, ownerId: number): boolean {
  const between = and(eq(shareGrants.viewerId, viewerId), eq(shareGrants.ownerId, ownerId));
  return db.select({ id: shareGrants.id }).from(shareGrants).where(between).limit(1).get() !== undefined;
}

/** ある人からの薬の知らせが止まったことを残し、ID を返す。前に残したものがあれば、新しいものに替える。 */
export function replaceMailStop(db: Executor, values: typeof shareMailStops.$inferInsert): number {
  deleteMailStopOf(db, values.viewerId, values.ownerId);
  return db.insert(shareMailStops).values(values).returning({ id: shareMailStops.id }).get().id;
}

/** ある人からの薬の知らせが止まったことを消す。 */
export function deleteMailStopOf(db: Executor, viewerId: number, ownerId: number): void {
  db.delete(shareMailStops)
    .where(and(eq(shareMailStops.viewerId, viewerId), eq(shareMailStops.ownerId, ownerId)))
    .run();
}

/**
 * 薬の知らせが止まったことを、確かめたものとして消す。
 * @returns 消したか。ほかの人のものなら、消さずに `false` を返す
 */
export function deleteMailStop(db: Executor, viewerId: number, id: number): boolean {
  const own = and(eq(shareMailStops.id, id), eq(shareMailStops.viewerId, viewerId));
  return db.delete(shareMailStops).where(own).run().changes > 0;
}

/** まだ確かめていない、薬の知らせが止まったことを、新しい順に返す。 */
export const listMailStops = (db: Executor, viewerId: number): (typeof shareMailStops.$inferSelect)[] =>
  db
    .select()
    .from(shareMailStops)
    .where(eq(shareMailStops.viewerId, viewerId))
    .orderBy(desc(shareMailStops.stoppedAt), desc(shareMailStops.id))
    .all();

/** 持ち主に付けた表示名を、持ち主の ID ごとに返す。 */
export function listShareNames(db: Executor, viewerId: number): Map<number, string> {
  const rows = db.select().from(shareNames).where(eq(shareNames.viewerId, viewerId)).all();
  return new Map(rows.map(({ ownerId, name }) => [ownerId, name]));
}

/** 持ち主に付けた表示名を変える。`null` なら消す。 */
export function saveShareName(db: Executor, viewerId: number, ownerId: number, name: string | null): void {
  if (name === null) {
    db.delete(shareNames)
      .where(and(eq(shareNames.viewerId, viewerId), eq(shareNames.ownerId, ownerId)))
      .run();
    return;
  }
  db.insert(shareNames)
    .values({ viewerId, ownerId, name })
    .onConflictDoUpdate({ target: [shareNames.viewerId, shareNames.ownerId], set: { name } })
    .run();
}

/** 範囲に選べる、自分の病気・症状と医療機関を、名前の順に返す。 */
export function listScopeChoices(db: Executor, userId: number) {
  return {
    conditions: db
      .select({ id: conditions.id, name: conditions.name })
      .from(conditions)
      .where(eq(conditions.userId, userId))
      .orderBy(asc(conditions.name))
      .all(),
    institutions: db
      .select({ id: institutions.id, kind: institutions.kind, name: institutions.name })
      .from(institutions)
      .where(eq(institutions.userId, userId))
      .orderBy(asc(institutions.kind), asc(institutions.name))
      .all(),
  };
}
