import React, { useMemo, useState } from "react";
import { compareCatalogueWithDatabase } from "../domain/catalogueDatabaseCheck.js";

const money = (value) => `£${Number(value || 0).toFixed(2)}`;
const supplierOf = (row) => (Array.isArray(row.supplier) ? row.supplier[0]?.name : row.supplier?.name) || "";

// Settings > Backup & recovery: products in the database that the app catalogue does not have,
// and the other differences. Adding only appends to the catalogue; nothing is changed or removed.
export default function CatalogueDatabasePanel({ check, products = [], canEdit = false, onRefresh, onAdd, cloudStatus = "" }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const comparison = useMemo(() => (check.rows ? compareCatalogueWithDatabase(products, check.rows) : null), [check.rows, products]);

  const refresh = async () => {
    setBusy(true);
    setMessage("");
    try { await onRefresh(); } finally { setBusy(false); }
  };
  const add = async () => {
    setBusy(true);
    setMessage("");
    try {
      const added = await onAdd();
      setMessage(added
        ? `${added} product(s) added to the catalogue. They are saved to the cloud with the next sync; the status at the top shows when it is done.`
        : "Nothing to add: the catalogue already has every active database product.");
    } catch (error) {
      setMessage(`Nothing was added: ${error.message || "the database could not be read"}. The catalogue is unchanged.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel catalogue-database-check" aria-label="Catalogue and database check">
      <h2>Catalogue and database check</h2>
      <p>Compares the product catalogue used by the app with the products saved in the database. Adding a product only appends it to the catalogue; nothing is changed, archived or deleted.</p>
      <div className="button-row left">
        <button className="ghost" disabled={busy || check.loading} onClick={refresh} type="button">{check.loading ? "Checking…" : "Check again"}</button>
        {comparison && canEdit && comparison.databaseOnly.length > 0 && (
          <button disabled={busy || check.loading} onClick={add} type="button">Add {comparison.databaseOnly.length} product(s) to the catalogue</button>
        )}
      </div>
      {check.error && <p className="invoice-status warn">The database could not be read: {check.error}. Nothing is shown or changed.</p>}
      {message && <p className="invoice-status info">{message}</p>}
      {cloudStatus === "error" && <p className="invoice-status warn">The last cloud save failed. Products added here stay in this browser until a save succeeds.</p>}
      {comparison && (
        <>
          <p><strong>{comparison.databaseOnly.length}</strong> in the database but not in the catalogue · <strong>{comparison.catalogueOnly.length}</strong> only in the catalogue · <strong>{comparison.stateDiffers.length}</strong> active in the database but archived or merged in the app{check.loadedAt ? ` · checked ${new Date(check.loadedAt).toLocaleTimeString()}` : ""}</p>
          <details open={comparison.databaseOnly.length > 0}>
            <summary>In the database, missing from the catalogue ({comparison.databaseOnly.length})</summary>
            <div className="table-wrap"><table>
              <thead><tr><th>Product</th><th>Supplier</th><th>Pack</th><th>Price</th><th>Created</th></tr></thead>
              <tbody>{comparison.databaseOnly.map((row) => <tr key={row.id}><td>{row.name}</td><td>{supplierOf(row)}</td><td>{row.pack_size || ""}</td><td>{money(row.unit_cost)}</td><td>{String(row.created_at || "").slice(0, 10)}</td></tr>)}</tbody>
            </table></div>
          </details>
          <details>
            <summary>Only in the catalogue ({comparison.catalogueOnly.length}) — listed only</summary>
            <ul>{comparison.catalogueOnly.map((product) => <li key={product.id}>{product.name}{product.supplier ? ` · ${product.supplier}` : ""}</li>)}</ul>
          </details>
          <details>
            <summary>Active in the database, archived or merged in the app ({comparison.stateDiffers.length}) — listed only</summary>
            <ul>{comparison.stateDiffers.map((row) => <li key={row.id}>{row.name}{supplierOf(row) ? ` · ${supplierOf(row)}` : ""}</li>)}</ul>
          </details>
        </>
      )}
    </section>
  );
}
