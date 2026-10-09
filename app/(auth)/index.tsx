import { Redirect } from 'expo-router';

/** The app's root URL must also resolve when the dashboard is protected. */
export default function AuthIndex() {
  return <Redirect href="/onboarding" />;
}
