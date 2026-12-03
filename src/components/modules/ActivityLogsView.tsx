import React, { useMemo, useState } from 'react';
import { Activity, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { ActivityLog, LanguageCode } from '../../types/messmate';
import { useTranslation } from '../../hooks/useTranslation';
import { EmptyState } from '../shared/Feedback';

interface ActivityLogsViewProps {
  language: LanguageCode;
  activityLogs: ActivityLog[];
}

export const ActivityLogsView: React.FC<ActivityLogsViewProps> = ({
  language,
  activityLogs,
}) => {
  const { t } = useTranslation(language);
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 12;

  const modulesList = useMemo(() => {
    const set = new Set<string>();
    activityLogs.forEach((l) => set.add(l.module));
    return Array.from(set).sort();
  }, [activityLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activityLogs.filter((l) => {
      if (moduleFilter !== 'all' && l.module !== moduleFilter) return false;
      if (q) {
        return (
          l.actorName.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          (l.details || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activityLogs, search, moduleFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const formatTimestamp = (ts: unknown) => {
    if (!ts) return 'Just now';
    let dateObj: Date | null = null;
    if (typeof ts === 'string' || typeof ts === 'number') {
      const parsed = new Date(ts);
      if (!Number.isNaN(parsed.getTime())) dateObj = parsed;
    } else if (ts instanceof Date) {
      dateObj = ts;
    } else if (typeof ts === 'object' && ts !== null && 'toDate' in ts) {
      dateObj = (ts as { toDate: () => Date }).toDate();
    }
    if (dateObj) {
      return dateObj.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return 'Recorded';
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
          {t.nav.activityLogs}
        </h2>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Audit trail of member updates, market entries, deposits, monthly closings, and role changes.
        </p>
      </div>

      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search actor, action, or details..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
          />
        </div>
        <select
          value={moduleFilter}
          onChange={(e) => {
            setModuleFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg bg-white"
        >
          <option value="all">All Modules</option>
          {modulesList.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {paged.length === 0 ? (
        <EmptyState
          title="No activity logs yet"
          description="Actions taken across MessMate modules will appear here automatically."
        />
      ) : (
        <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  <th className="py-3 px-4">Time</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {paged.map((log) => (
                  <tr key={log.id} className="hover:bg-[#F7F8FA]/60">
                    <td className="py-2.5 px-4 font-mono text-[#6B7280] whitespace-nowrap">
                      {formatTimestamp(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">
                      {log.actorName}
                    </td>
                    <td className="py-2.5 px-4 text-[#176B50] whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <Activity className="w-3 h-3" />
                        {log.module}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[#1A1F1D]">{log.action}</td>
                    <td className="py-2.5 px-4 text-[#6B7280]">{log.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 border-t border-[#E5E7EB] flex items-center justify-between text-xs text-[#6B7280]">
            <span>
              Showing {paged.length} of {filtered.length} logs
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-md border border-[#E5E7EB] disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono px-2">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-md border border-[#E5E7EB] disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
