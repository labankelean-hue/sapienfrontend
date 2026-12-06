import { useEffect, useState, FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { API_BASE, supabase } from "@/integrations/api/client";
import { useAuth } from "@/lib/auth";
const LOGO_URL = "/sapien-logo.png";

export default function AuthPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [setupChecked, setSetupChecked] = useState(false);
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!authLoading && user) {
      navigate("/dashboard", { replace: true });
    }
  }, [user, authLoading, navigate]);

  // First-run device setup: the local API reports when no admin exists yet.
  // On the web deployment this endpoint does not exist and resolves false.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/setup/status`, { headers: { Accept: "application/json" } });
        if (res.ok) {
          const body = await res.json();
          if (!cancelled && body?.data?.needs_setup === true) setNeedsSetup(true);
        }
      } catch {
        /* offline or web deployment — normal sign-in */
      } finally {
        if (!cancelled) setSetupChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (!data.session) throw new Error("Login failed");
      toast.success("Welcome back");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  if (needsSetup) return <SetupForm />;

  return (
    <div className="min-h-screen w-full flex items-center justify-center px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="w-full max-w-md neu p-8"
      >
        <div className="flex flex-col items-center mb-8">
          <img
            src={LOGO_URL}
            alt="Sapien Farmcare — Agrovet Solutions"
            className="w-40 h-40 object-contain mb-2"
          />
          <h1 className="text-xl font-bold mt-2">Sign in</h1>
          <p className="text-xs text-muted-foreground mt-1 text-center">
            Use the credentials provided by your administrator.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Email" type="email" value={email} onChange={setEmail} required />
          <Field label="Password" type="password" value={password} onChange={setPassword} required />

          <button
            type="submit"
            disabled={loading || !setupChecked}
            className="neu-success w-full py-3 font-semibold flex items-center justify-center gap-2 text-white"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Sign In
          </button>
        </form>

        <p className="text-xs text-muted-foreground text-center mt-6 space-y-1">
          <span className="block">Accounts are created by the administrator from the Staff page.</span>
          <a href="/download" className="inline-block text-primary underline">
            Download the Windows / Linux desktop app
          </a>
        </p>
      </motion.div>
    </div>
  );
}

function SetupForm() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [branchName, setBranchName] = useState("Main Branch");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!authLoading && user) navigate("/dashboard", { replace: true });
  }, [user, authLoading, navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return toast.error("Passwords do not match");
    if (password.length < 6) return toast.error("Password must be at least 6 characters");
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.setupAdmin({
        full_name: fullName,
        email,
        phone: phone || undefined,
        password,
        branch_name: branchName || undefined,
      });
      if (error) throw error;
      if (!data.session) throw new Error("Setup failed");
      toast.success("Workspace ready — welcome");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="w-full max-w-md neu p-8"
      >
        <div className="flex flex-col items-center mb-6">
          <img src={LOGO_URL} alt="Sapien Farmcare" className="w-32 h-32 object-contain mb-2" />
          <h1 className="text-xl font-bold mt-2">First-run setup</h1>
          <p className="text-xs text-muted-foreground mt-1 text-center">
            Create the administrator account for this device. This data stays on this computer.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <Field label="Full name" value={fullName} onChange={setFullName} required />
          <Field label="Email" type="email" value={email} onChange={setEmail} required />
          <Field label="Phone" value={phone} onChange={setPhone} />
          <Field label="Branch name" value={branchName} onChange={setBranchName} />
          <Field label="Password" type="password" value={password} onChange={setPassword} required />
          <Field label="Confirm password" type="password" value={confirm} onChange={setConfirm} required />

          <button
            type="submit"
            disabled={loading}
            className="neu-success w-full py-3 font-semibold flex items-center justify-center gap-2 text-white"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Create admin account
          </button>
        </form>
      </motion.div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-muted-foreground mb-1.5 block">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        className="neu-input w-full px-4 py-3"
      />
    </label>
  );
}
