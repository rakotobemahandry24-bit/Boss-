import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Shield, Trash2 } from 'lucide-react';
import { apiRequest, formatRelativeTime } from '../lib/api';
import { t } from '../lib/i18n';
import type { AdminOverview, Language, PrivateUser } from '../types';

interface AdminDashboardProps {
  currentUser: PrivateUser;
  lang: Language;
  adminSetupAvailable: boolean;
  requiresSetupCode: boolean;
  onUserUpdated: (user: PrivateUser) => void;
  onToast: (msg: string) => void;
}

export function AdminDashboard({
  currentUser,
  lang,
  adminSetupAvailable,
  requiresSetupCode,
  onUserUpdated,
  onToast,
}: AdminDashboardProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [tab, setTab] = useState<'users' | 'reports' | 'logs' | 'settings'>('users');
  const [setupCode, setSetupCode] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [loading, setLoading] = useState(false);

  async function loadOverview() {
    setLoading(true);
    try {
      const res = await apiRequest<AdminOverview>('/admin/overview');
      setOverview(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (currentUser.role === 'admin') {
      loadOverview();
    }
  }, [currentUser.role]);

  async function handleClaimAdmin(e: FormEvent) {
    e.preventDefault();
    setClaiming(true);
    try {
      const res = await apiRequest<{ user: PrivateUser }>('/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({ setupCode }),
      });
      onUserUpdated(res.user);
      setSetupCode('');
      onToast('Administrator access enabled.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setClaiming(false);
    }
  }

  async function updateUser(userId: string, body: Record<string, unknown>) {
    try {
      await apiRequest(`/admin/users/${userId}`, { method: 'PATCH', body: JSON.stringify(body) });
      loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function updateReport(reportId: string, status: 'resolved' | 'dismissed') {
    try {
      await apiRequest(`/admin/reports/${reportId}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function removeReportedContent(targetType: string, targetId: string, reportId: string) {
    try {
      await apiRequest(`/admin/content/${targetType}/${targetId}`, { method: 'DELETE' });
      await apiRequest(`/admin/reports/${reportId}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) });
      loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function updateSettings(patch: Record<string, unknown>) {
    try {
      await apiRequest('/admin/settings', { method: 'PATCH', body: JSON.stringify(patch) });
      loadOverview();
      onToast(t(lang, 'save'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  // Non-admin view: one-time first-run claim or setup code gate
  if (currentUser.role !== 'admin') {
    return (
      <div className="max-w-lg mx-auto bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#1D6FFF]/10 text-[#1D6FFF] flex items-center justify-center">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold">{t(lang, 'claimAdmin')}</h2>
            <p className="text-xs text-slate-500">Server-side role protection</p>
          </div>
        </div>
        {adminSetupAvailable || requiresSetupCode ? (
          <form onSubmit={handleClaimAdmin} className="space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t(lang, 'claimAdminDesc')}</p>
            {requiresSetupCode && (
              <input
                type="password"
                required
                value={setupCode}
                onChange={(e) => setSetupCode(e.target.value)}
                placeholder={t(lang, 'setupCode')}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm"
              />
            )}
            <button
              type="submit"
              disabled={claiming}
              className="w-full h-11 rounded-xl bg-[#1D6FFF] text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              {claiming && <Loader2 className="w-4 h-4 animate-spin" />}
              {t(lang, 'claimAdmin')}
            </button>
          </form>
        ) : (
          <p className="text-sm text-slate-500">
            Administrator privileges are already assigned. Configure <span className="font-mono">ADMIN_SETUP_CODE</span> on the server or ask an existing administrator to promote this account.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl font-bold">{t(lang, 'adminTitle')}</h2>
      </div>

      {loading && !overview ? (
        <p className="text-sm text-slate-500">{t(lang, 'loading')}</p>
      ) : overview ? (
        <>
          {/* Metrics Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: t(lang, 'users'), value: overview.stats.totalUsers },
              { label: t(lang, 'online'), value: overview.stats.onlineUsers },
              { label: t(lang, 'posts'), value: overview.stats.totalPosts },
              { label: t(lang, 'reports'), value: overview.stats.openReports },
            ].map((stat) => (
              <div
                key={stat.label}
                className="p-4 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
                <p className="font-display text-2xl font-bold tabular-nums mt-1">{stat.value}</p>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0F2140] overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'users', label: t(lang, 'users') },
                { id: 'reports', label: `${t(lang, 'reports')} (${overview.stats.openReports})` },
                { id: 'logs', label: t(lang, 'activityLog') },
                { id: 'settings', label: t(lang, 'platformSettings') },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap ${
                  tab === item.id ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'users' && (
            <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 dark:border-slate-800 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {overview.users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 px-4">
                        <p className="font-semibold">{u.fullName}</p>
                        <p className="text-xs text-slate-500">@{u.username}</p>
                      </td>
                      <td className="py-3 px-4 text-xs capitalize">{u.role}</td>
                      <td className="py-3 px-4 text-xs">
                        {u.suspended ? 'Suspended' : u.restrictedUntil ? 'Restricted' : 'Active'}
                      </td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        {u.id !== currentUser.id && (
                          <>
                            <button
                              type="button"
                              onClick={() => updateUser(u.id, { suspended: !u.suspended })}
                              className="text-xs font-semibold text-red-600 hover:underline"
                            >
                              {t(lang, u.suspended ? 'unsuspend' : 'suspend')}
                            </button>
                            <button
                              type="button"
                              onClick={() => updateUser(u.id, { restrictedHours: 24 })}
                              className="text-xs font-semibold text-amber-600 hover:underline"
                            >
                              {t(lang, 'restrict24h')}
                            </button>
                            <button
                              type="button"
                              onClick={() => updateUser(u.id, { role: u.role === 'admin' ? 'user' : 'admin' })}
                              className="text-xs font-semibold text-[#1D6FFF] hover:underline"
                            >
                              {u.role === 'admin' ? 'Set User' : 'Make Admin'}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'reports' && (
            <div className="space-y-3">
              {overview.reports.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-10 text-center text-sm text-slate-500">
                  No reports submitted.
                </div>
              ) : (
                overview.reports.map((r) => (
                  <div
                    key={r.id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-semibold">
                        {r.reason} · <span className="text-xs text-slate-500 capitalize">{r.targetType}</span>
                      </p>
                      {r.details && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{r.details}</p>}
                      <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                        {formatRelativeTime(r.createdAt)} · {r.status}
                      </p>
                    </div>
                    {r.status === 'open' && (
                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {(r.targetType === 'post' || r.targetType === 'video') && (
                          <button
                            type="button"
                            onClick={() => removeReportedContent(r.targetType, r.targetId, r.id)}
                            className="h-8 px-3 rounded-lg bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> {t(lang, 'removeContent')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => updateReport(r.id, 'resolved')}
                          className="h-8 px-3 rounded-lg bg-[#1D6FFF] text-white text-xs font-semibold"
                        >
                          {t(lang, 'resolve')}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateReport(r.id, 'dismissed')}
                          className="h-8 px-3 rounded-lg bg-slate-100 dark:bg-[#0F2140] text-xs font-semibold"
                        >
                          {t(lang, 'dismiss')}
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'logs' && (
            <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800/70">
              {overview.adminLogs.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">No admin actions recorded yet.</p>
              ) : (
                overview.adminLogs.map((log) => (
                  <div key={log.id} className="p-4 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <p className="font-semibold">{log.action}</p>
                      <p className="text-xs text-slate-500">{log.details}</p>
                    </div>
                    <span className="text-xs text-slate-400 tabular-nums shrink-0">{formatRelativeTime(log.createdAt)}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'settings' && (
            <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 max-w-lg">
              <label className="flex items-center justify-between gap-3 text-sm cursor-pointer">
                <span>{t(lang, 'allowRegistration')}</span>
                <input
                  type="checkbox"
                  checked={overview.settings.allowPublicRegistration}
                  onChange={(e) => updateSettings({ allowPublicRegistration: e.target.checked })}
                  className="accent-[#1D6FFF]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm cursor-pointer">
                <span>{t(lang, 'maintenanceMode')}</span>
                <input
                  type="checkbox"
                  checked={overview.settings.maintenanceMode}
                  onChange={(e) => updateSettings({ maintenanceMode: e.target.checked })}
                  className="accent-[#1D6FFF]"
                />
              </label>
              <div className="flex items-center justify-between gap-3 text-sm">
                <span>{t(lang, 'minAge')}</span>
                <input
                  type="number"
                  min={13}
                  max={21}
                  value={overview.settings.minAgeYears}
                  onChange={(e) => updateSettings({ minAgeYears: Number(e.target.value) })}
                  className="w-20 h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm tabular-nums"
                />
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
