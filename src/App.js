import { useState } from 'react';
import Auth from './components/Auth';
import Chat from './components/Chat';
import YouTubeDownload from './components/YouTubeDownload';
import { usePreventWindowDragDropNavigation } from './hooks/usePreventWindowDragDropNavigation';
import './App.css';

const TAB_CHAT = 'chat';
const TAB_YOUTUBE = 'youtube';
const STORAGE_KEY_TAB = 'chatapp_active_tab';

function App() {
  usePreventWindowDragDropNavigation();

  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem('chatapp_user');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed.username === 'string' ? parsed : { username: raw, firstName: null, lastName: null };
    } catch {
      const u = localStorage.getItem('chatapp_user');
      return u ? { username: u, firstName: null, lastName: null } : null;
    }
  });

  const [activeTab, setActiveTab] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_TAB);
      return saved === TAB_YOUTUBE ? TAB_YOUTUBE : TAB_CHAT;
    } catch {
      return TAB_CHAT;
    }
  });

  const handleLogin = (userObj) => {
    const payload =
      typeof userObj === 'string'
        ? { username: userObj, firstName: null, lastName: null }
        : { username: userObj.username, firstName: userObj.firstName ?? null, lastName: userObj.lastName ?? null };
    localStorage.setItem('chatapp_user', JSON.stringify(payload));
    setUser(payload);
  };

  const handleLogout = () => {
    localStorage.removeItem('chatapp_user');
    setUser(null);
  };

  if (user) {
    return (
      <div className="app-with-tabs">
        <header className="app-tabs-header">
          <nav className="app-tabs-nav">
            <button
              type="button"
              className={`app-tab ${activeTab === TAB_CHAT ? 'active' : ''}`}
              onClick={() => {
                if (Date.now() - (window.__chatapp_last_file_drop || 0) < 500) return;
                setActiveTab(TAB_CHAT);
                try { localStorage.setItem(STORAGE_KEY_TAB, TAB_CHAT); } catch (_) {}
              }}
            >
              Chat
            </button>
            <button
              type="button"
              className={`app-tab ${activeTab === TAB_YOUTUBE ? 'active' : ''}`}
              onClick={() => {
                if (Date.now() - (window.__chatapp_last_file_drop || 0) < 500) return;
                setActiveTab(TAB_YOUTUBE);
                try { localStorage.setItem(STORAGE_KEY_TAB, TAB_YOUTUBE); } catch (_) {}
              }}
            >
              YouTube Channel Download
            </button>
          </nav>
          <span className="app-tabs-user">{user.username}</span>
          <button type="button" className="app-tabs-logout" onClick={handleLogout}>
            Log out
          </button>
        </header>
        {activeTab === TAB_CHAT && <Chat user={user} onLogout={handleLogout} />}
        {/* Guard: do NOT pass onOpenChatTab or any tab-switching callback to YouTubeDownload */}
        {activeTab === TAB_YOUTUBE && <YouTubeDownload user={user} />}
      </div>
    );
  }
  return <Auth onLogin={handleLogin} />;
}

export default App;
