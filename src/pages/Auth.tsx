import { useState, useEffect } from 'react';
import { isSupabaseConfigured, supabase } from '../supabase';
import { useNavigate } from 'react-router-dom';
import { Loader2, Mail, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { GoogleLogin } from '@react-oauth/google';

const Auth = () => {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        if (session) navigate('/dashboard');
      })
      .catch(console.error);
  }, [navigate]);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setError('Authentication backend is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
      return;
    }

    setLoading(true);
    setError('');
    setInfoMessage('');
    try {
      if (isLogin) {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        navigate('/dashboard');
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        if (data.session) {
          navigate('/dashboard');
        } else {
          setInfoMessage('Account created! Please check your email inbox to confirm your account before signing in.');
          setIsLogin(true);
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto mt-12 bg-card/85 backdrop-blur-md p-8 rounded-2xl shadow-sm border border-border/80">
      <div className="text-center mb-8">
        <h1 className="text-2xl font-bold">{isLogin ? 'Welcome back' : 'Create an account'}</h1>
        <p className="text-muted-foreground mt-2">Manage your dynamic QR codes and analytics.</p>
      </div>

      {googleClientId && (
        <>
          <div className="flex justify-center mb-6 w-full overflow-hidden">
            <GoogleLogin
              onSuccess={async (credentialResponse) => {
                if (!isSupabaseConfigured) {
                  setError('Authentication backend is not configured.');
                  return;
                }
                setLoading(true);
                setError('');
                setInfoMessage('');
                try {
                  if (!credentialResponse.credential) throw new Error('No credential received from Google.');

                  const { error } = await supabase.auth.signInWithIdToken({
                    provider: 'google',
                    token: credentialResponse.credential,
                  });

                  if (error) throw error;
                  navigate('/dashboard');
                } catch (err: unknown) {
                  setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
                } finally {
                  setLoading(false);
                }
              }}
              onError={() => {
                setError('Google Sign-In Failed');
              }}
              useOneTap
              theme="outline"
              size="large"
              shape="rectangular"
              width="320"
              text="continue_with"
            />
          </div>

          <div className="relative flex items-center justify-center mb-6">
            <div className="border-t w-full"></div>
            <span className="bg-card px-3 text-sm text-muted-foreground absolute">or</span>
          </div>
        </>
      )}

      <form onSubmit={handleEmailAuth} className="space-y-4">
        <div className="space-y-2">
          <label className="text-sm font-medium">Email</label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-5 h-5" />
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-xl border bg-background"
              placeholder="hello@example.com"
              required
            />
          </div>
        </div>
        
        <div className="space-y-2">
          <label className="text-sm font-medium">Password</label>
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-5 h-5" />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-xl border bg-background"
              placeholder="••••••••"
              required
              minLength={6}
            />
          </div>
        </div>

        {infoMessage && (
          <div className="flex items-start gap-2 p-3 bg-brand-teal/10 border border-brand-teal/30 rounded-xl text-sm text-brand-teal">
            <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{infoMessage}</span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 p-3 bg-destructive/10 border border-destructive/30 rounded-xl text-sm text-destructive">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 bg-primary text-primary-foreground py-3 rounded-xl font-medium hover:bg-primary/90 transition-colors disabled:opacity-50"
        >
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          {isLogin ? 'Sign In' : 'Sign Up'}
        </button>
      </form>

      <div className="mt-6 text-center text-sm">
        <span className="text-muted-foreground">
          {isLogin ? "Don't have an account?" : 'Already have an account?'}
        </span>
        <button
          type="button"
          onClick={() => {
            setIsLogin(!isLogin);
            setError('');
            setInfoMessage('');
          }}
          className="ml-2 font-medium text-primary hover:underline"
        >
          {isLogin ? 'Sign Up' : 'Sign In'}
        </button>
      </div>
    </div>
  );
};

export default Auth;
