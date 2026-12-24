import Link from "next/link";
import { Fragment, type MouseEventHandler, type ReactNode } from "react";
import { Icon } from "./dashboard-charts";
import styles from "./items.module.css";

type Destination =
  | { href: string; onClick?: MouseEventHandler<HTMLAnchorElement>; replace?: boolean }
  | { onBack: () => void };

type Crumb = { label: string; destination?: Destination };
type BreadcrumbProps = {
  section: string;
  parents: Crumb[];
  back: { label: string; destination: Destination };
  disabled?: boolean;
};

function BreadcrumbControl({ destination, disabled, children, iconLabel }: {
  destination: Destination; disabled?: boolean; children: ReactNode; iconLabel?: string;
}) {
  const className = iconLabel ? styles.breadcrumbBack : undefined;
  if ("href" in destination && !disabled) {
    return <Link href={destination.href} onClick={destination.onClick} replace={destination.replace}
      className={className} aria-label={iconLabel} title={iconLabel} prefetch={false}>{children}</Link>;
  }
  return <button type="button" onClick={"onBack" in destination ? destination.onBack : undefined}
    disabled={disabled} className={className} aria-label={iconLabel} title={iconLabel}>{children}</button>;
}

export function DetailBreadcrumb({ section, parents, back, disabled }: BreadcrumbProps) {
  return <nav className={styles.detailBreadcrumb} aria-label="Breadcrumb">
    <BreadcrumbControl destination={back.destination} disabled={disabled} iconLabel={`Back to ${back.label}`}>
      <Icon name="chevronLeft" />
    </BreadcrumbControl>
    <span>{section}</span>
    {parents.map(({ label, destination }) => <Fragment key={label}>
      <span aria-hidden="true">/</span>
      {destination ? <BreadcrumbControl destination={destination} disabled={disabled}>{label}</BreadcrumbControl> : <span>{label}</span>}
    </Fragment>)}
  </nav>;
}

export function DetailHeading({ children, actions, sticky = false, className = "", ...breadcrumb }: BreadcrumbProps & {
  children: ReactNode; actions?: ReactNode; sticky?: boolean; className?: string;
}) {
  return <header className={`${styles.detailHeading} ${sticky ? styles.editorHeading : ""} ${className}`}>
    <DetailBreadcrumb {...breadcrumb} />
    <div className={styles.detailHeadingRow}>
      {children}
      {actions && <div className={styles.buttons}>{actions}</div>}
    </div>
  </header>;
}
