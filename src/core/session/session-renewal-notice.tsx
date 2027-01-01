import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useIsHeldTokenUsable } from '@/core/api/request-token';
import { tryNow, useSessionRenewalStore } from '@/core/api/session-renewal';
import { Button } from '@/core/ui/button';
import { SESSION_RENEWAL_KEYS, SESSION_RENEWAL_NOTICE_KEYS } from './session-renewal-keys';

interface SessionRenewalNoticeProps {
  /** Given on a page load only, where there is no page to lose: offers the sign-in page. */
  readonly onSignIn?: () => void;
}

/**
 * Says that the console waits to renew the session (change `console-waits-when-sign-in-is-limited`,
 * design D5). Shown only once the held token no longer works: before that nothing is lost.
 */
export function SessionRenewalNotice(props: SessionRenewalNoticeProps) {
  const isRenewing = useSessionRenewalStore((s) => s.phase !== 'idle');
  return isRenewing ? <RenewalNotice {...props} /> : null;
}

function RenewalNotice({ onSignIn }: SessionRenewalNoticeProps) {
  const { t } = useTranslation('common');
  const isPaused = useSessionRenewalStore((s) => s.phase === 'paused');
  const canTryNow = useSessionRenewalStore((s) => s.canTryNow);
  if (useIsHeldTokenUsable()) return null;

  const code = isPaused ? 'session-renewal-paused' : 'session-renewal-waiting';
  return (
    <div
      role="status"
      data-testid="session-renewal-notice"
      data-notice-code={code}
      data-print="hide"
      className="flex flex-wrap items-center justify-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
    >
      <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="max-w-prose">{t(SESSION_RENEWAL_NOTICE_KEYS[code])}</span>
      {isPaused && (
        <Button
          variant="outline"
          size="sm"
          disabled={!canTryNow}
          onClick={tryNow}
          data-testid="session-renewal-try-now"
        >
          {t(SESSION_RENEWAL_KEYS.tryNow)}
        </Button>
      )}
      {onSignIn && (
        <Button
          variant="outline"
          size="sm"
          onClick={onSignIn}
          data-testid="session-renewal-sign-in"
        >
          {t(SESSION_RENEWAL_KEYS.signIn)}
        </Button>
      )}
    </div>
  );
}
