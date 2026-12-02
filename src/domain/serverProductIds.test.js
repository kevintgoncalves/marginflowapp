import test from "node:test";
import assert from "node:assert/strict";
import { adoptServerProductIds, productIdChangesFromStoredLines } from "./catalogueDatabaseCheck.js";
import { persistRelationalInvoice } from "../lib/invoiceRepository.js";

// Synthetic data only. The app's catalogue holds a product the database never received (appId);
// on save the server matched the line by supplier and name to the product it already had (serverId).
const companyId = "11111111-1111-4111-8111-111111111111";
const invoiceId = "22222222-2222-4222-8222-222222222222";
const lineId = "33333333-3333-4333-8333-333333333333";
const appId = "aaaaaaaa-0000-4000-8000-000000000001";
const serverId = "bbbbbbbb-0000-4000-8000-000000000002";
const now = "2026-12-02T12:00:00.000Z";

const appProduct = {
  id: appId, name: "Test Cake 10in", supplier: "Test Bakery", department: "Bought In", packSize: "10in", unitCost: 20,
  aliases: ["TEST CAKE 10IN"], explicitInvoiceCreation: true,
  priceHistory: [{ date: "2026-11-29", price: 20, lineId: "line-new", invoiceId }],
  supplierPrices: [{ date: "2026-11-29", price: 20, lineId: "line-new", invoiceId }],
  supplierFormats: [{ date: "2026-11-29", lineId: "line-new", packSize: "10in" }],
};

test("the product id the server stored for each line is compared with the one the app sent", () => {
  const sent = [{ id: lineId, matchedProductId: appId }, { id: "line-2", matchedProductId: "same" }, { id: "line-3", matchedProductId: "" }];
  const stored = [{ id: lineId, product_id: serverId }, { id: "line-2", product_id: "same" }, { id: "line-3", product_id: "new-row" }];
  assert.deepEqual(productIdChangesFromStoredLines(sent, stored), [{ lineId, requestedProductId: appId, productId: serverId }]);
});

test("the app adopts the server's product: it is added with the app product's details, and the app product points to it", () => {
  const { products, adopted } = adoptServerProductIds([appProduct], [{ lineId, requestedProductId: appId, productId: serverId }], { now });
  assert.deepEqual(adopted, [{ from: appId, to: serverId }]);
  assert.equal(products.length, 2, "nothing is removed");
  const server = products.find((product) => product.id === serverId);
  assert.equal(server.name, "Test Cake 10in");
  assert.equal(server.relationalId, serverId);
  assert.deepEqual(server.legacyIds, [appId]);
  assert.equal(server.priceHistory.length, 1);
  assert.equal(server.active, true);
  const old = products.find((product) => product.id === appId);
  assert.equal(old.mergedIntoProductId, serverId);
  assert.equal(old.active, false);
  assert.equal(old.mergeMetadata.reason, "server_product_id");
});

test("when the catalogue already has the server's product, the app product is merged into it and its prices are kept", () => {
  const existing = { id: serverId, name: "Test Cake 10in", supplier: "Test Bakery", aliases: [], priceHistory: [{ date: "2026-11-03", price: 19, lineId: "line-old" }], supplierPrices: [], supplierFormats: [] };
  const { products } = adoptServerProductIds([existing, appProduct], [{ lineId, requestedProductId: appId, productId: serverId }], { now });
  const server = products.find((product) => product.id === serverId);
  assert.deepEqual(server.priceHistory.map((entry) => entry.lineId), ["line-old", "line-new"]);
  assert.deepEqual(server.aliases, ["TEST CAKE 10IN"]);
  assert.deepEqual(server.legacyIds, [appId]);
  assert.equal(products.find((product) => product.id === appId).mergedIntoProductId, serverId);
  // Adopting twice changes nothing more.
  const again = adoptServerProductIds(products, [{ lineId, requestedProductId: appId, productId: serverId }], { now });
  assert.deepEqual(again.adopted, []);
  assert.deepEqual(again.products, products);
});

test("nothing changes when the ids match, the app product is unknown, or the server product was merged away", () => {
  assert.deepEqual(adoptServerProductIds([appProduct], [], { now }).products, [appProduct]);
  assert.deepEqual(adoptServerProductIds([appProduct], [{ lineId, requestedProductId: "other", productId: serverId }], { now }).adopted, []);
  const mergedAway = { id: serverId, name: "Old", mergedIntoProductId: "cccccccc-0000-4000-8000-000000000003", active: false };
  assert.deepEqual(adoptServerProductIds([mergedAway, appProduct], [{ lineId, requestedProductId: appId, productId: serverId }], { now }).adopted, []);
});

function clientStoring(productIdForLine, { readError = null } = {}) {
  return {
    async rpc() {
      return { data: { invoice_id: invoiceId, line_count: 1, split_count: 0 }, error: null };
    },
    from(table) {
      if (table === "departments") {
        const departments = { data: [{ id: "44444444-4444-4444-8444-444444444444", company_id: companyId, location_id: null, name: "Bought In", active: true }], error: null };
        const chain = { select: () => chain, eq: () => chain, then: (resolve) => resolve(departments) };
        return chain;
      }
      assert.equal(table, "invoice_lines");
      const query = {
        select: () => query,
        eq: () => query,
        then: (resolve) => resolve(readError ? { data: null, error: readError } : { data: [{ id: query.lineIds?.[0], product_id: productIdForLine }], error: null }),
      };
      return query;
    },
  };
}

test("after a save the app reads which product each line was stored with and returns the differences", async () => {
  const invoice = { id: invoiceId, documentNumber: "T-1", documentType: "invoice", supplier: "Test Bakery", date: "2026-11-29", persistenceIdsCanonical: true,
    items: [{ id: lineId, productName: "Test Cake 10in", matchedProductId: appId, productId: appId, department: "Bought In", quantity: 1, unitCost: 20, departmentSplits: [] }] };
  const client = clientStoring(serverId);
  const original = client.from.bind(client);
  client.from = (table) => {
    const query = original(table);
    if (table === "invoice_lines") query.lineIds = [lineId];
    return query;
  };
  const result = await persistRelationalInvoice(client, invoice, { companyId });
  assert.deepEqual(result.productIdChanges, [{ lineId, requestedProductId: appId, productId: serverId }]);
  assert.equal(result.invoice.items[0].matchedProductId, serverId);
  assert.equal(result.invoice.items[0].productId, serverId);
});

test("if that read fails the save still counts, nothing is adopted, and the line keeps the app's id", async () => {
  const invoice = { id: invoiceId, documentNumber: "T-1", documentType: "invoice", supplier: "Test Bakery", date: "2026-11-29", persistenceIdsCanonical: true,
    items: [{ id: lineId, productName: "Test Cake 10in", matchedProductId: appId, department: "Bought In", quantity: 1, unitCost: 20, departmentSplits: [] }] };
  const result = await persistRelationalInvoice(clientStoring(serverId, { readError: new Error("timeout") }), invoice, { companyId });
  assert.equal(result.invoice_id, invoiceId);
  assert.equal(result.productIdChanges, null);
  assert.equal(result.invoice.items[0].matchedProductId, appId);
});
