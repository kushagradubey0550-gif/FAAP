import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { usersApi } from '../api/endpoints';
import type { AdminUser } from '../api/types';
import { Card, ErrorBox, Pager, Skeleton } from '../components/ui';
import { timeAgo } from '../lib/format';

const LIMIT = 20;

/**
 * Reader accounts: search, ban / unban (banning signs them out everywhere and stops push), and delete
 * (for readers who ask by email, e.g. after uninstalling; the app has its own Delete account), and correct a
 * reader's date of birth (readers can only add it once; it decides who may see mature content).
 */
export function UsersPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [banned, setBanned] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['admin-users', search, banned, page],
    queryFn: () => usersApi.list({ search: search || undefined, banned: banned || undefined, page }),
    placeholderData: keepPreviousData,
  });
  const ban = useMutation({
    mutationFn: (u: AdminUser) => usersApi.setBanned(u.id, !u.isBanned),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-users'] }),
  });
  const [deleted, setDeleted] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (u: AdminUser) => usersApi.remove(u.id),
    onSuccess: (_r, u) => {
      setDeleted(`Deleted ${u.email} and all of its data.`);
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });
  const dob = useMutation({
    mutationFn: (v: { u: AdminUser; dateOfBirth: string | null }) => usersApi.setDateOfBirth(v.u.id, v.dateOfBirth),
    onSuccess: (_r, v) => {
      setDeleted(
        v.dateOfBirth
          ? `Saved ${v.u.email}'s date of birth (${v.dateOfBirth}).`
          : `Removed ${v.u.email}'s date of birth; the app asks for it again before showing mature content.`,
      );
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });
  const editDob = (u: AdminUser) => {
    setDeleted(null);
    const typed = prompt(
      `Date of birth for ${u.name} (YYYY-MM-DD). Leave empty to remove it.

Readers can't change it themselves, so only correct it when they ask and you're satisfied it's right.`,
      u.dateOfBirth ?? '',
    );
    if (typed === null) return;
    const value = typed.trim();
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return alert('Use the format YYYY-MM-DD, e.g. 1995-04-20.');
    dob.mutate({ u, dateOfBirth: value || null });
  };
  const confirmDelete = (u: AdminUser) => {
    setDeleted(null);
    const typed = prompt(
      `Delete ${u.name}'s account and all of its data (progress, favorites, likes, ratings, comments)? This can't be undone.

Type the email address to confirm:`,
    );
    if (typed === null) return;
    if (typed.trim().toLowerCase() !== u.email.toLowerCase())
      return alert("The email didn't match; nothing was deleted.");
    remove.mutate(u);
  };

  return (
    <>
      <div className="filter-row">
        <h1>Users</h1>
      </div>
      <Card>
        <div className="row" style={{ marginBottom: 12 }}>
          <input
            className="search"
            placeholder="Search name or email…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <select
            value={banned}
            onChange={(e) => {
              setBanned(e.target.value as typeof banned);
              setPage(1);
            }}
          >
            <option value="">Everyone</option>
            <option value="false">Active</option>
            <option value="true">Banned</option>
          </select>
          <span className="muted small">
            Banned readers can still read; they can't comment, like or rate, and they're signed out on every device.
          </span>
        </div>
        <ErrorBox
          error={
            q.error
              ? errorMessage(q.error)
              : ban.error
                ? errorMessage(ban.error)
                : remove.error
                  ? errorMessage(remove.error)
                  : dob.error
                    ? errorMessage(dob.error)
                    : null
          }
        />
        {deleted && <div className="info-box">{deleted}</div>}
        {q.isPending ? (
          <Skeleton height={200} />
        ) : q.data?.data.length ? (
          <div style={{ opacity: q.isPlaceholderData ? 0.55 : 1 }}>
            <table className="table compact">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Joined</th>
                  <th>Last active</th>
                  <th>Age</th>
                  <th className="num">Comments</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {q.data.data.map((u) => (
                  <tr key={u.id}>
                    <td>
                      {u.name} {u.role === 'admin' && <span className="badge badge-featured">Admin</span>}
                      {u.isBanned && <span className="badge badge-failed">Banned</span>}
                    </td>
                    <td className="muted">{u.email}</td>
                    <td className="muted">{new Date(u.createdAt).toLocaleDateString()}</td>
                    <td className="muted">{u.lastActiveAt ? timeAgo(u.lastActiveAt) : '—'}</td>
                    <td className="nowrap">
                      {u.role === 'admin' ? (
                        <span className="muted">—</span>
                      ) : (
                        <button
                          className="link-btn"
                          title={
                            u.dateOfBirth
                              ? `Born ${u.dateOfBirth}. Click to correct.`
                              : 'No date of birth yet. Click to add.'
                          }
                          disabled={dob.isPending}
                          onClick={() => editDob(u)}
                        >
                          {u.age ?? 'Not set'}
                        </button>
                      )}
                      {u.showMature && (u.age ?? 0) >= 18 && (
                        <span className="badge badge-failed" title="Sees mature (18+) series">
                          18+
                        </span>
                      )}
                    </td>
                    <td className="num">{u.comments}</td>
                    <td style={{ textAlign: 'right' }}>
                      {u.role !== 'admin' && (
                        <button
                          className={`small-btn ${u.isBanned ? '' : 'danger'}`}
                          disabled={ban.isPending}
                          onClick={() => {
                            if (u.isBanned || confirm(`Ban ${u.name}? They'll be signed out everywhere.`))
                              ban.mutate(u);
                          }}
                        >
                          {u.isBanned ? 'Unban' : 'Ban'}
                        </button>
                      )}{' '}
                      {u.role !== 'admin' && (
                        <button
                          className="small-btn danger"
                          disabled={remove.isPending}
                          onClick={() => confirmDelete(u)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} total={q.data.pagination.total} limit={LIMIT} onPage={setPage} />
          </div>
        ) : (
          <p className="muted">No users match.</p>
        )}
      </Card>
    </>
  );
}
