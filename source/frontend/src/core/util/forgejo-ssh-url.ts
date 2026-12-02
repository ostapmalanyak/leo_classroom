/** Convert Forgejo's public HTTP clone URL to SSH without carrying over the web port. */
export function forgejoSshCloneUrl(repoUrl: string, sshPort: number): string | null {
  if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
    return null;
  }

  try {
    const url = new URL(repoUrl);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || url.hostname === ''
      || url.username !== ''
      || url.password !== ''
      || url.pathname === '/'
      || url.search !== ''
      || url.hash !== '') {
      return null;
    }

    return `ssh://git@${url.hostname}:${sshPort}${url.pathname}`;
  } catch {
    return null;
  }
}
