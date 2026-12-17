export default function Loading() {
  return (
    <main className="pdp-page" aria-busy="true" aria-label="Loading product">
      <div className="pdp-media" aria-hidden="true" />
      <div className="pdp-loading-details" aria-hidden="true">
        <div className="catalog-skeleton" />
      </div>
    </main>
  );
}
