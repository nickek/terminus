import { useEffect, useState } from 'react';
import type { SshHost } from '../../shared/config';
import { client } from '../client';
import { setPrefs, usePrefs } from '../store';
import { Icon } from './Icon';

const EMPTY = { id: '', name: '', host: '', user: '', port: '', identityFile: '', directory: '' };
type Draft = typeof EMPTY;

export function SshHosts() {
  const { sshHosts } = usePrefs();
  const [draft, setDraft] = useState<Draft>();
  const [keys, setKeys] = useState<string[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (draft) client.rpc<string[]>('ssh.keys').then(setKeys, () => setKeys([]));
  }, [!!draft]);

  const edit = (h?: SshHost) => {
    setError('');
    setDraft(h ? { ...EMPTY, ...h, port: h.port ? String(h.port) : '' } : { ...EMPTY });
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const host = draft.host.trim();
    const user = draft.user.trim();
    const port = draft.port.trim() ? Number(draft.port) : undefined;
    if (!host) return setError('Enter a host name, IP address or ~/.ssh/config alias.');
    if ([host, user].some((v) => v.startsWith('-') || /\s/.test(v))) return setError('Host and user can’t contain spaces or start with "-".');
    if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) return setError('Port must be a number from 1 to 65535.');
    const saved: SshHost = {
      id: draft.id || crypto.randomUUID().slice(0, 8),
      name: draft.name.trim() || host,
      host,
      user: user || undefined,
      port,
      identityFile: draft.identityFile.trim() || undefined,
      directory: draft.directory.trim() || undefined,
    };
    setPrefs({ sshHosts: draft.id ? sshHosts.map((h) => (h.id === draft.id ? saved : h)) : [...sshHosts, saved] });
    setDraft(undefined);
  };

  const remove = (h: SshHost) => {
    if (!confirm(`Remove "${h.name}"? Sessions on this host can't be reopened afterwards. Nothing on the host is changed.`)) return;
    setPrefs({ sshHosts: sshHosts.filter((x) => x.id !== h.id) });
    if (draft?.id === h.id) setDraft(undefined);
  };

  const field = (key: keyof Draft, label: string, placeholder: string, list?: string) => (
    <label className="field">
      <span>{label}</span>
      <input value={draft![key]} onChange={(e) => setDraft({ ...draft!, [key]: e.target.value })} placeholder={placeholder} list={list} spellCheck={false} />
    </label>
  );

  return (
    <section className="card">
      <div className="card-head">
        <h2>SSH hosts</h2>
        <button className="btn small" onClick={() => edit()}>
          <Icon name="plus" /> Add host
        </button>
      </div>
      <p className="muted small">
        Saved hosts appear under “Run on” in the New session dialog. Terminus uses your <code>ssh</code> and <code>~/.ssh/config</code>,
        and stores only the path to a key, never the key, passphrase or password.
      </p>
      {sshHosts.map((h) => (
        <div key={h.id} className="row">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div>{h.name}</div>
            <div className="muted small mono">
              {h.user ? `${h.user}@` : ''}
              {h.host}
              {h.port ? `:${h.port}` : ''}
              {h.identityFile ? ` · ${h.identityFile}` : ''}
            </div>
          </div>
          <button className="icon-btn" title="Edit host" onClick={() => edit(h)}>
            <Icon name="edit" />
          </button>
          <button className="icon-btn danger" title="Remove host" onClick={() => remove(h)}>
            <Icon name="trash" />
          </button>
        </div>
      ))}
      {draft && (
        <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="grid2">
            {field('name', 'Name', 'e.g. build server')}
            {field('host', 'Host', 'name, IP or ~/.ssh/config alias')}
            {field('user', 'User (optional)', 'from ssh config')}
            {field('port', 'Port (optional)', '22')}
          </div>
          {field('identityFile', 'Private key (optional)', 'ssh default keys and agent', 'ssh-key-files')}
          <datalist id="ssh-key-files">
            {keys.map((k) => (
              <option key={k} value={k} />
            ))}
          </datalist>
          {field('directory', 'Default directory on the host (optional)', '~')}
          {error && <div className="error">{error}</div>}
          <div className="btn-row">
            <button type="submit" className="btn primary">
              Save host
            </button>
            <button type="button" className="btn ghost" onClick={() => setDraft(undefined)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
