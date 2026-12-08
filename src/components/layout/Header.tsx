import { useState, useEffect } from 'react';
import { QrCode, History, Settings, ScanLine, Moon, Sun, LayoutDashboard, User as UserIcon, Radar, Menu, X } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const getInitialDarkMode = () => {
  if (typeof window === 'undefined') return true;
  const savedTheme = localStorage.getItem('theme');
  return savedTheme ? savedTheme === 'dark' : true;
};

const Header = () => {
  const location = useLocation();
  const [isDarkMode, setIsDarkMode] = useState<boolean>(getInitialDarkMode);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { user } = useAuth();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
  }, [isDarkMode]);

  useEffect(() => {
    const syncTheme = () => {
      setIsDarkMode(getInitialDarkMode());
    };
    window.addEventListener('theme-change', syncTheme);
    window.addEventListener('storage', syncTheme);
    return () => {
      window.removeEventListener('theme-change', syncTheme);
      window.removeEventListener('storage', syncTheme);
    };
  }, []);

  const toggleTheme = () => {
    const nextDark = !isDarkMode;
    setIsDarkMode(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    localStorage.setItem('theme', nextDark ? 'dark' : 'light');
    window.dispatchEvent(new Event('theme-change'));
  };

  return (
    <header className="border-b border-border/70 bg-card/80 backdrop-blur-md sticky top-0 z-50">
      <div className="container mx-auto px-4 h-16 flex items-center justify-between gap-6">
        <Link to="/" className="flex items-center space-x-2 text-primary hover:opacity-90 transition-opacity whitespace-nowrap shrink-0">
          <QrCode size={28} />
          <span className="text-xl font-bold tracking-tight">NexQR</span>
        </Link>
        
        <nav className="hidden md:flex space-x-6">
          <Link 
            to="/" 
            className={`text-sm font-medium transition-colors flex items-center gap-2 ${location.pathname === '/' ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <QrCode size={18} />
            Generator
          </Link>
          <Link 
            to="/scan" 
            className={`text-sm font-medium transition-colors flex items-center gap-2 ${location.pathname === '/scan' ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <ScanLine size={18} />
            Scanner
          </Link>
          <Link 
            to="/history" 
            className={`text-sm font-medium transition-colors flex items-center gap-2 ${location.pathname === '/history' ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <History size={18} />
            History
          </Link>
          <Link 
            to="/nearby" 
            className={`text-sm font-medium transition-colors flex items-center gap-2 ${location.pathname === '/nearby' ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <Radar size={18} />
            Nearby
          </Link>
        </nav>
        
        <div className="flex items-center space-x-2 md:space-x-4">
          <button 
            onClick={toggleTheme}
            className="p-2 hover:bg-secondary rounded-full transition-colors text-muted-foreground"
            aria-label="Toggle Theme"
          >
            {isDarkMode ? <Sun size={20} /> : <Moon size={20} />}
          </button>
          <Link 
            to="/settings"
            className="p-2 hover:bg-secondary rounded-full transition-colors text-muted-foreground"
            title="Settings"
            aria-label="Settings"
          >
            <Settings size={20} />
          </Link>
          
          {user ? (
            <Link 
              to="/dashboard"
              className="flex items-center gap-2 bg-secondary text-secondary-foreground px-4 py-2 rounded-md text-sm font-medium hover:bg-secondary/80 transition-colors ml-2"
            >
              <LayoutDashboard size={16} />
              <span className="hidden sm:inline">Dashboard</span>
            </Link>
          ) : (
            <Link 
              to="/login"
              className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-md text-sm font-medium hover:bg-primary/90 transition-colors ml-2"
            >
              <UserIcon size={16} />
              <span className="hidden sm:inline">Login</span>
            </Link>
          )}

          <button
            className="md:hidden p-2 text-muted-foreground hover:bg-secondary rounded-full"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            aria-label="Toggle Navigation Menu"
          >
            {isMobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {isMobileMenuOpen && (
        <nav className="md:hidden border-t border-border/70 p-4 space-y-2 bg-card/95 backdrop-blur-md">
          <Link 
            to="/" 
            className={`flex items-center gap-3 p-3 rounded-md transition-colors ${location.pathname === '/' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary'}`}
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <QrCode size={20} />
            <span className="font-medium">Generator</span>
          </Link>
          <Link 
            to="/scan" 
            className={`flex items-center gap-3 p-3 rounded-md transition-colors ${location.pathname === '/scan' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary'}`}
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <ScanLine size={20} />
            <span className="font-medium">Scanner</span>
          </Link>
          <Link 
            to="/history" 
            className={`flex items-center gap-3 p-3 rounded-md transition-colors ${location.pathname === '/history' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary'}`}
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <History size={20} />
            <span className="font-medium">History</span>
          </Link>
          <Link 
            to="/nearby" 
            className={`flex items-center gap-3 p-3 rounded-md transition-colors ${location.pathname === '/nearby' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary'}`}
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <Radar size={20} />
            <span className="font-medium">Nearby</span>
          </Link>
        </nav>
      )}
    </header>
  );
};

export default Header;
