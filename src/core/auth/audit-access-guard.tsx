import { Navigate } from 'react-router';
import { useAuditAccess } from './auth-store';

interface AuditAccessGuardProps {
  children: React.ReactNode;
  /** If true, redirects to /unauthorized instead of rendering nothing, as `PermissionGuard` does. */
  redirect?: boolean;
}

/**
 * Renders its children only when the session may read the audit (`auditAccess.canView`, change
 * `tenants-read-their-own-audit`, design D5): `system:audit:view` outside an impersonation, and during
 * one only for a host operator. Guards the audit viewer, the legacy Audit Log, the "Auth events"
 * page and the detail pages' History panels, so the console never offers a read Platform refuses.
 */
export function AuditAccessGuard({ children, redirect = false }: AuditAccessGuardProps) {
  const { canView } = useAuditAccess();

  if (!canView) {
    return redirect ? <Navigate to="/unauthorized" replace /> : null;
  }

  return <>{children}</>;
}
