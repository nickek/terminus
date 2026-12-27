/**
 * SSH sessions run the system `ssh` client inside the same PTY a local session uses, so
 * ~/.ssh/config, ssh-agent, jump hosts and known_hosts behave as in any terminal. Passphrase,
 * password and host key prompts appear in that terminal; Terminus never reads or stores them.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { SshHost } from '../shared/config';

/** Unix socket paths are limited to about 104 bytes, and ssh adds a suffix while creating one. */
const MAX_CONTROL_PATH = 86;

export function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? os.homedir() + p.slice(1) : p;
}

/** The saved host, checked: config.json can be edited by hand. */
export function findSshHost(hosts: SshHost[], id: string): SshHost {
  const h = hosts.find((x) => x?.id === id);
  if (!h) throw new Error('This SSH host is no longer saved. Add it again in Settings → Terminus → SSH hosts.');
  // A leading "-" would be read by ssh as an option (e.g. -oProxyCommand=…).
  for (const v of [h.host, h.user]) {
    if (v && (typeof v !== 'string' || v.startsWith('-') || /[\s\0]/.test(v))) throw new Error(`Invalid SSH host or user name: ${v}`);
  }
  if (!h.host) throw new Error('The SSH host has no host name');
  if (h.port !== undefined && !(Number.isInteger(h.port) && h.port > 0 && h.port < 65536)) throw new Error(`Invalid SSH port: ${h.port}`);
  return h;
}

function checkIdentityFile(file: string) {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    throw new Error(`SSH key not found: ${file}`);
  }
  if (!st.isFile()) throw new Error(`SSH key is not a file: ${file}`);
  // ssh ignores a key others can read, then falls back to other keys or a password prompt.
  if (st.mode & 0o077) {
    throw new Error(
      `SSH key ${file} is readable by other users, so ssh will refuse it. Run: chmod 600 "${file}"` +
        (file.startsWith('/mnt/') ? ' (keys on a Windows drive usually need to be copied into ~/.ssh first)' : ''),
    );
  }
}

/** Share one authenticated connection per host, so a passphrase is asked for once. */
function multiplexArgs(): string[] {
  const dir = path.join(process.env.TERMINUS_HOME || path.join(os.homedir(), '.terminus'), 'ssh');
  const socket = path.join(dir, '%C'); // %C expands to 40 hex characters
  if (socket.length + 38 > MAX_CONTROL_PATH || /[\s%]/.test(dir)) return [];
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return ['-o', 'ControlMaster=auto', '-o', `ControlPath=${socket}`, '-o', 'ControlPersist=10m'];
}

export function sshArgs(h: SshHost, remoteCommand: string): string[] {
  const args = ['-t', '-o', 'ServerAliveInterval=30', ...multiplexArgs()];
  if (h.port) args.push('-p', String(h.port));
  if (h.identityFile) {
    const key = expandHome(h.identityFile);
    checkIdentityFile(key);
    args.push('-i', key, '-o', 'IdentitiesOnly=yes');
  }
  if (h.user) args.push('-l', h.user);
  args.push('--', h.host, remoteCommand);
  return args;
}

/** Quote for a POSIX shell. */
function q(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function quoteDir(dir: string): string {
  if (!dir || dir === '~') return '"$HOME"';
  if (dir.startsWith('~/')) return `"$HOME"/${q(dir.slice(2))}`;
  return q(dir);
}

/**
 * Run `script` in the remote user's interactive login shell, so PATH (claude, nvm…) matches
 * what they get when they ssh in by hand. Requires a POSIX-style shell (bash, zsh, sh).
 */
function inLoginShell(script: string): string {
  return `exec "\${SHELL:-/bin/sh}" -lic ${q(script)}`;
}

export function remoteShellCommand(dir: string): string {
  return `cd -- ${quoteDir(dir)} && COLORTERM=truecolor exec "\${SHELL:-/bin/sh}" -l`;
}

/**
 * `resumeId`: resume that conversation if the remote machine has it, otherwise start it under
 * the same id (the connection may have failed, or it was closed before the first message).
 */
export function remoteClaudeCommand(dir: string, args: string[], resumeId?: string): string {
  const claude = ['exec claude', ...args.map(q)].join(' ');
  let run = claude;
  if (resumeId) {
    const found = `find "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name ${q(`${resumeId}.jsonl`)} 2>/dev/null | grep -q .`;
    run = `if ${found}; then ${claude} --resume ${q(resumeId)}; else ${claude} --session-id ${q(resumeId)}; fi`;
  }
  return inLoginShell(
    `cd -- ${quoteDir(dir)} || exit 1; export COLORTERM=truecolor; PATH="$PATH:$HOME/.local/bin:$HOME/.claude/local"; ${run}`,
  );
}

/** Private keys in ~/.ssh, offered as suggestions in the host editor. */
export function listSshKeys(): string[] {
  const dir = path.join(os.homedir(), '.ssh');
  try {
    return fs
      .readdirSync(dir)
      .filter((n) => {
        if (n.endsWith('.pub')) return false;
        try {
          const p = path.join(dir, n);
          const st = fs.statSync(p);
          if (!st.isFile() || st.size > 64 * 1024) return false;
          return /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(fs.readFileSync(p, 'utf8'));
        } catch {
          return false;
        }
      })
      .map((n) => `~/.ssh/${n}`)
      .sort();
  } catch {
    return [];
  }
}
