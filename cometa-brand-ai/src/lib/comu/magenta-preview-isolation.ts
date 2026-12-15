// The Magenta launch preview must not use the shared Preview shipping secrets.
// Keep this scoped to the dedicated branch so other environments are unaffected.
export function isMagentaLaunchPreview(): boolean {
  return process.env.VERCEL_ENV === "preview" &&
    (process.env.MAGENTA_PREVIEW_ISOLATION_REQUIRED === "true" ||
      process.env.VERCEL_GIT_COMMIT_REF === "fix/magenta-launch-preview" ||
      process.env.VERCEL_GIT_COMMIT_REF === "fix/magenta-apertura-acotada-20261215");
}
