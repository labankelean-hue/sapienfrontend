import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/api/client';
import { PageHeader } from '@/components/PageHeader';
import { useAuth } from '@/lib/auth';
import { useSyncStatus } from '@/hooks/useSyncStatus';
import { cacheGet, cacheSet } from '@/lib/offline-db';
import { dateShort } from '@/lib/format';

interface AuditRow {
  id: string;
  source_table: string;
  action: string;
  created_at: string;
  old_value: unknown;
  new_value: unknown;
}

export default function AuditLogs() {
  const { user } = useAuth();
  const live = useSyncStatus();
  const [q, setQ] = useState('');

  const { data: logs = [], isLoading } = useQuery<AuditRow[]>({
    queryKey: ['audit_logs', user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from('audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200);
        if (error) throw error;
        const rows = (data as AuditRow[]) ?? [];
        void cacheSet('audit_logs_recent', rows);
        return rows;
      } catch (e) {
        const cached = await cacheGet<AuditRow[]>('audit_logs_recent');
        if (cached) return cached;
        throw e;
      }
    },
  });

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return logs;
    return logs.filter((l) => String(l.source_table ?? '').toLowerCase().includes(needle));
  }, [logs, q]);

  const offline = typeof navigator !== 'undefined' && !navigator.onLine;

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader title="Audit Logs" subtitle="Immutable audit trail for key events" />
      {offline && (
        <div className="neu-inset-sm px-3 py-2 mb-3 text-xs text-[color:var(--warning)]">
          Offline — showing the last 200 entries cached on this device. The audit trail itself is
          server-generated and cannot be written offline.
        </div>
      )}
      <div className="neu p-3 mb-3">
        <input className="neu-input" placeholder="Filter by table" value={q} onChange={(e)=>setQ(e.target.value)} />
      </div>
      {isLoading ? <div className="neu p-4 text-center">Loading…</div> : (
        <div className="grid gap-2">
          {filtered.length === 0 && <div className="neu p-8 text-center text-muted-foreground">No audit entries cached.</div>}
          {filtered.map((l)=> (
            <div key={l.id} className="neu p-3">
              <div className="text-sm text-muted-foreground">{l.source_table} • {l.action} • {dateShort(l.created_at)}</div>
              <div className="font-mono text-xs mt-2 overflow-x-auto">Old: {JSON.stringify(l.old_value)}
              <br/>New: {JSON.stringify(l.new_value)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
