import type { Section, SectionKind } from "../../../../../../../packages/own-storefront/contract";
import { sectionRegistry } from "../../../../../../../packages/own-storefront/section-registry";

const movementKinds = new Set<SectionKind>(["hero", "categories", "featured", "look", "videos", "wholesale", "newsletter"]);
export const sectionAvailable = (kind: SectionKind, movement: boolean) => !movement || movementKinds.has(kind);
export const sectionSortable = (kind: SectionKind, movement: boolean) => !movement || (movementKinds.has(kind) && kind !== "newsletter");
// Respect the explicit marker on placeholders and pictures before inferring
// an entry field from a surrounding link or an HTML element.
export function entryField(explicit: string | undefined, image: boolean, anchor: boolean, heading: boolean) {
  return explicit && ["image", "button", "title", "description"].includes(explicit) ? explicit : image ? "image" : anchor ? "button" : heading ? "title" : "description";
}
export function newsletterBlocked(sections: Section[], index: number, movement: boolean) {
  const section = sections[index];
  return !!section && movement && section.kind === "newsletter" && sections.some((other, i) => i !== index && other.kind === "newsletter" && other.enabled && (!section.enabled || i < index));
}
export function sectionNeighbor(sections: Section[], index: number, direction: -1 | 1, movement: boolean) {
  for (let n = index + direction; n >= 0 && n < sections.length; n += direction) if (sectionSortable(sections[n].kind, movement)) return n;
  return -1;
}
export function moveAppearanceSection(sections: Section[], from: number, to: number, movement: boolean): Section[] | null {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= sections.length || to >= sections.length || from === to || !sectionSortable(sections[from].kind, movement) || !sectionSortable(sections[to].kind, movement)) return null;
  const next = [...sections]; next.splice(to, 0, next.splice(from, 1)[0]); return next;
}
export function sectionEditorParts(kind: SectionKind, movement: boolean): [string, string][] {
  if (!movement) return [["image", "▧　Imagen"], ["text", "T　Texto"], ["button", "↗　Botón"]];
  if (!sectionAvailable(kind, movement)) return [];
  const controls = sectionRegistry[kind].controls;
  return [
    ...(controls.includes("image") || kind === "newsletter" ? [["image", "▧　Imagen"] as [string, string]] : []),
    ...(controls.includes("title") || controls.includes("description") ? [["text", "T　Texto"] as [string, string]] : []),
    ...(controls.includes("button") ? [["button", "↗　Botón"] as [string, string]] : []),
  ];
}
