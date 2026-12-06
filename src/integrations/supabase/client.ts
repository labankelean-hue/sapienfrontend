/**
 * Compatibility shim: the app talks to Laravel through the shared API client.
 * Kept because a generated Lovable auth helper still imports this path.
 */
import { supabase } from "@/integrations/api/client";

export { supabase };
export default supabase;
