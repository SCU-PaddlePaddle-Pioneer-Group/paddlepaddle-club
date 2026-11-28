/** HashRouter 内部路径；仅允许已约定的参赛页面作为登录返回目标。 */
export function participantReturnTo(value: string | null | undefined): string {
  if (value === '/my/applications') return value
  if (value && /^\/competitions\/[A-Za-z0-9_-]+(?:\/(?:guide|application))?$/.test(value)) {
    return value
  }
  return '/competitions'
}

export function participantLoginPath(returnTo: string): string {
  return `/login?${new URLSearchParams({ returnTo: participantReturnTo(returnTo) })}`
}

/** B 登录/注册成功后统一使用；默认回赛事中心，禁止外链及管理员路径。 */
export function participantReturnFromSearch(search: string): string {
  return participantReturnTo(new URLSearchParams(search).get('returnTo'))
}
