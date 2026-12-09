// The groups of the caller as resource rules need them. The groups of the Groups page decide, as
// they do for calendars (the group file): a person is in a group when they are a stored member, and
// everyone signed in is in the group of everyone. A group name from the provider's claim that the
// app does not know still counts, for rules written before the groups were imported; a known name
// never comes from the claim, so a provider group cannot borrow the rules of an app group.
import type { Database } from 'better-sqlite3'
import type { H3Event } from 'h3'
import { listKnownGroupNames, listRuleGroupNames } from '../../db/groups'
import { apiConfig } from '../api/config'
import { bearerToken } from '../api/me'
import type { ApiUser } from '../api/handler'
import { tokenExpiresAtMs } from '../api/userinfo-client'
import { getUserinfoClient } from '../api/userinfo-service'
import { isGroupName } from '../groups/htgroup'
import type { Actor } from './service'

/** `calendar_admins@idm.example.org` -> `calendar_admins`; names that are not group names drop out. */
export function shortGroupNames(groups: readonly string[]): string[] {
  const names = new Set<string>()
  for (const group of groups) {
    const name = group.split('@')[0] ?? ''
    if (isGroupName(name)) names.add(name)
  }
  return [...names].sort()
}

/** The stored groups of `sub`, and the names of `claimGroups` that are no group of the app. */
export function ruleGroupNames(
  db: Database,
  sub: string,
  claimGroups: readonly string[],
): string[] {
  const known = listKnownGroupNames(db)
  const names = new Set(listRuleGroupNames(db, sub))
  for (const name of claimGroups) if (!known.has(name.toLowerCase())) names.add(name)
  return [...names].sort()
}

/**
 * The caller with their groups. When userinfo does not answer the claim adds nothing: the caller
 * then has their stored groups and what `authenticated` rules give, never more.
 */
export async function actorOf(event: H3Event, db: Database, user: ApiUser): Promise<Actor> {
  const accessToken = bearerToken(event.headers)
  const result = await getUserinfoClient().get({
    issuer: apiConfig().oidcIssuer,
    sub: user.sub,
    accessToken,
    tokenExpiresAtMs: tokenExpiresAtMs(accessToken),
    groupsClaim: apiConfig().groupsClaim,
  })
  const claimGroups = result.ok ? shortGroupNames(result.profile.groups ?? []) : []
  return { id: user.id, sub: user.sub, groups: ruleGroupNames(db, user.sub, claimGroups) }
}
