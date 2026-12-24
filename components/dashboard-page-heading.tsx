import type { ReactNode, Ref } from "react";
import styles from "./items.module.css";

type MenuHeaderProps = {
  title: string;
  section?: string;
  breadcrumb?: ReactNode;
  className?: string;
  headingClassName?: string;
  children?: ReactNode;
  ref?: Ref<HTMLElement>;
};

export function DashboardMenuHeader({ title, section, breadcrumb, className = "", headingClassName = "", children, ref }: MenuHeaderProps) {
  return <header ref={ref} className={`${styles.menuHeader} ${className}`}>
    <div className={`${styles.pageHeading} ${headingClassName}`}>
      {breadcrumb ?? (section && <p className={styles.pageSection}>{section}</p>)}
      <h1>{title}</h1>
    </div>
    {children}
  </header>;
}
