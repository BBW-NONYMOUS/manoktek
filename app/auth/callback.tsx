import { router } from 'expo-router';

import { Banner, Button, SheetLayout } from '@/components';
import { useT } from '@/i18n';

/** Successful native callbacks go to /; this route explains invalid links. */
export default function VerificationCallback() {
  const t = useT();
  return (
    <SheetLayout>
      <Banner tone="warning" icon="alert-circle-outline" message={t('signup.verificationFailed')} />
      <Button label={t('signup.logIn')} onPress={() => router.replace('/login')} />
    </SheetLayout>
  );
}
