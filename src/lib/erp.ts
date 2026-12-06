import { supabase } from '@/integrations/api/client';

export async function processPurchase(payload: any) {
  return supabase.rpc('process_purchase', payload);
}

export async function approveTransfer(transferId: string) {
  return supabase.rpc('approve_transfer', { _transfer_id: transferId });
}

export async function dispatchTransfer(transferId: string) {
  return supabase.rpc('dispatch_transfer', { _transfer_id: transferId });
}

export async function receiveTransfer(transferId: string) {
  return supabase.rpc('receive_transfer', { _transfer_id: transferId });
}

export async function enqueueOfflineAction(deviceId: string | null, userId: string | null, actionType: string, payload: any) {
  return supabase.rpc('enqueue_offline_action', { _device_id: deviceId, _user_id: userId, _action_type: actionType, _payload: payload });
}

export default {
  processPurchase,
  approveTransfer,
  dispatchTransfer,
  receiveTransfer,
  enqueueOfflineAction,
};
