import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/api/client';
import { PageHeader } from '@/components/PageHeader';
import { money, dateShort } from '@/lib/format';
import { useAuth } from '@/lib/auth';
import { useSyncStatus } from '@/hooks/useSyncStatus';
import { cacheGet, cacheSet, listRecords } from '@/lib/offline-db';

interface SupplierRow {
  id: string;
  name: string;
  phone: string | null;
}

interface OrderRow {
  id: string;
  supplier_id: string;
  order_no: string;
  order_date?: string | null;
  created_at?: string;
  total: number;
  payment_type: string | null;
  due_date: string | null;
  status: string;
}

export default function SupplierDashboard() {
  const { user } = useAuth();
  const live = useSyncStatus();
  const [selected, setSelected] = useState<string | null>(null);

  const { data: suppliers = [] } = useQuery<SupplierRow[]>({
    queryKey: ['suppliers_list', user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from('suppliers').select('*').order('name');
        if (error) throw error;
        const rows = (data as SupplierRow[]) ?? [];
        void cacheSet('suppliers_list', rows);
        return rows;
      } catch (e) {
        const local = await listRecords<SupplierRow>('suppliers');
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        const cached = await cacheGet<SupplierRow[]>('suppliers_list');
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: orders = [] } = useQuery<OrderRow[]>({
    enabled: !!selected,
    queryKey: ['supplier_purchase_orders', selected, user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from('purchase_orders')
          .select('*')
          .eq('supplier_id', selected)
          .order('created_at', { ascending: false });
        if (error) throw error;
        return (data as OrderRow[]) ?? [];
      } catch (e) {
        const local = await listRecords<OrderRow>('purchase_orders');
        const mine = local
          .filter((p) => p.supplier_id === selected)
          .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
        if (mine.length > 0) return mine;
        throw e;
      }
    },
  });

  const totalOutstanding = orders
    .filter((p) => p.payment_type === 'credit' && p.status !== 'cancelled')
    .reduce((s, p) => s + Number(p.total || 0), 0);

  const offline = typeof navigator !== 'undefined' && !navigator.onLine;

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader title="Supplier Dashboard" subtitle="Supplier profile, payables and purchase orders" />
      {offline && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — showing cached suppliers and purchase orders. Open orders include any queued
          offline orders that the server has not confirmed yet.
        </div>
      )}
      {suppliers.length === 0 && (
        <div className="neu p-8 text-center text-muted-foreground mb-4">No suppliers cached on this device.</div>
      )}
      <div className="grid md:grid-cols-3 gap-4">
        <div className="neu p-3">
          <h4 className="font-semibold mb-3">Suppliers</h4>
          {suppliers.map((s)=>(
            <div key={s.id} className={`p-2 rounded cursor-pointer ${selected===s.id? 'bg-muted' : ''}`} onClick={()=>setSelected(s.id)}>
              <div className="font-medium">{s.name}</div>
              <div className="text-xs text-muted-foreground">{s.phone}</div>
            </div>
          ))}
        </div>
        <div className="md:col-span-2">
          {selected ? (
            <div>
              <div className="neu p-3 mb-3">
                <div className="text-sm">Outstanding credit purchases</div>
                <div className="font-semibold text-lg">{money(totalOutstanding)}</div>
              </div>
              <div className="neu p-3">
                <h4 className="font-semibold mb-2">Purchase orders</h4>
                {orders.length===0 ? <div className="text-muted-foreground">No purchase orders</div> : (
                  <div className="grid gap-2">
                    {orders.map((p)=> (
                      <div key={p.id} className="p-2 border rounded">
                        <div className="font-medium">
                          {p.order_no}
                          <span className="text-xs text-muted-foreground"> · {dateShort(p.order_date ?? p.created_at ?? '')}</span>
                        </div>
                        <div className="text-sm">
                          Total: {money(p.total)} · {p.payment_type === 'credit' ? `Credit${p.due_date ? ` due ${dateShort(p.due_date)}` : ''}` : 'Paid on delivery'}
                          {' · '}<span className="uppercase text-xs">{String(p.status).replace('_', ' ')}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="neu p-4">Select a supplier to view details</div>
          )}
        </div>
      </div>
    </div>
  );
}
