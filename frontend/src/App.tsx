import { useLayoutEffect, useState } from 'react';
import { useAuth } from '@clerk/react';
import { setTokenGetter } from './api/api';
import AppShell, { type Tab } from './components/AppShell';
import Brain from './pages/Brain';
import SignInScreen from './pages/SignInScreen';
import Thread from './pages/Thread';
import { useMe } from './utility/useMe';

function AuthedApp() {
  const { getToken } = useAuth();

  // Layout effects run before every child's normal effect, so the token getter
  // is always registered before the first API call goes out.
  useLayoutEffect(() => {
    setTokenGetter(() => getToken());
  }, [getToken]);

  const me = useMe();
  const [tab, setTab] = useState<Tab>('thread');

  return (
    <AppShell tab={tab} onTabChange={setTab} me={me}>
      {tab === 'thread' ? <Thread me={me} /> : <Brain me={me} />}
    </AppShell>
  );
}

export default function App() {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <span className="size-3 animate-pulse rounded-full bg-loki" />
      </main>
    );
  }

  return isSignedIn ? <AuthedApp /> : <SignInScreen />;
}