import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../supabase';
import { Loader2, QrCode, MousePointerClick, Database, LogOut, Edit2, BarChart2, Trash2, X, Lock, Eye, Smartphone, ExternalLink, AlertCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface ScanAnalytics {
  browser: string;
  os: string;
  device: string;
  timestamp: string;
}

interface QRCodeData {
  short_id: string;
  type: string;
  original_url: string | null;
  data?: { raw?: string } | null;
  scans: number;
  analytics?: ScanAnalytics[];
  password?: string | null;
  expires_at?: string | null;
  max_scans?: number | null;
  is_locked?: boolean;
  created_at: string;
}

const toLocalDateTimeInput = (isoString: string): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const getQrStatus = (qr: QRCodeData): 'paused' | 'expired' | 'limit' | 'active' => {
  if (qr.is_locked) return 'paused';
  if (qr.expires_at && new Date() > new Date(qr.expires_at)) return 'expired';
  if (qr.max_scans && (qr.scans || 0) >= qr.max_scans) return 'limit';
  return 'active';
};

const Dashboard = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [qrcodes, setQrcodes] = useState<QRCodeData[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionError, setActionError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modals state
  const [editingQr, setEditingQr] = useState<QRCodeData | null>(null);
  const [analyticsQr, setAnalyticsQr] = useState<QRCodeData | null>(null);

  // Edit Form state
  const [editDestination, setEditDestination] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [editMaxScans, setEditMaxScans] = useState('');
  const [editIsLocked, setEditIsLocked] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;

    const loadQRCodes = async () => {
      if (!user) {
        if (active) setLoading(false);
        return;
      }
      try {
        const { data, error } = await supabase
          .from('qrcodes')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false });
        if (error) throw error;
        if (active) setQrcodes((data || []) as QRCodeData[]);
      } catch (error) {
        console.error('Error fetching QR codes', error);
        if (active) setActionError('Failed to load your QR codes.');
      } finally {
        if (active) setLoading(false);
      }
    };

    loadQRCodes();
    return () => {
      active = false;
    };
  }, [user]);

  const reloadQRCodes = async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from('qrcodes')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    setQrcodes((data || []) as QRCodeData[]);
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/');
  };

  const openEditModal = (qr: QRCodeData) => {
    setActionError('');
    setEditingQr(qr);
    setEditDestination(qr.type === 'URL' ? (qr.original_url || '') : (qr.data?.raw || ''));
    setEditPassword(qr.password || '');
    setEditExpiresAt(qr.expires_at ? toLocalDateTimeInput(qr.expires_at) : '');
    setEditMaxScans(qr.max_scans ? qr.max_scans.toString() : '');
    setEditIsLocked(!!qr.is_locked);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQr) return;

    let parsedMaxScans: number | null = null;
    if (editMaxScans.trim()) {
      const parsed = parseInt(editMaxScans, 10);
      if (Number.isNaN(parsed) || parsed < 1) {
        setActionError('Max scans limit must be a positive number.');
        return;
      }
      parsedMaxScans = parsed;
    }

    setSaving(true);
    setActionError('');
    try {
      const updates: Record<string, unknown> = {
        password: editPassword.trim() || null,
        expires_at: editExpiresAt ? new Date(editExpiresAt).toISOString() : null,
        max_scans: parsedMaxScans,
        is_locked: editIsLocked,
      };

      if (editingQr.type === 'URL') {
        updates.original_url = editDestination.trim() || null;
      } else {
        updates.data = { ...(editingQr.data || {}), raw: editDestination };
      }

      const { error } = await supabase
        .from('qrcodes')
        .update(updates)
        .eq('short_id', editingQr.short_id);

      if (error) throw error;

      setEditingQr(null);
      await reloadQRCodes();
    } catch (err) {
      console.error('Failed to update QR Code', err);
      setActionError('Failed to update QR code changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setActionError('');
    try {
      const { error } = await supabase.from('qrcodes').delete().eq('short_id', id);
      if (error) throw error;
      setQrcodes((prev) => prev.filter((q) => q.short_id !== id));
      setConfirmDeleteId(null);
    } catch (err) {
      console.error('Failed to delete QR Code', err);
      setActionError('Failed to delete QR code.');
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const totalScans = qrcodes.reduce((sum, qr) => sum + (qr.scans || 0), 0);
  const activeCount = qrcodes.filter((q) => getQrStatus(q) === 'active').length;

  return (
    <div className="space-y-8">
      <div className="flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground mt-1">Welcome back, {user?.email}</p>
        </div>
        <button 
          onClick={handleSignOut}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-destructive hover:bg-destructive/10 rounded-lg transition-colors"
        >
          <LogOut size={16} /> Sign Out
        </button>
      </div>

      {actionError && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-sm text-destructive">
          <AlertCircle size={16} className="flex-shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-6 shadow-sm flex items-center gap-4">
          <div className="p-4 bg-primary/15 rounded-xl text-primary">
            <QrCode size={24} />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Total QR Codes</p>
            <h2 className="text-3xl font-bold mt-1 tabular-nums">{qrcodes.length}</h2>
          </div>
        </div>
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-6 shadow-sm flex items-center gap-4">
          <div className="p-4 bg-brand-teal/15 rounded-xl text-brand-teal">
            <MousePointerClick size={24} />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Total Scans</p>
            <h2 className="text-3xl font-bold mt-1 tabular-nums">{totalScans}</h2>
          </div>
        </div>
        <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl p-6 shadow-sm flex items-center gap-4">
          <div className="p-4 bg-brand-gold/15 rounded-xl text-brand-gold">
            <Database size={24} />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Active Dynamic QRs</p>
            <h2 className="text-3xl font-bold mt-1 tabular-nums">{activeCount}</h2>
          </div>
        </div>
      </div>

      <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-2xl shadow-sm overflow-hidden">
        <div className="p-6 border-b">
          <h3 className="font-semibold text-lg">My Dynamic QR Codes</h3>
        </div>
        {qrcodes.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground">
            You haven&apos;t created any dynamic QR codes yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/50 text-sm text-muted-foreground text-left">
                <tr>
                  <th className="px-6 py-4 font-medium">Type</th>
                  <th className="px-6 py-4 font-medium">Destination</th>
                  <th className="px-6 py-4 font-medium">Status</th>
                  <th className="px-6 py-4 font-medium">Scans</th>
                  <th className="px-6 py-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y text-sm">
                {qrcodes.map((qr) => {
                  const status = getQrStatus(qr);
                  const shortUrl = `${window.location.origin}${window.location.pathname}#/${qr.short_id}`;
                  return (
                    <tr key={qr.short_id} className="hover:bg-muted/30 transition-colors">
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-primary/10 text-primary">
                          {qr.type}
                        </span>
                      </td>
                      <td className="px-6 py-4 max-w-[200px] truncate" title={qr.original_url || qr.data?.raw || ''}>
                        {qr.original_url || qr.data?.raw || 'Data Payload'}
                      </td>
                      <td className="px-6 py-4">
                        {status === 'paused' ? (
                          <span className="inline-flex items-center gap-1 text-xs text-brand-gold bg-brand-gold/10 px-2 py-0.5 rounded-md font-medium">
                            <Lock size={12} /> Paused
                          </span>
                        ) : status === 'expired' ? (
                          <span className="inline-flex items-center gap-1 text-xs text-destructive bg-destructive/10 px-2 py-0.5 rounded-md font-medium">
                            Expired
                          </span>
                        ) : status === 'limit' ? (
                          <span className="inline-flex items-center gap-1 text-xs text-brand-gold bg-brand-gold/10 px-2 py-0.5 rounded-md font-medium">
                            Limit Reached
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-brand-teal bg-brand-teal/10 px-2 py-0.5 rounded-md font-medium">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 font-medium tabular-nums">{qr.scans || 0}</td>
                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={shortUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-2 hover:bg-muted rounded-lg text-muted-foreground hover:text-primary transition-colors"
                            title="Open Dynamic Link"
                          >
                            <ExternalLink size={16} />
                          </a>
                          <button 
                            onClick={() => openEditModal(qr)}
                            className="p-2 hover:bg-muted rounded-lg text-muted-foreground hover:text-foreground transition-colors"
                            title="Edit QR Settings"
                          >
                            <Edit2 size={16} />
                          </button>
                          <button 
                            onClick={() => setAnalyticsQr(qr)}
                            className="p-2 hover:bg-muted rounded-lg text-muted-foreground hover:text-primary transition-colors"
                            title="View Analytics"
                          >
                            <BarChart2 size={16} />
                          </button>
                          {confirmDeleteId === qr.short_id ? (
                            <div className="inline-flex items-center gap-1 ml-1">
                              <button
                                onClick={() => handleDelete(qr.short_id)}
                                className="px-2 py-1 text-xs font-medium bg-destructive text-destructive-foreground rounded hover:bg-destructive/90"
                              >
                                Confirm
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
                              className="p-2 hover:bg-destructive/10 rounded-lg text-muted-foreground hover:text-destructive transition-colors"
                              title="Delete QR Code"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editingQr && (
        <div className="fixed inset-0 bg-black/55 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card/95 backdrop-blur-md border border-border/80 rounded-2xl p-6 w-full max-w-lg shadow-2xl space-y-6">
            <div className="flex justify-between items-center border-b pb-4">
              <h3 className="font-semibold text-lg">Edit Dynamic QR Code</h3>
              <button onClick={() => setEditingQr(null)} className="p-1 hover:bg-muted rounded-full">
                <X size={18} />
              </button>
            </div>
            
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">
                  {editingQr.type === 'URL' ? 'Destination URL' : 'Content Payload'}
                </label>
                {editingQr.type === 'URL' ? (
                  <input
                    type="text"
                    value={editDestination}
                    onChange={(e) => setEditDestination(e.target.value)}
                    className="w-full p-3 rounded-lg border bg-background text-sm"
                    placeholder="https://..."
                  />
                ) : (
                  <textarea
                    rows={3}
                    value={editDestination}
                    onChange={(e) => setEditDestination(e.target.value)}
                    className="w-full p-3 rounded-lg border bg-background text-sm font-mono"
                    placeholder="Payload data..."
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Password Lock</label>
                  <input
                    type="password"
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    className="w-full p-3 rounded-lg border bg-background text-sm"
                    placeholder="None"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Max Scans Limit</label>
                  <input
                    type="number"
                    min="1"
                    value={editMaxScans}
                    onChange={(e) => setEditMaxScans(e.target.value)}
                    className="w-full p-3 rounded-lg border bg-background text-sm"
                    placeholder="Unlimited"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">Expiration Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={editExpiresAt}
                  onChange={(e) => setEditExpiresAt(e.target.value)}
                  className="w-full p-3 rounded-lg border bg-background text-sm"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="lockCheck"
                  checked={editIsLocked}
                  onChange={(e) => setEditIsLocked(e.target.checked)}
                  className="w-4 h-4 rounded"
                />
                <label htmlFor="lockCheck" className="text-sm font-medium cursor-pointer">
                  Pause / Disable this QR code
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t">
                <button
                  type="button"
                  onClick={() => setEditingQr(null)}
                  className="px-4 py-2 text-sm font-medium border rounded-lg hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 flex items-center gap-2"
                >
                  {saving && <Loader2 className="animate-spin" size={14} />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Analytics Modal */}
      {analyticsQr && (
        <div className="fixed inset-0 bg-black/55 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card/95 backdrop-blur-md border border-border/80 rounded-2xl p-6 w-full max-w-2xl shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b pb-4">
              <div>
                <h3 className="font-semibold text-lg">QR Analytics Report</h3>
                <p className="text-xs text-muted-foreground">ID: {analyticsQr.short_id}</p>
              </div>
              <button onClick={() => setAnalyticsQr(null)} className="p-1 hover:bg-muted rounded-full">
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="p-4 bg-muted/40 rounded-xl border flex items-center gap-3">
                <Eye className="text-primary" size={24} />
                <div>
                  <p className="text-xs text-muted-foreground">Total Scans</p>
                  <p className="text-2xl font-bold tabular-nums">{analyticsQr.scans || 0}</p>
                </div>
              </div>
              <div className="p-4 bg-muted/40 rounded-xl border flex items-center gap-3">
                <Smartphone className="text-brand-teal" size={24} />
                <div>
                  <p className="text-xs text-muted-foreground">Mobile Scans</p>
                  <p className="text-2xl font-bold tabular-nums">
                    {(analyticsQr.analytics || []).filter(a => a.device === 'mobile').length}
                  </p>
                </div>
              </div>
            </div>

            <div>
              <h4 className="font-medium text-sm mb-3">Scan Logs Timeline</h4>
              {!analyticsQr.analytics || analyticsQr.analytics.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-6 border rounded-xl">
                  No scan logs recorded yet.
                </p>
              ) : (
                <div className="border rounded-xl divide-y max-h-60 overflow-y-auto text-xs">
                  {analyticsQr.analytics.slice().reverse().map((log, index) => (
                    <div key={index} className="p-3 flex justify-between items-center">
                      <div>
                        <p className="font-medium">{log.browser} on {log.os}</p>
                        <p className="text-[10px] text-muted-foreground capitalize">{log.device} device</p>
                      </div>
                      <span className="text-muted-foreground font-mono">
                        {new Date(log.timestamp).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Dashboard;
