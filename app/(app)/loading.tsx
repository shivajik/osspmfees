/** Shown the moment a menu item is clicked, while the server builds the page. */
export default function Loading() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading">
      <div className="mb-2 h-7 w-56 rounded-md bg-[var(--color-surface-2)]" />
      <div className="mb-6 h-4 w-80 max-w-full rounded-md bg-[var(--color-surface-2)]" />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <div key={i} className="h-20 rounded-lg bg-[var(--color-surface-2)]" />)}
      </div>
      <div className="h-72 rounded-lg bg-[var(--color-surface-2)]" />
    </div>
  );
}
