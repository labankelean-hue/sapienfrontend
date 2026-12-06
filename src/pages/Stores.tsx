import { useEffect, useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/api/client';
import { PageHeader } from '@/components/PageHeader';
import { useOnlineStatus } from '@/components/OfflineNotice';
import { useAuth } from '@/lib/auth';
import { useSyncStatus } from '@/hooks/useSyncStatus';
import { dateTime } from '@/lib/format';
import { cacheGet, cacheGetWithMeta, cacheSet, listRecords, replaceTableSnapshot } from '@/lib/offline-db';
import { createStoreLocal } from '@/lib/offline-actions';

interface Store { id: string; name: string; code: string | null; type: string; address: string | null; }

const CACHE_KEY = 'stores_all';

export default function Stores() {
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(['admin','super_admin','manager']);
  const online = useOnlineStatus();
  const offline = !online;
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [form, setForm] = useState({ name: '', code: '', type: 'Main Warehouse', address: '' });

  useEffect(() => {
    if (!offline) return;
    let cancelled = false;
    void cacheGetWithMeta<Store[]>(CACHE_KEY).then((row) => {
      if (!cancelled) setCachedAt(row?.updated_at ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [offline, live.lastSyncedAt]);

  const { data: stores = [], isLoading } = useQuery<Store[]>({
    queryKey: ['stores', user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from('stores').select('*').order('name');
        if (error) throw error;
        const rows = (data as Store[]) ?? [];
        void replaceTableSnapshot('stores', rows as unknown as Record<string, unknown>[]);
        void cacheSet(CACHE_KEY, rows);
        return rows;
      } catch (e) {
        const local = await listRecords<Store>('stores');
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        const cached = await cacheGet<Store[]>(CACHE_KEY);
        if (cached) return cached;
        throw e;
      }
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('Not signed in');
      await createStoreLocal(user.id, {
        name: form.name,
        code: form.code || null,
        type: form.type || 'Main Warehouse',
        address: form.address || null,
      });
    },
    onSuccess: () => {
      toast.success(
        offline ? 'Store saved on this device — pending sync' : 'Store queued for the server',
      );
      qc.invalidateQueries({ queryKey: ['stores'] });
      setOpen(false);
      setForm({ name:'',code:'',type:'Main Warehouse',address:'' });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader title="Stores" subtitle="Manage warehouses and shop stores"
        actions={canManage && <button className="neu-success px-4 py-2 flex items-center gap-2" onClick={() => setOpen(true)}><Plus className="h-4 w-4"/> New Store</button>} />

      {offline && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — showing the last synced store list
          {cachedAt ? ` (cached ${dateTime(new Date(cachedAt).toISOString())})` : ''}. New stores are
          saved on this device and sync later.
        </div>
      )}

      {isLoading ? <div className="neu p-6 text-center">Loading…</div> : (
        <div className="grid md:grid-cols-2 gap-4">
          {stores.length === 0 && <div className="neu p-8 text-center text-muted-foreground md:col-span-2">No stores cached on this device.</div>}
          {stores.map(s => (
            <div key={s.id} className="neu p-4">
              <div className="font-semibold">{s.name} {s.code && <span className="text-xs text-muted-foreground">({s.code})</span>}</div>
              <div className="text-sm text-muted-foreground">{s.type}</div>
              {s.address && <div className="mt-2 text-sm">{s.address}</div>}
            </div>
          ))}
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="neu bg-background p-6 w-full max-w-lg">
            <div className="flex items-center justify-between mb-4"><h3 className="text-lg font-semibold">New Store</h3><button onClick={() => setOpen(false)} className="neu-pressable p-2"><X className="h-4 w-4"/></button></div>
            <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="grid gap-3">
              <label className="text-xs">Name</label>
              <input className="neu-input" value={form.name} onChange={(e)=>setForm({...form,name:e.target.value})} required />
              <label className="text-xs">Code</label>
              <input className="neu-input" value={form.code} onChange={(e)=>setForm({...form,code:e.target.value})} />
              <label className="text-xs">Type</label>
              <input className="neu-input" value={form.type} onChange={(e)=>setForm({...form,type:e.target.value})} />
              <label className="text-xs">Address</label>
              <input className="neu-input" value={form.address} onChange={(e)=>setForm({...form,address:e.target.value})} />
              <div className="flex justify-end gap-2 mt-3">
                <button type="button" onClick={() => setOpen(false)} className="neu-pressable px-3 py-2">Cancel</button>
                <button type="submit" disabled={save.isPending} className="neu-success px-4 py-2">{save.isPending ? 'Saving…' : 'Create'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
