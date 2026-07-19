import { Fragment, type ReactNode } from "react";

export type Crumb = {
  label: ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
};

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
      {items.map((item, i) => (
        <Fragment key={i}>
          {i > 0 ? (
            <span aria-hidden className="text-zinc-400 dark:text-zinc-600">
              /
            </span>
          ) : null}
          {item.onClick ? (
            <button
              type="button"
              onClick={item.onClick}
              aria-label={item.ariaLabel}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
            >
              {item.label}
            </button>
          ) : (
            <span
              aria-current={i === items.length - 1 ? "page" : undefined}
              className="flex items-center gap-2 px-2 py-1 font-medium text-zinc-900 dark:text-zinc-50"
            >
              {item.label}
            </span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

export function ProductCrumb() {
  return (
    <>
      <span
        aria-hidden
        className="h-5 w-5 flex-shrink-0 rounded bg-gradient-to-br from-indigo-500 to-fuchsia-500"
      />
      <span className="hidden font-semibold sm:inline">prsonas</span>
    </>
  );
}
