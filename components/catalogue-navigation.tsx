"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, type ReactNode } from "react";
import { Icon } from "./dashboard-charts";
import { DetailHeading } from "./detail-heading";

type CatalogueKind = "item" | "product" | "menu";
const cataloguePaths = { item: "/items", product: "/products", menu: "/menu" } as const;
const catalogueLabels = { item: "Items", product: "Products", menu: "Menu" } as const;
const editorKeys = ["edit", "create", "pricingStore", "saved", "back"];

function catalogueUrl(path: string, params: URLSearchParams) {
  return params.size ? `${path}?${params}` : path;
}

export function useCatalogueRecord(kind: CatalogueKind) {
  const params = useSearchParams();
  const path = cataloguePaths[kind];

  const update = useCallback((id?: string) => {
    const query = new URLSearchParams(window.location.search);
    for (const key of editorKeys) query.delete(key);
    if (id) {
      query.set("edit", id);
      window.history.pushState(null, "", catalogueUrl(path, query));
    } else if (window.location.search !== (query.size ? `?${query}` : "")) {
      window.history.replaceState(null, "", catalogueUrl(path, query));
    }
  }, [path]);

  return { id: params.get("edit"), update };
}

export function catalogueReturn(value: string | null) {
  if (!value || (!value.startsWith("/menu?") && !value.startsWith("/products?"))) return null;
  const url = new URL(value, "https://catalogue.invalid");
  const id = url.searchParams.get("edit");
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id)) return null;
  return { href: `${url.pathname}${url.search}`, label: url.pathname === "/menu" ? "Back to Menu" : "Back to Product" };
}

export function CatalogueReferenceLink({ kind, id, name, className }: {
  kind: "item" | "product"; id: string; name: string; className: string;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const origin = new URLSearchParams(params);
  origin.delete("saved");
  const back = catalogueReturn(catalogueUrl(pathname, origin));
  if (!back) return null;
  const target = new URLSearchParams({ edit: id, back: back.href });
  const store = params.get("store");
  if (store) target.set("store", store);
  return <Link className={className} href={catalogueUrl(cataloguePaths[kind], target)} prefetch={false}
    aria-label={`Open ${name}`} title={`Open ${name}`}><Icon name="chevronRight" /></Link>;
}

export function CatalogueBreadcrumb({ kind, onList, disabled = false, history, children, actions, className }: {
  kind: CatalogueKind;
  onList?: () => void;
  disabled?: boolean;
  history?: { title: string; recordHref: string; backLabel: string };
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const params = useSearchParams();
  const listParams = new URLSearchParams();
  const store = params.get("store");
  if (store) listParams.set("store", store);
  const list = catalogueUrl(cataloguePaths[kind], listParams);
  const section = catalogueLabels[kind];
  const previous = history
    ? { href: history.recordHref, label: history.backLabel }
    : catalogueReturn(params.get("back"));
  const listCrumb = { label: section, destination: onList ? { onBack: onList } : { href: list } };
  const back = previous
    ? { label: previous.label.replace(/^Back to /, ""), destination: { href: previous.href, replace: !history } }
    : listCrumb;

  return <DetailHeading section="Catalogue" parents={[listCrumb]} back={back}
    disabled={disabled} sticky={!history} actions={actions} className={className}>
    {children ?? <h1>{history?.title}</h1>}
  </DetailHeading>;
}
