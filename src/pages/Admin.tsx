import { useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { Loader2, ShieldAlert, Search, Trash2, Lock, Unlock, Eye, Globe, AlertCircle } from 'lucide-react';

interface GlobalQRCode {
  short_id: string;
  type: string;
  original_url: string | null;
  scans: number;
  user_id?: string | null;
  is_locked?: boolean;
  created_at: string;
}

const Admin = () => {
  const [qrcodes, setQrcodes] = useState<GlobalQRCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const loadGlobalQRs = async () => {
      try {
        const { data, error: fetchError } = await supabase
          .from('qrcodes')
          .select('*')
          .order('created_at', { ascending: false });
        if (fetchError) throw fetchError;
        if (active) setQrcodes((data || []) as GlobalQRCode[]);
      } catch (err) {
        console.error('Failed to fetch global QRs', err);
        if (active) setError('Failed to fetch global QR registry.');
      } finally {
        if (active) setLoading(false);
      }
    };

    loadGlobalQRs();
    return () => {
      active = false;
    };
  }, []);

  const handleToggleLock = async (qr: GlobalQRCode) => {
    setError('');
    try {
      const { error: updateError } = await supabase
        .from('qrcodes')
        .update({ is_locked: !qr.is_locked })
        .eq('short_id', qr.short_id);
      if (updateError) throw updateError;
      setQrcodes((prev) =>
        prev.map((q) => (q.short_id === qr.short_id ? { ...q, is_locked: !q.is_locked } : q))
      );
    } catch (err) {
      console.error(err);
      setError('Failed to update lock status.');
    }
  };

  const handleDelete = async (id: string) => {
    setError('');
    try {
      const { error: deleteError } = await supabase.from('qrcodes').delete().eq('short_id', id);
      if (deleteError) throw deleteError;
      setQrcodes((prev) => prev.filter((q) => q.short_id !== id));
      setConfirmDeleteId(null);
    } catch (err) {
      console.error(err);
      setError('Failed to delete QR code.');
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const query = searchTerm.toLowerCase();
  const filteredQRs = qrcodes.filter((q) =>
    (q.short_id || '').toLowerCase().includes(query) ||
    (q.original_url || '').toLowerCase().includes(query) ||
    (q.type || '').toLowerCase().includes(query)
  );

  const totalGlobalScans = qrcodes.reduce((sum, q) => sum + (q.scans || 0), 0);

  return (
    <div className="space-y-8 pb-12">
      <div className="flex justify-between items-center border-b pb-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-red-500/10 text-red-600 rounded-xl">
            <ShieldAlert size={28} />
          </div>
          <div>
            <h1 className="text-3xl font-bold">System Administration</h1>
            <p className="text-muted-foreground mt-0.5">Global platform metrics and moderation controls</p>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-sm text-destructive">
          <AlertCircle size={16} className="flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-6 shadow-sm flex items-center gap-4">
          <div className="p-4 bg-primary/15 rounded-xl text-primary">
            <Globe size={24} />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Total Global Dynamic QRs</p>
            <h2 className="text-3xl font-bold mt-1 tabular-nums">{qrcodes.length}</h2>
          </div>
        </div>
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-6 shadow-sm flex items-center gap-4">
          <div className="p-4 bg-brand-teal/15 rounded-xl text-brand-teal">
            <Eye size={24} />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Total Platform Scans</p>
            <h2 className="text-3xl font-bold mt-1 tabular-nums">{totalGlobalScans}</h2>
          </div>
        </div>
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-6 shadow-sm flex items-center gap-4">
          <div className="p-4 bg-brand-gold/15 rounded-xl text-brand-gold">
            <Lock size={24} />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Moderated / Disabled</p>
            <h2 className="text-3xl font-bold mt-1 tabular-nums">{qrcodes.filter((q) => q.is_locked).length}</h2>
          </div>
        </div>
      </div>

      <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl shadow-sm overflow-hidden space-y-4">
        <div className="p-6 border-b flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <h3 className="font-semibold text-lg">Global Dynamic QR Registry</h3>
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4" />
            <input
              type="text"
              placeholder="Search by ID or URL..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-sm border rounded-xl bg-background"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-6 py-4 font-medium">Short ID</th>
                <th className="px-6 py-4 font-medium">Type</th>
                <th className="px-6 py-4 font-medium">Destination</th>
                <th className="px-6 py-4 font-medium">User ID</th>
                <th className="px-6 py-4 font-medium">Scans</th>
                <th className="px-6 py-4 font-medium text-right">Moderation Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filteredQRs.map((qr) => (
                <tr key={qr.short_id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-6 py-4 font-mono font-medium">{qr.short_id}</td>
                  <td className="px-6 py-4">
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-primary/10 text-primary">
                      {qr.type}
                    </span>
                  </td>
                  <td className="px-6 py-4 max-w-[200px] truncate">{qr.original_url || 'Raw Payload'}</td>
                  <td className="px-6 py-4 font-mono text-xs text-muted-foreground">
                    {qr.user_id ? `${qr.user_id.substring(0, 10)}...` : 'Anonymous'}
                  </td>
                  <td className="px-6 py-4 font-semibold tabular-nums">{qr.scans || 0}</td>
                  <td className="px-6 py-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        onClick={() => handleToggleLock(qr)}
                        className={`p-2 rounded-lg border transition-colors ${qr.is_locked ? 'bg-brand-gold/10 text-brand-gold border-brand-gold/30' : 'hover:bg-muted text-muted-foreground'}`}
                        title={qr.is_locked ? 'Unlock QR' : 'Lock/Disable QR'}
                      >
                        {qr.is_locked ? <Lock size={16} /> : <Unlock size={16} />}
                      </button>
                      {confirmDeleteId === qr.short_id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => handleDelete(qr.short_id)}
                            className="px-2 py-1 text-xs font-medium bg-destructive text-destructive-foreground rounded hover:bg-destructive/90"
                          >
                            Delete
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-xs font-medium border rounded hover:bg-muted"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(qr.short_id)}
                          className="p-2 hover:bg-destructive/10 rounded-lg text-destructive border border-destructive/20 transition-colors"
                          title="Delete QR"
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default Admin;
