import React, { useMemo, useState } from "react";
import { compareCatalogueWithDatabase, existingProductChoices } from "../domain/catalogueDatabaseCheck.js";
import { priceFactsLabel, productPriceFacts } from "../domain/mergeSuggestionView.js";
import { normalizeProductName } from "../domain/productMatching.js";

const money = (value) => `£${Number(value || 0).toFixed(2)}`;
const supplierOf = (row) => (Array.isArray(row.supplier) ? row.supplier[0]?.name : row.supplier?.name) || "";

// Settings > Backup & recovery: products in the database that the app catalogue does not have,
// and the other differences. Adding only appends to the catalogue; nothing is changed or removed.
export default function CatalogueDatabasePanel({ check, products = [], canEdit = false, canMerge = false, onRefresh, onAdd, onLink = null, cloudStatus = "" }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const comparison = useMemo(() => (check.rows ? compareCatalogueWithDatabase(products, check.rows) : null), [check.rows, products]);
  // "Link to existing": one row open at a time, with the catalogue product chosen for it.
  const [linkRowId, setLinkRowId] = useState("");
  const [linkTarget, setLinkTarget] = useState("");
  const [linkSearch, setLinkSearch] = useState("");
  const [linkError, setLinkError] = useState("");
  const linkRow = comparison?.databaseOnly.find((row) => row.id === linkRowId) || null;
  const linkChoices = useMemo(() => {
    if (!linkRow) return [];
    const suggested = existingProductChoices(products, linkRow);
    const query = normalizeProductName(linkSearch);
    const searched = query
      ? products.filter((product) => product.active !== false && !product.mergedIntoProductId && product.id !== linkRow.id && normalizeProductName(product.name).includes(query)).slice(0, 8)
      : [];
    return [...suggested, ...searched.filter((product) => !suggested.some((entry) => entry.id === product.id))];
  }, [linkRow, products, linkSearch]);
  const openLink = (row) => {
    const open = linkRowId === row.id ? "" : row.id;
    setLinkRowId(open);
    setLinkSearch("");
    setLinkError("");
    setLinkTarget(open ? existingProductChoices(products, row)[0]?.id || "" : "");
  };
  const link = async () => {
    const target = products.find((product) => product.id === linkTarget);
    if (!linkRow || !target || !onLink) return;
    setBusy(true);
    setLinkError("");
    setMessage("");
    try {
      const analysis = await onLink(linkRow, target.id);
      const supplier = supplierOf(linkRow);
      const aliases = analysis?.aliasesToAdd?.length ? ` Invoices with “${analysis.aliasesToAdd.join("”, “")}” now match “${target.name}”.` : "";
      setMessage(`Linked “${linkRow.name}”${supplier ? ` (${supplier})` : ""} to “${target.name}”: it was added to the catalogue and merged into “${target.name}”, so its invoice lines and supplier rules now point there.${aliases}`);
      setLinkRowId("");
      setLinkTarget("");
    } catch (error) {
      setLinkError(error.message || "Nothing was linked. The catalogue is unchanged.");
    } finally {
      setBusy(false);
    }
  };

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
              <thead><tr><th>Product</th><th>Supplier</th><th>Pack</th><th>Price</th><th>Created</th>{canMerge && onLink && <th />}</tr></thead>
              <tbody>{comparison.databaseOnly.map((row) => (
                <React.Fragment key={row.id}>
                  <tr>
                    <td>{row.name}</td><td>{supplierOf(row)}</td><td>{row.pack_size || ""}</td><td>{money(row.unit_cost)}</td><td>{String(row.created_at || "").slice(0, 10)}</td>
                    {canMerge && onLink && <td><button className="ghost mini-button" disabled={busy || check.loading} onClick={() => openLink(row)} type="button">{linkRowId === row.id ? "Close" : "Link to existing"}</button></td>}
                  </tr>
                  {linkRowId === row.id && (
                    <tr className="catalogue-link-row">
                      <td colSpan={6}>
                        <div className="catalogue-link">
                          <p>Choose the catalogue product “{row.name}” is the same as. It is added and merged into it in one step; its old name becomes an alias.</p>
                          <label className="merge-search"><input placeholder="Search other products" value={linkSearch} onChange={(event) => setLinkSearch(event.target.value)} /></label>
                          {linkChoices.length === 0 && <p className="invoice-status info">No similar product found. Search for the product by name.</p>}
                          <div className="catalogue-link-choices">
                            {linkChoices.map((product) => (
                              <label className={product.id === linkTarget ? "keep" : ""} key={product.id}>
                                <input checked={product.id === linkTarget} disabled={busy} name={`link-${row.id}`} onChange={() => setLinkTarget(product.id)} type="radio" />
                                <span><strong>{product.name}</strong><small>{priceFactsLabel(productPriceFacts(product))}</small></span>
                              </label>
                            ))}
                          </div>
                          {linkError && <p className="invoice-status warn">{linkError}</p>}
                          <div className="button-row left">
                            <button disabled={busy || !linkTarget} onClick={link} type="button">{busy ? "Linking…" : `Add and merge into ${products.find((product) => product.id === linkTarget)?.name || "…"}`}</button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}</tbody>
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
