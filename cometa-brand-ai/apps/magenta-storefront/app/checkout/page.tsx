import { CheckoutPage } from "../../lib/checkout-page";
import { notFound } from "next/navigation";
import { uuidPattern } from "../../../../packages/own-storefront/product-contract";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string | string[] }> }) {
  const { order } = await searchParams;
  if (order !== undefined && (typeof order !== "string" || !uuidPattern.test(order))) notFound();
  return <CheckoutPage orderId={order ?? ""} />;
}
