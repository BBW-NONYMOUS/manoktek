import { redirectEmailVerification } from '@/features/auth/email-verification';

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return redirectEmailVerification(path);
}
