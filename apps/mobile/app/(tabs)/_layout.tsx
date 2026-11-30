import { Redirect, Tabs } from 'expo-router';
import { useMobileSession } from '../../src/lib/session-context';

export default function TabsLayout() {
  const { user, loading } = useMobileSession();

  if (!loading && !user) {
    return <Redirect href="/login" />;
  }

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: '#ffffff' },
        headerTitleStyle: { fontWeight: '700', color: '#0b1324' },
        tabBarActiveTintColor: '#059669',
        tabBarInactiveTintColor: '#64748b',
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Dashboard', tabBarLabel: 'Dashboard' }} />
      <Tabs.Screen name="send" options={{ title: 'Send Money', tabBarLabel: 'Send' }} />
      <Tabs.Screen name="cards" options={{ title: 'Virtual Cards', tabBarLabel: 'Cards' }} />
      <Tabs.Screen
        name="notifications"
        options={{ title: 'Alerts & Security', tabBarLabel: 'Alerts' }}
      />
    </Tabs>
  );
}
