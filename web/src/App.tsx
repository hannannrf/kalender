import { Navigate, Route, Routes } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { EmptyState } from './components/EmptyState';
import { Placeholder } from './components/Placeholder';
import { ReminderCards } from './components/ReminderCards';
import { AuthPage } from './pages/AuthPage';
import { ChatsPage } from './pages/ChatsPage';
import { InboxPage } from './pages/InboxPage';
import { EventsPage } from './pages/EventsPage';
import { EventFormPage } from './pages/EventFormPage';
import { SettingsPage } from './pages/Pages';
import { ReviewPage } from './pages/ReviewPage';
import pageStyles from './pages/Page.module.css';
import { useSession } from './session';

export function App() {
  const session = useSession();

  if (session.status === 'loading')
    return (
      <main className={pageStyles.page}>
        <Placeholder label="Opening Kalender…" />
      </main>
    );

  if (session.status === 'offline') {
    return (
      <main className={pageStyles.page}>
        <EmptyState title="Kalender is not reachable">
          Check your connection.{' '}
          <button type="button" className={pageStyles.textButton} onClick={session.retry}>
            Try again
          </button>
        </EmptyState>
      </main>
    );
  }

  if (session.status === 'signed-out') {
    return (
      <Routes>
        <Route path="/sign-in" element={<AuthPage key="sign-in" mode="sign-in" />} />
        <Route path="/create-account" element={<AuthPage key="create" mode="create" />} />
        <Route path="*" element={<Navigate to="/sign-in" replace />} />
      </Routes>
    );
  }

  return (
    <>
      <ReminderCards />
      <Routes>
        <Route path="/" element={<InboxPage />} />
        <Route path="/review/:id" element={<ReviewPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/events/new" element={<EventFormPage key="new" />} />
        <Route path="/events/:id" element={<EventFormPage />} />
        <Route path="/chats" element={<ChatsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <BottomNav />
    </>
  );
}
