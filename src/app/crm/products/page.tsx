import type { Metadata } from "next";
import { ProductsListView } from "@/components/crm/products-list-view";

export const metadata: Metadata = {
  title: "Produits & Services · CRM",
};

export default function ProductsPage() {
  return <ProductsListView />;
}
