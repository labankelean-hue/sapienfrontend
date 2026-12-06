import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Plus, X, Clock } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/api/client';
import { PageHeader } from '@/components/PageHeader';
import { useOnlineStatus } from '@/components/OfflineNotice';
import erp from '@/lib/erp';
import { useAuth } from '@/lib/auth';
import { useSyncStatus } from '@/hooks/useSyncStatus';
import { dateTime } from '@/lib/format';
import { cacheGet, cacheGetWithMeta, cacheSet, listOutbox, listRecords } from '@/lib/offline-db';
import { createTransferLocal } from '@/lib/offline-actions';
import { useRemoteReady } from '@/hooks/useRemoteReady';

interface TransferItem {
  id: string;
  product_id: string;
  quantity: number;
  unit_cost?: number;
  products?: { name: string; unit?: string } | null;
}

interface TransferRow {
  id: string;
  transfer_no: string;
  status: string;
  from_store_id: string;
  to_store_id: string;
  created_at?: string;
  fromStore?: { name: string } | null;
  toStore?: { name: string } | null;
  transfer_items?: TransferItem[];
  items?: TransferItem[];
}

interface StoreMini { id: string; name: string }
interface ProductMini { id: string; name: string }

const CACHE_KEY = 'transfers_all';

export default function Transfers() {
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(['admin','super_admin','manager']);
  const online = useOnlineStatus();
  const offline = !online;
  const remoteReady = useRemoteReady();
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [fromStore, setFromStore] = useState('');
  const [toStore, setToStore] = useState('');
  const [items, setItems] = useState<{product_id:string,quantity:string}[]>([]);

  useEffect(() => {
    if (!offline) return;
    let cancelled = false;
    void cacheGetWithMeta<TransferRow[]>(CACHE_KEY).then((row) => {
      if (!cancelled) setCachedAt(row?.updated_at ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [offline, live.lastSyncedAt]);

  const { data: transfers = [] } = useQuery<TransferRow[]>({
    queryKey: ['transfers', user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from('transfers')
          .select('*, fromStore:from_store(name), toStore:to_store(name), transfer_items(*, products(name,unit))')
          .order('created_at', { ascending: false });
        if (error) throw error;
        const rows = (data as TransferRow[]) ?? [];
        void cacheSet(CACHE_KEY, rows);
        return rows;
      } catch (e) {
        const [local, storesLocal, localItems, localProducts] = await Promise.all([
          listRecords<TransferRow>('transfers'),
          listRecords<StoreMini>('stores'),
          listRecords<TransferItem & { transfer_id: string }>('transfer_items'),
          listRecords<{ id: string; name: string; unit?: string }>('products'),
        ]);
        if (local.length > 0) {
          const names = new Map(storesLocal.map((s) => [s.id, s.name]));
          const productMap = new Map(localProducts.map((p) => [p.id, p]));
          const itemsBy = new Map<string, TransferItem[]>();
          for (const it of localItems) {
            const product = productMap.get(it.product_id);
            const list = itemsBy.get(it.transfer_id) ?? [];
            list.push({ ...it, products: product ? { name: product.name, unit: product.unit } : null });
            itemsBy.set(it.transfer_id, list);
          }
          return local
            .map((t) => ({
              ...t,
              fromStore: t.from_store_id && names.has(t.from_store_id) ? { name: names.get(t.from_store_id)! } : null,
              toStore: t.to_store_id && names.has(t.to_store_id) ? { name: names.get(t.to_store_id)! } : null,
              transfer_items: itemsBy.get(t.id) ?? [],
            }))
            .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
        }
        const cached = await cacheGet<TransferRow[]>(CACHE_KEY);
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: pendingIds = new Set<string>() } = useQuery<Set<string>>({
    queryKey: ['transfer_pending_ids', user?.id, live.pending, live.failed],
    enabled: !!user?.id,
    queryFn: async () => {
      const ops = await listOutbox(user!.id);
      return new Set(ops.filter((op) => op.target?.startsWith('transfers:')).map((op) => String(op.target).slice('transfers:'.length)));
    },
  });

  const { data: stores = [] } = useQuery<StoreMini[]>({
    queryKey: ['stores_min', user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from('stores').select('id,name').order('name');
        if (error) throw error;
        return (data as StoreMini[]) ?? [];
      } catch (e) {
        const local = await listRecords<StoreMini>('stores');
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        throw e;
      }
    },
  });

  const { data: products = [] } = useQuery<ProductMini[]>({
    queryKey: ['products_min', user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from('products').select('id,name').order('name');
        if (error) throw error;
        return (data as ProductMini[]) ?? [];
      } catch (e) {
        const local = await listRecords<ProductMini>('products');
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        throw e;
      }
    },
  });

  const canReceive = useMemo(() => new Set(['dispatched', 'in_transit']), []);

  const create = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('Not signed in');
      if (!fromStore || !toStore) throw new Error('Select stores');
      await createTransferLocal(user.id, {
        from_store_id: fromStore,
        to_store_id: toStore,
        items: items.map((i) => ({ product_id: i.product_id, quantity: Number(i.quantity) })),
      });
    },
    onSuccess: () => {
      toast.success(
        offline ? 'Transfer draft saved on this device — pending sync' : 'Transfer draft queued for the server',
      );
      qc.invalidateQueries({ queryKey: ['transfers'] });
      qc.invalidateQueries({ queryKey: ['transfer_pending_ids'] });
      setOpen(false);
      setItems([]);
      setFromStore('');
      setToStore('');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const approve = useMutation({ mutationFn: async (id:string) => { const { data, error } = await erp.approveTransfer(id); if (error) throw error; return data; }, onSuccess:()=>{ toast.success('Transfer approved'); qc.invalidateQueries({ queryKey: ['transfers'] }); }, onError:(e:Error)=>toast.error(e.message) });
  const dispatch = useMutation({ mutationFn: async (id:string) => { const { data, error } = await erp.dispatchTransfer(id); if (error) throw error; return data; }, onSuccess:()=>{ toast.success('Transfer dispatched'); qc.invalidateQueries({ queryKey: ['transfers'] }); }, onError:(e:Error)=>toast.error(e.message) });
  const receive = useMutation({ mutationFn: async (id:string) => { const { data, error } = await erp.receiveTransfer(id); if (error) throw error; return data; }, onSuccess:()=>{ toast.success('Transfer received'); qc.invalidateQueries({ queryKey: ['transfers'] }); qc.invalidateQueries({ queryKey: ['product_stock_full'] }); qc.invalidateQueries({ queryKey: ['pending_stock'] }); }, onError:(e:Error)=>toast.error(e.message) });

  const remoteAction = (label: string) => (!remoteReady ? `${label} requires a connection to the linked server because it moves stock` : label);

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader title="Transfers" subtitle="Inter-store stock transfers" actions={canManage && <button className="neu-success px-4 py-2" onClick={()=>setOpen(true)}><Plus className="h-4 w-4"/>New</button>} />

      {offline && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — showing the last synced transfers
          {cachedAt ? ` (cached ${dateTime(new Date(cachedAt).toISOString())})` : ''}. New transfer
          drafts can be queued; approval, dispatch and receipt move stock and need a connection.
        </div>
      )}

      <div className="neu p-4">
        {transfers.length === 0 ? <div className="text-muted-foreground">No transfers.</div> : (
          <div className="grid gap-3">
            {transfers.map((t)=> (
              <div key={t.id} className="neu p-3 flex items-center justify-between">
                <div>
                  <div className="font-semibold">
                    {t.transfer_no} <span className="text-sm text-muted-foreground">{t.status}</span>
                    {pendingIds.has(t.id) && (
                      <span className="ml-2 inline-flex items-center gap-1 text-[10px] text-[color:var(--warning)]">
                        <Clock className="h-3 w-3" /> pending sync
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-muted-foreground">From {t.fromStore?.name ?? t.from_store_id} → To {t.toStore?.name ?? t.to_store_id}</div>
                  {(t.transfer_items ?? t.items ?? []).length > 0 && (
                    <div className="text-xs text-muted-foreground mt-1">
                      {(t.transfer_items ?? t.items ?? [])
                        .map((it) => `${it.products?.name ?? it.product_id} × ${it.quantity}${it.products?.unit ? ` ${it.products.unit}` : ""}`)
                        .join(", ")}
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  {t.status === 'draft' && <button className="neu-pressable px-3 disabled:opacity-40" disabled={!remoteReady} title={remoteAction('Approval')} onClick={()=>approve.mutate(t.id)}>Approve</button>}
                  {t.status === 'approved' && <button className="neu-pressable px-3 disabled:opacity-40" disabled={!remoteReady} title={remoteAction('Dispatch')} onClick={()=>dispatch.mutate(t.id)}>Dispatch</button>}
                  {canReceive.has(t.status) && <button className="neu-pressable px-3 disabled:opacity-40" disabled={!remoteReady} title={remoteAction('Receipt')} onClick={()=>receive.mutate(t.id)}>Receive</button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="neu bg-background p-6 w-full max-w-2xl">
            <div className="flex items-center justify-between mb-4"><h3 className="text-lg font-semibold">New Transfer</h3><button onClick={()=>setOpen(false)} className="neu-pressable p-2"><X className="h-4 w-4"/></button></div>
            <div className="grid gap-3">
              <label className="text-xs">From store</label>
              <select className="neu-input" value={fromStore} onChange={(e)=>setFromStore(e.target.value)}>
                <option value="">Select</option>
                {stores.map((s)=>(<option key={s.id} value={s.id}>{s.name}</option>))}
              </select>
              <label className="text-xs">To store</label>
              <select className="neu-input" value={toStore} onChange={(e)=>setToStore(e.target.value)}>
                <option value="">Select</option>
                {stores.map((s)=>(<option key={s.id} value={s.id}>{s.name}</option>))}
              </select>
              <label className="text-xs">Items</label>
              <div className="grid gap-2">
                {items.map((it,idx)=> (
                  <div key={idx} className="grid grid-cols-3 gap-2">
                    <select className="neu-input" value={it.product_id} onChange={(e)=>{ const copy=[...items]; copy[idx].product_id=e.target.value; setItems(copy); }}>
                      <option value="">Product</option>
                      {products.map((p)=>(<option key={p.id} value={p.id}>{p.name}</option>))}
                    </select>
                    <input className="neu-input" type="number" step="0.001" value={it.quantity} onChange={(e)=>{ const copy=[...items]; copy[idx].quantity=e.target.value; setItems(copy); }} />
                    <button type="button" className="neu-pressable" onClick={()=>setItems(items.filter((_,i)=>i!==idx))}>Remove</button>
                  </div>
                ))}
                <div>
                  <button className="neu-pressable px-3" onClick={()=>setItems([...items,{product_id:'',quantity:'0'}])}>Add item</button>
                </div>
              </div>
              <div className="flex justify-end gap-2 mt-3">
                <button className="neu-pressable px-3" onClick={()=>setOpen(false)}>Cancel</button>
                <button className="neu-success px-4 disabled:opacity-50" disabled={create.isPending} onClick={()=>create.mutate()}>{create.isPending ? 'Saving…' : 'Create'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
