import { Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { useStore } from './data/store';
import { isConfigured } from './lib/firebase';
import { AddUpdateScreen } from './screens/AddUpdate';
import { CompleteScreen } from './screens/Complete';
import { MissingDatesScreen, UseFirstScreen } from './screens/Expiry';
import { HomeScreen } from './screens/Home';
import { InsightsScreen } from './screens/Insights';
import { InventoryScreen } from './screens/Inventory';
import { ReceiptScreen } from './screens/Receipt';
import { OnboardingScreen, ReviewScreen } from './screens/Review';
import { SettingsScreen, SyncScreen } from './screens/Settings';
import { ShoppingScreen, SupermarketScreen } from './screens/Shopping';
import { Button, Toast } from './ui/components';
import { BottomNav, UiProvider } from './ui/Layout';
import { useRoute } from './ui/router';

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="min-h-dvh flex flex-col items-center justify-center px-6 text-center max-w-md mx-auto">{children}</div>;
}

function Logo() {
  return <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" className="w-20 h-20 rounded-3xl shadow-sm" />;
}

function Login() {
  const { signIn, authError } = useStore();
  return (
    <Centered>
      <Logo />
      <h1 className="text-2xl font-bold mt-4">המלאי שלנו</h1>
      <p className="text-stone-600 mt-2">מלאי הבית ורשימת הקניות המשותפת</p>
      <Button variant="primary" size="lg" className="mt-8 w-full" onClick={() => void signIn()}>
        <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden><path fill="#fff" d="M44.5 20H24v8.5h11.8C34.7 33.9 30.1 37 24 37c-7.2 0-13-5.8-13-13s5.8-13 13-13c3.1 0 5.9 1.1 8.1 2.9l6.4-6.4C34.6 4.1 29.6 2 24 2 11.8 2 2 11.8 2 24s9.8 22 22 22c11 0 21-8 21-22 0-1.3-.2-2.7-.5-4z" /></svg>
        התחברות עם Google
      </Button>
      {authError && <p className="text-sm text-red-700 mt-3">{authError}</p>}
      <p className="text-xs text-stone-500 mt-6">הגישה מוגבלת לשני חשבונות הבית המורשים בלבד.</p>
    </Centered>
  );
}

function Denied() {
  const { user, signOut } = useStore();
  return (
    <Centered>
      <ShieldAlert size={48} className="text-red-600" />
      <h1 className="text-xl font-bold mt-4">החשבון אינו מורשה</h1>
      <p className="text-stone-600 mt-2">החשבון <span className="ltr font-medium">{user?.email}</span> אינו אחד מחשבונות הבית המורשים.</p>
      <Button className="mt-6" onClick={() => void signOut()}><LogOut size={18} /> התחברות עם חשבון אחר</Button>
    </Centered>
  );
}

function NotConfigured() {
  return (
    <Centered>
      <Logo />
      <h1 className="text-xl font-bold mt-4">האפליקציה עדיין לא חוברה ל-Firebase</h1>
      <p className="text-stone-600 mt-2">יש להגדיר את פרטי הפרויקט (VITE_FB_*) ולבנות מחדש. ראו SETUP.md.</p>
    </Centered>
  );
}

const PRIMARY = ['/', '/inventory', '/shopping', '/add', '/insights'];

export default function App() {
  const { authState, authError } = useStore();
  const route = useRoute();
  if (!isConfigured) return <NotConfigured />;
  if (authState === 'loading' || authState === 'checking') {
    return <Centered><Loader2 className="animate-spin text-brand-700" size={36} /><p className="mt-3 text-stone-600">טוען…</p></Centered>;
  }
  if (authState === 'signedOut') return <Login />;
  if (authState === 'denied') return <Denied />;
  if (authState === 'error') {
    return <Centered><p className="text-stone-700">{authError}</p><Button className="mt-4" onClick={() => location.reload()}>ניסיון חוזר</Button></Centered>;
  }
  const path = route.path;
  let screen: React.ReactNode;
  switch (path) {
    case '/': screen = <HomeScreen />; break;
    case '/inventory': screen = <InventoryScreen />; break;
    case '/shopping': screen = <ShoppingScreen />; break;
    case '/add': screen = <AddUpdateScreen />; break;
    case '/insights': screen = <InsightsScreen />; break;
    case '/super': screen = <SupermarketScreen />; break;
    case '/complete': screen = <CompleteScreen />; break;
    case '/receipt': screen = <ReceiptScreen />; break;
    case '/use-first': screen = <UseFirstScreen />; break;
    case '/dates': screen = <MissingDatesScreen />; break;
    case '/review': screen = <ReviewScreen />; break;
    case '/onboarding': screen = <OnboardingScreen />; break;
    case '/settings': screen = <SettingsScreen />; break;
    case '/sync': screen = <SyncScreen />; break;
    default: screen = <HomeScreen />;
  }
  const fullScreen = path === '/super' || path === '/complete' || path === '/receipt';
  return (
    <UiProvider>
      <div key={path}>{screen}</div>
      {!fullScreen && <BottomNav current={PRIMARY.includes(path) ? path : ''} />}
      <Toast />
    </UiProvider>
  );
}
