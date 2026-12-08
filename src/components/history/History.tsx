import React, { useEffect, useState } from 'react';
import { Search, Trash2, ExternalLink, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { isSupabaseConfigured, supabase } from '../../supabase';
import { useAuth } from '../../contexts/AuthContext';

interface ScanAnalytics {
  ip?: string;
  userAgent?: string;
  browser: string;
  os: string;
  device: string;
  timestamp: string;
}

interface HistoryItem {
  short_id: string;
  type: string;
  original_url?: string | null;
  data?: { raw?: string } | null;
  scans: number;
  analytics?: ScanAnalytics[];
  created_at: string;
}

const History = () => {
  const { user } = useAuth();
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(user && isSupabaseConfigured));
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const loadHistory = async () => {
      if (!user) {
        if (active) {
          setHistory([]);
          setError('');
          setIsLoading(false);
        }
        return;
      }

      if (!isSupabaseConfigured) {
        if (active) {
          setError('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
          setIsLoading(false);
        }
        return;
      }

      try {
        setIsLoading(true);
        setError('');
        const { data, error: fetchError } = await supabase
          .from('qrcodes')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false });
        if (fetchError) throw fetchError;
        if (active) setHistory((data || []) as HistoryItem[]);
      } catch (err) {
        console.error(err);
        if (active) setError('Could not fetch history from Supabase.');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadHistory();
    return () => {
      active = false;
    };
  }, [user]);

  const handleDelete = async (e: React.MouseEvent, shortId: string) => {
    e.stopPropagation();
    try {
      const { error: deleteError } = await supabase.from('qrcodes').delete().eq('short_id', shortId);
      if (deleteError) throw deleteError;
      setHistory((prev) => prev.filter((item) => item.short_id !== shortId));
      setConfirmDeleteId(null);
    } catch (err) {
      console.error('Error deleting document: ', err);
      setError('Failed to delete QR code.');
    }
  };

  const query = searchQuery.toLowerCase();
  const filteredHistory = history.filter((item) =>
    (item.type || '').toLowerCase().includes(query) ||
    (item.original_url || '').toLowerCase().includes(query) ||
    (item.data?.raw || '').toLowerCase().includes(query) ||
    (item.short_id || '').toLowerCase().includes(query)
  );

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">QR History &amp; Analytics</h2>
          <p className="text-muted-foreground">Manage your dynamic QR codes and view detailed scan data.</p>
        </div>
        
        <div className="relative w-full md:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={18} />
          <input 
            type="text" 
            placeholder="Search history..." 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-lg border bg-background focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
        </div>
      </div>

      <div className="bg-card/85 backdrop-blur-md border border-border/80 rounded-xl shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center items-center p-12 text-muted-foreground">
            <Loader2 className="animate-spin mr-2" size={24} /> Loading...
          </div>
        ) : !user ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-muted-foreground">Sign in to view and manage your dynamic QR code history.</p>
            <Link
              to="/login"
              className="inline-flex items-center px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
            >
              Sign In
            </Link>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-destructive">
            <p>{error}</p>
            <p className="text-sm mt-2 text-muted-foreground">Ensure your Supabase environment variables are configured correctly.</p>
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="p-12 text-center text-muted-foreground">
            No QR codes found. Create some in the Generator!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-6 py-4 font-medium">Type</th>
                  <th className="px-6 py-4 font-medium">Short ID</th>
                  <th className="px-6 py-4 font-medium">Data / URL</th>
                  <th className="px-6 py-4 font-medium">Scans</th>
                  <th className="px-6 py-4 font-medium">Date</th>
                  <th className="px-6 py-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredHistory.map((item) => (
                  <React.Fragment key={item.short_id}>
                    <tr 
                      className={`hover:bg-muted/30 transition-colors cursor-pointer ${expandedId === item.short_id ? 'bg-muted/10' : ''}`}
                      onClick={() => setExpandedId(expandedId === item.short_id ? null : item.short_id)}
                    >
                      <td className="px-6 py-4 font-medium">
                        <span className="bg-secondary text-secondary-foreground px-2 py-1 rounded-md text-xs">
                          {item.type}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-mono text-xs">{item.short_id}</td>
                      <td className="px-6 py-4 truncate max-w-[200px]" title={item.original_url || item.data?.raw || ''}>
                        {item.original_url || item.data?.raw || 'Data Payload'}
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-mono tabular-nums text-xs font-semibold text-primary">
                          {item.scans || 0} scans
                        </span>
                      </td>
                      <td className="px-6 py-4 text-muted-foreground whitespace-nowrap">
                        {new Date(item.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex justify-end gap-2 items-center">
                          <a 
                            href={`${window.location.origin}${window.location.pathname}#/${item.short_id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="p-2 text-muted-foreground hover:text-primary transition-colors inline-block"
                            title="Open Dynamic Link"
                          >
                            <ExternalLink size={18} />
                          </a>
                          {confirmDeleteId === item.short_id ? (
                            <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={(e) => handleDelete(e, item.short_id)}
                                className="px-2 py-1 text-xs font-medium bg-destructive text-destructive-foreground rounded hover:bg-destructive/90"
                              >
                                Delete
                              </button>
                              <button
                                onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(null); }}
                                className="px-2 py-1 text-xs font-medium border rounded hover:bg-muted"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button 
                              onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(item.short_id); }}
                              className="p-2 text-muted-foreground hover:text-destructive transition-colors"
                              title="Delete QR Code"
                            >
                              <Trash2 size={18} />
                            </button>
                          )}
                          <div className="p-2 text-muted-foreground">
                            {expandedId === item.short_id ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                          </div>
                        </div>
                      </td>
                    </tr>
                    
                    {/* Expandable Analytics Drawer */}
                    {expandedId === item.short_id && (
                      <tr className="bg-muted/5 border-b">
                        <td colSpan={6} className="px-6 py-6">
                          <div className="space-y-4">
                            <h4 className="font-medium text-sm flex items-center gap-2">
                              Analytics Breakdown
                            </h4>
                            {item.analytics && item.analytics.length > 0 ? (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                                <div className="space-y-3">
                                  <h5 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Recent Scans</h5>
                                  <ul className="space-y-2 border-l-2 border-primary/20 pl-4">
                                    {[...item.analytics].reverse().slice(0, 5).map((a, i) => (
                                      <li key={i} className="flex justify-between items-start text-xs">
                                        <div>
                                          <span className="font-medium">{a.os}</span> / {a.browser}
                                          <div className="text-muted-foreground text-[10px] mt-0.5 capitalize">
                                            {a.device || 'desktop'}{a.ip ? ` • ${a.ip}` : ''}
                                          </div>
                                        </div>
                                        <span className="text-muted-foreground whitespace-nowrap ml-2">
                                          {new Date(a.timestamp).toLocaleString()}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                                <div className="space-y-3">
                                  <h5 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Stats</h5>
                                  <div className="grid grid-cols-2 gap-2 text-xs">
                                    <div className="bg-background border p-3 rounded-lg">
                                      <div className="text-muted-foreground mb-1">Total Scans</div>
                                      <div className="text-xl font-bold tabular-nums">{item.scans || 0}</div>
                                    </div>
                                    <div className="bg-background border p-3 rounded-lg">
                                      <div className="text-muted-foreground mb-1">Last Scanned</div>
                                      <div className="font-medium truncate">
                                        {new Date(item.analytics[item.analytics.length - 1].timestamp).toLocaleDateString()}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <p className="text-sm text-muted-foreground italic bg-background p-4 rounded-lg border">
                                This QR code has not been scanned yet. Test it by scanning the dynamic link!
                              </p>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default History;
