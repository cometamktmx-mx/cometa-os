"use client";
import { usePosContext } from "../../../components/pos-shell";
import { retailPermissions } from "@/lib/pos/retail-permissions";
import { AppearanceEditor } from "./appearance-editor";
export default function Page() {
  const { brand,user,currentOperator,operatorSessionId,operatorDeviceId } = usePosContext();
  const scoped = ["magenta-preview","magenta-fitwear"].includes(brand.slug);
  const allowed = Boolean(user && (user.isAdmin || user.brandWebRole === "owner" || user.brandWebRole === "admin") && currentOperator && operatorSessionId && retailPermissions(currentOperator).includes("PRODUCTS_READ") && retailPermissions(currentOperator).includes("PRODUCTS_WRITE"));
  if (scoped && !allowed) return <main role="status">Inicia sesión como operador autorizado para editar Apariencia.</main>;
  const scope = scoped ? JSON.stringify([user?.id,operatorSessionId,operatorDeviceId,currentOperator?.id,currentOperator?.locationId,currentOperator?.role,currentOperator?.retailPermissions]) : "";
  const canWrite = Boolean(currentOperator && retailPermissions(currentOperator).includes("PRODUCTS_WRITE"));
  const draftOwner = scoped && canWrite ? JSON.stringify(["appearance",brand.slug,user?.id,currentOperator?.id,currentOperator?.locationId]) : null;
  const author = scoped && currentOperator && operatorSessionId ? { staffId:currentOperator.id, sessionId:operatorSessionId } : null;
  return <AppearanceEditor key={brand.slug + scope} brandSlug={brand.slug} draftOwner={draftOwner} author={author} />;
}
